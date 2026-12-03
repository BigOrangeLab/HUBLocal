// SPDX-License-Identifier: GPL-3.0-or-later
//
// Renders oracle/cases.json with hublocal and compares against the Jinjava
// results produced by oracle/run.sh. Exits non-zero if any case differs
// and is not listed in known-differences.json.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Environment } from '../src/index.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const cases: Array<{ name: string; template: string; context: Record<string, unknown> }> = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8'));
const resultsPath = join(dir, 'jinjava-results.json');
if (!existsSync(resultsPath)) {
  console.error('No jinjava-results.json yet. Run oracle/run.sh first (needs Docker).');
  process.exit(2);
}
const expected: Array<{ name: string; output: string | null; errors: string[] }> = JSON.parse(readFileSync(resultsPath, 'utf8'));
const byName = new Map(expected.map((e) => [e.name, e]));
const knownPath = join(dir, 'known-differences.json');
const known: Record<string, string> = existsSync(knownPath) ? JSON.parse(readFileSync(knownPath, 'utf8')) : {};

const env = new Environment();
const verbose = process.argv.includes('-v');
let pass = 0;
const fails: string[] = [];
const knownFails: string[] = [];

for (const c of cases) {
  const exp = byName.get(c.name);
  if (!exp) continue;
  let actual: string;
  let warnings: string[] = [];
  try {
    const res = env.fromString(c.template, c.name).renderWithDetails(structuredClone(c.context));
    actual = res.output;
    warnings = res.warnings.map((w) => w.message);
  } catch (e) {
    actual = `<<threw: ${(e as Error).message}>>`;
  }
  if (actual === exp.output) { pass++; continue; }
  const report = `✗ ${c.name}\n    template: ${JSON.stringify(c.template)}\n    jinjava:  ${JSON.stringify(exp.output)}${exp.errors.length ? `\n    jinjava errors: ${exp.errors.join(' | ')}` : ''}\n    hublocal: ${JSON.stringify(actual)}${warnings.length ? `\n    hublocal warnings: ${warnings.join(' | ')}` : ''}`;
  if (known[c.name]) knownFails.push(report + `\n    known: ${known[c.name]}`);
  else fails.push(report);
}

if (verbose && knownFails.length) console.log(knownFails.join('\n') + '\n');
if (fails.length) console.log(fails.join('\n'));
console.log(`\n${pass}/${cases.length} match Jinjava; ${fails.length} differ; ${knownFails.length} known differences.`);
process.exit(fails.length ? 1 : 0);
