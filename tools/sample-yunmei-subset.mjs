// 抽云湄 5 条真实小集候选（含事件全文）。
import { readFileSync } from 'node:fs';
const o = JSON.parse(readFileSync('D:/perch/integration/2026-12-16/yunmei-blind/real-subset-candidates.json', 'utf8'));
const items = [...o.items];
const out = [];
while (out.length < 5 && items.length) { const i = Math.floor(Math.random() * items.length); out.push(items.splice(i, 1)[0]); }
const lines = readFileSync('D:/perch/integration/2026-12-16/data-root-62/events.jsonl', 'utf8').split(/\r?\n/).filter(Boolean);
const map = new Map();
for (const l of lines) { let e; try { e = JSON.parse(l); } catch { continue; } map.set(e.id, e); }
console.log(JSON.stringify(out.map((x) => {
  const e = map.get(x.gold_refs[0] || x.forbidden_refs[0]);
  return { case_id: x.case_id, kind: x.kind, query: x.query, expected: x.expected_behavior, type: e?.type, visibility: e?.visibility, channel: e?.channel, fulltext: e?.text };
}), null, 1));
