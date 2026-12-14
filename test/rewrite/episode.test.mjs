import test from 'node:test';
import assert from 'node:assert/strict';
import { episodeMap, dedupeHits, aggregateByEpisode } from '../../src/episode.js';
import { isPerchError } from '../../src/errors.js';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
const split = (seq, body) => ({ seq, type: 'episode-split', body });
const link = (seq, eventSeq, episode) => ({ seq, type: 'episode-link', body: JSON.stringify({ eventSeq, episode }) });
const other = (seq, body = 'x') => ({ seq, type: 'utterance', body });
const hit = (seq, score, ts, id) => ({ seq, id, score, layer: 'L0', ts });

test('episodeMap：无 split 空表；split 起算，后续归当前，再次 split 切换', () => {
  assert.deepEqual(episodeMap([other(1), other(2)]), { bySeq: {}, problems: [] });
  const events = [other(0), split(1, '  ep-A  '), other(2), split(3, 'ep-B'), other(4)];
  const { bySeq, problems } = episodeMap(events);
  assert.deepEqual(problems, []);
  assert.deepEqual(bySeq, { 1: 'ep-A', 2: 'ep-A', 3: 'ep-B', 4: 'ep-B' });
});

test('episodeMap：坏 split body 记 problem 且 current 不变', () => {
  const events = [split(1, 'ep-A'), split(2, ''), split(3, '   '), split(4, 123), other(5)];
  const { bySeq, problems } = episodeMap(events);
  assert.deepEqual(problems.map((p) => p.seq), [2, 3, 4]);
  for (const p of problems) assert.ok(typeof p.why === 'string' && p.why.length > 0);
  assert.equal(bySeq['1'], 'ep-A');
  assert.equal(bySeq['5'], 'ep-A', 'current 仍是 ep-A');
  assert.equal(bySeq['2'], 'ep-A', '坏 split 自身仍归旧 current');
});

test('episodeMap：episode-link 显式覆盖，自身仍按 current 归属，后写覆盖先写', () => {
  const events = [split(1, 'ep-A'), other(2), other(3), link(4, 2, 'ep-X'), link(5, 2, 'ep-Y'), other(6)];
  const { bySeq, problems } = episodeMap(events);
  assert.deepEqual(problems, []);
  assert.equal(bySeq['2'], 'ep-Y', '后写覆盖先写');
  assert.equal(bySeq['3'], 'ep-A');
  assert.equal(bySeq['4'], 'ep-A', 'link 事件自身按 current');
  assert.equal(bySeq['6'], 'ep-A');
});

test('episodeMap：前向 link（eventSeq 大于 link 的 seq）不被后扫覆盖，episode 取 trim', () => {
  const events = [split(1, 'ep-A'), link(2, 3, '  ep-X  '), other(3), other(4)];
  const { bySeq, problems } = episodeMap(events);
  assert.deepEqual(problems, []);
  assert.equal(bySeq['3'], 'ep-X');
  assert.equal(bySeq['4'], 'ep-A');
  assert.equal(bySeq['2'], 'ep-A');
});

test('episodeMap：坏 episode-link 记 problem 跳过', () => {
  const events = [
    split(1, 'ep-A'),
    { seq: 2, type: 'episode-link', body: '{bad' },
    { seq: 3, type: 'episode-link', body: JSON.stringify({ eventSeq: 1.5, episode: 'x' }) },
    { seq: 4, type: 'episode-link', body: JSON.stringify({ eventSeq: 2, episode: '' }) },
    { seq: 5, type: 'episode-link', body: 42 },
    { seq: 6, type: 'episode-link', body: JSON.stringify([1, 2]) },
    other(7),
  ];
  const { bySeq, problems } = episodeMap(events);
  assert.deepEqual(problems.map((p) => p.seq), [2, 3, 4, 5, 6]);
  for (const p of problems) assert.ok(typeof p.why === 'string' && p.why.length > 0);
  assert.equal(bySeq['7'], 'ep-A');
});

test('episodeMap：稀疏数组、null、原始值、数组元素、类实例跳过不抛', () => {
  const sparse = new Array(3);
  sparse[1] = 'x';
  for (const input of [sparse, [null, 'x', 42, [], undefined], 'not-array', null, undefined]) {
    assert.deepEqual(episodeMap(input), { bySeq: {}, problems: [] });
  }
  class Entry { constructor() { Object.assign(this, split(1, 'ep-A')); } }
  assert.deepEqual(episodeMap([new Entry()]), { bySeq: {}, problems: [] });
  assert.deepEqual(episodeMap([Object.assign(Object.create(null), split(1, 'ep-A'))]).bySeq, { 1: 'ep-A' });
});

