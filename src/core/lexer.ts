// SPDX-License-Identifier: GPL-3.0-or-later
//
// Two-level lexer. The first pass splits a template into text, output
// ({{ }}), tag ({% %}) and comment ({# #}) segments and applies whitespace
// control. The second pass tokenizes the expression inside a tag or output.

import { TemplateSyntaxError } from './errors.ts';

export type ExprTokenType = 'name' | 'number' | 'string' | 'op' | 'error';

export interface ExprToken {
  type: ExprTokenType;
  value: string;
  pos: number;
}

export type Segment =
  | { kind: 'text'; value: string; line: number }
  | { kind: 'output'; tokens: ExprToken[]; line: number; source: string }
  | { kind: 'tag'; name: string; tokens: ExprToken[]; line: number; source: string };

export interface LexOptions {
  trimBlocks?: boolean;
  lstripBlocks?: boolean;
}

const OPENERS = ['{{', '{%', '{#'] as const;
const IDENT_START = /[\p{L}\p{Nl}_$]/u;
const IDENT = /[\p{L}\p{Nl}_$][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}$]*/uy;

function lineAt(src: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx && i < src.length; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

/** lineAt for increasing positions, in linear time overall. */
function lineCounter(src: string): (idx: number) => number {
  let at = 0;
  let line = 1;
  return (idx) => {
    if (idx < at) { at = 0; line = 1; }
    for (; at < idx && at < src.length; at++) if (src.charCodeAt(at) === 10) line++;
    return line;
  };
}

/** /\n[ \t]*$/ (or the whole string, if it is only spaces and tabs): where lstripBlocks cuts. */
function lstripCut(text: string): number {
  let i = text.length;
  while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) i--;
  if (i === 0) return 0;
  return text[i - 1] === '\n' ? i : -1;
}

/** Find the end of a tag/output body starting at `from`, skipping quoted strings. */
function findClose(src: string, from: number, close: string, templateName?: string): number {
  let i = from;
  let quote: string | null = null;
  while (i < src.length) {
    const c = src[i];
    if (quote) {
      if (c === '\\') { i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; i++; continue; }
    if (src.startsWith(close, i)) return i;
    i++;
  }
  throw new TemplateSyntaxError(`Unclosed "${close === '}}' ? '{{' : '{%'}"`, lineAt(src, from), templateName);
}

export function lex(src: string, opts: LexOptions = {}, templateName?: string): Segment[] {
  const out: Segment[] = [];
  let pos = 0;
  let trimNext = false; // a "-%}" asked to strip leading whitespace of the next text
  let lastWasBlockTag = false;
  const lineOf = lineCounter(src);
  // Where each opener next occurs, searched again only once pos passes it,
  // so a template with many tags but one rare opener stays linear.
  const nextAt: Record<string, number> = { '{{': -2, '{%': -2, '{#': -2 };

  // trimStart/trimEnd strip exactly what /\s/ matches, without regex backtracking.
  const pushText = (text: string, at: number) => {
    if (trimNext) { text = text.trimStart(); trimNext = false; }
    else if (lastWasBlockTag && opts.trimBlocks) text = text.replace(/^\r?\n/, '');
    lastWasBlockTag = false;
    if (text) out.push({ kind: 'text', value: text, line: lineOf(at) });
  };

  const rstripPrev = () => {
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'text') {
      prev.value = prev.value.trimEnd();
      if (!prev.value) out.pop();
    }
  };

  const lstripPrev = () => {
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'text') {
      const cut = lstripCut(prev.value);
      if (cut >= 0) {
        prev.value = prev.value.slice(0, cut);
        if (!prev.value) out.pop();
      }
    }
  };

  while (pos < src.length) {
    // find next opener
    let next = -1;
    let opener = '';
    for (const o of OPENERS) {
      if (nextAt[o] !== -1 && nextAt[o] < pos) nextAt[o] = src.indexOf(o, pos);
      const i = nextAt[o];
      if (i !== -1 && (next === -1 || i < next)) { next = i; opener = o; }
    }
    if (next === -1) { pushText(src.slice(pos), pos); break; }
    if (next > pos) pushText(src.slice(pos, next), pos);
    else if (trimNext) trimNext = false;

    const line = lineOf(next);
    let bodyStart = next + 2;
    const leftTrim = src[bodyStart] === '-';
    if (leftTrim) bodyStart++;
    else if (src[bodyStart] === '+') bodyStart++;

    if (opener === '{#') {
      const end = src.indexOf('#}', bodyStart);
      if (end === -1) throw new TemplateSyntaxError('Unclosed comment', line, templateName);
      if (leftTrim) rstripPrev();
      const rightTrim = src[end - 1] === '-';
      trimNext = rightTrim;
      pos = end + 2;
      continue;
    }

    const close = opener === '{{' ? '}}' : '%}';
    const end = findClose(src, bodyStart, close, templateName);
    let bodyEnd = end;
    const rightTrim = src[end - 1] === '-' && end - 1 >= bodyStart;
    if (rightTrim || (src[end - 1] === '+' && end - 1 >= bodyStart)) bodyEnd = end - 1;
    const body = src.slice(bodyStart, bodyEnd);
    const source = src.slice(next, end + 2);

    if (leftTrim) rstripPrev();
    else if (opener === '{%' && opts.lstripBlocks && src[next + 2] !== '+') lstripPrev();

    pos = end + 2;
    trimNext = rightTrim;

    if (opener === '{{') {
      out.push({ kind: 'output', tokens: tokenize(body, line, templateName), line, source });
      lastWasBlockTag = false;
      continue;
    }

    const tokens = tokenize(body, line, templateName);
    if (!tokens.length || tokens[0].type !== 'name') {
      throw new TemplateSyntaxError(`Expected a tag name in "${source}"`, line, templateName);
    }
    const name = tokens[0].value;

    if (name === 'raw') {
      const re = /\{%[-+]?\s*end_?raw\s*[-+]?%\}/g;
      re.lastIndex = pos;
      const m = re.exec(src);
      if (!m) throw new TemplateSyntaxError('Unclosed raw block', line, templateName);
      let raw = src.slice(pos, m.index);
      if (trimNext) { raw = raw.trimStart(); trimNext = false; }
      if (m[0].startsWith('{%-')) raw = raw.trimEnd();
      if (raw) out.push({ kind: 'text', value: raw, line });
      pos = m.index + m[0].length;
      trimNext = /-%\}$/.test(m[0]);
      lastWasBlockTag = true;
      continue;
    }

    out.push({ kind: 'tag', name, tokens: tokens.slice(1), line, source });
    lastWasBlockTag = true;
  }
  return out;
}

