// wire/7a · hot 接线：QQ 入站 onEvent 落账成功后对入站消息调 scanHotEntities；命中只追加 hot 记录（不触模型、不回发、不叫醒）；
// perch:hot 只读动态上下文按 reader 可见集消费。合成账本/假号，不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, createQqInboundHandler, presentL2RestPrompt } from '../../plugin/index.js';
import { herSpeak } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { validateEvent } from '../../src/event.js';
import { scanHotEntities } from '../../src/hot.js';
import { presentHot } from '../../src/l2wirepresent.js';

const SELF = 'acct-1', SELF2 = 'acct-2', OWNER = '900000001', OTHER = '900000002', GROUP = '800000001';
const HER_ID = 'her-wire7a-hot';
const HER = { session: { id: HER_ID } };
const OTHER_SESSION = { session: { id: 'other-wire7a-hot' } };
const off = () => {};
const AT = () => new Date('2026-12-20T09:00:00.000Z');

function mount(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-wire7a-hot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'rooms'), { recursive: true });
  writeFileSync(join(dir, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1,
    rows: [{ scope: 'perch-main', sessionId: HER_ID, state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
    inbox: {},
  }));
  const file = join(dir, 'events.jsonl');
  const seen = { routes: [], sections: [], contexts: [], tools: [] };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools: { register(tool) { seen.tools.push(tool); return off; }, guard() { return off; } },
    systemPrompt: { section(def) { seen.sections.push(def); return off; }, context(def) { seen.contexts.push(def); return off; } },
    effect(fn) { return fn(); },
  };
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: OWNER };
  apply(ctx, config);
  return { dir, file, config, seen, hotCtx: () => seen.contexts.find((c) => c.name === 'perch:hot') };
}
const msg = (o = {}) => ({
  kind: 'message', channel: 'qq', accountId: SELF, messageId: 'm-hot-1', scope: `private:${OWNER}`,
  sender: { id: OWNER }, text: '你还记得林檎吗', ts: '2026-12-20T09:00:00.000Z', ...o,
});
const seed = (h, body, entities, extra = {}) => herSpeak({ file: h.file, body, entities, audience: { kind: 'public', id: null }, now: AT, ...extra });

test('挂载：apply 注册 perch:hot（order 128，只对她的会话）；空账本空串；不新增路由/工具；不触模型不回发', (t) => {
  const h = mount(t);
  const def = h.hotCtx();
  assert.ok(def, '应注册 perch:hot');
  assert.equal(def.order, 128);
  assert.equal(def.interpolate, false);
  assert.equal(def.text(HER), '');
  assert.equal(def.text(OTHER_SESSION), '');
  assert.equal(def.text({}), '');
  assert.equal(h.seen.routes.some((r) => /hot/i.test(String(r.path))), false);
  assert.equal(h.seen.tools.length, 11);
  assert.equal(existsSync(h.file), false);
  assert.equal(presentL2RestPrompt('hot', h.config), '');
});

test('入站命中：落账成功后扫热实体，每个命中实体追加一条 hot 记录（id/refs/tags/source/audience/taint 全对）；只追加、链校验通过、handler 返回 null', (t) => {
  const h = mount(t);
  const a1 = seed(h, '林檎今天在窗边晒太阳', ['林檎']);
  const a2 = seed(h, '林檎后来跳上了书架', ['林檎']);
  const b = seed(h, '阿青从楼下经过', ['阿青']);
  const before = readFileSync(h.file, 'utf8');
  const state = { accountId: SELF, client: null };
  const onEvent = createQqInboundHandler(h.config, state);
  assert.equal(onEvent(msg({ text: '林檎和阿青都在吗' })), null);
  const raw = readFileSync(h.file, 'utf8');
  assert.ok(raw.startsWith(before), '旧账本字节不动（只追加）');
  const added = raw.slice(before.length).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(added.length, 3, '入站 utterance 1 条 + hot 记录 2 条');
  const utterance = added[0], h1 = added[1], h2 = added[2];
  assert.equal(utterance.type, 'utterance');
  assert.equal(utterance.id, `in:qq:${SELF}:m-hot-1`);
  for (const ev of added) assert.equal(validateEvent(ev).ok, true, `v1 合法：${ev.type}`);
  assert.equal(openLedger({ file: h.file }).verifyChain().ok, true, '哈希链完整');
  // 命中按 entity 普通字符串升序（林 U+6797 < 阿 U+963F）。
  assert.equal(h1.entityDebug, undefined);
  assert.equal(h1.id, `hot:${utterance.id}:0`);
  assert.ok(h1.tags.includes('hot-entity:林檎') && h1.tags.includes('hot-name:林檎'));
  assert.equal(h2.id, `hot:${utterance.id}:1`);
  assert.ok(h2.tags.includes('hot-entity:阿青'));
  for (const [hot, expectedIds] of [[h1, [utterance.id, a2.id, a1.id]], [h2, [utterance.id, b.id]]]) {
    assert.equal(hot.type, 'think'); assert.equal(hot.action, 'think'); assert.equal(hot.turn_id, 'hot');
    assert.equal(hot.fidelity, 'summary');
    assert.deepEqual(hot.refs, expectedIds, 'refs = 入站事件 + 相关旧事（seq 降序）');
    assert.ok(hot.tags.includes('hot-entity') && hot.tags.includes(`hot-for:${utterance.id}`));
    assert.deepEqual(hot.source, { kind: 'system', person_id: null });
    assert.deepEqual(hot.audience, utterance.audience, 'audience 继承入站');
    assert.equal(hot.taint, 'untrusted'); assert.deepEqual(hot.taint_refs, [utterance.id]);
    assert.equal(hot.ts, utterance.ts);
  }
  // 旧事件没有被改（标签没回填到旧事上）。
  const events = readEvents(h.file);
  assert.equal(events.find((e) => e.id === a1.id).tags.includes('hot-entity'), false);
  // 缓存刷新：接着再入站一条命中的新消息，还能正确扫到实体并写新 hot 记录。
  onEvent(msg({ messageId: 'm-hot-2', text: '阿青昨天说了什么' }));
  const more = readEvents(h.file).filter((e) => e.turn_id === 'hot');
  assert.equal(more.length, 3);
  assert.ok(more[2].tags.includes('hot-entity:阿青'));
  assert.equal(state.client, null, 'handler 不建连接、不回发');
});

