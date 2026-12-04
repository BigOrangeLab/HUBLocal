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

/** A widget name as HubSpot puts it in ids: runs of other characters become "_" (widget_name_id). */
const idName = (name: string) => name.replace(/\W+/g, '_');

const wrapper = (name: string, type: string, body: string) =>
  `<span id="hs_cos_wrapper_${idName(name)}" class="hs_cos_wrapper hs_cos_wrapper_widget hs_cos_wrapper_type_${type}" style="" data-hs-cos-general-type="widget" data-hs-cos-type="${type}">${body}</span>`;

/** An attribute value: HubSpot escapes only `&` and `"` (widget_image_escaping). */
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
/**
 * A text widget's value, parsed and written out again: tags are kept, and
 * text has its entities decoded and & < > re-escaped, with a no-break space
 * as &nbsp; (widget_text_entities, widget_text_escaped_markup).
 */
const textValue = (s: string) => s.split(/(<[A-Za-z/!][^>]*>)/).map((part, i) => (i % 2
  ? part
  : decodeEntities(part).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;'))).join('');

type Get = (k: string) => ArgValue | undefined;
const text = (get: Get, k: string, fallback = '') => get(k)?.text ?? fallback;
const HEADINGS = /^h[1-6]$/i;
/** HubSpot keeps only a numeric width; "50%" is dropped (widget_image_width). */
const NUMBER = /^\d+(?:\.\d+)?$/;

function img(get: Get): string {
  const src = text(get, 'src');
  const alt = text(get, 'alt');
  const w = text(get, 'width').trim();
  const width = NUMBER.test(w) ? w : '';
  const style = `${width ? `width:${width}px;` : ''}border-width:0px;border:0px;`;
  return `<img src="${attr(src)}" class="hs-image-widget " style="${style}"${width ? ` width="${attr(width)}"` : ''} alt="${attr(alt)}" title="${attr(alt)}">`;
}

/** Each widget's body; "" for one that has nothing to show. */
const WIDGETS: Record<string, (get: Get, name: string) => string> = {
  text: (get) => textValue(text(get, 'value')),
  rich_text: (get) => text(get, 'html'),
  raw_html: (get) => text(get, 'value'),
  // Only "true" (any case) is true; "no", 0, "" and a missing value are false (widget_boolean_values).
  boolean: (get) => String(text(get, 'value').trim().toLowerCase() === 'true'),
  choice: (get) => text(get, 'value'),
  color: (get) => text(get, 'color'),
  header: (get) => {
    // HubSpot writes header_tag as given ("div", "script", even "h1 x"), and
    // closes it with its first word; section_header's level must be h1-h6
    // (widget_header_tags).
    const tag = text(get, 'header_tag').trim() || 'h1';
    return `<${tag}>${text(get, 'value')}</${tag.split(/\s/)[0]}>`;
  },
  section_header: (get) => {
    const level = text(get, 'heading_level', 'h1');
    const h = HEADINGS.test(level) ? level.toLowerCase() : 'h1';
    const sub = text(get, 'subheader');
    return `<div class="page-header section-header"><${h}>${text(get, 'header')}</${h}>${sub ? `<p class="secondary-header"><span id="hs_cos_wrapper_subheader" class="section-subheader">${sub}</span></p>` : ''}</div>`;
  },
  image: (get) => (text(get, 'src') ? img(get) : ''),
  linked_image: (get, name) => {
    if (!text(get, 'src')) return '';
    const link = text(get, 'link');
    if (!link) return img(get);
    const target = text(get, 'target');
    return `<a href="${attr(link)}"${target ? ` target="${attr(target)}"` : ''} id="hs-link-${idName(name)}"${target === '_blank' ? ' rel="noopener"' : ''} style="border-width:0px;border:0px;">${img(get)}</a>`;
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
 * commas or spaces. An unquoted value ends at the next comma or space
 * (widget_image, widget_args_repeat_and_junk), and a later key replaces an
 * earlier one. Parsing stops at anything that isn't key=value, as on HubSpot,
 * with a warning. Values keep their quotes for argValue.
 */
export function splitWidgetArgs(raw: string): { name: string | null; map: Map<string, string>; rest: string } {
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
    if (!m) return { name, map, rest: raw.slice(i).replace(/^[\s,]+/, '') };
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
    map.set(m[1], raw.slice(start, j));
    i = j;
  }
  return { name, map, rest: '' };
}

function args(call: TagCall) {
  const { name, map, rest } = splitWidgetArgs(call.raw ?? '');
  if (rest) call.ctx.warn(`${call.name}${name ? ` "${name}"` : ''}: "${rest.length > 40 ? rest.slice(0, 40) + '...' : rest}" isn't key=value, so HubSpot ignores it and every argument after it`, call.line);
  const cache = new Map<string, ArgValue>();
  const get: Get = (k) => {
    const raw = map.get(k);
    if (raw === undefined) return undefined;
    if (!cache.has(k)) cache.set(k, argValue(raw, call.ctx));
    return cache.get(k);
  };
  return { name: name ?? '', map, get };
}

const CONTENT_KEY: Record<string, string> = { rich_text: 'html', color: 'color', section_header: 'header', image: 'src', linked_image: 'src' };

function exportValues(ctx: RenderContext, type: string, name: string, map: Map<string, string>, get: Get): void {
  // content_editable_values names the widget's content argument: [value] for
  // a text widget, even with label or other arguments (widget_export_values,
  // widget_export_other_args). For other widgets it's assumed to be their own.
  const values: Record<string, unknown> = { content_editable_values: [CONTENT_KEY[type] ?? 'value'], parent_widget_container: null };
  for (const k of map.keys()) {
    if (k !== 'no_wrapper') values[k] = literalOrText(get(k)!);
  }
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
        if (flag('export_to_template_context')) { exportValues(call.ctx, type, name, map, get); return ''; }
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
