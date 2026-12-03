// SPDX-License-Identifier: GPL-3.0-or-later

import { splitKwargs, toNumber, toStr } from './runtime.ts';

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

  dict(...raw: unknown[]) {
    const { args, kwargs } = splitKwargs(raw);
    const out: Record<string, unknown> = {};
    for (const a of args) if (a && typeof a === 'object') Object.assign(out, a);
    return Object.assign(out, kwargs);
  },

  namespace(...raw: unknown[]) {
    const { args, kwargs } = splitKwargs(raw);
    const out: Record<string, unknown> = {};
    for (const a of args) if (a && typeof a === 'object') Object.assign(out, a);
    return Object.assign(out, kwargs);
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
