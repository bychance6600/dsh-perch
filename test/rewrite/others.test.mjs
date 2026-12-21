import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SHAPE_MARKERS, REGISTER_TAGS, provenanceOf, isFeelingOrGuess, claimProblems, shapeOf,
} from '../../src/others.js';

const TS = '2026-12-14T10:00:00+08:00';
const HER = { kind: 'her', person_id: null };
const FORBIDDEN = ['trust', 'weight', 'score', 'rank', 'confidence'];

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function heard(over = {}) {
  return {
    id: 'ev-1', seq: 1, type: 'utterance', ts: TS, body: '有人说了一句话', refs: ['ev-0'],
    tags: [], source: { kind: 'other', person_id: 'p:7' }, audience: { kind: 'group', id: 'g1' }, ...over,
  };
}

function utterance(over = {}) {
  return {
    id: 'ev-2', seq: 2, type: 'utterance', ts: TS, body: '我一直都是这样', refs: [], tags: [], source: HER, ...over,
  };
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

test('常量：SHAPE_MARKERS / REGISTER_TAGS 原样且冻结', () => {
  assert.deepEqual([...SHAPE_MARKERS], ['我一直', '我只是', '我就是', '我从来', '我根本']);
  assert.deepEqual([...REGISTER_TAGS], ['feeling', 'guess']);
  assert.ok(Object.isFrozen(SHAPE_MARKERS));
  assert.ok(Object.isFrozen(REGISTER_TAGS));
});

test('provenanceOf：正常事件 → 七个键正好、值对、refs 是拷贝、没有可信度/权重键', () => {
  const event = heard({ trust: 'high', weight: 9, score: 1, rank: 1, confidence: 0.9 });
  const out = provenanceOf(event);
  assert.deepEqual(Object.keys(out).sort(),
    ['audienceId', 'audienceKind', 'personId', 'refs', 'sourceKind', 'speaker', 'ts']);
  assert.deepEqual(out, {
    speaker: 'other', sourceKind: 'other', personId: 'p:7',
    audienceKind: 'group', audienceId: 'g1', ts: TS, refs: ['ev-0'],
  });
  assert.deepEqual(keysOf(out).filter((k) => FORBIDDEN.includes(k)), []);
  out.refs.push('ev-x');
  assert.deepEqual(event.refs, ['ev-0']);
  // 五种来源都认；person_id 缺省 null；audience 缺省 null；refs 非数组 → []
  for (const kind of ['her', 'owner', 'other', 'world', 'system']) {
    const noPerson = provenanceOf(heard({
      source: { kind }, refs: undefined, audience: undefined,
    }));
    assert.equal(noPerson.speaker, kind);
    assert.equal(noPerson.sourceKind, kind);
    assert.equal(noPerson.personId, null);
    assert.equal(noPerson.audienceKind, null);
    assert.equal(noPerson.audienceId, null);
    assert.deepEqual(noPerson.refs, []);
  }
  assert.deepEqual(provenanceOf(heard({ refs: 'ev-0' })).refs, []);
  assert.deepEqual(provenanceOf(heard({ refs: [1, null] })).refs, [1, null]);
  assert.equal(provenanceOf(heard({ ts: 42 })).ts, 42);
  assert.deepEqual(provenanceOf(heard({ source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } })), {
    speaker: 'her', sourceKind: 'her', personId: null,
    audienceKind: 'owner', audienceId: null, ts: TS, refs: ['ev-0'],
  });
});

test('provenanceOf：坏事件 → null，永不抛', () => {
  for (const bad of [null, undefined, 'x', 42, true, [], () => {}, new Date(), new (class Thing {})()]) {
    assert.equal(provenanceOf(bad), null);
  }
  assert.equal(provenanceOf({}), null);
  assert.equal(provenanceOf(heard({ source: null })), null);
  assert.equal(provenanceOf(heard({ source: 'her' })), null);
  assert.equal(provenanceOf(heard({ source: { person_id: null } })), null);
  assert.equal(provenanceOf(heard({ source: { kind: 'tool', person_id: null } })), null);
  assert.equal(provenanceOf(heard({ audience: 'group' })), null);
  assert.equal(provenanceOf(boom(heard(), 'source')), null);
  assert.equal(provenanceOf(boom(heard(), 'audience')), null);
  assert.equal(provenanceOf(boom(heard(), 'refs')), null);
  assert.equal(provenanceOf(revokedProxy(heard())), null);
  const refsWithGetter = ['ev-0'];
  Object.defineProperty(refsWithGetter, '0', {
    get() { throw new Error('refs 炸了'); }, enumerable: true,
  });
  assert.equal(provenanceOf(heard({ refs: refsWithGetter })), null);
});

