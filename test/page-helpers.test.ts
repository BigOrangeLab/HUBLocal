// SPDX-License-Identifier: GPL-3.0-or-later
//
// Small page helpers (src/hubl/page-helpers.ts), following the helper_* cases
// in oracle/hubspot-cases.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHublEnvironment, MemoryLoader } from '../src/index.ts';

const render = (t: string, site: Record<string, unknown> = {}) =>
  createHublEnvironment({ loader: new MemoryLoader({ p: t }), site }).getTemplate('p').renderWithDetails({});

test('personalization_token: default, capitals, deal/ticket tokens, and ""', () => {
  const r = render("[{{ personalization_token('contact.firstname', 'Friend') }}|{{ personalization_token('contact.email') }}|{{ personalization_token('owner.firstname', 'O') }}|{{ personalization_token('deal.amount', 5) }}|{{ personalization_token('contact', 'D') }}|{{ personalization_token('a.b.c', 'D') }}|{{ personalization_token('contact.firstname', default='K') }}]");
  assert.equal(r.output, '[Friend|CONTACT.EMAIL|O|{{deal.amount}}|||K]');
  assert.equal(r.warnings.length, 2);
});

test('personalization_token reads request.contact when the site sets one', () => {
  assert.equal(render("{{ personalization_token('contact.firstname', 'Friend') }}|{{ personalization_token('contact.lastname', 'X') }}", { request: { contact: { firstname: 'Ada' } } }).output, 'Ada|X');
});

test('personalization_token: the object type is case-sensitive; unknown types give ""', () => {
  const r = render("[{{ personalization_token('DEAL.amount') }}|{{ personalization_token('Deal.amount', 'x') }}|{{ personalization_token('Contact.firstname') }}|{{ personalization_token('contact.FirstName') }}|{{ personalization_token('foo.bar', 'D') }}|{{ type(personalization_token('contact.x', 5)) }}]");
  assert.equal(r.output, '[|x||CONTACT.FIRSTNAME||str]');
  assert.equal(r.warnings.length, 4);
});

test('personalization_token reads the contact variable before request.contact', () => {
  const t = "{{ personalization_token('contact.firstname') }}|{{ personalization_token('contact.lastname') }}|{{ personalization_token('contact.toString', 'T') }}";
  const env = createHublEnvironment({ loader: new MemoryLoader({ p: t }), site: { request: { contact: { firstname: 'Ada', lastname: 'L' } } } });
  assert.equal(env.getTemplate('p').renderWithDetails({ contact: { firstname: 'Grace' } }).output, 'Grace|L|T');
});

test('require_personalization_properties renders nothing', () => {
  const r = render("[{{ require_personalization_properties(['firstname']) }}|{% set x = require_personalization_properties(['firstname']) %}{{ x is defined }}]");
  assert.equal(r.output, '[|false]');
});

test('flag_content_for_access_check, include_default_custom_css and module_asset_url', () => {
  const r = render("[{{ flag_content_for_access_check(123) }}|{{ flag_content_for_access_check('abc') }}|{{ include_default_custom_css() }}|{{ module_asset_url('a b') }}|{{ module_asset_url(none) }}]");
  assert.equal(r.output, "[hs-member-content-access=\"123\"|||(missing asset 'a b')|]");
  assert.equal(r.warnings.length, 3);
});
