// SPDX-License-Identifier: GPL-3.0-or-later
//
// Expression tests: `{% if x is defined %}`. Names follow Jinjava, which
// includes the Jinja2 set plus a few extras (truthy, containing, ...).

import type { Test } from './environment.ts';
import {
  isUndefined, isTruthy, isDict, isString, str, toNumber, elEquals, elContains, compare, toList, MACRO, SafeString,
  isNum, isFloat,
} from './runtime.ts';
import { ExpressionAbort } from './errors.ts';

const num = (v: unknown) => toNumber(v);

/** Jinjava's comparison tests fail the expression when the value to compare with is missing. */
const one = (name: string, fn: (v: unknown, o: unknown) => boolean): Test => (v, args) => {
  if (!args.length) throw new ExpressionAbort(`The "${name}" test needs a value to compare with, as in "x is ${name} 2"`);
  return fn(v, args[0]);
};

export const defaultTests: Record<string, Test> = {
  // Jinjava treats a null value the same as a missing one.
  defined: (v) => !isUndefined(v) && v !== null,
  undefined: (v) => isUndefined(v) || v === null,
  // Jinjava has no undefined: a missing variable or key is null, so it is none.
  none: (v) => v === null || isUndefined(v),
  null: (v) => v === null,
  // A JDouble is a Java Double that happens to be whole (4 / 2): a float, not an integer.
  number: (v) => isNum(v),
  integer: (v) => typeof v === 'number' && Number.isInteger(v),
  float: (v) => isFloat(v),
  boolean: (v) => typeof v === 'boolean',
  true: (v) => v === true,
  false: (v) => v === false,
  string: (v) => isString(v),
  mapping: (v) => isDict(v) || v instanceof Map,
  sequence: (v) => Array.isArray(v) || isString(v) || isDict(v),
  iterable: (v) => Array.isArray(v) || isString(v) || isDict(v) || v instanceof Map || v instanceof Set,
  list: (v) => Array.isArray(v),
  callable: (v) => typeof v === 'function',
  macro: (v) => typeof v === 'function' && !!(v as { [MACRO]?: boolean })[MACRO],
  // Jinjava's odd/even only accept numbers ('3' is odd is false), and use intValue() (3.5 is odd).
  odd: (v) => isNum(v) && Math.abs(Math.trunc(num(v)) % 2) === 1,
  even: (v) => isNum(v) && Math.trunc(num(v)) % 2 === 0,
  // Jinjava checks the value first: 'a' is divisibleby is false, with no error.
  divisibleby: (v, args, ctx) => isNum(v) && Number.isInteger(num(v)) && one('divisibleby', (x, n) => num(n) !== 0 && num(x) % num(n) === 0)(v, args, ctx),
  sameas: one('sameas', (v, o) => v === o || (v === null && o === null)),
  lower: (v) => isString(v) && str(v) === str(v).toLowerCase(),
  upper: (v) => isString(v) && str(v) === str(v).toUpperCase(),
  equalto: one('equalto', (v, o) => elEquals(v, o)),
  eq: one('eq', (v, o) => elEquals(v, o)),
  '==': one('==', (v, o) => elEquals(v, o)),
  ne: one('ne', (v, o) => !elEquals(v, o)),
  '!=': one('!=', (v, o) => !elEquals(v, o)),
  lt: one('lt', (v, o) => compare(v, o) < 0),
  lessthan: one('lessthan', (v, o) => compare(v, o) < 0),
  le: one('le', (v, o) => compare(v, o) <= 0),
  gt: one('gt', (v, o) => compare(v, o) > 0),
  greaterthan: one('greaterthan', (v, o) => compare(v, o) > 0),
  ge: one('ge', (v, o) => compare(v, o) >= 0),
  in: (v, [seq]) => elContains(seq, v),
  within: (v, [seq]) => elContains(seq, v),
  containing: (v, [x]) => elContains(v, x),
  containingall: (v, [xs]) => toList(xs).every((x) => elContains(v, x)),
  string_containing: one('string_containing', (v, x) => isString(v) && str(v).includes(str(x))),
  string_startingwith: one('string_startingwith', (v, x) => isString(v) && str(v).startsWith(str(x))),
  truthy: (v) => isTruthy(v),
  escaped: (v) => v instanceof SafeString,
  safe: (v) => v instanceof SafeString,
};
