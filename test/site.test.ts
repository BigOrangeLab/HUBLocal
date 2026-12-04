// SPDX-License-Identifier: GPL-3.0-or-later
//
// Site and page variables (src/hubl/site.ts), following the site_shapes case
// in oracle/hubspot-cases.json.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader } from '../src/index.ts';
import { checkSiteConfig } from '../src/hubl/site.ts';

const render = (t: string, site = {}, vars = {}) =>
  createHublEnvironment({ loader: new MemoryLoader({ 'templates/about.html': t }), site, locale: 'en-US' }).getTemplate('templates/about.html').renderWithDetails(vars);

describe('site variables', () => {
  test('defaults, with shapes as in a HubSpot template preview', () => {
    const r = render('{{ content.id }}|{{ type(content) }}|{{ content.slug }}|{{ content.absolute_url }}|{{ content.template_path }}|{{ type(content.publish_date) }}|{{ content.created == content.updated }}|{{ content.state }}|{{ content.language }}|{{ hub_id }}|{{ html_lang }}|[{{ builtin_body_classes }}]|{{ is_in_editor }}|{{ is_in_previewer }}');
    assert.equal(r.output, '1|unknown|about|https://localhost/about|templates/about.html|datetime|true|DRAFT||0|en-us|[  hs-content-id-1 hs-landing-page hs-page ]|false|false');
    assert.deepEqual(r.warnings, []);
  });
  test('a site config fills them in', () => {
    const site = { portalId: 42, domain: 'www.example.com', scheme: 'http', language: 'fr-CA', pageType: 'site', content: { id: 9, name: 'About us', meta_description: 'Hi' }, request: { query: 'a=1&b=x+y%21' }, variables: { site_settings: { company: 'Acme' } } };
    const r = render('{{ hub_id }}|{{ portal_id }}|{{ content.name }}|{{ request.full_url }}|{{ request.path_and_query }}|{{ request.query_dict.b }}|{{ page_meta.canonicalUrl }}|{{ page_meta.metaDescription }}|{{ page_meta.meta_description }}|{{ html_lang }}|[{{ builtin_body_classes }}]|{{ site_settings.company }}', site);
    assert.equal(r.output, '42|42|About us|http://www.example.com/about?a=1&b=x+y%21|/about?a=1&b=x+y%21|x y!|http://www.example.com/about|Hi|Hi|fr-ca|[  hs-content-id-9 hs-site-page hs-page ]|Acme');
  });
  test('template variables win, and request/page_meta follow a given content', () => {
    const r = render('{{ content.name }}|{{ page_meta.name }}|{{ request.path }}|{{ hub_id }}', {}, { content: { name: 'Mine', slug: 'mine' }, hub_id: 5 });
    assert.equal(r.output, 'Mine|Mine|/mine|5');
  });
  test('checkSiteConfig explains bad configs', () => {
    assert.throws(() => checkSiteConfig([]), /JSON object/);
    assert.throws(() => checkSiteConfig({ portalId: '1' }), /portalId/);
    assert.throws(() => checkSiteConfig({ content: 'x' }), /content/);
    assert.deepEqual(checkSiteConfig({ portalId: 1 }), { portalId: 1 });
  });
});

