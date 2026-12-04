// SPDX-License-Identifier: GPL-3.0-or-later
//
// Navigation menus (src/hubl/menus.ts), following the menus case in
// oracle/hubspot-cases.json.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader } from '../src/index.ts';
import { checkSiteConfig } from '../src/hubl/site.ts';

const flat = ['Home', 'Products', 'Pricing', 'Blog', 'Company'].map((label) => ({ label }));
const nested = {
  id: 77,
  items: [
    { label: 'Home', url: '/' },
    { label: 'Products', url: '/products/', children: [{ label: 'A & B', url: 'https://www.example.com/products/a?x=1', linkTarget: '_blank' }, { label: 'C', url: '/products/c' }] },
  ],
};
const render = (t: string, site: Record<string, unknown> = {}) =>
  createHublEnvironment({ loader: new MemoryLoader({ 'p.html': t }), site: { menus: { default: flat, main: nested }, ...site } }).getTemplate('p.html').renderWithDetails({});

describe('menu()', () => {
  test('a root node whose children are the items, printed as on HubSpot', () => {
    const r = render("{% set m = menu('default') %}{{ m }}\n{{ m.children[0] }}\n{{ m.level }}|{{ m.children[0].level }}|{{ type(m) }}|{{ type(m.children) }}|{{ m.children|map(attribute='label')|join(',') }}");
    assert.equal(r.output,
      'PageTreeNode{label=null, url=null, children=Products, Company, Pricing, Home, Blog, activeBranch=false, activeNode=false, level=0, pageTitle=null, pageId=null, slug=null, linkTarget=null}\n' +
      'PageTreeNode{label=Home, url=, children=, activeBranch=false, activeNode=false, level=1, pageTitle=null, pageId=null, slug=null, linkTarget=null}\n' +
      '0|1|unknown|list|Home,Products,Pricing,Blog,Company');
    assert.deepEqual(r.warnings, []);
  });
  test('names ignore case; ids work too', () => {
    assert.equal(render("{{ menu('DEFAULT').children|length }}|{{ menu(77).children|length }}|{{ menu('77').children[1].label }}").output, '5|2|Products');
  });
  test('an unknown menu is an empty root, with a warning', () => {
    const r = render("{{ menu('nosuch') }}");
    assert.match(r.output, /^PageTreeNode\{label=null, url=null, children=, .*level=null,/);
    assert.match(r.warnings[0].message, /no menu "nosuch".*site config/);
    assert.match(render('{{ menu() }}').warnings[0].message, /needs a menu name/);
  });
  test('active items follow request.path', () => {
    const r = render("{% for c in menu('main').children %}{{ c.label }}:{{ c.activeNode }}/{{ c.activeBranch }}{% for g in c.children %} {{ g.label }}:{{ g.activeNode }}/{{ g.activeBranch }}{% endfor %};{% endfor %}", { request: { path: '/products/a/' } });
    assert.equal(r.output, 'Home:false/false;Products:false/true A & B:true/true C:false/false;');
  });
  test('pprint and tojson', () => {
    const r = render("{{ menu('default').children[0]|pprint }}\n{{ menu('default').children[0]|tojson }}");
    const [pp, json] = r.output.split('\n');
    assert.match(pp, /^\(PageTreeNode: PageTreeNode\{label=Home,/);
    const o = JSON.parse(json);
    assert.equal(o.label, 'Home');
    assert.equal(o.nodeType, 3);
    assert.deepEqual(o.children, []);
  });
});

describe('{% menu %}', () => {
  test('flat menu markup, as on HubSpot', () => {
    const r = render("{% menu \"c1\" site_map_name='default', flyouts=false, flow='vertical' %}");
    assert.equal(r.output,
      '<span id="hs_cos_wrapper_c1" class="hs_cos_wrapper hs_cos_wrapper_widget hs_cos_wrapper_type_menu" style="" data-hs-cos-general-type="widget" data-hs-cos-type="menu"><div id="hs_menu_wrapper_c1" class="hs-menu-wrapper active-branch no-flyouts hs-menu-flow-vertical" role="navigation" data-sitemap-name="default" data-menu-id="1" aria-label="Navigation Menu">\n <ul role="menu">\n' +
      flat.map((i) => `  <li class="hs-menu-item hs-menu-depth-1" role="none"><a href="javascript:;" role="menuitem">${i.label}</a></li>\n`).join('') +
      ' </ul>\n</div></span>');
  });
  test('no name: the id is menu_<id>; no site_map_name: the default menu', () => {
    const r = render("{% menu site_map_name='main' %}|{% menu \"x\" %}");
    assert.match(r.output, /id="hs_cos_wrapper_menu_77".*data-menu-id="77"/);
    assert.match(r.output, /id="hs_menu_wrapper_x".*data-sitemap-name="default"/);
  });
  test('nested items, links, targets, active classes and max_levels', () => {
    const r = render("{% menu \"m\" site_map_name='main' %}", { request: { path: '/products/c' } });
    assert.match(r.output, /<li class="hs-menu-item hs-menu-depth-1 hs-item-has-children active-branch" role="none"><a href="\/products\/" aria-haspopup="true" aria-expanded="false" role="menuitem">Products<\/a>\n   <ul role="menu" class="hs-menu-children-wrapper">\n/);
    assert.match(r.output, /<a href="https:\/\/www\.example\.com\/products\/a\?x=1" target="_blank" role="menuitem">A &amp; B<\/a>/);
    assert.match(r.output, /hs-menu-depth-2 active-branch active" role="none"><a href="\/products\/c"/);
    const one = render("{% menu \"m\" site_map_name='main', max_levels=1 %}");
    assert.doesNotMatch(one.output, /depth-2|has-children/);
  });
  test('an unknown menu shows the placeholder, with a warning', () => {
    const r = render("{% menu \"b1\" site_map_name='nosuch' %}");
    assert.match(r.output, /data-sitemap-name="default_horizontal_menu_html"[\s\S]*Menu Item 4[\s\S]*<\/div>\n<\/span>$/);
    assert.match(r.warnings[0].message, /placeholder/);
  });
});

test('checkSiteConfig checks menus', () => {
  assert.throws(() => checkSiteConfig({ menus: [] }), /"menus" should be an object/);
  assert.throws(() => checkSiteConfig({ menus: { main: 'x' } }), /menu "main"/);
  assert.throws(() => checkSiteConfig({ menus: { main: [{ label: 1 }] } }), /"label"/);
  assert.throws(() => checkSiteConfig({ menus: { main: { id: 'a', items: [] } } }), /"id"/);
  assert.throws(() => checkSiteConfig({ menus: { main: [{ label: 'a', children: [{ url: 2 }] }] } }), /children of "a"/);
  assert.doesNotThrow(() => checkSiteConfig({ menus: { main: nested, default: flat } }));
});
