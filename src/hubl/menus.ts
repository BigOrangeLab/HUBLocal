// SPDX-License-Identifier: GPL-3.0-or-later
//
// Navigation menus: the menu() function and the {% menu %} tag. HubSpot keeps
// menus in the portal's settings; locally they come from the site config's
// `menus` (see docs/site.md).
//
// What a template preview on a portal showed (case menus):
// - menu(name) finds a menu by name, ignoring case, and gives a PageTreeNode:
//   a root (level 0, label and url null) whose children are the top-level
//   items (level 1, 2, ...). An unknown name gives an empty root whose level
//   is null too.
// - A node prints as PageTreeNode{label=..., children=<child labels in
//   HashSet order>, ...}; |tojson gives all its Java fields.
// - {% menu %} prints a wrapper and one <li> per item; an item with no URL
//   links to "javascript:;". With no site_map_name it shows the "default"
//   menu; with an unknown one, HubSpot's placeholder menu.
// Nested items, active items and link targets in the tag's markup weren't
// checked (the test portal's menu is flat and has no links); see docs/site.md.

import type { Environment, RenderContext } from '../core/environment.ts';
import { escapeHtml, hashSetOrder, isTruthy, JAVA_TYPE, splitKwargs, TO_STRING, toStr } from '../core/runtime.ts';
import { HUBL_OBJECT } from './functions.ts';

type Values = Record<string, unknown>;

/** A menu item in the site config. */
export interface MenuItemConfig {
  label?: string;
  url?: string;
  /** "_blank" to open in a new tab. */
  linkTarget?: string;
  pageId?: number;
  pageTitle?: string;
  slug?: string;
  children?: MenuItemConfig[];
}

/** A menu in the site config: its items, or an object with an id and items. */
export type MenuConfig = MenuItemConfig[] | { id?: number; items?: MenuItemConfig[] };

const isObj = (v: unknown): v is Values => typeof v === 'object' && v !== null && !Array.isArray(v);

interface MenuNode extends Values {
  label: string | null;
  url: string | null;
  level: number | null;
  children: MenuNode[];
  activeNode: boolean;
  activeBranch: boolean;
  linkTarget: string | null;
}

