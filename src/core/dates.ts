// SPDX-License-Identifier: GPL-3.0-or-later
//
// Date helpers for HubL's date filters. HubSpot represents datetimes as
// epoch milliseconds; we accept numbers, Date objects and ISO strings.
// Formatting supports strftime (datetimeformat) and Java DateTimeFormatter
// patterns (format_date / format_datetime / format_time).

import { isString, isUndefined, str, ZonedDate } from './runtime.ts';
import { ExpressionAbort } from './errors.ts';

/** A Date, or null if it's out of range (NaN, Infinity, beyond ±8.64e15 ms). */
const valid = (d: Date): Date | null => (Number.isNaN(d.getTime()) ? null : d);

/** Date.UTC, but years 0 to 99 stay as they are (Date.UTC reads them as 1900 to 1999). Year 0 is 1 BC, as in Java. */
export function utc(y: number, mo = 0, d = 1, h = 0, mi = 0, sec = 0, ms = 0): number {
  const t = new Date(0);
  t.setUTCFullYear(y, mo, d);
  t.setUTCHours(h, mi, sec, ms);
  return t.getTime();
}

const ZONELESS = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/;

const ISO_ZONED = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?) ?(Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * An ISO 8601 date or date-time as epoch milliseconds, for HubDB imports.
 * One with no zone is UTC, like HubSpot's default zone (JavaScript would read
 * "2026-01-02T10:00" in the machine's own zone). A space may replace the T,
 * and the zone may be Z, UTC, GMT or an offset. Anything else, such as
 * "12/3/26" or "Dec 3", is NaN: Date.parse would guess, in local time.
 */
/** NaN for an impossible calendar date: Date.parse rolls "2026-02-30" over to March 2. */
function checked(ymd: string, t: number): number {
  const [y, mo, d] = ymd.split('-').map(Number);
  const u = new Date(utc(y, mo - 1, d));
  return u.getUTCMonth() === mo - 1 && u.getUTCDate() === d ? t : NaN;
}

export function parseDateString(s: string): number {
  const t = s.trim();
  const m = ZONELESS.exec(t);
  if (m) return checked(m[1], Date.parse(`${m[1]}T${m[2] ?? '00:00'}Z`));
  const z = ISO_ZONED.exec(t);
  if (!z) return NaN;
  // SQL exports write "2026-01-02 10:30:00+00" (Postgres), "+00:00" or "UTC": normalize to ISO.
  const zone = /^(utc|gmt)$/i.test(z[3]) ? 'Z' : /^[+-]\d{2}$/.test(z[3]) ? `${z[3]}:00` : z[3].toUpperCase();
  return checked(z[1], Date.parse(`${z[1]}T${z[2]}${zone}`));
}

export function toDate(v: unknown): Date | null {
  if (v instanceof Date) return valid(v);
  if (typeof v === 'number') return valid(new Date(v));
  if (isString(v)) {
    const s = str(v).trim();
    if (!s) return null;
    if (/^-?\d+$/.test(s)) return valid(new Date(Number(s)));
    const t = parseDateString(s);
    return Number.isNaN(t) ? null : valid(new Date(t));
  }
  if (v && typeof v === 'object' && !isUndefined(v)) {
    const o = v as Record<string, unknown>;
    if (typeof o.timestamp === 'number') return valid(new Date(o.timestamp));
  }
  return null;
}

export interface DateParts {
  year: number; month: number; day: number;
  hour: number; minute: number; second: number; ms: number;
  weekday: number; // 0 = Sunday
  offsetMinutes: number;
  tz: string;
}

const partsCache = new Map<string, Intl.DateTimeFormat>();

export function dateParts(d: Date, tz = 'UTC'): DateParts {
  let fmt = partsCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', era: 'short',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
    });
    partsCache.set(tz, fmt);
  }
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const parts = {
    // Intl gives the year of the era: 10 BC is year -9, as in Java.
    year: p.era === 'BC' || p.era === 'B' ? 1 - Number(p.year) : Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second), ms: d.getUTCMilliseconds(),
    weekday: wd, tz, offsetMinutes: 0,
  };
  const asUtc = utc(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, parts.ms);
  // Not rounded: old local mean times have seconds (Brussels in 1890 was +00:17:30).
  parts.offsetMinutes = (asUtc - d.getTime()) / 60000;
  return parts;
}

/**
 * Java's root locale, for a locale tag Java can't read ("de_DE": Locale.forLanguageTag
 * wants hyphens). Its names are English abbreviations at every width ("Dec", "Thu").
 */
export const ROOT_LOCALE = 'und';

function names(locale: string, kind: 'month' | 'weekday', width: 'long' | 'short' | 'narrow'): string[] {
  if (locale === ROOT_LOCALE && width === 'long') width = 'short';
  const f = new Intl.DateTimeFormat(locale === ROOT_LOCALE ? 'en' : locale, { [kind]: width, timeZone: 'UTC' });
  if (kind === 'month') return Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2021, i, 15))));
  // 2021-08-01 was a Sunday
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2021, 7, 1 + i))));
}

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');

function dayOfYear(p: DateParts): number {
  return Math.floor((utc(p.year, p.month - 1, p.day) - utc(p.year, 0, 1)) / 86400000) + 1;
}

