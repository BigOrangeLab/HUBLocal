// SPDX-License-Identifier: GPL-3.0-or-later
//
// A local development server: `hublocal serve`. It maps URLs to templates,
// serves theme files (so get_asset_url paths load), reloads the browser when
// a file changes, and shows render warnings and errors in the page.
//
// Plain node:http, no dependencies. Each request renders with a fresh
// environment, so edits show up on the next load without caching rules.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync, watch, type FSWatcher } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { createHublEnvironment, type HublEnvironmentOptions } from '../hubl/index.ts';
import type { SiteConfig } from '../hubl/site.ts';
import { TemplateError } from '../core/errors.ts';
import type { RenderWarning } from '../core/errors.ts';
import { escapeHtml } from '../core/runtime.ts';

/** A route: a template path (from the root), or one with its own template variables. */
export type Route = string | { template: string; context?: Record<string, unknown> };

export interface DevServerOptions {
  /** The theme / design-manager root: templates, modules and assets. */
  root: string;
  /** URL paths to templates, such as {"/": "templates/home.html"}. Without a match, see resolveRoute. */
  routes?: Record<string, Route>;
  /** Options for createHublEnvironment (locale, providers, site, ...); `root` and `loader` are set by the server. */
  env?: Omit<HublEnvironmentOptions, 'root' | 'loader'>;
  /** Template variables for every page (route context is laid over them). Read again on every request when it's a function. */
  context?: Record<string, unknown> | (() => Record<string, unknown>);
  /** Read again on every request, so a changed --site file takes effect without a restart. */
  site?: () => SiteConfig;
  /** Reload the browser when files change (default true). */
  reload?: boolean;
  /** Show render warnings in the page (default true). */
  overlay?: boolean;
  /** Other files to watch, such as the --site, --context and --db files. */
  watchFiles?: string[];
}

/** Check a routes file: an object of URL paths ("/about") to template paths or {template, context}. Problems are thrown as messages. */
export function checkRoutes(v: unknown): Record<string, Route> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('should hold a JSON object of URL paths to templates, such as {"/": "templates/home.html"}');
  const out: Record<string, Route> = {};
  for (const [path, r] of Object.entries(v)) {
    if (path === '__proto__') continue;
    if (!path.startsWith('/')) throw new Error(`"${path}" should be a URL path starting with "/"`);
    if (typeof r === 'string') { out[path] = r; continue; }
    if (typeof r !== 'object' || r === null || Array.isArray(r) || typeof (r as { template?: unknown }).template !== 'string') throw new Error(`"${path}" should name a template, as "templates/page.html" or {"template": "templates/page.html", "context": {...}}`);
    const ctx = (r as { context?: unknown }).context;
    if (ctx !== undefined && (typeof ctx !== 'object' || ctx === null || Array.isArray(ctx))) throw new Error(`"${path}": "context" should be an object`);
    out[path] = r as Route;
  }
  return out;
}

const MIME: Record<string, string> = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
};

/** The URL prefix for the server's own pages and events. */
export const INTERNAL = '/__hublocal';

/** A path inside root, or null for one that would leave it ("/../x", absolute paths, ...). */
function inside(root: string, rel: string): string | null {
  const file = resolve(root, '.' + sep + rel);
  return file === root || file.startsWith(root + sep) ? file : null;
}

const isFile = (f: string | null): f is string => { try { return !!f && statSync(f).isFile(); } catch { return false; } };

/**
 * The template for a URL path when no route names it:
 * - "/" is templates/home.html, templates/index.html, home.html or index.html;
 * - "/about" is templates/about.html, about.html, about/index.html or templates/about/index.html.
 * A template's own path ("/templates/about.html") renders that template.
 * Returns a path from the root, or null.
 */
export function resolveRoute(root: string, path: string): string | null {
  const clean = path.replace(/\/+$/, '') || '/';
  const candidates = clean === '/'
    ? ['templates/home.html', 'templates/index.html', 'home.html', 'index.html']
    : [`templates${clean}.html`, `${clean.slice(1)}.html`, `${clean.slice(1)}/index.html`, `templates${clean}/index.html`];
  for (const c of candidates) if (isFile(inside(root, c))) return c;
  return null;
}

