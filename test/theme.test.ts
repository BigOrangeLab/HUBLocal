// SPDX-License-Identifier: GPL-3.0-or-later
//
// The theme variable (src/hubl/theme.ts), following the theme_* cases in
// oracle/hubspot-cases.json.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, Environment, MemoryLoader } from '../src/index.ts';

const fields = [
  { name: 'colors', type: 'group', children: [
    { name: 'primary', type: 'color', default: { color: '#336699', opacity: 50 } },
    { name: 'none', type: 'color' },
  ] },
  { name: 'base', type: 'font', default: { font: 'Lato', font_set: 'GOOGLE', size: 16, size_unit: 'px', color: '#222222', styles: { 'font-weight': '400' } } },
  { name: 'max_width', type: 'number', default: 1200 },
  { name: 'count', type: 'number' },
  { name: 'gap', type: 'spacing', default: { margin: { top: { value: 1, units: 'rem' } }, padding: { left: { value: 5, units: 'px' }, right: { value: 6, units: '%' } } } },
];

function render(page: string, files: Record<string, string>, opts: { themeSettings?: Record<string, unknown> } = {}) {
  const env = createHublEnvironment({ loader: new MemoryLoader(files), ...opts });
  return env.getTemplate(page).renderWithDetails({});
}

const theme = (extra: Record<string, string> = {}) => ({
  'my-theme/theme.json': '{"label": "My theme"}',
  'my-theme/fields.json': JSON.stringify(fields),
  ...extra,
});

describe('theme', () => {
  test('field defaults, from the nearest folder with theme.json', () => {
    const r = render('my-theme/templates/page.html', theme({
      'my-theme/templates/page.html': '{{ theme.max_width }}|{{ theme.colors.primary.css }}|{{ theme.colors.none.css }}|{{ theme.count }}|{{ type(theme.count) }}|{{ theme|length }}',
    }));
    assert.equal(r.output, '1200|rgba(51, 102, 153, 50%)|||null|5');
    assert.deepEqual(r.warnings, []);
  });
  test('theme and its groups print their keys with empty values, in HashMap order', () => {
    const r = render('my-theme/templates/page.html', theme({ 'my-theme/templates/page.html': '{{ theme }}|{{ theme.colors }}' }));
    assert.equal(r.output, '{max_width=, gap=, count=, colors=, base=}|{none=, primary=}');
  });
  test('color, font and spacing values', () => {
    const r = render('my-theme/templates/page.html', theme({
      'my-theme/templates/page.html': '{{ theme.colors.primary }}\n{{ theme.colors.none }}\n{{ theme.base.css }}\n{{ theme.base.style }}\n{{ theme.gap.css }}',
    }));
    assert.equal(r.output, [
      '{color=#336699, opacity=50, rgba=rgba(51, 102, 153, 0.5), rgb=rgb(51, 102, 153), hex=#336699, css=rgba(51, 102, 153, 50%)}',
      '{color=null, opacity=null, rgba=null, rgb=null, hex=null, css=}',
      'color: #222222;font-size: 16px;font-weight: 400; font-family: Lato;',
      'font-weight: 400; text-decoration: none; font-family: Lato; font-style: normal',
      'padding-right: 6%;\npadding-left: 5px;\nmargin-top: 1rem;\n',
    ].join('\n'));
  });
  test('includes see the page\'s theme', () => {
    const r = render('my-theme/templates/page.html', theme({
      'my-theme/templates/page.html': "{% include '../partials/p.html' %}",
      'my-theme/partials/p.html': 'P:{{ theme.max_width }}',
    }));
    assert.equal(r.output, 'P:1200');
  });
  test('themeSettings are laid over the defaults', () => {
    const r = render('my-theme/templates/page.html', theme({
      'my-theme/templates/page.html': '{{ theme.max_width }}|{{ theme.colors.primary.css }}|{{ theme.count }}',
    }), { themeSettings: { max_width: 960, colors: { primary: { opacity: 100 } }, count: 3 } });
    assert.equal(r.output, '960|#336699|3');
  });
  test('outside a theme, theme is {}', () => {
    const r = render('page.html', { 'page.html': '{{ theme }}|{{ type(theme) }}|{{ theme.x }}|{{ theme|length }}' });
    assert.equal(r.output, '{}|dict||0');
  });
  test('a broken fields.json gives {} with a warning', () => {
    const r = render('t/page.html', { 't/theme.json': '{}', 't/fields.json': '[oops', 't/page.html': '{{ theme }}' });
    assert.equal(r.output, '{}');
    assert.match(r.warnings[0].message, /fields\.json isn't valid JSON/);
  });
  test('a variable named theme wins', () => {
    const env = createHublEnvironment({ loader: new MemoryLoader(theme({ 'my-theme/t.html': '{{ theme }}' })) });
    assert.equal(env.getTemplate('my-theme/t.html').render({ theme: 'mine' }), 'mine');
  });
});

describe('Environment.addLazyGlobal', () => {
  test('computed once per render, from the page', () => {
    let calls = 0;
    const env = new Environment({ loader: new MemoryLoader({ 'a.html': "{{ g }}{% include 'b.html' %}", 'b.html': '{{ g }}' }) });
    env.addLazyGlobal('g', (ctx) => { calls++; return `[${ctx.page}]`; });
    assert.equal(env.getTemplate('a.html').render(), '[a.html][a.html]');
    assert.equal(calls, 1);
    env.getTemplate('a.html').render();
    assert.equal(calls, 2);
  });
});
