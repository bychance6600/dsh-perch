import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESENT_KINDS, CURRENT_LABEL, affectPresentation, presentLine, currentLabel, affectTriggersOutreach } from '../../src/affectpresent.js';

const TS = '2026-12-14T10:00:00.000Z';
const NOW = 1000;
const HER = { kind: 'her', person_id: null };
const PUB = { kind: 'public' };
const OWN = { kind: 'owner' };
const P1 = { kind: 'person', id: 'p1' };
const OWNER = { viewer: 'owner', instanceId: 'i1' };
const grant = (over = {}) => ({ viewer: 'owner', instanceId: 'i1', scopes: ['person:p1'], purpose: 'x', expiresAt: NOW + 1000, ...over });
const OPT = { grants: [grant()], now: NOW };
const mk = (type, body, seq, id, refs, over = {}) => ({ id, seq, ts: TS, type, body, source: HER, audience: PUB, refs, tags: [], ...over });
const seen = (seq, id, over = {}) => mk('utterance', '原话', seq, id, [], over);
const report = (seq, id, over = {}) => ({ certainty: '比较确定', ...mk('affect-report', '今天有点难过', seq, id, ['e1'], over) });
const revisit = (seq, id, refs, over = {}) => mk('affect-revisited', '回头看其实还好', seq, id, refs, over);
const regulate = (seq, id, refs, over = {}) => mk('regulation-action', '先停一下缓一缓', seq, id, refs, over);
const ALL_NULL = { ok: false, then: null, later: null, regulation: null, current: null };
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') { for (const key of Object.keys(value)) deepFreeze(value[key]); Object.freeze(value); }
  return value;
}
function boom(base, key, message = 'boom') {
  const o = { ...base };
  Object.defineProperty(o, key, { get() { throw new Error(message); }, enumerable: true });
  return o;
}
const keysOf = (value) => { const seenKeys = []; const walk = (v) => {
  if (v === null || typeof v !== 'object') return;
  for (const key of Object.keys(v)) { seenKeys.push(key); walk(v[key]); }
}; walk(value); return seenKeys; };

test('PRESENT_KINDS：三个种类原样且冻结；CURRENT_LABEL 恒 null', () => {
  assert.deepEqual([...PRESENT_KINDS], ['then', 'later', 'regulation']);
  assert.ok(Object.isFrozen(PRESENT_KINDS));
  assert.equal(CURRENT_LABEL, null);
});

test('呈现：owner 见 public/owner 的 then/later/regulation；person 无 grant 不见、有效 grant 后出现', () => {
  const events = [
    seen(1, 'e1'),
    report(2, 'a2', { refs: ['e1', 'p4', 'nope'] }),
    report(3, 'a0', { audience: OWN, refs: [] }),
    revisit(4, 'v4', ['a2']),
    regulate(5, 'g5', ['e1', 'p4']),
    report(6, 'p4', { audience: P1, refs: ['e1'] }),
  ];
  const no = affectPresentation(events, OWNER);
  assert.equal(no.ok, true);
  assert.deepEqual(no.then.map((t) => t.id), ['a2', 'a0']);
  assert.equal(no.later.length, 1);
  assert.equal(no.regulation.length, 1);
  assert.deepEqual(no.then[0].refs, ['e1'], '未授权 id 被滤，保序');
  assert.deepEqual(no.regulation[0].refs, ['e1'], 'regulation refs 也滤未授权');
  const yes = affectPresentation(events, OWNER, OPT);
  assert.deepEqual(yes.then.map((t) => t.id), ['a2', 'a0', 'p4']);
  assert.deepEqual(yes.then[0].refs, ['e1', 'p4', 'nope'].filter((id) => ['e1', 'p4'].includes(id)));
  assert.deepEqual(yes.regulation[0].refs, ['e1', 'p4']);
  // 过期 grant / 别的实例 / 别的 viewer 都拿不到
  assert.deepEqual(affectPresentation(events, OWNER, { grants: [grant()], now: NOW + 1000 }).then.map((t) => t.id), ['a2', 'a0']);
  assert.deepEqual(affectPresentation(events, OWNER, { grants: [grant({ instanceId: 'i2' })], now: NOW }).then.map((t) => t.id), ['a2', 'a0']);
  assert.deepEqual(affectPresentation(events, { viewer: 'guest', instanceId: 'i1' }, OPT).then.map((t) => t.id), ['a2']);
});

