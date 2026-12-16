import test from 'node:test';
import assert from 'node:assert/strict';

import { search } from '../../src/search.js';
import { isPerchError } from '../../src/errors.js';

const TS = '2026-12-14T10:00:00+08:00';

function ev(seq, body, over = {}) {
  return { seq, id: `e${seq}`, ts: TS, body, tags: [], ...over };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const isBadArg = (err) => isPerchError(err) && err.code === 'E_BAD_ARGUMENT';

test('L0 命中：带 layer/score，同 body 内容重复只留一条', () => {
  const events = [ev(1, '今天去看兔子了'), ev(2, '今天去看兔子了'), ev(3, '吃了饭')];
  const out = search(events, '兔子');
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.deepEqual(out.guesses, []);
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].seq, 1);
  assert.equal(out.results[0].layer, 'L0');
  assert.ok(out.results[0].score > 0);
  assert.ok(!out.results.some((r) => r.seq === 3));
});

test('否定段：positive 命中里 body 含 negated 的被剔除', () => {
  const events = [ev(1, '兔子啃骨头'), ev(2, '兔子跳走了')];
  const out = search(events, '兔子不是骨头');
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.deepEqual(out.results.map((r) => r.seq), [2]);
});

test('纯指代走 L3：layersUsed ["L3"]，结果原样带 layer/anchor', () => {
  const events = [
    ev(1, '说了话', { source: { kind: 'her', person_id: 'p1' } }),
    ev(2, '又说了话', { source: { kind: 'her', person_id: 'p1' } }),
    ev(3, '换了人', { source: { kind: 'her', person_id: 'p2' } }),
  ];
  const out = search(events, '那次');
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.layersUsed, ['L3']);
  assert.deepEqual(out.guesses, []);
  assert.equal(out.results.length, 3);
  assert.ok(out.results.every((r) => r.layer === 'L3'));
  assert.equal(out.results[0].seq, 3);
  assert.equal(out.results[0].anchor, 'entity');
  assert.deepEqual(out.results.map((r) => r.seq), [3, 2, 1]);
});

test('L0 空 → 标签查：layersUsed ["label"]，保留 matchedTags', () => {
  const events = [ev(1, '吃了饭', { tags: ['emotion:angry'] }), ev(2, '去散步')];
  const out = search(events, '生气 那件什么事');
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['label']);
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].seq, 1);
  assert.equal(out.results[0].layer, 'label');
  assert.deepEqual(out.results[0].matchedTags, ['emotion:angry']);
});

test('L0 空 → L2 图：entity 锚定，layersUsed ["L2"]', () => {
  const events = [
    ev(1, '去了河边', { tags: ['entity:兔子', 'entity:骨头'] }),
    ev(2, '回了家', { tags: ['entity:兔子'] }),
  ];
  const out = search(events, '兔子');
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L2']);
  assert.deepEqual(out.results.map((r) => r.seq), [1]);
  assert.equal(out.results[0].layer, 'L2');
  assert.deepEqual(out.results[0].entities, ['兔子', '骨头']);
});

test('L4 换词：与原 query 无字面重叠进 guesses，results 空 → no-match', () => {
  const events = [ev(1, '今天吃了面条')];
  const seen = [];
  const out = search(events, '午饭', { expand: (q) => { seen.push(q); return ['吃了面条']; } });
  assert.deepEqual(seen, ['午饭']);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'no-match');
  assert.deepEqual(out.results, []);
  assert.deepEqual(out.layersUsed, ['L0', 'L2', 'L4']);
  assert.equal(out.guesses.length, 1);
  assert.equal(out.guesses[0].seq, 1);
  assert.equal(out.guesses[0].layer, 'L4');
  assert.equal(out.guesses[0].viaTerm, '吃了面条');
});

test('L4 results 非空：layersUsed ["L4"]，guesses 不进 results', () => {
  const events = [ev(1, '今天不是晴天')];
  const seen = [];
  const out = search(events, '不是兔子', { expand: (q) => { seen.push(q); return ['晴天']; } });
  assert.deepEqual(seen, ['不是兔子']);
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.layersUsed, ['L4']);
  assert.deepEqual(out.results.map((r) => r.seq), [1]);
  assert.equal(out.results[0].layer, 'L4');
  assert.equal(out.results[0].viaTerm, '晴天');
  assert.deepEqual(out.guesses, []);
});

test('全层无命中：abstained:true + no-match，layersUsed 记尝试过的层', () => {
  const events = [ev(1, '今天去公园散步'), ev(2, '晚上看了星星')];
  const out = search(events, '不存在的东西');
  assert.deepEqual(out, {
    results: [], abstained: true, reason: 'no-match', layersUsed: ['L0', 'L2'], guesses: [],
  });
});

test('级联：L0 有命中不进后层（标签 / L2 / L4 都不跑）', () => {
  const events = [
    ev(1, '生气地看兔子', { tags: ['emotion:angry'] }),
    ev(2, '吃了饭', { tags: ['emotion:angry', 'entity:兔子', 'entity:骨头'] }),
  ];
  let expanded = 0;
  const out = search(events, '生气 兔子', { expand: () => { expanded += 1; return ['兔子']; } });
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.deepEqual(out.results.map((r) => r.seq), [1]);
  assert.equal(expanded, 0);
});

