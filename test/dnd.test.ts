// SPDX-License-Identifier: GPL-3.0-or-later
//
// dnd_area and the tags inside it. The full markup is checked against HubSpot
// by the dnd_* cases in oracle/hubspot-cases.json; these tests cover the rules.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader } from '../src/index.ts';
import { hashSetOrder } from '../src/hubl/dnd.ts';

const files = {
  'theme/modules/m.module/module.html': '{{ name }}:{{ module.t }}\n',
  'theme/modules/m.module/fields.json': '[{ "name": "t", "type": "text", "default": "dt" }]',
};
const env = createHublEnvironment({ loader: new MemoryLoader(files) });
const r = (tpl: string) => env.fromString(tpl, 'theme/templates/page.html').renderWithDetails({});
const out = (tpl: string) => r(tpl).output;
const mod = (t: string, extra = '') => `{% dnd_module path="../modules/m" t="${t}"${extra} %}{% end_dnd_module %}`;
const area = (inner: string, name = 'main') => `{% dnd_area "${name}" %}${inner}{% end_dnd_area %}`;
const names = (html: string) => [...html.matchAll(/hs_cos_wrapper_([^"]+)"[^>]*>([^<]*)</g)].map((m) => `${m[1]}=${m[2]}`);
const classes = (html: string, dnd: string) => [...html.matchAll(/class="([^"]*)"/g)].map((m) => m[1]).filter((c) => c.split(' ').includes(dnd));

describe('dnd_area', () => {
  test('a section with a module renders the grid HubSpot prints (dnd_section_module)', () => {
    assert.equal(out(area(`{% dnd_section %}${mod('1')}{% end_dnd_section %}`, 'e')),
      '<div class="container-fluid">\n<div class="row-fluid-wrapper">\n<div class="row-fluid">\n<div class="span12 widget-span widget-type-cell " style="" data-widget-type="cell" data-x="0" data-w="12">\n\n'
      + '<div class="row-fluid-wrapper row-depth-1 row-number-1 dnd-section">\n<div class="row-fluid ">\n'
      + '<div class="span12 widget-span widget-type-custom_widget dnd-module" style="" data-widget-type="custom_widget" data-x="0" data-w="12">\n'
      + '<div id="hs_cos_wrapper_e-module-1" class="hs_cos_wrapper hs_cos_wrapper_widget hs_cos_wrapper_type_module" style="" data-hs-cos-general-type="widget" data-hs-cos-type="module">e-module-1:1</div>\n\n'
      + '</div><!--end widget-span -->\n</div><!--end row-->\n</div><!--end row-wrapper -->\n\n'
      + '</div><!--end widget-span -->\n</div>\n</div>\n</div>');
  });
  test('an empty area keeps its wrapper; class is added to it', () => {
    const html = out(`{% dnd_area "x" class="wide" label="X" %}{% end_dnd_area %}`);
    assert.match(html, /^<div class="container-fluid wide">\n/);
    assert.match(html, /data-w="12">\n\n<\/div><!--end widget-span -->\n<\/div>\n<\/div>\n<\/div>$/);
  });
  test('modules are numbered with columns, in source order; rows count with sections', () => {
    const html = out(area(`{% dnd_section %}{% dnd_column width="6" offset="0" %}{% dnd_row %}${mod('a')}{% end_dnd_row %}{% end_dnd_column %}`
      + `{% dnd_column width="6" offset="6" %}{% dnd_row %}${mod('b')}{% end_dnd_row %}{% end_dnd_column %}{% end_dnd_section %}`
      + `{% dnd_section %}${mod('c')}{% end_dnd_section %}`, 'q'));
    assert.deepEqual(names(html), ['q-module-2=q-module-2:a', 'q-module-4=q-module-4:b', 'q-module-5=q-module-5:c']);
    assert.deepEqual([...html.matchAll(/row-number-(\d+)/g)].map((m) => m[1]), ['1', '2', '3', '4']);
    assert.match(html, /<div class="span6 widget-span widget-type-cell dnd-column" style="" data-widget-type="cell" data-x="6" data-w="6">/);
  });
  test('side-by-side elements are printed in offset order but keep their numbers', () => {
    const html = out(area(`{% dnd_section %}${mod('1', ' width="4" offset="4"')}${mod('2', ' width="4" offset="0"')}{% end_dnd_section %}`, 'h'));
    assert.deepEqual(names(html), ['h-module-2=h-module-2:2', 'h-module-1=h-module-1:1']);
  });
  test('sections stay in source order whatever their offset (dnd_section_offset)', () => {
    const html = out(area(`{% dnd_section offset="5" %}${mod('A')}{% end_dnd_section %}{% dnd_section %}${mod('B')}{% end_dnd_section %}`, 'g'));
    assert.deepEqual(names(html), ['g-module-1=g-module-1:A', 'g-module-2=g-module-2:B']);
  });
  test('overlapping or too-wide elements blank the whole area, with a warning', () => {
    for (const cols of ['width="6"|width="6"', 'width="8" offset="6"|', 'width="12"|width="12"']) {
      const inner = cols.split('|').filter((c, i) => c || i === 0).map((c) => `{% dnd_column ${c} %}{% end_dnd_column %}`).join('');
      const res = r(area(`{% dnd_section %}${inner}{% end_dnd_section %}`));
      assert.equal(res.output, '', cols);
      assert.match(res.warnings[0].message, /overlap or go past 12 columns/, cols);
    }
  });
  test('elements in the wrong place are dropped, not counted, and warned about', () => {
    const res = r(area(`{% dnd_section %}{% dnd_row %}${mod('1')}{% end_dnd_row %}{% end_dnd_section %}`
      + `{% dnd_section %}{% dnd_column %}${mod('2')}{% end_dnd_column %}{% end_dnd_section %}{% dnd_section %}${mod('3')}{% end_dnd_section %}${mod('4')}`, 'c'));
    assert.deepEqual(names(res.output), ['c-module-2=c-module-2:3']);
    assert.equal(res.warnings.length, 3);
    assert.match(res.warnings[0].message, /dnd_row isn't allowed in a dnd_section/);
  });
  test('only dnd tags count: text, if and for inside the area are ignored', () => {
    const res = r(area(`TEXT{{ 1 }}{% if true %}{% dnd_section %}${mod('1')}{% end_dnd_section %}{% endif %}{% for i in [1] %}{% dnd_section %}{% end_dnd_section %}{% endfor %}`));
    assert.equal(names(res.output).length, 0);
    assert.doesNotMatch(res.output, /TEXT|dnd-section/);
    assert.equal(res.warnings.length, 1);
  });
  test('dnd tags outside an area render nothing', () => {
    const res = r(`[{% dnd_section %}${mod('1')}{% end_dnd_section %}]`);
    assert.equal(res.output, '[]');
    assert.match(res.warnings[0].message, /inside a \{% dnd_area %\}/);
  });
  test('unquoted width and offset run together, as for modules', () => {
    const res = r(area(`{% dnd_section %}{% dnd_column width=8 offset=4 %}{% end_dnd_column %}{% end_dnd_section %}`));
    assert.match(res.output, /span12 widget-span widget-type-cell dnd-column/);
    assert.match(res.warnings[0].message, /"width=8 offset" isn't one argument/);
  });
});

describe('dnd_module', () => {
  test('a name is ignored; module_attribute sets a field', () => {
    const res = r(area(`{% dnd_section %}{% dnd_module "x" path="../modules/m" %}{% module_attribute "t" %}B{{ 1 + 1 }}{% end_module_attribute %}{% end_dnd_module %}{% end_dnd_section %}`, 'm'));
    assert.deepEqual(names(res.output), ['m-module-1=m-module-1:B2']);
    assert.match(res.warnings[0].message, /ignores the name/);
  });
  test('only module_attribute in the body runs; nothing else, and no extras are left behind (dnd_module_body_code)', () => {
    const res = r(area(`{% dnd_section %}{% dnd_module path="../modules/m" %}{% set leak = "L" %}T{% if true %}{% module_attribute "t" %}IF{% end_module_attribute %}{% endif %}{% end_dnd_module %}{% end_dnd_section %}`, 'f') + '[{{ leak }}]');
    assert.deepEqual(names(res.output), ['f-module-1=f-module-1:dt']);
    assert.match(res.output, /\[\]$/);
    assert.equal(res.warnings.length, 1);
    assert.equal(res.extras.has('dnd-attrs'), false);
  });
  test('its own style arguments add no classes (dnd_module_own_styles)', () => {
    const html = out(area(`{% dnd_section %}${mod('1', ' padding={"top": 1} margin={"top": 2}')}{% end_dnd_section %}`));
    assert.deepEqual(classes(html, 'dnd-module'), ['span12 widget-span widget-type-custom_widget dnd-module']);
  });
  test('a width that isn\'t a whole number is warned about and ignored', () => {
    assert.match(r(area(`{% dnd_section %}{% dnd_column width="" %}{% end_dnd_column %}{% end_dnd_section %}`)).warnings[0].message, /width="" isn't a whole number/);
    const res = r(area(`{% dnd_section %}{% dnd_column width="abc" %}{% end_dnd_column %}{% end_dnd_section %}`));
    assert.match(res.output, /span12 /);
    assert.match(res.warnings[0].message, /width="abc" isn't a whole number/);
  });
  test('a missing module prints the not-found comment inside the grid', () => {
    const res = r(area(`{% dnd_section %}{% dnd_module path="../modules/nope" %}{% end_dnd_module %}{% end_dnd_section %}`));
    assert.match(res.output, /<span id="hs_cos_wrapper_main-module-1" [^>]*><!-- custom widget definition not found/);
  });
});

describe('style classes', () => {
  test('section styles are named by section index, in HubSpot\'s order (dnd_section_styles)', () => {
    const html = out(area(`{% dnd_section %}${mod('1')}{% end_dnd_section %}{% dnd_section background_color={"r": 255, "g": 0, "b": 0, "a": 1} %}${mod('2')}{% end_dnd_section %}`, 'd'));
    assert.deepEqual(classes(html, 'dnd-section'), ['row-fluid-wrapper row-depth-1 row-number-1 dnd-section', 'row-fluid-wrapper row-depth-1 row-number-2 d-row-1-background-color d-row-1-background-layers dnd-section']);
  });
  test('columns use their number; rows in a column their index there', () => {
    const html = out(area(`{% dnd_section %}${mod('1')}{% end_dnd_section %}{% dnd_section %}{% dnd_column padding={"top": 5} %}{% dnd_row %}{% end_dnd_row %}{% dnd_row padding={"top": 10} %}{% end_dnd_row %}{% end_dnd_column %}{% end_dnd_section %}`, 'v'));
    assert.deepEqual(classes(html, 'dnd-column'), ['span12 widget-span widget-type-cell v-column-2-padding dnd-column']);
    assert.deepEqual(classes(html, 'dnd-row'), ['row-fluid-wrapper row-depth-1 row-number-3 dnd-row', 'row-fluid-wrapper row-depth-1 row-number-4 dnd-row v-column-2-row-1-padding']);
  });
  test('vertical_alignment also marks the columns and modules directly inside', () => {
    const html = out(area(`{% dnd_section vertical_alignment="MIDDLE" padding={"top": 1} %}${mod('1')}{% end_dnd_section %}`, 'i'));
    assert.deepEqual(classes(html, 'dnd-section'), ['row-fluid-wrapper row-depth-1 row-number-1 i-row-0-padding dnd-section i-row-0-vertical-alignment']);
    assert.deepEqual(classes(html, 'dnd-module'), ['span12 widget-span widget-type-custom_widget i-module-1-vertical-alignment dnd-module']);
  });
  test('empty or false values add nothing; full_width with max_width drops all but alignment', () => {
    const res = r(area(`{% dnd_section full_width="false" padding={} vertical_alignment="" %}{% end_dnd_section %}{% dnd_section full_width="true" max_width="800" margin={"top": 1} vertical_alignment="TOP" %}{% end_dnd_section %}`, 'a'));
    assert.deepEqual(classes(res.output, 'dnd-section'), ['row-fluid-wrapper row-depth-1 row-number-1 dnd-section', 'row-fluid-wrapper row-depth-1 row-number-2 dnd-section a-row-1-vertical-alignment']);
    assert.match(res.warnings[0].message, /full_width and max_width/);
  });
  test('hashSetOrder follows Java\'s HashSet', () => {
    assert.deepEqual(hashSetOrder(['dnd-row', 'b-column-1-row-0-padding', 'b-column-1-row-0-margin', 'b-column-1-row-0-background-color', 'b-column-1-row-0-background-layers', 'b-column-1-row-0-vertical-alignment']),
      ['b-column-1-row-0-padding', 'b-column-1-row-0-background-layers', 'dnd-row', 'b-column-1-row-0-margin', 'b-column-1-row-0-vertical-alignment', 'b-column-1-row-0-background-color']);
  });
});
