// SPDX-License-Identifier: GPL-3.0-or-later
//
// The `theme` variable: the values of the theme's fields.json (theme
// settings), for templates inside a theme. The theme is the nearest folder
// above the page template that has a theme.json. HubSpot fills in its theme
// editor's values; locally they are the fields' defaults, with any
// `themeSettings` laid over them. Outside a theme, `theme` is {}.
//
// What HubSpot prints was checked on a portal (the theme_* cases in
// oracle/hubspot-cases.json, which render inside oracle/hubspot/fixtures/hl_theme):
// - `theme` and its groups print their keys with empty values ({colors=,
//   max_width=}), in Java HashMap order; read a field to get its value.
// - Fields with no default are none, except color and font fields, which get
//   a value whose parts are none.
// - Color, font and spacing values gain css (and more), below.

import { posix } from 'node:path';
import type { Environment, RenderContext } from '../core/environment.ts';
import { hashSetOrder, TO_STRING } from '../core/runtime.ts';

type Values = Record<string, unknown>;
interface ThemeField { name?: unknown; type?: unknown; default?: unknown; children?: unknown }

const isObj = (v: unknown): v is Values => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A deep copy of plain objects and lists. Anything else (dates, safe strings,
 * functions, objects marked with symbols such as TO_STRING) is kept as it is;
 * a value that contains itself is copied once.
 */
export function copyTree<T>(v: T, seen = new WeakMap<object, unknown>()): T {
  if (typeof v !== 'object' || v === null) return v;
  if (seen.has(v)) return seen.get(v) as T;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    seen.set(v, out);
    for (const x of v) out.push(copyTree(x, seen));
    return out as T;
  }
  const proto = Object.getPrototypeOf(v);
  if ((proto === Object.prototype || proto === null) && Object.getOwnPropertySymbols(v).length === 0) {
    const out: Values = {};
    seen.set(v, out);
    for (const [k, x] of Object.entries(v)) if (k !== '__proto__') out[k] = copyTree(x, seen);
    return out as T;
  }
  return v;
}
const has = (o: Values, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** A dict that prints as its keys with empty values, in HashMap order, like HubSpot's theme objects. */
function themeDict(entries: Array<[string, unknown]>): Values {
  const byName = new Map(entries);
  const out: Values = {};
  for (const k of hashSetOrder([...byName.keys()])) out[k] = byName.get(k);
  Object.defineProperty(out, TO_STRING, { value: () => `{${Object.keys(out).map((k) => `${k}=`).join(', ')}}`, enumerable: false });
  // A for loop over it gives the values; HubSpot prints an unset one as "null" there.
  Object.defineProperty(out, Symbol.iterator, { value: function* () { for (const v of Object.values(out)) yield v ?? 'null'; }, enumerable: false });
  return out;
}

function hexRgb(hex: string): [number, number, number] | null {
  let h = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())?.[1];
  if (!h) return null;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h!.slice(i, i + 2), 16)) as [number, number, number];
}

/** {color, opacity, rgba, rgb, hex, css}; css is the color, or rgba(r, g, b, N%) below full opacity. */
export function themeColor(v: unknown): Values {
  const o = isObj(v) ? v : {};
  const color = typeof o.color === 'string' && o.color ? o.color : null;
  const opacity = typeof o.opacity === 'number' ? o.opacity : null;
  const c = color ? hexRgb(color) : null;
  if (!color || !c) return { color, opacity, rgba: null, rgb: null, hex: null, css: color ?? '' };
  const [r, g, b] = c;
  const op = opacity ?? 100;
  return {
    color, opacity,
    rgba: `rgba(${r}, ${g}, ${b}, ${op / 100})`,
    rgb: `rgb(${r}, ${g}, ${b})`,
    hex: color,
    css: op === 100 ? color : `rgba(${r}, ${g}, ${b}, ${op}%)`,
  };
}

/**
 * A font value. styles gains font-family (with the fallback), font-style
 * and text-decoration, and font-weight from the variant ("700"); style is
 * styles as CSS, and css is color, size, then the given styles and the
 * font family and weight.
 */
