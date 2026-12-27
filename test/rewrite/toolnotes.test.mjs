import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { herSpeak, isDiary, observe, startEpisode, writeDiary, writeNote } from '../../src/capture.js';
import { writeReflection, writeReplay } from '../../src/reflect-entry.js';
import { tombstoneEvent } from '../../tools/offline/amend.js';
import { TOOL_WHY, RECALL_KINDS, RECALL_KIND_MAP, RECALL_LIMIT_DEFAULT, RECALL_LIMIT_MAX, RECALL_MAX_CHARS, TEXT_MAX, perchDiary, perchRecall, perchReflect, perchRemember, perchReplay } from '../../src/toolnotes.js';

const NOW = () => new Date('2026-12-16T12:00:00Z');
const READER = { viewer: 'owner', instanceId: 'i1' };
const fresh = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-toolnotes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { file, deps: (extra = {}) => ({ file, now: NOW, reader: READER, ...extra }) };
};
const why = (r, w) => { assert.equal(r.ok, false); assert.equal(r.why, w); assert.equal(typeof r.message, 'string'); };
const evs = (file) => readEvents(file);
const observeOne = (file, body) => observe({ file, from: { kind: 'world', person_id: null }, body, now: NOW });

test('remember：成功/确定性 id/字段组合/引用校验', (t) => {
  const { file, deps } = fresh(t);
  const see = observeOne(file, '湖边起风'); const utt = herSpeak({ file, body: '湖边说了一句', now: NOW });
  const j = writeNote({ file, kind: 'judgment', body: '湖边的风', now: NOW });
  const diary = writeDiary({ file, body: '湖边日记', now: NOW });
  assert.deepEqual(perchRemember({ text: '我想了想', kind: 'judgment', stance: 'hold' }, deps({ toolUseId: 'tu1' })), { ok: true, written: true, eventId: 'tu1:result' });
  const e = evs(file).at(-1);
  assert.equal(e.type, 'judgment'); assert.equal(e.id, 'tu1:result'); assert.ok(e.tags.includes('stance:hold'));
  assert.equal(perchRemember({ text: '我改口', kind: 'revise', verdict: 'refuted', refs: [j.id] }, deps({ toolUseId: 'tu2' })).ok, true);
  why(perchRemember({ text: '我改口', kind: 'revise', refs: [j.id] }, deps()), 'bad-args');
  why(perchRemember({ text: '我改口', kind: 'revise', verdict: 'refuted', refs: [utt.id] }, deps()), 'bad-refs');
  why(perchRemember({ text: '我会这样', kind: 'self' }, deps()), 'bad-args');
  assert.equal(perchRemember({ text: '我会这样', kind: 'self', refs: [j.id] }, deps({ toolUseId: 'tu3' })).ok, true);
  const selfE = evs(file).at(-1);
  assert.equal(selfE.type, 'think'); assert.ok(selfE.tags.includes('self-statement') && selfE.source.kind === 'her');
  why(perchRemember({ text: '判断', kind: 'judgment', evidence_refs: [diary.id] }, deps()), 'bad-refs');
  why(perchRemember({ text: '判断', kind: 'judgment', evidence_refs: [see.id], counterevidence_refs: [see.id] }, deps()), 'bad-args');
  why(perchRemember({ text: '判断', kind: 'judgment', refs: ['nope'] }, deps()), 'bad-refs');
  const target = writeNote({ file, kind: 'judgment', body: '将被删', now: NOW });
  tombstoneEvent({ file, targetSeq: target.seq, reason: '删', by: 'owner', confirm: true, now: NOW });
  why(perchRemember({ text: '判断', kind: 'judgment', refs: [target.id] }, deps()), 'bad-refs');
  assert.equal(perchRemember({ text: '判断', kind: 'judgment', refs: [j.id, j.id], stance: 'hold' }, deps({ toolUseId: 'tu4' })).ok, true);
  assert.deepEqual(evs(file).at(-1).refs, [j.id]);
  why(perchRemember({ text: '不', kind: 'refusal', unsure: true }, deps()), 'bad-args');
  why(perchRemember({ text: '', kind: 'judgment' }, deps()), 'bad-args');
  why(perchRemember({ text: 'a'.repeat(2001), kind: 'refusal' }, deps()), 'bad-args');
  why(perchRemember({ text: '不', kind: 'refusal', refs: Array.from({ length: 21 }, (_, i) => `e${i}`) }, deps()), 'bad-args');
  why(perchRemember({ text: '不', kind: 'refusal', refs: [1] }, deps()), 'bad-args');
  why(perchRemember({ text: '补记', kind: 'judgment', happened_at: '2026-12-16T12:00:01Z' }, deps()), 'bad-args');
  startEpisode({ file, name: '第二幕', now: NOW });
  const later = deps({ now: () => new Date('2026-12-16T13:00:00Z') });
  why(perchRemember({ text: '补记', kind: 'judgment', happened_at: '2026-12-16T11:00:00Z' }, later), 'bad-args');
  assert.equal(perchRemember({ text: '补记', kind: 'judgment', happened_at: '2026-12-16T12:30:00Z' }, { ...later, toolUseId: 'tu5' }).ok, true);
  why(perchRemember({ text: 'x', kind: 'judgment' }, { file, now: NOW, reader: { viewer: 'boss', instanceId: 'i1' } }), 'denied');
  why(perchRemember({ text: 'x', kind: 'judgment' }, { file, now: NOW, reader: { viewer: 'owner', instanceId: ' ' } }), 'denied');
  why(perchRemember({ text: 'x', kind: 'judgment' }, { file, now: NOW, reader: null }), 'denied');
  why(perchRemember({ text: 'x', kind: 'judgment' }, { now: NOW, reader: READER }), 'internal');
  why(perchRemember({ text: 'x', kind: 'judgment' }, null), 'denied');
});