/** Templates under root that look like pages: .html files outside modules, partials and system folders. */
export function listTemplates(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entries: import('node:fs').Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) { if (!e.name.endsWith('.module')) walk(full); continue; }
      if (e.name.endsWith('.html')) out.push(relative(root, full).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

const RELOAD_SCRIPT = `<script>(()=>{const s=new EventSource(${JSON.stringify(`${INTERNAL}/events`)});s.onmessage=()=>location.reload();})();</script>`;

function overlayHtml(warnings: RenderWarning[]): string {
  if (!warnings.length) return '';
  const items = warnings.map((w) => `<li><code>${escapeHtml(`${w.template ?? ''}${w.line ? `:${w.line}` : ''}`)}</code> ${escapeHtml(w.message)}</li>`).join('');
  return `<div id="hublocal-overlay" style="position:fixed;z-index:2147483647;left:8px;right:8px;bottom:8px;max-height:40vh;overflow:auto;background:#fff8e1;color:#3e2723;border:2px solid #f9a825;border-radius:6px;padding:8px 12px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.3)">`
    + `<button onclick="this.parentNode.remove()" style="float:right;border:0;background:none;font-size:18px;cursor:pointer" aria-label="Close">&times;</button>`
    + `<strong>HubLocal: ${warnings.length} warning${warnings.length === 1 ? '' : 's'}</strong><ul style="margin:4px 0 0;padding-left:18px">${items}</ul></div>`;
}

/** Put extra markup before </body>, or at the end when there is none. */
function inject(html: string, extra: string): string {
  if (!extra) return html;
  const i = html.toLowerCase().lastIndexOf('</body>');
  return i < 0 ? html + extra : html.slice(0, i) + extra + html.slice(i);
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="font:15px/1.5 system-ui,sans-serif;max-width:60em;margin:2em auto;padding:0 1em">${body}</body></html>`;
}

export interface DevServer {
  server: Server;
  /** Tell open pages to reload. */
  notify(): void;
  /** Stop watching and close the server. */
  close(): Promise<void>;
}

export function createDevServer(opts: DevServerOptions): DevServer {
  const root = resolve(opts.root);
  const reload = opts.reload !== false;
  const overlay = opts.overlay !== false;
  const clients = new Set<ServerResponse>();

  const notify = (): void => { for (const c of clients) c.write('data: reload\n\n'); };

  const send = (res: ServerResponse, status: number, type: string, body: string | Buffer): void => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const sendPage = (res: ServerResponse, status: number, html: string, warnings: RenderWarning[] = []): void => {
    send(res, status, 'text/html; charset=utf-8', inject(html, (overlay ? overlayHtml(warnings) : '') + (reload ? RELOAD_SCRIPT : '')));
  };

  const templateList = (): string =>
    `<ul>${listTemplates(root).map((t) => `<li><a href="${INTERNAL}/render/${escapeHtml(t.split('/').map(encodeURIComponent).join('/'))}">${escapeHtml(t)}</a></li>`).join('')}</ul>`;

  const render = (res: ServerResponse, template: string, url: URL, routeContext: Record<string, unknown> = {}): void => {
    if (!isFile(inside(root, template))) {
      sendPage(res, 404, page('Not found', `<h1>No template ${escapeHtml(template)}</h1><p>Templates under ${escapeHtml(root)}:</p>${templateList()}`));
      return;
    }
    const base = opts.site ? opts.site() : opts.env?.site ?? {};
    // request follows the URL being viewed.
    const site: SiteConfig = { ...base, request: { ...(base.request ?? {}), path: url.pathname, query: url.search.replace(/^\?/, '') } };
    const env = createHublEnvironment({ ...opts.env, root, site });
    const given = typeof opts.context === 'function' ? opts.context() : opts.context ?? {};
    try {
      const out = env.getTemplate(template).renderWithDetails({ ...given, ...routeContext });
      for (const w of out.warnings) process.stderr.write(`warning: ${url.pathname} ${w.template ?? ''}${w.line ? `:${w.line}` : ''} ${w.message}\n`);
      sendPage(res, 200, out.output, out.warnings);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      process.stderr.write(`error: ${url.pathname} ${message}\n`);
      const detail = e instanceof TemplateError ? '' : `<pre>${escapeHtml((e as Error)?.stack ?? '')}</pre>`;
      sendPage(res, 500, page('Template error', `<h1 style="color:#b71c1c">Template error</h1><pre style="white-space:pre-wrap;background:#fdecea;padding:1em;border-radius:6px">${escapeHtml(message)}</pre>${detail}<p>Fix the template and save; this page reloads.</p>`));
    }
  };

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://localhost'); } catch { send(res, 400, 'text/plain', 'Bad request'); return; }
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { send(res, 400, 'text/plain', 'Bad request'); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, 'text/plain', 'Only GET and HEAD'); return; }

    if (path === `${INTERNAL}/events`) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (path === INTERNAL || path === `${INTERNAL}/`) {
      sendPage(res, 200, page('HubLocal', `<h1>HubLocal</h1><p>Templates under ${escapeHtml(root)}:</p>${templateList()}`));
      return;
    }
    if (path.startsWith(`${INTERNAL}/render/`)) {
      render(res, path.slice(`${INTERNAL}/render/`.length), url);
      return;
    }

    const route = opts.routes?.[path] ?? opts.routes?.[path.replace(/\/+$/, '') || '/'];
    if (route !== undefined) {
      const r = typeof route === 'string' ? { template: route } : route;
      render(res, r.template, url, r.context);
      return;
    }
    // A file under root that isn't a template: serve it as it is.
    const file = inside(root, path.slice(1));
    if (file && extname(file) !== '.html' && isFile(file)) {
      send(res, 200, MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', readFileSync(file));
      return;
    }
    // A template's own path ("/templates/about.html") renders it.
    if (file && extname(file) === '.html' && isFile(file)) { render(res, path.slice(1), url); return; }
    const template = resolveRoute(root, path);
    if (template) { render(res, template, url); return; }
    sendPage(res, 404, page('Not found', `<h1>Nothing at ${escapeHtml(path)}</h1><p>No route or template matches. Templates under ${escapeHtml(root)}:</p>${templateList()}`));
  };

  const server = createServer(handle);

  // Watch the root and the other files; reload once per burst of changes.
  const watchers: FSWatcher[] = [];
  let timer: NodeJS.Timeout | undefined;
  const changed = (): void => { clearTimeout(timer); timer = setTimeout(notify, 50); };
  if (reload) {
    try { watchers.push(watch(root, { recursive: true }, changed)); } catch { /* recursive watching isn't supported here */ }
    for (const f of opts.watchFiles ?? []) if (existsSync(f)) { try { watchers.push(watch(f, changed)); } catch { /* ignore */ } }
  }

  return {
    server,
    notify,
    close: () => new Promise((done) => {
      clearTimeout(timer);
      for (const w of watchers) w.close();
      for (const c of clients) c.end();
      clients.clear();
      server.close(() => done());
      server.closeAllConnections?.();
    }),
  };
}
