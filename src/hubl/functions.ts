// SPDX-License-Identifier: GPL-3.0-or-later
//
// Small HubL functions that need no data: color_variant, type,
// resize_image_url and unixtimestamp. What each returns was checked on a
// HubSpot portal (the fn_* cases in oracle/hubspot-cases.json).

import type { Environment, RenderContext } from '../core/environment.ts';
import { isDict, isFloat, isNum, isString, isUndefined, JDouble, Kwargs, str, toStr } from '../core/runtime.ts';
import { toDate } from '../core/dates.ts';

/** A whole number from a number or numeric text, truncated toward zero; null otherwise. */
function wholeNumber(v: unknown): number | null {
  if (isNum(v)) return Math.trunc(Number(v instanceof JDouble ? v.value : v));
  if (isString(v)) {
    const s = str(v).trim();
    if (s !== '' && !Number.isNaN(Number(s))) return Math.trunc(Number(s));
  }
  return null;
}

/**
 * color_variant(color, amount): adds amount to each of red, green and blue,
 * kept within 0..255. "#f00" and "ff0000" work. A value that isn't 6 hex
 * digits long once "#" is removed (and 3 digits doubled) comes back as it
 * was ("#12345678", "rgb(1,2,3)"); 6 characters that aren't hex ("#GGGGGG",
 * or "red" doubled to "rreedd") give "", as does an amount that isn't a number.
 */
export function colorVariant(ctx: RenderContext, color: unknown, amount: unknown): string {
  if (color === null || isUndefined(color) || color === undefined) {
    ctx.warn('color_variant needs a color, such as color_variant("#336699", -20)');
    return '';
  }
  const input = toStr(color);
  const n = typeof amount === 'boolean' ? null : wholeNumber(amount);
  if (n === null) {
    ctx.warn(`color_variant("${input}", ${amount === undefined ? '' : toStr(amount)}): the amount must be a number, such as 20 or -20; HubSpot renders nothing`);
    return '';
  }
  let hex = input.replace(/#/g, '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length !== 6) {
    if (input) ctx.warn(`color_variant("${input}"): not a hex color such as "#336699", so HubSpot returns it unchanged`);
    return input;
  }
  if (!/^[0-9a-f]{6}$/i.test(hex)) {
    ctx.warn(`color_variant("${input}"): not a hex color such as "#336699" (color names don't work); HubSpot renders nothing`);
    return '';
  }
  const ch = (i: number) => Math.max(0, Math.min(255, parseInt(hex.slice(i, i + 2), 16) + n)).toString(16).padStart(2, '0');
  return `#${ch(0)}${ch(2)}${ch(4)}`;
}

/** type(value): the Java-ish type name HubSpot prints. */
export function typeName(v: unknown): string {
  if (v === null || v === undefined || isUndefined(v)) return 'null';
  if (typeof v === 'boolean') return 'bool';
  if (isString(v)) return 'str';
  if (isNum(v)) return isFloat(v) ? 'float' : 'long';
  if (v instanceof Date) return 'datetime';
  if (Array.isArray(v)) return 'list';
  if (typeof v === 'function') return 'null'; // macros and functions are "null" too
  if (isDict(v) || v instanceof Map) return 'dict';
  return 'null';
}

/** Hosts HubSpot serves file-manager files from (checked: f.hubspotusercontent-na2.net, f.hubspotusercontent40.net, cdn2.hubspot.net). */
const FILE_HOST = /(^|\.)(hubspotusercontent[a-z0-9-]*\.net|hubspot\.net)$/i;

/**
 * resize_image_url(url, width, height, length, upscale, upsize): HubSpot's
 * image resizing URL for a file-manager image. Other URLs come back
 * unchanged. Sizes of 0 are left out; with no size at all, HubSpot gives "".
 */
export function resizeImageUrl(ctx: RenderContext, args: unknown[]): string {
  const url = toStr(args[0] ?? '');
  if (!url) return '';
  const sizes = (['width', 'height', 'length'] as const).map((name, i) => [name, wholeNumber(args[i + 1]) ?? 0] as const).filter(([, n]) => n > 0);
  const flags = (['upscale', 'upsize'] as const).filter((_, i) => args[i + 4] === true);
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  if (!FILE_HOST.test(u.hostname)) return url;
  const m = /^\/(?:hub\/(\d+)\/hubfs|hubfs\/(\d+))\/(.+)$/.exec(u.pathname);
  if (!m) return url;
  if (!sizes.length) {
    ctx.warn(`resize_image_url("${url}") needs a width, height or length; HubSpot renders nothing`);
    return '';
  }
  const rest = decodeURIComponent(m[3]);
  const name = rest.slice(rest.lastIndexOf('/') + 1);
  const query = [u.search.slice(1), ...sizes.map(([k, n]) => `${k}=${n}`), ...flags.map((f) => `${f}=true`), `name=${name}`].filter(Boolean).join('&');
  return `${u.protocol}//${u.host}/hub/${m[1] ?? m[2]}/hubfs/${rest}?${query}`;
}

export function registerFunctions(env: Environment): void {
  env.addGlobal('color_variant', function (this: RenderContext, ...args: unknown[]) {
    const a = args.filter((x) => !(x instanceof Kwargs));
    return colorVariant(this, a[0], a[1]);
  });
  env.addGlobal('type', function (this: RenderContext, ...args: unknown[]) {
    const a = args.filter((x) => !(x instanceof Kwargs));
    if (a.length !== 1) {
      this.warn(`type() takes one value, got ${a.length}; HubSpot renders nothing`);
      return null;
    }
    return typeName(a[0]);
  });
  env.addGlobal('resize_image_url', function (this: RenderContext, ...args: unknown[]) {
    if (args.some((x) => x instanceof Kwargs)) {
      this.warn('resize_image_url ignores keyword arguments on HubSpot (width=100 gives ""); pass them in order: resize_image_url(url, width, height, length, upscale, upsize)');
      return '';
    }
    return resizeImageUrl(this, args);
  });
  // unixtimestamp(): now; unixtimestamp(date): that date, in milliseconds.
  env.addGlobal('unixtimestamp', function (this: RenderContext, ...args: unknown[]) {
    const a = args.filter((x) => !(x instanceof Kwargs));
    if (!a.length || a[0] === null || isUndefined(a[0])) return Date.now();
    const d = toDate(a[0]);
    if (!d) {
      this.warn(`unixtimestamp(${toStr(a[0])}): not a date; HubSpot renders nothing`);
      return null;
    }
    return d.getTime();
  });
}
