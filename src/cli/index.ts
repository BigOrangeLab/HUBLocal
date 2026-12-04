#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
//
// hublocal command-line interface.
//
//   hublocal render <template> [--root DIR] [--db FILE] [--context FILE] [--locale TAG] [--currency CODE] [--strict]
//   hublocal hubdb list [--db FILE]
//   hublocal hubdb import <file.json|file.csv> [--db FILE] [--name NAME] [--id ID] [--replace] [--type col=TYPE ...]
//   hublocal hubdb query <table> [query] [--db FILE]
//   hublocal hubdb pull <table>|--all [--db FILE] [--draft] [--account NAME]

import { parseArgs } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative, dirname, basename } from 'node:path';
import { createHublEnvironment } from '../hubl/index.ts';
import { SqliteHubDb } from '../providers/hubdb-sqlite.ts';
import { importJson, importCsv, pullTable, pullAllTables, hsCliApi, tokenApi, type ApiGet } from '../providers/hubdb-import.ts';
import type { HubDbColumnType } from '../providers/types.ts';
import { TemplateError } from '../core/errors.ts';

const HELP = `hublocal — render HubL templates locally

Usage:
  hublocal render <template> [--root DIR] [--db FILE] [--context FILE] [--locale TAG] [--currency CODE] [--strict]
  hublocal hubdb list [--db FILE]
  hublocal hubdb import <file.json|file.csv> [--db FILE] [--name NAME] [--id ID] [--replace] [--type col=TYPE]...
  hublocal hubdb query <table> [query] [--db FILE]
  hublocal hubdb pull <table>|--all [--db FILE] [--draft] [--account NAME]

Options:
  --root DIR      Theme / design-manager root for includes (default: the template's folder).
                  A template path that doesn't exist from here is looked up under --root.
  --db FILE       SQLite file holding local HubDB data (default: ./hublocal.sqlite)
  --context FILE  JSON file with template variables
  --locale TAG    Your portal's language, for number and date formatting (default: en-US)
  --currency CODE Your portal's currency, for format_currency_value (default: USD)
  --strict        Fail on the first warning
  --replace       Replace tables that already exist when importing
  --type col=T    Column type for CSV import, e.g. --type category=SELECT
  --id ID         Table id to use when the file has none (hs hubdb fetch files don't)
  --all           hubdb pull: every table in the account
  --account NAME  hubdb pull: use this HubSpot CLI account ("hs api"), not a token

hubdb import reads HubSpot API responses, the JSON written by "hs hubdb fetch"
(which has no table or row ids), or CSV.
hubdb pull keeps HubSpot's ids. It uses HUBSPOT_ACCESS_TOKEN (a service key or
private app token with the hubdb scope) or, with --account, the HubSpot CLI's login.
`;

const DEFAULT_DB = 'hublocal.sqlite';

/** A row as JSON. Foreign rows are followed two levels deep, so tables that refer to each other still print. */
function plainRow(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) return v.map((x) => plainRow(x, depth));
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  if ('hs_id' in o && depth >= 2) return { hs_id: o.hs_id, hs_name: o.hs_name ?? null };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(o)) out[k] = plainRow(o[k], 'hs_id' in o ? depth + 1 : depth);
  return out;
}

/** --id: a positive whole number, as HubSpot table ids are. */
function idOption(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v) || Number(v) < 1 || !Number.isSafeInteger(Number(v))) fail(`--id must be a positive whole number, got "${v}"`);
  return Number(v);
}