/** An offset in minutes (possibly with seconds, for local mean time) as sign, hours, minutes and seconds. */
function offsetParts(mins: number): { sign: string; h: number; m: number; s: number } {
  const secs = Math.round(Math.abs(mins) * 60);
  return { sign: mins >= 0 ? '+' : '-', h: Math.floor(secs / 3600), m: Math.floor(secs / 60) % 60, s: secs % 60 };
}

/**
 * "+05:30" or "+0530". Seconds only with `seconds` and when not zero, as
 * Java's +HH:MM:ss and +HHMMss patterns; +HH:MM and +HHMM drop them.
 */
function offsetString(mins: number, colon = false, seconds = false): string {
  const o = offsetParts(mins);
  const sep = colon ? ':' : '';
  return o.sign + pad(o.h) + sep + pad(o.m) + (seconds && o.s ? sep + pad(o.s) : '');
}

/**
 * datetimeformat, as Jinjava's StrftimeFormatter does it: "short", "medium",
 * "long" or "full" is a localized style; a format without "%" is a Java
 * pattern; otherwise each %code becomes a Java pattern (%-code drops the
 * pattern's first letter, so %-d is "d" but %-e is nothing and %-y is the
 * four-digit year), %c/%x/%X are localized, and %OB is the standalone month.
 * Throws ExpressionAbort for an unknown code, as Jinjava fails the expression.
 */
/** tz null means Java's ZoneOffset.UTC, whose %Z is "Z" (today()); the default "UTC" prints "UTC". */
export function strftime(d: Date, fmt: string, tz: string | null = 'UTC', locale = 'en-US'): string {
  const zone = tz ?? undefined;
  const style = fmt.toLowerCase();
  if (STYLES.has(style)) return formatStyled(d, 'datetime', style, zone, locale);
  if (!fmt.includes('%')) return javaFormat(d, fmt, zone, locale);
  let out = '';
  for (let i = 0; i < fmt.length; i++) {
    if (fmt[i] !== '%' || i === fmt.length - 1) { out += fmt[i]; continue; }
    let c = fmt[++i];
    let strip = false;
    let nominative = false;
    if (c === '-') { strip = true; c = fmt[++i]; }
    if (c === 'O') { nominative = true; c = fmt[++i]; }
    if (c === undefined) throw new ExpressionAbort(`datetimeformat: the format "${fmt}" ends in the middle of a %code`);
    if (c === '%' && !nominative) { out += '%'; continue; }
    if (!nominative && (c === 'c' || c === 'x' || c === 'X')) {
      out += formatStyled(d, c === 'c' ? 'datetime' : c === 'x' ? 'date' : 'time', c === 'x' ? 'short' : 'medium', zone, locale);
      continue;
    }
    const pattern = nominative ? (c === 'B' ? 'LLLL' : undefined) : STRFTIME_TO_JAVA[c];
    if (pattern === undefined) {
      throw new ExpressionAbort(`datetimeformat: unknown format code "%${nominative ? 'O' : ''}${c}". HubSpot renders nothing for this expression`);
    }
    out += javaFormat(d, strip ? pattern.slice(1) : pattern, zone, locale);
  }
  return out;
}

// ---- Java pattern letters -------------------------------------------------

/**
 * How Java shows a zone id: "UTC+2" is "UTC+02:00" (prefix kept), "+2" is
 * "+02:00", a region stays as it is. Null if Java wouldn't accept it.
 */
export function javaZoneId(s: string): string | null {
  if (s === 'Z') return 'Z';
  const z = zoneId(s);
  if (!z) return null;
  const prefix = /^(UTC|GMT|UT)[+-]/.exec(s)?.[1];
  return prefix && /^[+-]\d{2}:\d{2}$/.test(z) ? prefix + z : z;
}

/**
 * A Java ZoneId as an Intl time zone, or null if Java wouldn't accept it:
 * region ids (Europe/Paris), UTC/GMT/UT/Z, offsets (+02:00) and UTC+2 forms.
 */
export function zoneId(s: string): string | null {
  const z = s;
  if (z === 'Z') return 'UTC';
  const off = /^(?:UTC|GMT|UT)?([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(z);
  if (off && (/^[+-]/.test(z) ? off[2].length === 2 : true)) {
    const h = Number(off[2]);
    const m = Number(off[3] ?? 0);
    if (h > 18 || m > 59) return null;
    return `${off[1]}${pad(h)}:${pad(m)}`;
  }
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(z)) return null;
  // Every part of a tz id starts with a capital ("US/Eastern"); Java's ids are case-sensitive, Intl's aren't.
  if (z.split('/').some((part) => /^[a-z]/.test(part))) return null;
  try {
    // Java's ids are case-sensitive ("utc" and "asia/tokyo" fail on HubSpot); Intl's aren't.
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: z }).resolvedOptions().timeZone;
    if (resolved !== z && resolved.toLowerCase() === z.toLowerCase()) return null;
    return z;
  } catch { return null; }
}

/** Midnight at the start of today in a zone, as Jinjava's today(). Null for a zone Java doesn't know. */
export function startOfToday(tz: string, now = Date.now()): Date | null {
  const z = zoneId(tz);
  if (!z) return null;
  const p = dateParts(new Date(now), z);
  return localToInstant(utc(p.year, p.month - 1, p.day), z);
}

