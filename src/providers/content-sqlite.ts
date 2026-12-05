// SPDX-License-Identifier: GPL-3.0-or-later
//
// SQLite store for the pages and files content_by_id and file_by_id read.
// Each object keeps the API's fields as JSON (CMS v3 pages, Files v3 files),
// one table by kind.

import { DatabaseSync } from 'node:sqlite';
import type { ContentKind, ContentProvider } from './types.ts';

export const CONTENT_KINDS: readonly ContentKind[] = ['page', 'file'];

export interface SqliteContentOptions {
  /** Open the file read-only, and don't create the schema (for rendering). */
  readOnly?: boolean;
}

/** An object's id as the store keys it: HubSpot ids are whole numbers, so "007" is stored as "7". */
function contentId(kind: string, id: unknown): string {
  const s = typeof id === 'number' && Number.isInteger(id) && id >= 0 ? String(id) : typeof id === 'string' ? id.trim() : '';
  if (!/^\d+$/.test(s)) throw new Error(`a ${kind}'s "id" must be a whole number, not ${JSON.stringify(id)}`);
  return s.replace(/^0+(?=\d)/, '');
}

export class SqliteContent implements ContentProvider {
  readonly db: DatabaseSync;
  private readonly ready: boolean;

  constructor(pathOrDb: string | DatabaseSync = ':memory:', opts: SqliteContentOptions = {}) {
    this.db = typeof pathOrDb === 'string' ? new DatabaseSync(pathOrDb, { readOnly: !!opts.readOnly }) : pathOrDb;
    if (!opts.readOnly) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS content_objects (
          kind TEXT NOT NULL,
          id TEXT NOT NULL,
          data TEXT NOT NULL,
          PRIMARY KEY (kind, id)
        );
      `);
    }
    // A database made by other imports alone has no content table: it reads as empty.
    this.ready = !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'content_objects'").get();
  }

  close(): void { this.db.close(); }

  /** Add or replace objects of a kind. Each needs an "id". */
  put(kind: ContentKind, objects: Array<Record<string, unknown>>): void {
    const stmt = this.db.prepare('INSERT OR REPLACE INTO content_objects (kind, id, data) VALUES (?, ?, ?)');
    // A savepoint, so a put inside an import's transaction nests.
    this.db.exec('SAVEPOINT content_put');
    try {
      for (const o of objects) {
        if (o === null || typeof o !== 'object' || Array.isArray(o) || o.id === undefined || o.id === null || o.id === '') throw new Error(`a ${kind} has no "id"`);
        stmt.run(kind, contentId(kind, o.id), JSON.stringify(o));
      }
      this.db.exec('RELEASE content_put');
    } catch (e) { this.db.exec('ROLLBACK TO content_put'); this.db.exec('RELEASE content_put'); throw e; }
  }

  /** Remove every object of a kind. */
  clear(kind: ContentKind): void {
    this.db.prepare('DELETE FROM content_objects WHERE kind = ?').run(kind);
  }

  get(kind: ContentKind, id: string): Record<string, unknown> | null {
    if (!this.ready) return null;
    const r = this.db.prepare('SELECT data FROM content_objects WHERE kind = ? AND id = ?').get(kind, String(id));
    return r ? JSON.parse(String(r.data)) as Record<string, unknown> : null;
  }

  list(kind: ContentKind): Array<Record<string, unknown>> {
    if (!this.ready) return [];
    return this.db.prepare('SELECT data FROM content_objects WHERE kind = ? ORDER BY id').all(kind).map((r) => JSON.parse(String(r.data)) as Record<string, unknown>);
  }
}
