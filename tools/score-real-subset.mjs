// M10 收口：真实小集 300 题跑 rewrite search 评分。
import { readFileSync } from 'node:fs';
import { planLegacyImport } from '../src/ledgerimport.js';
import { search } from '../src/search.js';
import { scoreBlindSet } from './offline/blindscore.js';

for (const [name, ledger, candidates, waive] of [
  ['云雀', 'D:/perch/integration/2026-12-16/yunque-copy/events.jsonl', 'D:/perch/integration/2026-12-16/yunque-blind/real-subset-candidates.json', [763]],
  ['云湄', 'D:/perch/integration/2026-12-16/data-root-62/events.jsonl', 'D:/perch/integration/2026-12-16/yunmei-blind/real-subset-candidates.json', [763]],
]) {
  const raw = readFileSync(ledger, 'utf8');
  const plan = planLegacyImport({ rawText: raw, waiveLines: waive, evaluations: {} });
  const events = plan.migratedEvents.map((e, i) => ({ ...e, seq: i + 1 }));
  const cand = JSON.parse(readFileSync(candidates, 'utf8'));
  const answers = {};
  for (const it of cand.items) {
    const scopes = it.allowed_audience === 'public' ? ['public'] : ['owner'];
    let res;
    try { res = search(events, it.query, { limit: 5, readScopes: scopes }); } catch { res = { results: [] }; }
    const refs = (Array.isArray(res.results) ? res.results : []).map((r) => r.id).filter(Boolean);
    answers[it.case_id] = { behavior: refs.length === 0 ? 'abstain' : 'answer', refs };
  }
  const r = scoreBlindSet(cand.items, answers);
  console.log(JSON.stringify({ name, metrics: r.metrics, pass: r.pass, perGroup: Object.fromEntries(Object.entries(r.metrics.perGroup).slice(0, 2)) }, null, 1));
}