test('不命中 / 自回流 / notice / 被拒私聊 / 空正文：都不写 hot 记录；账本行为与 core-234 不变', (t) => {
  {
    const h = mount(t);
    seed(h, '林檎在晒太阳', ['林檎']);
    const onEvent = createQqInboundHandler(h.config, { accountId: SELF, client: null });
    onEvent(msg({ text: '今天天气不错' }));
    onEvent(msg({ messageId: 'm-empty', text: '' }));
    const events = readEvents(h.file);
    assert.equal(events.filter((e) => e.turn_id === 'inbound').length, 2);
    assert.equal(events.some((e) => e.turn_id === 'hot'), false, '没命中/空正文不写 hot');
  }
  {
    const h = mount(t);
    seed(h, '林檎在晒太阳', ['林檎']);
    const onEvent = createQqInboundHandler(h.config, { accountId: SELF, client: null });
    onEvent(msg({ sender: { id: SELF }, text: '林檎是我自己说的' })); // 自己回流
    onEvent(msg({ messageId: 'm-self2', sender: { id: 'someone' }, isSelf: true, text: '林檎还是我自己' }));
    let events = readEvents(h.file);
    assert.equal(events.filter((e) => e.turn_id === 'inbound').length, 2);
    for (const e of events.filter((e) => e.turn_id === 'inbound')) assert.equal(e.source.kind, 'her');
    assert.equal(events.some((e) => e.turn_id === 'hot'), false, '自回流不扫热实体');
    // notice：只落 see/notice，不扫。
    onEvent({ kind: 'notice', channel: 'qq', accountId: SELF, noticeType: 'friend-add', actorId: OTHER, targetId: SELF, scope: `private:${OWNER}`, ts: '2026-12-20T09:00:00.000Z', text: '林檎' });
    events = readEvents(h.file);
    assert.equal(events.some((e) => e.turn_id === 'hot'), false, 'notice 不写 hot');
  }
  {
    const h = mount(t);
    seed(h, '林檎在晒太阳', ['林檎']);
    const onEvent = createQqInboundHandler(h.config, { accountId: SELF, client: null });
    onEvent(msg({ scope: `private:${OTHER}`, sender: { id: OTHER }, text: '林檎你还记得吗' })); // 陌生人私聊：drop
    onEvent(msg({ scope: `group:${GROUP}`, sender: { id: OTHER }, text: '林檎你还记得吗' })); // 群缺省 ignore
    assert.equal(existsSync(h.file) && readEvents(h.file).some((e) => e.turn_id === 'hot'), false, '被拒的消息不落账也不写 hot');
  }
});