describe('site variables: review follow-ups', () => {
  test('a partial content passed to the render keeps the derived values', () => {
    const r = render('{{ page_meta.canonical_url }}|[{{ builtin_body_classes }}]|{{ request.path }}|{{ page_meta.name }}', {}, { content: { name: 'X' } });
    assert.equal(r.output, 'https://localhost/about|[  hs-content-id-1 hs-landing-page hs-page ]|/about|X');
  });
  test('a loop or set variable named content does not change request', () => {
    const r = render('{% for content in [{"slug": "loop"}] %}{{ request.path }}{% endfor %}|{% set content = {"slug": "s"} %}{{ request.path }}');
    assert.equal(r.output, '/about|/about');
  });
  test('request: a leading "?" and a path without "/" are tidied', () => {
    const r = render('{{ request.query }}|{{ request.full_url }}', { domain: 'ex.com', request: { query: '?a=1', path: 'nolead' } });
    assert.equal(r.output, 'a=1|https://ex.com/nolead?a=1');
  });
  test('checkSiteConfig rejects unknown settings and fractional portal ids', () => {
    assert.throws(() => checkSiteConfig({ portalID: 1 }), /"portalID" isn't a site setting/);
    assert.throws(() => checkSiteConfig({ portalId: 1.5 }), /whole number/);
  });
});

describe('hublocal render --site', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const cli = new URL('../src/cli/index.ts', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'hublocal-site-'));
  mkdirSync(join(dir, 'templates'));
  writeFileSync(join(dir, 'templates/p.html'), '{{ hub_id }}|{{ local_dt.zone }}|{{ 1234.5|format_number }}');
  writeFileSync(join(dir, 'site.json'), JSON.stringify({ portalId: 7, locale: 'de-DE', timeZone: 'Europe/Berlin' }));
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, 'render', 'templates/p.html', '--root', '.', ...args], { cwd: dir, encoding: 'utf8' });
  test('site settings apply, and flags win', () => {
    assert.equal(run('--site', 'site.json').stdout, '7|Europe/Berlin|1.234,5');
    assert.equal(run('--site', 'site.json', '--locale', 'en-US', '--timezone', 'UTC').stdout, '7|UTC|1,234.5');
  });
  test('bad site files fail with a message', () => {
    writeFileSync(join(dir, 'bad.json'), '{"timeZone": "Mars/Base"}');
    const r = run('--site', 'bad.json');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Mars\/Base isn't a time zone/);
    assert.match(run('--site', 'missing.json').stderr, /--site missing\.json/);
  });
});

describe('site variables inside imports', () => {
  test('imported macros and includes without context see the given content', () => {
    const env = createHublEnvironment({ loader: new MemoryLoader({
      'templates/about.html': '{% import "templates/mac.html" as m %}{{ m.p() }}|{% include "templates/inc.html" without context %}|{{ request.path }}|{{ page_meta.canonical_url }}',
      'templates/mac.html': '{% macro p() %}{{ request.path }}{% endmacro %}',
      'templates/inc.html': '{{ request.path }}',
    }) });
    assert.equal(env.getTemplate('templates/about.html').render({ content: { slug: 'given' } }), '/given|/given|/given|https://localhost/given');
  });
});

describe('hublocal render with symlinks', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { fileURLToPath } = await import('node:url');
  const { after } = await import('node:test');
  const cli = fileURLToPath(new URL('../src/cli/index.ts', import.meta.url));
  const base = mkdtempSync(join(tmpdir(), 'hublocal-links-'));
  after(() => rmSync(base, { recursive: true, force: true }));
  const real = join(base, 'real');
  const site = join(base, 'site');
  for (const d of [real, join(site, 'templates', 'partials'), join(site, 'shared', 'partials'), join(base, 'outside')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(real, 'p.html'), '{{ 2 * 3 }}');
  const link = join(base, 'link');
  symlinkSync(real, link, 'junction');
  writeFileSync(join(site, 'shared', 'real.html'), 'A{% include "./partials/p.html" %}');
  writeFileSync(join(site, 'templates', 'partials', 'p.html'), 'PART');
  writeFileSync(join(site, 'shared', 'partials', 'p.html'), 'SHARED');
  writeFileSync(join(base, 'outside', 's.html'), 'SECRET');
  symlinkSync('../shared/real.html', join(site, 'templates', 'link.html'));
  symlinkSync('../../outside/s.html', join(site, 'templates', 'out.html'));
  const run = (args: string[], cwd: string) => spawnSync(process.execPath, [cli, 'render', ...args], { cwd, encoding: 'utf8' });

  test('a template given relative to the real directory is inside the linked root', () => {
    const r = run(['p.html', '--root', link], real);
    assert.equal(r.stderr, '');
    assert.equal(r.stdout, '6');
  });
  test('a missing --root, or a file as --root, fails with a message', () => {
    for (const root of [join(real, 'nope'), join(real, 'p.html')]) {
      const r = run(['p.html', '--root', root], real);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /no such directory: --root/);
    }
  });
  test('a linked template keeps its own name, so relative includes start from the link', () => {
    const r = run(['templates/link.html', '--root', site], site);
    assert.equal(r.stdout, 'APART');
  });
  test('a linked template pointing outside its folder is refused without --root', () => {
    const r = run(['templates/out.html'], site);
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.stdout, /SECRET/);
  });
});
