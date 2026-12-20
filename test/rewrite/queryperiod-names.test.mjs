// wire-7b · namesearch 查询期只读接线：runQueryPeriod / queryPeriodFromConfig 的名字搜索半边。
// 只读 API，显式 term；结果不塞进 perch_recall 的 4 键条目（recall 形状不变）。合成数据、不触模型、不联网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { herSpeak } from '../../src/capture.js';
import { runQueryPeriod, queryPeriodFromConfig } from '../../src/queryperiod.js';

const PUBLIC = { kind: 'public', id: null };
const OWNER_AUD = { kind: 'owner', id: null };
const OWNER = { viewer: 'owner', instanceId: 'inst-owner' };
const GUEST = { viewer: 'guest', instanceId: 'inst-guest' };
const AT = () => new Date('2026-12-20T09:00:00.000Z');

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function ev(seq, id, body, over = {}) {
  return {
    seq, id, ts: '2026-12-20T09:00:00.000Z', body,
    audience: PUBLIC, source: { kind: 'other', person_id: 'p-1' }, refs: [], tags: [], ...over,
  };
}

function mount(t, cfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-qp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'rooms'), { recursive: true });
  writeFileSync(join(dir, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1,
    rows: [{ scope: 'perch-main', sessionId: 'her-qp', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
    inbox: {},
  }));
  const file = join(dir, 'events.jsonl');
  const ctx = {
    webServer: { register() { return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; } },
    systemPrompt: { section() { return () => {}; }, context() { return () => {}; } },
    effect(fn) { return fn(); },
  };
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001', ...cfg };
  apply(ctx, config);
  return { dir, file, config };
}

const EVENTS = [
  ev(1, 'e1', '林檎今天在窗边晒太阳'),
  ev(2, 'e2', '林檎和画眉一起玩', { tags: ['entity:林檎', 'entity:画眉'] }),
  ev(3, 'e3', '完全无关的一句话'),
  ev(4, 'e4', '没有字面但有实体标签', { tags: ['entity:林檎'] }),
  ev(5, 'e5', '林檎又来了'),
];

test('runQueryPeriod：名字命中统计、形状与多重性数字原样透出', () => {
  const before = JSON.stringify(EVENTS);
  const out = runQueryPeriod(EVENTS, OWNER, ' 林檎 ');
  assert.equal(out.ok, true);
  assert.equal(out.term, '林檎');
  assert.equal(out.intent, null);
  assert.deepEqual(Object.keys(out.names).sort(), ['distinctEntities', 'hits', 'intent', 'mentions', 'problems', 'term']);
  assert.equal(out.names.term, '林檎');
  assert.equal(out.names.mentions, 4);
  assert.deepEqual(out.names.hits.map((h) => h.seq), [5, 4, 2, 1]);
  assert.deepEqual(Object.keys(out.names.hits[0]).sort(), ['id', 'layer', 'seq', 'ts']);
  assert.equal(out.names.hits[0].layer, 'name');
  assert.equal(out.names.distinctEntities, 2);
  assert.deepEqual(out.names.problems, []);
  assert.match(out.text, /「林檎」/);
  assert.match(out.text, /4 条/);
  assert.match(out.text, /1 个别的名字/);
  assert.equal(JSON.stringify(EVENTS), before, '不改入参');

  const cut = runQueryPeriod(EVENTS, OWNER, '林檎', { limit: 2 });
  assert.deepEqual(cut.names.hits.map((h) => h.seq), [5, 4]);
  assert.equal(cut.names.mentions, 4, 'mentions 是截断前条数');
  assert.match(cut.text, /这次列出 2 条/);

  const noEntity = runQueryPeriod([ev(1, 'a', '只有正文提到临江')], OWNER, '临江');
  assert.equal(noEntity.names.mentions, 1);
  assert.equal(noEntity.names.distinctEntities, 1);
  assert.match(noEntity.text, /0 个别的名字/);
});