test('remember：evidence/counterevidence 落盘读回；成长 kind 目标类型校验（A4）', (t) => {
  const { file, deps } = fresh(t);
  const j1 = writeNote({ file, kind: 'judgment', body: '我喜欢咖啡', stance: 'hold', now: NOW });
  const act = writeNote({ file, kind: 'action-observed', body: '我喝了咖啡', refs: [j1.id], now: NOW });
  const see = observeOne(file, '她说喜欢茶');
  const w = perchRemember({ text: '咖啡我喜欢', kind: 'judgment', stance: 'adopt', evidence_refs: [see.id], counterevidence_refs: [], uncertainty: '有点' }, deps({ toolUseId: 'ev-write' }));
  assert.equal(w.ok, true, JSON.stringify(w));
  const ev = evs(file).find((e) => e.id === 'ev-write:result');
  assert.deepEqual(ev.evidence_refs, [see.id]);
  assert.deepEqual(ev.counterevidence_refs, []);
  assert.ok(ev.tags.includes('uncertainty:有点'));
  // 无效 evidence（diary）拒绝，不落账
  const diary = writeDiary({ file, body: '日记', now: NOW });
  why(perchRemember({ text: 'x', kind: 'judgment', evidence_refs: [diary.id] }, deps()), 'bad-refs');
  // A4：action-observed 至少一条 refs 是 judgment
  why(perchRemember({ text: '做了', kind: 'action-observed', refs: [see.id] }, deps()), 'bad-refs');
  assert.equal(perchRemember({ text: '做了', kind: 'action-observed', refs: [j1.id] }, deps({ toolUseId: 'act-ok' })).ok, true);
  // outcome-observed 至少一条 judgment 或 action-observed
  why(perchRemember({ text: '结果', kind: 'outcome-observed', refs: [see.id] }, deps()), 'bad-refs');
  assert.equal(perchRemember({ text: '结果', kind: 'outcome-observed', refs: [act.id] }, deps({ toolUseId: 'out-ok' })).ok, true);
  // revision / judgment-revised 至少一条 judgment
  why(perchRemember({ text: '改', kind: 'revision', refs: [act.id] }, deps()), 'bad-refs');
  assert.equal(perchRemember({ text: '改', kind: 'revision', refs: [j1.id] }, deps({ toolUseId: 'rev-ok' })).ok, true);
});

