import test from 'node:test';
import assert from 'node:assert/strict';
import {
  visibleEvents, readOverview, readMemoryStatus, readRevisions, readSources, readAmendmentPath,
} from '../../src/readquery.js';

const TS = '2026-12-15T00:00:00+08:00';
const TS2 = '2026-12-15T01:00:00+08:00';
const NOW = 1000;
const OWNER = { viewer: 'owner', instanceId: 'i1' };
const GUEST = { viewer: 'guest', instanceId: 'i1' };
const grant = (over = {}) => ({ viewer: 'owner', instanceId: 'i1', scopes: ['person:p1'], purpose: '看', expiresAt: NOW + 1000, ...over });
const OPT = { grants: [grant()], now: NOW };
const PUB = { kind: 'public', id: null };
const OWN = { kind: 'owner', id: null };
const P1 = { kind: 'person', id: 'p1' };
const HER = { kind: 'her', person_id: null };

function ev(seq, id, over = {}) {
  return { seq, id, ts: TS, type: 'utterance', action: 'say', body: `body-${id}`, source: HER, audience: PUB, refs: [], tags: [], ...over };
}
const pub = (seq, id, over) => ev(seq, id, over);
const own = (seq, id, over) => ev(seq, id, { audience: OWN, ...over });
const per = (seq, id, over) => ev(seq, id, { audience: P1, source: { kind: 'person', person_id: 'p1' }, ...over });

function deepFreeze(v) {
  if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); }
  return v;
}
function revokedProxy(target = {}) { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; }
function boomGetter(keys) {
  const o = {};
  for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  return o;
}
function keysOf(v, out = []) {
  if (v === null || typeof v !== 'object') return out;
  for (const k of Object.keys(v)) { out.push(k); keysOf(v[k], out); }
  return out;
}

test('权限：可信 reader 过滤；owner 无 grant 不见 person；有效 grant 可见；坏 reader 停读', () => {
  const e1 = pub(1, 'e1'); const e2 = own(2, 'e2'); const e3 = per(3, 'e3');
  const r1 = per(4, 'r1', { type: 'revise', refs: ['e1', 'e3'] }); const h1 = per(5, 'h1');
  const events = [e1, e2, e3, r1, h1];
  const e1Item = { id: 'e1', ts: TS, type: 'utterance', action: 'say', source: { kind: 'her', person_id: null }, refs: [] };
  assert.deepEqual(visibleEvents(events, OWNER).map((e) => e.id), ['e1', 'e2']);
  const ov = readOverview(events, OWNER);
  assert.equal(ov.ok, true); assert.equal(ov.overview.events, 2);
  assert.deepEqual(ov.overview.byAction, { say: 2, see: 0, think: 0, do: 0 }); assert.equal('problems' in ov.overview, false);
  assert.deepEqual(readRevisions(events, OWNER), { ok: true, revisions: [] });
  assert.deepEqual(readSources(events, ['e1', 'e3', 'r1'], OWNER), { ok: true, items: [e1Item], missing: ['e3', 'r1'] });
  assert.deepEqual(readAmendmentPath(events, OWNER), { ok: true, revision: null, sources: null, missing: [] });
  // 有效 grant → person:p1 可见
  assert.deepEqual(visibleEvents(events, OWNER, OPT).map((e) => e.id), ['e1', 'e2', 'e3', 'r1', 'h1']);
  assert.equal(readOverview(events, OWNER, OPT).overview.events, 5);
  assert.deepEqual(readRevisions(events, OWNER, OPT).revisions, [{ id: 'r1', ts: TS, refs: ['e1', 'e3'] }]);
  assert.deepEqual(readSources(events, ['r1', 'e3'], OWNER, OPT).items.map((i) => i.id), ['r1', 'e3']);
  const path = readAmendmentPath(events, OWNER, OPT);
  assert.equal(path.revision.id, 'r1'); assert.deepEqual(path.sources.map((i) => i.id), ['r1', 'e1', 'e3']);
  // 过期 grant / guest 带 owner grant → person 仍不可见
  assert.deepEqual(visibleEvents(events, OWNER, { grants: [grant()], now: NOW + 1000 }).map((e) => e.id), ['e1', 'e2']);
  assert.deepEqual(visibleEvents(events, GUEST).map((e) => e.id), ['e1']);
  assert.deepEqual(visibleEvents(events, GUEST, OPT).map((e) => e.id), ['e1']);
  assert.equal(readOverview(events, GUEST).overview.events, 1);
  assert.deepEqual(readRevisions(events, GUEST).revisions, []);
  assert.deepEqual(readSources(events, ['e1', 'e2'], GUEST), { ok: true, items: [e1Item], missing: ['e2'] });
  // 坏 reader → ok:false 且无事件内容
  for (const bad of [null, undefined, {}, { viewer: 'owner' }, { viewer: 'owner', instanceId: '   ' }, { viewer: 'admin', instanceId: 'i1' }, 'owner', [], revokedProxy(OWNER), boomGetter(['viewer'])]) {
    assert.deepEqual(visibleEvents(events, bad), []);
    assert.deepEqual(readOverview(events, bad), { ok: false, overview: null });
    assert.deepEqual(readMemoryStatus(events, bad), { ok: false, status: null, summary: null, overview: null });
    assert.deepEqual(readRevisions(events, bad), { ok: false, revisions: null });
    assert.deepEqual(readSources(events, ['e1'], bad), { ok: false, items: null, missing: [] });
    assert.deepEqual(readAmendmentPath(events, bad, { reviseId: 'e1' }), { ok: false, revision: null, sources: null, missing: [] });
    const dumped = JSON.stringify([visibleEvents(events, bad), readOverview(events, bad), readMemoryStatus(events, bad), readRevisions(events, bad), readSources(events, ['e1'], bad), readAmendmentPath(events, bad)]);
    assert.equal(dumped.includes('e1'), false);
  }
});