test('runQueryPeriod：意图槽回放；换行被压平；空结果也写明这一轮按字面查过', () => {
  const withIntent = runQueryPeriod(EVENTS, OWNER, '林檎', { intent: '  看看\n有没有人在说  ' });
  assert.equal(withIntent.names.intent.trim(), '看看\n有没有人在说');
  assert.equal(withIntent.intent, '看看\n有没有人在说');
  assert.match(withIntent.text, /搜之前记下的话/);
  assert.equal(withIntent.text.includes('\n有没有'), false, '意图里的换行压成空格，不拆列表');
  assert.equal(runQueryPeriod(EVENTS, OWNER, '林檎', { intent: '   ' }).intent, null);

  const empty = runQueryPeriod([], OWNER, '没有的词');
  assert.equal(empty.ok, true);
  assert.equal(empty.names.mentions, 0);
  assert.deepEqual(empty.names.hits, []);
  assert.match(empty.text, /「没有的词」/);
  assert.match(empty.text, /没有找到/);
  assert.equal(runQueryPeriod(null, OWNER, '林檎').names.mentions, 0, '坏 events 按空处理');
});

test('runQueryPeriod：要显式 term；坏 reader fail-closed；limit 非法不抛；深冻结入参可读', () => {
  for (const term of ['', '   ', '\n\t', null, undefined, 42, {}, []]) {
    assert.deepEqual(runQueryPeriod(EVENTS, OWNER, term), { ok: false, why: 'bad-term' }, `term=${String(term)}`);
  }
  for (const reader of [null, undefined, {}, { viewer: 'admin', instanceId: 'x' }, { viewer: 'owner' }, { viewer: 'owner', instanceId: '  ' }, { viewer: 'guest', instanceId: 7 }, []]) {
    assert.deepEqual(runQueryPeriod(EVENTS, reader, '林檎'), { ok: false, why: 'denied' });
  }
  const hostileReader = { get viewer() { throw new Error('boom'); }, instanceId: 'x' };
  assert.deepEqual(runQueryPeriod(EVENTS, hostileReader, '林檎'), { ok: false, why: 'denied' });

  for (const limit of [-1, 1.5, '3', null, NaN]) {
    let out;
    assert.doesNotThrow(() => { out = runQueryPeriod(EVENTS, OWNER, '林檎', { limit }); });
    assert.deepEqual(out, { ok: false, why: 'bad-args' }, `limit=${String(limit)}`);
  }

  const frozen = deepFreeze(EVENTS.map((e) => ({ ...e, tags: [...e.tags] })));
  const frozenOpts = deepFreeze({ limit: 3, intent: '为什么搜', grants: [] });
  const out = runQueryPeriod(frozen, deepFreeze({ ...OWNER }), '林檎', frozenOpts);
  assert.equal(out.ok, true);
  assert.equal(out.names.mentions, 4);
  assert.equal(out.names.hits.length, 3);
  assert.equal(out.names.intent, '为什么搜');
});

test('runQueryPeriod：可见性 owner/guest 分 scope；allowedScopes 与 toolnotes 同口径（guest 剔 owner）', () => {
  const events = [
    ev(1, 'pub', '林檎在公共场合出现', { audience: PUBLIC }),
    ev(2, 'own', '林檎只跟主人说的话', { audience: OWNER_AUD }),
    ev(3, 'per', '林檎在某个私聊里出现', { audience: { kind: 'person', id: 'p-9' } }),
  ];
  const seqs = (out) => out.names.hits.map((h) => h.seq);
  assert.deepEqual(seqs(runQueryPeriod(events, OWNER, '林檎')), [2, 1]);
  assert.deepEqual(seqs(runQueryPeriod(events, GUEST, '林檎')), [1]);
  assert.deepEqual(seqs(runQueryPeriod(events, OWNER, '林檎', { allowedScopes: ['public', 'owner'] })), [2, 1]);
  assert.deepEqual(seqs(runQueryPeriod(events, GUEST, '林檎', { allowedScopes: ['public', 'owner'] })), [1], 'guest 即使拿到含 owner 的名单也剔掉');
  assert.deepEqual(seqs(runQueryPeriod(events, OWNER, '林檎', { allowedScopes: ['person:p-9'] })), [3]);
  assert.deepEqual(seqs(runQueryPeriod(events, GUEST, '林檎', { allowedScopes: ['person:p-9'] })), [3], 'person scope 不是 owner scope，按白名单照常');
  assert.deepEqual(seqs(runQueryPeriod(events, OWNER, '林檎', { allowedScopes: [] })), [], '空名单 fail-closed');
  assert.deepEqual(seqs(runQueryPeriod(events, GUEST, '林檎', { allowedScopes: ['owner'] })), []);
});

