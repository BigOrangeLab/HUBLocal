// SPDX-License-Identifier: GPL-3.0-or-later
//
// SQLite store for CRM records (contacts, companies, deals, custom objects,
// ...), their associations and their property definitions. Records keep the
// API's property values as JSON; filtering and sorting happen in
// crm-query.ts, since local data sets are small.

import { DatabaseSync } from 'node:sqlite';
import type { CrmAssociation, CrmPropertyDefinition, CrmProvider, CrmRecord } from './types.ts';

export interface SqliteCrmOptions {
  /** Open the file read-only, and don't create the schema (for rendering). */
  readOnly?: boolean;
}

export interface AssociationInput {
  fromType: string;
  fromId: string;
  toType: string;
  toId: string;
  typeId: number;
  category?: string;
}

/** A type name as stored: trimmed and lowercased ("CONTACT" is "contact"). */
export function crmType(name: string): string {
  return String(name).trim().toLowerCase();
}

/** Ids sort as numbers when they are numbers (HubSpot's are). */
export function compareIds(a: CrmRecord, b: CrmRecord): number {
  const x = /^\d+$/.test(a.id) ? BigInt(a.id) : null;
  const y = /^\d+$/.test(b.id) ? BigInt(b.id) : null;
  if (x !== null && y !== null) return x < y ? -1 : x > y ? 1 : 0;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export class SqliteCrm implements CrmProvider {
  readonly db: DatabaseSync;
  private readonly ready: boolean;

  constructor(pathOrDb: string | DatabaseSync = ':memory:', opts: SqliteCrmOptions = {}) {
    this.db = typeof pathOrDb === 'string' ? new DatabaseSync(pathOrDb, { readOnly: !!opts.readOnly }) : pathOrDb;
    if (!opts.readOnly) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS crm_records (
          object_type TEXT NOT NULL,
          id TEXT NOT NULL,
          properties TEXT NOT NULL,
          PRIMARY KEY (object_type, id)
        );
        CREATE TABLE IF NOT EXISTS crm_associations (
          from_type TEXT NOT NULL,
          from_id TEXT NOT NULL,
          to_type TEXT NOT NULL,
          to_id TEXT NOT NULL,
          type_id INTEGER NOT NULL,
          category TEXT NOT NULL DEFAULT 'HUBSPOT_DEFINED',
          PRIMARY KEY (from_id, type_id, to_type, to_id)
        );
        CREATE TABLE IF NOT EXISTS crm_properties (
          object_type TEXT NOT NULL,
          name TEXT NOT NULL,
          definition TEXT NOT NULL,
          position INTEGER NOT NULL,
          PRIMARY KEY (object_type, name)
        );
      `);
    }
    // A database made by "hubdb import" alone has no CRM tables: it reads as empty.
    this.ready = !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'crm_records'").get();
  }

  close(): void { this.db.close(); }

  // ---- writing ----

  /** Add or replace records. */
  putRecords(type: string, records: { id: string | number; properties: Record<string, unknown> }[]): void {
    const t = crmType(type);
    const stmt = this.db.prepare('INSERT OR REPLACE INTO crm_records (object_type, id, properties) VALUES (?, ?, ?)');
    this.tx(() => {
      for (const r of records) {
        const props: Record<string, string | null> = {};
        for (const [k, v] of Object.entries(r.properties ?? {})) props[k] = v === null || v === undefined ? null : String(v);
        stmt.run(t, String(r.id), JSON.stringify(props));
      }
    });
  }

  /** Replace a type's property definitions. */
  putProperties(type: string, defs: CrmPropertyDefinition[]): void {
    const t = crmType(type);
    this.tx(() => {
      this.db.prepare('DELETE FROM crm_properties WHERE object_type = ?').run(t);
      const stmt = this.db.prepare('INSERT OR REPLACE INTO crm_properties (object_type, name, definition, position) VALUES (?, ?, ?, ?)');
      defs.forEach((d, i) => stmt.run(t, d.name, JSON.stringify(d), i));
    });
  }

  putAssociations(list: AssociationInput[]): void {
    const stmt = this.db.prepare('INSERT OR REPLACE INTO crm_associations (from_type, from_id, to_type, to_id, type_id, category) VALUES (?, ?, ?, ?, ?, ?)');
    this.tx(() => {
      for (const a of list) stmt.run(crmType(a.fromType), String(a.fromId), crmType(a.toType), String(a.toId), a.typeId, a.category ?? 'HUBSPOT_DEFINED');
    });
  }

  /** Remove a type's records and properties. */
  clearType(type: string): void {
    const t = crmType(type);
    this.tx(() => {
      this.db.prepare('DELETE FROM crm_records WHERE object_type = ?').run(t);
      this.db.prepare('DELETE FROM crm_properties WHERE object_type = ?').run(t);
    });
  }

  /** Remove the associations between two types, both ways. */
  clearAssociations(a: string, b: string): void {
    const x = crmType(a);
    const y = crmType(b);
    this.db.prepare('DELETE FROM crm_associations WHERE (from_type = ? AND to_type = ?) OR (from_type = ? AND to_type = ?)').run(x, y, y, x);
  }

  private tx(fn: () => void): void {
    this.db.exec('BEGIN');
    try { fn(); this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  // ---- reading (CrmProvider) ----

  types(): string[] {
    if (!this.ready) return [];
    const rows = this.db.prepare('SELECT object_type FROM crm_records UNION SELECT object_type FROM crm_properties ORDER BY 1').all();
    return rows.map((r) => String(r.object_type));
  }

  getRecord(type: string, id: string): CrmRecord | null {
    if (!this.ready) return null;
    const r = this.db.prepare('SELECT object_type, id, properties FROM crm_records WHERE object_type = ? AND id = ?').get(crmType(type), String(id));
    return r ? { type: String(r.object_type), id: String(r.id), properties: JSON.parse(String(r.properties)) } : null;
  }

  listRecords(type: string): CrmRecord[] {
    if (!this.ready) return [];
    const rows = this.db.prepare('SELECT object_type, id, properties FROM crm_records WHERE object_type = ?').all(crmType(type));
    return rows.map((r) => ({ type: String(r.object_type), id: String(r.id), properties: JSON.parse(String(r.properties)) })).sort(compareIds);
  }

  associations(fromId: string, typeId: number, category?: string): CrmAssociation[] {
    if (!this.ready) return [];
    const rows = category === undefined
      ? this.db.prepare('SELECT to_type, to_id FROM crm_associations WHERE from_id = ? AND type_id = ?').all(String(fromId), typeId)
      : this.db.prepare('SELECT to_type, to_id FROM crm_associations WHERE from_id = ? AND type_id = ? AND category = ?').all(String(fromId), typeId, category);
    return rows.map((r) => ({ toType: String(r.to_type), toId: String(r.to_id) }));
  }

  hasAssociationType(typeId: number, category?: string): boolean {
    if (!this.ready) return false;
    return category === undefined
      ? !!this.db.prepare('SELECT 1 FROM crm_associations WHERE type_id = ? LIMIT 1').get(typeId)
      : !!this.db.prepare('SELECT 1 FROM crm_associations WHERE type_id = ? AND category = ? LIMIT 1').get(typeId, category);
  }

  properties(type: string): CrmPropertyDefinition[] {
    if (!this.ready) return [];
    return this.db.prepare('SELECT definition FROM crm_properties WHERE object_type = ? ORDER BY position').all(crmType(type))
      .map((r) => JSON.parse(String(r.definition)) as CrmPropertyDefinition);
  }
}