test('隐藏事件等价 + 状态：可见同内容、隐藏数量/seq 不同 → status/summary/overview 深相等；window/mentions/contradictions 生效', () => {
  const mk = (seqs) => {
    const [s1, s2, s3, s4, s5, s6] = seqs;
    return [pub(s1, 'a1'), pub(s2, 'a2'), pub(s3, 'a3'),
      own(s4, 'a4', { action: 'see', refs: ['a2'] }),
      own(s5, 'a5', { action: 'think', refs: ['a2'] }),
      own(s6, 'a6', { action: 'do', refs: ['a3'], tags: ['contradicts'] })];
  };
  const visA = mk([1, 2, 3, 4, 5, 6]); const visB = mk([2, 7, 12, 15, 20, 25]);
  const hb1 = per(1, 'hb1'); const hb2 = per(3, 'hb2', { refs: ['a1'] }); const hb3 = per(5, 'hb3', { refs: ['a2'] });
  const hb4 = per(8, 'hb4', { type: 'revise', refs: ['a4'] }); const hb5 = per(9, 'hb5', { tags: ['contradicts'], refs: ['a5'] }); const hb6 = per(30, 'hb6', { refs: ['a2'] });
  const A = [visA[0], per(2, 'ha', { refs: ['a1'], tags: ['contradicts'] }), ...visA.slice(1)];
  // B 的可见事件数组顺序也打乱，靠原 seq 升序重排后应与 A 一致
  const B = [hb1, visB[1], hb2, visB[0], hb3, visB[3], hb4, hb5, visB[2], visB[5], visB[4], hb6];
  const opts = { window: 2, mentionsNeeded: 3 };
  const ra = readMemoryStatus(A, OWNER, opts); const rb = readMemoryStatus(B, OWNER, opts);
  assert.equal(ra.ok, true); assert.deepEqual(ra, rb);
  assert.deepEqual(ra.status, { cold: ['a1', 'a4'], almostSolidified: ['a2'], contradictions: [{ a: 'a3', b: 'a6' }] });
  assert.deepEqual(ra.summary, { cold: 2, almostSolidified: 1, contradictions: 1 });
  assert.equal(ra.overview.events, 6);
  assert.deepEqual(ra.overview.byAction, { say: 3, see: 1, think: 1, do: 1 });
  assert.deepEqual(readMemoryStatus(A, OWNER).status.cold, []);
  assert.deepEqual(readMemoryStatus(A, OWNER, { window: 2, mentionsNeeded: 2 }).status.almostSolidified, ['a3']);
  assert.deepEqual(readMemoryStatus(A, OWNER, { window: 'bad', mentionsNeeded: 0 }).status.cold, []);
  // 简单 6 条：window 2 前 4 条进 cold
  const plain = [1, 2, 3, 4, 5, 6].map((n) => pub(n, `p${n}`));
  assert.deepEqual(readMemoryStatus(plain, OWNER, { window: 2 }).status.cold, ['p1', 'p2', 'p3', 'p4']);
  // 输出不含 seq / problems / score
  const keys = keysOf(ra);
  for (const banned of ['seq', 'problems', 'score', 'reason', 'why']) assert.equal(keys.includes(banned), false, banned);
  // 空数据 / 坏 events
  assert.deepEqual(readMemoryStatus([], OWNER), { ok: true, status: { cold: [], almostSolidified: [], contradictions: [] }, summary: { cold: 0, almostSolidified: 0, contradictions: 0 }, overview: { events: 0, firstTs: null, lastTs: null, byAction: { say: 0, see: 0, think: 0, do: 0 }, noAction: 0 } });
  for (const bad of [null, undefined, 7, 'x', {}, revokedProxy([])]) {
    assert.deepEqual(readMemoryStatus(bad, OWNER), { ok: false, status: null, summary: null, overview: null });
    assert.deepEqual(readOverview(bad, OWNER), { ok: false, overview: null });
    assert.deepEqual(readRevisions(bad, OWNER), { ok: false, revisions: null });
  }
  // 过滤失败（数组属性访问抛错）≠ 真空态：ok:false 不拿 0 填空；正常空数组仍 ok:true
  const unreadable = new Proxy([], { get() { throw new Error('unreadable events'); } });
  const unreadableItem = new Proxy([pub(1, 'z1')], { get(t, p) { if (p === '0') throw new Error('unreadable item'); return Reflect.get(t, p); } });
  for (const bad of [unreadable, unreadableItem]) {
    assert.deepEqual(readOverview(bad, OWNER), { ok: false, overview: null });
    assert.deepEqual(readMemoryStatus(bad, OWNER), { ok: false, status: null, summary: null, overview: null });
    assert.deepEqual(readRevisions(bad, OWNER), { ok: false, revisions: null });
    assert.deepEqual(readSources(bad, ['e1'], OWNER), { ok: false, items: null, missing: [] });
    assert.deepEqual(readAmendmentPath(bad, OWNER), { ok: false, revision: null, sources: null, missing: [] });
    assert.deepEqual(visibleEvents(bad, OWNER), []);
  }
  assert.equal(readOverview([], OWNER).ok, true);
  assert.equal(readMemoryStatus([], OWNER).ok, true);
});

