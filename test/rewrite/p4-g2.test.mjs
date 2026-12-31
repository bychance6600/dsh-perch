// T-122 · P4-G2：事项关联的确定与歧义（合成临时账本；不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { associateMatterEvents } from '../../src/matterlink.js';
import { observe, startEpisode } from '../../src/capture.js';
import { perchRecall } from '../../src/toolnotes.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { dshMessageOf, recordDshMessage } from '../../src/dshcapture.js';

const T0 = '2026-12-14T10:00:00.000Z';
const T1 = '2026-12-15T10:00:00.000Z';
const NOW = () => new Date('2026-12-16T12:00:00Z');
const READER = { viewer: 'owner', instanceId: 'i1' };
const OWNER = { kind: 'owner', person_id: null };
const userEv = (body, seq, when) => ({ type: 'user/message', seq, time: Date.parse(when), data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: body }] } });

const fresh = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4g2-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const file = join(dir, 'events.jsonl');
  return { file, deps: (extra = {}) => ({ file, now: NOW, reader: READER, ...extra }) };
};

// 合成账本事件（可控制 turn_id/tags/audience）与片段边界。
const raw = (seq, id, body, over = {}) => ({
  seq, id, turn_id: 'room-x', type: 'see', action: 'see', ts: T0, recorded_at: T0,
  body, refs: [], tags: [], fidelity: 'original',
  source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null },
  taint: null, taint_refs: [], ...over,
});
const split = (seq = 1) => ({
  seq, id: `split-${seq}`, turn_id: 'sys', type: 'episode-split', action: 'do', ts: T0, recorded_at: T0,
  body: '合成片段', refs: [], tags: [], fidelity: 'original',
  source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null },
  taint: null, taint_refs: [],
});

test('AC1/G2 反例：同片段复查/面试/改期查复查，另两句只作邻近背景、不标有明确关联、不合并；显式引用（含沿链）保持', (t) => {
  const { file, deps } = fresh(t);
  startEpisode({ file, name: '周末', now: NOW });
  const ROOM = ['session:room-episode'];
  const a = observe({ file, from: OWNER, body: '周四复查', tags: ROOM, now: () => new Date(T0) });
  const b = observe({ file, from: OWNER, body: '明天面试', tags: ROOM, now: () => new Date(Date.parse(T0) + 1000) });
  const c = observe({ file, from: OWNER, body: '改到下周了', tags: ROOM, now: () => new Date(T1) });
  const r = perchRecall({ query: '复查' }, deps());
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.id).sort(), [a.id, b.id, c.id].sort(), '同片段成员仍可作为邻近背景被翻到');
  const texts = new Map(r.items.map((i) => [i.id, i.text]));
  assert.equal(texts.get(a.id), '周四复查');
  for (const id of [b.id, c.id]) {
    const text = texts.get(id);
    assert.equal(text.includes('有明确关联'), false, `片段成员不得共用确认文案: ${text}`);
    assert.ok(text.includes('邻近背景') && text.includes('尚未确认'), `片段成员应标为邻近背景/未确认: ${text}`);
  }
  assert.ok(texts.get(b.id).endsWith('明天面试') && texts.get(c.id).endsWith('改到下周了'), '各自保留原事，不合并正文');
  assert.equal(texts.get(b.id).includes('周四复查') || texts.get(b.id).includes('改到下周了'), false);
  assert.equal(texts.get(c.id).includes('周四复查') || texts.get(c.id).includes('明天面试'), false);
  // 显式引用：直接指向 + 沿链（a <- d <- e）都保持明确关联
  const d = observe({ file, from: OWNER, body: '结果出来了', refs: [a.id], tags: ROOM, now: () => new Date('2026-12-15T09:00:00Z') });
  const e = observe({ file, from: OWNER, body: '把报告发给妈妈', refs: [d.id], tags: ROOM, now: () => new Date('2026-12-15T09:30:00Z') });
  const r2 = perchRecall({ query: '周四' }, deps());
  const texts2 = new Map(r2.items.map((i) => [i.id, i.text]));
  assert.ok(texts2.get(d.id)?.includes(`与 ${a.id} 有明确关联`), `直接显式引用仍明确: ${texts2.get(d.id)}`);
  assert.ok(texts2.get(e.id)?.includes(`与 ${a.id} 有明确关联`), `显式引用沿链仍明确: ${texts2.get(e.id)}`);
  for (const id of [b.id, c.id]) {
    assert.equal(texts2.get(id).includes('有明确关联'), false, `片段成员在显式链存在时也不得标明确: ${texts2.get(id)}`);
  }
  const chain = associateMatterEvents(readEvents(file), { anchorIds: [a.id] });
  const explicitTargets = chain.links.filter((l) => l.anchorId === a.id && l.strength === 'explicit').map((l) => l.eventId).sort();
  assert.deepEqual(explicitTargets, [d.id, e.id].sort(), '沿链显式引用进入 explicit 关联');
  // 同时引用两件不同事项的汇总不把两件沿链合并成同一明确关联
  const multi = [
    split(1),
    raw(2, 'x', '周四复查', {}),
    raw(3, 'y', '下周三面试', {}),
    raw(4, 'z', '两件事我都记下了', { refs: ['x', 'y'], ts: T1 }),
  ];
  const merged = associateMatterEvents(multi, { anchorIds: ['x'] });
  assert.equal(merged.links.some((l) => l.strength === 'explicit' && l.anchorId === 'x' && l.eventId === 'y'), false, '多 ref 汇总不合并两件事');
});