export function themeFont(v: unknown): Values {
  const o = isObj(v) ? v : {};
  const get = (k: string) => (has(o, k) && o[k] !== undefined ? o[k] : null);
  const font = typeof o.font === 'string' && o.font ? o.font : null;
  const out: Values = {
    font, font_set: get('font_set') ?? 'DEFAULT', styles: null, size: get('size'), size_unit: get('size_unit'),
    color: get('color'), variant: get('variant'), fallback: get('fallback'), line_height: get('line_height'),
    letter_spacing: get('letter_spacing'), casing: get('casing'), style: null, css: '',
  };
  if (!font) return out;
  const family = out.fallback ? `${font}, ${String(out.fallback)}` : font;
  const given = isObj(o.styles) ? o.styles : {};
  const variant = typeof out.variant === 'string' ? out.variant : '';
  const weight = /^\d+/.exec(variant)?.[0];
  const styles: Values = { ...given };
  if (!has(styles, 'font-family')) styles['font-family'] = family;
  if (weight && !has(styles, 'font-weight')) styles['font-weight'] = Number(weight);
  if (!has(styles, 'font-style')) styles['font-style'] = /italic/i.test(variant) ? 'italic' : 'normal';
  if (!has(styles, 'text-decoration')) styles['text-decoration'] = 'none';
  // HubSpot's order: HashMap order when styles were given, sorted otherwise.
  const keys = Object.keys(given).length ? hashSetOrder(Object.keys(styles)) : Object.keys(styles).sort();
  out.styles = Object.fromEntries(keys.map((k) => [k, styles[k]]));
  out.style = keys.map((k) => `${k}: ${String(styles[k])}`).join('; ');
  const decls = [
    ...Object.entries(given).filter(([k]) => k !== 'font-family').map(([k, x]) => `${k}: ${String(x)}`),
    `font-family: ${family}`,
    ...(weight && !has(given, 'font-weight') ? [`font-weight: ${weight}`] : []),
    ...(/italic/i.test(variant) && !has(given, 'font-style') ? ['font-style: italic'] : []),
  ];
  out.css = (out.color ? `color: ${String(out.color)};` : '') + (out.size != null ? `font-size: ${String(out.size)}${String(out.size_unit ?? '')};` : '') + decls.join('; ') + ';';
  return out;
}

const SIDES = ['top', 'right', 'bottom', 'left'];

/** A spacing value gains css: padding then margin, each top, right, bottom, left, one per line. */
export function themeSpacing(v: unknown): Values {
  const o = isObj(v) ? { ...v } : {};
  let css = '';
  for (const prop of ['padding', 'margin']) {
    const p = o[prop];
    if (!isObj(p)) continue;
    for (const side of SIDES) {
      const s = p[side];
      if (isObj(s) && s.value !== undefined && s.value !== null && s.value !== '') css += `${prop}-${side}: ${String(s.value)}${String(s.units ?? '')};\n`;
    }
  }
  return { ...o, css };
}

function merge(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over;
  const out: Values = { ...base };
  for (const [k, v] of Object.entries(over)) if (k !== '__proto__') out[k] = merge(base[k], v);
  return out;
}

type Warn = (message: string) => void;
const OBJECT_FIELDS: Record<string, string> = {
  color: '{"color": "#336699", "opacity": 100}',
  font: '{"font": "Lato", "size": 16, "size_unit": "px"}',
  spacing: '{"padding": {"top": {"value": 10, "units": "px"}}}',
};

/** The value of one field, with an optional setting laid over its default. */
function fieldValue(f: ThemeField, setting: unknown, path: string, warn: Warn): unknown {
  if (f.type === 'group') return groupValue(Array.isArray(f.children) ? f.children : [], setting, `${path}.`, warn);
  const example = OBJECT_FIELDS[String(f.type)];
  if (example && setting !== undefined && !isObj(setting)) {
    warn(`theme setting ${path}: a ${String(f.type)} field's value is an object, such as ${example}, so this setting is ignored`);
    setting = undefined;
  }
  const raw = setting === undefined ? copyTree(f.default) : merge(copyTree(f.default), setting);
  switch (f.type) {
    case 'color': return themeColor(raw);
    case 'font': return themeFont(raw);
    case 'spacing': return raw === undefined ? null : themeSpacing(raw);
    default: return raw === undefined ? null : raw;
  }
}

