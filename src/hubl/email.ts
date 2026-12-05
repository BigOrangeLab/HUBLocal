// SPDX-License-Identifier: GPL-3.0-or-later
//
// Email templates (pageType "email" in the site config), as a portal's email
// template preview renders them (the hs_email_* cases in
// oracle/hubspot-cases.json):
// - unsubscribe_link, unsubscribe_link_all and view_as_page_url are URLs on
//   the portal's domain; unsubscribe_section and view_as_page_section are the
//   footer sentences with those links. A portal signs each link with a data
//   token and gives the web version a UUID; HubLocal uses fixed stand-ins.
// - subscription_name is "emails" and email_body_padding "30" with no email.
// - contact, company and owner are dicts. With no recipient, a property
//   prints as a token in capitals (contact.firstname gives
//   "CONTACT.FIRSTNAME", whatever its case), and the dict prints as
//   "{{contact}}". Values from the site's request.contact are used instead.
// - Widget and module wrappers are divs with
//   style="color: inherit; font-size: inherit; line-height: inherit;".
// - In page templates only contact, company and owner exist.

import type { Environment, RenderContext } from '../core/environment.ts';
import { TO_STRING, ATTR_FALLBACK, escapeHtml } from '../core/runtime.ts';
import type { SiteConfig } from './site.ts';
import { splitModuleArgs } from './modules.ts';
import { wrapper } from './widgets.ts';

/** What email_simple_subscription shows outside a sent email (hs_email_tags). */
const SUBSCRIPTION_PREVIEW = '<div class="page-header">\n    <h1>Email Unsubscribe </h1>\n    \n</div>\n\n<h3 style="font-weight: normal">There was a problem loading the page. Try using the same link from a more recent email, or contact the company to update your subscription preferences.</h3>\n';

const EMAIL = Symbol('hublocal.email');

/** Whether templates in this environment render as email. */
export const isEmail = (ctx: RenderContext): boolean => (ctx.env as unknown as Record<symbol, unknown>)[EMAIL] === true;

/** The style attribute of a widget or module wrapper. */
export const EMAIL_STYLE = 'color: inherit; font-size: inherit; line-height: inherit;';
export const wrapperStyle = (ctx: RenderContext): string => (isEmail(ctx) ? EMAIL_STYLE : '');

/**
 * A recipient object in an email preview: a property without a value prints
 * as its token in capitals (CONTACT.FIRSTNAME), yet the dict has no keys:
 * "x" in contact is false, {% if contact %} is false, and update() changes
 * nothing (hs_email_contact_dict_methods).
 */
export class TokenDict extends Map<string, unknown> {
  readonly prefix: string;
  readonly data: Record<string, unknown>;
  constructor(prefix: string, values: Record<string, unknown> = {}) {
    super();
    this.prefix = prefix;
    this.data = values;
    Object.defineProperty(this, TO_STRING, { value: () => `{{${prefix.toLowerCase()}}}`, enumerable: false });
    Object.defineProperty(this, ATTR_FALLBACK, { value: (prop: string) => this.get(prop), enumerable: false });
  }
  /** The recipient's own value for a property, if the site gave one. */
  real(prop: string): unknown {
    return Object.hasOwn(this.data, prop) ? this.data[prop] : undefined;
  }
  override get(prop: string): unknown {
    const v = this.real(prop);
    return v === undefined || v === null || v === '' ? `${this.prefix}.${String(prop).toUpperCase()}` : v;
  }
  /** copy() keeps the recipient's values and the tokens. */
  clone(): TokenDict { return new TokenDict(this.prefix, { ...this.data }); }
  /** update() and item assignment don't change it. */
  override set(): this { return this; }
}

/** Stand-ins for the data token a portal signs each link with, and the web version's UUID. */
const LINK_DATA = 'hublocal-preview';
const PAGE_ID = '00000000-0000-0000-0000-000000000000';

export function registerEmail(env: Environment, site: SiteConfig = {}): void {
  // site.variables replace built-in globals, these included (docs/site.md).
  const given = new Set(Object.keys((site.variables ?? {}) as object));
  const global = (name: string, value: unknown) => { if (!given.has(name)) env.addGlobal(name, value); };
  const lazy = (name: string, fn: () => unknown) => { if (!given.has(name)) env.addLazyGlobal(name, fn); };
  // contact, company and owner exist in page templates too (hs_email_vars_in_page).
  const request = (site.request ?? {}) as Record<string, unknown>;
  const obj = (k: string) => (request[k] && typeof request[k] === 'object' ? request[k] as Record<string, unknown> : {});
  lazy('contact', () => new TokenDict('CONTACT', obj('contact')));
  lazy('company', () => new TokenDict('COMPANY', obj('company')));
  lazy('owner', () => new TokenDict('OWNER', obj('owner')));
  if (site.pageType !== 'email') return;
  Object.defineProperty(env, EMAIL, { value: true });
  const base = `${site.scheme ?? 'https'}://${site.domain ?? 'localhost'}`;
  const lang = (site.language ?? 'en').toLowerCase().split(/[-_]/)[0] || 'en';
  const unsubscribe = `${base}/hs/preferences-center/${lang}/page?data=${LINK_DATA}`;
  const viewAsPage = `${base}/${PAGE_ID}`;
  const company = String((site.siteSettings as Record<string, unknown> | undefined)?.companyName ?? '');
  const link = (href: string, n: number, body: string, color = true) =>
    `<a href="${escapeHtml(href)}" style="${color ? 'color: #999999; ' : ''}text-decoration: underline; white-space: nowrap" target="_blank" data-hs-link-id="${n}">${body}</a>`;
  global('unsubscribe_link', unsubscribe);
  global('unsubscribe_link_all', `${base}/hs/preferences-center/${lang}/direct?data=${LINK_DATA}`);
  global('view_as_page_url', viewAsPage);
  global('unsubscribe_section',
    `You received this email because you are subscribed to emails from ${escapeHtml(company)}.<br>If you prefer not to receive emails from <span class="il">${escapeHtml(company)}</span> you may ${link(unsubscribe, 0, 'unsubscribe')} or set your ${link(unsubscribe, 1, '<span style="color: #999999; text-decoration: underline;">email preferences</span>', false)}.`);
  global('view_as_page_section', `Not rendering correctly? View this email as a web page ${link(viewAsPage, 0, 'here')}.`);
  global('subscription_name', 'emails');
  global('email_body_padding', '30');
  // Email-only widget tags; in a preview, only the subscription form has content.
  for (const [type, body] of [['email_simple_subscription', SUBSCRIPTION_PREVIEW], ['email_view_as_web_page', ''], ['email_can_spam', '']] as const) {
    env.addTag(type, {
      hasBody: false,
      rawArgs: true,
      render(call) {
        const name = splitModuleArgs(call.raw ?? '').name ?? '';
        return wrapper(name, type, body, call.ctx);
      },
    });
  }
}