test('印象：about 按昵称/群名片/别名/人物 id 解析成 personId，未知或重名拒绝；改口可引用印象；recall(kind=impression) 可查', (t) => {
  const { file, deps } = fresh(t);
  const ledger = openLedger({ file });
  const seed = (id, body, source, extra = {}) => ledger.append({
    id, turn_id: 'seed', type: 'utterance', action: 'say', ts: '2026-12-16T10:00:00.000Z', body, refs: [], tags: [], fidelity: 'original',
    source, audience: { kind: 'public', id: null }, ...extra,
  });
  const saidA = seed('ev-a', '果子说话了', { kind: 'other', person_id: 'qq:1001', nickname: '果子', card: '果子名片' });
  seed('ev-b', '另一个人说话', { kind: 'other', person_id: 'qq:1002', nickname: '别人', card: '别人' });
  seed('ev-alias', JSON.stringify({ alias: '小果', canonical: 'qq:1001' }), { kind: 'system', person_id: null }, { type: 'entity-alias-confirmed', action: null });
  const first = perchRemember({ text: '果子说话很直接', kind: 'impression', about: '果子', refs: [saidA.id] }, deps({ toolUseId: 'imp-name' }));
  assert.equal(first.ok, true, JSON.stringify(first));
  const impEv = evs(file).find((e) => e.id === 'imp-name:result');
  assert.equal(impEv.type, 'think'); assert.equal(impEv.action, 'think');
  assert.deepEqual(impEv.source, { kind: 'her', person_id: 'qq:1001' });
  assert.ok(impEv.tags.includes('impression') && impEv.tags.includes('impression:qq:1001'));
  assert.equal(perchRemember({ text: '按别名写', kind: 'impression', about: '小果', refs: [saidA.id] }, deps({ toolUseId: 'imp-alias' })).ok, true);
  assert.equal(evs(file).find((e) => e.id === 'imp-alias:result').source.person_id, 'qq:1001');
  assert.equal(perchRemember({ text: '按人物 id 写', kind: 'impression', about: 'qq:1001', refs: [saidA.id] }, deps({ toolUseId: 'imp-id' })).ok, true);
  assert.equal(evs(file).find((e) => e.id === 'imp-id:result').source.person_id, 'qq:1001');
  assert.equal(perchRemember({ text: '按名片写关系', kind: 'relation', about: '果子名片', scope: '朋友' }, deps({ toolUseId: 'rel-name' })).ok, true);
  assert.equal(evs(file).find((e) => e.id === 'rel-name:result').source.person_id, 'qq:1001');
  why(perchRemember({ text: '没这个人', kind: 'impression', about: '陌生人', refs: [saidA.id] }, deps({ toolUseId: 'imp-bad' })), 'bad-args');
  seed('ev-c', '同名的人', { kind: 'other', person_id: 'qq:1003', nickname: '果子', card: '果子' });
  why(perchRemember({ text: '重名了', kind: 'impression', about: '果子', refs: [saidA.id] }, deps({ toolUseId: 'imp-amb' })), 'bad-args');
  // 改口：revise 可指回印象（think + impression），旧印象标已改口。
  const rev = perchRemember({ text: '相处久了改观', kind: 'revise', verdict: 'refined', refs: [first.eventId] }, deps({ toolUseId: 'imp-rev' }));
  assert.equal(rev.ok, true, JSON.stringify(rev));
  const recall = perchRecall({ kind: 'impression', query: '果子' }, deps());
  assert.equal(recall.ok, true);
  assert.ok(recall.items.length >= 3);
  for (const it of recall.items) assert.deepEqual(Object.keys(it).sort(), ['citable', 'id', 'text', 'truncated']);
  const oldLine = recall.items.find((x) => x.id === first.eventId);
  assert.ok(oldLine && oldLine.text.includes('对果子') && oldLine.text.includes('已改口') && oldLine.text.includes('果子说话很直接'), oldLine && oldLine.text);
  assert.ok(recall.items.every((x) => !/qq:1001/.test(x.text)));
  const onlyB = perchRecall({ kind: 'impression', query: '别人' }, deps());
  assert.equal(onlyB.ok, true); assert.equal(onlyB.items.length, 0, '没给 qq:1002 写过印象');
  assert.equal(perchRecall({ kind: 'impression' }, deps()).ok, true, 'query 可省略');
});

