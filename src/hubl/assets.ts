// SPDX-License-Identifier: GPL-3.0-or-later
//
// Page assets: require_css / require_js (functions and block tags), module.css
// and module.js, and the standard_header_includes / standard_footer_includes
// variables that print them. The markup follows what a HubSpot template
// preview produced. HubSpot's own meta tags, tracking and helper scripts in
// those variables are left out: they're specific to the portal.

import type { Environment, RenderContext } from '../core/environment.ts';
import { isDict, isTruthy, splitKwargs, toStr, SafeString } from '../core/runtime.ts';

/** Where an asset goes: the header's CSS, the header's scripts, or the footer. */
type Slot = 'css' | 'head' | 'footer';
interface Asset { slot: Slot; html: string }
interface Assets { list: Asset[]; seen: Set<string> }

// Placeholders for the include variables. They're replaced once the page is
// rendered, because the head comes before the modules that add assets. They
// are made of Unicode noncharacters (U+FDD0 to U+FDD3, reserved for internal
// use, so never real content), which filters such as |replace and |upper
// (used on HubSpot to strip its own scripts) leave whole.
const HEADER = '﷐﷑﷓';
const FOOTER = '﷐﷒﷓';
/**
 * A marker as it is, or as |escapejs, |escapejson or |urlencode leave it.
 * HubSpot fills in the assets after the page renders too, so they come out
 * unescaped even when the variable went through a filter. (In a portal
 * preview with |escapejs on the footer include, HubSpot's analytics code was
 * escaped and the required script wasn't. Not kept as an oracle case: the
 * includes hold portal-specific data.)
 */
function markerForms(marker: string): RegExp {
  const forms = [...marker].map((c) => {
    const hex = c.charCodeAt(0).toString(16);
    const utf8 = [...new TextEncoder().encode(c)].map((b) => '%' + b.toString(16).padStart(2, '0')).join('');
    return { raw: c, js: `\\\\u${hex}`, url: utf8 };
  });
  return new RegExp([forms.map((f) => f.raw).join(''), forms.map((f) => f.js).join(''), forms.map((f) => f.url).join('')].join('|'), 'gi');
}
const HEADER_FORMS = markerForms(HEADER);
const FOOTER_FORMS = markerForms(FOOTER);
/** What's left of a marker that a filter cut up, in any of those forms. */
const LEFTOVER = /[\uFDD0-\uFDD3]|\\ufdd[0-3]|%EF%B7%9[0-3]/gi;

function assets(ctx: RenderContext): Assets {
  let a = ctx.extras.get('assets') as Assets | undefined;
  if (!a) {
    a = { list: [], seen: new Set() };
    ctx.extras.set('assets', a);
  }
  return a;
}

/**
 * Add an asset to the page. With a key, a second asset with the same key is
 * dropped, and the first one's options win (HubSpot loads a URL once).
 */
