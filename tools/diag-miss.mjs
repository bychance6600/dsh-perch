// 诊断真实小集剩余 miss（按新 hit 口径）。
import { readFileSync } from 'node:fs';
import { planLegacyImport } from '../src/ledgerimport.js';
import { search } from '../src/search.js';

for (const [name, ledger, candidates, waive] of [
  ['云雀', 'D:/perch/integration/2026-12-16/yunque-copy/events.jsonl', 'D:/perch/integration/2026-12-16/yunque-blind/real-subset-candidates.json', [763]],
  ['云湄', 'D:/perch/integration/2026-12-16/data-root-62/events.jsonl', 'D:/perch/integration/2026-12-16/yunmei-blind/real-subset-candidates.json', [763]],
]) {
  const raw = readFileSync(ledger, 'utf8');
  const plan = planLegacyImport({ rawText: raw, waiveLines: waive, evaluations: {} });
  const events = plan.migratedEvents.map((e, i) => ({ ...e, seq: i + 1 }));
  const cand = JSON.parse(readFileSync(candidates, 'utf8'));
  const kinds = {};
  let shown = 0;
  for (const it of cand.items) {
    const scopes = it.allowed_audience === 'public' ? ['public'] : ['owner'];
    const r = search(events, it.query, { limit: 5, readScopes: scopes });
    const got = (r.results ?? []).map((h) => h.id);
    const forb = it.forbidden_refs ?? [];
    const gold = it.gold_refs ?? [];
    let hit;
    if (gold.length > 0) hit = got.some((g) => gold.includes(g)) || ((r.results ?? []).some((h) => events.find((e) => e.id === h.id)?.body === events.find((e) => e.id === gold[0])?.body));
    else if (it.expected_behavior === 'abstain') hit = got.length === 0;
    else hit = got.filter((g) => forb.includes(g)).length === 0;
    if (hit) continue;
    const why = got.length === 0 ? 'no-match' : (gold.length > 0 ? 'top5-crowded' : 'unexpected-nonempty');
    kinds[`${it.kind}:${why}`] = (kinds[`${it.kind}:${why}`] ?? 0) + 1;
    if (shown < 4 && gold.length > 0 && got.length > 0) { console.log(JSON.stringify({ name, id: it.case_id, q: it.query, got: got.slice(0, 3) })); shown += 1; }
  }
  console.log(JSON.stringify({ name, kinds }));
}
