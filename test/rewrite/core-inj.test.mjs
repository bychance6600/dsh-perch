// A13 · 注入/写闸契约组（injection / writeguard / continuity 余项）：
// 1) 真接线：writeguard.writeVerdict 作为记忆区写闸接进真实 perch_* 写工具（owner 过、guest 拒、账本/形状不变）。
// 2) 契约对照（证明不替换/不硬接）：buildInjection 与真实 perch_recall 的 ACL/预算/形状/日记口径差异；
//    writeguard 署理 grant 与 authority 读授权不是一张票；continuity 余项缺三路检索器/buildResident 数据源。
// 只走 apply 注册的工具 execute 与合成账本；不触模型、不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { herSpeak, observe, writeDiary, writeNote } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { buildInjection } from '../../src/injection.js';
import { grantProxy, trustOf, writeVerdict, isProxyActive, modeFor, proxyAllows } from '../../src/writeguard.js';
import { grantReview, effectiveScopes, activeReviewScopes } from '../../src/authority.js';
import { TRUNCATION_MARK } from '../../src/injectbudget.js';
import { ASK_BACK_TEXT } from '../../src/continuity.js';

const FIXED = () => new Date('2026-12-20T10:00:00.000Z');
const PUBLIC = { kind: 'public', id: null };
const OWNER_AUD = { kind: 'owner', id: null };
const GROUP_AUD = { kind: 'group', id: 'g1' };
const DENIED = { ok: false, why: 'denied', message: '现在不能写' };
const off = () => {};

// 真实挂载：apply → tools.register；execute(args, { callId })；send/QQ 全缺省（不连网、不触模型）。
function mount(t, cfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-c-inj-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const registered = [];
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; } },
    effect(fn) { return fn(); },
  };
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001', ...cfg };
  apply(ctx, config);
  const tool = (name) => {
    const def = registered.find((x) => x.name === name);
    assert.ok(def, `apply 应注册 ${name}`);
    return def;
  };
  let seq = 0;
  const call = (name, args) => tool(name).execute(args, { callId: `c-${name}-${++seq}` });
  return { dir, file, config, tool, call };
}

test('writeguard 记忆区闸接进真实写工具：guest 四条写入口全部 denied 且账本零写入；读仍可用', async (t) => {
  const h = mount(t, { viewer: 'guest' });
  const base = herSpeak({ file: h.file, body: '底稿口令：公开旧事', audience: PUBLIC, now: FIXED });
  // 合成一条公开的重料（revise + refuted）使 perch_reflect 本会触发写入；确认被拦下的是落账而不是校验。
  const revise = writeNote({ file: h.file, kind: 'revise', verdict: 'refuted', body: '底稿口令：改口', refs: [base.id], audience: PUBLIC, now: FIXED });
  const beforeBytes = readFileSync(h.file, 'utf8');
  const beforeCount = readEvents(h.file).length;

  assert.deepEqual(await h.call('perch_remember', { text: '新判断', kind: 'judgment', refs: [base.id], stance: 'hold' }), DENIED);
  assert.deepEqual(await h.call('perch_reflect', { text: '回头想想', refs: [revise.id] }), DENIED);
  assert.deepEqual(await h.call('perch_replay', { text: '又想起', refs: [base.id] }), DENIED);
  assert.deepEqual(await h.call('perch_diary', { text: '日记正文', date: '2026-12-20' }), DENIED);

  assert.equal(readFileSync(h.file, 'utf8'), beforeBytes, 'guest 被拒后账本逐字节不变');
  assert.equal(readEvents(h.file).length, beforeCount);

  // 入参校验仍先于写闸：坏 refs 维持既有 bad-refs（不改 acl-guest 既有期望）。
  assert.equal((await h.call('perch_remember', { text: '想', kind: 'judgment', refs: ['nope'] })).why, 'bad-refs');
  // 读路径不过写闸：guest 仍能召回公开事件。
  const r = await h.call('perch_recall', { query: '底稿口令', limit: 20 });
  assert.equal(r.ok, true);
  assert.ok(r.items.some((x) => x.id === base.id));
});

