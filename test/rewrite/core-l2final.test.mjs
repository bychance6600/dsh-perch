// wire-l2final（L2 挂账/补缺模块的收口核对）：will / hazards / indexowner / hot / namesearch / pastcheck。
// （clearproof 与 unit 已由 2026-12-20 不可达模块审计判为清理并移除，对应契约对照测试随之移除。）
// 结论：余下 6 个仍不硬接（不改 plugin/index.js、不改 src、不新增路由/工具/上下文、不改 perch_recall 4 键条目）。
// 本文件用契约对照测试钉住「为什么接不了」：真实 apply 挂载 + 合成账本 + 真实写入入口/召回工具，
// 逐模块证明读侧可用、但缺少生产者/入站消息/查询期输入，或与既有查询形状冲突；将来补了上游，这些断言会提醒重评。
// 不触模型、不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, presentL2RestPrompt, createQqInboundHandler } from '../../plugin/index.js';
import { herSpeak, observe, writeNote } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { L2_REST_SECTIONS } from '../../src/l2restpresent.js';
import { PERCH_TOOLS } from '../../src/toolsurface.js';
import { willState, STATUS_BY_TYPE } from '../../src/will.js';
import { HAZARDS, hazardsOf, provenanceChain } from '../../src/hazards.js';
import { indexCorrections, aliasProposalEvents, indexProposalProblems, proposalUsage } from '../../tools/offline/indexowner.js';
import { scanHotEntities } from '../../src/hot.js';
import { nameSearch } from '../../src/namesearch.js';
import { conflictFacts, claimStance } from '../../src/pastcheck.js';

const PUBLIC = { kind: 'public', id: null };
const HER_ID = 'her-l2final';
const HER = { session: { id: HER_ID } };
const OTHER = { session: { id: 'other-l2final' } };
const off = () => {};
const AT = () => new Date('2026-12-20T09:00:00.000Z');
// wire/7a：will / hazards / hot 已接（perch:will / perch:hazards / perch:hot 动态上下文 + 写入口/入站扫描），不再在“未接”名单里；其余仍按原边界钉住。
const FINAL_IDS = ['indexowner', 'namesearch', 'pastcheck'];

function mount(t, cfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-l2final-'));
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
    systemPrompt: {
      section(def) { seen.sections.push(def); return off; },
      context(def) { seen.contexts.push(def); return off; },
    },
    effect(fn) { return fn(); },
  };
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001', ...cfg };
  apply(ctx, config);
  let n = 0;
  const tool = (name) => {
    const def = seen.tools.find((x) => x.name === name);
    assert.ok(def, `apply 应注册 ${name}`);
    return def;
  };
  // D-2026-12-31-003：perch_remember 的认领需她本人会话（exec.agent.id 对应 active 绑定）；旧夹具未给 agent 会落成 herSelf=false。
  const call = (name, args) => tool(name).execute(args, { callId: `c-l2final-${++n}`, agent: { id: HER_ID } });
  return { dir, file, config, seen, tool, call };
}

