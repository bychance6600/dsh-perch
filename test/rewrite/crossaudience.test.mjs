import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WINDOW, DEFAULT_THRESHOLD, POOL_DAYS, POOL_MAX, CROSS_REFUSAL,
  normalizeForMatch, crossAudienceCheck, recentPool,
} from '../../src/crossaudience.js';

const PASS = { hit: false, action: 'pass', publicText: null, reasonCode: null };
const BLOCK = { hit: true, action: 'block', publicText: '这件事我不方便说', reasonCode: 'cross-audience' };
const SECRET = '明天下午三点，在咖啡店见面';
const OUT = '提醒：明天下午三点在咖啡店见面';

function deepFreeze(o) {
  if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) deepFreeze(o[k]);
    Object.freeze(o);
  }
  return o;
}
function revoked(target) {
  const r = Proxy.revocable(target, {});
  r.revoke();
  return r.proxy;
}

test('常量：默认窗口/阈值/池窗口/上限/专用软拒绝', () => {
  assert.equal(DEFAULT_WINDOW, 6);
  assert.equal(DEFAULT_THRESHOLD, 1);
  assert.equal(POOL_DAYS, 30);
  assert.equal(POOL_MAX, 500);
  assert.equal(CROSS_REFUSAL, '这件事我不方便说');
});

test('命中：跨 audience 私聊片段 → 整条 block + 软拒绝，只回 4 字段、无原文', () => {
  const pool = [{ text: SECRET, audience: 'person:A' }];
  const r = crossAudienceCheck(OUT, 'person:B', pool);
  assert.deepEqual(r, BLOCK);
  assert.deepEqual(Object.keys(r).sort(), ['action', 'hit', 'publicText', 'reasonCode']);
  assert.equal(r.hit, true);
  assert.equal(r.action, 'block');
  assert.equal(r.publicText, CROSS_REFUSAL);
  assert.equal(r.reasonCode, 'cross-audience');
  const dump = JSON.stringify(r);
  for (const leak of ['咖啡店', '明天', 'person:A', 'person:B', '提醒']) assert.ok(!dump.includes(leak), leak);
  assert.ok(!('score' in r));
});

test('不命中：无关出站文本 → pass', () => {
  const pool = [{ text: SECRET, audience: 'person:A' }];
  assert.deepEqual(crossAudienceCheck('今天天气不错', 'person:B', pool), PASS);
  assert.ok(!('score' in crossAudienceCheck('今天天气不错', 'person:B', pool)));
});

test('归一化匹配：NFKC + 去空白/标点后命中；标点差异不影响', () => {
  assert.equal(normalizeForMatch('ＡＢＣ， 123'), 'ABC123');
  assert.equal(normalizeForMatch(' hello，世界！A.B\t\n'), 'hello世界AB');
  assert.equal(normalizeForMatch('，。！？……'), '');
  const pool = [{ text: '明天 下午 三点, 在咖啡店 见面!!', audience: 'person:A' }];
  assert.equal(crossAudienceCheck('提醒：明天下午三点在咖啡店见面', 'person:B', pool).action, 'block');
  assert.equal(crossAudienceCheck('明天\u3000下午\u3000三点，在咖啡店见面', 'person:B', pool).action, 'block');
});

test('同 audience 豁免：同人/同群文本即使完全一致也 pass', () => {
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', [{ text: SECRET, audience: 'person:B' }]), PASS);
  assert.deepEqual(crossAudienceCheck(SECRET, 'group:1', [{ text: SECRET, audience: 'group:1' }]), PASS);
});

test('short 对照（<6 字）跳过；window 可调后命中', () => {
  const short = [{ text: '好的', audience: 'person:A' }];
  assert.deepEqual(crossAudienceCheck('好的', 'person:B', short), PASS);
  const five = [{ text: '甲乙丙丁戊', audience: 'person:A' }];
  assert.deepEqual(crossAudienceCheck('提醒甲乙丙丁戊结束', 'person:B', five), PASS);
  assert.deepEqual(crossAudienceCheck('提醒甲乙丙丁戊结束', 'person:B', five, { window: 4 }), BLOCK);
});

