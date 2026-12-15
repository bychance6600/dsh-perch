import test from 'node:test';
import assert from 'node:assert/strict';
import { dayRange, readToday, readGrowth } from '../../src/dayread.js';
const OWNER = { viewer: 'owner', instanceId: 'i1' };
const PUB = { kind: 'public', id: null };
const OWN = { kind: 'owner', id: null };
const P1 = { kind: 'person', id: 'p1' };
const HER = { kind: 'her', person_id: null };
const ISO24 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function base(id, over = {}) {
  return { seq: 1, id, ts: '2026-12-15T01:00:00+08:00', type: 'utterance', action: 'say', body: `body-${id}`, source: HER, audience: PUB, refs: [], tags: [], ...over };
}
function boomGetter(keys) {
  const o = {};
  for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  return o;
}
function revokedProxy(target = {}) { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; }
function deepFreeze(v) {
  if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); }
  return v;
}
test('dayRange：本地日 00:00 → 次日 00:00 的 UTC ISO；跨日、负偏移、DST、坏日期/时区', () => {
  assert.deepEqual(dayRange('2026-12-15', 'Asia/Shanghai'), { ok: true, date: '2026-12-15', timeZone: 'Asia/Shanghai', start: '2026-12-14T16:00:00.000Z', end: '2026-12-15T16:00:00.000Z' });
  assert.deepEqual(dayRange('2026-12-15', 'UTC'), { ok: true, date: '2026-12-15', timeZone: 'UTC', start: '2026-12-15T00:00:00.000Z', end: '2026-12-16T00:00:00.000Z' });
  assert.deepEqual(dayRange('2026-12-15'), { ok: true, date: '2026-12-15', timeZone: 'UTC', start: '2026-12-15T00:00:00.000Z', end: '2026-12-16T00:00:00.000Z' });
  const ny = dayRange('2026-12-15', 'America/New_York');
  assert.equal(ny.ok, true); assert.equal(ny.start, '2026-12-15T05:00:00.000Z'); assert.equal(ny.end, '2026-12-16T05:00:00.000Z');
  // 纽约 2026-03-08 春季调时：本地日 23 小时
  const dst = dayRange('2026-03-08', 'America/New_York');
  assert.equal(dst.ok, true); assert.equal(dst.start, '2026-03-08T05:00:00.000Z'); assert.equal(dst.end, '2026-03-09T04:00:00.000Z');
  // 埃及 2026-04-24 零点被跳过（00:00→01:00）：start = 本地 01:00（22:00Z），整日 23 小时
  assert.deepEqual(dayRange('2026-04-24', 'Africa/Cairo'), { ok: true, date: '2026-04-24', timeZone: 'Africa/Cairo', start: '2026-04-23T22:00:00.000Z', end: '2026-04-24T21:00:00.000Z' });
  // 公元 0000 年（1 BC）/ 0001 年：真实日历日按天文年算；9999-12-31 次日越出 4 位年 → ok:false
  assert.deepEqual(dayRange('0000-06-15', 'UTC'), { ok: true, date: '0000-06-15', timeZone: 'UTC', start: '0000-06-15T00:00:00.000Z', end: '0000-06-16T00:00:00.000Z' });
  assert.deepEqual(dayRange('0001-01-01', 'UTC'), { ok: true, date: '0001-01-01', timeZone: 'UTC', start: '0001-01-01T00:00:00.000Z', end: '0001-01-02T00:00:00.000Z' });
  assert.equal(dayRange('9999-12-31', 'UTC').ok, false);
  for (const [d, tz] of [['2024-02-29', 'Asia/Kolkata'], ['2026-12-15', 'Pacific/Kiritimati'], ['2026-12-15', 'Pacific/Pago_Pago']]) {
    const r = dayRange(d, tz);
    assert.equal(r.ok, true); assert.match(r.start, ISO24); assert.match(r.end, ISO24);
    assert.ok(Date.parse(r.start) < Date.parse(r.end));
  }
  for (const d of ['2026-02-30', '2026-13-01', 'x', '2025-02-29', '2026-00-10', '2026-12-32', '', null, 20261215]) {
    assert.deepEqual(dayRange(d, 'UTC'), { ok: false, date: null, timeZone: 'UTC', start: null, end: null });
  }
  for (const tz of ['Mars/Olympus', '', '   ', null, 123]) {
    const r = dayRange('2026-12-15', tz);
    assert.equal(r.ok, false); assert.equal(r.date, null); assert.equal(r.start, null); assert.equal(r.end, null); assert.equal(r.timeZone, tz);
  }
  assert.doesNotThrow(() => dayRange(undefined, undefined));
});
test('readToday：owner 无 grant 只留 public+owner 当日事件，先过滤再筛日期，按 ts 升序且同 ts 保原序', () => {
  const e1 = base('e1', { seq: 1, ts: '2026-12-15T01:00:00+08:00' });
  const e2 = base('e2', { seq: 2, ts: '2026-12-15T10:00:00+08:00', audience: OWN, action: 'see' });
  const h1 = base('h1', { seq: 3, ts: '2026-12-15T02:00:00+08:00', audience: P1, source: { kind: 'person', person_id: 'p1' } });
  const x1 = base('x1', { seq: 4, ts: '2026-12-16T01:00:00+08:00' });
  const r = readToday([x1, e2, h1, e1], OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.deepEqual(r, {
    ok: true, state: 'ready',
    range: { date: '2026-12-15', timeZone: 'Asia/Shanghai', start: '2026-12-14T16:00:00.000Z', end: '2026-12-15T16:00:00.000Z' },
    items: [
      { id: 'e1', ts: e1.ts, type: 'utterance', action: 'say', source: { kind: 'her', person_id: null } },
      { id: 'e2', ts: e2.ts, type: 'utterance', action: 'see', source: { kind: 'her', person_id: null } },
    ],
    coverage: 'complete',
  });
  for (const it of r.items) assert.deepEqual(Object.keys(it), ['id', 'ts', 'type', 'action', 'source']);
  assert.notEqual(r.items[0].source, HER); // 浅拷贝，不是同一引用
  assert.equal(JSON.stringify(r).includes('"seq"'), false);
  assert.equal(JSON.stringify(r).includes('"reason"'), false);
  // 本地日边界 [start, end)：12-14T16:00Z 在内，12-15T15:59:59Z 在内，12-15T16:00Z 不在
  const b = (id, ts) => base(id, { seq: 1, ts });
  const br = readToday([b('outNext', '2026-12-15T16:00:00Z'), b('inLast', '2026-12-15T15:59:59Z'), b('in0', '2026-12-14T16:00:00Z'), b('outPrev', '2026-12-14T15:59:59Z')],
    OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.equal(br.ok, true); assert.equal(br.state, 'ready'); assert.deepEqual(br.items.map((i) => i.id), ['in0', 'inLast']);
  // 输入乱序 + 同 ts 保原序
  const sameA = base('a', { seq: 1, ts: '2026-12-15T03:00:00+08:00' });
  const sameB = base('b', { seq: 2, ts: '2026-12-15T03:00:00+08:00' });
  const earlier = base('c', { seq: 3, ts: '2026-12-15T02:00:00+08:00' });
  const ord = readToday([sameA, sameB, earlier], OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.deepEqual(ord.items.map((i) => i.id), ['c', 'a', 'b']);
  // 负偏移时区：纽约本地日
  const ny = readToday([b('nyin', '2026-12-15T05:00:00Z'), b('nyout', '2026-12-15T04:59:59Z')], OWNER, { date: '2026-12-15', timeZone: 'America/New_York' });
  assert.deepEqual(ny.items.map((i) => i.id), ['nyin']);
  // 默认 UTC：01:00+08:00 实为前一日 17:00Z → 不在 12-15 UTC
  const utc = readToday([base('sh1', { seq: 1, ts: '2026-12-15T01:00:00+08:00' })], OWNER, { date: '2026-12-15' });
  assert.equal(utc.ok, true); assert.equal(utc.state, 'no-visible'); assert.deepEqual(utc.items, []);
});
test('readToday：state 区分 ready / visible-no-speech / no-visible；有效 grant 让 person 可见', () => {
  const see = base('s1', { seq: 1, audience: OWN, action: 'see' });
  const think = base('t1', { seq: 2, audience: OWN, action: 'think' });
  const opt = { date: '2026-12-15', timeZone: 'Asia/Shanghai' };
  const r1 = readToday([see, think], OWNER, opt);
  assert.equal(r1.ok, true); assert.equal(r1.state, 'visible-no-speech'); assert.equal(r1.coverage, 'complete');
  assert.deepEqual(r1.items.map((i) => i.id), ['s1', 't1']);
  const p = base('p1', { seq: 1, audience: P1, source: { kind: 'person', person_id: 'p1' } });
  assert.deepEqual(readToday([p], OWNER, opt), {
    ok: true, state: 'no-visible',
    range: { date: '2026-12-15', timeZone: 'Asia/Shanghai', start: '2026-12-14T16:00:00.000Z', end: '2026-12-15T16:00:00.000Z' },
    items: [], coverage: 'complete',
  });
  const empty = readToday([], OWNER, { date: '2026-12-15' });
  assert.equal(empty.ok, true); assert.equal(empty.state, 'no-visible'); assert.equal(empty.range.timeZone, 'UTC');
  const NOW = 1000;
  const grant = { viewer: 'owner', instanceId: 'i1', scopes: ['person:p1'], purpose: '看', expiresAt: NOW + 1000 };
  const r3 = readToday([p], OWNER, { ...opt, grants: [grant], now: NOW });
  assert.equal(r3.ok, true); assert.equal(r3.state, 'ready'); assert.deepEqual(r3.items.map((i) => i.id), ['p1']);
  const r4 = readToday([p], OWNER, { ...opt, grants: [grant], now: NOW + 1000 }); // 过期
  assert.equal(r4.state, 'no-visible'); assert.deepEqual(r4.items, []);
  const g = readToday([p], { viewer: 'guest', instanceId: 'i1' }, { ...opt, grants: [grant], now: NOW }); // guest 无授权
  assert.equal(g.state, 'no-visible');
});
test('readToday：坏 reader → unauthenticated；坏日期/时区/options → bad-date；坏 events → read-failed', () => {
  const fail = (state) => ({ ok: false, state, range: null, items: null, coverage: null });
  const good = base('e1', { seq: 1 });
  const opt = { date: '2026-12-15', timeZone: 'Asia/Shanghai' };
  for (const reader of [null, undefined, {}, { viewer: 'admin', instanceId: 'i1' }, { viewer: 'owner', instanceId: '  ' }, 'owner', revokedProxy(OWNER), boomGetter(['viewer'])]) {
    assert.deepEqual(readToday([good], reader, opt), fail('unauthenticated'));
  }
  for (const o of [{ date: 'x' }, { date: '2026-02-30', timeZone: 'Asia/Shanghai' }, { date: '2026-12-15', timeZone: 'Mars/Olympus' }, { date: '2026-12-15', timeZone: 7 }, {}, null]) {
    assert.deepEqual(readToday([good], OWNER, o), fail('bad-date'));
  }
  assert.deepEqual(readToday([good], OWNER, boomGetter(['date'])), fail('bad-date'));
  const idxThrow = new Proxy([good], { get(t, p) { if (p === '0') throw new Error('boom'); return Reflect.get(t, p); } });
  const lenThrow = new Proxy([good], { get(t, p) { if (p === 'length') throw new Error('boom'); return Reflect.get(t, p); } });
  for (const events of [null, undefined, 'x', {}, 7, lenThrow, idxThrow, revokedProxy([good])]) {
    assert.deepEqual(readToday(events, OWNER, opt), fail('read-failed'));
  }
  // 永不抛：不传 options / options 撤销 Proxy
  assert.equal(readToday([], OWNER).state, 'bad-date');
  assert.equal(readToday([], OWNER, revokedProxy({ date: '2026-12-15' })).state, 'bad-date');
});
test('readToday：可见事件缺/坏 ts → coverage partial；坏 id / 非普通 source → null，条目仍保留', () => {
  const good = base('e1', { seq: 1, ts: '2026-12-15T02:00:00+08:00' });
  const noTs = base('e2', { seq: 2 }); delete noTs.ts;
  const badTs = base('e3', { seq: 3, ts: 'not-a-time' });
  const r = readToday([good, noTs, badTs], OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.equal(r.ok, true); assert.equal(r.state, 'ready'); assert.equal(r.coverage, 'partial');
  assert.deepEqual(r.items.map((i) => i.id), ['e1']);
  const odd = base(undefined, { seq: 2, ts: '2026-12-15T03:00:00+08:00', type: 7, action: 'say', source: ['x'] });
  const odd2 = base('e4', { seq: 3, ts: '2026-12-15T03:00:00+08:00', action: null });
  const r2 = readToday([good, odd, odd2], OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.equal(r2.ok, true); assert.equal(r2.state, 'ready'); assert.equal(r2.coverage, 'complete');
  assert.deepEqual(r2.items, [
    { id: 'e1', ts: good.ts, type: 'utterance', action: 'say', source: { kind: 'her', person_id: null } },
    { id: null, ts: odd.ts, type: null, action: 'say', source: null },
    { id: 'e4', ts: odd2.ts, type: 'utterance', action: null, source: { kind: 'her', person_id: null } },
  ]);
  // source 浅拷贝：嵌套引用保留；source getter 抛错 → null 不抛
  const nested = { n: 1 }; const s = { kind: 'x', nested };
  const withSrc = base('e5', { seq: 4, ts: '2026-12-15T04:00:00+08:00', source: s });
  const r3 = readToday([withSrc], OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.notEqual(r3.items[0].source, s); assert.equal(r3.items[0].source.nested, nested);
  const badSrc = base('e6', { seq: 5, ts: '2026-12-15T05:00:00+08:00' });
  Object.defineProperty(badSrc, 'source', { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  const r4 = readToday([badSrc], OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.equal(r4.ok, true); assert.equal(r4.state, 'ready'); assert.equal(r4.items[0].source, null);
});
test('readGrowth：可见 say/see/think/do 计数、首末 ts、person 不计入、里程碑经 sanitizeItem 清 seq/未授权 refs', () => {
  const e1 = base('e1', { seq: 1, action: 'say', ts: '2026-12-15T01:00:00+08:00' });
  const e2 = base('e2', { seq: 2, action: 'see', ts: '2026-12-15T02:00:00+08:00', audience: OWN });
  const e3 = base('e3', { seq: 3, action: 'think', ts: '2026-12-15T03:00:00+08:00' });
  const e4 = base('e4', { seq: 4, action: 'do', ts: '2026-12-15T04:00:00+08:00' });
  const h1 = base('h1', { seq: 5, action: 'say', ts: '2026-12-15T05:00:00+08:00', audience: P1, source: { kind: 'person', person_id: 'p1' } });
  const m1 = base('m1', { seq: 6, action: 'think', ts: '2026-12-15T06:00:00+08:00', audience: OWN, tags: ['milestone'], body: '第一次', refs: ['e1', 'h1', 'ghost'] });
  const r = readGrowth([e4, h1, e2, m1, e1, e3], OWNER);
  assert.equal(r.ok, true);
  assert.equal(r.events, 5);
  assert.equal(r.firstTs, e1.ts);
  assert.equal(r.lastTs, m1.ts);
  assert.deepEqual(r.byAction, { say: 1, see: 1, think: 2, do: 1 });
  assert.deepEqual(Object.keys(r.byAction), ['say', 'see', 'think', 'do']);
  assert.equal(r.milestones.length, 1);
  assert.deepEqual(r.milestones[0], { id: 'm1', ts: m1.ts, body: '第一次', refs: ['e1'] });
  for (const banned of ['seq', 'alias', 'aliases', 'reason', 'why', 'score', 'reflection', 'firstSeen']) {
    assert.equal(JSON.stringify(r).includes(`"${banned}"`), false, banned);
  }
  const plain = readGrowth([e1, e2, e3, e4], OWNER);
  assert.deepEqual(plain.milestones, []); assert.equal(plain.events, 4);
  assert.deepEqual(readGrowth([], OWNER), { ok: true, events: 0, firstTs: null, lastTs: null, byAction: { say: 0, see: 0, think: 0, do: 0 }, milestones: [] });
});
test('readGrowth：坏 reader/events → ok:false 全 null；稀疏/坏项/getter/撤销 Proxy/深冻结/不改入参/两次一致/无 score', () => {
  const fail = { ok: false, events: null, firstTs: null, lastTs: null, byAction: null, milestones: null };
  const e1 = base('e1', { seq: 1, ts: '2026-12-15T01:00:00+08:00' });
  const m1 = base('m1', { seq: 2, ts: '2026-12-15T02:00:00+08:00', tags: ['milestone'], body: 'm', refs: ['e1'] });
  const events = [e1, m1];
  for (const reader of [null, {}, { viewer: 'owner', instanceId: '' }, revokedProxy(OWNER), boomGetter(['instanceId'])]) {
    const r = readGrowth(events, reader);
    assert.deepEqual(r, fail);
    assert.equal(JSON.stringify(r).includes('e1'), false);
  }
  const idxThrow = new Proxy([e1], { get(t, p) { if (p === '0') throw new Error('boom'); return Reflect.get(t, p); } });
  for (const bad of [null, undefined, 7, 'x', {}, revokedProxy([e1]), idxThrow]) {
    assert.deepEqual(readGrowth(bad, OWNER), fail);
  }
  // 深冻结 + 不改入参 + 两次一致
  const frozen = deepFreeze({ events: [e1, m1], reader: OWNER, options: { grants: [], now: 5 } });
  const snap = JSON.stringify(frozen.events);
  const a = readGrowth(frozen.events, frozen.reader, frozen.options);
  const b2 = readGrowth(frozen.events, frozen.reader, frozen.options);
  assert.equal(a.ok, true); assert.deepEqual(a, b2); assert.equal(JSON.stringify(frozen.events), snap);
  // 稀疏 / 坏项 / 元素属性 getter 抛错 → 不抛
  const sparse = []; sparse[2] = e1;
  assert.doesNotThrow(() => readGrowth(sparse, OWNER));
  const broken = base('b1', { seq: 3 });
  Object.defineProperty(broken, 'ts', { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  assert.doesNotThrow(() => readGrowth([e1, broken, null, 5], OWNER));
  assert.equal(JSON.stringify(readGrowth([e1, broken], OWNER)).includes('"score"'), false);
  // readToday 同样：深冻结不改入参、稀疏/坏项/坏 ts getter 不抛
  const t = readToday(deepFreeze(events.slice()), OWNER, { date: '2026-12-15', timeZone: 'Asia/Shanghai' });
  assert.equal(t.ok, true); assert.equal(t.state, 'ready');
  assert.doesNotThrow(() => readToday(sparse, OWNER, { date: '2026-12-15' }));
  assert.doesNotThrow(() => readToday([null, 5, broken, e1], OWNER, { date: '2026-12-15' }));
});
