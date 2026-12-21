import test from 'node:test';
import assert from 'node:assert/strict';
import { graphView } from '../../src/graph.js';
import { selfPage } from '../../src/selfpage.js';
import { impressions, peopleKnown } from '../../src/impression.js';
import { aliasTable } from '../../src/indexing.js';

const TS = '2026-12-14T10:00:00+08:00';
const TS2 = '2026-12-14T11:00:00+08:00';
const TS3 = '2026-12-15T09:30:00+08:00';
const HER = { kind: 'her', person_id: null };

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function keysOf(value) {
  const seen = [];
  const walk = (v) => {
    if (v !== null && typeof v === 'object') {
      for (const k of Object.keys(v)) { seen.push(k); walk(v[k]); }
    }
  };
  walk(value);
  return seen;
}

function boom(base, key, message) {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}

const ev = (seq, over = {}) => ({
  id: `ev-${seq}`, seq, type: 'utterance', ts: TS, body: `正文 ${seq}`, refs: [`ev-${seq}`],
  tags: [], source: HER, audience: { kind: 'owner', id: null }, action: 'say', ...over,
});

function sample() {
  return [
    ev(1),
    ev(2, { type: 'think', action: 'think' }),
    ev(3, { type: 'see', action: 'see' }),
    ev(4, { type: 'do', action: 'do' }),
    ev(5, { action: null, ts: TS3 }),
    ev(6, { tags: ['impression', 'impression:p1'] }),
    ev(7, { type: 'revise', action: null, refs: ['ev-1', 'ev-6'], ts: TS2 }),
    ev(8, { source: { kind: 'owner', person_id: 'p9' }, audience: { kind: 'person', id: 'p2' }, action: null }),
    ev(9, { type: 'entity-alias-confirmed', body: JSON.stringify({ alias: '阿云', canonical: '云雀' }), action: null }),
    ev(10, { tags: ['self-statement'], body: '我是我' }),
    ev(11, { type: 'refusal', body: '不', action: null }),
    ev(12, { tags: ['milestone'], body: '里程碑', action: null }),
  ];
}

const revise = (seq, id, refs) => ({
  id, seq, type: 'revise', ts: TS, body: '改口', refs, tags: [], source: HER, action: null,
});

test('空数组：overview 全 0/null、self 三空、impressions/people 空、aliases {}、revisionLinks []', () => {
  assert.deepEqual(graphView([]), {
    overview: { events: 0, firstTs: null, lastTs: null, byAction: { say: 0, see: 0, think: 0, do: 0 }, noAction: 0 },
    self: { statements: [], boundaries: [], milestones: [] },
    impressions: [],
    people: [],
    aliases: {},
    revisionLinks: [],
    problems: [],
  });
});

test('组合事件：overview 计数、byAction/noAction、firstTs/lastTs 与各清单', () => {
  const g = graphView(sample());
  assert.deepEqual(g.overview, {
    events: 12, firstTs: TS, lastTs: TS3, byAction: { say: 3, see: 1, think: 1, do: 1 }, noAction: 6,
  });
  assert.deepEqual(g.problems, []);
  assert.deepEqual(g.self.statements.map((s) => s.id), ['ev-10']);
  assert.deepEqual(g.self.boundaries.map((s) => s.id), ['ev-11']);
  assert.deepEqual(g.self.milestones.map((s) => s.id), ['ev-12']);
  assert.deepEqual(g.impressions.map((i) => i.id), ['ev-6']);
  assert.equal(g.impressions[0].subject, 'p1');
  assert.equal(g.impressions[0].status, 'revised');
  assert.equal(g.impressions[0].revisedBy, 'ev-7');
  assert.deepEqual(g.people, [
    { personId: 'p2', lastSeq: 8, lastTs: TS },
    { personId: 'p9', lastSeq: 8, lastTs: TS },
  ]);
  assert.deepEqual(g.aliases, { 阿云: '云雀' });
  assert.deepEqual(g.revisionLinks, [
    { from: 'ev-1', to: 'ev-7' },
    { from: 'ev-6', to: 'ev-7' },
  ]);
});

test('复用断言：self/impressions/people/aliases 深等于三个既有模块的结果', () => {
  const events = sample();
  const g = graphView(events);
  assert.deepEqual(g.self, selfPage(events));
  assert.deepEqual(g.impressions, impressions(events).items);
  assert.deepEqual(g.people, peopleKnown(events).people);
  assert.deepEqual(g.aliases, aliasTable(events).aliases);
});

