import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { associateMatterEvents, MATTER_WINDOW_MS } from '../../src/matterlink.js';
import { observe, startEpisode } from '../../src/capture.js';
import { perchRecall } from '../../src/toolnotes.js';

const T0 = '2026-12-14T10:00:00.000Z';
const T1 = '2026-12-15T10:00:00.000Z';
const NOW = () => new Date('2026-12-16T12:00:00Z');
const READER = { viewer: 'owner', instanceId: 'i1' };

function make(seq, id, body, over = {}) {
  return {
    seq, id, turn_id: 't', type: 'see', action: 'see', ts: T0, recorded_at: T0,
    body, refs: [], tags: [], fidelity: 'original',
    source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null },
    ...over,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const fresh = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-matterlink-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { file, deps: (extra = {}) => ({ file, now: NOW, reader: READER, ...extra }) };
};

test('matterlink：弱线索默认关闭；infer:true 时两条跨天原话唯一待办 → inferred（DSH see 与 QQ utterance 都算）', () => {
  const dsh = [
    make(1, 'mon', '周四陪我妈去复查，得等报告', { ts: T0 }),
    make(2, 'tue', '改到下周了', { ts: T1 }),
  ];
  assert.deepEqual(associateMatterEvents(dsh, { anchorIds: ['mon'] }), { links: [], ambiguous: [], unresolved: [] }, '默认不推断');
  assert.deepEqual(associateMatterEvents(dsh, { anchorIds: ['mon'], infer: true }), {
    links: [{ anchorId: 'mon', eventId: 'tue', strength: 'inferred' }],
    ambiguous: [],
    unresolved: [],
  });
  const qq = [
    make(1, 'q1', '下周三面试，也在等结果', { type: 'utterance', action: 'say', tags: ['inbound'], ts: T0 }),
    make(2, 'q2', '面试改到下周了', { type: 'utterance', action: 'say', tags: ['inbound'], ts: T1 }),
  ];
  const out = associateMatterEvents(qq, { anchorIds: ['q1'], infer: true });
  assert.deepEqual(out.links, [{ anchorId: 'q1', eventId: 'q2', strength: 'inferred' }]);
});

test('matterlink：弱线索必须同一入口；owner DSH see 与 owner QQ utterance 不互相连接', () => {
  const dsh = make(1, 'mon', '周四陪我妈去复查，得等报告', { ts: T0, turn_id: 'capture' });
  const qq = make(2, 'tue', '改到下周了', { ts: T1, turn_id: 'inbound', type: 'utterance', action: 'say', tags: ['inbound', 'channel:qq', 'account:acc'] });
  const cross = associateMatterEvents([dsh, qq], { anchorIds: ['mon'], infer: true });
  assert.deepEqual(cross.links, [], '跨入口同 owner 不推断');
  assert.deepEqual(cross.ambiguous, []);
  assert.deepEqual(cross.unresolved, [{ eventId: 'tue', reason: 'entry-mismatch' }]);
  const qqPrev = make(0, 'q0', '下周三面试，也在等结果', { ts: T0, turn_id: 'inbound', type: 'utterance', action: 'say', tags: ['inbound', 'channel:qq', 'account:acc'] });
  assert.deepEqual(associateMatterEvents([qqPrev, qq], { anchorIds: ['q0'], infer: true }).links, [
    { anchorId: 'q0', eventId: 'tue', strength: 'inferred' },
  ], '同一 QQ 入口/账号仍可推断');
});

test('matterlink：明确 refs 优先于弱线索，且不会被拉到另一件相似待办', () => {
  const events = [
    make(1, 'mon', '周四陪我妈去复查，得等报告', { ts: T0 }),
    make(2, 'interview', '下周三面试，也在等结果', { ts: T0 }),
    make(3, 'tue', '改到下周了', { refs: ['mon'], ts: T1 }),
  ];
  const toReview = associateMatterEvents(events, { anchorIds: ['mon'] });
  assert.deepEqual(toReview.links, [{ anchorId: 'mon', eventId: 'tue', strength: 'explicit' }]);
  assert.deepEqual(toReview.ambiguous, []);
  const toInterview = associateMatterEvents(events, { anchorIds: ['interview'] });
  assert.deepEqual(toInterview.links, [], '已有明确引用的后话不得再弱归到另一件事');
  assert.deepEqual(toInterview.ambiguous, []);
  // 正文提到复查但 refs 明确指向面试：显式引用优先，不能按词面硬改挂到复查。
  const swapped = events.map((e) => (e.id === 'tue' ? { ...e, body: '复查改到下周了', refs: ['interview'] } : e));
  assert.deepEqual(associateMatterEvents(swapped, { anchorIds: ['mon'] }).links, []);
  assert.deepEqual(associateMatterEvents(swapped, { anchorIds: ['interview'] }).links, [
    { anchorId: 'interview', eventId: 'tue', strength: 'explicit' },
  ]);
});

