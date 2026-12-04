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

test('format_currency rounds half to even; format_currency_value half up', () => {
  assert.equal(render("{{ 0.125|format_currency('en-US') }}|{{ 0.135|format_currency('en-US') }}|{{ 2.675|format_currency('en-US') }}|{{ 0.125|format_currency_value(locale='en-US') }}|{{ 1.005|format_currency_value(locale='en-US') }}").output,
    '$0.12|$0.14|$2.68|$0.13|$1.01');
});

test('format_currency: unknown locale uses the root format; unknown currency renders nothing', () => {
  const r = render("[{{ 1234.5|format_currency('xx-bad') }}|{{ 1234.5|format_currency('en-US', 'XXXX') }}|{{ (0 - 2)|format_currency('not a locale') }}]");
  assert.equal(r.output, '[$ 1,234.50||-$ 2]');
  assert.equal(r.warnings.length, 3);
});

test('locale_name: scripts for zh-TW/zh-CN, short names for HK, keyword arguments in order', () => {
  const r = render("[{{ locale_name('zh-tw') }}|{{ locale_name('zh-tw', 'fr') }}|{{ locale_name('zh-hk', 'en') }}|{{ locale_name('zh-cn', 'en') }}|{{ locale_name('en', in_locale='fr') }}|{{ locale_name('fr-ca', 1) }}|{{ locale_name('en', 'not a locale!') }}|{{ locale_name('fr-ca', 'xx') }}]");
  assert.equal(r.output, '[中文 - 繁體|Chinois - traditionnel|Chinese - Hong Kong|Chinese - Simplified|Anglais|||]');
  assert.equal(r.warnings.length, 3);
  assert.ok(r.warnings.every((w) => w.message.includes("isn't a language to name it in")));
});

test('color_contrast takes rating as a keyword', () => {
  const r = render("{{ color_contrast('#ffffff', '#000000', rating='AAA') }}|{{ color_contrast('#757575', '#ffffff', rating='AAA') }}");
  assert.equal(r.output, 'true|false');
  assert.equal(r.warnings.length, 0);
});

test('to_local_time: milliseconds out of range warn instead of failing', () => {
  const r = render('[{{ to_local_time(9999999999999999999) }}|{{ to_local_time(8640000000000001) }}]', { timeZone: 'UTC' });
  assert.equal(r.output, '[|]');
  assert.equal(r.warnings.length, 2);
});

test('format_currency: root symbols, underscore locales and lower-case codes (#54)', () => {
  const r = render("[{{ 1234.5|format_currency('xx-bad', 'JPY') }}|{{ 1234.5|format_currency('xx-bad', 'CHF') }}|{{ 1234.5|format_currency('en-US', 'eur') }}|{{ 1234.5|format_currency('de_DE', 'EUR') }}|{{ 1234.5|format_currency('fr_FR') }}]");
  assert.equal(r.output, '[￥ 1,234.50|CHF 1,234.50||€ 1,234.50|$ 1,234.50]');
});

test('locale_name: English for languages Java has no names in; Cyrillic Serbian', () => {
  assert.equal(render("[{{ locale_name('fr-ca', 'fil') }}|{{ locale_name('fr-ca', 'haw') }}|{{ locale_name('de', 'sr-ME') }}|{{ locale_name('de', 'sr-Latn') }}]").output,
    '[French - Canada|French - Canada|Немачки|Nemački]');
});