test('isFeelingOrGuess：tags 含 feeling/guess → true；其它 false；坏 false', () => {
  assert.equal(isFeelingOrGuess({ tags: ['feeling'] }), true);
  assert.equal(isFeelingOrGuess({ tags: ['guess'] }), true);
  assert.equal(isFeelingOrGuess({ tags: ['x', 'feeling', 'guess'] }), true);
  assert.equal(isFeelingOrGuess({ tags: ['other'] }), false);
  assert.equal(isFeelingOrGuess({ tags: [] }), false);
  assert.equal(isFeelingOrGuess({ tags: 'feeling' }), false);
  assert.equal(isFeelingOrGuess({ tags: [1, null] }), false);
  assert.equal(isFeelingOrGuess({}), false);
  for (const bad of [null, undefined, 'feeling', 42, [], new (class Thing {})()]) {
    assert.equal(isFeelingOrGuess(bad), false);
  }
  assert.equal(isFeelingOrGuess(boom({ tags: [] }, 'tags')), false);
  assert.equal(isFeelingOrGuess(revokedProxy({ tags: ['feeling'] })), false);
  const sparse = new Array(2);
  sparse[1] = 'guess';
  assert.equal(isFeelingOrGuess({ tags: sparse }), true);
});

test('claimProblems：her 的陈述缺 refs 报一条；有 refs 不报；寄存器不报；非 her/非陈述不报', () => {
  const NO = ['没有出处（refs 为空）'];
  assert.deepEqual(claimProblems(utterance()), NO);
  assert.deepEqual(claimProblems(utterance({ refs: undefined })), NO);
  assert.deepEqual(claimProblems(utterance({ refs: [] })), NO);
  assert.deepEqual(claimProblems(utterance({ refs: 'ev-0' })), NO);
  assert.deepEqual(claimProblems(utterance({ refs: ['ev-0', 7] })), NO);
  assert.deepEqual(claimProblems(utterance({ refs: ['ev-0'] })), []);
  assert.deepEqual(claimProblems(utterance({ tags: ['guess'] })), []);
  assert.deepEqual(claimProblems(utterance({ tags: ['feeling'] })), []);
  assert.deepEqual(claimProblems(utterance({ tags: ['guess'], refs: ['ev-0'] })), []);
  // action 'say' 也算陈述（哪怕 type 不是 utterance）
  assert.deepEqual(claimProblems(utterance({ type: 'judgment', action: 'say' })), NO);
  assert.deepEqual(claimProblems(utterance({ type: 'judgment', action: 'say', refs: ['ev-0'] })), []);
  assert.deepEqual(claimProblems(utterance({ action: 'say' })), NO);
  // 非 her / 非陈述 / 坏条目 → []
  assert.deepEqual(claimProblems(utterance({ source: { kind: 'owner', person_id: null } })), []);
  assert.deepEqual(claimProblems(utterance({ source: { kind: 'other', person_id: 'p:1' } })), []);
  assert.deepEqual(claimProblems(utterance({ type: 'do', action: null })), []);
  assert.deepEqual(claimProblems(utterance({ type: 'refusal' })), []);
  for (const bad of [null, undefined, 'x', 42, [], {}, revokedProxy(utterance())]) {
    assert.deepEqual(claimProblems(bad), []);
  }
  assert.deepEqual(claimProblems(utterance({ source: null })), []);
  assert.deepEqual(claimProblems(boom(utterance(), 'source')), []);
  assert.deepEqual(claimProblems(boom(utterance({ refs: ['ev-0'] }), 'refs')), []);
  assert.deepEqual(claimProblems(boom(utterance(), 'type')), []);
  const tagsBoom = ['guess'];
  Object.defineProperty(tagsBoom, '0', { get() { throw new Error('tags 炸了'); }, enumerable: true });
  assert.doesNotThrow(() => claimProblems(utterance({ tags: tagsBoom })));
});

