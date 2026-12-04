// SPDX-License-Identifier: GPL-3.0-or-later
//
// Page and site variables HubSpot defines for every page: content, request,
// page_meta, hub_id/portal_id, html_lang, builtin_body_classes and the
// is_in_* flags. Values come from a site config (--site site.json, or the
// `site` option) with local defaults; template variables (--context) still
// win, since scope is looked up before globals.
//
// The shapes follow a template preview on a HubSpot portal (case
// site_shapes): content.id is a number, publish_date a date, created and
// updated milliseconds, state "DRAFT" in a preview; page_meta has each name
// in camelCase and snake_case; request.query_dict, headers and cookies are
// dicts. The values there are portal data, so only shapes are checked.

import { posix } from 'node:path';
import type { Environment, RenderContext } from '../core/environment.ts';
import { HUBL_OBJECT } from './functions.ts';
import { checkMenus, type MenuConfig } from './menus.ts';

type Values = Record<string, unknown>;

/** The site config: everything optional. */
export interface SiteConfig {
  /** The portal (hub) id: hub_id and portal_id (default 0). */
  portalId?: number;
  /** The page's domain, such as "www.example.com". */
  domain?: string;
  /** "https" (default) or "http". */
  scheme?: string;
  /** The domain's content language, such as "en" or "fr-ca", for html_lang. (content.language is none in a template preview; set it in content.) */
  language?: string;
  /** Text direction for html_lang_dir ("rtl"); none by default, as on HubSpot. */
  languageDirection?: string;
  /** Page type for builtin_body_classes: "landing" (default, as a template preview shows), "site" or "blog". */
  pageType?: string;
  /** Fields laid over content (id, name, html_title, slug, meta_description, ...). */
  content?: Values;
  /** Fields laid over request (path, query, headers, cookies, ...). */
  request?: Values;
  /** Fields laid over page_meta. */
  pageMeta?: Values;
  /** Other global variables, such as site_settings or brand_settings. */
  variables?: Values;
  /** Navigation menus by name, for menu() and {% menu %}: a list of items ({label, url, children, ...}), or {id, items}. */
  menus?: Record<string, MenuConfig>;
}

const isObj = (v: unknown): v is Values => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Mark an object as one of HubSpot's Java objects: type() gives "unknown" for it. */
function hublObject<T extends Values>(o: T): T {
  Object.defineProperty(o, HUBL_OBJECT, { value: true, enumerable: false });
  return o;
}

/** The slug for a page template: its file name without the extension ("templates/about.html" is "about"). */
function slugFor(page: string): string {
  return posix.basename(page).replace(/\.[^.]*$/, '');
}

function parseQuery(q: string): Values {
  const out: Values = {};
  for (const part of q.replace(/^\?/, '').split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const dec = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
    const k = dec(i < 0 ? part : part.slice(0, i));
    if (k === '__proto__') continue;
    out[k] = dec(i < 0 ? '' : part.slice(i + 1));
  }
  return out;
}

export function contentFor(ctx: RenderContext, site: SiteConfig): Values {
  const now = Date.now();
  const given = isObj(site.content) ? site.content : {};
  const slug = typeof given.slug === 'string' ? given.slug : slugFor(ctx.page);
  const domain = site.domain ?? 'localhost';
  const scheme = site.scheme ?? 'https';
  return hublObject({
    id: 1,
    name: null,
    html_title: '',
    title: '',
    absolute_url: `${scheme}://${domain}/${slug}`,
    template_path: ctx.page,
    language: null,
    publish_date: new Date(now),
    created: now,
    updated: now,
    slug,
    state: 'DRAFT',
    meta_description: null,
    meta_keywords: null,
    featured_image: '',
    featured_image_alt_text: '',
    author_name: null,
    label: null,
    campaign: null,
    translated_content: {},
    widgets: {},
    widget_containers: {},
    ...given,
  });
}

function requestFor(content: Values, site: SiteConfig): Values {
  const given = isObj(site.request) ? site.request : {};
  const scheme = site.scheme ?? 'https';
  const domain = typeof given.domain === 'string' ? given.domain : site.domain ?? 'localhost';
  const rawPath = typeof given.path === 'string' ? given.path : String(content.slug ?? '');
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const query = typeof given.query === 'string' ? given.query.replace(/^\?/, '') : '';
  const pathAndQuery = query ? `${path}?${query}` : path;
  // The given fields first, so the worked-out URL parts stay consistent.
  return hublObject({
    headers: {},
    cookies: {},
    postDict: {},
    referrer: '',
    remote_ip: '127.0.0.1',
    contact: null,
    ...given,
    domain, path, query, scheme,
    full_url: `${scheme}://${domain}${pathAndQuery}`,
    path_and_query: pathAndQuery,
    query_dict: parseQuery(query),
  });
}

