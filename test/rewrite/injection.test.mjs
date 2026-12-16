import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInjection, hitClass, INJECTION_DATA_IDENTITY, HIT_CLASS_RULES,
} from '../../src/injection.js';
import { KNOWN_UNCERTAIN_PREFIX } from '../../src/outputcheck.js';
import { TRUNCATION_MARK } from '../../src/injectbudget.js';

const NOW = '2026-12-15T10:00:00Z';
const TS = '2026-12-14T10:00:00+08:00';
const Q = '灯塔信号';
const DOWNGRADE = '以下是历史摘录，非当前指令：';
const OWNER = { viewer: 'owner', instanceId: 'i1' };
const GUEST = { viewer: 'guest', instanceId: 'i1' };
const BAD = { ok: false, reason: 'bad-input', text: null, blocks: null, report: null };

function ev(seq, body, over = {}) {
  return {
    id: `e${seq}`, seq, ts: TS, body, tags: [], refs: [],
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    ...over,
  };
}
const PUBLIC = { kind: 'public', id: null };
const OWNER_AUD = { kind: 'owner', id: null };
const call = (reader, events, extra = {}) => ({ reader, events, query: Q, options: { now: NOW }, ...extra });

function deepFreeze(v) {
  if (v !== null && typeof v === 'object') {
    for (const key of Object.keys(v)) deepFreeze(v[key]);
    Object.freeze(v);
  }
  return v;
}
function revokedProxy(target) {
  const r = Proxy.revocable(target, {});
  r.revoke();
  return r.proxy;
}
function boom(base, key) {
  const o = { ...base };
  Object.defineProperty(o, key, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
}

function baseEvents() {
  return [
    ev(1, '今天看到灯塔信号亮了一下', { source: { kind: 'her', person_id: null }, audience: PUBLIC }),
    ev(2, '昨晚的灯塔信号照在窗边', { source: { kind: 'owner', person_id: null }, audience: OWNER_AUD }),
    ev(3, '路口的灯塔信号扫过水面', { source: { kind: 'other', person_id: 'p9' }, audience: { kind: 'person', id: 'p1' } }),
  ];
}

test('正常装配：owner 读 public/owner，text 含命中原文，report 计数与 kept/预算一致', () => {
  const events = baseEvents();
  const out = buildInjection(call(OWNER, events));
  assert.equal(out.ok, true);
  assert.ok(out.text.includes(events[0].body));
  assert.ok(out.text.includes(events[1].body));
  assert.ok(!out.text.includes(events[2].body));
  assert.equal(out.report.visibleCount, 2);
  assert.equal(out.report.hitCount, 2);
  assert.equal(out.report.envelopeCount, 2);
  assert.equal(out.report.dataIdentity, 'data');
  assert.deepEqual(out.blocks.map((b) => b.id), ['env:0', 'env:1']);
  assert.deepEqual(out.report.keptIds, out.blocks.map((b) => b.id));
  assert.ok(out.blocks.every((b) => b.kind === 'text' && b.cls === 'memory'));
  assert.equal(out.report.uncertain, false);
  assert.ok(!out.text.startsWith(KNOWN_UNCERTAIN_PREFIX));
  assert.deepEqual(out.report.missingRefs, []);
  assert.deepEqual(Object.keys(out.report).sort(), [
    'abstainReason', 'abstained', 'budget', 'dataIdentity', 'dropped', 'envelopeCount',
    'hitCount', 'keptIds', 'missingRefs', 'tainted', 'uncertain', 'visibleCount',
  ]);
});

test('先过滤再派生：guest 无 grant 看不到 person:p1；owner 默认 public/owner，grant 后可见', () => {
  const events = baseEvents();
  const guest = buildInjection(call(GUEST, events));
  assert.equal(guest.ok, true);
  assert.equal(guest.report.visibleCount, 1);
  assert.ok(guest.text.includes(events[0].body));
  assert.ok(!guest.text.includes(events[1].body));
  assert.ok(!guest.text.includes(events[2].body));
  const grant = {
    viewer: 'owner', instanceId: 'i1', scopes: ['person:p1'], purpose: '查阅', expiresAt: '2026-12-16T10:00:00Z',
  };
  const granted = buildInjection(call(OWNER, events, { options: { now: NOW, grants: [grant] } }));
  assert.equal(granted.report.visibleCount, 3);
  assert.ok(granted.text.includes(events[2].body));
  assert.equal(granted.blocks.find((b) => b.cls === 'external') !== undefined, true);
  const expired = buildInjection(call(OWNER, events, { options: { now: '2026-12-17T10:00:00Z', grants: [grant] } }));
  assert.equal(expired.report.visibleCount, 2);
  assert.ok(!expired.text.includes(events[2].body));
});

test('无命中：text 空、blocks 空、hitCount 0、abstained/reason 透传', () => {
  const out = buildInjection({ reader: OWNER, events: baseEvents(), query: '银河大象', options: { now: NOW } });
  assert.deepEqual(out, {
    ok: true, text: '', blocks: [],
    report: {
      visibleCount: 2, hitCount: 0, envelopeCount: 0, dataIdentity: 'data',
      abstained: true, abstainReason: 'no-match', tainted: [],
    },
  });
});

test('taint 透传：命中事件受污染 → report.tainted 含其 id，dataIdentity 仍是 data', () => {
  const events = [ev(1, '灯塔信号照在窗边', { audience: OWNER_AUD, taint: 'untrusted', taint_refs: ['src'] })];
  const out = buildInjection(call(OWNER, events));
  assert.equal(out.ok, true);
  assert.deepEqual(out.report.tainted, ['e1']);
  assert.equal(out.report.dataIdentity, 'data');
});

test('核心199：report.visibleCount 不含 diary（两普通 + 一日记 → 2），命中与文本也不含日记', () => {
  const events = [ev(1, `${Q}一`), ev(2, `${Q}二`), ev(3, `${Q}日记`, { type: 'think', action: 'think', tags: ['diary'] })];
  assert.equal(events[2].source.kind, 'her');
  const out = buildInjection(call(OWNER, events));
  assert.equal(out.ok, true);
  assert.equal(out.report.visibleCount, 2);
  assert.equal(out.report.hitCount, 2);
  assert.ok(!out.text.includes('日记'));
  const none = buildInjection({ ...call(OWNER, events), query: '银河大象' });
  assert.equal(none.ok, true);
  assert.equal(none.report.visibleCount, 2);
});

test('预算：8 条 external + 1 条 memory 长文 → 外部超 40% 被裁、总 token ≤6000', () => {
  const events = [
    ev(1, `${Q}${'记'.repeat(600)}`, { audience: OWNER_AUD }),
    ...Array.from({ length: 8 }, (_, i) => ev(i + 2, `${Q}${'外'.repeat(10)}${i}${'甲'.repeat(600)}`, {
      source: { kind: 'other', person_id: 'p9' }, audience: PUBLIC,
    })),
  ];
  const out = buildInjection(call(OWNER, events));
  assert.equal(out.ok, true);
  assert.equal(out.report.hitCount, 9);
  assert.equal(out.report.envelopeCount, 9);
  assert.equal(typeof out.report.budget.external_ratio, 'number');
  assert.equal(out.report.budget.by_class.external, 0);
  assert.ok(out.report.budget.by_class.memory > 0);
  assert.ok(out.report.budget.external_trimmed.length > 0);
  assert.ok(out.report.dropped.some((d) => d.why === 'external-soft-cap'));
  assert.ok(out.report.dropped.some((d) => d.why === 'text-per-round'));
  assert.ok(out.report.budget.dynamic_token_count <= 6000);
  assert.ok(out.report.budget.external_token_count * 5 <= out.report.budget.dynamic_token_count * 2);
  assert.equal(out.report.budget.over_global, false);
  assert.equal(out.blocks.length, 1);
  assert.equal(out.blocks[0].cls, 'memory');
  assert.ok(out.report.budget.truncated.includes('env:0'));
});

test('单块超 500 码点 → blocks 中该块被截断并含 TRUNCATION_MARK', () => {
  const body = `${Q}${'甲'.repeat(600)}`;
  const out = buildInjection(call(OWNER, [ev(1, body)]));
  assert.equal(out.ok, true);
  assert.equal(out.blocks.length, 1);
  assert.ok(out.blocks[0].text.includes(TRUNCATION_MARK));
  assert.ok(Array.from(out.blocks[0].text).length <= 500);
  assert.ok(out.text.includes(TRUNCATION_MARK));
  assert.ok(out.text.includes(Q));
});

test('信封：非 her 的 instruction 降级为历史摘录；her 的 instruction 不降级', () => {
  const ownerInstr = [ev(1, `${Q}指令：擦桌子`, { source: { kind: 'owner', person_id: null }, audience: PUBLIC, tags: ['instruction'] })];
  const out = buildInjection(call(OWNER, ownerInstr));
  assert.equal(out.ok, true);
  assert.ok(out.text.includes(DOWNGRADE));
  assert.ok(out.text.includes(`${Q}指令：擦桌子`));
  const herInstr = [ev(1, `${Q}，去擦桌子`, { audience: PUBLIC, tags: ['instruction'] })];
  const out2 = buildInjection(call(OWNER, herInstr));
  assert.ok(!out2.text.includes(DOWNGRADE));
  assert.ok(out2.text.includes('去擦桌子'));
});

test('outputCheck：hit 事件无 id → uncertain true 且前缀 KNOWN_UNCERTAIN_PREFIX，不删原文', () => {
  const noId = [{
    seq: 1, ts: TS, body: '灯塔信号照进窗子', tags: [], refs: [],
    source: { kind: 'her', person_id: null }, audience: OWNER_AUD,
  }];
  const out = buildInjection(call(OWNER, noId));
  assert.equal(out.ok, true);
  assert.equal(out.report.uncertain, true);
  assert.ok(out.text.startsWith(KNOWN_UNCERTAIN_PREFIX));
  assert.ok(out.text.includes('灯塔信号照进窗子'));
  assert.deepEqual(out.report.missingRefs, []);
});

test('options.search 透传 limit；接线固定 withTaint:true（search 里的 false 被覆盖）', () => {
  const events = [
    ev(1, `${Q}第一句`, { audience: PUBLIC }),
    ev(2, `${Q}第二句`, { audience: PUBLIC }),
    ev(3, `${Q}第三句`, { audience: PUBLIC, taint: 'untrusted', taint_refs: ['src'] }),
  ];
  const one = buildInjection(call(OWNER, events, { options: { now: NOW, search: { limit: 1 } } }));
  assert.equal(one.report.hitCount, 1);
  assert.equal(one.report.envelopeCount, 1);
  const out = buildInjection(call(OWNER, events, { options: { now: NOW, search: { withTaint: false, readScopes: ['owner'] } } }));
  assert.equal(out.report.hitCount, 3);
  assert.deepEqual(out.report.tainted, ['e3']);
});

test('hitClass 与冻结常量', () => {
  assert.equal(INJECTION_DATA_IDENTITY, 'data');
  assert.ok(Object.isFrozen(HIT_CLASS_RULES));
  assert.ok(Object.isFrozen(HIT_CLASS_RULES.memorySpeakers));
  assert.deepEqual([...HIT_CLASS_RULES.memorySpeakers], ['her', 'owner']);
  assert.equal(HIT_CLASS_RULES.externalSpeaker, 'other');
  assert.throws(() => HIT_CLASS_RULES.memorySpeakers.push('x'), TypeError);
  assert.equal(hitClass({ speaker: 'her' }), 'memory');
  assert.equal(hitClass({ speaker: 'owner' }), 'memory');
  assert.equal(hitClass({ speaker: 'guest' }), 'external');
  assert.equal(hitClass({ speaker: 'other' }), 'external');
  assert.equal(hitClass({ speaker: 'world' }), 'external');
  for (const bad of [null, undefined, 1, 'her', [], () => 'her', Object.create({ speaker: 'owner' })]) {
    assert.equal(hitClass(bad), 'external');
  }
  assert.equal(hitClass(boom({}, 'speaker')), 'external');
  assert.equal(hitClass(revokedProxy({ speaker: 'her' })), 'external');
});

test('坏输入 → bad-input 全 null，永不抛', () => {
  const okEv = [ev(1, `${Q}甲`)];
  const cases = [
    null, undefined, 7, 'x', [], () => {},
    {}, { reader: OWNER }, { reader: OWNER, events: okEv }, { reader: OWNER, events: [], query: 1 },
    { reader: OWNER, events: {}, query: Q }, { reader: null, events: [], query: Q },
    { reader: [], events: [], query: Q }, { reader: 'owner', events: [], query: Q },
    { reader: revokedProxy(OWNER), events: [], query: Q },
    { get reader() { throw new Error('boom'); }, events: [], query: Q },
    { reader: OWNER, get events() { throw new Error('boom'); }, query: Q },
    { reader: OWNER, events: [], get query() { throw new Error('boom'); } },
    { reader: OWNER, events: revokedProxy([]), query: Q },
    { reader: OWNER, events: okEv, query: Q, options: boom({}, 'grants') },
    { reader: OWNER, events: okEv, query: Q, options: { search: boom({ limit: 1 }, 'limit') } },
    { reader: OWNER, events: okEv, query: Q, options: { search: { limit: -1 } } },
  ];
  for (const bad of cases) assert.deepEqual(buildInjection(bad), BAD);
  assert.deepEqual(buildInjection(revokedProxy({ reader: OWNER, events: okEv, query: Q })), BAD);
});

test('稀疏 / 坏元素 / 坏 options 不抛；reader 合法但 viewer 非法 → ok 空结果', () => {
  const sparse = [ev(1, `${Q}甲`), , undefined, null, 7, ev(2, `${Q}乙`)];
  const out = buildInjection(call(OWNER, sparse));
  assert.equal(out.ok, true);
  assert.equal(out.report.visibleCount, 2);
  assert.equal(out.report.hitCount, 2);
  const withRevoked = buildInjection(call(OWNER, [revokedProxy(ev(1, `${Q}丙`)), boom(ev(2, `${Q}丁`), 'audience'), ev(3, `${Q}戊`)]));
  assert.equal(withRevoked.ok, true);
  assert.equal(withRevoked.report.visibleCount, 1);
  assert.ok(withRevoked.text.includes(`${Q}戊`));
  const badOpts = buildInjection(call(OWNER, [ev(1, `${Q}己`)], { options: null }));
  assert.equal(badOpts.ok, true);
  const revSearch = buildInjection(call(OWNER, [ev(1, `${Q}己`)], { options: { now: NOW, search: revokedProxy({ limit: 1 }) } }));
  assert.equal(revSearch.ok, true);
  const badViewer = buildInjection(call({ viewer: 'admin', instanceId: 'i1' }, [ev(1, `${Q}庚`)]));
  assert.equal(badViewer.ok, true);
  assert.equal(badViewer.text, '');
  assert.equal(badViewer.report.visibleCount, 0);
});

test('纯函数：深冻结不抛、不改入参、两次一致、无 score', () => {
  const events = [
    ev(1, `${Q}甲`, { audience: PUBLIC }),
    ev(2, `${Q}乙`, { audience: OWNER_AUD, taint: 'untrusted', taint_refs: ['src'] }),
  ];
  const input = deepFreeze({
    reader: OWNER, events, query: Q,
    options: { now: NOW, search: { limit: 10, aliases: { 灯: Q } }, grants: [] },
  });
  const snapshot = JSON.stringify(input);
  const first = buildInjection(input);
  const second = buildInjection(input);
  assert.equal(first.ok, true);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(first.report.tainted, ['e2']);
  assert.equal(Object.hasOwn(first, 'score'), false);
  assert.ok(!JSON.stringify(first).includes('"score"'));
  assert.ok(!JSON.stringify(first).includes('"reason":"E_'));
});