test('L0 同 episode 聚合后再排序：同 episode 命中相邻成组', () => {
  const events = [
    ev(1, '郊游', { type: 'episode-split' }),
    ev(2, '兔子在草地', { ts: '2026-12-14T12:00:00+08:00' }),
    ev(3, '河边', { type: 'episode-split' }),
    ev(4, '兔子在河边', { ts: '2026-12-14T11:00:00+08:00' }),
    ev(5, '{"eventSeq":6,"episode":"郊游"}', { type: 'episode-link' }),
    ev(6, '兔子回家了', { ts: '2026-12-14T10:00:00+08:00' }),
  ];
  const out = search(events, '兔子');
  assert.equal(out.abstained, false);
  assert.deepEqual(out.results.map((r) => r.seq), [2, 6, 4]);
  assert.deepEqual(out.results.map((r) => r.episode), ['郊游', '郊游', '河边']);
  assert.ok(out.results.every((r) => r.layer === 'L0'));
});

test('L1：embed 重排带 rerankedBy 且 layersUsed 含 L1；降级回退 agg 不带 L1', () => {
  const events = [
    ev(1, '兔子在草地', { ts: '2026-12-14T12:00:00+08:00' }),
    ev(2, '兔子在河边', { ts: '2026-12-14T11:00:00+08:00' }),
  ];
  const embed = (text) => (text === '兔子' || text.includes('河') ? [0, 1] : [1, 0]);
  const ok = search(events, '兔子', { embed });
  assert.equal(ok.abstained, false);
  assert.deepEqual(ok.layersUsed, ['L0', 'L1']);
  assert.deepEqual(ok.results.map((r) => r.seq), [2, 1]);
  assert.equal(ok.results[0].layer, 'L0');
  assert.equal(ok.results[0].rerankedBy, 'L1');
  assert.equal(ok.results[0].vectorScore, 1);
  const bad = search(events, '兔子', { embed: () => { throw new Error('no model'); } });
  assert.equal(bad.abstained, false);
  assert.deepEqual(bad.layersUsed, ['L0']);
  assert.deepEqual(bad.results.map((r) => r.seq), [1, 2]);
  assert.equal(bad.results[0].layer, 'L0');
  assert.ok(!('rerankedBy' in bad.results[0]));
});

test('参数：limit 非法抛 E_BAD_ARGUMENT；bad events/query → bad-input；limit 0 弃答', () => {
  for (const limit of [-1, 1.5, NaN, Infinity, '10', null]) {
    assert.throws(() => search([], '兔子', { limit }), isBadArg);
  }
  assert.throws(() => search(null, '兔子', { limit: -1 }), isBadArg);
  const badInput = { results: [], abstained: true, reason: 'bad-input', layersUsed: [], guesses: [] };
  assert.deepEqual(search(null, '兔子'), badInput);
  assert.deepEqual(search({}, '兔子'), badInput);
  assert.deepEqual(search([], 123), badInput);
  assert.deepEqual(search([], null), badInput);
  const zero = search([ev(1, '今天去看兔子了')], '兔子', { limit: 0 });
  assert.deepEqual(zero.results, []);
  assert.equal(zero.abstained, true);
  assert.equal(zero.reason, 'no-match');
  assert.deepEqual(zero.layersUsed, ['L0', 'L2']);
});

test('纯函数：深冻结入参不抛、两次结果一致、入参未变', () => {
  const events = deepFreeze([
    ev(1, '兔子在草地', { tags: ['emotion:angry', 'entity:兔子'] }),
    ev(2, '兔子在河边'),
  ]);
  const options = deepFreeze({
    limit: 5,
    embed: (text) => (text.includes('河') ? [0, 1] : [1, 0]),
    expand: () => ['兔子'],
    aliases: { 兔兔: '兔子' },
  });
  const snapshot = JSON.stringify(events);
  const first = search(events, '兔子', options);
  const second = search(events, '兔子', options);
  assert.deepEqual(first, second);
  assert.equal(first.abstained, false);
  assert.equal(JSON.stringify(events), snapshot);
});

test('核心199：感知事件（host-see/look/notice/notice:* 的 see）不参与检索，普通 see 照旧', () => {
  const see = (seq, id, tags, body) => ({ seq, id, ts: TS, type: 'see', action: 'see', tags, body });
  const events = [
    see(1, 'plain', [], '灯塔信号普通看见'),
    see(2, 'hs', ['host-see'], '灯塔信号山峰巡看'),
    see(3, 'lk', ['look'], '灯塔信号夜里张望'),
    see(4, 'nt', ['notice'], '灯塔信号告示贴出'),
    see(5, 'nr', ['notice:recall'], '灯塔信号回收提醒'),
    { seq: 6, id: 'notags', ts: TS, type: 'see', action: 'see', body: '灯塔信号没标牌' },
  ];
  const ids = search(events, '灯塔信号').results.map((r) => r.id).sort();
  assert.deepEqual(ids, ['notags', 'plain']);
  assert.deepEqual(search(events, '夜里').results, []);
  assert.deepEqual(search(events, '灯塔信号', { includeDiary: true }).results.map((r) => r.id).sort(), ['notags', 'plain']);
});