test('输出 shape：去 seq/index，保留白名单键；later.ts 为 null；current===null；无 score/mood/duration/problems', () => {
  const events = [seen(1, 'e1'), report(2, 'a2'), revisit(3, 'v3', ['a2']), regulate(4, 'g4', []), seen(5, 'p1', { audience: P1 })];
  const out = affectPresentation(events, OWNER, OPT);
  assert.deepEqual(Object.keys(out).sort(), ['current', 'later', 'ok', 'regulation', 'then']);
  assert.deepEqual(out.then, [{ id: 'a2', body: '今天有点难过', ts: TS, certainty: '比较确定', refs: ['e1'] }]);
  assert.deepEqual(out.later, [{ id: 'v3', kind: 'revisited', body: '回头看其实还好', ts: null, target: 'a2', refs: ['a2'] }]);
  assert.deepEqual(out.regulation, [{ id: 'g4', body: '先停一下缓一缓', voluntary: true, refs: [] }]);
  assert.equal(out.current, null);
  assert.deepEqual(Object.keys(out.then[0]).sort(), ['body', 'certainty', 'id', 'refs', 'ts']);
  assert.deepEqual(Object.keys(out.later[0]).sort(), ['body', 'id', 'kind', 'refs', 'target', 'ts']);
  assert.deepEqual(Object.keys(out.regulation[0]).sort(), ['body', 'id', 'refs', 'voluntary']);
  const all = keysOf(out);
  for (const key of all) assert.ok(!/^(seq|index|problems|score|mood|duration|daily|intensity)$/.test(key), `不允许的键：${key}`);
  // certainty / ts 非字符串 → null
  const odd = affectPresentation([seen(1, 'e1'), report(2, 'a2', { certainty: 7, ts: 42 }), regulate(3, 'g3', [])], OWNER);
  assert.equal(odd.then[0].certainty, null);
  assert.equal(odd.then[0].ts, null);
});

test('坏 reader / 坏 events / 读抛 → ok false 全 null；稀疏与空数组合法', () => {
  const good = [report(1, 'a1')];
  const badReaders = [null, undefined, 7, 'x', [], {}, { viewer: 'owner' }, { viewer: 'admin', instanceId: 'i1' }, { viewer: 'guest', instanceId: '   ' }, { viewer: 'owner', instanceId: 7 }, Object.assign(Object.create(null), {})];
  for (let i = 0; i < badReaders.length; i += 1) assert.deepEqual(affectPresentation(good, badReaders[i]), ALL_NULL, `坏 reader #${i}`);
  const badEvents = [null, undefined, 'x', 7, {}, { length: 1 }];
  for (let i = 0; i < badEvents.length; i += 1) assert.deepEqual(affectPresentation(badEvents[i], OWNER), ALL_NULL, `坏 events #${i}`);
  const badLen = new Proxy([], { get(t, k, r) { if (k === 'length') throw new Error('len'); return Reflect.get(t, k, r); } });
  assert.deepEqual(affectPresentation(badLen, OWNER), ALL_NULL);
  const badElem = new Proxy([report(1, 'a1')], { get(t, k, r) { if (k === '0') throw new Error('elem'); return Reflect.get(t, k, r); } });
  assert.deepEqual(affectPresentation(badElem, OWNER), ALL_NULL);
  const revArray = Proxy.revocable([report(1, 'a1')], {}); revArray.revoke();
  assert.deepEqual(affectPresentation(revArray.proxy, OWNER), ALL_NULL);
  const revReader = Proxy.revocable(OWNER, {}); revReader.revoke();
  assert.doesNotThrow(() => affectPresentation(good, revReader.proxy));
  assert.deepEqual(affectPresentation(good, revReader.proxy), ALL_NULL);
  // 元素属性 getter 抛错 → 该元素不可见被跳过，其余照常呈现
  const getterEvents = [boom(report(1, 'a1'), 'audience', 'audience 炸了'), report(2, 'a2')];
  assert.doesNotThrow(() => affectPresentation(getterEvents, OWNER));
  assert.deepEqual(affectPresentation(getterEvents, OWNER).then.map((t) => t.id), ['a2']);
  // 稀疏 / 空数组 → ok true 空视图
  const sparse = new Array(3);
  assert.deepEqual(affectPresentation(sparse, OWNER), { ok: true, then: [], later: [], regulation: [], current: null });
  assert.deepEqual(affectPresentation([], OWNER), { ok: true, then: [], later: [], regulation: [], current: null });
  const nullProtoReader = Object.assign(Object.create(null), OWNER);
  assert.equal(affectPresentation(good, nullProtoReader).ok, true);
});

