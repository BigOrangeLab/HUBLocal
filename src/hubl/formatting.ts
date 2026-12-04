// SPDX-License-Identifier: GPL-3.0-or-later
//
// HubSpot-only helpers that need no portal data: the convert_rgb and
// format_currency filters, and the color_contrast, locale_name,
// format_date/format_time/format_datetime and to_local_time functions.
// What each returns was checked on a HubSpot portal (the fmt_* cases in
// oracle/hubspot-cases.json).

import type { Environment, RenderContext } from '../core/environment.ts';
import { isFloat, isNum, isString, isUndefined, JDouble, splitKwargs, str, toStr, ZonedDate } from '../core/runtime.ts';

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
 * A keyword argument counts as the next one in order (rating="AAA" works).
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
 * Languages Java's older (JRE) locale data names things in. HubSpot's
 * locale_name falls back to English for other known languages ("haw",
 * "fil"), and uses Cyrillic for Serbian ("sr-ME"), which fits that data
 * (checked on a portal: fmt_locale_name_fallback). Inferred from those
 * cases; the full list hasn't been checked one by one.
 */
const JAVA_DISPLAY_LANGUAGES = new Set('ar be bg ca cs da de el en es et fi fr ga he hi hr hu id is it ja ko lt lv mk ms mt nl no nb pl pt ro ru sk sl sq sr sv th tr uk vi zh'.split(' '));

/** The locale to name things in, as Java would: English for a language it has no names for, Cyrillic for Serbian. */
function displayLocale(tag: string): string {
  const l = new Intl.Locale(tag);
  if (!JAVA_DISPLAY_LANGUAGES.has(l.language)) return 'en';
  if (l.language === 'sr' && !l.script) return new Intl.Locale('sr', { script: 'Cyrl', region: l.region }).toString();
  return tag;
}

/**
 * locale_name(code, in_locale=code): "Français - Canada", the language and
 * region named in `in_locale`. As on HubSpot: numeric regions stay as they
 * are ("Spanish - 419"); zh-TW and zh-CN name the script ("Chinese -
 * Traditional", "中文 - 繁體"), zh-HK and zh-MO the short region name
 * ("Chinese - Hong Kong"); and an unknown code, one with a script
 * ("sr-Cyrl-ME"), or an unknown in_locale gives "".
 * Returns null when the code is fine but in_locale isn't.
 */
export function localeName(code: unknown, inLocale: unknown): string | null {
  const m = /^([a-z]{2,3})(?:[-_]([a-z]{2}|\d{3}))?$/i.exec(toStr(code));
  if (!m) return '';
  const lang = m[1].toLowerCase();
  const region = m[2]?.toUpperCase();
  const given = inLocale === undefined || inLocale === null ? '' : toStr(inLocale).replace(/_/g, '-');
  const display = given || `${lang}${region && /^[A-Z]/.test(region) ? `-${region}` : ''}`;
  let shown = 'en';
  let names: (type: 'language' | 'region' | 'script', s: string, short?: boolean) => string | undefined;
  try {
    const tag = Intl.getCanonicalLocales(display)[0];
    // A display language Intl doesn't know (such as "xx") would fall back to English; HubSpot gives "".
    if (given && !new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(new Intl.Locale(tag).language)) return null;
    shown = displayLocale(tag);
    names = (type, s, short) => new Intl.DisplayNames([shown], { type, fallback: 'none', ...(short ? { style: 'short' } : {}) }).of(s);
  } catch { return given ? null : ''; }
  const name = names('language', lang);
  if (!name) return '';
  const cap = name.charAt(0).toLocaleUpperCase(shown) + name.slice(1);
  if (!region) return cap;
  if (/^\d+$/.test(region)) return `${cap} - ${region}`;
  if (lang === 'zh' && (region === 'TW' || region === 'CN')) return `${cap} - ${names('script', region === 'TW' ? 'Hant' : 'Hans')}`;
  const r = names('region', region, region === 'HK' || region === 'MO');
  return r ? `${cap} - ${r}` : '';
}