test('runQueryPeriod：撤销 Proxy / getter 抛错的事件不把整路打挂', () => {
  const { proxy, revoke } = Proxy.revocable([ev(1, 'a', '林檎')], {});
  revoke();
  let out;
  assert.doesNotThrow(() => { out = runQueryPeriod(proxy, OWNER, '林檎'); });
  assert.equal(out.ok, true);
  assert.equal(out.names.mentions, 0);

  const bad = [ev(1, 'a', '林檎第一条'), { seq: 2, id: 'b', get body() { throw new Error('boom'); }, audience: PUBLIC }];
  const mixed = runQueryPeriod(bad, OWNER, '林檎');
  assert.equal(mixed.ok, true);
  assert.deepEqual(mixed.names.hits.map((h) => h.id), ['a']);
});

test('queryPeriodFromConfig：真实 apply 挂载后的 config + 合成账本；只读；按身份/会话限定', (t) => {
  const h = mount(t);
  const said = herSpeak({ file: h.file, body: '林檎今天在窗边晒太阳', audience: PUBLIC, now: AT });
  herSpeak({ file: h.file, body: '林檎只跟主人说的私房话', audience: OWNER_AUD, now: AT });
  const before = readFileSync(h.file, 'utf8');

  const ownerOut = queryPeriodFromConfig(h.config, '林檎');
  assert.equal(ownerOut.ok, true);
  assert.equal(ownerOut.names.mentions, 2);
  assert.ok(ownerOut.names.hits.some((hit) => hit.id === said.id));
  assert.equal(ownerOut.term, '林檎');
  assert.match(ownerOut.text, /2 条/);

  const guestOut = queryPeriodFromConfig({ ...h.config, hostContext: { authenticated: true, viewer: 'guest', instanceId: 'i-guest' } }, '林檎');
  assert.equal(guestOut.ok, true);
  assert.equal(guestOut.names.mentions, 1, 'guest 看不到 owner scope 的原话');
  assert.equal(guestOut.names.hits[0].id, said.id);

  assert.equal(readFileSync(h.file, 'utf8'), before, '查询期只读，不改账本');
});

test('queryPeriodFromConfig：无账本/未认证/坏 config → null；空 term → bad-term；空账本不建文件', (t) => {
  assert.equal(queryPeriodFromConfig(null, '林檎'), null);
  assert.equal(queryPeriodFromConfig({}, '林檎'), null);
  assert.equal(queryPeriodFromConfig({ ledgerFile: '' }, '林檎'), null);
  assert.equal(queryPeriodFromConfig({ ledgerFile: 42 }, '林檎'), null);

  const h = mount(t);
  assert.equal(queryPeriodFromConfig({ ...h.config, authenticated: false }, '林檎'), null);
  assert.equal(queryPeriodFromConfig({ ...h.config, hostContext: { authenticated: false, viewer: 'owner', instanceId: 'x' } }, '林檎'), null);
  assert.deepEqual(queryPeriodFromConfig(h.config, '  '), { ok: false, why: 'bad-term' });

  assert.equal(existsSync(h.file), false);
  const emptyOut = queryPeriodFromConfig(h.config, '林檎');
  assert.equal(emptyOut.ok, true);
  assert.equal(emptyOut.names.mentions, 0);
  assert.equal(existsSync(h.file), false, '只读呈现不建账本');
});
