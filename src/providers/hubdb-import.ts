// SPDX-License-Identifier: GPL-3.0-or-later
//
// Loading data into the SQLite HubDB store from:
//   - the JSON that `hs hubdb fetch` writes (no extra auth needed)
//   - HubSpot API v3 responses (table object, optionally with rows/results)
//   - CSV files (types inferred, or given explicitly)
//   - the live HubSpot API (pullTable), using a service key / private app token

import type { SqliteHubDb, TableDefinition, ColumnDefinition, RowInput } from './hubdb-sqlite.ts';
import type { HubDbColumnType, HubDbTable } from './types.ts';

interface JsonTable {
  id?: number | string;
  name: string;
  label?: string;
  columns?: Array<Record<string, unknown>>;
  rows?: RowInput[];
  results?: RowInput[];
  useForPages?: boolean;
  allowChildTables?: boolean;
  enableChildTablePages?: boolean;
  dynamicMetaTags?: Record<string, number>;
  createdAt?: string | number;
  updatedAt?: string | number;
  publishedAt?: string | number;
}

export interface ImportOptions {
  /** Drop and recreate tables that already exist. */
  replace?: boolean;
  /** Override the table name (single-table imports only). */
  name?: string;
}

function toColumn(c: Record<string, unknown>): ColumnDefinition {
  return {
    name: String(c.name),
    label: c.label !== undefined ? String(c.label) : undefined,
    type: String(c.type).toUpperCase() as HubDbColumnType,
    id: c.id !== undefined ? Number(c.id) : undefined,
    options: Array.isArray(c.options) ? (c.options as ColumnDefinition['options']) : undefined,
    foreignTableId: c.foreignTableId !== undefined ? Number(c.foreignTableId) : undefined,
  };
}

/** Import one table or many (array, or { tables: [...] }). Returns the imported tables. */
export function importJson(store: SqliteHubDb, data: unknown, opts: ImportOptions = {}): HubDbTable[] {
  const tables: JsonTable[] = Array.isArray(data)
    ? (data as JsonTable[])
    : data && typeof data === 'object' && Array.isArray((data as { tables?: unknown }).tables)
      ? (data as { tables: JsonTable[] }).tables
      : [data as JsonTable];
  if (opts.name && tables.length !== 1) throw new Error('--name only works when importing a single table');

  return tables.map((t) => {
    if (!t || typeof t !== 'object' || !t.name) throw new Error('Each table needs at least a "name"');
    if (!Array.isArray(t.columns)) throw new Error(`Table "${t.name}" has no "columns" array`);
    const def: TableDefinition = {
      id: t.id !== undefined && /^\d+$/.test(String(t.id)) ? Number(t.id) : undefined,
      name: opts.name ?? t.name,
      label: t.label,
      columns: t.columns.map(toColumn),
      useForPages: t.useForPages,
      allowChildTables: t.allowChildTables,
      enableChildTablePages: t.enableChildTablePages,
      dynamicMetaTags: t.dynamicMetaTags,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      publishedAt: t.publishedAt,
    };
    const table = store.createTable(def, { replace: opts.replace });
    const rows = t.rows ?? t.results ?? [];
    if (rows.length) store.insertRows(table.id, rows);
    return store.getTable(table.id)!;
  });
}

// ---- CSV ------------------------------------------------------------------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let i = 0;
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  while (i < src.length) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r' && src[i + 1] === '\n') i++;
    if (c === '\n' || c === '\r') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