test('reflect：有料写/无料 written:false/refs 限；replay：写/拒 replay/diary/空 refs', (t) => {
  const { file, deps } = fresh(t);
  const j = writeNote({ file, kind: 'judgment', body: '判断', now: NOW });
  const diary = writeDiary({ file, body: '日记', now: NOW });
  assert.deepEqual(perchReflect({ text: '想想', refs: [j.id] }, deps({ toolUseId: 'tu0' })), { ok: true, written: false });
  why(perchReflect({ text: '想想', refs: [diary.id] }, deps()), 'bad-refs');
  why(perchReflect({ text: '想想', refs: 'x' }, deps()), 'bad-args');
  writeNote({ file, kind: 'revise', body: '改口', refs: [j.id], verdict: 'refuted', now: NOW });
  assert.deepEqual(perchReflect({ text: '想想', refs: [j.id] }, deps({ toolUseId: 'tu1' })), { ok: true, written: true, eventId: 'tu1:result' });
  const refl = evs(file).at(-1);
  assert.ok(refl.tags.includes('reflect') && refl.id === 'tu1:result');
  const f2 = fresh(t);
  const see = observeOne(f2.file, '旧事'); const d2 = writeDiary({ file: f2.file, body: '日记', now: NOW });
  why(perchReplay({ text: '又想起' }, f2.deps()), 'bad-args');
  why(perchReplay({ text: '又想起', refs: [] }, f2.deps()), 'bad-args');
  why(perchReplay({ text: '又想起', refs: [d2.id] }, f2.deps()), 'bad-refs');
  assert.deepEqual(perchReplay({ text: '又想起', refs: [see.id, see.id] }, f2.deps({ toolUseId: 'tu1' })), { ok: true, written: true, eventId: 'tu1:result' });
  const rep = evs(f2.file).at(-1);
  assert.ok(rep.tags.includes('replay') && rep.refs.length === 1);
  why(perchReplay({ text: '又想起', refs: [rep.id] }, f2.deps({ toolUseId: 'tu2' })), 'bad-refs');
  const f3 = fresh(t);
  writeNote({ file: f3.file, kind: 'refusal', body: '不', now: NOW }); observeOne(f3.file, '看到');
  assert.deepEqual(perchReflect({ text: '想想' }, f3.deps()), { ok: true, written: false });
});

test('recall：默认排除 diary/kind 过滤/citable/日期边界/预算/参数', (t) => {
  const { file, deps } = fresh(t);
  const see = observeOne(file, '湖边看见'); const utt = herSpeak({ file, body: '湖边说话', now: NOW });
  const j = writeNote({ file, kind: 'judgment', body: '湖边判断', now: NOW });
  const self = writeNote({ file, kind: 'self', body: '湖边我会这样', refs: [j.id], now: NOW });
  const rev = writeNote({ file, kind: 'revise', body: '湖边改口', refs: [j.id], verdict: 'confirmed', now: NOW });
  const refusal = writeNote({ file, kind: 'refusal', body: '湖边不', now: NOW });
  const reunion = writeNote({ file, kind: 'reunion', body: '湖边重聚', now: NOW });
  const diary = writeDiary({ file, body: '湖边日记', now: NOW });
  const refl = writeReflection({ file, body: '湖边反思', refs: [j.id], tags: ['reflect'], now: NOW });
  const rep = writeReplay({ file, body: '湖边重演', refs: [see.id], tags: ['replay'], now: NOW });
  const all = perchRecall({ query: '湖边' }, deps());
  assert.equal(all.ok, true); assert.equal(all.items.length, 9);
  const ids = all.items.map((i) => i.id);
  assert.ok(!ids.includes(diary.id) && ids.includes(utt.id) && ids.includes(j.id));
  assert.ok(all.items.every((i) => i.ids === undefined && i.citable === true && i.truncated === false && typeof i.text === 'string'));
  const byKind = { see: [see], judgment: [j], self: [self], revise: [rev], refusal: [refusal], reunion: [reunion], reflect: [refl], replay: [rep], diary: [diary] };
  for (const [kind, list] of Object.entries(byKind)) {
    const r = perchRecall({ query: '湖边', kind }, deps());
    assert.deepEqual(new Set(r.items.map((i) => i.id)), new Set(list.map((e) => e.id)), kind);
  }
  const d = perchRecall({ query: '湖边', kind: 'diary' }, deps());
  assert.deepEqual(d.items, [{ id: diary.id, text: '湖边日记', truncated: false, citable: false }]);
  const f2 = fresh(t);
  const mk = (id, body, day) => writeNote({ file: f2.file, id, kind: 'judgment', body, happened_at: `2026-12-${day}T10:00:00Z`, now: NOW });
  for (const [id, day] of [['d1', '09'], ['d2', '10'], ['d3', '15'], ['d4', '16']]) mk(id, `湖边${id}`, day);
  for (const [q, want] of [[{ since: '2026-12-10', until: '2026-12-15' }, ['d2', 'd3']], [{ since: '2026-12-16' }, ['d4']], [{ until: '2026-12-10' }, ['d1', 'd2']]]) assert.deepEqual(new Set(perchRecall({ query: '湖边', ...q }, f2.deps()).items.map((i) => i.id)), new Set(want));
  for (const a of [{ query: '' }, { query: '  ' }, { query: 1 }, { query: '湖边', limit: 0 }, { query: '湖边', limit: 51 }, { query: '湖边', limit: 1.5 }, { query: '湖边', kind: 'x' }, { query: '湖边', since: '2026-02-30' }, { query: '湖边', until: '2026-12-1' }, { query: '湖边', since: '2026-12-16', until: '2026-12-15' }]) why(perchRecall(a, deps()), 'bad-args');
  const f3 = fresh(t);
  for (let i = 1; i <= 4; i += 1) writeNote({ file: f3.file, id: `c${i}`, kind: 'judgment', body: `湖边${'字'.repeat(1497)}${i}`, now: NOW });
  const r = perchRecall({ query: '湖边', limit: 5 }, f3.deps());
  assert.equal(r.items.length, 4);
  assert.deepEqual(r.items.slice(0, 3).map((i) => [i.text.length, i.truncated]), [[1500, false], [1500, false], [1000, true]]);
  assert.equal(r.items.reduce((n, i) => n + (i.text?.length ?? 0), 0), RECALL_MAX_CHARS);
  assert.ok(!('text' in r.items[3]) && r.items[3].truncated === true);
  assert.equal(perchRecall({ query: '湖边', limit: 2 }, f3.deps()).items.length, 2);
  assert.deepEqual(perchRecall({ query: '湖边' }, fresh(t).deps()), { ok: true, items: [] });
});