test('AC2 歧义：同片段两件可能事项不绑定；澄清后只接对一件；无交叉 refs 不进入确定关联', (t) => {
  const { file, deps } = fresh(t);
  startEpisode({ file, name: '周末', now: NOW });
  const ROOM = ['session:room-ambiguity'];
  const a = observe({ file, from: OWNER, body: '周四复查', tags: ROOM, now: () => new Date(T0) });
  const b = observe({ file, from: OWNER, body: '下周三面试', tags: ROOM, now: () => new Date(Date.parse(T0) + 1000) });
  const c = observe({ file, from: OWNER, body: '改到下周了', tags: ROOM, now: () => new Date(T1) });
  const out = associateMatterEvents(readEvents(file), { anchorIds: [a.id] });
  assert.ok(out.links.length > 0);
  assert.ok(out.links.every((l) => l.strength === 'episode' && l.anchorId === a.id), '无交叉 refs 时只有片段背景，不产生确定关联');
  assert.equal(out.ambiguous.length, 0);
  const r = perchRecall({ query: '复查' }, deps());
  assert.deepEqual(r.items.map((i) => i.id).sort(), [a.id, b.id, c.id].sort());
  for (const it of r.items) {
    if (it.id === a.id) continue;
    assert.equal(it.text.includes('有明确关联'), false, `片段不得被说成明确关联: ${it.text}`);
    assert.ok(it.text.includes('邻近背景') && it.text.includes('尚未确认'), `片段只作未确认背景: ${it.text}`);
  }
  // 澄清只指回复查：d refs [a]
  const d = observe({ file, from: OWNER, body: '复查改到本周五了', refs: [a.id], tags: ROOM, now: () => new Date('2026-12-15T11:00:00Z') });
  const out2 = associateMatterEvents(readEvents(file), { anchorIds: [a.id, d.id] });
  const explicit2 = out2.links.filter((l) => l.strength === 'explicit').map((l) => `${l.anchorId}>${l.eventId}`).sort();
  assert.deepEqual(explicit2, [`${a.id}>${d.id}`, `${d.id}>${a.id}`].sort(), '澄清只把复查与后话显式连起来');
  assert.equal(out2.links.some((l) => l.strength === 'explicit' && ([b.id, c.id].includes(l.eventId) || [b.id, c.id].includes(l.anchorId))), false, '面试/改期不因澄清变成确定关联');
  const r2 = perchRecall({ query: '周四' }, deps());
  const texts2 = new Map(r2.items.map((i) => [i.id, i.text]));
  assert.ok(texts2.get(d.id)?.includes(`与 ${a.id} 有明确关联`), `澄清后只接对复查: ${texts2.get(d.id)}`);
  for (const id of [b.id, c.id]) {
    assert.equal(texts2.get(id).includes('有明确关联'), false, `澄清后其余事项仍只作背景: ${texts2.get(id)}`);
  }
  // 问面试：澄清后的复查说明不得被明确挂到面试上
  const r3 = perchRecall({ query: '面试' }, deps());
  assert.ok(r3.items.some((i) => i.id === b.id));
  assert.ok(r3.items.every((i) => !i.text.includes('有明确关联')), '澄清只接复查，不接面试');
});