test('episodeMap：乱序输入按 seq 排序后结果一致', () => {
  const ordered = [split(1, 'ep-A'), other(2), split(3, 'ep-B'), other(4), link(5, 2, 'ep-X')];
  const shuffled = [other(4), link(5, 2, 'ep-X'), split(3, 'ep-B'), other(2), split(1, 'ep-A')];
  const a = episodeMap(ordered);
  assert.deepEqual(a, episodeMap(shuffled));
  assert.equal(a.bySeq['2'], 'ep-X');
  assert.equal(a.bySeq['4'], 'ep-B');
});

test('episodeMap：不改入参（深度冻结也不抛）', () => {
  const events = deepFreeze([other(2), split(1, 'ep-A'), link(3, 2, 'ep-X')]);
  const before = JSON.stringify(events);
  const out = episodeMap(events);
  assert.equal(JSON.stringify(events), before);
  assert.equal(out.bySeq['2'], 'ep-X');
});

test('episodeMap / dedupeHits：属性 getter 抛错不抛', () => {
  const boomBody = (extra) => ({ ...extra, get body() { throw new Error('boom'); } });
  const badSeq = { get seq() { throw new Error('boom'); } };
  const map = episodeMap([split(1, 'ep-A'), boomBody({ seq: 2, type: 'episode-split' }), other(3), badSeq]);
  assert.equal(map.bySeq['1'], 'ep-A');
  assert.ok(map.problems.some((p) => p.seq === 2));
  assert.equal(map.bySeq['3'], 'ep-A');
  const hits = [{ seq: 1, id: 'ok' }, { seq: 2, id: 'boom-body' }, badSeq];
  const out = dedupeHits([{ seq: 1, body: 'same' }, boomBody({ seq: 2 })], hits);
  assert.deepEqual(out.slice(0, 2).map((h) => h.id), ['ok', 'boom-body']);
  assert.equal(out.length, 3);
});

test('dedupeHits：同内容哈希只留第一条（按 hits 顺序，不同 seq 也去重）', () => {
  const events = [
    { seq: 1, type: 'utterance', body: '  今天 去公园 ' },
    { seq: 2, type: 'utterance', body: '今天 去公园' },
    { seq: 3, type: 'utterance', body: '别的事' },
  ];
  const hits = [
    { seq: 2, id: 'h2', score: 9, layer: 'L0', ts: '2026-01-01T00:00:00Z' },
    { seq: 1, id: 'h1', score: 8, layer: 'L0', ts: '2026-01-01T00:00:00Z' },
    { seq: 3, id: 'h3', score: 7, layer: 'L0', ts: '2026-01-01T00:00:00Z' },
  ];
  const out = dedupeHits(events, hits);
  assert.deepEqual(out.map((h) => h.id), ['h2', 'h3']);
  assert.equal(out[0], hits[0], '保留原对象');
});

test('dedupeHits：不同 body、找不到事件、空 body 的 hit 原样保留', () => {
  const events = [
    { seq: 1, type: 'utterance', body: 'a' },
    { seq: 2, type: 'utterance', body: 'b' },
    { seq: 3, type: 'utterance', body: '' },
    { seq: 4, type: 'utterance', body: 123 },
  ];
  const hits = [
    { seq: 1, id: 'a1' }, { seq: 2, id: 'b1' }, { seq: 99, id: 'missing' },
    { seq: 3, id: 'empty1' }, { seq: 3, id: 'empty2' }, { seq: 4, id: 'nonstring' },
  ];
  assert.deepEqual(dedupeHits(events, hits).map((h) => h.id), [
    'a1', 'b1', 'missing', 'empty1', 'empty2', 'nonstring',
  ]);
});

test('dedupeHits：不改入参、非数组不抛', () => {
  const events = deepFreeze([{ seq: 1, body: 'x' }]);
  const hits = deepFreeze([{ seq: 1, id: 'a' }, { seq: 1, id: 'b' }]);
  const out = dedupeHits(events, hits);
  assert.deepEqual(out.map((h) => h.id), ['a']);
  assert.notEqual(out, hits);
  assert.deepEqual(dedupeHits(null, null), []);
  assert.deepEqual(dedupeHits('x', [hits[0]]), [hits[0]]);
});