function fail(msg: string): never {
  process.stderr.write(`hublocal: ${msg}\n`);
  process.exit(1);
}

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      db: { type: 'string' },
      id: { type: 'string' },
      all: { type: 'boolean', default: false },
      account: { type: 'string' },
      context: { type: 'string' },
      locale: { type: 'string' },
      currency: { type: 'string' },
      strict: { type: 'boolean', default: false },
      name: { type: 'string' },
      replace: { type: 'boolean', default: false },
      type: { type: 'string', multiple: true },
      draft: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [cmd, sub, ...rest] = positionals;
  if (values.help || !cmd) { process.stdout.write(HELP); return; }
  const dbPath = values.db ?? DEFAULT_DB;
  // Rendering and querying only read the database: never create one, or write a schema into some other file.
  const openExisting = (): SqliteHubDb => {
    if (!existsSync(dbPath)) fail(`no HubDB database at ${dbPath}; create one with "hublocal hubdb import" or "hublocal hubdb pull", or pass --db`);
    return new SqliteHubDb(dbPath, { readOnly: true });
  };

  if (cmd === 'render') {
    if (!sub) fail('render needs a template path');
    let file = resolve(sub);
    if (!existsSync(file) && values.root && existsSync(resolve(values.root, sub))) file = resolve(values.root, sub);
    if (!existsSync(file)) fail(`no such file: ${sub}${values.root ? ` (also looked under ${values.root})` : ''}`);
    const root = resolve(values.root ?? dirname(file));
    const hubdb = values.db !== undefined || existsSync(dbPath) ? openExisting() : undefined;
    const env = createHublEnvironment({ root, strict: values.strict, locale: values.locale, currency: values.currency, providers: { hubdb } });
    const vars = values.context ? JSON.parse(readFileSync(values.context, 'utf8')) : {};
    const name = relative(root, file).split('\\').join('/');
    if (name.startsWith('..')) fail(`template must be inside --root (${root})`);
    try {
      const res = env.getTemplate(name).renderWithDetails(vars);
      process.stdout.write(res.output);
      for (const w of res.warnings) process.stderr.write(`warning: ${w.template ?? ''}${w.line ? `:${w.line}` : ''} ${w.message}\n`);
    } catch (e) {
      if (e instanceof TemplateError) fail(e.message);
      throw e;
    }
    return;
  }

  if (cmd === 'hubdb') {
    const warn = (m: string) => process.stderr.write(`warning: ${m}\n`);
    switch (sub) {
      case 'list': {
        const db = openExisting();
        for (const t of db.listTables()) {
          process.stdout.write(`${t.id}\t${t.name}\t${t.rowCount} rows\t${t.columns.map((c) => `${c.name}:${c.type}`).join(', ')}\n`);
        }
        return;
      }
      case 'import': {
        const file = rest[0];
        if (!file) fail('hubdb import needs a file');
        const id = idOption(values.id);
        const text = readFileSync(file, 'utf8');
        const db = new SqliteHubDb(dbPath);
        if (/\.csv$/i.test(file)) {
          const types: Record<string, HubDbColumnType> = {};
          for (const t of values.type ?? []) {
            const [col, type] = t.split('=');
            if (!col || !type) fail(`--type must look like column=TYPE, got "${t}"`);
            types[col] = type.toUpperCase() as HubDbColumnType;
          }
          const name = values.name ?? basename(file).replace(/\.csv$/i, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
          const t = importCsv(db, text, { name, types, id, replace: values.replace });
          process.stdout.write(`Imported ${t.name} (${t.rowCount} rows) into ${dbPath}\n`);
        } else {
          for (const t of importJson(db, JSON.parse(text), { name: values.name, id, replace: values.replace, onWarning: warn })) {
            process.stdout.write(`Imported ${t.name} (${t.rowCount} rows) into ${dbPath}\n`);
          }
        }
        return;
      }
      case 'query': {
        const [table, query] = rest;
        if (!table) fail('hubdb query needs a table name or id');
        const db = openExisting();
        process.stdout.write(JSON.stringify(plainRow(db.getRows(table, query ?? '')), null, 2) + '\n');
        return;
      }
      case 'pull': {
        const table = rest[0];
        if (!table && !values.all) fail('hubdb pull needs a table name or id, or --all');
        if (table && values.all) fail('give a table or --all, not both');
        let get: ApiGet;
        if (values.account) get = hsCliApi(values.account);
        else {
          const token = process.env.HUBSPOT_ACCESS_TOKEN;
          if (!token) fail('set HUBSPOT_ACCESS_TOKEN to a service key or private app token with the hubdb scope, or pass --account <name> to use the HubSpot CLI\'s login');
          get = tokenApi(token);
        }
        if (values.all && (values.name !== undefined || values.id !== undefined)) fail('--name and --id only work when pulling a single table');
        const opts = { get, draft: values.draft, replace: true, name: values.name, id: idOption(values.id), onWarning: warn };
        const db = new SqliteHubDb(dbPath);
        const pulled = values.all ? await pullAllTables(db, opts) : [await pullTable(db, table!, opts)];
        for (const t of pulled) process.stdout.write(`Pulled ${t.name} (${t.rowCount} rows) into ${dbPath}\n`);
        return;
      }
    }
    fail(`unknown hubdb command "${sub ?? ''}"; try list, import, query or pull`);
  }

  fail(`unknown command "${cmd}"; run hublocal --help`);
}

main(process.argv.slice(2)).catch((e) => fail((e as Error).message));