function groupValue(fields: unknown[], settings: unknown, prefix: string, warn: Warn): Values {
  const s = isObj(settings) ? settings : {};
  const entries: Array<[string, unknown]> = [];
  for (const f of fields) {
    if (!isObj(f) || typeof f.name !== 'string' || !f.name || f.name === '__proto__') continue;
    entries.push([f.name, fieldValue(f as ThemeField, has(s, f.name) ? s[f.name] : undefined, prefix + f.name, warn)]);
  }
  const names = new Set(entries.map(([k]) => k));
  for (const k of Object.keys(s)) {
    if (!names.has(k)) warn(`theme setting ${prefix}${k}: fields.json has no such field, so it's ignored`);
  }
  if (settings !== undefined && !isObj(settings)) warn(`theme setting ${prefix.replace(/\.$/, '')}: a group's value is an object of its fields, so this setting is ignored`);
  return themeDict(entries);
}

/**
 * The theme values for a fields.json list, with settings laid over the
 * defaults. The settings aren't changed or shared with the result.
 */
export function themeValues(fields: unknown, settings?: Record<string, unknown>, warn: Warn = () => {}): Values {
  return groupValue(Array.isArray(fields) ? fields : [], settings === undefined ? undefined : copyTree(settings), '', warn);
}

/** The nearest folder above `page` (from the loader's root) with a theme.json, or null. */
export function themeRoot(ctx: RenderContext, page = ctx.page): string | null {
  const loader = ctx.env.loader;
  if (!loader) return null;
  let dir = posix.dirname(page.replace(/^\/+/, ''));
  for (;;) {
    const name = dir === '.' || dir === '' ? 'theme.json' : `${dir}/theme.json`;
    if (loader.resolve(name)) return dir === '.' ? '' : dir;
    if (dir === '.' || dir === '' || dir === '/') return null;
    dir = posix.dirname(dir);
  }
}

export interface ThemeOptions {
  /** Theme settings, as set in HubSpot's theme editor: laid over the fields' defaults. */
  themeSettings?: Record<string, unknown>;
}

/**
 * The theme's fields: its fields.json, or for a child theme without one, its
 * parent's (theme.json "extends", a path from the root). Null with a warning
 * when they can't be read.
 */
function themeFields(ctx: RenderContext, root: string, seen = new Set<string>()): unknown[] | null {
  const loader = ctx.env.loader!;
  const file = (name: string) => (root ? `${root}/${name}` : name);
  const r = loader.resolve(file('fields.json'));
  if (!r) {
    let parent: unknown;
    try { parent = (JSON.parse(loader.resolve(file('theme.json'))?.load() ?? '{}') as Values).extends; } catch { parent = undefined; }
    if (typeof parent !== 'string' || !parent) return [];
    if (parent.startsWith('@hubspot/')) {
      ctx.warn(`theme extends ${parent}, a HubSpot theme that isn't available locally, so theme only has your settings; copy its fields.json into ${root || 'the theme'} to use its defaults`);
      return [];
    }
    const p = parent.replace(/^\/+|\/+$/g, '');
    if (seen.has(p) || !loader.resolve(`${p}/theme.json`)) {
      ctx.warn(`theme extends "${parent}", which isn't a theme folder under the root (or extends itself), so theme has no defaults`);
      return [];
    }
    seen.add(p);
    return themeFields(ctx, p, seen);
  }
  let text: string;
  try { text = r.load(); } catch (e) {
    ctx.warn(`Couldn't read ${r.name}, so theme is empty: ${(e as Error).message}`);
    return null;
  }
  let fields: unknown;
  try { fields = JSON.parse(text); } catch (e) {
    ctx.warn(`${r.name} isn't valid JSON, so theme is empty: ${(e as Error).message}`);
    return null;
  }
  if (!Array.isArray(fields)) {
    ctx.warn(`${r.name} should be a list of fields, so theme is empty`);
    return null;
  }
  return fields;
}

export function registerTheme(env: Environment, opts: ThemeOptions = {}): void {
  // Copied now, so later changes to the caller's object don't show up.
  const themeSettings = opts.themeSettings === undefined ? undefined : copyTree(opts.themeSettings);
  env.addLazyGlobal('theme', (ctx) => {
    const root = themeRoot(ctx);
    if (root === null) {
      if (themeSettings) ctx.warn(`Theme settings were given, but there's no theme.json in a folder above ${ctx.page} (within the root), so theme is {}; make the root the theme's folder or one above it`);
      return {};
    }
    const fields = themeFields(ctx, root);
    if (!fields) return {};
    return themeValues(fields, themeSettings, (m) => ctx.warn(m));
  });
}