test('revisionLinks：按 seq 升序、同 seq 按出现顺序、refs 顺序；坏条目跳过', () => {
  const out = graphView([
    revise(9, 'r9', ['b', 7, 'c']),
    revise(3, 'r3', ['a']),
    revise(5, 'r5', ['m', 'n']),
    revise(5, 'r5b', ['z']),
    revise(4, '', ['skip']),
    revise(6, 'r6', 'nope'),
    { id: 'noseq', type: 'revise', refs: ['q'], source: HER },
  ]);
  assert.deepEqual(out.revisionLinks, [
    { from: 'a', to: 'r3' },
    { from: 'm', to: 'r5' },
    { from: 'n', to: 'r5' },
    { from: 'z', to: 'r5b' },
    { from: 'b', to: 'r9' },
    { from: 'c', to: 'r9' },
  ]);
  for (const link of out.revisionLinks) {
    assert.equal(typeof link.from, 'string');
    assert.equal(typeof link.to, 'string');
  }
});

test('坏 ts 不算 firstTs/lastTs；没有有效 ts 时为 null', () => {
  const out = graphView([
    ev(1, { ts: TS2 }),
    ev(2, { ts: TS }),
    ev(3, { ts: '坏' }),
    ev(4, { ts: 123 }),
    ev(5, { ts: undefined }),
  ]);
  assert.equal(out.overview.events, 5);
  assert.equal(out.overview.firstTs, TS);
  assert.equal(out.overview.lastTs, TS2);
  const none = graphView([ev(1, { ts: '坏' }), ev(2, { ts: 42 })]);
  assert.equal(none.overview.firstTs, null);
  assert.equal(none.overview.lastTs, null);
});

test('结果递归扫描不含 score/weight/confidence/rank 键', () => {
  const keys = keysOf(graphView(sample()));
  assert.ok(keys.length > 0);
  for (const banned of ['score', 'weight', 'confidence', 'rank']) {
    assert.ok(!keys.includes(banned), `结果不应出现键 ${banned}`);
  }
});

test('纯函数 + 只读：两次 JSON 相同、深冻结入参不抛；稀疏 / null 条目 / 撤销 Proxy 的 tags / 非数组不抛', () => {
  const frozen = deepFreeze(sample());
  const first = graphView(frozen);
  const second = graphView(frozen);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(first, graphView(sample()));

  assert.deepEqual(graphView(new Array(1)), graphView([]));
  assert.equal(graphView([null, ev(1), 'x', 7]).overview.events, 1);
  const nonArray = { ...graphView([]), problems: [{ from: 'graph', why: 'events 不是数组' }] };
  for (const bad of [null, undefined, 'x', 7, {}]) {
    assert.deepEqual(graphView(bad), nonArray);
    assert.ok(graphView(bad).problems.length > 0);
  }

  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  const tagged = ev(1, { tags: revoked.proxy });
  assert.doesNotThrow(() => graphView([tagged]));
  const g = graphView([tagged]);
  assert.equal(g.overview.events, 1);
  assert.ok(g.problems.length > 0);
  assert.ok(g.problems.every((p) => typeof p.from === 'string' && typeof p.why === 'string'));

  const revokedEvents = Proxy.revocable([], {});
  revokedEvents.revoke();
  assert.doesNotThrow(() => graphView(revokedEvents.proxy));
});

test('problems：合并子口径并带 from 标记；graph 自己发现的问题 from:graph', () => {
  const out = graphView([
    ev(1, { tags: ['self-statement'], refs: [] }),
    ev(2, { type: 'refusal', body: '' }),
    ev(3, { tags: ['milestone'], body: '' }),
    ev(4, { tags: ['impression', 'impression:p1'], refs: [] }),
    boom(ev(5), 'source', 'source 炸了'),
    ev(6, { type: 'entity-alias-confirmed', body: '不是 JSON' }),
    boom(ev(7), 'action', 'action 炸了'),
  ]);
  for (const p of out.problems) {
    assert.ok(['self', 'impressions', 'people', 'aliases', 'graph'].includes(p.from), `from 不合法：${p.from}`);
    assert.equal(typeof p.why, 'string');
    assert.ok(p.why.length > 0);
  }
  const froms = new Set(out.problems.map((p) => p.from));
  for (const expected of ['self', 'impressions', 'people', 'aliases', 'graph']) {
    assert.ok(froms.has(expected), `缺少来自 ${expected} 的问题`);
  }
  const graphProblem = out.problems.find((p) => p.from === 'graph');
  assert.equal(graphProblem.seq, 7);
  assert.ok(graphProblem.why.includes('action 炸了'));
});
