// SPDX-License-Identifier: GPL-3.0-or-later
//
// HubSpot's built-in widget tags, as a portal renders them (the widget_* cases
// in oracle/hubspot-cases.json):
//   {% text "name" value="..." %}            {% rich_text "name" html="..." %}
//   {% raw_html "name" value="..." %}        {% header "name" value="..." header_tag="h2" %}
//   {% section_header "name" header=... subheader=... heading_level="h2" %}
//   {% image "name" src=... alt=... width=... %}
//   {% linked_image "name" src=... link=... target=... %}
//   {% boolean "name" value=... %}  {% choice "name" value=... %}  {% color "name" color=... %}
// Each renders inside HubSpot's wrapper span. no_wrapper=True drops the span;
// export_to_template_context=True renders nothing and puts the arguments in
// widget_data.<name>.
//
// Tags whose output comes from HubSpot's servers ({% form %}, {% cta %},
// {% icon %}, ...) render a marked placeholder inside the same wrapper, and warn.

import type { Environment, RenderContext, TagCall } from '../core/environment.ts';
import { escapeHtml, isTruthy } from '../core/runtime.ts';
import { argValue, literalOrText, splitModuleArgs, type ArgValue } from './modules.ts';
import { decodeEntities } from './sanitize.ts';

const wrapper = (name: string, type: string, body: string) =>
  `<span id="hs_cos_wrapper_${name}" class="hs_cos_wrapper hs_cos_wrapper_widget hs_cos_wrapper_type_${type}" style="" data-hs-cos-general-type="widget" data-hs-cos-type="${type}">${body}</span>`;

/** An attribute value: HubSpot escapes only `&` and `"` (widget_image_escaping). */
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
/** A text widget's value: entities decoded, then `&` escaped; tags are kept (widget_text_entities). */
const textValue = (s: string) => decodeEntities(s).replace(/&/g, '&amp;');

type Get = (k: string) => ArgValue | undefined;
const text = (get: Get, k: string, fallback = '') => get(k)?.text ?? fallback;
const HEADINGS = /^h[1-6]$/i;

function img(get: Get): string {
  const src = text(get, 'src');
  const alt = text(get, 'alt');
  const width = text(get, 'width');
  const style = `${width ? `width:${width}px;` : ''}border-width:0px;border:0px;`;
  return `<img src="${attr(src)}" class="hs-image-widget " style="${style}"${width ? ` width="${attr(width)}"` : ''} alt="${attr(alt)}" title="${attr(alt)}">`;
}

/** Each widget's body; "" for one that has nothing to show. */
const WIDGETS: Record<string, (get: Get, name: string) => string> = {
  text: (get) => textValue(text(get, 'value')),
  rich_text: (get) => text(get, 'html'),
  raw_html: (get) => text(get, 'value'),
  boolean: (get) => { const v = get('value'); return v === undefined ? '' : String(isTruthy(literalOrText(v))); },
  choice: (get) => text(get, 'value'),
  color: (get) => text(get, 'color'),
  header: (get) => {
    // Any tag name goes (header_tag="div" gives a div); section_header's level must be h1-h6.
    const tag = text(get, 'header_tag', 'h1');
    const h = /^[a-z][a-z0-9]*$/i.test(tag) ? tag : 'h1';
    return `<${h}>${text(get, 'value')}</${h}>`;
  },
  section_header: (get) => {
    const level = text(get, 'heading_level', 'h1');
    const h = HEADINGS.test(level) ? level.toLowerCase() : 'h1';
    const sub = text(get, 'subheader');
    return `<div class="page-header section-header"><${h}>${text(get, 'header')}</${h}>${sub ? `<p class="secondary-header"><span id="hs_cos_wrapper_subheader" class="section-subheader">${sub}</span></p>` : ''}</div>`;
  },
  image: (get, name) => (text(get, 'src') ? img(get) : ''),
  linked_image: (get, name) => {
    if (!text(get, 'src')) return '';
    const link = text(get, 'link');
    if (!link) return img(get);
    const target = text(get, 'target');
    return `<a href="${attr(link)}"${target ? ` target="${attr(target)}"` : ''} id="hs-link-${name}"${target === '_blank' ? ' rel="noopener"' : ''} style="border-width:0px;border:0px;">${img(get)}</a>`;
  },
};