// CLDR regions whose first week of the year needs 4 days (ISO style); elsewhere 1.
const MIN_DAYS_4 = new Set('AD AN AT AX BE BG CH CZ DE DK EE ES FI FJ FO FR GB GF GG GI GP GR HU IE IM IS IT JE LI LT LU MC MQ NL NO PL PT RE RU SE SJ SK SM VA'.split(' '));

/** Java's WeekFields.of(locale): first day of the week (0 = Sunday) and minimal days in week 1. */
function weekFields(locale: string): { firstDay: number; minDays: number } {
  try {
    const loc = new Intl.Locale(locale);
    // Java's week data is per country: a bare language ("fr") or the root locale gets the default, Sunday and 1.
    if (!loc.region) return { firstDay: 0, minDays: 1 };
    const info = (loc as unknown as { getWeekInfo?: () => { firstDay: number; minimalDays?: number } }).getWeekInfo?.();
    const region = loc.maximize().region ?? '';
    return { firstDay: (info?.firstDay ?? 7) % 7, minDays: info?.minimalDays ?? (MIN_DAYS_4.has(region) ? 4 : 1) };
  } catch { return { firstDay: 0, minDays: 1 }; }
}

/** Week-based year and week number (pattern letters Y and w). */
function weekOfYear(p: DateParts, locale: string): { year: number; week: number } {
  const { firstDay, minDays } = weekFields(locale);
  const dayNo = (y: number, m: number, d: number) => Math.floor(utc(y, m - 1, d) / 86400000);
  const week1Start = (y: number) => {
    const jan1 = dayNo(y, 1, 1);
    const offset = (new Date(jan1 * 86400000).getUTCDay() - firstDay + 7) % 7;
    return 7 - offset >= minDays ? jan1 - offset : jan1 - offset + 7;
  };
  const today = dayNo(p.year, p.month, p.day);
  let year = p.year;
  if (today < week1Start(year)) year--;
  else if (today >= week1Start(year + 1)) year++;
  return { year, week: Math.floor((today - week1Start(year)) / 7) + 1 };
}

function zoneName(d: Date, tz: string, locale: string, width: 'short' | 'long'): string {
  // ICU falls back to the region's default script for zone names (sr-Cyrl-ME gives
  // Latin), so with an explicit script, ask for language + script.
  let loc = locale === ROOT_LOCALE ? 'en' : locale;
  try { const l = new Intl.Locale(loc); if (l.script) loc = `${l.language}-${l.script}`; } catch { /* keep it */ }
  const p = new Intl.DateTimeFormat(loc, { timeZone: tz, timeZoneName: width }).formatToParts(d);
  return p.find((x) => x.type === 'timeZoneName')?.value ?? tz;
}

/** Java's localized offset: "GMT", "GMT+5", "GMT+5:30" (short) or "GMT+05:00" (full). */
function gmtOffset(mins: number, full: boolean): string {
  if (mins === 0) return 'GMT';
  const { sign, h, m, s } = offsetParts(mins);
  // Seconds show when they aren't zero ("GMT+0:17:30" for local mean time).
  const sec = s ? `:${pad(s)}` : '';
  return full ? `GMT${sign}${pad(h)}:${pad(m)}${sec}` : `GMT${sign}${h}${m || s ? ':' + pad(m) : ''}${sec}`;
}

const QUARTER_WORDS = ['1st', '2nd', '3rd', '4th'];

type PatternToken = { lit: string } | { letter: string; n: number };

/** Split a DateTimeFormatter pattern into letters and literal text ('' is a quote, inside or outside quotes). */
function patternTokens(pattern: string): PatternToken[] {
  const out: PatternToken[] = [];
  let i = 0;
  const lit = (s: string) => {
    const last = out[out.length - 1];
    if (last && 'lit' in last) last.lit += s; else out.push({ lit: s });
  };
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === "'") {
      if (pattern[i + 1] === "'") { lit("'"); i += 2; continue; }
      let j = i + 1;
      let s = '';
      while (j < pattern.length) {
        if (pattern[j] === "'") {
          if (pattern[j + 1] === "'") { s += "'"; j += 2; continue; }
          break;
        }
        s += pattern[j++];
      }
      lit(s);
      i = j + 1;
      continue;
    }
    if (!/[A-Za-z]/.test(c)) { lit(c); i++; continue; }
    let n = 1;
    while (pattern[i + n] === c) n++;
    out.push({ letter: c, n });
    i += n;
  }
  return out;
}

// The most letters DateTimeFormatter.ofPattern accepts for each one (absent: unknown letter).
const MAX_LETTERS: Record<string, number> = {
  G: 5, u: 19, y: 19, Y: 19, D: 3, M: 5, L: 5, d: 2, Q: 5, q: 5, w: 2, W: 1, E: 5, e: 5, c: 5, F: 1, a: 1, B: 5,
  h: 2, K: 2, k: 2, H: 2, m: 2, s: 2, S: 9, A: 19, n: 19, N: 19, V: 2, v: 4, z: 4, O: 4, X: 5, x: 5, Z: 5,
};

