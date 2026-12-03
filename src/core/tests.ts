// SPDX-License-Identifier: GPL-3.0-or-later
//
// Expression tests: `{% if x is defined %}`. Names follow Jinjava, which
// includes the Jinja2 set plus a few extras (truthy, containing, ...).

import type { Test } from './environment.ts';
import {
  isUndefined, isTruthy, isDict, isString, str, toNumber, looseEquals, compare, contains, toList, MACRO, SafeString,
  isNum, isFloat,
} from './runtime.ts';

const num = (v: unknown) => toNumber(v);

export const defaultTests: Record<string, Test> = {
  // Jinjava treats a null value the same as a missing one.
  defined: (v) => !isUndefined(v) && v !== null,
  undefined: (v) => isUndefined(v) || v === null,
  none: (v) => v === null,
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
  divisibleby: (v, [n]) => num(n) !== 0 && num(v) % num(n) === 0,
  sameas: (v, [o]) => v === o || (v === null && o === null),
  lower: (v) => isString(v) && str(v) === str(v).toLowerCase(),
  upper: (v) => isString(v) && str(v) === str(v).toUpperCase(),
  equalto: (v, [o]) => looseEquals(v, o),
  eq: (v, [o]) => looseEquals(v, o),
  '==': (v, [o]) => looseEquals(v, o),
  ne: (v, [o]) => !looseEquals(v, o),
  '!=': (v, [o]) => !looseEquals(v, o),
  lt: (v, [o]) => compare(v, o) < 0,
  lessthan: (v, [o]) => compare(v, o) < 0,
  le: (v, [o]) => compare(v, o) <= 0,
  gt: (v, [o]) => compare(v, o) > 0,
  greaterthan: (v, [o]) => compare(v, o) > 0,
  ge: (v, [o]) => compare(v, o) >= 0,
  in: (v, [seq]) => contains(seq, v),
  within: (v, [seq]) => contains(seq, v),
  containing: (v, [x]) => contains(v, x),
  containingall: (v, [xs]) => toList(xs).every((x) => contains(v, x)),
  string_containing: (v, [x]) => isString(v) && str(v).includes(str(x)),
  string_startingwith: (v, [x]) => isString(v) && str(v).startsWith(str(x)),
  truthy: (v) => isTruthy(v),
  escaped: (v) => v instanceof SafeString,
  safe: (v) => v instanceof SafeString,
};
