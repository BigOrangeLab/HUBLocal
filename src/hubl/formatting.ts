// SPDX-License-Identifier: GPL-3.0-or-later
//
// HubSpot-only helpers that need no portal data: the convert_rgb and
// format_currency filters, and the color_contrast, locale_name,
// format_date/format_time/format_datetime and to_local_time functions.
// What each returns was checked on a HubSpot portal (the fmt_* cases in
// oracle/hubspot-cases.json).

import type { Environment, RenderContext } from '../core/environment.ts';
import { isFloat, isNum, isString, isUndefined, JDouble, Kwargs, splitKwargs, str, toStr, ZonedDate } from '../core/runtime.ts';

/**
 * The hex digits of a color, as color_variant and convert_rgb read it: one
 * leading "#" removed and 3 digits doubled. `null` when it isn't 3 or 6
 * characters long, `false` when it is but they aren't hex.
 */
function hexDigits(input: string): string | null | false {
  let hex = input.startsWith('#') ? input.slice(1) : input;
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length !== 6) return null;
  return /^[0-9a-f]{6}$/i.test(hex) ? hex : false;
}

const rgbOf = (hex: string): [number, number, number] => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/**
 * |convert_rgb: "#ff8800" is "255, 136, 0" ("#f80" too). Six characters that
 * aren't hex give ""; any other value comes back with a "#" in front of it
 * once one leading "#" is removed ("" is "#", "#ff00" stays "#ff00", none is
 * "#null"), as on HubSpot.
 */
export function convertRgb(ctx: RenderContext, v: unknown): string {
  const input = v === null || isUndefined(v) ? 'null' : toStr(v);
  const hex = hexDigits(input);
  if (hex === false) {
    ctx.warn(`convert_rgb("${input}"): not a hex color such as "#336699" (color names don't work); HubSpot renders nothing`);
    return '';
  }
  if (hex === null) {
    ctx.warn(`convert_rgb("${input}"): not a hex color such as "#336699", so HubSpot prints it with a "#" in front`);
    return `#${input.startsWith('#') ? input.slice(1) : input}`;
  }
  return rgbOf(hex).join(', ');
}