const THREE_CHAR_OPS = ['===', '!=='];
const TWO_CHAR_OPS = ['**', '//', '==', '!=', '<=', '>=', '&&', '||'];
const ONE_CHAR_OPS = '+-*/%~|.,:()[]{}=<>!?';

export function tokenize(src: string, line = 1, templateName?: string): ExprToken[] {
  const toks: ExprToken[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }

    // strings
    if (c === '"' || c === "'") {
      let j = i + 1;
      let val = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) {
          const e = src[j + 1];
          const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'" };
          if (e in map) { val += map[e]; j += 2; continue; }
          if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(src.slice(j + 2, j + 6))) {
            val += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16));
            j += 6;
            continue;
          }
          val += src[j];
          j++;
          continue;
        }
        val += src[j];
        j++;
      }
      if (j >= src.length) { toks.push({ type: 'error', value: 'Unterminated string literal', pos: i }); break; }
      toks.push({ type: 'string', value: val, pos: i });
      i = j + 1;
      continue;
    }

    // numbers (but not directly after a ".", so that foo.0 stays an attribute)
    const prev = toks[toks.length - 1];
    const afterDot = prev && prev.type === 'op' && prev.value === '.';
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? '') && !afterDot && !(prev && (prev.type === 'name' || prev.value === ')' || prev.value === ']')))) {
      const re = afterDot ? /^[0-9]+/ : /^[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/;
      const m = re.exec(src.slice(i))!;
      toks.push({ type: 'number', value: m[0], pos: i });
      i += m[0].length;
      continue;
    }

    // Java identifiers: any letter (café, 名前), digits after the first character, _ and $.
    IDENT.lastIndex = i;
    if (IDENT_START.test(c) || (c >= '\ud800' && c <= '\udbff' && IDENT.test(src))) {
      IDENT.lastIndex = i;
      const m = IDENT.exec(src)!;
      toks.push({ type: 'name', value: m[0], pos: i });
      i += m[0].length;
      continue;
    }

    const three = src.slice(i, i + 3);
    if (THREE_CHAR_OPS.includes(three)) { toks.push({ type: 'op', value: three.slice(0, 2), pos: i }); i += 3; continue; }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_OPS.includes(two)) { toks.push({ type: 'op', value: two, pos: i }); i += 2; continue; }
    if (ONE_CHAR_OPS.includes(c)) { toks.push({ type: 'op', value: c, pos: i }); i++; continue; }

    // An expression-level error: the parser reports it when it reaches this
    // token, so only this expression fails (as in Jinjava), not the template.
    toks.push({ type: 'error', value: `Unexpected character "${c}"`, pos: i });
    break;
  }
  return toks;
}
