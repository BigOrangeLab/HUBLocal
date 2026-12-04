// SPDX-License-Identifier: GPL-3.0-or-later
//
// color_variant, type, resize_image_url and unixtimestamp, following the hf_*
// cases in oracle/hubspot-cases.json.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment } from '../src/index.ts';

const env = createHublEnvironment();
const run = (t: string) => env.fromString(t).renderWithDetails({});
const out = (t: string) => run(t).output;

describe('color_variant', () => {
  test('adds to each channel, clamped, lowercase', () => {
    assert.equal(out('{{ color_variant("#ff0000", 80) }}|{{ color_variant("#336699", -40) }}|{{ color_variant("#f00", 20) }}|{{ color_variant("ABCDEF", 1) }}|{{ color_variant("#FFAA00", -300) }}'), '#ff5050|#0b3e71|#ff1414|#accef0|#000000');
  });
  test('the amount is truncated; numeric text works', () => {
    assert.equal(out('{{ color_variant("#123456", 1.7) }}|{{ color_variant("#123456", -1.7) }}|{{ color_variant("#123456", "10") }}'), '#133557|#113355|#1c3e60');
  });
  test('other lengths come back unchanged; bad hex and bad amounts give "", with warnings', () => {
    const r = run('[{{ color_variant("rgb(1,2,3)", 1) }}][{{ color_variant("red", 1) }}][{{ color_variant("#123456") }}][{{ color_variant("#123456", true) }}]');
    assert.equal(r.output, '[rgb(1,2,3)][][][]');
    assert.equal(r.warnings.length, 4);
  });
});

describe('type', () => {
  test('Java-ish names', () => {
    assert.equal(out('{% macro m() %}{% endmacro %}{{ type("x") }}|{{ type(1) }}|{{ type(1.0) }}|{{ type([]) }}|{{ type({}) }}|{{ type(none) }}|{{ type(nope) }}|{{ type(true) }}|{{ type(today()) }}|{{ type(m) }}'),
      'str|long|float|list|dict|null|null|bool|datetime|null');
  });
  test('not exactly one argument gives nothing', () => {
    assert.equal(out('[{{ type() }}][{{ type(1, 2) }}]'), '[][]');
  });
});

describe('resize_image_url', () => {
  const U = 'https://f.hubspotusercontent-na2.net/hubfs/1/a.png';
  test('file-manager URLs get the resizing path and parameters', () => {
    assert.equal(out(`{{ resize_image_url("${U}", 100, 50, 0, true) }}`), 'https://f.hubspotusercontent-na2.net/hub/1/hubfs/a.png?width=100&height=50&upscale=true&name=a.png');
    assert.equal(out(`{{ resize_image_url("${U}?x=1", 0, 0, 300) }}`), 'https://f.hubspotusercontent-na2.net/hub/1/hubfs/a.png?x=1&length=300&name=a.png');
    assert.equal(out('{{ resize_image_url("https://cdn2.hubspot.net/hubfs/1/b/c d.jpg", 100.5) }}'), 'https://cdn2.hubspot.net/hub/1/hubfs/b/c d.jpg?width=100&name=c d.jpg');
  });
  test('other URLs are unchanged; no size or keyword arguments give ""', () => {
    assert.equal(out(`[{{ resize_image_url("https://e.com/hubfs/1/a.png", 100) }}][{{ resize_image_url("${U}") }}][{{ resize_image_url("${U}", width=100) }}]`), '[https://e.com/hubfs/1/a.png][][]');
  });
});

describe('unixtimestamp', () => {
  test('a date in milliseconds, or now', () => {
    assert.equal(out('{{ unixtimestamp("2026-03-05T10:20:30Z"|strtotime("yyyy-MM-dd\'T\'HH:mm:ssX")) }}|{{ unixtimestamp(5) }}|{{ unixtimestamp() > 1700000000000 }}'), '1772706030000|5|true');
  });
  test('not a date gives nothing, with a warning', () => {
    const r = run('[{{ unixtimestamp("x") }}]');
    assert.equal(r.output, '[]');
    assert.equal(r.warnings.length, 1);
  });
});