test('diary：日期/未来/非法/随机 id；失败形状/不抛/常量冻结', (t) => {
  const { file, deps } = fresh(t);
  assert.deepEqual(perchDiary({ text: '今天…', date: '2026-12-15' }, deps({ toolUseId: 'tu1' })), { ok: true, written: true, eventId: 'tu1:result' });
  const e = evs(file).at(-1);
  assert.equal(isDiary(e), true); assert.equal(e.id, 'tu1:result'); assert.equal(e.ts.slice(0, 10), '2026-12-15'); assert.equal(e.recorded_at.slice(0, 10), '2026-12-15');
  why(perchDiary({ text: '今天…', date: '2026-12-17' }, deps()), 'bad-args');
  for (const date of ['2026-02-30', '2026-12-1', '2026-12-16T00:00:00Z', 123]) why(perchDiary({ text: 'x', date }, deps()), 'bad-args');
  for (const text of ['', '   ', 'a'.repeat(2001), 1]) why(perchDiary({ text }, deps()), 'bad-args');
  assert.equal(perchDiary({ text: '今天', date: '2026-12-16' }, deps({ toolUseId: 'tu2' })).ok, true);
  const r2 = perchDiary({ text: '没给日期' }, deps());
  assert.equal(r2.ok, true); assert.match(r2.eventId, /^ev-/);
  for (const fn of [perchRemember, perchReflect, perchReplay, perchRecall, perchDiary]) for (const a of [null, undefined, 'x', 1, []]) why(fn(a, deps()), 'bad-args');
  const weird = { text: 'x', kind: 'judgment' };
  Object.defineProperty(weird, 'refs', { get() { throw new Error('boom'); } });
  const g = perchRemember(weird, deps());
  assert.equal(g.ok, false); assert.ok(g.why === 'bad-args' || g.why === 'internal');
  const f2 = fresh(t); writeFileSync(f2.file, '{"seq":1,"broken"\n', 'utf8');
  for (const [fn, a] of [[perchRecall, { query: 'x' }], [perchRemember, { text: 'x', kind: 'judgment' }], [perchReflect, { text: 'x' }], [perchReplay, { text: 'x', refs: ['a'] }], [perchDiary, { text: 'x' }]]) why(fn(a, f2.deps()), 'internal');
  assert.deepEqual([...TOOL_WHY], ['bad-args', 'bad-refs', 'denied', 'internal']);
  assert.deepEqual([...RECALL_KINDS], ['judgment', 'revise', 'refusal', 'reunion', 'see', 'self', 'diary', 'reflect', 'replay', 'names', 'legacy', 'impression', 'review']);
  assert.ok(Object.isFrozen(TOOL_WHY) && Object.isFrozen(RECALL_KINDS) && Object.isFrozen(RECALL_KIND_MAP));
  assert.deepEqual([RECALL_LIMIT_DEFAULT, RECALL_LIMIT_MAX, RECALL_MAX_CHARS, TEXT_MAX], [10, 50, 4000, 2000]);
  assert.throws(() => TOOL_WHY.push('x'), TypeError);
});