/** A PageTreeNode, with the fields HubSpot's |tojson shows (in its order). */
function node(o: { label: string | null; url: string | null; level: number | null; children: MenuNode[]; activeNode?: boolean; linkTarget?: string | null; pageId?: number | null; pageTitle?: string | null; slug?: string | null }): MenuNode {
  const activeNode = o.activeNode ?? false;
  const n: MenuNode = {
    activeBranch: activeNode || o.children.some((c) => c.activeBranch),
    activeNode,
    blogNode: false,
    categoryId: null,
    children: o.children,
    contentGroupId: null,
    contentType: null,
    errorMessage: null,
    guid: null,
    isDeleted: false,
    isNonLinkingNode: false,
    isPublished: true,
    label: o.label,
    level: o.level,
    linkTarget: o.linkTarget ?? null,
    live: true,
    nodeType: 3,
    pageId: o.pageId ?? null,
    pageTitle: o.pageTitle ?? null,
    parentGuid: null,
    slug: o.slug ?? null,
    state: null,
    subcategory: null,
    topLevelAncestorGuid: null,
    url: o.url,
    urlParamStr: '',
    urlWithoutAnchor: o.url === null ? null : o.url.replace(/#.*$/, ''),
  };
  const s = (v: unknown) => (v === null || v === undefined ? 'null' : String(v));
  Object.defineProperty(n, HUBL_OBJECT, { value: true, enumerable: false });
  Object.defineProperty(n, JAVA_TYPE, { value: 'PageTreeNode', enumerable: false });
  Object.defineProperty(n, TO_STRING, {
    enumerable: false,
    value: () => `PageTreeNode{label=${s(n.label)}, url=${s(n.url)}, children=${hashSetOrder(n.children.map((c) => String(c.label))).join(', ')}, activeBranch=${n.activeBranch}, activeNode=${n.activeNode}, level=${s(n.level)}, pageTitle=${s(n.pageTitle)}, pageId=${s(n.pageId)}, slug=${s(n.slug)}, linkTarget=${s(n.linkTarget)}}`,
  });
  return n;
}

/** The path a URL points at, for comparing with request.path ("/about/" and "https://x/about?a" are "/about"). */
function pathOf(url: string): string | null {
  if (!url || url.startsWith('javascript:') || url.startsWith('#')) return null;
  let p: string;
  try { p = new URL(url, 'http://localhost').pathname; } catch { return null; }
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

function items(m: MenuConfig): MenuItemConfig[] {
  const list = Array.isArray(m) ? m : m.items;
  return Array.isArray(list) ? list.filter(isObj) : [];
}

function buildTree(list: MenuItemConfig[], level: number, active: string | null): MenuNode[] {
  return list.filter(isObj).map((c) => {
    const url = typeof c.url === 'string' ? c.url : '';
    return node({
      label: typeof c.label === 'string' ? c.label : null,
      url,
      level,
      children: buildTree(Array.isArray(c.children) ? c.children : [], level + 1, active),
      activeNode: active !== null && pathOf(url) === active,
      linkTarget: typeof c.linkTarget === 'string' && c.linkTarget ? c.linkTarget : null,
      pageId: typeof c.pageId === 'number' ? c.pageId : null,
      pageTitle: typeof c.pageTitle === 'string' ? c.pageTitle : null,
      slug: typeof c.slug === 'string' ? c.slug : null,
    });
  });
}

const emptyRoot = () => node({ label: null, url: null, level: null, children: [] });

/** HubSpot's placeholder, shown by {% menu %} for a menu it can't find (copied from a portal's output). */
const PLACEHOLDER = '<div class="hs-menu-wrapper active-branch hs-menu-flow-horizontal" role="navigation" data-sitemap-name="default_horizontal_menu_html">\n    <ul>\n        <li class="hs-menu-item hs-menu-depth-1 hs-item-has-children">\n            <a href="#" target="_self">Menu Item 1</a>\n            <ul class="hs-menu-children-wrapper">\n                <li class="hs-menu-item hs-menu-depth-2 hs-item-has-children">\n                    <a href="#" target="_self">Sub-menu Item 1</a>\n                    <ul class="hs-menu-children-wrapper">\n                        <li class="hs-menu-item hs-menu-depth-3">\n                            <a href="#" target="_self">Another Item</a>\n                        </li>\n                    </ul>\n                </li>\n                <li class="hs-menu-item hs-menu-depth-2">\n                    <a href="#" target="_self">Sub-menu Item 2</a>\n                </li>\n          </ul>\n        </li>\n        <li class="hs-menu-item hs-menu-depth-1 hs-item-has-children">\n            <a href="#" target="_self">Menu Item 2</a>\n            <ul class="hs-menu-children-wrapper">\n                <li class="hs-menu-item hs-menu-depth-2">\n                    <a href="#" target="_self">Yet Another Item</a>\n                </li>\n          </ul>\n        </li>\n        <li class="hs-menu-item hs-menu-depth-1">\n            <a href="#" target="_self">Menu Item 3</a>\n        </li>\n        <li class="hs-menu-item hs-menu-depth-1">\n            <a href="#" target="_self">Menu Item 4</a>\n        </li>\n    </ul>\n</div>\n';

const wrapperStart = (id: string) => `<span id="hs_cos_wrapper_${id}" class="hs_cos_wrapper hs_cos_wrapper_widget hs_cos_wrapper_type_menu" style="" data-hs-cos-general-type="widget" data-hs-cos-type="menu">`;

function renderItems(nodes: MenuNode[], depth: number, maxLevels: number): string {
  const pad = ' '.repeat(depth * 2);
  return nodes.map((n) => {
    const kids = depth < maxLevels ? n.children : [];
    const cls = ['hs-menu-item', `hs-menu-depth-${depth}`];
    if (kids.length) cls.push('hs-item-has-children');
    if (n.activeBranch) cls.push('active-branch');
    if (n.activeNode) cls.push('active');
    const href = n.url ? escapeHtml(n.url) : 'javascript:;';
    const target = n.linkTarget ? ` target="${escapeHtml(n.linkTarget)}"` : '';
    const popup = kids.length ? ' aria-haspopup="true" aria-expanded="false"' : '';
    const a = `<a href="${href}"${target}${popup} role="menuitem">${escapeHtml(toStr(n.label))}</a>`;
    if (!kids.length) return `${pad}<li class="${cls.join(' ')}" role="none">${a}</li>\n`;
    return `${pad}<li class="${cls.join(' ')}" role="none">${a}\n${pad} <ul role="menu" class="hs-menu-children-wrapper">\n${renderItems(kids, depth + 1, maxLevels)}${pad} </ul>\n${pad}</li>\n`;
  }).join('');
}

export function registerMenus(env: Environment, menus: Record<string, MenuConfig> = {}): void {
  const entries = Object.entries(menus).filter(([k, m]) => k !== '__proto__' && (Array.isArray(m) || isObj(m)));
  // A menu's id: the given one, else a stand-in by position.
  const idOf = (i: number, m: MenuConfig) => (!Array.isArray(m) && typeof m.id === 'number' ? m.id : i + 1);

  const find = (key: unknown): { name: string; id: number; config: MenuConfig } | null => {
    if (key === null || key === undefined) return null;
    const k = toStr(key);
    if (!k) return null;
    for (const [i, [name, m]] of entries.entries()) {
      if (name.toLowerCase() === k.toLowerCase() || String(idOf(i, m)) === k) return { name, id: idOf(i, m), config: m };
    }
    return null;
  };

  const activePath = (ctx: RenderContext): string | null => {
    const req = ctx.resolve('request');
    const path = isObj(req) && typeof req.path === 'string' ? req.path : null;
    return path === null ? null : pathOf(path);
  };

  const tree = (ctx: RenderContext, config: MenuConfig): MenuNode =>
    node({ label: null, url: null, level: 0, children: buildTree(items(config), 1, activePath(ctx)) });

  env.addGlobal('menu', function (this: RenderContext, ...all: unknown[]) {
    const { args } = splitKwargs(all);
    if (!args.length) {
      this.warn('menu() needs a menu name or id, as in menu("default"); HubSpot refuses to save a template without one');
      return emptyRoot();
    }
    const found = find(args[0]);
    if (!found) {
      this.warn(`There's no menu "${toStr(args[0])}"; add it to "menus" in the site config (--site). HubSpot gives an empty menu`);
      return emptyRoot();
    }
    return tree(this, found.config);
  });

  env.addTag('menu', {
    hasBody: false,
    render(call) {
      const { ctx, kwargs } = call;
      const mapName = kwargs.site_map_name === undefined || kwargs.site_map_name === null ? 'default' : toStr(kwargs.site_map_name);
      const found = kwargs.id !== undefined && kwargs.id !== null ? find(kwargs.id) : find(mapName);
      const given = call.args.length ? toStr(call.args[0]) : '';
      if (!found) {
        ctx.warn(`{% menu %} found no menu "${kwargs.id ?? mapName}", so it shows HubSpot's placeholder menu. Add the menu to "menus" in the site config (--site)`);
        return wrapperStart(escapeHtml(given || 'menu')) + PLACEHOLDER + '</span>';
      }
      const id = escapeHtml(given || `menu_${found.id}`);
      const flyouts = kwargs.flyouts === undefined || isTruthy(kwargs.flyouts) && toStr(kwargs.flyouts).toLowerCase() !== 'false';
      const flow = kwargs.flow === undefined || kwargs.flow === null ? 'horizontal' : toStr(kwargs.flow);
      const max = Number.parseInt(toStr(kwargs.max_levels ?? ''), 10);
      const maxLevels = Number.isFinite(max) && max > 0 ? max : Infinity;
      const root = tree(ctx, found.config);
      return `${wrapperStart(id)}<div id="hs_menu_wrapper_${id}" class="hs-menu-wrapper active-branch ${flyouts ? 'flyouts' : 'no-flyouts'} hs-menu-flow-${escapeHtml(flow)}" role="navigation" data-sitemap-name="${escapeHtml(mapName)}" data-menu-id="${found.id}" aria-label="Navigation Menu">\n <ul role="menu">\n${renderItems(root.children, 1, maxLevels)} </ul>\n</div></span>`;
    },
  });
}

/** Check the site config's `menus`: a problem is thrown as a message. */
export function checkMenus(v: unknown): void {
  if (!isObj(v)) throw new Error('"menus" should be an object of menus by name, such as {"main": [{"label": "Home", "url": "/"}]}');
  const checkItems = (list: unknown, where: string): void => {
    if (!Array.isArray(list)) throw new Error(`${where} should be a list of menu items`);
    for (const it of list) {
      if (!isObj(it)) throw new Error(`${where} should hold objects such as {"label": "Home", "url": "/"}`);
      for (const k of ['label', 'url', 'linkTarget', 'pageTitle', 'slug']) if (it[k] !== undefined && typeof it[k] !== 'string') throw new Error(`a menu item's "${k}" in ${where} should be text`);
      if (it.children !== undefined) checkItems(it.children, `the children of "${String(it.label)}"`);
    }
  };
  for (const [name, m] of Object.entries(v)) {
    if (Array.isArray(m)) checkItems(m, `menu "${name}"`);
    else if (isObj(m)) {
      if (m.id !== undefined && !Number.isInteger(m.id)) throw new Error(`menu "${name}"'s "id" should be a whole number`);
      checkItems(m.items ?? [], `menu "${name}"'s "items"`);
    } else throw new Error(`menu "${name}" should be a list of items, or {"id": ..., "items": [...]}`);
  }
}
