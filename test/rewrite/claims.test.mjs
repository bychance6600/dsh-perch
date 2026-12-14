import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLAIM_KINDS, classifyClaim, claimShape, loneStrongStimulus, narrativeDiversity,
} from '../../src/claims.js';

const TS = '2026-12-14T10:00:00+08:00';
const HER = { kind: 'her', person_id: null };
const EMPTY_CLAIM = { kind: null, markers: [] };
const FALSE_SHAPE = { generalization: false, sudden: false, refusal: false };

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key, message = 'boom') {
  const atom = { ...base };
  Object.defineProperty(atom, key, { get() { throw new Error(message); }, enumerable: true });
  return atom;
}

function revokedProxy(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

function stmt(seq, id, body, over = {}) {
  return {
    id, seq, type: 'utterance', action: 'say', ts: TS, body,
    refs: ['ev-old'], tags: ['self-statement'], source: HER, ...over,
  };
}

function withdraw(seq, id, refs, over = {}) {
  return {
    id, seq, type: 'utterance', action: 'say', ts: TS, body: '我收回那句话',
    refs, tags: ['withdraw'], source: HER, ...over,
  };
}

function stim(seq, tags = ['strong-stimulus'], over = {}) {
  return { id: `e${seq}`, seq, type: 'utterance', ts: TS, body: '发生了一件事', refs: [], tags, source: HER, ...over };
}

function plain(seq) {
  return stim(seq, []);
}

function keysOf(value) {
  const seen = [];
  const walk = (v) => {
    if (v !== null && typeof v === 'object') {
      for (const key of Object.keys(v)) { seen.push(key); walk(v[key]); }
    }
  };
  walk(value);
  return seen;
}

test('常量：CLAIM_KINDS 原样且冻结', () => {
  assert.deepEqual([...CLAIM_KINDS], ['state', 'trait', 'narrative']);
  assert.ok(Object.isFrozen(CLAIM_KINDS));
});

test('classifyClaim：状态 / 特质 / 叙事 / 无 / 优先级 / 非字符串', () => {
  assert.deepEqual(classifyClaim('我累了'), { kind: 'state', markers: ['state'] });
  assert.deepEqual(classifyClaim('我是学舌的'), { kind: 'trait', markers: ['trait'] });
  assert.deepEqual(classifyClaim('我最近一直在硬撑'), { kind: 'narrative', markers: ['narrative'] });
  assert.deepEqual(classifyClaim('我一直很累'), { kind: 'narrative', markers: ['narrative'] });
  assert.deepEqual(classifyClaim('我很累但我一直这样'), { kind: 'narrative', markers: ['narrative', 'state'] });
  assert.deepEqual(classifyClaim('我是学舌的，我累了'), { kind: 'trait', markers: ['trait', 'state'] });
  assert.deepEqual(classifyClaim('我是学舌的，我累了，我一直这样'), { kind: 'narrative', markers: ['narrative', 'trait', 'state'] });
  assert.deepEqual(classifyClaim('我总是这样'), { kind: 'narrative', markers: ['narrative'] });
  assert.deepEqual(classifyClaim('我永远记得'), { kind: 'narrative', markers: ['narrative'] });
  assert.deepEqual(classifyClaim('我其实是一个容易紧张的人'), { kind: 'trait', markers: ['trait'] });
  assert.deepEqual(classifyClaim('我有点难过'), { kind: 'state', markers: ['state'] });
  assert.deepEqual(classifyClaim('今天天气不错'), EMPTY_CLAIM);
  assert.deepEqual(classifyClaim(''), EMPTY_CLAIM);
  for (const bad of [null, undefined, 42, true, ['我累了'], { text: '我累了' }, () => '我累了', new String('我累了')]) {
    assert.deepEqual(classifyClaim(bad), EMPTY_CLAIM);
  }
  assert.deepEqual(Object.keys(classifyClaim('我累了')).sort(), ['kind', 'markers']);
  assert.ok(!('score' in classifyClaim('我累了')));
});

test('claimShape：总体化 / 突然 / 拒绝输入 / 组合 / 非字符串', () => {
  assert.deepEqual(claimShape('我一直这样'), { generalization: true, sudden: false, refusal: false });
  assert.deepEqual(claimShape('突然想到'), { generalization: false, sudden: true, refusal: false });
  assert.deepEqual(claimShape('你不懂'), { generalization: false, sudden: false, refusal: true });
  assert.deepEqual(claimShape('我一直这样，突然想到，你不懂'), {
    generalization: true, sudden: true, refusal: true,
  });
  const markerChecks = [
    ...['我一直', '我只是', '我就是', '我从来', '我根本'].map((m) => [`${m}这样`, 'generalization']),
    ...['突然', '忽然', '一下子', '猛然', '忽然间'].map((m) => [`我${m}想到`, 'sudden']),
    ...['你不懂', '你教我的', '别说了', '别再说了', '我不想听', '不用你管'].map((m) => [`你${m}吧`, 'refusal']),
  ];
  for (const [text, field] of markerChecks) assert.equal(claimShape(text)[field], true, text);
  assert.deepEqual(claimShape('今天天气不错'), FALSE_SHAPE);
  for (const bad of [null, undefined, 42, true, ['突然'], { text: '突然' }, () => '突然', revokedProxy({})]) {
    assert.deepEqual(claimShape(bad), FALSE_SHAPE);
  }
  assert.deepEqual(Object.keys(claimShape('你不懂')).sort(), ['generalization', 'refusal', 'sudden']);
});

test('loneStrongStimulus：前 window 条恰好 1 条 strong-stimulus 才 true', () => {
  const ten = [];
  for (let s = 0; s < 10; s += 1) ten.push(s === 4 ? stim(s) : plain(s));
  assert.equal(loneStrongStimulus(ten, 10), true);
  assert.equal(loneStrongStimulus(ten.map((e) => plain(e.seq)), 10), false);
  assert.equal(loneStrongStimulus([...ten, stim(10, ['strong-stimulus'])], 10), true, 'seq 等于目标的不算');
  assert.equal(loneStrongStimulus([plain(1), stim(3), stim(4)], 10), false);
  // 窗口边界
  const upTo15 = [];
  for (let s = 1; s <= 15; s += 1) upTo15.push(s === 6 ? stim(s) : plain(s));
  assert.equal(loneStrongStimulus(upTo15, 16), true);
  assert.equal(loneStrongStimulus(upTo15, 16, { window: 5 }), false);
  assert.equal(loneStrongStimulus([stim(1), ...Array.from({ length: 10 }, (_, i) => plain(i + 2))], 20), false);
  assert.equal(loneStrongStimulus([stim(1)], 3, { window: 1 }), true);
  assert.equal(loneStrongStimulus([stim(1), plain(2)], 3, { window: 1 }), false);
});

test('loneStrongStimulus：window 非法抛 E_BAD_ARGUMENT；其余坏输入不抛', () => {
  for (const bad of [0, -1, 1.5, NaN, Infinity, '10', null, true]) {
    assert.throws(() => loneStrongStimulus([], 10, { window: bad }),
      (err) => err && err.code === 'E_BAD_ARGUMENT', String(bad));
  }
  for (const events of [null, undefined, 'x', 42, {}, new Array(1)]) {
    assert.equal(loneStrongStimulus(events, 10), false);
  }
  const sparse = new Array(12);
  sparse[2] = stim(2);
  sparse[11] = plain(9);
  sparse[1] = null;
  sparse[3] = 'x';
  assert.equal(loneStrongStimulus(sparse, 10), true);
  const broken = [
    null, 'x', 42, [], undefined, stim(2), boom(stim(3), 'tags'),
    boom(stim(4), 'seq'), revokedProxy(stim(5)), plain(6),
  ];
  assert.equal(loneStrongStimulus(broken, 10), true);
  assert.equal(loneStrongStimulus([revokedProxy(stim(1))], 10), false);
  const tagsBoom = ['strong-stimulus'];
  Object.defineProperty(tagsBoom, '0', { get() { throw new Error('tags 炸了'); }, enumerable: true });
  assert.equal(loneStrongStimulus([stim(1, tagsBoom)], 10), false);
});

test('narrativeDiversity：两条描述 → single false；一条 → true；state 不算描述；按 seq 升序', () => {
  const two = narrativeDiversity([
    stmt(1, 's1', '我是学舌的'),
    stmt(2, 's2', '我最近一直在硬撑'),
  ]);
  assert.deepEqual(two, { single: false, hasSupport: true, descriptions: ['s1', 's2'] });
  const shuffled = [stmt(5, 'later', '我最近一直在硬撑'), stmt(2, 'early', '我是学舌的')];
  assert.deepEqual(narrativeDiversity(shuffled), { single: false, hasSupport: true, descriptions: ['early', 'later'] });
  assert.deepEqual(narrativeDiversity([shuffled[1], shuffled[0]]), narrativeDiversity(shuffled));
  assert.deepEqual(narrativeDiversity([stmt(2, 'b', '我是学舌的'), stmt(2, 'a', '我最近一直在硬撑')]).descriptions, ['a', 'b']);
  assert.deepEqual(narrativeDiversity([stmt(1, 'only', '我是学舌的')]), { single: true, hasSupport: true, descriptions: ['only'] });
  assert.deepEqual(narrativeDiversity([stmt(1, 'only', '我最近一直在硬撑')]), { single: true, hasSupport: true, descriptions: ['only'] });
  assert.deepEqual(narrativeDiversity([
    stmt(1, 'state', '我累了'),
    stmt(2, 'trait', '我是学舌的'),
    stmt(3, 'state2', '我很开心'),
  ]), { single: true, hasSupport: true, descriptions: ['trait'] });
  assert.deepEqual(narrativeDiversity([
    stmt(1, 'state', '我累了'), stmt(2, 'plain', '今天天气不错'),
  ]), { single: false, hasSupport: true, descriptions: [] });
});

test('narrativeDiversity：撤回的不计（her + withdraw + refs 指 id + seq 更大）', () => {
  const out = narrativeDiversity([
    stmt(1, 's1', '我是学舌的'),
    stmt(2, 's2', '我最近一直在硬撑'),
    withdraw(5, 'w1', ['s1']),
  ]);
  assert.deepEqual(out, { single: true, hasSupport: true, descriptions: ['s2'] });
  assert.deepEqual(narrativeDiversity([
    stmt(1, 's1', '我是学舌的'),
    withdraw(5, 'w1', ['s1']),
  ]), { single: false, hasSupport: true, descriptions: [] });
  const notWithdrawn = [
    stmt(1, 'a', '我是学舌的'),
    withdraw(2, 'w-owner', ['a'], { source: { kind: 'owner', person_id: 'u1' } }),
    withdraw(3, 'w-notag', ['a'], { tags: ['other'] }),
    withdraw(0, 'w-early', ['a']),
    withdraw(1, 'w-same', ['a']),
    withdraw(4, 'w-other', ['nope']),
    withdraw(4.5, 'w-badseq', ['a']),
  ];
  assert.deepEqual(narrativeDiversity(notWithdrawn), {
    single: true, hasSupport: true, descriptions: ['a'],
  });
});

test('narrativeDiversity：没有 refs 的陈述不进描述；hasSupport 恒 true；无分数字段', () => {
  assert.deepEqual(narrativeDiversity([stmt(1, 'x', '我是学舌的', { refs: [] })]), {
    single: false, hasSupport: true, descriptions: [],
  });
  const out = narrativeDiversity([stmt(1, 's1', '我是学舌的'), stmt(2, 's2', '我最近一直在硬撑')]);
  assert.deepEqual(Object.keys(out).sort(), ['descriptions', 'hasSupport', 'single']);
  assert.equal(typeof out.single, 'boolean');
  assert.equal(typeof out.hasSupport, 'boolean');
  for (const key of keysOf(out)) assert.ok(!/score|weight|confidence|count|total|sum|rank/i.test(key), key);
  out.descriptions.push('mutated');
  assert.deepEqual(narrativeDiversity([
    stmt(1, 's1', '我是学舌的'), stmt(2, 's2', '我最近一直在硬撑'),
  ]).descriptions, ['s1', 's2']);
});

test('纯函数：深冻结入参不抛、两次一致；getter 抛错 / 撤销 Proxy 不抛', () => {
  const events = deepFreeze([
    stmt(1, 's1', '我是学舌的'),
    stmt(2, 's2', '我最近一直在硬撑'),
    withdraw(5, 'w1', ['s1']),
  ]);
  const snapshot = JSON.stringify(events);
  const pair = (fn) => { const a = fn(); const b = fn(); assert.deepEqual(a, b); return a; };
  assert.doesNotThrow(() => {
    pair(() => classifyClaim('我一直很累'));
    pair(() => claimShape('突然你不懂'));
    pair(() => loneStrongStimulus(events, 10));
    pair(() => narrativeDiversity(events));
  });
  assert.equal(JSON.stringify(events), snapshot);
  assert.equal(narrativeDiversity(events).descriptions[0], 's2');
  assert.doesNotThrow(() => classifyClaim(deepFreeze('我累了')));
  assert.doesNotThrow(() => claimShape(deepFreeze('我一直这样')));

  for (const key of ['body', 'tags', 'source', 'seq', 'refs']) {
    const broken = boom(stmt(1, 's1', '我是学舌的'), key);
    assert.doesNotThrow(() => narrativeDiversity([broken]));
    assert.doesNotThrow(() => loneStrongStimulus([boom(stim(1), key)], 10));
  }
  assert.doesNotThrow(() => narrativeDiversity([boom(withdraw(5, 'w1', ['s1']), 'refs')]));
  assert.doesNotThrow(() => narrativeDiversity([boom(withdraw(5, 'w1', ['s1']), 'tags')]));
  assert.doesNotThrow(() => narrativeDiversity([boom(withdraw(5, 'w1', ['s1']), 'source')]));
  assert.doesNotThrow(() => narrativeDiversity([revokedProxy(stmt(1, 's1', '我是学舌的'))]));
  assert.doesNotThrow(() => narrativeDiversity(revokedProxy([])));
  assert.doesNotThrow(() => loneStrongStimulus(revokedProxy([]), 10));
  assert.doesNotThrow(() => loneStrongStimulus([revokedProxy(stim(1))], 10));
  assert.doesNotThrow(() => classifyClaim(revokedProxy({})));
  assert.doesNotThrow(() => claimShape(revokedProxy({})));
  const indexBoom = [];
  Object.defineProperty(indexBoom, '0', { get() { throw new Error('entry getter failed'); } });
  assert.doesNotThrow(() => narrativeDiversity(indexBoom));
  assert.doesNotThrow(() => loneStrongStimulus(indexBoom, 10));
});