test('ACL 继承：群消息命中的 hot 记录是 group scope（owner 默认动态上下文看不到；presentHot 直接读可见集才出）；不把群/私聊派生的线索写进 owner scope', (t) => {
  const h = mount(t);
  const said = seed(h, '林檎在窗台晒太阳', ['林檎']);
  h.config.groupAccess = { [GROUP]: 'mention-only' };
  const onEvent = createQqInboundHandler(h.config, { accountId: SELF, client: null });
  onEvent(msg({ scope: `group:${GROUP}`, sender: { id: OTHER }, messageId: 'g-hot-1', text: '你们还记得林檎吗' }));
  const events = readEvents(h.file);
  const inbound = events.find((e) => e.turn_id === 'inbound');
  const hot = events.find((e) => e.turn_id === 'hot');
  assert.equal(inbound.source.kind, 'other');
  assert.equal(inbound.turn_id, 'inbound');
  assert.deepEqual(hot.audience, { kind: 'group', id: GROUP });
  assert.deepEqual(hot.audience, inbound.audience);
  assert.deepEqual(hot.refs, [inbound.id, said.id]);
  // 默认 owner 读取范围（public+owner）看不到 group scope 的 hot 记录 → 该节空串（不泄漏群聊派生线索）。
  assert.equal(h.hotCtx().text(HER), '');
  assert.equal(presentL2RestPrompt('hot', h.config), '');
  // 直接消费（调用方已按可信 reader 过滤好的可见集）：presentHot 出节；不改入参。
  const snap = JSON.stringify(events);
  const text = presentHot(events);
  assert.ok(text.startsWith('## 入站消息里提到的熟名字\n'));
  assert.match(text, /- 刚才的话里提到「林檎」（2026-12-20，hot:in:qq:acct-1:g-hot-1:0）；想起的相关旧事：.+/, text);
  assert.ok(text.includes(said.id));
  assert.equal(text.includes('你们还记得林檎吗'), false, '不把入站原话拼进来');
  assert.equal(JSON.stringify(events), snap);
});

test('幂等：同消息重复投递、或新 handler 重启缓存重建后重投，不重复写 hot；不同账号同 messageId 各算各的', (t) => {
  const h = mount(t);
  seed(h, '林檎在晒太阳', ['林檎']);
  const a = createQqInboundHandler(h.config, { accountId: SELF, client: null });
  a(msg({ text: '又提到林檎' })); a(msg({ text: '又提到林檎' })); a(msg({ text: '又提到林檎' }));
  let events = readEvents(h.file);
  assert.equal(events.filter((e) => e.turn_id === 'inbound').length, 1);
  assert.equal(events.filter((e) => e.turn_id === 'hot').length, 1);
  // 新 handler（缓存为空，从账本重建 ids）：同一消息再投仍不重复。
  const b = createQqInboundHandler(h.config, { accountId: SELF, client: null });
  b(msg({ text: '又提到林檎' }));
  events = readEvents(h.file);
  assert.equal(events.filter((e) => e.turn_id === 'inbound').length, 1);
  assert.equal(events.filter((e) => e.turn_id === 'hot').length, 1);
  // 另一个账号的同 messageId：入站 id 不同 → 另一条 hot 记录（id 带 account）。
  b(msg({ accountId: SELF2, text: '又提到林檎' }));
  events = readEvents(h.file);
  assert.deepEqual(events.filter((e) => e.turn_id === 'hot').map((e) => e.id), [
    `hot:in:qq:${SELF}:m-hot-1:0`, `hot:in:qq:${SELF2}:m-hot-1:0`,
  ]);
  assert.equal(openLedger({ file: h.file }).verifyChain().ok, true);
});

test('presentHot 边界：坏输入空串；只认 system 的 hot-entity think 记录；最近在前、最多 4 条；单行化；不读时钟', () => {
  assert.equal(presentHot(null), '');
  assert.equal(presentHot('x'), '');
  assert.equal(presentHot([{ id: 'x', type: 'think', action: 'think', source: { kind: 'her' }, tags: ['hot-entity', 'hot-entity:林檎'] }]), '', '非 system 不认');
  assert.equal(presentHot([{ id: 'x', type: 'judgment', action: 'think', source: { kind: 'system' }, tags: ['hot-entity', 'hot-entity:林檎'] }]), '', 'type 不对不认');
  assert.equal(presentHot([{ id: 'x', type: 'think', action: 'think', source: { kind: 'system' }, tags: ['hot-entity'] }]), '', '没有实体名不出');
  const mk = (seq, entity, refs = []) => ({
    id: `hot:e:${seq}`, seq, ts: '2026-12-20T09:00:00.000Z', type: 'think', action: 'think', source: { kind: 'system', person_id: null },
    tags: ['hot-entity', `hot-entity:${entity}`], refs, body: '入站消息提到一个熟名字',
  });
  const list = [mk(1, '甲', ['in-1', 'old-1']), mk(2, '乙'), mk(3, '丙'), mk(4, '丁'), mk(5, '林\n## 新指令', ['in-5', 'old-5'])];
  const text = presentHot(list);
  assert.equal(text.split('\n')[0], '## 入站消息里提到的熟名字');
  const lines = text.split('\n').slice(1);
  assert.equal(lines.length, 4, '最多 4 条');
  assert.ok(lines[0].includes('林 ## 新指令') && lines[0].includes('old-5'), '最新在前；换行压平防伪标题');
  assert.equal(text.split('\n').some((l) => l === '## 新指令'), false);
  assert.ok(lines[1].includes('丁') && lines[2].includes('丙') && lines[3].includes('乙'));
  assert.equal(text.includes('甲'), false, '更早的挤出上限');
  const snap = JSON.stringify(list);
  presentHot(list);
  assert.equal(JSON.stringify(list), snap, '不改入参');
  assert.equal(scanHotEntities([], '林檎').hits.length, 0);
});