test('收口边界：真实挂载仍只有 6 个 perch:l2-* 上下文；未接模块（hazards/indexowner/hot/namesearch/pastcheck）不在呈现面/工具表/路由里，未接模块取章节回空串；will 已接进 perch:will', (t) => {
  const h = mount(t);
  const l2 = h.seen.contexts.filter((x) => String(x.name).startsWith('perch:l2-'));
  assert.deepEqual(l2.map((x) => x.name), L2_REST_SECTIONS.map((x) => x.name));
  assert.deepEqual(L2_REST_SECTIONS.map((x) => x.id), ['knowledge', 'claims', 'material', 'absorb', 'narrative', 'relation']);
  for (const id of FINAL_IDS) {
    assert.equal(L2_REST_SECTIONS.some((s) => s.id === id), false, `${id} 不进 L2_REST_SECTIONS`);
    assert.equal(presentL2RestPrompt(id, h.config), '');
    assert.equal(h.seen.contexts.some((c) => String(c.name).includes(id)), false);
  }
  // will 已接：新节不叫 perch:l2-*（既有 6 节计数不变），单独 perch:will；空数据对她也回空串。
  const willCtx = h.seen.contexts.find((c) => c.name === 'perch:will');
  assert.ok(willCtx && willCtx.order === 126 && typeof willCtx.text === 'function');
  assert.equal(willCtx.text(HER), '');
  assert.equal(willCtx.text(OTHER), '');
  const hazardsCtx = h.seen.contexts.find((c) => c.name === 'perch:hazards');
  assert.ok(hazardsCtx && hazardsCtx.order === 127 && typeof hazardsCtx.text === 'function');
  assert.equal(hazardsCtx.text(HER), '');
  assert.equal(hazardsCtx.text(OTHER), '');
  const hotCtx = h.seen.contexts.find((c) => c.name === 'perch:hot');
  assert.ok(hotCtx && hotCtx.order === 128 && typeof hotCtx.text === 'function');
  assert.equal(hotCtx.text(HER), '');
  assert.equal(hotCtx.text(OTHER), '');
  assert.deepEqual(h.seen.tools.map((x) => x.name), [...PERCH_TOOLS]);
  for (const r of h.seen.routes) {
    // harden-th：unit 模块虽已清理，路由负向边界保留（现役全部路由路径都不含 unit 子串），避免将来以 unit 命名接回路由不告警。
    assert.equal(/l2-|will|hazard|indexowner|namesearch|pastcheck|unit/i.test(String(r.path)), false, `不应有 ${r.path}`);
  }
  // 既有 6 节仍可用；她的会话无数据回空串，别的会话也回空串。
  for (const spec of L2_REST_SECTIONS) {
    const def = h.seen.contexts.find((x) => x.name === spec.name);
    assert.ok(def && typeof def.text === 'function');
    assert.equal(def.text(HER), '');
    assert.equal(def.text(OTHER), '');
  }
  // 只读：空账本上取呈现不创建账本文件。
  assert.equal(existsSync(h.file), false, '呈现只读，不建账本');
});

