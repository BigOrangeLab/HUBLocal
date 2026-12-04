// SPDX-License-Identifier: GPL-3.0-or-later
//
// Drag-and-drop areas: {% dnd_area %} with dnd_section, dnd_column, dnd_row and
// dnd_module inside. HubSpot reads the tags inside a dnd_area as a layout, not
// as a template to run, and prints a fixed grid of nested divs. The markup,
// numbering and class names here follow a real portal (the dnd_* cases in
// oracle/hubspot-cases.json).
//
// On a page, the editor's saved layout replaces what the template says; that
// part isn't available locally, so the template's layout is always used.

import type { Environment, RenderContext, TagCall } from '../core/environment.ts';
import type { Node } from '../core/ast.ts';
import { isTruthy, toStr } from '../core/runtime.ts';
import { argValue, literalOrText, moduleParams, renderModule, splitModuleArgs } from './modules.ts';

type Ext = Extract<Node, { type: 'Extension' }>;
type Kind = 'dnd_section' | 'dnd_column' | 'dnd_row' | 'dnd_module';

/** What each element may hold. Anything else is dropped, as on HubSpot (dnd_row_in_section_dropped, dnd_misplaced_more). */
const CHILDREN: Record<string, readonly Kind[]> = {
  dnd_area: ['dnd_section'],
  dnd_section: ['dnd_column', 'dnd_module'],
  dnd_column: ['dnd_row'],
  dnd_row: ['dnd_column', 'dnd_module'],
  dnd_module: [],
};
const PLACES: Record<Kind, string> = {
  dnd_section: 'directly in a dnd_area',
  dnd_column: 'in a dnd_section or a dnd_row',
  dnd_row: 'in a dnd_column',
  dnd_module: 'in a dnd_section or a dnd_row',
};
const KINDS = Object.keys(PLACES) as Kind[];

interface Item {
  kind: Kind;
  node: Ext;
  args: Map<string, string>;
  /** row-number for sections and rows; the number in the name for columns and modules. */
  number: number;
  /** The start of this element's class names, such as "main-row-0" or "main-column-3". */
  prefix: string;
  width: number;
  offset: number;
  children: Item[];
  /** Set when the parent's vertical_alignment also applies to this element. */
  aligned: boolean;
}

interface State {
  ctx: RenderContext;
  area: string;
  rows: number;
  widgets: number;
  sections: number;
  /** Whether non-dnd content has been warned about. */
  ignored: boolean;
  /** Renders nodes in the area's scope (for module_attribute bodies). */
  renderNodes(nodes: Node[]): string;
}

/**
 * Java's HashSet<String> order (default capacity 16), which HubSpot's class
 * lists come out in. Items that land in the same bucket keep insertion order.
 */
export function hashSetOrder(items: string[]): string[] {
  const unique = [...new Set(items)];
  let cap = 16;
  while (unique.length > cap * 0.75) cap *= 2;
  const buckets: string[][] = Array.from({ length: cap }, () => []);
  for (const s of unique) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
    buckets[(h ^ (h >>> 16)) & (cap - 1)].push(s);
  }
  return buckets.flat();
}

function number(ctx: RenderContext, kind: string, key: string, raw: string | undefined, dflt: number, line: number): number {
  if (raw === undefined) return dflt;
  const v = literalOrText(argValue(raw, ctx));
  const text = toStr(v).trim();
  const n = typeof v === 'number' ? v : text === '' ? NaN : Number(text);
  if (Number.isInteger(n)) return n;
  ctx.warn(`${kind}: ${key}="${toStr(v)}" isn't a whole number, so ${dflt} is used`, line);
  return dflt;
}

