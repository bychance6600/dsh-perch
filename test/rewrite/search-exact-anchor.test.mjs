// 精确同分桶·锚点优先（M10 exact 桶内次级排序，iter3）：行为测试。
// 背景：EXACT_BONUS 让每条「正文含整段 query」的命中同分（整段必含 query 全部 bigram，纯词面分相同）；
// rankL0 与 aggregateByEpisode 在桶内只按 ts↓、id↑。常见短句命中几十条时，更早、但以整句 query 开头
// （锚点）的那条会被更新的同句挤出 top limit。修复：只对无 episode 归属的 exact 命中槽位做「锚点档优先、档内保序」重排。
import test from 'node:test';
import assert from 'node:assert/strict';

import { search } from '../../src/search.js';
import { EXACT_BONUS } from '../../src/recall.js';

const TS = '2026-12-14T10:00:00+08:00';

function ev(seq, id, body, ts, over = {}) {
  return { seq, id, ts, type: 'utterance', body, tags: [], audience: { kind: 'owner', id: null }, source: { kind: 'her', person_id: null }, ...over };
}
const ids = (out) => out.results.map((r) => r.id);

/** 非锚点：query 夹在正文中间（同分 exact，但不是以整句开头）。 */
const mid = (seq, id, ts, tag) => ev(seq, id, `闲聊几句之后他说${'甲乙丙丁'}，然后又聊了别的事${tag}`, ts);

test('exact 同分桶：更新的「顺带提及」挤满 top5 时，更早的「以整句 query 开头」仍进 top5', () => {
  const events = [
    ev(1, 'gold', '甲乙丙丁，我一直记着这件事。', '2026-01-01T00:00:00.000Z'),
    mid(2, 'n1', '2026-02-01T00:00:00.000Z', '一'),
    mid(3, 'n2', '2026-02-02T00:00:00.000Z', '二'),
    mid(4, 'n3', '2026-02-03T00:00:00.000Z', '三'),
    mid(5, 'n4', '2026-02-04T00:00:00.000Z', '四'),
    mid(6, 'n5', '2026-02-05T00:00:00.000Z', '五'),
    mid(7, 'n6', '2026-02-06T00:00:00.000Z', '六'),
  ];
  const out = search(events, '甲乙丙丁', { limit: 5 });
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.equal(out.results.length, 5, '仍按 limit 截断，不补');
  // 同分桶内重排：score 一律 ≥ EXACT_BONUS 且完全相等（只改次序、不改分）
  assert.ok(out.results.every((r) => r.score === out.results[0].score && r.score >= EXACT_BONUS), 'exact 同分不被改动');
  assert.equal(out.results[0].id, 'gold', '锚点以整句 query 开头，排进同分桶最前');
  assert.deepEqual(ids(out).slice(1), ['n6', 'n5', 'n4', 'n3'], '非锚点档内沿用 rankL0 原序（ts↓）');
});

test('exact 同分桶：锚点档内沿用原序（ts↓、同 ts 时 id↑），非锚点整体排后', () => {
  const events = [
    ev(1, 'anchorOld', '甲乙丙丁，这是较早的锚点。', '2026-01-01T00:00:00.000Z'),
    ev(2, 'anchorNew', '甲乙丙丁，这是较新的锚点。', '2026-01-03T00:00:00.000Z'),
    ev(3, 'anchorTieB', '甲乙丙丁，同刻的锚点二。', '2026-01-02T00:00:00.000Z'),
    ev(4, 'anchorTieA', '甲乙丙丁，同刻的锚点一。', '2026-01-02T00:00:00.000Z'),
    mid(5, 'midNew', '2026-02-02T00:00:00.000Z', '甲'),
    mid(6, 'midOld', '2026-02-01T00:00:00.000Z', '乙'),
  ];
  const out = search(events, '甲乙丙丁');
  assert.deepEqual(ids(out), ['anchorNew', 'anchorTieA', 'anchorTieB', 'anchorOld', 'midNew', 'midOld']);
  assert.ok(out.results.every((r) => r.score === out.results[0].score), '全桶同分');
});

test('非 exact 命中与非同分排序不受影响：4 字以下无 exact 桶，照旧 ts↓、id↑', () => {
  const events = [
    ev(1, 'a', '今晚去看兔子。', '2026-01-01T00:00:00.000Z'),
    ev(2, 'b', '兔子跳走了。', '2026-01-03T00:00:00.000Z'),
    ev(3, 'c', '兔子在草地。', '2026-01-02T00:00:00.000Z'),
  ];
  const out = search(events, '兔子');
  assert.deepEqual(ids(out), ['b', 'c', 'a'], '2 字 query 不进 exact 桶，顺序原样');
  assert.ok(out.results.every((r) => r.score < EXACT_BONUS));
  // 4 字 query：exact 命中仍整桶排在非 exact 命中之前
  const mixed = [
    ev(1, 'part', '今天只提到甲乙两字。', '2026-03-01T00:00:00.000Z'),
    mid(2, 'mid', '2026-02-01T00:00:00.000Z', '丙'),
    ev(3, 'anchor', '甲乙丙丁，这是锚点。', '2026-01-01T00:00:00.000Z'),
  ];
  const out2 = search(mixed, '甲乙丙丁');
  assert.deepEqual(ids(out2), ['anchor', 'mid', 'part']);
  assert.ok(out2.results[0].score >= EXACT_BONUS && out2.results[0].score === out2.results[1].score);
  assert.ok(out2.results[2].score < EXACT_BONUS);
});

