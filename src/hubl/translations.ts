// SPDX-License-Identifier: GPL-3.0-or-later
//
// load_translations(path, language, default_language), as a portal runs it
// (the hs_load_translations_* cases in oracle/hubspot-cases.json):
// - path is a folder named "_locales", resolved like an include ("./" and
//   "../" from the template, otherwise from the root). Inside it,
//   <language>/messages.json holds {"key": {"message": ..., "description": ...,
//   "placeholders": {...}}}, as in a browser extension. <language>.json files
//   aren't read.
// - Without a default language, or for another folder name, it returns null.
// - Folder names match without regard to case or "-"/"_" (pt_BR reads
//   pt-BR/), then by the first part ("fr-ca" reads fr/); the default
//   language's messages fill in missing keys. When the default language has
//   no file, or the language is empty, it returns null.
// - Each value is a Message (type "unknown") with message, description and
//   placeholders; the map itself is a dict, in HashMap order, that prints as a
//   Java object with an identity hash (which HubLocal can't reproduce).

import type { Environment, RenderContext } from '../core/environment.ts';
import { TO_STRING, JAVA_BEAN, isDict, toStr, hashSetOrder } from '../core/runtime.ts';
import { HUBL_OBJECT } from './functions.ts';

type Obj = Record<string, unknown>;

const javaString = (v: unknown) => `'${v === null || v === undefined ? 'null' : toStr(v)}'`;

/** Mark an object as a Java bean that prints with `print`. */
function bean<T extends Obj>(o: T, print: () => string): T {
  Object.defineProperty(o, HUBL_OBJECT, { value: true, enumerable: false });
  Object.defineProperty(o, JAVA_BEAN, { value: true, enumerable: false });
  Object.defineProperty(o, TO_STRING, { value: print, enumerable: false });
  return o;
}

/** A Java String field: text, or a number or boolean as text; null otherwise. */
const jstr = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null);

function placeholder(raw: unknown): Obj {
  const d = isDict(raw) ? raw : {};
  const p = { content: jstr(d.content), example: jstr(d.example) };
  return bean(p, () => `Placeholder{content=${javaString(p.content)}, example=${javaString(p.example)}}`);
}

function message(raw: Obj): Obj {
  const ph = isDict(raw.placeholders) ? Object.fromEntries(Object.entries(raw.placeholders).filter(([k]) => k !== '__proto__').map(([k, v]) => [k, placeholder(v)])) : null;
  const m = { message: jstr(raw.message), description: jstr(raw.description), placeholders: ph };
  return bean(m, () => `Message{message=${javaString(m.message)}, description=${javaString(m.description)}, placeholders=${ph === null ? 'null' : `{${Object.entries(ph).map(([k, v]) => `${k}=${toStr(v)}`).join(', ')}}`}}`);
}

/** A string's Java hashCode, for a stable stand-in identity hash. */
function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

/** One language's messages; null when it has no file, false for a broken one (with a warning). */
function readMessages(ctx: RenderContext, folder: string, lang: string): Map<string, Obj> | null | false {
  const r = ctx.env.loader?.resolve(`${folder}/${lang}/messages.json`, ctx.template);
  if (!r) return null;
  let data: unknown;
  try { data = JSON.parse(r.load()); } catch (e) {
    ctx.warn(`load_translations: ${r.name} isn't valid JSON (${(e as Error).message}); HubSpot won't accept the file`);
    return false;
  }
  if (!isDict(data)) { ctx.warn(`load_translations: ${r.name} should hold an object of messages`); return false; }
  const out = new Map<string, Obj>();
  for (const [k, v] of Object.entries(data)) {
    if (k === '__proto__') continue;
    if (!isDict(v)) { ctx.warn(`load_translations: "${k}" in ${r.name} should be {"message": "..."}; HubSpot won't accept the file`); continue; }
    const nonText = (['message', 'description'] as const).filter((f) => v[f] !== null && typeof v[f] === 'object');
    if (nonText.length) ctx.warn(`load_translations: "${k}" in ${r.name} has ${nonText.join(' and ')} that isn't text; HubSpot won't accept the file`);
    if (v.placeholders !== undefined && v.placeholders !== null && (!isDict(v.placeholders) || Object.values(v.placeholders).some((x) => !isDict(x)))) {
      ctx.warn(`load_translations: "${k}" in ${r.name} has placeholders that aren't {"name": {"content": "$1"}} objects; HubSpot won't accept the file`);
    }
    out.set(k, message(v));
  }
  return out;
}

