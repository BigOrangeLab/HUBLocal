// SPDX-License-Identifier: GPL-3.0-or-later
//
// Date helpers for HubL's date filters. HubSpot represents datetimes as
// epoch milliseconds; we accept numbers, Date objects and ISO strings.
// Formatting supports strftime (datetimeformat) and Java DateTimeFormatter
// patterns (format_date / format_datetime / format_time).

import { isString, isUndefined, str } from './runtime.ts';

/** A Date, or null if it's out of range (NaN, Infinity, beyond ±8.64e15 ms). */
const valid = (d: Date): Date | null => (Number.isNaN(d.getTime()) ? null : d);

const ZONELESS = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/;

/**
 * Date.parse, except that an ISO date or date-time with no zone is UTC, like
 * HubSpot's default zone. (JavaScript reads "2026-01-02T10:00" in the
 * machine's own zone, so output would depend on where it ran.) NaN if invalid.
 */
export function parseDateString(s: string): number {
  const m = ZONELESS.exec(s.trim());
  return Date.parse(m ? `${m[1]}T${m[2] ?? '00:00'}Z` : s.trim());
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
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
    });
    partsCache.set(tz, fmt);
  }
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const parts = {
    year: Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second), ms: d.getUTCMilliseconds(),
    weekday: wd, tz, offsetMinutes: 0,
  };
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, parts.ms);
  parts.offsetMinutes = Math.round((asUtc - d.getTime()) / 60000);
  return parts;
}

function names(locale: string, kind: 'month' | 'weekday', width: 'long' | 'short'): string[] {
  const f = new Intl.DateTimeFormat(locale, { [kind]: width, timeZone: 'UTC' });
  if (kind === 'month') return Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2021, i, 15))));
  // 2021-08-01 was a Sunday
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2021, 7, 1 + i))));
}

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');

function dayOfYear(p: DateParts): number {
  return Math.floor((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(p.year, 0, 1)) / 86400000) + 1;
}

function offsetString(mins: number, colon = false): string {
  const sign = mins >= 0 ? '+' : '-';
  return sign + pad(Math.floor(Math.abs(mins) / 60)) + (colon ? ':' : '') + pad(Math.abs(mins) % 60);
}

