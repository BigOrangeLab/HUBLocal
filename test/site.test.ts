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