test('改口/出处/最短路径：refs 只留可见；missing 合流；最新可见 revise；纯函数与坏输入', () => {
  const e1 = pub(1, 'e1', { source: { kind: 'her', person_id: null } });
  const e2 = own(2, 'e2', { action: 'see' }); const h1 = per(3, 'h1');
  const r1 = pub(4, 'r1', { type: 'revise', ts: TS, refs: ['e1', 'h1'] });
  const h2 = per(5, 'hr', { type: 'revise', refs: ['e1'] });
  const r2 = own(6, 'r2', { type: 'revise', ts: TS2, refs: ['e2', 'e1', 'h1', 'ghost'] });
  const events = [r2, e2, h2, h1, e1, r1];
  deepFreeze(events); const snap = JSON.stringify(events);
  assert.deepEqual(readRevisions(events, OWNER).revisions, [{ id: 'r1', ts: TS, refs: ['e1'] }, { id: 'r2', ts: TS2, refs: ['e2', 'e1'] }]);
  const src = readSources(events, ['r1', 'e1', 'h1', 'r1', 7, null], OWNER);
  assert.equal(src.ok, true); assert.deepEqual(src.items.map((i) => i.id), ['r1', 'e1']); assert.deepEqual(src.missing, ['h1']);
  assert.deepEqual(Object.keys(src.items[0]).sort(), ['action', 'id', 'refs', 'source', 'ts', 'type']);
  assert.deepEqual(src.items[0], { id: 'r1', ts: TS, type: 'revise', action: 'say', source: { kind: 'her', person_id: null }, refs: ['e1'] });
  assert.deepEqual(src.items[1].refs, []); assert.notEqual(src.items[0].source, r1.source);
  for (const banned of ['seq', 'reason', 'why', 'problems', 'code', 'stack', 'aliases', 'alias', 'score']) {
    assert.equal(keysOf(src.items).includes(banned), false, banned);
    assert.equal(keysOf(readAmendmentPath(events, OWNER)).includes(banned), false, banned);
  }
  // 最短路径：无 reviseId → 最新可见 revise；命中 → 自身 + 各可见 refs 出处
  const latest = readAmendmentPath(events, OWNER);
  assert.equal(latest.revision.id, 'r2'); assert.deepEqual(latest.sources.map((i) => i.id), ['r2', 'e2', 'e1']); assert.deepEqual(latest.missing, []);
  const given = readAmendmentPath(events, OWNER, { reviseId: 'r1' });
  assert.deepEqual(given.revision, { id: 'r1', ts: TS, refs: ['e1'] }); assert.deepEqual(given.sources.map((i) => i.id), ['r1', 'e1']);
  // 隐藏 reviseId 与不存在合并处理
  assert.deepEqual(readAmendmentPath(events, OWNER, { reviseId: 'hr' }), { ok: true, revision: null, sources: null, missing: ['hr'] });
  assert.deepEqual(readAmendmentPath(events, OWNER, { reviseId: 'nope' }), { ok: true, revision: null, sources: null, missing: ['nope'] });
  for (const v of [null, undefined, '', '  ', 5, {}]) assert.equal(readAmendmentPath(events, OWNER, { reviseId: v }).revision.id, 'r2');
  // 空 reviseId 只在有有效 seq 的可见 revise 里取最大 seq；无有效 seq → revision null
  const noSeq = { id: 'r_noseq', ts: TS, type: 'revise', action: 'say', source: HER, audience: PUB, refs: [] };
  assert.equal(readAmendmentPath([pub(10, 'r1', { type: 'revise' }), noSeq], OWNER).revision.id, 'r1');
  assert.deepEqual(readAmendmentPath([noSeq], OWNER), { ok: true, revision: null, sources: null, missing: [] });
  // 重复 id：指定 reviseId 取首次出现的可见 revise，与 readSources 一致；无 reviseId 仍取有效 seq 最大者
  const dupA = pub(3, 'dup', { type: 'revise', ts: TS, refs: ['e2'] });
  const dupB = own(9, 'dup', { type: 'revise', ts: TS2, refs: ['e1'] });
  const dup = readAmendmentPath([dupA, dupB, e1, e2], OWNER, { reviseId: 'dup' });
  assert.equal(dup.revision.ts, TS); assert.deepEqual(dup.revision.refs, ['e2']);
  assert.equal(dup.sources[0].ts, TS); assert.deepEqual(dup.sources[0].refs, ['e2']);
  assert.equal(readAmendmentPath([dupA, dupB, e1, e2], OWNER).revision.ts, TS2);
  // 授予 person:p1 后 h1 / hr 可见，refs 随之放开
  assert.deepEqual(readRevisions(events, OWNER, OPT).revisions, [
    { id: 'r1', ts: TS, refs: ['e1', 'h1'] }, { id: 'hr', ts: TS, refs: ['e1'] }, { id: 'r2', ts: TS2, refs: ['e2', 'e1', 'h1'] },
  ]);
  assert.deepEqual(readSources(events, ['h1', 'hr'], OWNER, OPT).items.map((i) => i.id), ['h1', 'hr']);
  assert.deepEqual(readAmendmentPath(events, OWNER, { ...OPT, reviseId: 'hr' }).sources.map((i) => i.id), ['hr', 'e1']);
  assert.deepEqual(readAmendmentPath([], OWNER), { ok: true, revision: null, sources: null, missing: [] });
  for (const bad of [null, 'e1', 7, {}, revokedProxy([])]) assert.deepEqual(readSources(events, bad, OWNER), { ok: false, items: null, missing: [] });
  // 稀疏 / getter 抛错 / 撤销 Proxy / 坏 options 不抛
  const sparse = [e1, , r1];
  const quiet = [
    () => visibleEvents(sparse, OWNER), () => readOverview([boomGetter(['seq', 'id', 'audience']), e1], OWNER),
    () => readMemoryStatus([revokedProxy(e1), e1], OWNER), () => readRevisions([boomGetter(['type', 'id', 'refs']), r1], OWNER),
    () => readSources([boomGetter(['id', 'refs', 'source']), e1], ['e1', revokedProxy([]), boomGetter(['0'])], OWNER),
    () => readAmendmentPath([boomGetter(['id', 'type', 'refs'])], OWNER),
    () => visibleEvents(events, OWNER, boomGetter(['grants'])), () => readSources(events, ['e1'], OWNER, null),
    () => readAmendmentPath(events, OWNER, revokedProxy({ reviseId: 'r1' })), () => readAmendmentPath(events, OWNER, null),
    () => readOverview(events, OWNER, boomGetter(['grants', 'now'])),
  ];
  for (const fn of quiet) assert.doesNotThrow(fn);
  assert.deepEqual(readSources([e1, boomGetter(['id'])], ['e1'], OWNER).items.map((i) => i.id), ['e1']);
  // 纯函数：不改入参、两次一致
  assert.equal(JSON.stringify(events), snap);
  assert.deepEqual(readMemoryStatus(events, OWNER, OPT), readMemoryStatus(events, OWNER, OPT));
  assert.deepEqual(readAmendmentPath(events, OWNER), readAmendmentPath(events, OWNER));
  assert.deepEqual(readSources(events, ['r1', 'e1'], OWNER), readSources(events, ['r1', 'e1'], OWNER));
});