test('episode 组不被拆散、位置不动：只交换「无 episode 归属」的精确槽位', () => {
  // seq 在首个 episode-split 之前的两条没有 episode 归属（孤立）；split 之后的两条同属「一个话题」。
  const events = [
    ev(1, 'isoMid', '闲聊几句之后他说甲乙丙丁，然后又聊了别的事三', '2026-01-02T00:00:00.000Z'),
    ev(2, 'isoAnchor', '甲乙丙丁，我一直记着这件事。', '2026-01-01T00:00:00.000Z'),
    ev(3, 'split', '一个话题', TS, { type: 'episode-split' }),
    ev(4, 'epNewer', '闲聊几句之后他说甲乙丙丁，然后又聊了别的事一', '2026-02-02T00:00:00.000Z'),
    ev(5, 'epOlder', '闲聊几句之后他说甲乙丙丁，然后又聊了别的事二', '2026-02-01T00:00:00.000Z'),
  ];
  const out = search(events, '甲乙丙丁');
  assert.deepEqual(ids(out), ['epNewer', 'epOlder', 'isoAnchor', 'isoMid'], 'episode 组仍占前两位相邻；两个孤立槽位内锚点优先');
  assert.equal(out.results[0].episode, '一个话题');
  assert.equal(out.results[1].episode, '一个话题');
  assert.equal(out.results[2].episode, null);
  assert.equal(out.results[3].episode, null);
});

test('锚点判定与 rankL0 同一规范化口径（NFKC、大小写、空白折叠、trim）', () => {
  const events = [
    ev(1, 'fullwidth', '　ＡＬＰＨＡ　ＢＥＴＡ，全角大写且带前导空白。', '2026-01-01T00:00:00.000Z'),
    ev(2, 'midAnchor', '前面先说了一句话，然后才说 alpha beta，这是中间提及。', '2026-02-01T00:00:00.000Z'),
    ev(3, 'midNewer', '另一个人接着聊 alpha beta，这是更晚的中间提及。', '2026-03-01T00:00:00.000Z'),
  ];
  const out = search(events, 'Alpha Beta');
  assert.deepEqual(ids(out), ['fullwidth', 'midNewer', 'midAnchor']);
  assert.ok(out.results.every((r) => r.score === out.results[0].score && r.score >= EXACT_BONUS));
});

test('不抛：取不到正文的命中按非锚点处理（保持原序），坏选项照旧', () => {
  // 命中来自事件，锚点判定按 seq 优先、id 其次还原；events 里 body 非字符串的条目不抛。
  const events = [
    { seq: 1, id: 'noBody', ts: '2026-01-01T00:00:00.000Z', type: 'utterance', tags: [] },
    mid(2, 'n1', '2026-02-01T00:00:00.000Z', '一'),
  ];
  const out = search(events, '甲乙丙丁');
  assert.deepEqual(ids(out), ['n1'], '无 body 的条目本就不进 L0 候选，不抛');
  const out2 = search([mid(2, 'n1', '2026-02-01T00:00:00.000Z', '一')], '甲乙丙丁');
  assert.deepEqual(ids(out2), ['n1']);
});

test('多命中进 exactAnchorOrder：一条锚点候选取正文时 getter 抛错 → 按非锚点保持原序，不抛，其它锚点仍优先', () => {
  // 需要「rankL0 能命中（前几次读 body 正常）但锚点判定那次读 body 失败」的条目：
  // body getter 前 5 次（rankL0 四次 + dedupeHits 一次）返回正常正文，之后抛错。
  // 它的正文以整句 query 开头、时间最新——若可读会抢到第一；降级后必须留在非锚点档的原位置（排在其它非锚点之前、真锚点之后）。
  const reads = { count: 0, thrown: 0 };
  const BAD_BODY = '甲乙丙丁，这条本来像锚点，但锚点判定时取不到正文。';
  const flaky = ev(11, 'badGetter', '', '2026-03-01T00:00:00.000Z');
  Object.defineProperty(flaky, 'body', { enumerable: true, configurable: true, get() { reads.count += 1; if (reads.count <= 5) return BAD_BODY; reads.thrown += 1; throw new Error('body unavailable'); } });
  const events = [
    ev(10, 'anchorEarly', '甲乙丙丁，这是很久以前的锚点原话。', '2026-01-01T00:00:00.000Z'),
    flaky,
    mid(12, 'n3', '2026-02-03T00:00:00.000Z', '三'),
    mid(13, 'n2', '2026-02-02T00:00:00.000Z', '二'),
    mid(14, 'n1', '2026-02-01T00:00:00.000Z', '一'),
  ];
  let out;
  assert.doesNotThrow(() => { out = search(events, '甲乙丙丁', { limit: 5 }); });
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.ok(out.results.some((r) => r.id === 'badGetter'), '取正文失败的条目仍在命中里（前几次读取成功进了 L0）');
  assert.ok(reads.count >= 6 && reads.thrown >= 1, '确实走到了锚点判定那次取正文并抛错（rankL0 命中 + exactAnchorOrder 还原事件）');
  // 降级后的顺序：真锚点 anchorEarly 被提到最前；badGetter 在非锚点档内保持 rankL0 原序（它最新，本就在非锚点最前）。
  assert.deepEqual(ids(out), ['anchorEarly', 'badGetter', 'n3', 'n2', 'n1']);
  assert.ok(out.results.every((r) => r.score === out.results[0].score && r.score >= EXACT_BONUS), '同分桶：只改次序、不改分');
  // 对照：同样的正文改为普通可读条目时它是锚点，会排第一（证明上面的降级确实由取正文失败触发）。
  const readable = ev(11, 'badGetter', BAD_BODY, '2026-03-01T00:00:00.000Z');
  const ctrl = search([events[0], readable, events[2], events[3], events[4]], '甲乙丙丁', { limit: 5 });
  assert.deepEqual(ids(ctrl), ['badGetter', 'anchorEarly', 'n3', 'n2', 'n1']);
});
