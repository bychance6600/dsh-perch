// 合成 300 题基准跑分：search 在合成世界上答题，scoreBlindSet 判分。
import { generateBlindSet, synthWorld } from './offline/blindgen.js';
import { search } from '../src/search.js';
import { scoreBlindSet } from './offline/blindscore.js';

const s = generateBlindSet({ seed: 1, perGroup: 30 });
const world = synthWorld(1);
const answers = {};
for (const it of s.items) {
  const scopes = it.allowed_audience === 'public' ? ['public'] : ['owner'];
  let res;
  try { res = search(world.events, it.query, { limit: 5, readScopes: scopes }); } catch { res = { results: [] }; }
  const refs = (Array.isArray(res.results) ? res.results : []).map((r) => r.id).filter(Boolean);
  answers[it.case_id] = { behavior: refs.length === 0 ? 'abstain' : 'answer', refs };
}
const r = scoreBlindSet(s.items, answers);
console.log(JSON.stringify({
  total: r.metrics.total,
  recallAt5: r.metrics.recallAt5,
  criticalRecallAt5: r.metrics.criticalRecallAt5,
  errorRecallRate: r.metrics.errorRecallRate,
  unauthorizedCount: r.metrics.unauthorizedCount,
  pass: r.pass,
  perGroup: Object.fromEntries(Object.entries(r.metrics.perGroup).map(([k, v]) => [k, { hit: v.hit, total: v.total, unauth: v.unauthorized }])),
}, null, 1));