/** Keyword arguments as HubSpot passes them to these functions: after the others, in order. */
function inOrder(all: unknown[]): unknown[] {
  const { args, kwargs } = splitKwargs(all);
  return [...args, ...Object.values(kwargs)];
}

export interface FormattingOptions { timeZone?: string }

export function registerFormatting(env: Environment, opts: FormattingOptions = {}): void {
  env.addFilter('convert_rgb', (v, _a, _kw, ctx) => convertRgb(ctx, v));

  // |format_currency(locale, currency): the older form of format_currency_value.
  // On HubSpot a whole number has no decimals ($3) and any other number two
  // ($3.00 for 3.0), rounded half to even ($0.12 for 0.125); numeric text
  // counts as a number, and other text comes back as it was. A locale Java
  // doesn't know uses its root format ("$ 1,234.50", with a no-break space);
  // a currency it doesn't know gives "".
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
    const given = a[0] ?? kw.locale;
    // A given locale is read as Java's Locale.forLanguageTag reads it: "de_DE" isn't a tag, so it's the root locale.
    const tag = given === undefined || given === null ? (ctx.env.options.locale ?? 'en-US').replace(/_/g, '-') : toStr(given);
    const cur = a[1] ?? kw.currency;
    // The portal's own currency (--currency) is always upper case on HubSpot; a given one is checked as written.
    const currency = cur === undefined || cur === null ? (ctx.env.options.currency ?? 'USD').toUpperCase() : toStr(cur);
    const digits = whole ? 0 : 2;
    const opts: Intl.NumberFormatOptions = { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits, roundingMode: 'halfEven' };
    // Java's Currency.getInstance wants the upper-case code; "eur" fails.
    try { if (!/^[A-Z]{3}$/.test(currency)) throw new Error(); new Intl.NumberFormat('en', opts); } catch {
      ctx.warn(`format_currency: "${currency}" isn't a currency code such as "USD" or "EUR"; HubSpot renders nothing`);
      return '';
    }
    let known = false;
    try { known = !tag.includes('_') && !!new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(new Intl.Locale(Intl.getCanonicalLocales(tag)[0]).language); } catch { /* not a locale */ }
    if (!known) {
      ctx.warn(`format_currency: "${tag}" isn't a locale such as "en-US" (with a hyphen), so HubSpot uses its root format`);
      const parts = new Intl.NumberFormat('en', { ...opts, currencyDisplay: 'narrowSymbol' }).formatToParts(n);
      const sign = parts.filter((p) => p.type === 'minusSign').map((p) => p.value).join('');
      // The root locale's yen is the full-width sign (checked on a portal).
      const symbol = currency === 'JPY' ? '\uffe5' : parts.filter((p) => p.type === 'currency').map((p) => p.value).join('');
      const number = parts.filter((p) => !['currency', 'minusSign', 'literal'].includes(p.type)).map((p) => p.value).join('');
      return `${sign}${symbol}\u00a0${number}`;
    }
    return new Intl.NumberFormat(tag, opts).format(n);
  });

  env.addGlobal('color_contrast', function (this: RenderContext, ...all: unknown[]) {
    return colorContrast(this, inOrder(all));
  });
  env.addGlobal('locale_name', function (this: RenderContext, ...all: unknown[]) {
    const args = inOrder(all);
    const out = localeName(args[0], args[1]);
    if (out === null) this.warn(`locale_name: "${toStr(args[1])}" isn't a language to name it in, such as "en" or "fr"; HubSpot renders nothing`);
    else if (!out) this.warn(`locale_name("${toStr(args[0])}"): not a language code such as "fr-ca" or "de" (with no script); HubSpot renders nothing`);
    return out ?? '';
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
    // Dates reach about 275,000 years either side of 1970.
    if (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 8.64e15) return new ZonedDate(v, tz);
    const shown = v === null || isUndefined(v) ? 'none' : v instanceof Date ? 'an invalid date' : isString(v) ? `"${str(v)}"` : String(toStr(v));
    this.warn(`to_local_time(${shown}): needs a date or whole milliseconds; HubSpot renders nothing`);
    return null;
  });
}