test('matterlink：两个相似待办都像能改期 → ambiguous 保留候选，不硬合并', () => {
  const events = [
    make(1, 'mon', '周四陪我妈去复查，得等报告', { ts: T0 }),
    make(2, 'interview', '下周三面试，也在等结果', { ts: T0 }),
    make(3, 'tue', '改到下周了', { ts: T1 }),
  ];
  for (const anchorId of ['mon', 'interview']) {
    const out = associateMatterEvents(events, { anchorIds: [anchorId], infer: true });
    assert.deepEqual(out.links, [], '歧义时不得生成单一关联');
    assert.deepEqual(out.ambiguous, [{ eventId: 'tue', candidateIds: ['mon', 'interview'] }]);
  }
  const noInfer = associateMatterEvents(events, { anchorIds: ['mon'], infer: false });
  assert.deepEqual(noInfer.links, []);
  assert.deepEqual(noInfer.ambiguous, [], 'infer:false 关掉弱线索诊断，显式引用仍保留');
});

test('matterlink：同 episode 是显式关联，无需改期词；重建结果稳定且不改入参', () => {
  const events = [
    make(1, 'split', '', { type: 'episode-split', action: 'do', body: '复查这段', source: { kind: 'system', person_id: null } }),
    make(2, 'a', '周四陪我妈去复查', { ts: T0 }),
    make(3, 'b', '就那件事，换时间了', { ts: T1 }),
  ];
  const frozen = deepFreeze(events);
  const before = JSON.stringify(frozen);
  const first = associateMatterEvents(frozen, { anchorIds: ['a'] });
  const second = associateMatterEvents(frozen, { anchorIds: ['a'] });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(frozen), before, '不改入参');
  assert.deepEqual(first.links, [{ anchorId: 'a', eventId: 'b', strength: 'episode' }]);
  assert.deepEqual(first.ambiguous, []);
  const shuffled = [events[2], events[1], events[0]];
  assert.deepEqual(associateMatterEvents(shuffled, { anchorIds: ['a'] }), first, '乱序输入重建结果一致');
});

test('matterlink：没有线索/不同受众/超出窗口/被删除的事件都不硬连；坏输入不抛', () => {
  const base = [
    make(1, 'mon', '周四陪我妈去复查，得等报告', { ts: T0 }),
    make(2, 'tue', '改到下周了', { ts: T1 }),
  ];
  assert.deepEqual(associateMatterEvents(base, { anchorIds: ['mon'], infer: false }).links, []);
  assert.deepEqual(associateMatterEvents([base[0]], { anchorIds: ['mon'], infer: true }).links, [], '没有后话就没有关联');
  const group = [base[0], { ...base[1], audience: { kind: 'group', id: 'g1' } }];
  assert.deepEqual(associateMatterEvents(group, { anchorIds: ['mon'], infer: true }).links, [], '不跨受众连');
  const old = [base[0], { ...base[1], ts: '2027-02-01T10:00:00.000Z' }];
  assert.deepEqual(associateMatterEvents(old, { anchorIds: ['mon'], infer: true }).links, [], '超出时间窗口不连');
  assert.ok(MATTER_WINDOW_MS > 0);
  const deleted = [...base, make(3, 'del', '', { type: 'deleted', action: 'do', body: '删', refs: ['tue'], source: { kind: 'system', person_id: null } })];
  assert.deepEqual(associateMatterEvents(deleted, { anchorIds: ['mon'], infer: true }).links, [], '被 deleted 引用的事件不能经关联复活');
  const noCue = [base[0], make(2, 'tue', '今天天气不错', { ts: T1 })];
  assert.deepEqual(associateMatterEvents(noCue, { anchorIds: ['mon'], infer: true }).links, []);
  for (const bad of [null, undefined, 'x', 42, {}, [null, 1, 'x', []]]) {
    assert.deepEqual(associateMatterEvents(bad, { anchorIds: ['mon'] }), { links: [], ambiguous: [], unresolved: [] });
  }
  assert.deepEqual(associateMatterEvents(base, null).links, [], 'options 缺省按 infer:false');
  assert.deepEqual(associateMatterEvents(base, { infer: true }).links, [{ anchorId: 'mon', eventId: 'tue', strength: 'inferred' }]);
  assert.deepEqual(associateMatterEvents([make(1, 'tue', '改到下周了')], { infer: true }), {
    links: [], ambiguous: [], unresolved: [{ eventId: 'tue', reason: 'no-candidate' }],
  }, 'unresolved 只作诊断，不补 link');
});

