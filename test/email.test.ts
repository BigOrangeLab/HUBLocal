// SPDX-License-Identifier: GPL-3.0-or-later
//
// Email templates (src/hubl/email.ts), following the hs_email_* and
// hs_contact_tokens_in_page cases in oracle/hubspot-cases.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader } from '../src/index.ts';

const render = (t: string, site: Record<string, unknown> = { pageType: 'email' }, vars = {}) =>
  createHublEnvironment({ loader: new MemoryLoader({ 'templates/e.html': t }), site }).getTemplate('templates/e.html').renderWithDetails(vars);

test('email links and sections use the site domain', () => {
  const r = render('{{ unsubscribe_link }}|{{ unsubscribe_link_all }}|{{ view_as_page_url }}|{{ subscription_name }}', { pageType: 'email', domain: 'www.example.com', language: 'fr-CA' });
  assert.equal(r.output, 'https://www.example.com/hs/preferences-center/fr/page?data=hublocal-preview|https://www.example.com/hs/preferences-center/fr/direct?data=hublocal-preview|https://www.example.com/00000000-0000-0000-0000-000000000000|emails');
  assert.deepEqual(r.warnings, []);
  assert.equal(render('{{ unsubscribe_section|striptags }}', { pageType: 'email', siteSettings: { companyName: 'Acme' } }).output,
    'You received this email because you are subscribed to emails from Acme. If you prefer not to receive emails from Acme you may unsubscribe or set your email preferences.');
});

test('contact, company and owner print tokens, or the site\'s recipient values', () => {
  assert.equal(render('{{ contact }}|{{ contact.FirstName }}|{{ company.name }}|{{ owner.email }}|{{ personalization_token("contact.firstname", "Friend") }}').output,
    '{{contact}}|CONTACT.FIRSTNAME|COMPANY.NAME|OWNER.EMAIL|Friend');
  const site = { pageType: 'email', request: { contact: { firstname: 'Ada' } } };
  assert.equal(render('{{ contact.firstname }}|{{ contact.lastname }}|{{ personalization_token("contact.firstname", "Friend") }}', site).output, 'Ada|CONTACT.LASTNAME|Ada');
  // Page templates have them too.
  assert.equal(render('{{ contact.firstname }}|{{ type(owner) }}|[{{ unsubscribe_link }}]', {}).output, 'CONTACT.FIRSTNAME|dict|[]');
});

test('widgets and modules use div wrappers with inherited text styles; email tags render', () => {
  const style = 'style="color: inherit; font-size: inherit; line-height: inherit;"';
  assert.equal(render('{% text "t" value="z" %}').output, `<div id="hs_cos_wrapper_t" class="hs_cos_wrapper hs_cos_wrapper_widget hs_cos_wrapper_type_text" ${style} data-hs-cos-general-type="widget" data-hs-cos-type="text">z</div>`);
  assert.match(render('{% module "m" path="@hubspot/rich_text" html="y" %}').output, new RegExp(`^<div id="hs_cos_wrapper_m" [^>]*${style}[^>]*><div id="hs_cos_wrapper_m_"`));
  assert.match(render('{% email_simple_subscription "s" %}').output, /Email Unsubscribe/);
  assert.match(render('{% text "t" value="z" %}', {}).output, /^<span [^>]*style=""/);
});

test('content and body classes in an email', () => {
  assert.equal(render('{{ content.email_type }}|[{{ content.subject }}]|[{{ builtin_body_classes }}]').output, 'BATCH_EMAIL|[]|[  hs-content-id-1 hs-email ]');
});

test('review follow-ups: dict methods, site variables, menus and missing modules', () => {
  assert.equal(render('[{{ contact.get("firstname") }}|{{ "x" in contact }}|{{ contact|list }}|{% if contact %}T{% else %}F{% endif %}|{% do contact.update({"firstname": "Z"}) %}{{ contact.firstname }}]').output,
    '[CONTACT.FIRSTNAME|false|[{{contact}}]|F|CONTACT.FIRSTNAME]');
  assert.equal(render('{{ contact.firstname }}|{{ subscription_name }}|{{ unsubscribe_link }}', { pageType: 'email', variables: { contact: { firstname: 'Var' }, subscription_name: 'X', unsubscribe_link: 'U' } }).output, 'Var|X|U');
  assert.match(render('{% menu "m" %}').output, /^<div id="hs_cos_wrapper_m" class="[^"]*type_menu" style="color: inherit;[^"]*"[^>]*>.*<\/div>$/s);
  assert.match(render('{% module "x" path="./nope" %}').output, /^<div id="hs_cos_wrapper_x" [^>]*style="color: inherit;[^"]*"[^>]*><!-- custom widget definition not found/);
});

test('filters that read attributes see the tokens and real values', () => {
  const site = { pageType: 'email', request: { contact: { firstname: 'Ada' } } };
  assert.equal(render('{{ contact|attr("firstname") }}|{{ [contact]|map(attribute="firstname")|join }}|{{ [contact]|map(attribute="lastname")|join }}|{{ [contact]|selectattr("lastname")|list|length }}', site).output, 'Ada|Ada|CONTACT.LASTNAME|1');
});

test('contact.copy() keeps the recipient\'s values and the tokens', () => {
  const env = createHublEnvironment({ loader: new MemoryLoader({ 'p.html': '{% set c = contact.copy() %}{{ c.firstname }}|{{ c.lastname }}' }), site: { request: { contact: { firstname: 'Ada' } } } });
  assert.equal(env.getTemplate('p.html').render({}), 'Ada|CONTACT.LASTNAME');
});