export function strftime(d: Date, fmt: string, tz = 'UTC', locale = 'en-US'): string {
  const p = dateParts(d, tz);
  return fmt.replace(/%([-#]?)([a-zA-Z%])/g, (_m, flag: string, c: string) => {
    const np = (n: number, w = 2) => (flag ? String(n) : pad(n, w));
    switch (c) {
      case 'a': return names(locale, 'weekday', 'short')[p.weekday];
      case 'A': return names(locale, 'weekday', 'long')[p.weekday];
      case 'w': return String(p.weekday);
      case 'd': return np(p.day);
      case 'e': return String(p.day).padStart(2, ' ');
      case 'b': case 'h': return names(locale, 'month', 'short')[p.month - 1];
      case 'B': return names(locale, 'month', 'long')[p.month - 1];
      case 'm': return np(p.month);
      case 'y': return pad(p.year % 100);
      case 'Y': return String(p.year);
      case 'H': return np(p.hour);
      case 'I': return np(p.hour % 12 || 12);
      case 'p': return p.hour < 12 ? 'AM' : 'PM';
      case 'M': return np(p.minute);
      case 'S': return np(p.second);
      case 'f': return pad(p.ms * 1000, 6);
      case 'z': return offsetString(p.offsetMinutes);
      case 'Z': return tz;
      case 'j': return np(dayOfYear(p), 3);
      case 'U': return pad(Math.floor((dayOfYear(p) + 6 - p.weekday) / 7));
      case 'W': return pad(Math.floor((dayOfYear(p) + 6 - ((p.weekday + 6) % 7)) / 7));
      case 'c': return `${names(locale, 'weekday', 'short')[p.weekday]} ${names(locale, 'month', 'short')[p.month - 1]} ${String(p.day).padStart(2, ' ')} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} ${p.year}`;
      case 'x': return `${pad(p.month)}/${pad(p.day)}/${pad(p.year % 100)}`;
      case 'X': return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
      case '%': return '%';
    }
    return _m;
  });
}

/** Format with a Java DateTimeFormatter-style pattern (yyyy-MM-dd HH:mm, EEEE, MMMM, a, ...). */
export function javaFormat(d: Date, pattern: string, zone?: string, locale = 'en-US'): string {
  // With no zone given, HubSpot formats in ZoneOffset.UTC, whose short name is "Z".
  const tz = zone ?? 'UTC';
  const p = dateParts(d, tz);
  let out = '';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === "'") {
      const end = pattern.indexOf("'", i + 1);
      if (end === i + 1) { out += "'"; i += 2; continue; }
      out += pattern.slice(i + 1, end === -1 ? undefined : end);
      i = end === -1 ? pattern.length : end + 1;
      continue;
    }
    if (!/[A-Za-z]/.test(c)) { out += c; i++; continue; }
    let n = 1;
    while (pattern[i + n] === c) n++;
    i += n;
    switch (c) {
      case 'y': case 'u': out += n === 2 ? pad(p.year % 100) : String(p.year).padStart(n, '0'); break;
      case 'M': case 'L':
        out += n >= 4 ? names(locale, 'month', 'long')[p.month - 1] : n === 3 ? names(locale, 'month', 'short')[p.month - 1] : pad(p.month, n);
        break;
      case 'd': out += pad(p.day, n); break;
      case 'D': out += pad(dayOfYear(p), n); break;
      case 'E': out += n >= 4 ? names(locale, 'weekday', 'long')[p.weekday] : names(locale, 'weekday', 'short')[p.weekday]; break;
      case 'e': out += String(p.weekday === 0 ? 7 : p.weekday); break;
      case 'a': out += p.hour < 12 ? 'AM' : 'PM'; break;
      case 'H': out += pad(p.hour, n); break;
      case 'k': out += pad(p.hour || 24, n); break;
      case 'h': out += pad(p.hour % 12 || 12, n); break;
      case 'K': out += pad(p.hour % 12, n); break;
      case 'm': out += pad(p.minute, n); break;
      case 's': out += pad(p.second, n); break;
      case 'S': out += pad(p.ms, 3).slice(0, n).padEnd(n, '0'); break;
      case 'z': out += zone === undefined ? 'Z' : n >= 4 ? tz : shortTzName(d, tz, locale); break;
      case 'Z': out += offsetString(p.offsetMinutes, n >= 4); break;
      case 'X': case 'x': out += p.offsetMinutes === 0 && c === 'X' ? 'Z' : offsetString(p.offsetMinutes, n >= 3); break;
      case 'V': out += tz; break;
      case 'G': out += p.year > 0 ? 'AD' : 'BC'; break;
      default: out += c.repeat(n);
    }
  }
  return out;
}

function shortTzName(d: Date, tz: string, locale: string): string {
  const p = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: 'short' }).formatToParts(d);
  return p.find((x) => x.type === 'timeZoneName')?.value ?? tz;
}

type Style = 'short' | 'medium' | 'long' | 'full';
const STYLES = new Set(['short', 'medium', 'long', 'full']);

/** HubL's format_date / format_time / format_datetime. */
export function formatStyled(d: Date, kind: 'date' | 'time' | 'datetime', format: string | undefined, tz?: string, locale = 'en-US'): string {
  const f = format || 'medium';
  if (!STYLES.has(f)) return javaFormat(d, f, tz, locale);
  const opts: Intl.DateTimeFormatOptions = { timeZone: tz ?? 'UTC' };
  if (kind !== 'time') opts.dateStyle = f as Style;
  if (kind !== 'date') opts.timeStyle = f as Style;
  // Keeps the narrow no-break space before AM/PM, which Java 20+ also emits.
  const out = new Intl.DateTimeFormat(locale.replace('_', '-'), opts).format(d);
  return kind === 'date' ? out : out.replace(/[ \u00a0\u202f](AM|PM)\b/g, '\u202f$1');
}