function luminance(hex: string): number {
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = rgbOf(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * color_contrast(a, b, rating="AA"): whether the two colors' WCAG contrast
 * ratio reaches 4.5, or 7.5 for "AAA". Those thresholds were found on a
 * portal (WCAG's own AAA level is 7); every other rating counts as "AA".
 */
export function colorContrast(ctx: RenderContext, args: unknown[]): boolean | null {
  if (args.length < 2) {
    ctx.warn('color_contrast needs two colors, such as color_contrast("#ffffff", "#336699"); HubSpot renders nothing');
    return null;
  }
  if (args.length > 3) {
    ctx.warn('color_contrast takes two colors and a rating ("AA" or "AAA"); with more, HubSpot gives false');
    return false;
  }
  const [a, b] = args.slice(0, 2).map((x) => (x === null || isUndefined(x) ? false : hexDigits(toStr(x))));
  if (!a || !b) {
    ctx.warn('color_contrast needs hex colors such as "#336699"; HubSpot gives false for anything else');
    return false;
  }
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  const ratio = (hi + 0.05) / (lo + 0.05);
  return ratio >= (toStr(args[2] ?? 'AA') === 'AAA' ? 7.5 : 4.5);
}

/**
 * locale_name(code, in_locale=code): "Français - Canada", the language and
 * region named in `in_locale`. HubSpot shows numeric regions as they are
 * ("Spanish - 419"), calls zh-TW "Chinese - Traditional", and gives "" for
 * codes it doesn't know, or with a script ("sr-Cyrl-ME").
 */
export function localeName(code: unknown, inLocale: unknown): string {
  const m = /^([a-z]{2,3})(?:[-_]([a-z]{2}|\d{3}))?$/i.exec(toStr(code));
  if (!m) return '';
  const lang = m[1].toLowerCase();
  const region = m[2]?.toUpperCase();
  const display = (toStr(inLocale ?? '') || `${lang}${region && /^[A-Z]/.test(region) ? `-${region}` : ''}`).replace(/_/g, '-');
  let languages: Intl.DisplayNames;
  let regions: Intl.DisplayNames;
  try {
    languages = new Intl.DisplayNames([display], { type: 'language', fallback: 'none' });
    regions = new Intl.DisplayNames([display], { type: 'region', fallback: 'none' });
  } catch { return ''; }
  const name = languages.of(lang);
  if (!name) return '';
  const cap = name.charAt(0).toLocaleUpperCase(display) + name.slice(1);
  if (!region) return cap;
  if (/^\d+$/.test(region)) return `${cap} - ${region}`;
  if (lang === 'zh' && region === 'TW') return `${cap} - Traditional`;
  const r = regions.of(region);
  return r ? `${cap} - ${r}` : '';
}

export interface FormattingOptions { timeZone?: string }

export function registerFormatting(env: Environment, opts: FormattingOptions = {}): void {
  env.addFilter('convert_rgb', (v, _a, _kw, ctx) => convertRgb(ctx, v));

  // |format_currency(locale, currency): the older form of format_currency_value.
  // On HubSpot a whole number has no decimals ($3) and any other number two
  // ($3.00 for 3.0), numeric text counts as a number, and other text comes
  // back as it was.
  env.addFilter('format_currency', (v, a, kw, ctx) => {
    let n: number;
    let whole: boolean;
    if (isNum(v)) {
      n = Number(v instanceof JDouble ? v.value : v);
      whole = !isFloat(v);
    } else if (isString(v) && /^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(str(v))) {
      n = Number(str(v));
      whole = !str(v).includes('.');
    } else return v;
    const locale = a[0] ?? kw.locale;
    const currency = a[1] ?? kw.currency;
    const digits = whole ? 0 : 2;
    const options: Record<string, unknown> = { minDecimalDigits: digits, maxDecimalDigits: digits };
    if (locale !== undefined && locale !== null) options.locale = locale;
    if (currency !== undefined && currency !== null) options.currency = currency;
    return ctx.callFilter('format_currency_value', n, [], options);
  });

  env.addGlobal('color_contrast', function (this: RenderContext, ...all: unknown[]) {
    if (all.some((x) => x instanceof Kwargs)) {
      this.warn('color_contrast takes no keyword arguments; pass them in order: color_contrast("#ffffff", "#336699", "AA")');
      return false;
    }
    return colorContrast(this, all);
  });
  env.addGlobal('locale_name', function (this: RenderContext, ...all: unknown[]) {
    const { args } = splitKwargs(all);
    const out = localeName(args[0], args[1]);
    if (!out) this.warn(`locale_name("${toStr(args[0])}"): not a language code such as "fr-ca" or "de"; HubSpot renders nothing`);
    return out;
  });
  // The functions take the date first, then the filter's arguments.
  for (const name of ['format_date', 'format_time', 'format_datetime']) {
    env.addGlobal(name, function (this: RenderContext, ...all: unknown[]) {
      const { args, kwargs } = splitKwargs(all);
      return this.callFilter(name, args[0], args.slice(1), kwargs);
    });
  }
  // to_local_time(date): a date stays as it is (in its own zone);
  // milliseconds become a date in the portal's time zone. Anything else,
  // or a second argument, gives "".
  const tz = opts.timeZone ?? 'UTC';
  env.addGlobal('to_local_time', function (this: RenderContext, ...all: unknown[]) {
    if (all.length !== 1) {
      this.warn('to_local_time takes one date or a number of milliseconds; HubSpot renders nothing otherwise');
      return null;
    }
    const v = all[0];
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v;
    if (typeof v === 'number' && Number.isInteger(v)) return new ZonedDate(v, tz);
    const shown = v === null || isUndefined(v) ? 'none' : isString(v) ? `"${str(v)}"` : toStr(v);
    this.warn(`to_local_time(${shown}): needs a date or whole milliseconds; HubSpot renders nothing`);
    return null;
  });
}
