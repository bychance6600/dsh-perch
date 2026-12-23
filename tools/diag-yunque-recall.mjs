// 诊断：云雀 retrieval miss 明细。
import { readFileSync } from 'node:fs';
import { planLegacyImport } from '../src/ledgerimport.js';
import { buildRetrievalSet } from './offline/migrateeval.js';
import { search } from '../src/search.js';

const raw = readFileSync('D:/perch/integration/2026-12-16/yunque-copy/events.jsonl', 'utf8');
const plan = planLegacyImport({ rawText: raw, waiveLines: [763], evaluations: {} });
const events = plan.migratedEvents;
const byId = new Map(events.map((e) => [e.id, e]));
const set = buildRetrievalSet(events, { samples: 150 });
let miss = 0;
for (const q of set.queries) {
  const r = search(events, q.query, { limit: 5, readScopes: ['owner'] });
  const got = (r.results ?? []).map((h) => h.id);
  const goldEv = byId.get(q.id);
  const goldBody = goldEv?.body;
  const hit = got.includes(q.id) || (typeof goldBody === 'string' && (r.results ?? []).some((h) => byId.get(h?.id)?.body === goldBody));
  if (hit) continue;
  if (miss < 14) console.log(JSON.stringify({ query: q.query, goldId: q.id, goldBody: (goldBody ?? '').slice(0, 40), got, abstained: r.abstained, reason: r.reason, layers: r.layersUsed }));
  miss += 1;
}
console.log(JSON.stringify({ totalQueries: set.queries.length, miss }));