test('补充：derived/非 her revise/guest 不可见拒引；diary 排除独立于 kind；emoji 预算按 UTF-16', (t) => {
  const { file, deps } = fresh(t);
  const raw = (seq, id, type, extra = {}) => JSON.stringify({ seq, id, type, body: 'x', refs: [], tags: [], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...extra }) + '\n';
  appendFileSync(file, raw(1, 'dv', 'derived') + raw(2, 'dvi', 'derived-invalidated') + raw(3, 'sysj', 'judgment', { source: { kind: 'system', person_id: null } }));
  for (const id of ['dv', 'dvi']) why(perchRemember({ text: '判断', kind: 'judgment', refs: [id] }, deps()), 'bad-refs');
  why(perchRemember({ text: '改口', kind: 'revise', verdict: 'confirmed', refs: ['sysj'] }, deps()), 'bad-refs');
  const f2 = fresh(t); const own = writeNote({ file: f2.file, kind: 'judgment', body: '主人事件', now: NOW });
  why(perchRemember({ text: '判断', kind: 'judgment', refs: [own.id] }, f2.deps({ reader: { viewer: 'guest', instanceId: 'g1' } })), 'bad-refs');
  const f3 = fresh(t); appendFileSync(f3.file, raw(1, 'both', 'think', { body: '湖边双标', tags: ['self-statement', 'diary'], action: 'think' }) + raw(2, 'plain', 'think', { body: '湖边自述', tags: ['self-statement'], action: 'think' }));
  assert.deepEqual(perchRecall({ query: '湖边', kind: 'self' }, f3.deps()).items.map((i) => i.id), ['plain']);
  const f4 = fresh(t); for (let i = 0; i < 3; i += 1) writeNote({ file: f4.file, id: `emoji-${i}`, kind: 'judgment', body: `湖边${String.fromCodePoint(0x1F600).repeat(749)}${i}`, now: NOW });
  const r = perchRecall({ query: '湖边', limit: 5 }, f4.deps());
  assert.ok(r.items.length === 3 && r.items.reduce((n, x) => n + (x.text?.length ?? 0), 0) <= 4000 && r.items[2].truncated === true);
});

test('核心199：perchRecall 排除感知事件（host-see/look/notice/notice:*），普通 see 与普通事件照常', (t) => {
  const { file, deps } = fresh(t);
  const note = writeNote({ file, kind: 'judgment', body: '湖边判断', now: NOW });
  const raw = (seq, id, tags) => JSON.stringify({
    seq, id, type: 'see', action: 'see', ts: '2026-12-16T11:00:00.000Z', body: `湖边感知${id}`,
    refs: [], tags, source: { kind: 'world', person_id: null }, audience: { kind: 'owner', id: null },
  }) + '\n';
  const noTags = JSON.stringify({
    seq: 7, id: 'notags', type: 'see', action: 'see', ts: '2026-12-16T11:00:00.000Z', body: '湖边感知notags',
    refs: [], source: { kind: 'world', person_id: null }, audience: { kind: 'owner', id: null },
  }) + '\n';
  appendFileSync(file,
    raw(2, 'hs', ['host-see']) + raw(3, 'lk', ['look']) + raw(4, 'nt', ['notice']) + raw(5, 'nr', ['notice:recall'])
    + raw(6, 'plain', []) + noTags);
  const r = perchRecall({ query: '湖边' }, deps());
  assert.equal(r.ok, true);
  const ids = r.items.map((i) => i.id).sort();
  assert.deepEqual(ids, [note.id, 'notags', 'plain'].sort());
  assert.ok(r.items.every((i) => i.truncated === false));
  assert.deepEqual(perchRecall({ query: '湖边', kind: 'see' }, deps()).items.map((i) => i.id).sort(), ['notags', 'plain']);
  assert.deepEqual(perchRecall({ query: 'hs' }, deps()).items, []);
});