test('shapeOf：只返回出现过的 marker（按 SHAPE_MARKERS 顺序去重）；无 → []；非字符串 → []', () => {
  assert.deepEqual(shapeOf('我一直都是这样，我就是我'), { markers: ['我一直', '我就是'] });
  assert.deepEqual(shapeOf('我根本不服，我从来都这样，我只是说说，我就是我，我一直这样'), {
    markers: ['我一直', '我只是', '我就是', '我从来', '我根本'],
  });
  assert.deepEqual(shapeOf('我一直这样，我一直那样'), { markers: ['我一直'] });
  assert.deepEqual(shapeOf('今天天气不错'), { markers: [] });
  assert.deepEqual(shapeOf(''), { markers: [] });
  for (const bad of [null, undefined, 42, true, ['我一直'], { text: '我一直' }, () => '我一直']) {
    assert.deepEqual(shapeOf(bad), { markers: [] });
  }
  const out = shapeOf('我一直这样');
  assert.deepEqual(Object.keys(out), ['markers']);
  out.markers.push('我只是');
  assert.deepEqual(shapeOf('我一直这样'), { markers: ['我一直'] });
});

test('纯函数：两次一致、深冻结入参不抛、不改入参', () => {
  const event = deepFreeze(utterance({ tags: ['feeling'], refs: ['ev-0'] }));
  const before = JSON.stringify(event);
  const first = {
    p: provenanceOf(event), f: isFeelingOrGuess(event), c: claimProblems(event), s: shapeOf(event.body),
  };
  const second = {
    p: provenanceOf(event), f: isFeelingOrGuess(event), c: claimProblems(event), s: shapeOf(event.body),
  };
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(event), before);
  assert.deepEqual(first.c, []);
  assert.deepEqual(first.s, { markers: ['我一直'] });
  assert.notEqual(first.p.refs, event.refs);
  assert.doesNotThrow(() => {
    provenanceOf(deepFreeze(heard()));
    isFeelingOrGuess(deepFreeze({ tags: ['guess'] }));
    claimProblems(deepFreeze(utterance()));
    shapeOf(deepFreeze('我就是我'));
  });
});

test('稀疏数组 / getter 抛错 / 撤销 Proxy：四个函数都不抛', () => {
  const sparse = new Array(3);
  sparse[2] = heard();
  sparse[1] = 7;
  const events = [null, undefined, ...sparse];
  for (const event of events) {
    assert.doesNotThrow(() => provenanceOf(event));
    assert.doesNotThrow(() => isFeelingOrGuess(event));
    assert.doesNotThrow(() => claimProblems(event));
    assert.doesNotThrow(() => shapeOf(event));
  }
  for (const key of ['type', 'action', 'refs', 'tags', 'source']) {
    const broken = boom(utterance({ refs: ['ev-0'], tags: ['guess'] }), key);
    assert.doesNotThrow(() => provenanceOf(broken));
    assert.doesNotThrow(() => isFeelingOrGuess(broken));
    assert.doesNotThrow(() => claimProblems(broken));
  }
  const revoked = revokedProxy(utterance());
  assert.doesNotThrow(() => provenanceOf(revoked));
  assert.doesNotThrow(() => isFeelingOrGuess(revoked));
  assert.doesNotThrow(() => claimProblems(revoked));
  assert.doesNotThrow(() => shapeOf(revoked));
  assert.deepEqual(shapeOf(revoked), { markers: [] });
  const sparseRefs = new Array(2);
  sparseRefs[0] = 'ev-0';
  const out = provenanceOf(utterance({ refs: sparseRefs }));
  assert.equal(out.refs.length, 2);
  assert.equal(out.refs[0], 'ev-0');
  assert.equal(out.refs[1], undefined);
});
