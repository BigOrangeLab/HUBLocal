// SPDX-License-Identifier: GPL-3.0-or-later
//
// Loading CRM data into the SQLite store: from a snapshot file, or straight
// from a HubSpot portal's CRM APIs (read-only).
//
// Snapshot format (what `hublocal crm pull --out` writes and `crm import` reads):
//
//   {
//     "types": {
//       "company": {
//         "properties": [ ...definitions from GET /crm/v3/properties/companies... ],
//         "records": [ { "id": "123", "properties": { "name": "Acme", ... } } ]
//       }
//     },
//     "associations": [
//       { "fromType": "company", "fromId": "123", "toType": "contact", "toId": "456", "typeId": 280 }
//     ]
//   }
//
// "results" works in place of "records", so a CRM v3 list response can be pasted in.

import { allPages, type ApiGet } from './hubdb-import.ts';
import { crmType, type AssociationInput, type SqliteCrm } from './crm-sqlite.ts';
import type { CrmPropertyDefinition } from './types.ts';

export interface CrmSnapshot {
  types: Record<string, {
    properties?: CrmPropertyDefinition[];
    records?: { id: string | number; properties: Record<string, unknown> }[];
    results?: { id: string | number; properties: Record<string, unknown> }[];
  }>;
  associations?: AssociationInput[];
}

/** The object types `crm pull` copies when none are named. */
export const DEFAULT_CRM_TYPES = ['contact', 'company', 'deal', 'ticket', 'product'];

const PLURAL: Record<string, string> = {
  contact: 'contacts', company: 'companies', deal: 'deals', ticket: 'tickets', product: 'products',
  line_item: 'line_items', quote: 'quotes', marketing_event: 'marketing_events', call: 'calls',
  email: 'emails', meeting: 'meetings', note: 'notes', task: 'tasks',
};
/** The API's name for an object type ("company" is "companies"); custom objects keep their name. */
export const apiType = (t: string) => PLURAL[crmType(t)] ?? t;

export interface CrmImportResult { type: string; records: number; properties: number }

/**
 * Load a snapshot. With `replace`, each type in it is cleared first, with the
 * associations between those types (not those with types the snapshot
 * doesn't have, which it can't hold).
 */
export function importCrmJson(store: SqliteCrm, data: unknown, opts: { replace?: boolean } = {}): { types: CrmImportResult[]; associations: number } {
  if (!data || typeof data !== 'object' || !('types' in data) || typeof (data as CrmSnapshot).types !== 'object') {
    throw new Error('a CRM snapshot needs a "types" object, such as {"types": {"contact": {"records": [...]}}}');
  }
  const snap = data as CrmSnapshot;
  const out: CrmImportResult[] = [];
  for (const [name, t] of Object.entries(snap.types)) {
    const type = crmType(name);
    if (opts.replace) store.clearType(type);
    const records = t.records ?? t.results ?? [];
    for (const r of records) {
      if (r === null || typeof r !== 'object' || r.id === undefined || r.id === null) throw new Error(`a ${type} record has no "id"`);
    }
    if (t.properties) store.putProperties(type, t.properties);
    store.putRecords(type, records.map((r) => ({ id: r.id, properties: { ...r.properties, hs_object_id: r.properties?.hs_object_id ?? String(r.id) } })));
    out.push({ type, records: records.length, properties: t.properties?.length ?? 0 });
  }
  if (opts.replace) {
    const names = Object.keys(snap.types).map(crmType);
    for (const a of names) for (const b of names) store.clearAssociations(a, b);
  }
  const assoc = snap.associations ?? [];
  store.putAssociations(assoc);
  return { types: out, associations: assoc.length };
}

/**
 * Read CRM data from a portal: every record of each type with every property,
 * the property definitions, and the associations between the types read.
 */
export async function fetchCrm(get: ApiGet, types: string[] = DEFAULT_CRM_TYPES, log: (msg: string) => void = () => {}): Promise<CrmSnapshot> {
  const snap: CrmSnapshot = { types: {}, associations: [] };
  const names = types.map(crmType);
  for (const type of names) {
    const api = apiType(type);
    const properties = ((await get(`/crm/v3/properties/${encodeURIComponent(api)}`)).results ?? []) as CrmPropertyDefinition[];
    const byId = new Map<string, { id: string; properties: Record<string, unknown> }>();
    // Every property, a hundred names per request, so the URLs stay short.
    const propNames = properties.map((p) => p.name);
    for (let i = 0; i < Math.max(propNames.length, 1); i += 100) {
      const chunk = propNames.slice(i, i + 100);
      const q = chunk.length ? `&properties=${chunk.map(encodeURIComponent).join(',')}` : '';
      for (const r of await allPages(get, `/crm/v3/objects/${encodeURIComponent(api)}?limit=100${q}`)) {
        const id = String(r.id);
        const rec = byId.get(id) ?? { id, properties: {} };
        Object.assign(rec.properties, r.properties as Record<string, unknown>);
        byId.set(id, rec);
      }
    }
    snap.types[type] = { properties, records: [...byId.values()] };
    log(`${type}: ${byId.size} records, ${properties.length} properties`);
  }
  for (const from of names) {
    for (const rec of snap.types[from].records ?? []) {
      for (const to of names) {
        if (to === from) continue;
        const list = await allPages(get, `/crm/v4/objects/${encodeURIComponent(apiType(from))}/${encodeURIComponent(String(rec.id))}/associations/${encodeURIComponent(apiType(to))}?limit=500`);
        for (const a of list) {
          for (const t of (a.associationTypes ?? []) as { typeId: number; category: string }[]) {
            snap.associations!.push({ fromType: from, fromId: String(rec.id), toType: to, toId: String(a.toObjectId), typeId: t.typeId, category: t.category });
          }
        }
      }
    }
  }
  log(`${snap.associations!.length} associations`);
  return snap;
}