/** Tags HubSpot renders from portal data or its own assets. */
const SERVER_TAGS = [
  'form', 'cta', 'icon', 'logo', 'video_player', 'google_search', 'social', 'follow_me',
  'email_simple_subscription', 'gallery', 'page_footer', 'post_filter', 'post_listing',
  'blog_subscribe', 'blog_comments', 'blog_social_sharing', 'language_switcher', 'password_prompt',
];

/**
 * A widget tag's arguments: a quoted name, then key=value pairs separated by
 * commas or spaces. Unlike a module tag's, an unquoted value ends at the next
 * comma or space (widget_args_commas). Values keep their quotes for argValue.
 */
export function splitWidgetArgs(raw: string): { name: string | null; map: Map<string, string> } {
  const { name } = splitModuleArgs(raw);
  let i = 0;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (name !== null) {
    const q = raw[i];
    for (i++; i < raw.length && raw[i] !== q; i++) if (raw[i] === '\\') i++;
    i++;
  }
  const map = new Map<string, string>();
  const re = /[\s,]*([A-Za-z_][\w-]*)\s*=\s*/y;
  while (i < raw.length) {
    re.lastIndex = i;
    const m = re.exec(raw);
    if (!m) break;
    let j = re.lastIndex;
    const start = j;
    let depth = 0;
    for (; j < raw.length; j++) {
      const c = raw[j];
      if (c === '"' || c === "'") {
        for (j++; j < raw.length && raw[j] !== c; j++) if (raw[j] === '\\') j++;
        if (depth === 0) { j++; break; }
      } else if (c === '[' || c === '{') depth++;
      else if ((c === ']' || c === '}') && depth > 0) { if (--depth === 0) { j++; break; } }
      else if (depth === 0 && (c === ',' || /\s/.test(c))) break;
    }
    if (!map.has(m[1])) map.set(m[1], raw.slice(start, j));
    i = j;
  }
  return { name, map };
}

function args(call: TagCall) {
  const { name, map } = splitWidgetArgs(call.raw ?? '');
  const cache = new Map<string, ArgValue>();
  const get: Get = (k) => {
    const raw = map.get(k);
    if (raw === undefined) return undefined;
    if (!cache.has(k)) cache.set(k, argValue(raw, call.ctx));
    return cache.get(k);
  };
  return { name: name ?? '', map, get };
}

function exportValues(ctx: RenderContext, name: string, map: Map<string, string>, get: Get): void {
  // content_editable_values lists the content arguments given (widget_export_values).
  const values: Record<string, unknown> = { content_editable_values: [], parent_widget_container: null };
  const editable: string[] = [];
  for (const k of map.keys()) {
    if (k === 'no_wrapper') continue;
    values[k] = literalOrText(get(k)!);
    if (k !== 'export_to_template_context' && k !== 'label') editable.push(k);
  }
  values.content_editable_values = editable;
  let root = ctx.scope;
  while (root.parent) root = root.parent;
  const found = root.lookup('widget_data').value;
  const widgetData = typeof found === 'object' && found !== null && !Array.isArray(found) ? found as Record<string, unknown> : {};
  widgetData[name] = values;
  root.set('widget_data', widgetData);
}

export function registerWidgets(env: Environment): void {
  for (const [type, body] of Object.entries(WIDGETS)) {
    env.addTag(type, {
      hasBody: false,
      rawArgs: true,
      render(call) {
        const { name, map, get } = args(call);
        const flag = (k: string) => { const a = get(k); return a !== undefined && isTruthy(literalOrText(a)); };
        if (!name) call.ctx.warn(`${type}: the tag needs a name first, as in {% ${type} "my_${type}" ... %}`, call.line);
        if (flag('export_to_template_context')) { exportValues(call.ctx, name, map, get); return ''; }
        const html = body(get, name);
        return flag('no_wrapper') ? html : wrapper(name, type, html);
      },
    });
  }
  for (const type of SERVER_TAGS) {
    env.addTag(type, {
      hasBody: false,
      rawArgs: true,
      render(call) {
        const { name } = args(call);
        call.ctx.warn(`${type}${name ? ` "${name}"` : ''}: HubSpot renders this tag from portal data, so HubLocal shows a placeholder`, call.line);
        return wrapper(name, type, `<div class="hublocal-placeholder" data-tag="${type}">${escapeHtml(`${type}${name ? ` "${name}"` : ''}`)}</div>`);
      },
    });
  }
}