test('format_name: family name first only for Chinese, Japanese and Korean names', () => {
  const r = render("[{{ format_name('Ada', 'Lovelace', 'en-US') }}|{{ format_name('Ada', 'Lovelace', 'ja-JP') }}|{{ format_name('太郎', '山田', 'en-US') }}|{{ format_name('민준', '김', 'ko-KR') }}|{{ format_name('Ada', '山田', 'ja') }}|{{ format_name(' Ada ', '', 'en-US') }}|{{ format_name(none, 'Lovelace', 'en-US') }}]");
  assert.equal(r.output, '[Ada Lovelace|Ada Lovelace|山田 太郎|김 민준|Ada 山田|Ada|Lovelace]');
  const more = render("[{{ format_name('Ada', 'Lovelace') }}|{{ format_name(first_name='Ada', last_name='Lovelace', locale='en-US') }}|{{ format_name('タロー', 'ヤマダ', 'ja') }}|{{ format_name('ジョン・ポール', '山田', 'ja') }}|{{ format_name('ﾀﾛｰ', 'ﾔﾏﾀﾞ', 'ja') }}]");
  assert.equal(more.output, '[|Ada Lovelace|タロー・ヤマダ|山田 ジョン・ポール|ﾀﾛｰ ﾔﾏﾀﾞ]');
  assert.equal(more.warnings.length, 1);
});

test('format_company_name: the trimmed name, with exactly two values', () => {
  const r = render("[{{ format_company_name(' Acme Inc ', 'en-US') }}|{{ format_company_name(5, locale=none) }}|{{ format_company_name(none, 'en-US') }}|{{ format_company_name('Acme') }}|{{ format_company_name('Acme', true, 'en-US') }}]");
  assert.equal(r.output, '[Acme Inc|5|||]');
  assert.equal(r.warnings.length, 2);
});

test('format_address: lines laid out by locale', () => {
  const A = "{'address': '1 A St', 'address2': 'B2', 'city': 'C', 'state': 'S', 'zip': 'Z1', 'country': 'K'}";
  const j = (loc: string) => `{{ format_address('${loc}', ${A})|join('~') }}`;
  assert.equal(render(['en-US', 'EN_us', 'de-DE', 'en-CA', 'en-IE', 'ja-JP'].map(j).join('|')).output,
    '1 A St, B2~C, S Z1~K|1 A St, B2~C, S Z1~K|1 A St, B2~Z1 C~S K|1 A St, B2~C S K~Z1|1 A St, B2~C~S K Z1|1 A St, B2~Z1 C~S K');
  const empty = render("[{{ format_address('de-DE', {'address': '1 A St', 'city': 'C', 'state': '', 'zip': 'Z1', 'country': 'K'})|join('~') }}|{{ format_address('en-US', {'address': '', 'city': '', 'state': '', 'zip': '', 'country': ''}) }}|{{ type(format_address('en-US', {'city': 'C'})) }}]");
  assert.equal(empty.output, '[1 A St~Z1 C~K|[]|list]');
  assert.equal(render("{{ format_address('en-us ', {'address': ' 1 A St ', 'city': ' C ', 'state': 'S', 'zip': 2110, 'country': true})|join('~') }}").output, ' 1 A St ~ C , S 2110~true');
  assert.equal(empty.warnings.length, 1);
});

test('format_address warns about a locale that is no language', () => {
  const A = "{'address': '1 A St', 'city': 'C', 'state': 'S', 'zip': 'Z1', 'country': 'K'}";
  assert.equal(render(`{{ format_address('xx', ${A})|join('~') }}`).warnings.length, 1);
  assert.equal(render(`{{ format_address(' en-US', ${A})|join('~') }}{{ format_address('en_GB', ${A})|join('~') }}`).warnings.length, 0);
});

test('format_currency: more root-format symbols', () => {
  assert.equal(render("[{{ 1234.5|format_currency('xx-bad', 'AUD') }}|{{ 1234.5|format_currency('xx-bad', 'CAD') }}|{{ 1234.5|format_currency('xx-bad', 'SEK') }}|{{ 1234.5|format_currency('xx-bad', 'TWD') }}]").output,
    '[AU$\u00a01,234.50|$\u00a01,234.50|SEK\u00a01,234.50|NT$\u00a01,234.50]');
  assert.equal(render("[{{ 1234.5|format_currency('xx-bad', 'DKK') }}|{{ 1234.5|format_currency('xx-bad', 'NOK') }}]").output, '[DKK\u00a01,234.50|NOK\u00a01,234.50]');
});