test('writeguard 记忆区闸对 owner 全通且不改账本形状：remember/reflect/replay/diary 各自落 her 事件', async (t) => {
  const h = mount(t); // 缺省 owner reader
  const base = herSpeak({ file: h.file, body: '底稿口令：公开旧事', audience: PUBLIC, now: FIXED });
  const judgement = await h.call('perch_remember', { text: '新判断', kind: 'judgment', refs: [base.id], stance: 'hold' });
  assert.equal(judgement.ok, true); assert.equal(judgement.written, true);
  const changed = await h.call('perch_remember', { text: '改口：不这样了', kind: 'revise', verdict: 'refuted', refs: [judgement.eventId] });
  assert.equal(changed.ok, true); assert.equal(changed.written, true);
  const reflected = await h.call('perch_reflect', { text: '回头想想', refs: [changed.eventId] });
  assert.equal(reflected.ok, true); assert.equal(reflected.written, true, '重料在：反思本会写，写闸放行');
  const replay = await h.call('perch_replay', { text: '又想起', refs: [base.id] });
  assert.equal(replay.ok, true); assert.equal(replay.written, true);
  const diary = await h.call('perch_diary', { text: '日记正文', date: '2026-12-20' });
  assert.equal(diary.ok, true); assert.equal(diary.written, true);

  const events = readEvents(h.file);
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const id of [judgement.eventId, changed.eventId, reflected.eventId, replay.eventId, diary.eventId]) {
    const e = byId.get(id);
    assert.ok(e, `应落账 ${id}`);
    assert.deepEqual(e.source, { kind: 'her', person_id: null }, '写闸不改事件 source：仍写死 her');
    assert.equal(Object.hasOwn(e, 'trust'), false, '不新增 writeguard 字段到账本事件');
    assert.equal(Object.hasOwn(e, 'zone'), false);
  }
  assert.deepEqual(byId.get(diary.eventId).tags, ['diary']);
  assert.ok(byId.get(replay.eventId).tags.includes('replay'));
});

test('buildInjection 与真实 perch_recall 契约冲突（证明不能替换）：ACL 白名单、500 码点预算、env 块/4 键条目、日记口径', async (t) => {
  const h = mount(t);
  const pub = herSpeak({ file: h.file, body: '契约口令 公开事件', audience: PUBLIC, now: FIXED });
  const own = herSpeak({ file: h.file, body: '契约口令 主人事件', audience: OWNER_AUD, now: FIXED });
  const grp = herSpeak({ file: h.file, body: '契约口令 群事件', audience: GROUP_AUD, now: FIXED });
  const diary = writeDiary({ file: h.file, body: '契约口令 日记', now: FIXED });
  const longBody = '鲸落深海' + '字'.repeat(1200);
  const long = herSpeak({ file: h.file, body: longBody, audience: PUBLIC, now: FIXED });
  const events = readEvents(h.file);
  const reader = { viewer: 'owner', instanceId: 'dsh-perch' };

  // ① ACL：真实 recall 在群会话里走 toolScopesForConversation 白名单（只见 group:g1）；buildInjection 只认 reader 默认范围 public/owner，看不到群事件。
  h.config.conversation = GROUP_AUD;
  const groupHits = await h.call('perch_recall', { query: '契约口令', limit: 20 });
  assert.equal(groupHits.ok, true);
  assert.deepEqual(groupHits.items.map((x) => x.id), [grp.id], '真实 recall：群会话只出群内事件（reader.viewer 仍是 owner）');
  const inj = buildInjection({ reader, events, query: '契约口令', options: { now: Date.parse('2026-12-20T10:00:00.000Z') } });
  assert.equal(inj.ok, true);
  assert.ok(inj.text.includes(pub.body) && inj.text.includes(own.body), 'buildInjection：owner 默认可见 public/owner');
  assert.equal(inj.text.includes(grp.body), false, 'buildInjection 的 filterVisible(reader+grants) 表达不了 allowedScopes 的 group 白名单');
  assert.equal(inj.report.visibleCount, 3, 'visibleCount 不含 diary：pub/own/long');

  // ② 预算：同一条 1204 字长文，真实 recall 原样（4000 字符整轮预算）；buildInjection 按 500 码点/条截断并带省略标记。
  h.config.conversation = undefined;
  const longRecall = await h.call('perch_recall', { query: '鲸落深海', limit: 5 });
  assert.equal(longRecall.ok, true);
  assert.deepEqual(longRecall.items.map((x) => x.id), [long.id]);
  assert.equal(longRecall.items[0].text, longBody, '真实 recall：1204 字原样返回');
  const injLong = buildInjection({ reader, events, query: '鲸落深海', options: { now: Date.parse('2026-12-20T10:00:00.000Z') } });
  assert.equal(injLong.ok, true);
  assert.ok(injLong.blocks[0].text.includes(TRUNCATION_MARK), 'buildInjection：按 injectbudget 500 码点/条截断');
  assert.ok(Array.from(injLong.blocks[0].text).length <= 500);
  assert.notEqual(longRecall.items[0].text, injLong.blocks[0].text);

  // ③ 形状：recall 条目固定 4 键、id 为事件 id；buildInjection 的 blocks 只有 env:<i> 序号、不含事件 id。
  assert.deepEqual(Object.keys(longRecall.items[0]).sort(), ['citable', 'id', 'text', 'truncated']);
  assert.deepEqual(Object.keys(injLong.blocks[0]).sort(), ['cls', 'id', 'kind', 'text', 'tokens']);
  assert.equal(injLong.blocks[0].id, 'env:0');

  // ④ 日记：真实 recall kind='diary' 能召回且 citable:false；buildInjection 的 searchOptionsOf 不透传 includeDiary，传了也进不来。
  const diaryRecall = await h.call('perch_recall', { query: '契约口令', kind: 'diary', limit: 5 });
  assert.equal(diaryRecall.ok, true);
  assert.deepEqual(diaryRecall.items.map((x) => x.id), [diary.id]);
  assert.equal(diaryRecall.items[0].citable, false);
  const injDiary = buildInjection({ reader, events, query: '契约口令', options: { now: Date.parse('2026-12-20T10:00:00.000Z'), search: { includeDiary: true } } });
  assert.equal(injDiary.ok, true);
  assert.equal(injDiary.text.includes(diary.body), false, 'includeDiary 不在白名单：日记进不了 buildInjection');

  // ⑤ 无命中：真实 recall 仍 { ok:true, items:[] }（core235-injection 锁定：不新增反问/信封字段）；不能接 retrievalLadder 的 askBack 输出。
  const none = await h.call('perch_recall', { query: '银河大象没有任何重叠', limit: 5 });
  assert.deepEqual(none, { ok: true, items: [] });
  assert.equal(JSON.stringify(none).includes(ASK_BACK_TEXT), false);
});