/** Build the layout from the tags inside `nodes`, numbering elements as HubSpot does. */
function collect(st: State, nodes: Node[] | null, parent: string, parentItem: Item | null): Item[] {
  const items: Item[] = [];
  let rowIndex = 0;
  for (const n of nodes ?? []) {
    if (n.type !== 'Extension' || !KINDS.includes(n.tag as Kind)) {
      if (!st.ignored && (n.type !== 'Text' || n.value.trim())) {
        st.ignored = true;
        const what = n.type === 'Extension' ? `{% ${n.tag} %}` : n.type === 'Text' ? 'text' : n.type === 'Output' ? '{{ }}' : `{% ${({ SetBlock: 'set', CallBlock: 'call' } as Record<string, string>)[n.type] ?? n.type.toLowerCase()} %}`;
        st.ctx.warn(`dnd_area "${st.area}": HubSpot ignores ${what} inside a drag-and-drop area, and anything inside it; only dnd_section, dnd_column, dnd_row and dnd_module count`, 'line' in n ? (n.line as number) : undefined);
      }
      continue;
    }
    const kind = n.tag as Kind;
    if (!CHILDREN[parent].includes(kind)) {
      st.ctx.warn(`${kind} isn't allowed ${parent === 'dnd_area' ? 'directly in a dnd_area' : `in a ${parent}`}; HubSpot drops it and everything in it. Put it ${PLACES[kind]}`, n.line);
      continue;
    }
    const split = splitModuleArgs(n.raw ?? '');
    if (split.name !== null) st.ctx.warn(`${kind} "${split.name}": HubSpot ignores the name${kind === 'dnd_module' ? ` and names the module by its place, as ${st.area}-module-N` : ''}`, n.line);
    const args = moduleParams(st.ctx, kind, split.params, n.line);
    const item: Item = {
      kind, node: n, args, number: 0, prefix: '', children: [], aligned: false,
      width: 12,
      offset: 0,
    };
    // Only columns and modules sit side by side; sections and rows stack in source order (dnd_section_offset, dnd_row_offset).
    if (kind === 'dnd_column' || kind === 'dnd_module') {
      item.width = number(st.ctx, kind, 'width', args.get('width'), 12, n.line);
      item.offset = number(st.ctx, kind, 'offset', args.get('offset'), 0, n.line);
    }
    if (kind === 'dnd_section') {
      item.number = ++st.rows;
      item.prefix = `${st.area}-row-${st.sections++}`;
    } else if (kind === 'dnd_row') {
      item.number = ++st.rows;
      item.prefix = `${parentItem!.prefix}-row-${rowIndex++}`;
    } else {
      item.number = ++st.widgets;
      item.prefix = `${st.area}-${kind === 'dnd_column' ? 'column' : 'module'}-${item.number}`;
    }
    if (kind !== 'dnd_module') item.children = collect(st, n.body, kind, item);
    items.push(item);
  }
  return items;
}

/** Columns and modules side by side must fit in 12 columns without overlapping. */
function checkGrid(st: State, items: Item[], where: string): boolean {
  const cells = items.filter((i) => i.kind === 'dnd_column' || i.kind === 'dnd_module').sort((a, b) => a.offset - b.offset);
  let end = 0;
  for (const c of cells) {
    if (c.width < 1 || c.offset < end || c.offset + c.width > 12) {
      st.ctx.warn(`dnd_area "${st.area}": the ${c.kind}s in ${where} overlap or go past 12 columns (a ${c.kind} has width="${c.width}" offset="${c.offset}"), so HubSpot renders nothing for the whole area. Give each one an offset where the one before it ends`, c.node.line);
      return false;
    }
    end = c.offset + c.width;
  }
  return items.every((i) => checkGrid(st, i.children, `a ${i.kind}`));
}

function styleClasses(st: State, item: Item): string[] {
  const has = (k: string) => item.args.has(k) && isTruthy(literalOrText(argValue(item.args.get(k)!, st.ctx)));
  const out: string[] = [];
  const style = (cls: string) => out.push(`${item.prefix}-${cls}`);
  // A module's own style arguments add no classes; only its parent's vertical alignment does (dnd_module_own_styles, dnd_module_own_align).
  if (item.kind === 'dnd_module') {
    if (item.aligned) style('vertical-alignment');
    return out;
  }
  if (has('full_width') && has('max_width')) {
    st.ctx.warn(`${item.kind}: full_width and max_width can't be used together; HubSpot drops all of its styles except vertical_alignment`, item.node.line);
  } else {
    if (has('padding')) style('padding');
    if (has('margin')) style('margin');
    if (has('background_color')) style('background-color');
    if (has('background_image')) style('background-image');
    if (has('background_color') || has('background_image')) style('background-layers');
    if (has('max_width')) style('max-width-section-centering');
    if (has('full_width')) style('force-full-width-section');
  }
  if (has('vertical_alignment') || item.aligned) style('vertical-alignment');
  return out;
}

function renderItems(st: State, items: Item[]): string {
  return [...items].sort((a, b) => a.offset - b.offset).map((i) => renderItem(st, i)).join(''); // stable; offsets are 0 for sections and rows
}

