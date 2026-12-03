// SPDX-License-Identifier: GPL-3.0-or-later
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Environment, FileSystemLoader, MemoryLoader } from '../src/index.ts';

const env = new Environment();
const r = (src: string, vars: Record<string, unknown> = {}) => env.renderString(src, vars);

describe('templates cannot reach JavaScript internals', () => {
  test('inherited members of a dict are not visible', () => {
    assert.equal(r('[{{ d.constructor }}][{{ d.__proto__ }}][{{ d.toString }}][{{ d["hasOwnProperty"] }}]', { d: {} }), '[][][][]');
    assert.equal(r('[{{ {}.constructor }}]'), '[]');
  });
  test('Object.prototype cannot be polluted', () => {
    for (const src of [
      '{% do {}.__proto__.update({"polluted": "YES"}) %}',
      '{% do {}.__proto__.put("polluted", "YES") %}',
      '{% set d = {"__proto__": {"polluted": "YES"}} %}{{ d.polluted }}',
      '{% set d = {} %}{% do d.update({"__proto__": {"polluted": "YES"}}) %}',
      '{% set d = {} %}{% do d.put("__proto__", {"polluted": "YES"}) %}',
    ]) {
      env.fromString(src).renderWithDetails();
      assert.equal(({} as Record<string, unknown>).polluted, undefined, src);
    }
    assert.equal(r('{% set e = {} %}[{{ e.polluted }}]'), '[]');
  });
  test('a "__proto__" key is just a key', () => {
    assert.equal(r('{% set d = {"__proto__": 1} %}{{ d["__proto__"] }}|{{ d.keys()|join }}'), '1|__proto__');
  });
  test('own keys and dict methods still work', () => {
    assert.equal(r('{{ d.a }}|{{ d.items()|map(attribute="key")|join }}|{{ d.keys()|join }}', { d: { a: 1, b: 2 } }), '1|ab|ab');
  });
});

describe('HTML-safe filters escape data', () => {
  const ae = new Environment({ autoescape: true });
  test('urlize returns a plain string, so autoescape escapes it (as Jinjava)', () => {
    const s = '<img src=x onerror=alert(1)> http://a.io';
    assert.ok(!ae.renderString('{{ s|urlize }}', { s }).includes('<img'));
    assert.equal(r('{{ s|urlize }}', { s: 'see http://a.io' }), 'see <a href="http://a.io">http://a.io</a>');
  });
  test('xmlattr drops keys that are not attribute names', () => {
    const res = env.fromString('{{ d|xmlattr }}').renderWithDetails({ d: { 'x onmouseover=alert(1) y': '1', ok: '<' } });
    assert.equal(res.output, ' ok="&lt;"');
    assert.match(res.warnings[0].message, /isn't a valid attribute name/);
  });
  test('a missing include path cannot close its comment', () => {
    const e = new Environment({ loader: new MemoryLoader({}) });
    const out = e.renderString('{% include p %}', { p: "x' --><script>alert(1)</script><!--" });
    assert.ok(!out.includes('<script>'));
    assert.ok(out.startsWith('<!-- Missing Template at Path: ') && out.endsWith(' -->'));
  });
});

describe('FileSystemLoader stays inside its root', () => {
  test('symlinks pointing outside the root are not followed', () => {
    const base = mkdtempSync(join(tmpdir(), 'hublocal-sec-'));
    const root = join(base, 'root');
    mkdirSync(join(root, 'sub'), { recursive: true });
    writeFileSync(join(base, 'secret.txt'), 'SECRET');
    writeFileSync(join(root, 'ok.html'), 'ok');
    symlinkSync(join(base, 'secret.txt'), join(root, 'link.html'));
    symlinkSync(base, join(root, 'sub', 'up'));
    symlinkSync(join(root, 'ok.html'), join(root, 'inside.html'));
    const e = new Environment({ loader: new FileSystemLoader(root) });
    assert.ok(!e.renderString('{% include "link.html" %}').includes('SECRET'));
    assert.ok(!e.renderString('{% include "sub/up/secret.txt" %}').includes('SECRET'));
    assert.equal(e.renderString('{% include "inside.html" %}'), 'ok');
    assert.ok(!e.renderString('{% include "../secret.txt" %}').includes('SECRET'));
  });
});