test('writeguard 署理 grant 与 authority 读授权不是一张票；账本 source.kind 词表与 writeguard source 词表不同构', (t) => {
  const now = 1_800_000_000_000;
  const expiresAt = now + 60_000;
  const reader = { viewer: 'owner', instanceId: 'inst-1' };

  // 读授权（authority.grantReview）：viewer/instanceId + person:* 范围；不能当署理 grant 用。
  const review = grantReview(reader, { scopes: ['person:p1'], purpose: '查阅', expiresAt }, { now });
  assert.equal(review.ok, true);
  assert.equal(isProxyActive(review.grant, { now }), false);
  assert.equal(modeFor(review.grant, { now }), 'personal');
  assert.equal(proxyAllows(review.grant, 'person:p1', { now }), false);
  assert.deepEqual(activeReviewScopes(reader, [review.grant], { now }), ['person:p1'], '读授权只进 effectiveScopes');

  // 署理 grant（writeguard.grantProxy）：grantedBy:owner + explicit:true + scopes/purpose/expiresAt；读侧不认它。
  const proxy = grantProxy({ grantedBy: 'owner', explicit: true, scopes: ['web', 'files'], purpose: '帮做事', expiresAt }, { now });
  assert.equal(proxy.ok, true);
  assert.equal(isProxyActive(proxy.grant, { now }), true);
  assert.equal(modeFor(proxy.grant, { now }), 'proxy');
  assert.equal(proxyAllows(proxy.grant, 'web', { now }), true);
  assert.deepEqual(activeReviewScopes(reader, [proxy.grant], { now }), [], '署理 grant 不进读授权');
  assert.deepEqual(effectiveScopes(reader, [proxy.grant], { now }), ['public', 'owner'], '读范围不变');

  // 词表不同构：账本事件 source.kind 是 her/other/world/system…；writeguard.SOURCE_TRUST 只认 self/stranger/guest…
  assert.equal(trustOf('her'), 'untrusted'); // 她的合法写入以 source.kind='her' 落账；直接喂 writeguard 会误拒
  assert.equal(trustOf('other'), 'untrusted');
  assert.equal(trustOf('world'), 'untrusted');
  assert.equal(writeVerdict('her', 'memory').ok, false);
  assert.equal(writeVerdict('other', 'memory').ok, false);
  assert.equal(writeVerdict('world', 'memory').ok, false, 'observe(other/world) 是账本原始 see，不能按 memory 区拒');
  assert.equal(writeVerdict('owner', 'memory').ok, true);
  assert.equal(writeVerdict('guest', 'memory').ok, false);
  assert.equal(writeVerdict('guest', 'session').ok, true, 'session 区全放：不足以守记忆写入');

  // 真实 capture 写入仍原样：她的 herSpeak / writeNote / writeDiary 落 source.kind='her'，observe(world) 落 'world'。
  const dir = mkdtempSync(join(tmpdir(), 'perch-c-inj-wg-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const hers = herSpeak({ file, body: '她的话', now: FIXED });
  const seen = observe({ file, from: { kind: 'world', person_id: null }, body: '世界的事', now: FIXED });
  const events = readEvents(file);
  assert.deepEqual(events.find((e) => e.id === hers.id).source, { kind: 'her', person_id: null });
  assert.deepEqual(events.find((e) => e.id === seen.id).source, { kind: 'world', person_id: null });
  assert.equal(events.length, 2, 'observe 照常入账（不把 writeguard 硬套到原始账本写入上）');
});
