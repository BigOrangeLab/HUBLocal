#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
//
// hublocal command-line interface.
//
//   hublocal render <template> [--root DIR] [--db FILE] [--context FILE] [--locale TAG] [--currency CODE] [--strict]
//   hublocal hubdb list [--db FILE]
//   hublocal hubdb import <file.json|file.csv> [--db FILE] [--name NAME] [--replace] [--type col=TYPE ...]
//   hublocal hubdb query <table> [query] [--db FILE]
//   hublocal hubdb pull <table> [--db FILE] [--draft]      (token from HUBSPOT_ACCESS_TOKEN)

import { parseArgs } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative, dirname, basename } from 'node:path';
import { createHublEnvironment } from '../hubl/index.ts';
import { SqliteHubDb } from '../providers/hubdb-sqlite.ts';
import { importJson, importCsv, pullTable } from '../providers/hubdb-import.ts';
import type { HubDbColumnType } from '../providers/types.ts';
import { TemplateError } from '../core/errors.ts';

const HELP = `hublocal — render HubL templates locally

Usage:
  hublocal render <template> [--root DIR] [--db FILE] [--context FILE] [--locale TAG] [--currency CODE] [--strict]
  hublocal hubdb list [--db FILE]
  hublocal hubdb import <file.json|file.csv> [--db FILE] [--name NAME] [--replace] [--type col=TYPE]...
  hublocal hubdb query <table> [query] [--db FILE]
  hublocal hubdb pull <table> [--db FILE] [--draft]

Options:
  --root DIR      Theme / design-manager root for includes (default: the template's folder)
  --db FILE       SQLite file holding local HubDB data (default: ./hublocal.sqlite)
  --context FILE  JSON file with template variables
  --locale TAG    Your portal's language, for number and date formatting (default: en-US)
  --currency CODE Your portal's currency, for format_currency_value (default: USD)
  --strict        Fail on the first warning
  --replace       Replace tables that already exist when importing
  --type col=T    Column type for CSV import, e.g. --type category=SELECT

hubdb import reads the JSON written by "hs hubdb fetch", HubSpot API responses, or CSV.
hubdb pull needs HUBSPOT_ACCESS_TOKEN (a service key or private app token with the hubdb scope).
`;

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
      db: { type: 'string', default: 'hublocal.sqlite' },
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

  if (cmd === 'render') {
    if (!sub) fail('render needs a template path');
    const file = resolve(sub);
    if (!existsSync(file)) fail(`no such file: ${sub}`);
    const root = resolve(values.root ?? dirname(file));
    const hubdb = existsSync(values.db!) ? new SqliteHubDb(values.db!) : undefined;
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
    const db = new SqliteHubDb(values.db!);
    switch (sub) {
      case 'list': {
        for (const t of db.listTables()) {
          process.stdout.write(`${t.id}\t${t.name}\t${t.rowCount} rows\t${t.columns.map((c) => `${c.name}:${c.type}`).join(', ')}\n`);
        }
        return;
      }
      case 'import': {
        const file = rest[0];
        if (!file) fail('hubdb import needs a file');
        const text = readFileSync(file, 'utf8');
        if (/\.csv$/i.test(file)) {
          const types: Record<string, HubDbColumnType> = {};
          for (const t of values.type ?? []) {
            const [col, type] = t.split('=');
            if (!col || !type) fail(`--type must look like column=TYPE, got "${t}"`);
            types[col] = type.toUpperCase() as HubDbColumnType;
          }
          const name = values.name ?? basename(file).replace(/\.csv$/i, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
          const t = importCsv(db, text, { name, types, replace: values.replace });
          process.stdout.write(`Imported ${t.name} (${t.rowCount} rows) into ${values.db}\n`);
        } else {
          for (const t of importJson(db, JSON.parse(text), { name: values.name, replace: values.replace })) {
            process.stdout.write(`Imported ${t.name} (${t.rowCount} rows) into ${values.db}\n`);
          }
        }
        return;
      }
      case 'query': {
        const [table, query] = rest;
        if (!table) fail('hubdb query needs a table name or id');
        process.stdout.write(JSON.stringify(db.getRows(table, query ?? ''), null, 2) + '\n');
        return;
      }
      case 'pull': {
        const table = rest[0];
        if (!table) fail('hubdb pull needs a table name or id');
        const token = process.env.HUBSPOT_ACCESS_TOKEN;
        if (!token) fail('set HUBSPOT_ACCESS_TOKEN to a service key or private app token with the hubdb scope');
        const t = await pullTable(db, table, { token, draft: values.draft, replace: true, name: values.name });
        process.stdout.write(`Pulled ${t.name} (${t.rowCount} rows) into ${values.db}\n`);
        return;
      }
    }
    fail(`unknown hubdb command "${sub ?? ''}"; try list, import, query or pull`);
  }

  fail(`unknown command "${cmd}"; run hublocal --help`);
}

main(process.argv.slice(2)).catch((e) => fail((e as Error).message));