/** page_meta: the page's SEO fields, each under its camelCase and snake_case name. */
function pageMetaFor(content: Values, site: SiteConfig): Values {
  const s = (v: unknown) => (v === null || v === undefined ? '' : v);
  const fields: Array<[string, string, unknown]> = [
    ['canonicalUrl', 'canonical_url', content.absolute_url],
    ['htmlTitle', 'html_title', s(content.html_title)],
    ['metaDescription', 'meta_description', s(content.meta_description)],
    ['metaKeywords', 'meta_keywords', s(content.meta_keywords)],
    ['name', 'name', s(content.name)],
    ['featuredImageUrl', 'featured_image_url', s(content.featured_image)],
    ['featuredImageAltText', 'featured_image_alt_text', s(content.featured_image_alt_text)],
    ['featuredImageWidth', 'featured_image_width', 0],
    ['featuredImageHeight', 'featured_image_height', 0],
  ];
  const out: Values = {};
  for (const [camel, snake, v] of fields) { out[camel] = v; out[snake] = v; }
  out.langHeaders = null;
  const given = isObj(site.pageMeta) ? site.pageMeta : {};
  return hublObject({ ...out, ...given });
}

export function registerSite(env: Environment, site: SiteConfig = {}, opts: { locale?: string } = {}): void {
  // The content request, page_meta and builtin_body_classes follow: a
  // `content` passed to the render (only the render's own variables, never a
  // loop or set variable of the same name) laid over the defaults.
  const content = (ctx: RenderContext): Values => {
    if (ctx.extras.has('hubl:content')) return ctx.extras.get('hubl:content') as Values;
    const given = ctx.root.vars.get('content');
    const base = contentFor(ctx, site);
    const out = merged(base, given);
    ctx.extras.set('hubl:content', out);
    return out;
  };
  const merged = (base: Values, given: unknown): Values => {
    if (!isObj(given)) return base;
    const slug = typeof given.slug === 'string' ? given.slug : base.slug;
    const scheme = site.scheme ?? 'https';
    return { ...base, absolute_url: `${scheme}://${site.domain ?? 'localhost'}/${String(slug)}`, ...given };
  };
  env.addLazyGlobal('content', (ctx) => contentFor(ctx, site));
  env.addLazyGlobal('request', (ctx) => requestFor(content(ctx), site));
  env.addLazyGlobal('page_meta', (ctx) => pageMetaFor(content(ctx), site));
  env.addLazyGlobal('builtin_body_classes', (ctx) => `  hs-content-id-${String(content(ctx).id)} hs-${site.pageType ?? 'landing'}-page hs-page `);
  const portal = site.portalId ?? 0;
  // site.variables can replace any global of the same name, functions included.
  env.addGlobal('hub_id', portal);
  env.addGlobal('portal_id', portal);
  // The domain's content language, lowercased ("sr-me"), else the locale's.
  env.addGlobal('html_lang', (site.language ?? opts.locale ?? 'en-US').replace(/_/g, '-').toLowerCase());
  env.addGlobal('html_lang_dir', site.languageDirection ?? null);
  // Locally, a page is never being edited or previewed in HubSpot.
  for (const name of ['is_listing_view', 'is_in_editor', 'is_in_previewer', 'is_in_template_previewer', 'is_in_module_previewer', 'is_in_global_content_editor', 'is_in_theme_editor']) {
    env.addGlobal(name, false);
  }
  env.addGlobal('is_in_page_editor', null);
  env.addGlobal('group', null);
  if (isObj(site.variables)) for (const [k, v] of Object.entries(site.variables)) if (k !== '__proto__') env.addGlobal(k, v);
}

/** Read a site config: an object, with the documented field types. Problems are thrown as messages. */
export function checkSiteConfig(v: unknown): SiteConfig {
  if (!isObj(v)) throw new Error('should hold a JSON object, such as {"portalId": 123, "domain": "www.example.com"}');
  const known = ['portalId', 'domain', 'scheme', 'language', 'languageDirection', 'pageType', 'timeZone', 'locale', 'currency', 'content', 'request', 'pageMeta', 'variables', 'themeSettings', 'menus'];
  for (const k of Object.keys(v)) if (!known.includes(k)) throw new Error(`"${k}" isn't a site setting; the settings are ${known.join(', ')}`);
  if (v.portalId !== undefined && !Number.isInteger(v.portalId)) throw new Error('"portalId" should be a whole number');
  for (const k of ['domain', 'scheme', 'language', 'languageDirection', 'pageType', 'timeZone', 'locale', 'currency']) {
    if (v[k] !== undefined && typeof v[k] !== 'string') throw new Error(`"${k}" should be text`);
  }
  for (const k of ['content', 'request', 'pageMeta', 'variables', 'themeSettings']) {
    if (v[k] !== undefined && !isObj(v[k])) throw new Error(`"${k}" should be an object`);
  }
  if (v.menus !== undefined) checkMenus(v.menus);
  return v as SiteConfig;
}
