// SPDX-License-Identifier: GPL-3.0-or-later
//
// Dates with a time zone: today() as a ZonedDateTime, strtotime keeping the
// parsed offset, and local_dt/year in the portal's zone (the zd_* cases in
// oracle/hubspot-cases.json).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, ZonedDate } from '../src/index.ts';

const env = createHublEnvironment({ timeZone: 'US/Eastern' });
const run = (t: string) => env.fromString(t).renderWithDetails({});
const out = (t: string) => run(t).output;
const S = `"2026-03-05T10:20:30+05:00"|strtotime("yyyy-MM-dd'T'HH:mm:ssXXX")`;

describe('today()', () => {
  test('prints like a Java ZonedDateTime', () => {
    assert.equal(out("{{ (today()|string)[10:] }}|{{ (today('Asia/Tokyo')|string)[10:] }}|{{ (today('UTC')|string)[10:] }}|{{ (today('+05:30')|string)[10:] }}"),
      'T00:00Z|T00:00+09:00[Asia/Tokyo]|T00:00Z[UTC]|T00:00+05:30');
  });
  test("has Java's getters, in its own zone", () => {
    assert.equal(out("{{ today('Asia/Tokyo').hour }}|{{ today('Asia/Tokyo').zone }}|{{ today('Asia/Tokyo').offset }}|{{ today().zone }}|{{ today().offset }}"), '0|Asia/Tokyo|+09:00|Z|Z');
    const now = new Date();
    const tokyo = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', day: 'numeric' }).format(now);
    assert.equal(out("{{ today('Asia/Tokyo').dayOfMonth }}"), tokyo);
    assert.equal(out("[{{ today().month }}|{{ today().day }}|{{ today().microsecond }}]"), '[||]');
  });
  test('datetimeformat uses its zone; ZoneOffset.UTC prints Z', () => {
    assert.equal(out("{{ today('Asia/Tokyo')|datetimeformat('%H:%M %z') }}|{{ today()|datetimeformat('%H:%M %Z') }}"), '00:00 +0900|00:00 Z');
  });
  test('pprint and type', () => {
    assert.match(out('{{ today()|pprint }}'), /^\(ZonedDateTime: \d+\)$/);
    assert.equal(out('{{ type(today()) }}'), 'datetime');
  });
});

describe('strtotime keeps the zone it parsed', () => {
  test('an offset', () => {
    assert.equal(out(`{{ ${S} }}|{{ (${S}).hour }}|{{ (${S}).strftime('%H %z') }}|{{ ${S}|datetimeformat('%H %z %Z') }}|{{ ${S}|datetimeformat('%H %z', 'UTC') }}|{{ (${S}).zone }}`),
      '2026-03-05 10:20:30|10|10 +0500|10 +0500 +05:00|05 +0000|+05:00');
  });
  test('Z is ZoneOffset.UTC', () => {
    assert.equal(out(`{{ ("2026-03-05T10:20:30Z"|strtotime("yyyy-MM-dd'T'HH:mm:ssX"))|datetimeformat('%H %Z') }}`), '10 Z');
  });
  test('plus_time keeps the zone', () => {
    assert.equal(out(`{{ (${S})|plus_time(1, 'hours') }}`), '2026-03-05 11:20:30');
  });
  test('a plain date still prints UTC for %Z', () => {
    assert.equal(out("{{ 0|datetimeformat('%Z') }}"), 'UTC');
  });
});

describe('local_dt and year', () => {
  test('now, in the portal time zone', () => {
    const r = run("{{ local_dt.zone }}|{{ local_dt.year == year }}|{{ year is number }}|{{ local_dt.strftime('%z') == local_dt|datetimeformat('%z') }}|{{ local_dt|string|length }}");
    assert.equal(r.output, 'US/Eastern|true|true|true|19');
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'US/Eastern', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    assert.ok([hour, (hour + 1) % 24].includes(Number(out('{{ local_dt.hour }}'))));
  });
  test('UTC by default; the same value throughout a render', () => {
    const e = createHublEnvironment();
    assert.equal(e.fromString('{{ local_dt.zone }}|{{ local_dt == local_dt }}').render(), 'UTC|true');
  });
  test('ZonedDate is exported for library use', () => {
    const d = new ZonedDate(Date.UTC(2026, 0, 1, 12), 'Asia/Tokyo');
    assert.equal(env.fromString('{{ d }}|{{ d.hour }}').render({ d }), '2026-01-01 21:00:00|21');
  });
});

describe('review follow-ups (zd_arithmetic, zd_today_bad_zone)', () => {
  test('plus_time on today() gives a PyishDate in the same zone', () => {
    assert.equal(out("{{ (today('Asia/Tokyo')|plus_time(1,'days')|string)[10:] }}|{{ (today('Asia/Tokyo')|plus_time(1,'days')).strftime('%H %z') }}"), ' 00:00:00|00 +0900');
    assert.match(out("{{ today()|plus_time(1,'days')|pprint }}"), /^\(PyishDate: /);
  });
  test('days and months move the local date; hours move the instant', () => {
    const J = `"2026-01-31T00:30:00+09:00"|strtotime("yyyy-MM-dd'T'HH:mm:ssXXX")`;
    const N = `"2026-03-07T12:00:00 America/New_York"|strtotime("yyyy-MM-dd'T'HH:mm:ss VV")`;
    assert.equal(out(`{{ ${J}|plus_time(1,'months') }}|{{ ${N}|plus_time(1,'days') }}|{{ ${N}|plus_time(24,'hours') }}`), '2026-02-28 00:30:00|2026-03-08 12:00:00|2026-03-08 13:00:00');
  });
  test('zone ids as Java shows them; case matters', () => {
    assert.equal(out("{{ (today('UTC+2')|string)[10:] }}|{{ today('UTC+2').zone }}|{{ (today('GMT-3')|string)[10:] }}"), 'T00:00+02:00[UTC+02:00]|UTC+02:00|T00:00-03:00[GMT-03:00]');
    const r = run("[{{ today('utc') }}|{{ today('asia/tokyo') }}]");
    assert.equal(r.output, '[|]');
    assert.equal(r.warnings.length, 2);
  });
  test("more getters; enums print nothing; strftime explains itself", () => {
    assert.equal(out("[{{ today().month }}|{{ today().dayOfWeek }}|{{ today().nano }}|{{ today().dayOfYear is number }}]"), '[||0|true]');
    assert.match(run("{{ today().strftime('%Y') }}").warnings[0].message, /datetimeformat/);
  });
  test('equality includes the zone', () => {
    assert.equal(out(`{{ (${S}) == ("2026-03-05T05:20:30Z"|strtotime("yyyy-MM-dd'T'HH:mm:ssX")) }}|{{ (${S}) == (${S}) }}`), 'false|true');
  });
  test("year doesn't follow a template's own local_dt", () => {
    const e = createHublEnvironment({ timeZone: 'UTC' });
    const d = new ZonedDate(Date.UTC(2030, 11, 31, 23), 'Asia/Tokyo');
    assert.equal(e.fromString('{% set local_dt = d %}{{ year == (local_dt.year) }}|{{ local_dt.year }}').render({ d }), 'false|2031');
  });
});