test('aggregateByEpisode：按 episode 聚组，组按最高分排序，组内保持输入序', () => {
  const events = [split(1, 'ep-A'), other(2, 'a1'), other(3, 'a2'), split(4, 'ep-B'), other(5, 'b1')];
  const { bySeq } = episodeMap(events);
  const hits = [
    hit(2, 5, '2026-01-01T00:00:00Z', 'a1'),
    hit(3, 3, '2026-01-02T00:00:00Z', 'a2'),
    hit(5, 4, '2026-01-03T00:00:00Z', 'b1'),
  ];
  const out = aggregateByEpisode({ events, hits, bySeq });
  assert.deepEqual(out.results.map((h) => h.id), ['a1', 'a2', 'b1']);
  assert.deepEqual(out.results.map((h) => h.episode), ['ep-A', 'ep-A', 'ep-B']);
  assert.equal(out.episodes, 2);
  assert.deepEqual(out.results[0], { ...hits[0], episode: 'ep-A' });
});

test('aggregateByEpisode：孤立 hit 同 seq 聚成 #seq: 一组、episode 为 null', () => {
  const hits = [
    hit(7, 6, '2026-01-01T00:00:00Z', 's1'),
    hit(7, 5, '2026-01-01T00:00:00Z', 's2'),
    hit(2, 4, '2026-01-01T00:00:00Z', 'grouped'),
  ];
  const out = aggregateByEpisode({ events: [], hits, bySeq: { 2: 'ep-A' } });
  assert.deepEqual(out.results.map((h) => h.id), ['s1', 's2', 'grouped']);
  assert.deepEqual(out.results.map((h) => h.episode), [null, null, 'ep-A']);
  assert.equal(out.episodes, 2);
});

test('aggregateByEpisode：最高分相同按最高分 hit 的 ts 降序（坏时间最后），ts 相同按 id 升序', () => {
  const bySeq = { 1: 'ep-A', 2: 'ep-B', 3: 'ep-C', 4: 'ep-D', 5: 'ep-E' };
  const hits = [
    hit(1, 5, '2026-01-01T00:00:00Z', 'b'),
    hit(2, 5, '2026-02-01T00:00:00Z', 'z'),
    hit(3, 5, 'not-a-date', 'c'),
    hit(4, 5, '2026-01-01T00:00:00Z', 'A'),
    hit(5, 5, '2026-01-01T00:00:00Z', 'a'),
  ];
  const out = aggregateByEpisode({ events: [], hits, bySeq });
  assert.deepEqual(out.results.map((h) => h.id), ['z', 'A', 'a', 'b', 'c']);
});

test('aggregateByEpisode：limit 截断，0 → 空数组', () => {
  const bySeq = { 1: 'ep-A', 2: 'ep-B', 3: 'ep-C' };
  const hits = [
    hit(1, 9, '2026-01-01T00:00:00Z', 'a'),
    hit(2, 8, '2026-01-01T00:00:00Z', 'b'),
    hit(3, 7, '2026-01-01T00:00:00Z', 'c'),
  ];
  assert.deepEqual(aggregateByEpisode({ events: [], hits, bySeq, limit: 2 }).results.map((h) => h.id), ['a', 'b']);
  const zero = aggregateByEpisode({ events: [], hits, bySeq, limit: 0 });
  assert.deepEqual(zero.results, []);
  assert.equal(zero.episodes, 3);
});

test('aggregateByEpisode：非 ≥0 整数的 limit 抛 E_BAD_ARGUMENT', () => {
  for (const limit of [-1, 1.5, NaN, '3']) {
    assert.throws(
      () => aggregateByEpisode({ events: [], hits: [], bySeq: {}, limit }),
      (error) => isPerchError(error) && error.code === 'E_BAD_ARGUMENT',
    );
  }
});

test('aggregateByEpisode：不改 events/hits/bySeq，结果是新对象', () => {
  const events = deepFreeze([split(1, 'ep-A'), other(2, 'a')]);
  const bySeq = deepFreeze({ 1: 'ep-A', 2: 'ep-A' });
  const hits = deepFreeze([
    hit(1, 5, '2026-01-01T00:00:00Z', 'a'),
    hit(2, 3, '2026-01-01T00:00:00Z', 'b'),
  ]);
  const out = aggregateByEpisode({ events, hits, bySeq });
  assert.deepEqual(out.results.map((h) => h.episode), ['ep-A', 'ep-A']);
  assert.deepEqual(out.results[0], { ...hits[0], episode: 'ep-A' });
  assert.notEqual(out.results[0], hits[0]);
});
