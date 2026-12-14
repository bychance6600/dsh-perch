import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { EMOTION_TAGS, SCENE_TAGS } from '../../src/indexing.js';
import {
  NEGATION_MARKERS, EMOTION_WORDS, SCENE_WORDS, parseQuery, filterNegated, labelMatches,
} from '../../src/query.js';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
const revoked = () => {
  const { proxy, revoke } = Proxy.revocable([], {});
  revoke();
  return proxy;
};
const EMPTY = { positive: '', negated: '', labels: { emotion: [], scene: [] }, aliasTerms: [] };
function throwingArray() {
  const arr = [];
  Object.defineProperty(arr, 0, { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  return arr;
}

test('常量：否定标记冻结；词表冻结、8+8 词都能对到封闭词表 slug', () => {
  assert.deepEqual([...NEGATION_MARKERS], ['不是', '除了', '不算']);
  assert.ok(Object.isFrozen(NEGATION_MARKERS));
  assert.ok(Object.isFrozen(EMOTION_WORDS) && Object.isFrozen(SCENE_WORDS));
  assert.ok(Object.keys(EMOTION_WORDS).length >= 8 && Object.keys(SCENE_WORDS).length >= 8);
  for (const [word, slug] of Object.entries(EMOTION_WORDS)) {
    assert.ok(EMOTION_TAGS.includes(slug), `${word} → ${slug} 在情绪词表内`);
    assert.ok(parseQuery(word).labels.emotion.includes(slug), `${word} 命中 ${slug}`);
  }
  for (const [word, slug] of Object.entries(SCENE_WORDS)) {
    assert.ok(SCENE_TAGS.includes(slug), `${word} → ${slug} 在场景词表内`);
    assert.ok(parseQuery(word).labels.scene.includes(slug), `${word} 命中 ${slug}`);
  }
});

test('parseQuery 否定：不是/除了/不算、停顿符、指代停断、空白折叠、非字符串全空', () => {
  const a = parseQuery('不是兔子那次');
  assert.deepEqual([a.positive, a.negated], ['那次', '兔子']);
  const b = parseQuery('除了兔子，还说了骨头');
  assert.deepEqual([b.positive, b.negated], ['还说了骨头', '兔子']);
  const c = parseQuery('不算兔子。那次');
  assert.deepEqual([c.positive, c.negated], ['那次', '兔子']);
  assert.equal(parseQuery('上次那个事').negated, '');
  assert.equal(parseQuery('上次那个事').positive, '上次那个事');
  assert.equal(parseQuery('  上次   那个事 ').positive, '上次 那个事', 'trim + 空白折叠');
  for (const bad of [null, undefined, 123, {}, [], true]) assert.deepEqual(parseQuery(bad), EMPTY);
});

test('parseQuery 标签：中文词表、显式 emotion:/scene:、越界忽略、按词表顺序去重', () => {
  assert.deepEqual(parseQuery('那个让我很生气的事').labels, { emotion: ['angry'], scene: [] });
  assert.deepEqual(parseQuery('emotion:tired 那次').labels, { emotion: ['tired'], scene: [] });
  assert.deepEqual(parseQuery('emotion:xxx').labels, EMPTY.labels);
  assert.deepEqual(parseQuery('scene:party emotion:tiredness').labels, EMPTY.labels);
  assert.deepEqual(parseQuery('聊天').labels, { emotion: [], scene: ['talk'] });
  assert.deepEqual(parseQuery('生气 聊天 开心 工作 生气 emotion:angry').labels, {
    emotion: ['happy', 'angry'], scene: ['talk', 'work'],
  });
  assert.deepEqual(parseQuery('不是那件让我生气的事').labels.emotion, ['angry'], 'labels 扫原 query');
});

test('parseQuery aliasTerms：expandAliases(positive, aliases)，非普通对象 → []', () => {
  const aliases = deepFreeze({ 妈: '母亲', 母亲: '母亲' });
  assert.deepEqual(parseQuery('还记得我妈那次吗', { aliases }).aliasTerms, ['母亲']);
  assert.deepEqual(parseQuery('还记得我妈那次吗').aliasTerms, []);
  assert.deepEqual(parseQuery('还记得我妈那次吗', { aliases: null }).aliasTerms, []);
  assert.deepEqual(parseQuery('还记得我妈那次吗', { aliases: ['妈'] }).aliasTerms, []);
  assert.deepEqual(parseQuery('不是妈那次', { aliases: { 妈: '母亲' } }).aliasTerms, [], '只扩 positive');
  assert.deepEqual(parseQuery('我妈', { aliases: throwingArray() }).aliasTerms, []);
});

test('filterNegated：去掉 body 含 negated 的 hit，其余保留；不改入参', () => {
  const events = deepFreeze([
    { seq: 1, id: 'a', body: '那天去公园' },
    { seq: 2, id: 'b', body: '看见兔子了' },
    { seq: 4, id: 'd', body: { text: '兔子' } },
  ]);
  const hits = deepFreeze([{ seq: 1, id: 'a' }, { seq: 2, id: 'b' }, { seq: 4, id: 'd' }, { seq: 9, id: 'z' }]);
  const out = filterNegated(events, hits, '兔子');
  assert.deepEqual(out, [{ seq: 1, id: 'a' }, { seq: 4, id: 'd' }, { seq: 9, id: 'z' }]);
  assert.notEqual(out, hits);
  assert.equal(hits.length, 4);
  assert.deepEqual(filterNegated(events, hits, ''), hits, 'negated 空原样拷贝');
  assert.deepEqual(filterNegated(events, [{ id: 'b' }], '兔子'), [], '按 id 兜底匹配');
  assert.deepEqual(filterNegated(events, hits, '兔子了'), [{ seq: 1, id: 'a' }, { seq: 4, id: 'd' }, { seq: 9, id: 'z' }]);
  assert.deepEqual(filterNegated(null, hits, ''), hits);
  assert.deepEqual(filterNegated(events, null, '兔子'), []);
  const sparse = filterNegated(events, new Array(1), '兔子');
  assert.equal(sparse.length, 1);
});

test('labelMatches：只按请求的封闭词表标签命中，matchedTags 升序，排序与 count 对', () => {
  const events = deepFreeze([
    { seq: 5, id: 'e5', ts: 50, tags: ['scene:meal', 'emotion:angry'] },
    { seq: 5, id: 'e1', ts: 51, tags: ['emotion:angry'] },
    { seq: 9, id: 'e9', ts: 90, tags: ['emotion:tired'] },
    { seq: 9, id: 'e2', ts: 91, tags: ['emotion:angry'] },
  ]);
  const one = labelMatches(events, { emotion: ['angry'], scene: [] });
  assert.equal(one.count, 3);
  assert.deepEqual(one.results.map((r) => r.id), ['e2', 'e1', 'e5'], 'seq 降序 → id 升序');
  assert.deepEqual(one.results[0], { seq: 9, id: 'e2', ts: 91, layer: 'label', matchedTags: ['emotion:angry'] });
  const onlyFirst = labelMatches([
    { seq: 2, id: 'm1', ts: 20, tags: ['emotion:angry', 'scene:meal'] },
    { seq: 1, id: 'm2', ts: 10, tags: ['scene:meal'] }], { emotion: ['angry'], scene: [] });
  assert.equal(onlyFirst.count, 1);
  assert.deepEqual(onlyFirst.results, [{ seq: 2, id: 'm1', ts: 20, layer: 'label', matchedTags: ['emotion:angry'] }]);
  const both = labelMatches(
    [{ seq: 1, id: 'x', ts: 1, tags: ['emotion:tired', 'scene:meal', 'emotion:angry', 'scene:work', 'other'] }],
    { emotion: ['angry', 'tired'], scene: ['meal'] },
  );
  assert.deepEqual(both.results[0].matchedTags, ['emotion:angry', 'emotion:tired', 'scene:meal']);
  assert.deepEqual(labelMatches(events, { emotion: ['xxx'], scene: ['party'] }), { results: [], count: 0 });
  assert.deepEqual(labelMatches(events, null), { results: [], count: 0 });
  const sameSeqBadId = labelMatches([
    { seq: 1, id: 5, tags: ['emotion:angry'] }, { seq: 1, id: 3, tags: ['emotion:angry'] },
  ], { emotion: ['angry'] });
  assert.deepEqual(sameSeqBadId.results.map((r) => r.id), [5, 3], '非字符串 id 同类按输入序');
  const mixed = labelMatches([
    { seq: 1, id: 'a', tags: ['emotion:angry'] }, { id: 'b', tags: ['emotion:angry'] },
    { seq: 10, id: 'c', tags: ['emotion:angry'] },
  ], { emotion: ['angry'] });
  assert.deepEqual(mixed.results.map((r) => r.id), ['c', 'a', 'b'], '有限 seq 在前、非有限 seq 在后');
  assert.deepEqual(mixed.results.filter((r) => Number.isFinite(r.seq)).map((r) => r.seq), [10, 1]);
  const idOrder = labelMatches([
    { seq: 1, id: 'b', tags: ['emotion:angry'] }, { seq: 1, id: 7, tags: ['emotion:angry'] },
    { seq: 1, id: 'a', tags: ['emotion:angry'] },
  ], { emotion: ['angry'] });
  assert.deepEqual(idOrder.results.map((r) => r.id), ['a', 'b', 7], '同 seq：字符串 id 升序在前、非字符串在后');
});

test('纯函数与坏输入：深冻结、两次一致、稀疏/getter/撤销 Proxy 不抛', () => {
  const aliases = deepFreeze({ 妈: '母亲' });
  const hits = deepFreeze([{ seq: 2, id: 'b' }]);
  const events = deepFreeze([{ seq: 2, id: 'b', body: '兔子', tags: ['emotion:angry'] }]);
  const labels = deepFreeze({ emotion: ['angry'], scene: [] });
  const realNow = Date.now;
  Date.now = () => { throw new Error('不许读时钟'); };
  try {
    assert.deepEqual(parseQuery('不是兔子那次', { aliases }), parseQuery('不是兔子那次', { aliases }));
    assert.deepEqual(filterNegated(events, hits, '兔子'), []);
    assert.deepEqual(filterNegated(events, hits, '兔子'), []);
    assert.deepEqual(labelMatches(events, labels), labelMatches(events, labels));
    assert.equal(labelMatches(events, labels).count, 1);
  } finally {
    Date.now = realNow;
  }

  assert.doesNotThrow(() => parseQuery('兔子', { aliases: revoked() }));
  assert.deepEqual(parseQuery('兔子', { aliases: revoked() }).aliasTerms, []);
  assert.doesNotThrow(() => filterNegated(revoked(), hits, '兔子'));
  assert.deepEqual(labelMatches(revoked(), labels), { results: [], count: 0 });
  assert.deepEqual(labelMatches(events, { emotion: throwingArray() }), { results: [], count: 0 });
  assert.doesNotThrow(() => labelMatches([{ seq: 1, id: 'a', tags: throwingArray() }], labels));
  assert.doesNotThrow(() => filterNegated(events, throwingArray(), '兔子'));
  assert.doesNotThrow(() => labelMatches([null, 'x', { tags: 'emotion:angry' }], labels));
  const sparseEvents = new Array(2);
  sparseEvents[0] = { seq: 1, id: 'a', tags: ['emotion:angry'] };
  assert.equal(labelMatches(sparseEvents, labels).count, 1);

  const source = readFileSync(new URL('../../src/query.js', import.meta.url), 'utf8');
  assert.ok(!source.includes('node:fs'), '不引 fs');
  assert.ok(!source.includes('Date') && !source.includes('performance'), '不读时钟');
  assert.ok(!source.includes('Math.random') && !source.includes('localeCompare'), '无随机、无 locale 排序');
});