/** Throw ExpressionAbort where DateTimeFormatter.ofPattern would reject the pattern. */
function checkPattern(pattern: string, tokens: PatternToken[]): void {
  const bad = (why: string) => { throw new ExpressionAbort(`Invalid date format "${pattern}": ${why}. HubSpot renders nothing for this expression`); };
  for (const t of tokens) {
    if ('lit' in t) { if (/[#{}]/.test(t.lit)) bad(`"${t.lit.match(/[#{}]/)![0]}" is reserved`); continue; }
    const max = MAX_LETTERS[t.letter];
    if (max === undefined) bad(`unknown pattern letter "${t.letter}" (put text in single quotes: 'at')`);
    if (t.n > max || (t.letter === 'V' && t.n !== 2) || ((t.letter === 'O' || t.letter === 'v') && t.n !== 1 && t.n !== 4) || (t.letter === 'c' && t.n === 2)) {
      bad(`too many "${t.letter}" letters`);
    }
  }
}

/** A year for y/u/Y with n letters: "-" when negative, "+" when n >= 4 and it has more digits than n. */
function yearText(y: number, n: number): string {
  const digits = String(Math.abs(y)).padStart(n, '0');
  return y < 0 ? `-${digits}` : n >= 4 && digits.length > n ? `+${digits}` : digits;
}

/**
 * Format with a Java DateTimeFormatter pattern (yyyy-MM-dd HH:mm, EEEE, MMMM, a, ...).
 * Throws ExpressionAbort for a pattern Java rejects (an unknown letter, too many letters).
 */
export function javaFormat(d: Date, pattern: string, zone?: string, locale = 'en-US'): string {
  // With no zone given, HubSpot formats in ZoneOffset.UTC, whose short name is "Z".
  const tz = zone ?? 'UTC';
  const p = dateParts(d, tz);
  const text = (kind: 'month' | 'weekday', n: number) => {
    const idx = kind === 'month' ? p.month - 1 : p.weekday;
    if (n === 5) return names(locale, kind, 'narrow')[idx];
    return names(locale, kind, n >= 4 ? 'long' : 'short')[idx];
  };
  const tokens = patternTokens(pattern);
  checkPattern(pattern, tokens);
  let out = '';
  for (const t of tokens) {
    if ('lit' in t) { out += t.lit; continue; }
    const { letter: c, n } = t;
    switch (c) {
      // y is the year of the era (10 BC is 0010), u the proleptic year (-0009).
      // With four or more letters a year longer than the pattern gets a "+"
      // (Java's SignStyle.EXCEEDS_PAD): 275760 as yyyy is "+275760".
      case 'y': { const y = p.year > 0 ? p.year : 1 - p.year; out += n === 2 ? pad(y % 100) : yearText(y, n); break; }
      case 'u': out += n === 2 ? pad(Math.abs(p.year) % 100) : yearText(p.year, n); break;
      case 'Y': { const y = weekOfYear(p, locale).year; out += n === 2 ? pad(Math.abs(y) % 100) : yearText(y, n); break; }
      case 'w': out += pad(weekOfYear(p, locale).week, n); break;
      case 'Q': case 'q': {
        const q = Math.floor((p.month - 1) / 3);
        out += n <= 2 ? pad(q + 1, n) : n === 3 ? `Q${q + 1}` : n === 4 ? `${QUARTER_WORDS[q]} quarter` : String(q + 1);
        break;
      }
      case 'M': case 'L': out += n >= 3 ? text('month', n) : pad(p.month, n); break;
      case 'd': out += pad(p.day, n); break;
      case 'D': out += pad(dayOfYear(p), n); break;
      case 'E': out += text('weekday', n); break;
      case 'e': case 'c':
        // Localized day of week: 1 is the locale's first day (Sunday in en-US, Monday in most of Europe).
        out += n >= 3 ? text('weekday', n) : pad(((p.weekday - weekFields(locale).firstDay + 7) % 7) + 1, n);
        break;
      case 'a': out += p.hour < 12 ? 'AM' : 'PM'; break;
      case 'H': out += pad(p.hour, n); break;
      case 'k': out += pad(p.hour || 24, n); break;
      case 'h': out += pad(p.hour % 12 || 12, n); break;
      case 'K': out += pad(p.hour % 12, n); break;
      case 'm': out += pad(p.minute, n); break;
      case 's': out += pad(p.second, n); break;
      case 'S': out += pad(p.ms, 3).slice(0, n).padEnd(n, '0'); break;
      case 'z': out += zone === undefined ? 'Z' : /^[+-]\d{2}:\d{2}$/.test(tz) ? tz : zoneName(d, tz, locale, n >= 4 ? 'long' : 'short'); break;
      case 'Z':
        out += n <= 3 ? offsetString(p.offsetMinutes) : n === 4 ? gmtOffset(p.offsetMinutes, true) : p.offsetMinutes === 0 ? 'Z' : offsetString(p.offsetMinutes, true, true);
        break;
      case 'O': out += gmtOffset(p.offsetMinutes, n >= 4); break;
      case 'X': case 'x': {
        if (c === 'X' && p.offsetMinutes === 0) { out += 'Z'; break; }
        // X/x: +HHmm (minutes when not zero), +HHMM, +HH:MM, +HHMMss, +HH:MM:ss.
        const s = offsetString(p.offsetMinutes, n === 3 || n === 5, n >= 4);
        out += n === 1 && offsetParts(p.offsetMinutes).m === 0 ? s.slice(0, 3) : s;
        break;
      }
      case 'V': out += tz; break;
      case 'G': out += p.year > 0 ? 'AD' : 'BC'; break;
      default: out += c.repeat(n);
    }
  }
  return out;
}

type Style = 'short' | 'medium' | 'long' | 'full';
// CLDR's root patterns, which Java uses for the root locale.
const ROOT_STYLES: Record<'date' | 'time', Record<Style, string>> = {
  date: { short: 'y-MM-dd', medium: 'y MMM d', long: 'y MMMM d', full: 'y MMMM d, EEEE' },
  time: { short: 'HH:mm', medium: 'HH:mm:ss', long: 'HH:mm:ss z', full: 'HH:mm:ss zzzz' },
};
const STYLES = new Set(['short', 'medium', 'long', 'full']);

/** Intl's parts, with the zone name in the locale's own script (ICU drops it for sr-Cyrl-ME). */
function styleParts(d: Date, loc: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormatPart[] {
  const parts = new Intl.DateTimeFormat(loc, opts).formatToParts(d);
  const lsr = /^([a-z]{2,3})-([A-Z][a-z]{3})-[A-Z]{2}$/.exec(loc);
  if (lsr && parts.some((p) => p.type === 'timeZoneName')) {
    const name = new Intl.DateTimeFormat(`${lsr[1]}-${lsr[2]}`, opts).formatToParts(d).find((p) => p.type === 'timeZoneName');
    if (name) for (const p of parts) if (p.type === 'timeZoneName') p.value = name.value;
  }
  return parts;
}

/**
 * Java's localized styles (DateTimeFormatter.ofLocalized...), used by
 * format_date/format_time/format_datetime and by datetimeformat("long").
 * Java joins a long or full date and time with its own separator for the
 * language ("December 3, 2026, 5:05:09 PM UTC", where Intl says "at"), and with no
 * zone given it formats in ZoneOffset.UTC, whose name is "Z".
 */
export function formatStyled(d: Date, kind: 'date' | 'time' | 'datetime', format: string | undefined, tz?: string, locale = 'en-US'): string {
  const f = format || 'medium';
  if (!STYLES.has(f)) return javaFormat(d, f, tz, locale);
  if (locale === ROOT_LOCALE) {
    const date = ROOT_STYLES.date[f as Style];
    const time = ROOT_STYLES.time[f as Style];
    return javaFormat(d, kind === 'date' ? date : kind === 'time' ? time : `${date} ${time}`, tz, locale);
  }
  const loc = locale.replace('_', '-');
  const timeZone = tz ?? 'UTC';
  const text = (parts: Intl.DateTimeFormatPart[]) => parts.map((p) => (p.type === 'timeZoneName' && tz === undefined ? 'Z' : p.value)).join('');
  // Keeps the narrow no-break space before AM/PM, which Java 20+ also emits.
  const fixAmPm = (s: string) => s.replace(/[\u00a0\u202f ](AM|PM)\b/g, '\u202f$1');
  if (kind === 'date') return text(styleParts(d, loc, { timeZone, dateStyle: f as Style }));
  const time = fixAmPm(text(styleParts(d, loc, { timeZone, timeStyle: f as Style })));
  if (kind === 'time') return time;
  if (f === 'short' || f === 'medium') return fixAmPm(text(styleParts(d, loc, { timeZone, dateStyle: f as Style, timeStyle: f as Style })));
  const date = text(styleParts(d, loc, { timeZone, dateStyle: f as Style }));
  let lang = 'en';
  let region = '';
  try { const l = new Intl.Locale(loc); lang = l.language; region = l.region ?? ''; } catch { /* keep en */ }
  if (lang === 'vi') return `${time} ${date}`;
  return `${date}${LONG_JOINERS.get(`${lang}-${region}`) ?? LONG_JOINERS.get(lang) ?? mediumGlue(d, loc)}${time}`;
}

// Java 21's separator between the date and the time in its long and full styles, by
// language (checked with OpenJDK 21). Vietnamese puts the time first, then a space.
const LONG_JOINERS = new Map<string, string>([
  ...'af am az bn cs da et eu fi ga gu hr hu id it ja kn ko ky lt lv ml mn ms my ne nl pa pl pt si sl sr sv sw te th tr ur zh zu'.split(' ').map((l) => [l, ' '] as const),
  ...'be bg bs ca cy de en es fil fr gl he hi hy is ka kk km lo mk mr nb ro ru sk sq ta uk uz'.split(' ').map((l) => [l, ', '] as const),
  ...'ar'.split(' ').map((l) => [l, '، '] as const),
  ...'el'.split(' ').map((l) => [l, ' - '] as const),
  ...'fa'.split(' ').map((l) => [l, '، ساعت '] as const),
  // Regional overrides, looked up before the language.
  ['pt-PT', ', '],
]);

/** The text between the date and the time in the locale's medium date-time format (", " in en-US). */
function mediumGlue(d: Date, loc: string): string {
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc, { timeZone: 'UTC', ...o }).format(d);
  const both = fmt({ dateStyle: 'medium', timeStyle: 'medium' });
  const date = fmt({ dateStyle: 'medium' });
  const time = fmt({ timeStyle: 'medium' });
  if (!both.startsWith(date) || !both.endsWith(time) || both.length < date.length + time.length) return ', ';
  return both.slice(date.length, both.length - time.length);
}

// US zone abbreviations Java's zone-text parser accepts, as region ids.
const ZONE_ABBR: Record<string, string> = {
  EST: 'America/New_York', EDT: 'America/New_York', CST: 'America/Chicago', CDT: 'America/Chicago',
  MST: 'America/Denver', MDT: 'America/Denver', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles',
  CET: 'CET', CEST: 'CET', EET: 'EET', EEST: 'EET', WET: 'WET', WEST: 'WET', BST: 'Europe/London',
};

// Jinjava's StrftimeFormatter: the Java pattern each strftime code stands for.
const STRFTIME_TO_JAVA: Record<string, string> = {
  a: 'EEE', A: 'EEEE', b: 'MMM', B: 'MMMM', d: 'dd', e: 'd', f: 'SSSSSS', H: 'HH', h: 'hh', I: 'hh', j: 'DDD',
  k: 'H', l: 'h', m: 'MM', M: 'mm', p: 'a', S: 'ss', U: 'ww', w: 'e', W: 'ww', y: 'yy', Y: 'yyyy', z: 'Z', Z: 'z',
};

/**
 * A format with a "%" is strftime, which Jinjava turns into a Java pattern
 * (%-d drops the zero padding). Other formats are Java patterns already.
 * Returns null for an unknown strftime code.
 */
export function strftimeToJava(format: string): string | null {
  if (!format.includes('%')) return format;
  let out = '';
  let lit = '';
  const flush = () => { if (lit) out += `'${lit.replace(/'/g, "''")}'`; lit = ''; };
  for (let i = 0; i < format.length; i++) {
    if (format[i] !== '%' || i === format.length - 1) { lit += format[i]; continue; }
    let c = format[++i];
    let strip = false;
    if (c === '-') { strip = true; c = format[++i]; }
    if (c === 'O') c = format[++i];
    if (c === '%') { lit += '%'; continue; }
    const p = STRFTIME_TO_JAVA[c];
    if (!p) return null;
    flush();
    // Like Jinjava's StrftimeFormatter, %- drops one letter from the pattern (%-d is d, %-B is MMM).
    out += strip ? p.slice(1) : p;
  }
  flush();
  return out;
}

/**
 * Parse a date string with a Java DateTimeFormatter pattern, as strtotime
 * does on HubSpot: the result must be a full ZonedDateTime, so the pattern
 * needs a date, a time of day and a zone, and every field must be in range.
 * With dateOnly (strtodate), only the date is needed and the result is
 * midnight UTC on that date. Returns null where Java would fail to parse.
 */
export function parseWithPattern(s: string, pattern: string, tz = 'UTC', dateOnly = false): Date | null {
  if (!pattern) return toDate(s);
  type Field = { letter: string; n: number };
  const fields: Field[] = [];
  let re = '';
  for (const t of patternTokens(pattern)) {
    if ('lit' in t) { re += escapeRe(t.lit); continue; }
    const { letter: c, n } = t;
    fields.push(t);
    switch (c) {
      // Fixed widths where Java uses them, so adjacent fields (yyyyMMdd) split as Java splits them.
      case 'y': case 'u': case 'Y': re += n === 2 ? '(\\d{2})' : n >= 4 ? `([-+]?\\d{${n},19})` : '([-+]?\\d{1,19})'; break;
      case 'M': case 'L': re += n >= 3 ? '(\\p{L}+\\.?)' : n === 2 ? '(\\d{2})' : '(\\d{1,19})'; break;
      case 'E': case 'G': re += '(\\p{L}+\\.?)'; break;
      case 'a': re += '(AM|PM|am|pm)'; break;
      case 'S': re += `(\\d{${n}})`; break;
      case 'X': case 'x': case 'Z': re += '(Z|[+-]\\d{2}(?::?\\d{2})?(?::?\\d{2})?|GMT(?:[+-]\\d{1,2}(?::?\\d{2})?)?)'; break;
      case 'O': re += '(GMT(?:[+-]\\d{1,2}(?::?\\d{2})?)?)'; break;
      case 'z': case 'V': re += '([A-Za-z][A-Za-z0-9_+\\-/]*)'; break;
      default: re += n === 1 ? '(\\d{1,19})' : `(\\d{${n}})`;
    }
  }
  const m = new RegExp('^' + re + '$', 'u').exec(s);
  if (!m) return null;
  const v: Record<string, number> = {};
  let pm: boolean | null = null;
  let offset: number | null = null;
  let zone: string | null = null;
  const monthNames = [names('en-US', 'month', 'long'), names('en-US', 'month', 'short')].map((l) => l.map((x) => x.toLowerCase()));
  for (const [idx, f] of fields.entries()) {
    const raw = m[idx + 1];
    switch (f.letter) {
      case 'y': case 'u': v.year = f.n === 2 ? 2000 + Number(raw) : Number(raw); break;
      case 'M': case 'L':
        if (f.n >= 3) {
          const k = raw.toLowerCase().replace(/\.$/, '');
          const mi = Math.max(monthNames[0].indexOf(k), monthNames[1].indexOf(k));
          if (mi < 0) return null;
          v.month = mi + 1;
        } else v.month = Number(raw);
        break;
      case 'd': v.day = Number(raw); break;
      case 'D': v.dayOfYear = Number(raw); break;
      case 'H': v.hour = Number(raw); break;
      case 'k': v.hour = Number(raw) % 24; if (Number(raw) < 1 || Number(raw) > 24) return null; break;
      case 'h': v.clockHour = Number(raw); if (v.clockHour < 1 || v.clockHour > 12) return null; break;
      case 'K': v.clockHour = Number(raw); if (v.clockHour > 11) return null; break;
      case 'm': v.minute = Number(raw); break;
      case 's': v.second = Number(raw); break;
      case 'S': v.ms = Number(raw.slice(0, 3).padEnd(3, '0')); break;
      case 'a': pm = raw.toLowerCase() === 'pm'; break;
      case 'X': case 'x': case 'Z': case 'O': {
        if (raw === 'Z' || raw === 'GMT') { offset = 0; break; }
        const mm = /([+-])(\d{1,2}):?(\d{2})?/.exec(raw)!;
        offset = (mm[1] === '-' ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3] ?? 0));
        break;
      }
      case 'z': case 'V': {
        const id = f.letter === 'z' ? (ZONE_ABBR[raw] ?? zoneId(raw)) : zoneId(raw);
        if (!id || (f.letter === 'V' && !raw.includes('/') && !/^(UTC|GMT|UT|Z)$/.test(raw))) return null;
        zone = id;
        break;
      }
    }
  }
  // ZonedDateTime needs a date (year with month and day, or day of year), a time of day and a zone.
  if (v.year === undefined || (v.dayOfYear === undefined && (v.month === undefined || v.day === undefined))) return null;
  if (dateOnly) v.hour ??= v.clockHour === undefined ? 0 : (v.clockHour % 12) + (pm ? 12 : 0);
  if (v.hour === undefined) {
    if (v.clockHour === undefined || pm === null) return null;
    v.hour = (v.clockHour % 12) + (pm ? 12 : 0);
  }
  // Out-of-range fields are errors (the SMART resolver only fixes day 29-31 for short months).
  const { year, hour } = v;
  const minute = v.minute ?? 0, second = v.second ?? 0, ms = v.ms ?? 0;
  if (hour > 23 || minute > 59 || second > 59) return null;
  let month: number, day: number;
  if (v.dayOfYear !== undefined) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    if (v.dayOfYear < 1 || v.dayOfYear > (leap ? 366 : 365)) return null;
    const t = new Date(0);
    t.setUTCFullYear(year, 0, v.dayOfYear);
    month = t.getUTCMonth() + 1;
    day = t.getUTCDate();
  } else {
    month = v.month;
    day = v.day;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const last = new Date(0);
    last.setUTCFullYear(year, month, 0);
    day = Math.min(day, last.getUTCDate());
  }
  const local = new Date(0);
  local.setUTCFullYear(year, month - 1, day);
  local.setUTCHours(hour, minute, second, ms);
  if (dateOnly) { local.setUTCHours(0, 0, 0, 0); return local; }
  const utc = local.getTime();
  // The result keeps the zone it was parsed in (checked on a portal: an
  // offset of +05:00 gives hour 10 for 10:20, and "Z" is ZoneOffset.UTC, whose %Z is "Z").
  if (offset !== null) return new ZonedDate(utc - offset * 60000, offset === 0 ? 'Z' : offsetString(offset, true));
  const z = zone ?? tz;
  const at = localToInstant(utc, z).getTime();
  return z === 'UTC' ? new Date(at) : new ZonedDate(at, z);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type TimeUnit = 'years' | 'months' | 'weeks' | 'days' | 'hours' | 'minutes' | 'seconds' | 'millis';

/**
 * The units plus_time and minus_time accept: Java's ChronoUnit names, lower
 * case. Singular forms ("day") aren't valid on HubSpot either.
 */
export const TIME_UNITS = ['nanos', 'micros', 'millis', 'seconds', 'minutes', 'hours', 'halfdays', 'days', 'weeks', 'months', 'years', 'decades', 'centuries', 'millennia'] as const;
const UNIT_MS: Record<string, number> = { nanos: 1e-6, micros: 1e-3, millis: 1, seconds: 1000, minutes: 60000, hours: 3600000, halfdays: 43200000, days: 86400000, weeks: 604800000 };
const UNIT_MONTHS: Record<string, number> = { months: 1, years: 12, decades: 120, centuries: 1200, millennia: 12000 };

/** Java's plusMonths: the day of month is clamped (Jan 31 + 1 month is Feb 28). */
function addMonths(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const target = new Date(d.getTime());
  target.setUTCDate(1);
  target.setUTCFullYear(y + Math.floor(m / 12), ((m % 12) + 12) % 12, 1);
  const last = new Date(utc(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target;
}

/**
 * Add `amount` of a ChronoUnit in a zone, as Java's ZonedDateTime.plus: days
 * and longer change the local date and time (a day across a DST change is
 * still 12:00 to 12:00), shorter units the instant. Checked on a portal.
 */
export function addTimeIn(d: Date, amount: number, unit: string, tz: string | undefined): Date | null {
  const u = unit.toLowerCase();
  if (!tz || tz === 'UTC' || !(u in UNIT_MONTHS || u === 'days' || u === 'weeks')) return addTime(d, amount, unit);
  const p = dateParts(d, tz);
  const local = new Date(utc(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, p.ms));
  const moved = addTime(local, amount, unit);
  if (!moved || Number.isNaN(moved.getTime())) return moved;
  return localToInstant(moved.getTime(), tz);
}

/**
 * An instant from local wall-clock milliseconds in a zone, as Java's
 * ZonedDateTime.ofLocal: a time that happens twice (when clocks go back)
 * takes the earlier one, and a time that never happens (when clocks go
 * forward) moves later by the length of the gap (02:30 becomes 03:30).
 */
function localToInstant(localMs: number, tz: string): Date {
  const offsetAt = (t: number) => dateParts(new Date(t), tz).offsetMinutes;
  const before = offsetAt(localMs - 86400000);
  const after = offsetAt(localMs + 86400000);
  const fits = (off: number) => offsetAt(localMs - off * 60000) === off;
  // The larger offset gives the earlier instant.
  for (const off of [Math.max(before, after), Math.min(before, after)]) if (fits(off)) return new Date(localMs - off * 60000);
  // Neither: try the offset right here (a zone with two changes in two days), else the gap.
  const here = offsetAt(localMs - before * 60000);
  if (fits(here)) return new Date(localMs - here * 60000);
  return new Date(localMs - before * 60000);
}

/** Add `amount` of a ChronoUnit (see TIME_UNITS) in UTC. Returns null for an unknown unit. */
export function addTime(d: Date, amount: number, unit: string): Date | null {
  const u = unit.toLowerCase();
  if (u in UNIT_MONTHS) return addMonths(d, amount * UNIT_MONTHS[u]);
  if (u in UNIT_MS) return new Date(d.getTime() + Math.trunc(amount * UNIT_MS[u]));
  return null;
}

export function diffTime(a: Date, b: Date, unit: string): number {
  const u = unit.toLowerCase().replace(/s$/, '');
  const ms = b.getTime() - a.getTime();
  switch (u) {
    case 'year': return Math.trunc(monthsBetween(a, b) / 12);
    case 'month': return monthsBetween(a, b);
    case 'week': return Math.trunc(ms / (7 * 86400000));
    case 'day': return Math.trunc(ms / 86400000);
    case 'hour': return Math.trunc(ms / 3600000);
    case 'minute': return Math.trunc(ms / 60000);
    case 'second': return Math.trunc(ms / 1000);
    default: return ms;
  }
}

function monthsBetween(a: Date, b: Date): number {
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  const aRest = a.getTime() - utc(a.getUTCFullYear(), a.getUTCMonth());
  const bRest = b.getTime() - utc(b.getUTCFullYear(), b.getUTCMonth());
  if (m > 0 && bRest < aRest) m--;
  else if (m < 0 && bRest > aRest) m++;
  return m;
}

/**
 * The Intl time zone a date's parts and formatting use: its own zone, or
 * undefined for a plain Date and for "Z" (both UTC; strftime then prints
 * "Z" for %Z, as Java does for ZoneOffset.UTC).
 */
export function intlZone(d: Date): string | undefined {
  if (!(d instanceof ZonedDate) || d.zone === 'Z') return undefined;
  return zoneId(d.zone) ?? 'UTC';
}

/** A date's own zone for strftime: its Intl zone, null for ZoneOffset.UTC ("Z"), else "UTC". */
export function ownZone(d: Date): string | null {
  if (d instanceof ZonedDate && d.zone === 'Z') return null;
  return intlZone(d) ?? 'UTC';
}

/**
 * A date's parts (d.year, d.month, ...) in its own zone, or undefined for any
 * other name. Checked on a portal (date_attributes, date_attributes_ms,
 * zd_* cases):
 * - A PyishDate (a plain date, local_dt, strtotime) has year, month, day,
 *   hour, minute, second and microsecond, which is really the milliseconds
 *   (Jinjava's getMicrosecond() reads MILLI_OF_SECOND); a zoned one also has
 *   zone. weekday(), isoweekday() and date() don't exist.
 * - A ZonedDateTime (today()) has Java's getters instead: year, monthValue,
 *   dayOfMonth, dayOfYear, hour, minute, second, nano, zone and offset. Its
 *   month and dayOfWeek are Java enums, which print nothing on HubSpot (none).
 */
export function datePart(d: Date, name: string): number | string | null | undefined {
  if (Number.isNaN(d.getTime())) return undefined;
  const p = dateParts(d, intlZone(d) ?? 'UTC');
  if (d instanceof ZonedDate && d.java) {
    switch (name) {
      case 'year': return p.year;
      case 'monthValue': return p.month;
      case 'dayOfMonth': return p.day;
      case 'hour': return p.hour;
      case 'minute': return p.minute;
      case 'second': return p.second;
      case 'zone': return d.zone;
      case 'offset': return p.offsetMinutes === 0 ? 'Z' : offsetString(p.offsetMinutes, true);
      case 'dayOfYear': return dayOfYear(p);
      case 'nano': return p.ms * 1e6;
      // Java enums (Month, DayOfWeek) print nothing on HubSpot.
      case 'month': case 'dayOfWeek': return null;
    }
    return undefined;
  }
  if (name === 'zone' && d instanceof ZonedDate) return d.zone;
  switch (name) {
    case 'year': return p.year;
    case 'month': case 'monthValue': return p.month;
    case 'day': return p.day;
    case 'hour': return p.hour;
    case 'minute': return p.minute;
    case 'second': return p.second;
    case 'microsecond': return p.ms;
  }
  return undefined;
}