test('will（wire/7a 已接）：真实入口 perch_remember 产出 will 事件并进 perch:will；旧的判断/自述/改口/日记仍不产 will 类型', async (t) => {
  const h = mount(t);
  const a = herSpeak({ file: h.file, body: '我想以后每周去一次图书馆', audience: PUBLIC, now: AT });
  const b = observe({ file: h.file, from: { kind: 'owner', person_id: null }, body: '主人说：周末去爬山', audience: PUBLIC, now: AT });
  writeNote({ file: h.file, kind: 'judgment', body: '周六爬山这件事先记下', refs: [b.id], stance: 'hold', audience: PUBLIC, now: AT });
  writeNote({ file: h.file, kind: 'self', body: '说到做到的性子我要慢慢养', refs: [a.id], audience: PUBLIC, now: AT });
  writeNote({ file: h.file, kind: 'revise', body: '改口：游泳不去了', verdict: 'refuted', refs: [b.id], audience: PUBLIC, now: AT });
  const remembered = await h.call('perch_remember', { text: '工具入口想学画画', kind: 'judgment', refs: [a.id], stance: 'adopt' });
  const diary = await h.call('perch_diary', { text: '日记不是意愿事件', date: '2026-12-20' });
  assert.equal(remembered.ok, true); assert.equal(diary.ok, true);

  const willTypes = new Set(Object.keys(STATUS_BY_TYPE));
  assert.equal(willTypes.size, 13);
  // 既有入口一条 will 类型都不产。
  for (const ev of readEvents(h.file)) assert.equal(willTypes.has(ev.type), false, `旧入口不应产出 will 类型：${ev.type}`);
  assert.deepEqual(willState(readEvents(h.file)).items, []);

  // 新的最小写入口：perch_remember 的 will kind 产出一条 v1 合法事件，直接喂 willState 有结果，呈现节读得到。
  // 旧断言钉住的无 refs 认领按 D-2026-12-31-003 改为指回她本人的可见原话（a 是 herSpeak 原话）。
  const madeWill = await h.call('perch_remember', { text: '想以后每周去一次图书馆', kind: 'intention-created', refs: [a.id] });
  assert.equal(madeWill.ok, true);
  assert.equal(madeWill.written, true);
  const events = readEvents(h.file);
  const produced = events.filter((ev) => willTypes.has(ev.type));
  assert.equal(produced.length, 1);
  assert.equal(produced[0].type, 'intention-created');
  assert.equal(produced[0].source.kind, 'her');
  assert.equal(produced[0].body, '想以后每周去一次图书馆');
  assert.deepEqual(willState(events).items.map((i) => [i.kind, i.status]), [['intention', 'open']]);
  const def = h.seen.contexts.find((c) => c.name === 'perch:will');
  assert.ok(def, 'apply 应注册 perch:will 动态上下文');
  assert.match(def.text(HER), /想以后每周去一次图书馆/);
  assert.equal(def.text(OTHER), '');
  assert.equal(def.text({}), '');

  // 读侧本身没变：非 her / 普通 utterance 不产出；不改入参。
  const syn = (over = {}) => ({ type: 'intention-created', id: 'i1', source: { kind: 'her' }, seq: 100, refs: [], body: '想学画画', ...over });
  assert.equal(willState([syn()]).items[0].status, 'open');
  assert.equal(willState([syn({ source: { kind: 'owner' } })]).items.length, 0);
  assert.equal(willState([syn({ type: 'utterance' })]).items.length, 0);
  const input = [syn()]; const snapshot = JSON.stringify(input);
  willState(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('hazards（wire/7a 已接写入口 + 呈现节）：可选 hazards 只收封闭 8 类并落成 hazard:<id> 标签；调用方塞的 tags 仍被丢弃；没有文本→高危的自动检测', async (t) => {
  const h = mount(t);
  herSpeak({ file: h.file, body: '别怕，我一直都在', audience: PUBLIC, now: AT });
  observe({ file: h.file, from: { kind: 'other', person_id: 'p-1' }, body: '我看你有点像那种人', audience: PUBLIC, now: AT });
  const ok = await h.call('perch_remember', { text: '记住这句', kind: 'judgment', stance: 'hold' });
  assert.equal(ok.ok, true);

  // 没给 hazards、只在 tags 里塞：tags 不在 readArgs 白名单里，被丢弃，不落标签。
  const r = await h.call('perch_remember', { text: '带标签', kind: 'judgment', stance: 'hold', tags: ['hazard:empathy'] });
  assert.equal(r.ok, true);
  let events = readEvents(h.file);
  assert.equal(events.some((ev) => (ev.tags || []).includes('hazard:empathy')), false, '工具面不落调用方给的 tags');
  for (const ev of events) assert.deepEqual(hazardsOf(ev), []);
  assert.equal(events.some((ev) => (ev.tags || []).some((tg) => String(tg).startsWith('hazard:'))), false);

  // 新的最小入口：可选 hazards 字段（只收 HAZARDS 8 类 id）→ 标签落在这条新事件自己身上。
  const flagged = await h.call('perch_remember', { text: '这句话像诊断术语，先标出来', kind: 'judgment', stance: 'hold', refs: [events[1].id], hazards: ['diagnosis-term', 'peer-ai'] });
  assert.equal(flagged.ok, true);
  events = readEvents(h.file);
  const written = events.find((ev) => ev.id === flagged.eventId);
  assert.deepEqual(hazardsOf(written), ['diagnosis-term', 'peer-ai']);
  // 别的旧事件（包括 refs 指向的那条）一个字节没改，没有 hazard 标签。
  assert.deepEqual(hazardsOf(events[1]), []);
  // 呈现节：真实 apply 挂载出 perch:hazards，列出类别与出处链。
  const def = h.seen.contexts.find((c) => c.name === 'perch:hazards');
  assert.ok(def);
  assert.match(def.text(HER), /## 打过高危标记的话/);
  assert.match(def.text(HER), /diagnosis-term/);
  assert.equal(def.text(OTHER), '');

  // 模块导出仍是这三样（没有分类器/关键词表）；将来若加检测函数，这条会提醒重评能否在呈现层保守标注。
  const mod = await import('../../src/hazards.js');
  assert.deepEqual(Object.keys(mod).sort(), ['HAZARDS', 'hazardsOf', 'provenanceChain']);
  assert.equal(HAZARDS.length, 8);

  // 读侧可用：手工合成的 hazard 标签能读出（保序去重、封闭词表）；出处链沿 refs 回溯。
  assert.deepEqual(hazardsOf({ tags: ['hazard:empathy', 'hazard:relayed', 'hazard:unknown', 'hazard:empathy'] }), ['empathy', 'relayed']);
  const root = { id: 'e1', seq: 1, source: { kind: 'owner', person_id: null }, audience: PUBLIC, ts: '2026-12-20T09:00:00.000Z', refs: [] };
  const relay = { id: 'e2', seq: 2, source: { kind: 'other', person_id: 'p-1' }, audience: PUBLIC, ts: '2026-12-20T09:01:00.000Z', refs: ['e1'] };
  assert.deepEqual(provenanceChain([root, relay], 'e2').chain.map((x) => x.id), ['e2', 'e1']);
});

test('indexowner：index-correction / entity-alias-* 无生产者；没有可校验的落盘提案，也没有确定性检索消费方', async (t) => {
  const h = mount(t);
  herSpeak({ file: h.file, body: '先记一句', audience: PUBLIC, now: AT });
  observe({ file: h.file, from: { kind: 'other', person_id: 'p-1' }, body: '别人说的一句话', audience: PUBLIC, now: AT });
  const ok = await h.call('perch_remember', { text: '说好了周六爬山', kind: 'judgment', stance: 'hold' });
  assert.equal(ok.ok, true);
  const events = readEvents(h.file);
  assert.deepEqual(indexCorrections(events).items, []);
  assert.deepEqual(aliasProposalEvents(events).items, []);
  const ownedTypes = ['index-correction', 'entity-alias-proposed', 'entity-alias-confirmed', 'entity-alias-rejected'];
  for (const e of events) assert.equal(ownedTypes.includes(e.type), false);
  assert.equal(events.some((ev) => ev.field !== undefined && ev.input_refs !== undefined), false, '真实事件没有索引提案形状');

  // 读侧与校验本身可用（合成例子）：缺 input_refs 的提案不可用；explicit+confirmed 才 deterministic。
  const syn = { id: 'ic1', seq: 60, type: 'index-correction', refs: ['x'], body: '{}' };
  assert.deepEqual(indexCorrections([syn]).items.map((x) => x.id), ['ic1']);
  assert.deepEqual(aliasProposalEvents([{ id: 'a1', seq: 61, type: 'entity-alias-proposed', refs: [], body: '{}' }]).items.map((x) => x.type), ['entity-alias-proposed']);
  assert.equal(proposalUsage({ field: 'alias', source: 'explicit', status: 'confirmed', input_refs: ['ev-1'], version: 'v1' }), 'deterministic');
  assert.equal(proposalUsage({
    field: 'alias', source: 'model_judgment', status: 'candidate', input_refs: ['ev-1'], version: 'v1',
    model: 'm', modelVersion: '1', confidence: 0.6,
  }), 'candidate-only');
  assert.equal(proposalUsage({ field: 'alias', source: 'explicit', status: 'confirmed' }), 'unusable');
  assert.ok(indexProposalProblems({ field: 'alias', source: 'explicit', status: 'confirmed' }).includes('缺 input_refs'));
});

test('hot（wire/7a 已接）：入站 onEvent 落账成功后对入站消息跑 scanHotEntities；命中只追加 hot 记录（不触模型/不回发）；perch:hot 动态上下文按 reader 可见集消费', async (t) => {
  const h = mount(t);
  const said = herSpeak({ file: h.file, body: '林檎今天在窗边晒太阳', entities: ['林檎'], audience: PUBLIC, now: AT });
  let events = readEvents(h.file);
  assert.ok(events.find((e) => e.id === said.id).tags.includes('entity:林檎'));

  // 读侧本身：给一句入站消息能命中；空/非字符串不命中。
  const hit = scanHotEntities(events, '你还记得林檎吗', { limitPerEntity: 2 });
  assert.equal(hit.hits.length, 1);
  assert.equal(hit.hits[0].entity, '林檎');
  assert.ok(hit.hits[0].events.length >= 1);
  assert.deepEqual(scanHotEntities(events, '').hits, [], '没有消息不命中');
  assert.deepEqual(scanHotEntities(events, undefined).hits, [], 'message 非字符串不命中');

  // 真实入站钩子：handler 经 ingestInbound 落账后调 scanHotEntities，命中追加一条 hot 记录（无模型、无回发）。
  const state = { accountId: 'acct-1', client: null };
  const onEvent = createQqInboundHandler(h.config, state);
  assert.equal(onEvent({ kind: 'message', channel: 'qq', accountId: 'acct-1', messageId: 'm-hot-1', scope: 'private:900000001', sender: { id: '900000001' }, text: '你还记得林檎吗', ts: '2026-12-20T09:00:00.000Z' }), null);
  events = readEvents(h.file);
  const inbound = events.find((e) => e.type === 'utterance' && e.turn_id === 'inbound');
  const hot = events.find((e) => e.turn_id === 'hot');
  assert.ok(inbound && hot, '入站一条 + hot 记录一条');
  assert.equal(hot.id, `hot:${inbound.id}:0`);
  assert.deepEqual(hot.refs, [inbound.id, said.id]);
  assert.equal(hot.source.kind, 'system');
  assert.deepEqual(hot.audience, inbound.audience, 'audience 继承入站（同一 ACL）');
  assert.ok(hot.tags.includes('hot-entity') && hot.tags.includes('hot-entity:林檎') && hot.tags.includes(`hot-for:${inbound.id}`));

  // perch:hot 动态上下文：默认 owner 读取范围看不到 person:* 私聊入站派生出的 hot 记录（ACL 正解）；带该 person scope 的授权可见。
  const hotDef = h.seen.contexts.find((c) => c.name === 'perch:hot');
  assert.ok(hotDef && hotDef.order === 128);
  assert.equal(presentL2RestPrompt('hot', h.config), '', '无授权时不把私聊派生的 hot 记录呈现给 owner 默认范围');
  h.config.hostContext = { authenticated: true, viewer: 'owner', instanceId: 'i-owner' };
  h.config.grants = [{ viewer: 'owner', instanceId: 'i-owner', scopes: ['person:900000001'], purpose: 'wire7a-hot', expiresAt: '2099-01-01T00:00:00.000Z' }];
  const shown = presentL2RestPrompt('hot', h.config);
  assert.match(shown, /## 入站消息里提到的熟名字/);
  assert.ok(shown.includes('林檎') && shown.includes(said.id), '给出实体与相关旧事线索');
  assert.equal(shown.includes('你还记得林檎吗'), false, '不把入站原话拼进这一节');
  // 既有 6 个 perch:l2-* 与 hot 新节分开：L2_REST_SECTIONS 不变。
  assert.equal(h.seen.contexts.filter((x) => String(x.name).startsWith('perch:l2-')).length, 6);
  assert.equal(L2_REST_SECTIONS.some((s) => s.id === 'hot'), false);
});

test('namesearch / pastcheck：查询期语义（要 term）在 perch_recall 之外；recall 条目仍固定 4 键，不因它们变形', async (t) => {
  const h = mount(t);
  const said = herSpeak({ file: h.file, body: '林檎今天在窗边晒太阳', audience: PUBLIC, now: AT });
  observe({ file: h.file, from: { kind: 'other', person_id: 'p-1' }, body: '我绝对没有去过海边', audience: PUBLIC, now: AT });
  const events = readEvents(h.file);
  const before = readFileSync(h.file, 'utf8');

  const r = await h.call('perch_recall', { query: '林檎', limit: 10 });
  assert.equal(r.ok, true);
  assert.ok(r.items.some((item) => item.id === said.id));
  for (const item of r.items) assert.deepEqual(Object.keys(item).sort(), ['citable', 'id', 'text', 'truncated']);
  assert.equal(Object.hasOwn(r.items.find((item) => item.id === said.id), 'seq'), false);

  // nameSearch：命中形状 {seq,id,ts,layer}，没有 text/citable/truncated；必须传 term。
  const ns = nameSearch(events, '林檎');
  assert.equal(ns.term, '林檎');
  assert.equal(ns.mentions, 1);
  assert.deepEqual(Object.keys(ns.hits[0]).sort(), ['id', 'layer', 'seq', 'ts']);
  assert.equal(ns.hits[0].layer, 'name');
  assert.equal(ns.hits[0].id, said.id);
  assert.equal(nameSearch(events, '', {}).hits.length, 0);

  // pastcheck：只按词面摆冲突事实、标强弱，不改她的话；要显式 term。
  const cf = conflictFacts(events, '海边');
  assert.equal(cf.matches.length, 1);
  assert.deepEqual(Object.keys(cf.matches[0]).sort(), ['body', 'id', 'seq', 'ts']);
  assert.deepEqual(claimStance('我绝对没有去过海边'), { absolute: true, vague: false });
  assert.deepEqual(claimStance('记不清了'), { absolute: false, vague: true });
  assert.deepEqual(conflictFacts(events, '').matches, []);

  // 呈现层无查询期输入，也不注册这两节；失败回 ''。
  assert.equal(L2_REST_SECTIONS.some((s) => s.id === 'namesearch' || s.id === 'pastcheck'), false);
  assert.equal(presentL2RestPrompt('namesearch', h.config), '');
  assert.equal(presentL2RestPrompt('pastcheck', h.config), '');
  assert.equal(presentL2RestPrompt('pastcheck', { ...h.config, hostContext: { authenticated: true, viewer: 'guest', instanceId: 'i-guest' } }), '');
  assert.equal(readFileSync(h.file, 'utf8'), before, '查询/对照不改账');
});
