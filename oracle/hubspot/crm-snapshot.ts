// SPDX-License-Identifier: GPL-3.0-or-later
//
// Refreshes oracle/hubspot/crm.json from a test portal, keeping only HubSpot's
// sample records and the properties the crm_* cases read, so no real person's
// data or account ids get committed. Read-only.
//
//   node oracle/hubspot/crm-snapshot.ts -a <account>
//
// On another portal, change KEEP_IDS (and the ids in the crm_* cases).

import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fetchCrm, hsCliApi } from '../../src/index.ts';

const KEEP_IDS: Record<string, string[]> = {
  contact: ['538462742226', '538464030430'], // the two "(Sample Contact)" contacts
  company: ['341162154729'], // HubSpot (sample company)
  deal: ['347122577097'],
};
/** Properties kept on records, and kept in full among the definitions. */
const KEEP_PROPS = new Set([
  'firstname', 'lastname', 'email', 'company', 'jobtitle', 'lifecyclestage', 'createdate', 'lastmodifieddate',
  'hs_object_id', 'name', 'domain', 'website', 'city', 'hs_lastmodifieddate', 'numberofemployees',
  'dealname', 'amount', 'closedate', 'pipeline', 'dealstage', 'annualrevenue', 'industry',
]);

const { values } = parseArgs({ options: { account: { type: 'string', short: 'a' } } });
if (!values.account) throw new Error('pass -a <account> (a HubSpot CLI account for a test portal)');

const snap = await fetchCrm(hsCliApi(values.account), Object.keys(KEEP_IDS), (m) => console.error(m));
for (const [type, t] of Object.entries(snap.types)) {
  t.records = (t.records ?? []).filter((r) => KEEP_IDS[type].includes(String(r.id))).map((r) => ({
    id: String(r.id),
    properties: Object.fromEntries(Object.entries(r.properties).filter(([k, v]) => KEEP_PROPS.has(k) && v !== null)),
  }));
  // Every definition stays (their number decides crm_property_definitions' order),
  // but only those the cases read keep more than name, label and type.
  t.properties = (t.properties ?? []).map((d) => {
    if (!KEEP_PROPS.has(d.name)) return { name: d.name, label: d.label, type: d.type, fieldType: d.fieldType };
    const { createdUserId, updatedUserId, modificationMetadata, createdAt, updatedAt, archived, archivedAt, ...rest } = d as Record<string, unknown>;
    return rest as typeof d;
  });
}
const kept = new Set(Object.entries(KEEP_IDS).flatMap(([t, ids]) => ids.map((i) => `${t}:${i}`)));
snap.associations = (snap.associations ?? []).filter((a) => kept.has(`${a.fromType}:${a.fromId}`) && kept.has(`${a.toType}:${a.toId}`));
const out = join(dirname(fileURLToPath(import.meta.url)), 'crm.json');
writeFileSync(out, JSON.stringify(snap, null, 1) + '\n');
console.error(`wrote ${out}`);
