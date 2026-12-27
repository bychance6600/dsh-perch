import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { growthViewOf, clearGrowthIndexCache, presentRelevantGrowthIndexed } from '../../src/growthindex.js';
import { memoryQuestionOf } from '../../src/growthloop.js';

const T0 = Date.parse('2026-12-26T16:19:59Z');
const OWNER = { viewer: 'owner', instanceId: 'dsh-perch' };
const GUEST = { viewer: 'guest', instanceId: 'dsh-perch' };
function base(seq, over = {}) {
  const ts = over.ts || '2026-12-26T16:00:00Z';
  return { seq, id: 'ev-' + seq, turn_id: 't-x', type: 'utterance', action: 'say', ts, recorded_at: ts, body: '', body_hash: 'sha256:' + String(seq).padStart(4, '0'), refs: [], tags: [], fidelity: 'original', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null }, inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [], prev_hash: null, self_hash: 'sha256:' + String(seq).padStart(4, '0'), ...over };
}

test('T-112 warm owner-self: owner person 消息增量进入 index，记忆问句提示生效；guest 不进', () => {
  const dir = mkdtempSync(join(tmpdir(), 'warm-owner-')); const file = join(dir, 'events.jsonl');
  try {
    const first = base(1);
    const ownerAsk = base(2, { ts: '2026-12-26T16:19:31Z', audience: { kind: 'person', id: '1065815145' }, body: '你还记得我们第一次见面吗？' });
    writeFileSync(file, JSON.stringify(first) + '\n'); clearGrowthIndexCache(file);
    const ix = growthViewOf(file, OWNER, [], true, T0);
    assert.ok(ix, 'view 建得出');
    assert.equal(ix.events.some((e) => e.id === 'ev-2'), false, '追加前没有这条');
    appendFileSync(file, JSON.stringify(ownerAsk) + '\n');
    const ix2 = growthViewOf(file, OWNER, [], true, T0);
    assert.equal(ix2.events.some((e) => e.id === 'ev-2'), true, 'warm 增量必须收 owner 在 person 里的话');
    assert.equal(memoryQuestionOf(ix2.events), true);
    assert.ok(presentRelevantGrowthIndexed(ix2, { nowMs: T0 }).includes('perch_recall'), '记忆问句提示走 indexed');
    assert.equal(growthViewOf(file, GUEST, [], true, T0).events.some((e) => e.id === 'ev-2'), false, 'guest 仍看不到');
  } finally { clearGrowthIndexCache(file); rmSync(dir, { recursive: true, force: true }); }
});