test('recall 接线：查「复查」带回跨天后话并标未确认；旧的无关联召回原样', (t) => {
  const { file, deps } = fresh(t);
  // D-2026-12-30-043：capture 不再当房间，这里补 session: 标签继续覆盖同房弱线索 opt-in；断言不变。
  const mon = observe({ file, from: { kind: 'owner', person_id: null }, body: '周四陪我妈去复查，得等报告', tags: ['session:room-recall'], now: () => new Date(T0) });
  const tue = observe({ file, from: { kind: 'owner', person_id: null }, body: '改到下周了', tags: ['session:room-recall'], now: () => new Date(T1) });
  const r = perchRecall({ query: '复查' }, deps());
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.id), [mon.id], '普通 recall 默认不注入 inferred');
  assert.ok(!r.items.some((i) => i.text.includes('改到下周了')));
  const opted = perchRecall({ query: '复查', matterInfer: true }, deps());
  assert.deepEqual(opted.items.map((i) => i.id), [mon.id, tue.id]);
  assert.equal(r.items[0].text, '周四陪我妈去复查，得等报告');
  assert.equal(opted.items[1].text, `（可能接着 ${mon.id} 说的，尚未确认）改到下周了`);
  assert.ok(opted.items.every((i) => i.citable === true && i.truncated === false));
});

test('recall 接线：显式引用后话可补入；两个相似待办时歧义后话不硬挂到命中的那件', (t) => {
  const { file, deps } = fresh(t);
  const mon = observe({ file, from: { kind: 'owner', person_id: null }, body: '周四陪我妈去复查，得等报告', now: () => new Date(T0) });
  const explicit = observe({ file, from: { kind: 'owner', person_id: null }, body: '就那件事', refs: [mon.id], now: () => new Date(T1) });
  const r = perchRecall({ query: '复查' }, deps());
  assert.deepEqual(r.items.map((i) => i.id), [mon.id, explicit.id]);
  assert.equal(r.items[1].text, `（与 ${mon.id} 有明确关联）就那件事`);

  const f2 = fresh(t);
  // D-2026-12-30-043：补 session: 标签保留同房歧义覆盖；先前的显式引用部分保持无标签，继续覆盖显式 refs 不受房间缺失阻断。
  const a = observe({ file: f2.file, from: { kind: 'owner', person_id: null }, body: '周四陪我妈去复查，得等报告', tags: ['session:room-amb'], now: () => new Date(T0) });
  const b = observe({ file: f2.file, from: { kind: 'owner', person_id: null }, body: '下周三面试，也在等结果', tags: ['session:room-amb'], now: () => new Date(T0) });
  const c = observe({ file: f2.file, from: { kind: 'owner', person_id: null }, body: '改到下周了', tags: ['session:room-amb'], now: () => new Date(T1) });
  const amb = perchRecall({ query: '复查' }, f2.deps());
  assert.deepEqual(amb.items.map((i) => i.id), [a.id], '两个待办时不把改期后话硬挂到复查');
  assert.ok(!amb.items.some((i) => i.text.includes('改到下周了')));
  const ambInfer = perchRecall({ query: '复查', matterInfer: true }, f2.deps());
  assert.deepEqual(ambInfer.items.map((i) => i.id), [a.id], '即使 opt-in，ambiguous 也只作诊断不补正文');
  assert.ok(!ambInfer.items.some((i) => i.text.includes('改到下周了')));
  assert.ok(b.id && c.id);
});

test('recall 接线：旧行为不回归（无后话时原样返回，kind 过滤/预算不受关联影响）', (t) => {
  const { file, deps } = fresh(t);
  const one = observe({ file, from: { kind: 'owner', person_id: null }, body: '湖边复查', now: () => new Date(T0) });
  const r = perchRecall({ query: '湖边复查' }, deps());
  assert.deepEqual(r, { ok: true, items: [{ id: one.id, text: '湖边复查', truncated: false, citable: true }] });
  const r2 = perchRecall({ query: '复查', kind: 'judgment' }, deps());
  assert.deepEqual(r2, { ok: true, items: [] });
});
