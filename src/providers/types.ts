// SPDX-License-Identifier: GPL-3.0-or-later
//
// Provider interfaces. The template engine never talks to the network:
// every HubL function that reads outside data goes through one of these.
// Backends: SQLite (local dev), in-memory fixtures (tests), and a recorder
// that copies real HubSpot data into SQLite.

export type HubDbColumnType =
  | 'TEXT' | 'RICHTEXT' | 'URL' | 'NUMBER' | 'CURRENCY' | 'BOOLEAN'
  | 'DATE' | 'DATETIME' | 'SELECT' | 'MULTISELECT' | 'IMAGE' | 'VIDEO'
  | 'FILE' | 'LOCATION' | 'FOREIGN_ID' | 'CODE' | 'HUBSPOT_USER';

export interface HubDbOption {
  id: string;
  name: string;
  label?: string;
  type: 'option';
  order?: number;
}

export interface HubDbColumn {
  id: number;
  name: string;
  label: string;
  type: HubDbColumnType;
  options?: HubDbOption[];
  foreignTableId?: number;
  foreignColumnId?: number;
}

export interface HubDbTable {
  id: number;
  name: string;
  label: string;
  columns: HubDbColumn[];
  rowCount: number;
  useForPages: boolean;
  allowChildTables: boolean;
  enableChildTablePages: boolean;
  dynamicMetaTags?: Record<string, number>;
  createdAt?: number;
  updatedAt?: number;
  publishedAt?: number;
}

/** A row as HubL sees it: hs_* system fields plus one key per column. */
export type HubDbRow = Record<string, unknown> & {
  hs_id: number;
  hs_path: string | null;
  hs_name: string | null;
  hs_child_table_id: number | null;
  hs_created_at: number | null;
  hs_updated_at: number | null;
};

export interface HubDbProvider {
  getTable(idOrName: string | number): HubDbTable | null;
  /** `query` is HubL's query string, e.g. "role__eq=Engineer&orderBy=-name&limit=10". */
  getRows(idOrName: string | number, query?: string): HubDbRow[];
  getRow(idOrName: string | number, rowId: number | string): HubDbRow | null;
  /** Find a row by its hs_path, for dynamic pages. */
  getRowByPath(idOrName: string | number, path: string): HubDbRow | null;
}

/** Thrown for problems the template author should see (bad column, bad operator). */
export class HubDbQueryError extends Error {
  override name = 'HubDbQueryError';
}

export interface Providers {
  hubdb?: HubDbProvider;
}