test('AC3 缺可信房间标识：片段与弱推断都停、显式引用保留；不同房间/会话不互绑；无权房间不泄露', (t) => {
  const noRoom = [
    split(1),
    raw(2, 'a', '周四复查', { turn_id: '', tags: [] }),
    raw(3, 'b', '改到下周了', { turn_id: '', tags: [], ts: T1 }),
  ];
  assert.deepEqual(associateMatterEvents(noRoom, { anchorIds: ['a'] }), { links: [], ambiguous: [], unresolved: [] }, '缺可信房间标识不展开片段');
  const inf = associateMatterEvents(noRoom, { anchorIds: ['a'], infer: true });
  assert.deepEqual(inf.links, [], '缺可信房间标识也不做弱推断');
  const withRef = [...noRoom, raw(4, 'c', '复查结果出来了', { turn_id: '', tags: [], refs: ['a'], ts: T1 })];
  assert.deepEqual(associateMatterEvents(withRef, { anchorIds: ['a'] }).links, [{ anchorId: 'a', eventId: 'c', strength: 'explicit' }], '显式引用不受缺房间标识阻断');
  // 账本路径：缺房间标识时同片段后话不进 recall
  const one = fresh(t);
  const l1 = openLedger({ file: one.file });
  l1.append(split(1));
  l1.append(raw(2, 'a', '周四复查', { turn_id: '', tags: [] }));
  l1.append(raw(3, 'b', '改到下周了', { turn_id: '', tags: [], ts: T1 }));
  assert.deepEqual(perchRecall({ query: '复查' }, one.deps()).items.map((i) => i.id), ['a'], '缺房间标识时不补同片段后话');
  // 不同房间（turn_id）：同片段不互绑；不同会话标签亦不互绑
  const two = fresh(t);
  const l2 = openLedger({ file: two.file });
  l2.append(split(1));
  l2.append(raw(2, 'a', '周四复查', { turn_id: 'room-A' }));
  l2.append(raw(3, 'b', '改到下周了', { turn_id: 'room-B', ts: T1 }));
  assert.deepEqual(perchRecall({ query: '复查' }, two.deps()).items.map((i) => i.id), ['a'], '不同房间同片段不互绑');
  assert.equal(associateMatterEvents(readEvents(two.file), { anchorIds: ['a'] }).links.some((l) => l.strength === 'episode'), false);
  const tagged = [
    split(1),
    raw(2, 'sa', '周四复查', { turn_id: '', tags: ['session:s1'] }),
    raw(3, 'sb', '改到下周了', { turn_id: '', tags: ['session:s2'], ts: T1 }),
  ];
  assert.equal(associateMatterEvents(tagged, { anchorIds: ['sa'] }).links.some((l) => l.strength === 'episode'), false, '不同 session 标签不互绑');
  // 无权房间：guest 只见 public，不见同片段 owner 房间后话；owner 能见但只作背景
  const three = fresh(t);
  startEpisode({ file: three.file, name: '周末', now: NOW });
  const pub = observe({ file: three.file, from: OWNER, body: '周四复查', audience: { kind: 'public', id: null }, tags: ['session:room-cross'], now: () => new Date(T0) });
  const priv = observe({ file: three.file, from: OWNER, body: '改到下周了', audience: { kind: 'owner', id: null }, tags: ['session:room-cross'], now: () => new Date(T1) });
  const guest = perchRecall({ query: '复查' }, three.deps({ reader: { viewer: 'guest', instanceId: 'i1' } }));
  assert.deepEqual(guest.items.map((i) => i.id), [pub.id], '无权房间不泄露另一事');
  assert.equal(guest.items.some((i) => i.text.includes('改到下周了') || i.text.includes(priv.id)), false);
  // 跨受众（public 与 owner）即使同片段也不互相绑定；owner 查自己的私事后话不把公开事当明确关联
  const owner = perchRecall({ query: '复查' }, three.deps());
  assert.equal(owner.items.some((i) => i.id === priv.id), false, '跨受众同片段不互绑（保守）');
});

