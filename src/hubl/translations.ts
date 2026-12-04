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
// - The language matches without regard to case, then by its first part
//   ("fr-ca" reads fr/); the default language's messages fill in missing keys.
//   When neither language has a file, it returns null.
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

function placeholder(raw: unknown): Obj {
  const d = isDict(raw) ? raw : {};
  const p = { content: d.content ?? null, example: d.example ?? null };
  return bean(p, () => `Placeholder{content=${javaString(p.content)}, example=${javaString(p.example)}}`);
}

function message(raw: Obj): Obj {
  const ph = isDict(raw.placeholders) ? Object.fromEntries(Object.entries(raw.placeholders).filter(([k]) => k !== '__proto__').map(([k, v]) => [k, placeholder(v)])) : null;
  const m = { message: raw.message ?? null, description: raw.description ?? null, placeholders: ph };
  return bean(m, () => `Message{message=${javaString(m.message)}, description=${javaString(m.description)}, placeholders=${ph === null ? 'null' : `{${Object.entries(ph).map(([k, v]) => `${k}=${toStr(v)}`).join(', ')}}`}}`);
}

/** A string's Java hashCode, for a stable stand-in identity hash. */
function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

/** One language's messages, or null when it has no file (or a broken one, with a warning). */
function readMessages(ctx: RenderContext, folder: string, lang: string): Map<string, Obj> | null {
  const r = ctx.env.loader?.resolve(`${folder}/${lang}/messages.json`, ctx.template);
  if (!r) return null;
  let data: unknown;
  try { data = JSON.parse(r.load()); } catch (e) {
    ctx.warn(`load_translations: ${r.name} isn't valid JSON (${(e as Error).message}); HubSpot won't accept the file`);
    return null;
  }
  if (!isDict(data)) { ctx.warn(`load_translations: ${r.name} should hold an object of messages`); return null; }
  const out = new Map<string, Obj>();
  for (const [k, v] of Object.entries(data)) {
    if (k === '__proto__') continue;
    if (!isDict(v)) { ctx.warn(`load_translations: "${k}" in ${r.name} should be {"message": "..."}; HubSpot won't accept the file`); continue; }
    out.set(k, message(v));
  }
  return out;
}

/** The folders to try for a language: as given (lowercased), then its first part. */
function candidates(lang: string): string[] {
  const l = lang.trim().toLowerCase().replace(/_/g, '-');
  const base = l.split('-')[0];
  return [...new Set([l, base].filter(Boolean))];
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
    const find = (lang: unknown) => {
      for (const c of candidates(toStr(lang ?? ''))) { const m = readMessages(this, folder, c); if (m) return m; }
      return null;
    };
    const fallback = find(defaultLanguage);
    const own = language === undefined || language === null ? null : find(language);
    if (!own && !fallback) {
      this.warn(`load_translations: neither ${folder}/${candidates(toStr(language ?? '')).join(' nor ')}/messages.json nor the default language's file exists, so this returns nothing`);
      return null;
    }
    const merged = new Map([...(fallback ?? []), ...(own ?? [])]);
    // Keys in Java HashMap order (hs_load_translations_merge).
    const out: Obj = Object.fromEntries(hashSetOrder([...merged.keys()]).map((k) => [k, merged.get(k)]));
    Object.defineProperty(out, TO_STRING, { value: () => `com.hubspot.content.rendering.model.ImmutableTranslationsMap@${hash(folder + toStr(language) + toStr(defaultLanguage))}`, enumerable: false });
    return out;
  });
}
