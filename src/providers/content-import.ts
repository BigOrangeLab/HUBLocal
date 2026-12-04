// SPDX-License-Identifier: GPL-3.0-or-later
//
// Load pages and files into the content store: from a snapshot file
// ({"pages": [...], "files": [...]}, each list optionally an API response
// with "results"), or from HubSpot's CMS v3 pages and Files v3 APIs.

import type { SqliteContent } from './content-sqlite.ts';
import type { ApiGet } from './hubdb-import.ts';

export interface ContentSnapshot { pages?: unknown; files?: unknown }

const listOf = (v: unknown, what: string): Array<Record<string, unknown>> => {
  if (v === undefined || v === null) return [];
  const list = Array.isArray(v) ? v : (typeof v === 'object' && Array.isArray((v as { results?: unknown }).results) ? (v as { results: unknown[] }).results : null);
  if (!list) throw new Error(`"${what}" should be a list, or an API response with "results"`);
  return list.map((o, i) => {
    if (o === null || typeof o !== 'object' || Array.isArray(o)) throw new Error(`${what}[${i}] isn't an object`);
    return o as Record<string, unknown>;
  });
};

/** Import a snapshot. With `replace`, pages and files not in it are removed. */
export function importContentJson(store: SqliteContent, data: unknown, opts: { replace?: boolean } = {}): { pages: number; files: number } {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('a content snapshot is a JSON object: {"pages": [...], "files": [...]}');
  const snap = data as ContentSnapshot;
  const pages = listOf(snap.pages, 'pages');
  const files = listOf(snap.files, 'files');
  store.db.exec('SAVEPOINT content_import');
  try {
    if (opts.replace) { store.clear('page'); store.clear('file'); }
    store.put('page', pages);
    store.put('file', files);
    store.db.exec('RELEASE content_import');
  } catch (e) { store.db.exec('ROLLBACK TO content_import'); store.db.exec('RELEASE content_import'); throw e; }
  return { pages: pages.length, files: files.length };
}

async function allPages(get: ApiGet, path: string): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  let after: string | undefined;
  for (;;) {
    const sep = path.includes('?') ? '&' : '?';
    const res = await get(`${path}${sep}limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    out.push(...listOf(res.results, path));
    const next = (res.paging as { next?: { after?: string } } | undefined)?.next?.after;
    if (!next) return out;
    after = next;
  }
}

/** Fetch site pages, landing pages and files (needs the content and files scopes). */
export async function fetchContent(get: ApiGet, log: (m: string) => void = () => {}): Promise<{ pages: Array<Record<string, unknown>>; files: Array<Record<string, unknown>> }> {
  const pages = [...await allPages(get, '/cms/v3/pages/site-pages'), ...await allPages(get, '/cms/v3/pages/landing-pages')];
  log(`${pages.length} pages`);
  const files = await allPages(get, '/files/v3/files/search');
  log(`${files.length} files`);
  return { pages, files };
}