function renderItem(st: State, item: Item): string {
  const { ctx } = st;
  const styles = styleClasses(st, item);
  if (item.args.has('vertical_alignment') && isTruthy(literalOrText(argValue(item.args.get('vertical_alignment')!, ctx)))) {
    for (const c of item.children) if (c.kind !== 'dnd_row') c.aligned = true;
  }
  const classes = (dnd: string) => hashSetOrder([dnd, ...styles]).join(' ');
  const { width: w, offset: x } = item;
  switch (item.kind) {
    case 'dnd_section':
    case 'dnd_row':
      return `<div class="row-fluid-wrapper row-depth-1 row-number-${item.number} ${classes(item.kind === 'dnd_section' ? 'dnd-section' : 'dnd-row')}">\n<div class="row-fluid ">\n`
        + renderItems(st, item.children)
        + '</div><!--end row-->\n</div><!--end row-wrapper -->\n\n';
    case 'dnd_column':
      return `<div class="span${w} widget-span widget-type-cell ${classes('dnd-column')}" style="" data-widget-type="cell" data-x="${x}" data-w="${w}">\n\n`
        + renderItems(st, item.children)
        + '</div><!--end widget-span -->\n';
    case 'dnd_module': {
      // Field values can also come from {% module_attribute "name" %}...{% end_module_attribute %} in the body.
      // Nothing else in the body runs, not even an if around one (dnd_module_body_code, dnd_module_body_if_true).
      const attrs = new Map<string, string>();
      let ignored = false;
      for (const n of item.node.body ?? []) {
        if (n.type === 'Extension' && n.tag === 'module_attribute') {
          const prev = ctx.extras.get('dnd-attrs');
          ctx.extras.set('dnd-attrs', attrs);
          try { st.renderNodes([n]); } finally {
            if (prev === undefined) ctx.extras.delete('dnd-attrs');
            else ctx.extras.set('dnd-attrs', prev);
          }
        } else if (!ignored && (n.type !== 'Text' || n.value.trim())) {
          ignored = true;
          ctx.warn(`dnd_module ${item.prefix}: only module_attribute tags count in its body; HubSpot ignores everything else there, including if, set and text`, item.node.line);
        }
      }
      const args = new Map([...item.args].filter(([k]) => k !== 'width' && k !== 'offset'));
      return `<div class="span${w} widget-span widget-type-custom_widget ${classes('dnd-module')}" style="" data-widget-type="custom_widget" data-x="${x}" data-w="${w}">\n`
        + renderModule(ctx, `${st.area}-module-${item.number}`, args, attrs)
        + '\n\n</div><!--end widget-span -->\n';
    }
  }
}

function renderArea(call: TagCall): string {
  const { ctx } = call;
  const { name, params } = splitModuleArgs(call.raw ?? '');
  if (!name) ctx.warn('dnd_area needs a name first, as in {% dnd_area "main" %}');
  const args = moduleParams(ctx, `dnd_area${name ? ` "${name}"` : ''}`, params);
  const st: State = { ctx, area: name ?? '', rows: 0, widgets: 0, sections: 0, ignored: false, renderNodes: call.renderNodes };
  const items = collect(st, call.nodes, 'dnd_area', null);
  if (!checkGrid(st, items, 'the area')) return '';
  const cls = args.has('class') ? argValue(args.get('class')!, ctx).text : '';
  return `<div class="container-fluid${cls ? ' ' + cls : ''}">\n<div class="row-fluid-wrapper">\n<div class="row-fluid">\n<div class="span12 widget-span widget-type-cell " style="" data-widget-type="cell" data-x="0" data-w="12">\n\n`
    + renderItems(st, items)
    + '</div><!--end widget-span -->\n</div>\n</div>\n</div>';
}

export function registerDnd(env: Environment): void {
  env.addTag('dnd_area', { hasBody: true, rawArgs: true, render: renderArea });
  for (const kind of KINDS) {
    env.addTag(kind, {
      hasBody: true,
      rawArgs: true,
      render(call) {
        call.ctx.warn(`${kind} only works ${PLACES[kind]}, inside a {% dnd_area %}; HubSpot renders nothing for it here`);
        return '';
      },
    });
  }
  env.addTag('module_attribute', {
    hasBody: true,
    render(call) {
      const sink = call.ctx.extras.get('dnd-attrs') as Map<string, string> | undefined;
      const field = toStr(call.args[0] ?? '');
      if (!sink) call.ctx.warn('module_attribute only works inside a dnd_module');
      else if (!field) call.ctx.warn('module_attribute needs a field name, as in {% module_attribute "heading" %}');
      else sink.set(field, call.body());
      return '';
    },
  });
}