/** Parse a date string with a Java-style pattern (used by strtotime / strtodate). */
export function parseWithPattern(s: string, pattern: string, tz = 'UTC'): Date | null {
  if (!pattern) return toDate(s);
  const fields: string[] = [];
  let re = '';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === "'") {
      const end = pattern.indexOf("'", i + 1);
      re += escapeRe(pattern.slice(i + 1, end === -1 ? undefined : end));
      i = end === -1 ? pattern.length : end + 1;
      continue;
    }
    if (!/[A-Za-z]/.test(c)) { re += escapeRe(c); i++; continue; }
    let n = 1;
    while (pattern[i + n] === c) n++;
    i += n;
    fields.push(c.repeat(n));
    if (c === 'M' && n >= 3) re += '([A-Za-z]+)';
    else if (c === 'E') re += '[A-Za-z]+';
    else if (c === 'a') re += '(AM|PM|am|pm)';
    else if (c === 'X' || c === 'Z' || c === 'x') re += '(Z|[+-]\\d{2}:?\\d{2})';
    else re += '(\\d+)';
    if (c === 'E') fields.pop();
  }
  const m = new RegExp('^' + re + '$').exec(s.trim());
  if (!m) return null;
  let year = 1970, month = 1, day = 1, hour = 0, minute = 0, second = 0, ms = 0;
  let pm: boolean | null = null;
  let offset: number | null = null;
  fields.forEach((f, idx) => {
    const v = m[idx + 1];
    switch (f[0]) {
      case 'y': case 'u': year = f.length === 2 ? 2000 + Number(v) : Number(v); break;
      case 'M': case 'L':
        if (f.length >= 3) {
          const longN = names('en-US', 'month', 'long').map((x) => x.toLowerCase());
          const shortN = names('en-US', 'month', 'short').map((x) => x.toLowerCase());
          const k = v.toLowerCase();
          month = (longN.indexOf(k) + 1) || (shortN.indexOf(k) + 1) || 1;
        } else month = Number(v);
        break;
      case 'd': day = Number(v); break;
      case 'H': case 'k': hour = Number(v); break;
      case 'h': case 'K': hour = Number(v) % 12; break;
      case 'm': minute = Number(v); break;
      case 's': second = Number(v); break;
      case 'S': ms = Number(v.slice(0, 3).padEnd(3, '0')); break;
      case 'a': pm = v.toLowerCase() === 'pm'; break;
      case 'X': case 'Z': case 'x':
        if (v === 'Z') offset = 0;
        else { const mm = /([+-])(\d{2}):?(\d{2})/.exec(v)!; offset = (mm[1] === '-' ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3])); }
        break;
    }
  });
  if (pm) hour += 12;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (offset !== null) return new Date(utc - offset * 60000);
  // interpret in tz
  const guess = new Date(utc);
  const off = dateParts(guess, tz).offsetMinutes;
  return new Date(utc - off * 60000);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type TimeUnit = 'years' | 'months' | 'weeks' | 'days' | 'hours' | 'minutes' | 'seconds' | 'millis';

export function addTime(d: Date, amount: number, unit: string): Date {
  const u = unit.toLowerCase().replace(/s$/, '');
  const r = new Date(d.getTime());
  switch (u) {
    case 'year': r.setUTCFullYear(r.getUTCFullYear() + amount); break;
    case 'month': r.setUTCMonth(r.getUTCMonth() + amount); break;
    case 'week': r.setTime(r.getTime() + amount * 7 * 86400000); break;
    case 'day': r.setTime(r.getTime() + amount * 86400000); break;
    case 'hour': r.setTime(r.getTime() + amount * 3600000); break;
    case 'minute': r.setTime(r.getTime() + amount * 60000); break;
    case 'second': r.setTime(r.getTime() + amount * 1000); break;
    case 'milli': case 'millisecond': r.setTime(r.getTime() + amount); break;
  }
  return r;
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
  const aRest = a.getTime() - Date.UTC(a.getUTCFullYear(), a.getUTCMonth());
  const bRest = b.getTime() - Date.UTC(b.getUTCFullYear(), b.getUTCMonth());
  if (m > 0 && bRest < aRest) m--;
  else if (m < 0 && bRest > aRest) m++;
  return m;
}