test('AC3 matterInfer 默认关闭、工具参数表不开放；同房间弱线索仅内部 opt-in；缺房间即使 opt-in 也不推断', (t) => {
  const recallDef = TOOL_DEFINITIONS.find((d) => d.name === 'perch_recall');
  assert.ok(recallDef);
  assert.equal(Object.hasOwn(recallDef.parameters.properties, 'matterInfer'), false, '工具参数表不开放 matterInfer');
  assert.equal(recallDef.description.includes('matterInfer'), false);
  const one = fresh(t);
  const l1 = openLedger({ file: one.file });
  l1.append(raw(1, 'a', '周四复查，得等报告', {}));
  l1.append(raw(2, 'b', '改到下周了', { ts: T1 }));
  assert.deepEqual(perchRecall({ query: '复查' }, one.deps()).items.map((i) => i.id), ['a'], '默认不注入弱线索推断');
  const opt = perchRecall({ query: '复查', matterInfer: true }, one.deps());
  assert.deepEqual(opt.items.map((i) => i.id), ['a', 'b']);
  assert.ok(opt.items[1].text.startsWith('（可能接着 a 说的，尚未确认）'), '内部 opt-in 仍按未确认呈现');
  // 工具路径（宿主带 callId/toolUseId）剥离 matterInfer：额外传 true 也不能开启弱推断
  const toolPath = perchRecall({ query: '复查', matterInfer: true }, one.deps({ toolUseId: 'call-tool-1' }));
  assert.deepEqual(toolPath.items.map((i) => i.id), ['a'], '工具路径剥离 matterInfer，不能开启弱推断');
  const two = fresh(t);
  const l2 = openLedger({ file: two.file });
  l2.append(raw(1, 'a', '周四复查，得等报告', { turn_id: '', tags: [] }));
  l2.append(raw(2, 'b', '改到下周了', { turn_id: '', tags: [], ts: T1 }));
  assert.deepEqual(perchRecall({ query: '复查', matterInfer: true }, two.deps()).items.map((i) => i.id), ['a'], '缺房间标识时即使 opt-in 也不推断');
});