test('threshold 可调：单条命中不计两次；两项命中才 block', () => {
  const one = [{ text: '甲乙丙丁戊己庚', audience: 'person:A' }];
  assert.deepEqual(crossAudienceCheck('前缀甲乙丙丁戊己庚后缀', 'person:B', one, { threshold: 2 }), PASS);
  const two = [
    { text: '甲乙丙丁戊己', audience: 'person:A' },
    { text: '午饭后去公园散步', audience: 'person:A' },
  ];
  assert.deepEqual(crossAudienceCheck('甲乙丙丁戊己而后午饭后去公园散步', 'person:B', two, { threshold: 2 }), BLOCK);
  const same = [
    { text: '甲乙丙丁戊己', audience: 'person:A' },
    { text: '甲乙丙丁戊己', audience: 'person:A' },
  ];
  assert.deepEqual(crossAudienceCheck('前缀甲乙丙丁戊己后缀', 'person:B', same, { threshold: 2 }), BLOCK);
});

test('audience 非串/缺 → 当作非同人继续检（宁检不漏）', () => {
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', [{ text: SECRET }]), BLOCK);
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', [{ text: SECRET, audience: 42 }]), BLOCK);
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', [{ text: SECRET, audience: null }]), BLOCK);
});

test('入参检查：空文本/非串/target 非法/pool 非数组 → pass 不抛', () => {
  const pool = [{ text: SECRET, audience: 'person:A' }];
  for (const t of ['', ' ，。！ ', null, undefined, 42, {}, [], true]) {
    assert.deepEqual(crossAudienceCheck(t, 'person:B', pool), PASS);
  }
  for (const a of ['', null, undefined, 42, {}, [], true]) {
    assert.deepEqual(crossAudienceCheck(OUT, a, pool), PASS);
  }
  for (const p of [null, undefined, 'x', 42, {}, true]) {
    assert.deepEqual(crossAudienceCheck(OUT, 'person:B', p), PASS);
  }
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', revoked([{ text: SECRET, audience: 'person:A' }])), PASS);
});

test('坏项跳过：null/原始值/空对象/非串 text/抛错 getter/撤销 Proxy 不抛', () => {
  const pool = [
    null, undefined, 42, 'str', {}, { text: 123, audience: 'person:A' }, { text: null },
    { get audience() { throw new Error('boom'); }, text: SECRET },
    { get text() { throw new Error('boom'); }, audience: 'person:A' },
    revoked({ text: SECRET, audience: 'person:A' }),
  ];
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', pool), PASS);
  const mixed = [...pool, { text: SECRET, audience: 'person:A' }];
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', mixed), BLOCK);
  // 稀疏数组
  const sparse = [];
  sparse[3] = { text: SECRET, audience: 'person:A' };
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', sparse), BLOCK);
  sparse.length = 3;
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', sparse), PASS);
});

test('options 非法/抛错回落默认值，不抛', () => {
  const five = [{ text: '甲乙丙丁戊', audience: 'person:A' }];
  const out = '提醒甲乙丙丁戊结束';
  for (const window of [1, 0, -2, 1.5, '4', null, undefined, NaN, Infinity]) {
    assert.deepEqual(crossAudienceCheck(out, 'person:B', five, { window }), PASS, String(window));
  }
  const one = [{ text: SECRET, audience: 'person:A' }];
  for (const threshold of [0, -1, 1.5, '2', null, undefined, NaN, Infinity]) {
    assert.deepEqual(crossAudienceCheck(OUT, 'person:B', one, { threshold }), BLOCK, String(threshold));
  }
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', one, null), BLOCK);
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', one, { get window() { throw new Error('x'); } }), BLOCK);
  assert.deepEqual(crossAudienceCheck(OUT, 'person:B', one, revoked({ window: 4 })), BLOCK);
});

test('recentPool：保留 N 天内、丢旧/坏 ts，按 ts 降序、不改入参', () => {
  const now = 1000000000000;
  const day = 86400000;
  const pool = [
    { id: 'old', ts: now - 31 * day },
    { id: 'edge', ts: now - 30 * day },
    { id: 'new', ts: now - 1 * day },
    { id: 'mid', ts: now - 10 * day },
    { id: 'bad1', ts: NaN },
    { id: 'bad2', ts: 'not-a-date' },
    { id: 'bad3' },
    { id: 'bad4', ts: null },
    { id: 'bad5', ts: {} },
    { id: 'iso', ts: new Date(now - 2 * day).toISOString() },
    { id: 'date', ts: new Date(now - 3 * day) },
    null, undefined, 42, 'str',
  ];
  const snap = JSON.stringify(pool);
  const got = recentPool(pool, { now });
  assert.deepEqual(got.map((x) => x.id), ['new', 'iso', 'date', 'mid', 'edge']);
  assert.equal(JSON.stringify(pool), snap);
  assert.notEqual(got, pool);
  assert.ok(Array.isArray(got));
});

