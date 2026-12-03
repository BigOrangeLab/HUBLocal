// SPDX-License-Identifier: GPL-3.0-or-later
//
// HubL's HubDB functions, backed by whichever HubDbProvider is configured:
//   hubdb_table_rows(table, query)   list of rows
//   hubdb_table_row(table, row_id)   one row or null
//   hubdb_table(table)               table metadata
//   hubdb_table_column(table, col)   column metadata (+ getOptionByName)

import type { Environment, RenderContext } from '../core/environment.ts';
import type { HubDbColumn, HubDbProvider, HubDbTable } from '../providers/types.ts';
import { toStr } from '../core/runtime.ts';

function columnView(c: HubDbColumn) {
  return {
    ...c,
    foreign_table_id: c.foreignTableId ?? null,
    getOptionByName: (name: unknown) => c.options?.find((o) => o.name === toStr(name)) ?? null,
  };
}

function tableView(t: HubDbTable) {
  return {
    id: t.id,
    name: t.name,
    label: t.label,
    columns: t.columns.map(columnView),
    row_count: t.rowCount,
    rowCount: t.rowCount,
    created_at: t.createdAt ?? null,
    updated_at: t.updatedAt ?? null,
    published_at: t.publishedAt ?? null,
    use_for_pages: t.useForPages,
    allow_child_tables: t.allowChildTables,
    enable_child_table_pages: t.enableChildTablePages,
  };
}

export function registerHubDb(env: Environment, provider: HubDbProvider | undefined): void {
  const guard = <T>(ctx: RenderContext, fn: string, fallback: T, run: (p: HubDbProvider) => T): T => {
    if (!provider) { ctx.warn(`${fn}: no HubDB data source configured`); return fallback; }
    try { return run(provider); } catch (e) {
      ctx.warn(`${fn}: ${(e as Error).message}`);
      return fallback;
    }
  };

  env.addGlobal('hubdb_table_rows', function (this: RenderContext, table: unknown, query?: unknown) {
    return guard(this, 'hubdb_table_rows', [] as unknown[], (p) => p.getRows(toStr(table), query === undefined ? '' : toStr(query)));
  });
  env.addGlobal('hubdb_table_row', function (this: RenderContext, table: unknown, rowId: unknown) {
    return guard(this, 'hubdb_table_row', null as unknown, (p) => p.getRow(toStr(table), toStr(rowId)));
  });
  env.addGlobal('hubdb_table', function (this: RenderContext, table: unknown) {
    return guard(this, 'hubdb_table', null as unknown, (p) => {
      const t = p.getTable(toStr(table));
      if (!t) throw new Error(`table "${toStr(table)}" does not exist`);
      return tableView(t);
    });
  });
  env.addGlobal('hubdb_table_column', function (this: RenderContext, table: unknown, column: unknown) {
    return guard(this, 'hubdb_table_column', null as unknown, (p) => {
      const t = p.getTable(toStr(table));
      if (!t) throw new Error(`table "${toStr(table)}" does not exist`);
      const c = t.columns.find((x) => x.name === toStr(column) || String(x.id) === toStr(column));
      return c ? columnView(c) : null;
    });
  });
}
