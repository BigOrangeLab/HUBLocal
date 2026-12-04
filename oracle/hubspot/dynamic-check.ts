// SPDX-License-Identifier: GPL-3.0-or-later
//
// Checks HubDB dynamic pages against a PUBLISHED page on a test portal (#36):
// fetches each URL, takes the part of the page between <!--hl--> and
// <!--/hl--> (fixtures/hl_dynamic.html prints the dynamic page variables
// there), renders the same template locally from the hubdb/ snapshots, and
// compares. Pages are fetched like any visitor would; nothing is sent but
// the request.
//
//   node oracle/hubspot/dynamic-check.ts --base https://<test domain>/hl-dyn [--paths ",first,first/child"] [--write]
//
// --write records what the portal printed in dynamic-results.json, with the
// page's origin replaced by https://example.com. Without it, it compares
// HubLocal with the live pages (and with dynamic-results.json when the site
// is gone, using --offline).
//
// Setting up the page (once): upload fixtures/hl_dynamic.html (run.ts uploads
// fixtures/ to <folder>/cases/_fx/), create a website page from it, and in the
// page's settings choose the hublocal_conf table as its dynamic data source.
// Publish it at /hl-dyn. For child-table pages, turn on child tables for
// hublocal_conf, set the "first" row's child table to hublocal_conf_tags,
// publish both tables, and add first/<tag row path> to --paths.

import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHublEnvironment, MemoryLoader, SqliteHubDb, importJson } from '../../src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: {
  base: { type: 'string' },
  paths: { type: 'string', default: ',first,second' },
  write: { type: 'boolean', default: false },
  offline: { type: 'boolean', default: false },
} });
const resultsFile = join(here, 'dynamic-results.json');
const recorded: Record<string, string> = existsSync(resultsFile) ? JSON.parse(readFileSync(resultsFile, 'utf8')) : {};
if (!values.offline && !values.base) throw new Error('pass --base https://<test domain>/<page path>, or --offline to compare with dynamic-results.json');

const portal = JSON.parse(readFileSync(join(here, 'portal.json'), 'utf8')) as { locale?: string; currency?: string; timeZone?: string };
const template = readFileSync(join(here, 'fixtures', 'hl_dynamic.html'), 'utf8');
const hubdb = new SqliteHubDb(':memory:');
importJson(hubdb, readdirSync(join(here, 'hubdb')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(here, 'hubdb', f), 'utf8'))));
const table = 'hublocal_conf';

const section = (html: string) => {
  const m = /<!--hl-->([\s\S]*?)<!--\/hl-->/.exec(html);
  return m ? m[1].trim() : null;
};

const origin = values.base ? new URL(values.base).origin : 'https://example.com';
const prefix = values.base ? new URL(values.base).pathname.replace(/\/+$/, '') : '/hl-dyn';
let failed = 0;
const out: Record<string, string> = { ...recorded };
for (const path of values.paths.split(',')) {
  const urlPath = `${prefix}${path ? `/${path}` : ''}`;
  let theirs: string | null;
  if (values.offline) theirs = recorded[path] ?? null;
  else {
    const res = await fetch(`${origin}${urlPath}`);
    theirs = res.ok ? section(await res.text()) : `HTTP ${res.status}`;
    if (theirs) theirs = theirs.split(origin).join('https://example.com');
  }
  if (values.write && theirs !== null) out[path] = theirs;
  const env = createHublEnvironment({ loader: new MemoryLoader({ 't.html': template }), providers: { hubdb }, locale: portal.locale, currency: portal.currency, timeZone: portal.timeZone,
    site: { domain: 'example.com', dynamicPage: { table, path }, request: { path: urlPath } } });
  const r = env.getTemplate('t.html').renderWithDetails({});
  const ours = section(r.output);
  const ok = theirs === ours;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'DIFF'} /${path}`);
  if (!ok) console.log(`  HubSpot:  ${JSON.stringify(theirs)}\n  HubLocal: ${JSON.stringify(ours)}`);
  for (const w of r.warnings) console.log(`  warning: ${w.message}`);
}
if (values.write) { writeFileSync(resultsFile, JSON.stringify(out, null, 1) + '\n'); console.log(`wrote ${resultsFile}`); }
process.exitCode = failed ? 1 : 0;
