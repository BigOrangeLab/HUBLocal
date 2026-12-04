// SPDX-License-Identifier: GPL-3.0-or-later
//
// load_translations (src/hubl/translations.ts), following the
// hs_load_translations_* cases in oracle/hubspot-cases.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader } from '../src/index.ts';

const files = {
  'theme/_locales/en/messages.json': JSON.stringify({ greeting: { message: 'Hello', description: 'A greeting', placeholders: { name: { content: '$1' } } }, nomsg: { description: 'none' }, bye: { message: 'Bye' } }),
  'theme/_locales/fr/messages.json': JSON.stringify({ greeting: { message: 'Bonjour' } }),
  'theme/langs/en/messages.json': JSON.stringify({ greeting: { message: 'Nope' } }),
  'theme/_locales/de/messages.json': '{broken',
  'theme/_locales/pt-BR/messages.json': JSON.stringify({ greeting: { message: 'Ola' } }),
  'theme/_locales/ko/messages.json': JSON.stringify({ g: { message: { a: 1 }, description: ['x'] } }),
  'theme/_locales/zh_TW/messages.json': JSON.stringify({ greeting: { message: 'TW' }, n: { message: 5, placeholders: { a: 'x' } } }),
};
const render = (t: string) => {
  const env = createHublEnvironment({ loader: new MemoryLoader({ ...files, 'theme/templates/p.html': t }) });
  const r = env.getTemplate('theme/templates/p.html').renderWithDetails({});
  return { out: r.output, warnings: r.warnings.map((w) => w.message) };
};
const L = (lang: string, def = 'en') => `{% set t = load_translations("../_locales", "${lang}", "${def}") %}`;

test('messages print as Java objects; fields read', () => {
  assert.equal(render(`${L('en')}{{ t.greeting }}|{{ t.greeting.message }}|{{ t.greeting.description }}|{{ type(t) }}|{{ type(t.greeting) }}`).out,
    "Message{message='Hello', description='A greeting', placeholders={name=Placeholder{content='$1', example='null'}}}|Hello|A greeting|dict|unknown");
  assert.equal(render(`${L('en')}{{ t.nomsg }}`).out, "Message{message='null', description='none', placeholders=null}");
});
test('the language falls back by case, region and default; the default fills missing keys, in HashMap order', () => {
  assert.equal(render(`${L('FR-ca')}{{ t.greeting.message }}|{{ t.bye.message }}|{{ t|length }}`).out, 'Bonjour|Bye|3');
  assert.equal(render(`${L('fr')}{% for m in t %}{{ m.message }};{% endfor %}`).out, ';Bonjour;Bye;');
  assert.equal(render(`${L('es')}{{ t.greeting.message }}`).out, 'Hello');
  assert.equal(render(`${L('en', 'fr')}{{ t.greeting.message }}`).out, 'Hello');
});
test('null, with a warning: no default language, another folder name, nothing found, broken JSON', () => {
  for (const t of ['{{ type(load_translations("../_locales", "en")) }}', '{{ type(load_translations("../langs", "en", "en")) }}', '{{ type(load_translations("../_locales", "xx", "zz")) }}']) {
    const r = render(t);
    assert.equal(r.out, 'null');
    assert.equal(r.warnings.length, 1);
  }
  const r = render(`${L('de')}{{ t.greeting.message }}`);
  assert.equal(r.out, 'Hello');
  assert.match(r.warnings[0], /isn't valid JSON/);
});
test('region folders match by case and separator; a bare language doesn\'t pick a region', () => {
  assert.equal(render(`${L('pt_br')}{{ t.greeting.message }}|${L('PT-BR')}{{ t.greeting.message }}|${L('zh-tw')}{{ t.greeting.message }}|${L('pt')}{{ t.greeting.message }}`).out, 'Ola|Ola|TW|Hello');
});
test('null when the default language has no file or the language is empty', () => {
  for (const t of [`${L('fr', 'zz')}{{ type(t) }}`, `${L('', 'en')}{{ type(t) }}`, '{{ type(load_translations("../_locales", none, "en")) }}']) {
    const r = render(t);
    assert.equal(r.out, 'null');
    assert.equal(r.warnings.length, 1);
  }
});
test('Java String fields: numbers become text; placeholders must be objects', () => {
  const r = render(`${L('zh-TW')}{{ t.n.message ~ 1 }}|{{ t.n.message is string }}`);
  assert.equal(r.out, '51|true');
  assert.match(r.warnings[0], /placeholders/);
});
test('paths resolve like includes', () => {
  assert.equal(render('{{ load_translations("/theme/_locales", "fr", "en").greeting.message }}|{{ load_translations("theme/_locales", "fr", "en").greeting.message }}').out, 'Bonjour|Bonjour');
});
test('a broken default file warns once; non-text fields warn', () => {
  const r = render(`${L('fr', 'de')}[{{ t }}]`);
  assert.equal(r.out, '[]');
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /isn't valid JSON/);
  const k = render(`${L('ko')}{{ t.g }}`);
  assert.equal(k.out, "Message{message='null', description='null', placeholders=null}");
  assert.match(k.warnings[0], /message and description that isn't text/);
});