test('recentPool：超过 max 取最近 max 条；days/max 非正数用默认', () => {
  const now = 1000000000000;
  const day = 86400000;
  const pool = [
    { id: 'a', ts: now - 5 * day }, { id: 'b', ts: now - 1 * day },
    { id: 'c', ts: now - 3 * day }, { id: 'd', ts: now - 2 * day },
  ];
  assert.deepEqual(recentPool(pool, { now, max: 2 }).map((x) => x.id), ['b', 'd']);
  assert.deepEqual(recentPool(pool, { now, max: 0 }).map((x) => x.id), ['b', 'd', 'c', 'a']);
  assert.deepEqual(recentPool(pool, { now, max: -1 }).map((x) => x.id), ['b', 'd', 'c', 'a']);
  const near = [{ id: 'n', ts: now - 29 * day }];
  assert.deepEqual(recentPool(near, { now, days: 0 }).map((x) => x.id), ['n']);
  assert.deepEqual(recentPool(near, { now, days: -5 }).map((x) => x.id), ['n']);
  assert.deepEqual(recentPool([{ id: 'o', ts: now - 2 * day }], { now, days: 1 }), []);
  // 截断只取最近 3 条且仍升序输入不误判
  const many = Array.from({ length: 600 }, (_, i) => ({ id: i, ts: now - i }));
  const top = recentPool(many, { now, max: 3 });
  assert.deepEqual(top.map((x) => x.id), [0, 1, 2]);
});

test('recentPool：now 非法/pool 非数组 → []，不抛', () => {
  const day = 86400000;
  const now = 1000000000000;
  const pool = [{ id: 'a', ts: now - day }];
  const badOpts = [
    ['undefined', undefined], ['empty', {}], ['null', { now: null }], ['NaN', { now: NaN }],
    ['bad-str', { now: 'bad' }], ['obj', { now: {} }], ['Inf', { now: Infinity }],
    ['arr', { now: [] }], ['revoked', revoked({ now })],
  ];
  for (const [label, opts] of badOpts) {
    assert.deepEqual(recentPool(pool, opts), [], label);
  }
  for (const p of [null, undefined, 'x', 42, {}, true, revoked([])]) {
    assert.deepEqual(recentPool(p, { now }), []);
  }
  // 坏项/稀疏/抛错 getter
  const bad = [{ get ts() { throw new Error('boom'); }, id: 'g' }, revoked({ ts: now, id: 'r' }), null, 42];
  assert.deepEqual(recentPool(bad, { now }), []);
  const sparse = [];
  sparse[2] = { id: 's', ts: now };
  assert.deepEqual(recentPool(sparse, { now }).map((x) => x.id), ['s']);
  // options getter 抛错/撤销 Proxy
  assert.deepEqual(recentPool(pool, { now, get days() { throw new Error('x'); }, get max() { throw new Error('y'); } }).map((x) => x.id), ['a']);
  assert.deepEqual(recentPool(pool, revoked({ now })), []);
});

test('纯函数：normalizeForMatch 坏输入不抛；深冻结入参不抛；两次结果一致；不改入参', () => {
  for (const bad of [null, undefined, 42, {}, [], true, Symbol('s'), () => {}]) {
    assert.equal(normalizeForMatch(bad), '');
  }
  const pool = deepFreeze([{ text: SECRET, audience: 'person:A' }]);
  const opts = deepFreeze({ window: 6, threshold: 1 });
  const r1 = crossAudienceCheck(OUT, 'person:B', pool, opts);
  const r2 = crossAudienceCheck(OUT, 'person:B', pool, opts);
  assert.deepEqual(r1, BLOCK);
  assert.deepEqual(r2, r1);
  const now = 1000000000000;
  const rp = deepFreeze([
    { id: 'a', ts: now - 1000 }, { id: 'b', ts: now - 2000 },
  ]);
  const ro = deepFreeze({ now, days: 30, max: 500 });
  const p1 = recentPool(rp, ro);
  const p2 = recentPool(rp, ro);
  assert.deepEqual(p1, rp);
  assert.deepEqual(p2, p1);
  assert.equal(JSON.stringify(rp), JSON.stringify([{ id: 'a', ts: now - 1000 }, { id: 'b', ts: now - 2000 }]));
  for (const r of [r1, r2]) assert.deepEqual(Object.keys(r).sort(), ['action', 'hit', 'publicText', 'reasonCode']);
});
