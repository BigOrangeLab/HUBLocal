// SPDX-License-Identifier: GPL-3.0-or-later
//
// site_settings and brand_settings (src/hubl/site.ts), following the
// site_settings_defaults and brand_settings_empty cases in
// oracle/hubspot-cases.json, and Java-bean property names (src/core).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader, beanPropertyName, markSafe, TO_STRING } from '../src/index.ts';
import { checkSiteConfig } from '../src/hubl/site.ts';

const render = (t: string, site: Record<string, unknown> = {}) =>
  createHublEnvironment({ loader: new MemoryLoader({ 'p.html': t }), site }).getTemplate('p.html').renderWithDetails({});

test('beanPropertyName follows Guava LOWER_UNDERSCORE to LOWER_CAMEL', () => {
  assert.equal(beanPropertyName('company_name'), 'companyName');
  assert.equal(beanPropertyName('companyName'), 'companyName');
  assert.equal(beanPropertyName('company_street_address_1'), 'companyStreetAddress1');
  assert.equal(beanPropertyName('Primary_COLOR'), 'primaryColor');
  assert.equal(beanPropertyName('a__b'), 'aB');
  assert.equal(beanPropertyName('x_\u00e9a'), 'x\u00e9a');
  assert.equal(beanPropertyName('a_\u00dfb'), 'a\u00dfb');
});

describe('site_settings', () => {
  test('defaults of a new portal, read in camelCase or snake_case', () => {
    const r = render("{{ type(site_settings) }}|{{ site_settings|string }}|[{{ site_settings.company_name }}]|{{ site_settings.background_color }}|{{ site_settings.custom_404 }}|{{ site_settings.primary_font_size }}|[{{ site_settings.jqueryVersion }}]|{{ type(site_settings.siteSettings) }}|[{{ site_settings.siteSettings.domain }}]|{{ site_settings['company_zip'] is string }}");
    assert.equal(r.output, 'unknown|SiteSettings[id=null, portalId=null]|[]|#f2f2f2|@hubspot/cmsdefaultsystempages/templates/system/404.html|15|[]|unknown|[]|true');
  });
  test('the site config fills in the domain, portal id and language, then siteSettings', () => {
    const r = render('{{ site_settings.domain }}|{{ site_settings.portal_id }}|{{ site_settings.content_language }}|{{ site_settings.companyName }}|{{ site_settings.company_street_address_1 }}|{{ site_settings.custom_404 }}|{{ site_settings.siteSettings.companyName }}', {
      domain: 'www.example.com', portalId: 42, language: 'fr-CA',
      siteSettings: { company_name: 'Acme', companyStreetAddress1: '1 Main St', custom404: 'my404.html' },
    });
    assert.equal(r.output, 'www.example.com|42|fr-ca|Acme|1 Main St|my404.html|Acme');
  });
  test('snake_case twins follow a given value in |tojson', () => {
    const j = JSON.parse(render('{{ site_settings|tojson }}', { siteSettings: { custom404: 'x.html' } }).output);
    assert.equal(j.custom404, 'x.html');
    assert.equal(j.custom_404, 'x.html');
    assert.equal(Object.keys(j).length, 177);
  });
  test("a render's changes stay in that render", () => {
    const env = createHublEnvironment({ loader: new MemoryLoader({ a: "{% do site_settings.siteMapIncludes.append('X') %}{% do site_settings.body.update({'k': 1}) %}{% do brand_settings.colors.append('X') %}{{ site_settings.siteMapIncludes|length }}", b: '{{ site_settings.siteMapIncludes|length }}|{{ site_settings.body }}|{{ brand_settings.colors }}' }) });
    assert.equal(env.getTemplate('a').render({}), '3');
    assert.equal(env.getTemplate('b').render({}), '2|{}|[]');
    assert.equal(render('{{ site_settings.siteMapIncludes|length }}').output, '2');
  });
  test('library values keep their types, and twins share the copy', () => {
    const r = render('{{ site_settings.footer_html }}|{{ type(site_settings.footerHtml) }}', { siteSettings: { footerHtml: markSafe('<b>x</b>') } });
    assert.equal(r.output, '<b>x</b>|str');
    const cfg = { siteSettings: { custom404: { a: 1 } } };
    render("{% do site_settings.custom_404.update({'a': 99}) %}", cfg);
    assert.equal(cfg.siteSettings.custom404.a, 1);
    const marked = { a: 1 };
    Object.defineProperty(marked, TO_STRING, { value: () => 'Custom' });
    const cyc: Record<string, unknown> = { n: 1 };
    cyc.self = cyc;
    assert.equal(render('{{ brand_settings.logo }}|{{ brand_settings.c.self.self.n }}', { brandSettings: { logo: marked, c: cyc } }).output, 'Custom|1');
  });
  test('attribute= arguments read bean names in camelCase too', () => {
    const r = render("{{ [site_settings]|map(attribute='company_name')|list }}|{{ [site_settings]|selectattr('primary_font','equalto','sans-serif')|list|length }}", { siteSettings: { companyName: 'C' } });
    assert.equal(r.output, '[C]|1');
  });
  test('|tojson writes siteSettings as null, as HubSpot does', () => {
    const j = JSON.parse(render('{{ site_settings|tojson }}').output);
    assert.equal(j.siteSettings, null);
    assert.equal(render('{{ site_settings.siteSettings.primaryFont }}').output, 'sans-serif');
  });
  test('a Java bean has no dict methods', () => {
    const r = render("[{{ brand_settings.keys()|join(',') }}]");
    assert.equal(r.output, '[]');
    assert.ok(r.warnings.length);
  });
});

describe('brand_settings', () => {
  test('an empty brand kit, as on a new portal', () => {
    const r = render('{{ type(brand_settings) }}\n{{ brand_settings }}\n{{ brand_settings|tojson }}\n{{ brand_settings.primary_color }}|{{ type(brand_settings.colors) }}|{{ type(brand_settings.logo) }}');
    assert.equal(r.output,
      'unknown\n' +
      'BrandSettings{logos=[], favicons=[], colors=[], fonts=[], primaryColor=Optional.empty, secondaryColor=Optional.empty, accentColor1=Optional.empty, accentColor2=Optional.empty, primaryLogo=Optional.empty, primaryFavicon=Optional.empty}\n' +
      '{"accentColor1":null,"accentColor2":null,"accentColor3":null,"bodyFont":null,"colors":[],"fallbackFont":null,"favicon":null,"favicons":[],"fonts":[],"logo":null,"logos":[],"primaryColor":null,"primaryFavicon":null,"primaryFont":null,"primaryLogo":null,"secondaryColor":null}\n' +
      '|list|null');
  });
  test('values from the site config', () => {
    const r = render('{{ brand_settings.primary_color.color }}|{{ brand_settings.primaryColor.color }}|{{ brand_settings.logos|length }}', { brandSettings: { primaryColor: { color: '#ff0000' }, logos: [{ src: 'logo.png' }] } });
    assert.equal(r.output, '#ff0000|#ff0000|1');
  });
});

test('checkSiteConfig takes siteSettings and brandSettings objects', () => {
  assert.throws(() => checkSiteConfig({ siteSettings: 'x' }), /siteSettings/);
  assert.throws(() => checkSiteConfig({ brandSettings: [] }), /brandSettings/);
  assert.doesNotThrow(() => checkSiteConfig({ siteSettings: { companyName: 'A' }, brandSettings: {} }));
});