test('AC3 两个并发 DSH 会话仅 turn_id=capture、无 session 标签：不跨会话展开片段/弱推断，显式 refs 仍放行', (t) => {
  const { file, deps } = fresh(t);
  startEpisode({ file, name: '周末', now: NOW });
  const seen = new Set();
  const mA = dshMessageOf({ id: 'dsh-session-A' }, userEv('周四复查', 1, T0));
  const mB = dshMessageOf({ id: 'dsh-session-B' }, userEv('改到下周了', 2, T1));
  const wA = recordDshMessage({ file, message: mA, seen });
  const wB = recordDshMessage({ file, message: mB, seen });
  const evs = readEvents(file);
  const a = evs.find((e) => e.id === wA.id);
  const b = evs.find((e) => e.id === wB.id);
  assert.equal(a.turn_id, 'capture'); assert.equal(b.turn_id, 'capture');
  assert.deepEqual(a.tags, []); assert.deepEqual(b.tags, []);
  assert.equal(a.source.kind, 'owner'); assert.equal(b.source.kind, 'owner');
  const out = associateMatterEvents(evs, { anchorIds: [a.id] });
  assert.equal(out.links.some((l) => l.anchorId === a.id && l.eventId === b.id), false, 'capture 不是可信房间标识，不展开片段');
  const inf = associateMatterEvents(evs, { anchorIds: [a.id], infer: true });
  assert.equal(inf.links.some((l) => l.strength === 'inferred'), false, 'capture 下也不做弱推断');
  const r = perchRecall({ query: '复查' }, deps());
  assert.deepEqual(r.items.map((i) => i.id), [a.id], '默认 recall 不把另一 DSH 会话的话带入');
  assert.equal(r.items.some((i) => i.text.includes('改到下周了')), false);
  // 显式 refs 仍放行：后话明确点回 A 时可补入
  const e = observe({ file, from: OWNER, body: '结果出来了', refs: [a.id], now: () => new Date('2026-12-15T09:00:00Z') });
  const r2 = perchRecall({ query: '周四' }, deps());
  const eItem = r2.items.find((i) => i.id === e.id);
  assert.ok(eItem?.text.includes(`与 ${a.id} 有明确关联`), `显式 refs 不受房间缺失阻断: ${eItem?.text}`);
});

test('AC3 普通 observe（ev-<uuid>、capture、无标签）也停片段/弱推断；显式 refs 仍明确；带 session 标签才恢复同房片段', (t) => {
  const { file, deps } = fresh(t);
  startEpisode({ file, name: '周末', now: NOW });
  const a = observe({ file, from: OWNER, body: '周四复查，得等报告', now: () => new Date(T0) });
  const b = observe({ file, from: OWNER, body: '改到下周了', now: () => new Date(Date.parse(T0) + 1000) });
  assert.equal(a.turn_id, 'capture');
  assert.match(a.id, /^ev-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  assert.deepEqual(a.tags, []);
  const evs = readEvents(file);
  const out = associateMatterEvents(evs, { anchorIds: [a.id] });
  assert.equal(out.links.some((l) => l.anchorId === a.id && l.eventId === b.id), false, 'observe 无标签 capture 不展开片段');
  const inf = associateMatterEvents(evs, { anchorIds: [a.id], infer: true });
  assert.equal(inf.links.some((l) => l.strength === 'inferred'), false, 'observe 无标签 capture 不做弱推断');
  const r = perchRecall({ query: '复查' }, deps());
  assert.deepEqual(r.items.map((i) => i.id), [a.id], '默认 recall 不带入无标签 observe 后话');
  const e = observe({ file, from: OWNER, body: '结果出来了', refs: [a.id], now: () => new Date('2026-12-15T09:00:00Z') });
  const r2 = perchRecall({ query: '周四' }, deps());
  const eItem = r2.items.find((i) => i.id === e.id);
  assert.ok(eItem?.text.includes(`与 ${a.id} 有明确关联`), `显式 refs 不受无标签阻断: ${eItem?.text}`);
  // 同一 session 标签：同房 episode 仍作邻近背景
  const f2 = fresh(t);
  startEpisode({ file: f2.file, name: '周末二', now: NOW });
  const x = observe({ file: f2.file, from: OWNER, body: '周四复查', tags: ['session:room-tagged'], now: () => new Date(T0) });
  const y = observe({ file: f2.file, from: OWNER, body: '改到下周了', tags: ['session:room-tagged'], now: () => new Date(T1) });
  const out2 = associateMatterEvents(readEvents(f2.file), { anchorIds: [x.id] });
  assert.ok(out2.links.some((l) => l.anchorId === x.id && l.eventId === y.id && l.strength === 'episode'), '带 session 标签同房 episode 仍关联');
  const r3 = perchRecall({ query: '复查' }, f2.deps());
  const yItem = r3.items.find((i) => i.id === y.id);
  assert.ok(yItem?.text.includes('邻近背景') && yItem.text.includes('尚未确认'), `带标签同房只作邻近背景: ${yItem?.text}`);
});