function inferType(values: string[]): HubDbColumnType {
  const vals = values.filter((v) => v.trim() !== '');
  if (!vals.length) return 'TEXT';
  if (vals.every((v) => /^(true|false)$/i.test(v.trim()))) return 'BOOLEAN';
  if (vals.every((v) => /^-?\d+(\.\d+)?$/.test(v.trim()))) return 'NUMBER';
  if (vals.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim()))) return 'DATE';
  if (vals.every((v) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v.trim()))) return 'DATETIME';
  if (vals.every((v) => /^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg|avif)(\?\S*)?$/i.test(v.trim()))) return 'IMAGE';
  if (vals.every((v) => /^https?:\/\//i.test(v.trim()))) return 'URL';
  if (vals.some((v) => /<[a-z][\s\S]*>/i.test(v))) return 'RICHTEXT';
  return 'TEXT';
}

export interface CsvImportOptions extends ImportOptions {
  name: string;
  label?: string;
  /** Explicit column types, e.g. { category: 'SELECT', tags: 'MULTISELECT' }. */
  types?: Record<string, HubDbColumnType>;
}

const CSV_SYSTEM = new Set(['hs_id', 'hs_path', 'hs_name', 'hs_child_table_id', 'path', 'name', 'id']);

/** Import a CSV. Columns named hs_path / hs_name / hs_id (or path / name / id) fill system fields. */
export function importCsv(store: SqliteHubDb, text: string, opts: CsvImportOptions): HubDbTable {
  const [header, ...body] = parseCsv(text);
  if (!header) throw new Error('CSV is empty');
  const names = header.map((h) => h.trim());
  const dataCols = names.filter((n) => !CSV_SYSTEM.has(n));
  const columns: ColumnDefinition[] = dataCols.map((n) => {
    const idx = names.indexOf(n);
    return {
      name: n.toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
      label: n,
      type: opts.types?.[n] ?? inferType(body.map((r) => r[idx] ?? '')),
    };
  });
  const table = store.createTable({ name: opts.name, label: opts.label ?? opts.name, columns, useForPages: names.includes('hs_path') || names.includes('path') }, { replace: opts.replace });
  const rows: RowInput[] = body.map((r) => {
    // Column values go under `values` so a column called "name" or "path" can't be mistaken for a system field.
    const values: Record<string, unknown> = {};
    const row: RowInput = { values };
    names.forEach((n, i) => {
      const v = r[i] ?? '';
      if (CSV_SYSTEM.has(n)) { if (v !== '') row[n.startsWith('hs_') ? n : `hs_${n}`] = v; return; }
      values[columns[dataCols.indexOf(n)].name] = v;
    });
    return row;
  });
  store.insertRows(table.id, rows);
  return store.getTable(table.id)!;
}

// ---- live API -------------------------------------------------------------

export interface PullOptions extends ImportOptions {
  token: string;
  /** Pull the draft version instead of the published one. */
  draft?: boolean;
  baseUrl?: string;
  fetch?: typeof fetch;
}

/**
 * Copy a table (schema + all rows) from HubSpot's HubDB v3 API into the store.
 * Needs a service key or private app token with the `hubdb` scope.
 */
export async function pullTable(store: SqliteHubDb, idOrName: string | number, opts: PullOptions): Promise<HubDbTable> {
  const base = (opts.baseUrl ?? 'https://api.hubapi.com').replace(/\/$/, '');
  const doFetch = opts.fetch ?? fetch;
  const draft = opts.draft ? '/draft' : '';
  const get = async (path: string) => {
    const res = await doFetch(base + path, { headers: { Authorization: `Bearer ${opts.token}`, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HubSpot API ${res.status} for ${path}: ${(await res.text()).slice(0, 300)}`);
    return res.json() as Promise<Record<string, unknown>>;
  };
  const t = encodeURIComponent(String(idOrName));
  const table = await get(`/cms/v3/hubdb/tables/${t}${draft}`);
  const rows: RowInput[] = [];
  let after: string | undefined;
  do {
    const page = await get(`/cms/v3/hubdb/tables/${t}/rows${draft}?limit=1000${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    rows.push(...((page.results as RowInput[]) ?? []));
    after = (page.paging as { next?: { after?: string } } | undefined)?.next?.after;
  } while (after);
  return importJson(store, { ...table, rows }, opts)[0];
}