export function addAsset(ctx: RenderContext, slot: Slot, html: string, key?: string): void {
  const a = assets(ctx);
  if (key !== undefined) {
    if (a.seen.has(key)) return;
    a.seen.add(key);
  }
  a.list.push({ slot, html });
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** A short stable number for a module's script variable (HubSpot uses the module's id). */
export function moduleNumber(path: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/** module.css, inlined as HubSpot's preview does. */
export function moduleCss(css: string): string {
  return `<style>\n${css.endsWith('\n') ? css : css + '\n'}</style>`;
}

/** module.js, in its own function scope, as HubSpot wraps it. */
export function moduleJs(js: string, path: string): string {
  const body = js.split('\n').map((l) => (l ? '    ' + l : l)).join('\n');
  return `<script>\n  var module_${moduleNumber(path)} = (function() {\n${body}\n  })();\n</script>`;
}

/** position="head", in any case ("HEAD" too, as on HubSpot). */
const isHead = (v: unknown) => toStr(v ?? '').toLowerCase() === 'head';

function options(v: unknown): Record<string, unknown> {
  return isDict(v) ? (v as Record<string, unknown>) : {};
}

export function registerAssets(env: Environment): void {
  // HubSpot gives a CDN URL (with .min for CSS and JS). Locally, a file's path
  // from --root, ready for a local server. What isn't a file in the theme gives
  // "", as on HubSpot (au_bare).
  env.addGlobal('get_asset_url', function (this: RenderContext, ...raw: unknown[]) {
    const { args } = splitKwargs(raw);
    const path = toStr(args[0] ?? '');
    if (!path) {
      this.warn('get_asset_url needs a path, such as get_asset_url("../css/main.css")');
      return '';
    }
    if (/^([a-z][a-z0-9+.-]*:)?\/\//i.test(path)) {
      this.warn(`get_asset_url("${path}"): HubSpot returns "" for a URL; it only takes paths to files in the design manager. Use the URL directly`);
      return '';
    }
    const r = this.env.loader?.resolve(path, this.template);
    if (!r) {
      this.warn(`get_asset_url("${path}"): no such file, so HubSpot returns "". Bare paths start at the root; use "./" for a path relative to this template`);
      return '';
    }
    return '/' + r.name;
  });

  env.addGlobal('require_css', function (this: RenderContext, ...raw: unknown[]) {
    const { args, kwargs } = splitKwargs(raw);
    const url = toStr(args[0] ?? '');
    if (!url) {
      this.warn('require_css needs a URL, as in require_css(get_asset_url("../css/main.css"))');
      return '';
    }
    const o = { ...options(args[1]), ...kwargs };
    const u = attr(url);
    const html = isTruthy(o.async)
      ? `<link class="hs-async-css" rel="preload" href="${u}" as="style" onload="this.onload=null;this.rel='stylesheet'">\n<noscript><link rel="stylesheet" href="${u}"></noscript>`
      : `<link rel="stylesheet" href="${u}">`;
    addAsset(this, 'css', html, `css:${url}`);
    return '';
  });

  env.addGlobal('require_js', function (this: RenderContext, ...raw: unknown[]) {
    const { args, kwargs } = splitKwargs(raw);
    const url = toStr(args[0] ?? '');
    if (!url) {
      this.warn('require_js needs a URL, as in require_js(get_asset_url("../js/main.js"))');
      return '';
    }
    // The second argument is a position ("head" or "footer") or a dict of options.
    const o = { ...(typeof args[1] === 'string' || args[1] instanceof SafeString ? { position: toStr(args[1]) } : options(args[1])), ...kwargs };
    const flags = `${isTruthy(o.async) ? 'async ' : ''}${isTruthy(o.defer) ? 'defer ' : ''}`;
    addAsset(this, isHead(o.position) ? 'head' : 'footer', `<script ${flags}src="${attr(url)}"></script>`, `js:${url}`);
    return '';
  });

  // {% require_css %}<style>...</style>{% end_require_css %}: the body goes in the head as is.
  env.addTag('require_css', {
    hasBody: true,
    render(call) {
      // The same body twice is added once (checked on a portal preview).
      const body = call.body();
      addAsset(call.ctx, 'css', body, `css-block:${body}`);
      return '';
    },
  });
  // {% require_js position="head" %}<script>...</script>{% end_require_js %}: the footer by default.
  env.addTag('require_js', {
    hasBody: true,
    render(call) {
      const body = call.body();
      addAsset(call.ctx, isHead(call.kwargs.position) ? 'head' : 'footer', body, `js-block:${body}`);
      return '';
    },
  });

  env.addGlobal('standard_header_includes', new SafeString(HEADER));
  env.addGlobal('standard_footer_includes', new SafeString(FOOTER));
  env.addFinisher((output, ctx) => {
    if (!new RegExp(LEFTOVER.source, 'i').test(output)) return output;
    const list = (ctx.extras.get('assets') as Assets | undefined)?.list ?? [];
    const pick = (...slots: Slot[]) => slots.flatMap((s) => list.filter((x) => x.slot === s).map((x) => x.html)).join('\n');
    const head = pick('css', 'head');
    const foot = pick('footer');
    const done = output.replace(HEADER_FORMS, () => head).replace(FOOTER_FORMS, () => foot);
    if (!new RegExp(LEFTOVER.source, 'i').test(done)) return done;
    ctx.warn('standard_header_includes or standard_footer_includes was cut up by a filter (|truncate, a slice, ...) before it was printed. HubLocal fills them in after the page renders, so it can only do that when they are printed whole; their assets are left out');
    return done.replace(LEFTOVER, '');
  });
}
