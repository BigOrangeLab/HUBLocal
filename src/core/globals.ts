// SPDX-License-Identifier: GPL-3.0-or-later

import { splitKwargs, toNumber, toStr, ZonedDate, dictKeys, dictGet, setOwn } from './runtime.ts';
import { strToDate, strToTime } from './filters.ts';
import { startOfToday, javaZoneId } from './dates.ts';
import { ExpressionAbort } from './errors.ts';

/** Dicts made by namespace(): `{% set ns.x = 1 %}` can change them. */
const NAMESPACES = new WeakSet<object>();
export const isNamespace = (v: unknown): boolean => typeof v === 'object' && v !== null && NAMESPACES.has(v);

/** Jinjava caps range() so a template can't allocate unbounded memory. */
export const RANGE_LIMIT = 1000;

export const defaultGlobals: Record<string, unknown> = {
  range(...raw: unknown[]) {
    const { args } = splitKwargs(raw);
    let [start, stop, step] = args.map(toNumber);
    if (args.length === 1) { stop = start; start = 0; step = 1; }
    if (step === undefined) step = 1;
    if (!step) return [];
    const out: number[] = [];
    for (let i = start; step > 0 ? i < stop : i > stop; i += step) {
      out.push(i);
      if (out.length >= RANGE_LIMIT) break;
    }
    return out;
  },

  /**
   * Midnight today, as a Java ZonedDateTime: in UTC (ZoneOffset.UTC, "Z")
   * unless a zone is given (HubSpot ignores the portal's zone).
   */
  today(...raw: unknown[]) {
    const { args } = splitKwargs(raw);
    const given = args[0] !== undefined && args[0] !== null;
    const tz = given ? toStr(args[0]) : 'UTC';
    const d = startOfToday(tz);
    if (!d) throw new ExpressionAbort(`today: invalid timezone "${tz}"; use a region id such as "America/New_York"`);
    const shown = given ? javaZoneId(tz)! : 'Z';
    return new ZonedDate(d.getTime(), shown, true);
  },
  strtotime(...raw: unknown[]) { const { args } = splitKwargs(raw); return strToTime(args[0], args[1]); },
  strtodate(...raw: unknown[]) { const { args } = splitKwargs(raw); return strToDate(args[0], args[1]); },

  dict(...raw: unknown[]) {
    const { args, kwargs } = splitKwargs(raw);
    const out: Record<string, unknown> = {};
    // Maps (such as content_by_ids' result) copy their entries, not their own properties.
    for (const a of args) if (a instanceof Map) for (const k of dictKeys(a)) setOwn(out, k, dictGet(a, k));
    else if (a && typeof a === 'object') Object.assign(out, a);
    return Object.assign(out, kwargs);
  },

  namespace(...raw: unknown[]) {
    const { args, kwargs } = splitKwargs(raw);
    const out: Record<string, unknown> = {};
    for (const a of args) if (a && typeof a === 'object') Object.assign(out, a);
    Object.assign(out, kwargs);
    NAMESPACES.add(out);
    return out;
  },

  cycler(...items: unknown[]) {
    let i = 0;
    return {
      get current() { return items[i % items.length]; },
      next() { const v = items[i % items.length]; i++; return v; },
      reset() { i = 0; return ''; },
    };
  },

  joiner(sep: unknown = ', ') {
    let first = true;
    return () => {
      if (first) { first = false; return ''; }
      return toStr(sep);
    };
  },
};