test('later.target 授权过滤：只指向隐藏 person 报告的不出现；可见 ref 的 target 保留', () => {
  const hidden = report(1, 'p4', { audience: P1 });
  const events = [hidden, seen(2, 'e1'), report(3, 'a3'), revisit(4, 'v4', ['p4']), revisit(5, 'v5', ['a3']), revisit(6, 'v6', ['p4', 'a3'])];
  const no = affectPresentation(events, OWNER);
  assert.deepEqual(no.later.map((l) => l.id), ['v5', 'v6'], '指向隐藏事件的 later 整个不出现（affectView 丢弃）');
  assert.deepEqual(no.later.map((l) => l.target), ['a3', 'a3'], 'target 只留可见 id');
  assert.ok(!JSON.stringify(no).includes('p4'), '输出不泄露隐藏事件 id');
  const yes = affectPresentation(events, OWNER, OPT);
  assert.deepEqual(yes.later.map((l) => [l.id, l.target]), [['v4', 'p4'], ['v5', 'a3'], ['v6', 'p4']], '授权后 p4 可见，target 保留');
  // 有 grant 时 refs 里的 hidden 也不存在，只有 target 仍须在可见集合里
  assert.ok(yes.later.every((l) => typeof l.target === 'string' && l.target !== ''));
});

test('options 读抛 / 撤销 Proxy / 稀疏 grants 不抛', () => {
  const events = [report(1, 'a1')];
  assert.doesNotThrow(() => affectPresentation(events, OWNER, boom({ grants: [], now: NOW }, 'grants')));
  assert.doesNotThrow(() => affectPresentation(events, OWNER, null));
  assert.doesNotThrow(() => affectPresentation(events, OWNER, 7));
  const revOpt = Proxy.revocable({ grants: [], now: NOW }, {}); revOpt.revoke();
  assert.doesNotThrow(() => affectPresentation(events, OWNER, revOpt.proxy));
  assert.equal(affectPresentation(events, OWNER, revOpt.proxy).ok, true);
});

test('presentLine：只拼证词与时间，不追加标签；坏输入 ok false', () => {
  assert.deepEqual(presentLine({ body: '有点难过', ts: TS }), { ok: true, text: `有点难过（${TS}）` });
  assert.deepEqual(presentLine({ body: '有点难过' }), { ok: true, text: '有点难过' });
  assert.deepEqual(presentLine({ body: '有点难过', ts: null }), { ok: true, text: '有点难过' });
  assert.deepEqual(presentLine({ body: '有点难过', ts: '' }), { ok: true, text: '有点难过' });
  assert.deepEqual(presentLine({ body: '有点难过', ts: '  ' }), { ok: true, text: '有点难过' });
  for (const badTs of [123, 0, true, {}, [], ['x']]) {
    assert.deepEqual(presentLine({ body: '有点难过', ts: badTs }), { ok: false, text: null }, `非法 ts 类型：${String(badTs)}`);
  }
  for (const bad of [null, undefined, 7, 'x', [], {}, { body: '' }, { body: '  ' }, { body: 42 }, { body: null }, { ts: TS }]) {
    assert.deepEqual(presentLine(bad), { ok: false, text: null }, `坏 item：${String(bad)}`);
  }
  const line = presentLine({ body: '有点难过', ts: TS });
  for (const word of ['现在一定', '她现在', '情绪为', '心情', '她一定']) assert.ok(!line.text.includes(word), `出现标签词：${word}`);
  assert.deepEqual(presentLine(boom({ body: '难过', ts: TS }, 'body')), { ok: false, text: null });
  const rev = Proxy.revocable({ body: '难过', ts: TS }, {}); rev.revoke();
  assert.deepEqual(presentLine(rev.proxy), { ok: false, text: null });
});

test('不标签：currentLabel 恒 null、affectTriggersOutreach 恒 false、永不抛', () => {
  const pres = affectPresentation([report(1, 'a1')], OWNER);
  const rev = Proxy.revocable({}, {}); rev.revoke();
  for (const input of [null, undefined, 7, 'x', {}, [], pres, rev.proxy]) {
    assert.equal(currentLabel(input), null);
    assert.equal(affectTriggersOutreach(input), false);
  }
});

test('纯函数：深冻结不抛、不改入参、两次一致、返回拷贝；撤销 Proxy 元素不抛', () => {
  const events = deepFreeze([seen(1, 'e1'), report(2, 'a2'), revisit(3, 'v3', ['a2']), regulate(4, 'g4', [])]);
  const snapshot = JSON.stringify(events);
  const first = affectPresentation(events, deepFreeze({ ...OWNER }), deepFreeze({ grants: [], now: null }));
  const second = affectPresentation(events, OWNER);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(events), snapshot);
  assert.notEqual(first.then[0].refs, events[1].refs);
  first.then[0].refs.push('mutated'); first.then[0].body = '改了';
  assert.deepEqual(events[1].refs, ['e1']);
  assert.equal(events[1].body, '今天有点难过');
  assert.deepEqual(affectPresentation(events, OWNER), second);
  const rev = Proxy.revocable(report(9, 'a9'), {}); rev.revoke();
  assert.doesNotThrow(() => affectPresentation([rev.proxy, report(1, 'a1')], OWNER));
  assert.deepEqual(affectPresentation([rev.proxy, report(1, 'a1')], OWNER).then.map((t) => t.id), ['a1']);
});
