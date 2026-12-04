// SPDX-License-Identifier: GPL-3.0-or-later
//
// HubSpot-only helpers (src/hubl/formatting.ts), following the fmt_* cases
// in oracle/hubspot-cases.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader } from '../src/index.ts';

const render = (t: string, opts: Record<string, unknown> = {}) =>
  createHublEnvironment({ loader: new MemoryLoader({ p: t }), locale: 'en-US', ...opts }).getTemplate('p').renderWithDetails({});

test('convert_rgb', () => {
  const r = render("{{ '#ff0000'|convert_rgb }}|{{ 'f80'|convert_rgb }}|{{ 'red'|convert_rgb }}|{{ ''|convert_rgb }}|{{ '#ff00'|convert_rgb }}|{{ none|convert_rgb }}|{{ 123|convert_rgb }}");
  assert.equal(r.output, '255, 0, 0|255, 136, 0||#|#ff00|#null|17, 34, 51');
  assert.equal(r.warnings.length, 4);
});

test('color_contrast: 4.5 for AA, 7.5 for AAA', () => {
  const r = render("{{ color_contrast('#767676', '#fff') }}|{{ color_contrast('#777777', '#ffffff') }}|{{ color_contrast('#112aff', '#ffffff', 'AAA') }}|{{ color_contrast('#122aff', '#ffffff', 'AAA') }}|{{ color_contrast('#757575', '#ffffff', 'AA_LARGE') }}|{{ color_contrast('bad', '#ffffff') }}|{{ color_contrast('#ffffff', '#000000', 'AA', 1) }}|[{{ color_contrast('#ffffff') }}]");
  assert.equal(r.output, 'true|false|true|false|true|false|false|[]');
});

test('locale_name', () => {
  assert.equal(render("{{ locale_name('fr-ca') }}|{{ locale_name('fr-ca', 'en') }}|{{ locale_name('de') }}|{{ locale_name('es-419', 'en') }}|{{ locale_name('zh-tw', 'en') }}|{{ locale_name('EN_gb', 'en') }}").output,
    'Français - Canada|French - Canada|Deutsch|Spanish - 419|Chinese - Traditional|English - United Kingdom');
  const bad = render("[{{ locale_name('xx') }}|{{ locale_name('sr-Cyrl-ME') }}|{{ locale_name('') }}]");
  assert.equal(bad.output, '[||]');
  assert.equal(bad.warnings.length, 3);
});

test('format_currency: positional arguments, whole numbers without decimals', () => {
  const r = render("{{ 1234.5|format_currency('en-US') }}|{{ 3|format_currency('en-US') }}|{{ 3.0|format_currency('en-US') }}|{{ (0 - 3.5)|format_currency('en-US') }}|{{ '12'|format_currency('en-US') }}|{{ 'x'|format_currency('en-US') }}|{{ 1234.5|format_currency('en-US', currency='EUR') }}");
  assert.equal(r.output, '$1,234.50|$3|$3.00|-$3.50|$12|x|€1,234.50');
  assert.equal(render("{{ 1234.5|format_currency('de-DE', 'EUR') }}").output, '1.234,50 €');
});

test('format_date, format_time and format_datetime as functions', () => {
  const d = "strtotime('2026-03-05T14:07:09+01:00', \"yyyy-MM-dd'T'HH:mm:ssXXX\")";
  assert.equal(render(`{{ format_datetime(${d}, 'medium', 'America/New_York') }}|{{ format_time(${d}, 'short', 'UTC') }}|{{ format_date(${d}) }}`).output,
    'Mar 5, 2026, 8:07:09\u202fAM|1:07\u202fPM|Mar 5, 2026');
});

test('to_local_time: dates stay as they are; milliseconds go to the portal zone', () => {
  const d = "strtotime('2026-03-05T14:07:09+01:00', \"yyyy-MM-dd'T'HH:mm:ssXXX\")";
  const r = render(`{{ to_local_time(${d}) }}|{{ to_local_time(1772716029000) }}|{{ type(to_local_time(1772716029000)) }}|[{{ to_local_time('x') }}|{{ to_local_time(1.5) }}|{{ to_local_time(${d}, 'UTC') }}]`, { timeZone: 'America/New_York' });
  assert.equal(r.output, '2026-03-05 14:07:09|2026-03-05 08:07:09|datetime|[||]');
  assert.equal(r.warnings.length, 3);
});