/**
 * The folders to try for a language. A portal matches folder names without
 * regard to case or to "-" versus "_" (pt_BR, pt-br and pt-BR all read
 * pt-BR/), then falls back to the first part ("fr-ca" reads fr/ when there's
 * no fr_CA/). The loader can't list folders, so the usual spellings are tried.
 */
function candidates(lang: string): string[] {
  const [base, ...rest] = lang.trim().split(/[-_]/);
  const b = base.toLowerCase();
  if (!b) return [];
  const region = rest.join('-');
  const out: string[] = [];
  if (region) {
    for (const r of [region.toUpperCase(), region.toLowerCase(), region]) {
      for (const sep of ['-', '_']) out.push(`${b}${sep}${r}`);
    }
  }
  out.push(b);
  return [...new Set(out)];
}

export function registerTranslations(env: Environment): void {
  env.addGlobal('load_translations', function (this: RenderContext, path?: unknown, language?: unknown, defaultLanguage?: unknown) {
    const folder = toStr(path ?? '').replace(/\/+$/, '');
    if (!folder) { this.warn('load_translations needs the path of a _locales folder, such as load_translations("../_locales", html_lang, "en")'); return null; }
    if (folder.split('/').pop() !== '_locales') {
      this.warn(`load_translations("${folder}"): HubSpot only reads a folder named _locales, so this returns nothing`);
      return null;
    }
    if (defaultLanguage === undefined || defaultLanguage === null || toStr(defaultLanguage).trim() === '') {
      this.warn('load_translations needs a default language as its third argument, such as load_translations("../_locales", html_lang, "en"); HubSpot returns nothing without one');
      return null;
    }
    // Read each file once per call (the language may be the default).
    const seen = new Map<string, Map<string, Obj> | null | false>();
    let broken = false;
    const read = (c: string) => { if (!seen.has(c)) seen.set(c, readMessages(this, folder, c)); return seen.get(c)!; };
    const find = (lang: unknown) => {
      for (const c of candidates(toStr(lang ?? ''))) { const m = read(c); if (m) return m; if (m === false) broken = true; }
      return null;
    };
    // The default language's file must exist; without it, or without a
    // language, HubSpot returns nothing (hs_load_translations_default_missing_file).
    const fallback = find(defaultLanguage);
    if (!fallback) {
      if (broken) return null; // readMessages has already said why
      this.warn(`load_translations: there's no ${folder}/${candidates(toStr(defaultLanguage))[0]}/messages.json for the default language "${toStr(defaultLanguage)}", so HubSpot returns nothing; add that file or pick a default language that has one`);
      return null;
    }
    if (language === undefined || language === null || toStr(language).trim() === '') {
      this.warn('load_translations: the language is empty, so HubSpot returns nothing; pass one, such as html_lang');
      return null;
    }
    const own = find(language);
    const merged = new Map([...fallback, ...(own ?? [])]);
    // Keys in Java HashMap order (hs_load_translations_merge).
    const out: Obj = Object.fromEntries(hashSetOrder([...merged.keys()]).map((k) => [k, merged.get(k)]));
    Object.defineProperty(out, TO_STRING, { value: () => `com.hubspot.content.rendering.model.ImmutableTranslationsMap@${hash(folder + toStr(language) + toStr(defaultLanguage))}`, enumerable: false });
    return out;
  });
}
