// wire-l2final（L2 余下 8 个不可达模块的收口核对）：will / hazards / clearproof / indexowner / hot / namesearch / pastcheck / unit。
// 结论：8 个都不硬接（不改 plugin/index.js、不改 src、不新增路由/工具/上下文、不改 perch_recall 4 键条目）。
// 本文件用契约对照测试钉住「为什么接不了」：真实 apply 挂载 + 合成账本 + 真实写入入口/召回工具，
// 逐模块证明读侧可用、但缺少生产者/入站消息/查询期输入，或与既有查询形状冲突；将来补了上游，这些断言会提醒重评。
// 不触模型、不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, presentL2RestPrompt } from '../../plugin/index.js';
import { herSpeak, observe, writeNote } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { L2_REST_SECTIONS } from '../../src/l2restpresent.js';
import { PERCH_TOOLS } from '../../src/toolsurface.js';
import { willState, STATUS_BY_TYPE } from '../../src/will.js';
import { HAZARDS, hazardsOf, provenanceChain } from '../../src/hazards.js';
import { clearEffect, clearProofProblems, rejudgedTargets } from '../../src/clearproof.js';
import { indexCorrections, aliasProposalEvents, indexProposalProblems, proposalUsage } from '../../src/indexowner.js';
import { scanHotEntities } from '../../src/hot.js';
import { nameSearch } from '../../src/namesearch.js';
import { conflictFacts, claimStance } from '../../src/pastcheck.js';
import { buildUnit, unitSource, isUnit } from '../../src/unit.js';

const PUBLIC = { kind: 'public', id: null };
const HER_ID = 'her-l2final';
const HER = { session: { id: HER_ID } };
const OTHER = { session: { id: 'other-l2final' } };
const off = () => {};
const AT = () => new Date('2026-12-20T09:00:00.000Z');
const FINAL_IDS = ['will', 'hazards', 'clearproof', 'indexowner', 'hot', 'namesearch', 'pastcheck', 'unit'];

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
  const call = (name, args) => tool(name).execute(args, { callId: `c-l2final-${++n}` });
  return { dir, file, config, seen, tool, call };
}

test('收口边界：真实挂载仍只有 6 个 perch:l2-* 上下文；8 个模块不在呈现面/工具表/路由里，未接模块取章节回空串', (t) => {
  const h = mount(t);
  const l2 = h.seen.contexts.filter((x) => String(x.name).startsWith('perch:l2-'));
  assert.deepEqual(l2.map((x) => x.name), L2_REST_SECTIONS.map((x) => x.name));
  assert.deepEqual(L2_REST_SECTIONS.map((x) => x.id), ['knowledge', 'claims', 'material', 'absorb', 'narrative', 'relation']);
  for (const id of FINAL_IDS) {
    assert.equal(L2_REST_SECTIONS.some((s) => s.id === id), false, `${id} 不进呈现面`);
    assert.equal(presentL2RestPrompt(id, h.config), '');
    assert.equal(h.seen.contexts.some((c) => String(c.name).includes(id)), false);
  }
  assert.deepEqual(h.seen.tools.map((x) => x.name), [...PERCH_TOOLS]);
  for (const r of h.seen.routes) {
    assert.equal(/l2-|will|hazard|clearproof|indexowner|namesearch|pastcheck|unit/i.test(String(r.path)), false, `不应有 ${r.path}`);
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

test('will：读侧可用但当前运行时无生产者——真实入口只落既有事件类型，willState 对真实账本恒空（含逾期 now）', async (t) => {
  const h = mount(t);
  const a = herSpeak({ file: h.file, body: '我想以后每周去一次图书馆', audience: PUBLIC, now: AT });
  const b = observe({ file: h.file, from: { kind: 'owner', person_id: null }, body: '主人说：周末去爬山', audience: PUBLIC, now: AT });
  writeNote({ file: h.file, kind: 'judgment', body: '周六爬山这件事先记下', refs: [b.id], stance: 'hold', audience: PUBLIC, now: AT });
  writeNote({ file: h.file, kind: 'self', body: '说到做到的性子我要慢慢养', refs: [a.id], audience: PUBLIC, now: AT });
  writeNote({ file: h.file, kind: 'revise', body: '改口：游泳不去了', verdict: 'refuted', refs: [b.id], audience: PUBLIC, now: AT });
  const remembered = await h.call('perch_remember', { text: '工具入口想学画画', kind: 'judgment', refs: [a.id], stance: 'adopt' });
  const diary = await h.call('perch_diary', { text: '日记不是意愿事件', date: '2026-12-20' });
  assert.equal(remembered.ok, true); assert.equal(diary.ok, true);

  const events = readEvents(h.file);
  const willTypes = new Set(Object.keys(STATUS_BY_TYPE));
  assert.equal(willTypes.size, 13);
  for (const ev of events) assert.equal(willTypes.has(ev.type), false, `真实入口不应产出 will 类型：${ev.type}`);
  assert.deepEqual(willState(events).items, []);
  assert.deepEqual(willState(events, { now: '2027-01-01T00:00:00.000Z' }).items, []);

  // 读侧本身没问题：合成的 her 显式类型事件能产出；非 her / 普通 utterance 不产出；不改入参。
  const syn = (over = {}) => ({ type: 'intention-created', id: 'i1', source: { kind: 'her' }, seq: 100, refs: [], body: '想学画画', ...over });
  assert.equal(willState([syn()]).items[0].status, 'open');
  assert.equal(willState([syn({ source: { kind: 'owner' } })]).items.length, 0);
  assert.equal(willState([syn({ type: 'utterance' })]).items.length, 0);
  const input = [syn()]; const snapshot = JSON.stringify(input);
  willState(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('hazards：只导出封闭 8 类 + 读标签 + 追 refs；没有文本→高危的检测规则；真实写入面产不出 hazard:<id> 标签', async (t) => {
  const h = mount(t);
  herSpeak({ file: h.file, body: '别怕，我一直都在', audience: PUBLIC, now: AT });
  observe({ file: h.file, from: { kind: 'other', person_id: 'p-1' }, body: '我看你有点像那种人', audience: PUBLIC, now: AT });
  const ok = await h.call('perch_remember', { text: '记住这句', kind: 'judgment', stance: 'hold' });
  assert.equal(ok.ok, true);

  // 工具 schema 不暴露 tags：readArgs 只挑白名单键，塞进去的 tags 被丢弃——即便调用成功，标签也进不了账本。
  const r = await h.call('perch_remember', { text: '带标签', kind: 'judgment', stance: 'hold', tags: ['hazard:empathy'] });
  assert.equal(r.ok, true);
  const events = readEvents(h.file);
  assert.equal(events.some((ev) => (ev.tags || []).includes('hazard:empathy')), false, '工具面不落调用方给的 hazard 标签');
  for (const ev of events) assert.deepEqual(hazardsOf(ev), []);
  assert.equal(events.some((ev) => (ev.tags || []).some((tg) => String(tg).startsWith('hazard:'))), false);

  // 模块导出就是这三样（没有分类器/关键词表）；将来若加检测函数，这条会提醒重评能否在呈现层保守标注。
  const mod = await import('../../src/hazards.js');
  assert.deepEqual(Object.keys(mod).sort(), ['HAZARDS', 'hazardsOf', 'provenanceChain']);
  assert.equal(HAZARDS.length, 8);

  // 读侧可用：手工合成的 hazard 标签能读出（保序去重、封闭词表）；出处链沿 refs 回溯。
  assert.deepEqual(hazardsOf({ tags: ['hazard:empathy', 'hazard:relayed', 'hazard:unknown', 'hazard:empathy'] }), ['empathy', 'relayed']);
  const root = { id: 'e1', seq: 1, source: { kind: 'owner', person_id: null }, audience: PUBLIC, ts: '2026-12-20T09:00:00.000Z', refs: [] };
  const relay = { id: 'e2', seq: 2, source: { kind: 'other', person_id: 'p-1' }, audience: PUBLIC, ts: '2026-12-20T09:01:00.000Z', refs: ['e1'] };
  assert.deepEqual(provenanceChain([root, relay], 'e2').chain.map((x) => x.id), ['e2', 'e1']);
});

test('clearproof：taint-cleared 无写入入口；真实改口 revise(refuted) 不算它的消解；合规 proof 只对合成事件生效', (t) => {
  const h = mount(t);
  const src = observe({
    file: h.file, from: { kind: 'other', person_id: 'p-1' }, body: '转来的话：她一向小气',
    taint: 'untrusted', taint_refs: ['o1'], audience: PUBLIC, now: AT,
  });
  const revise = writeNote({ file: h.file, kind: 'revise', body: '改口：这句话不成立', verdict: 'refuted', refs: [src.id], audience: PUBLIC, now: AT });
  const events = readEvents(h.file);
  assert.equal(events.some((e) => e.type === 'taint-cleared'), false, '真实写入入口产不出 taint-cleared');
  const rev = events.find((e) => e.id === revise.id);
  assert.ok(rev.tags.includes('refuted'));
  assert.equal(clearEffect(rev), null, 'clearproof 只认 type=taint-cleared，不认 revise+refuted（那是 taint.js 的消解口径）');
  assert.deepEqual(clearProofProblems(rev), [], '不归 clearproof 管，不报问题');
  assert.deepEqual(rejudgedTargets(events), []);

  // 合规 proof 只在合成时生效：函数没问题，缺的是写入者。
  const proof = JSON.stringify({
    target_refs: [src.id], review_refs: [rev.id], stance: '改判', scope: '判断层',
    cleared_by: 'her', evidence_refs: [], no_counterevidence: true,
  });
  const synthetic = { id: 'tc1', seq: 50, type: 'taint-cleared', body: proof, refs: [src.id], tags: [], source: { kind: 'her', person_id: null } };
  assert.deepEqual(clearProofProblems(synthetic), []);
  assert.equal(clearEffect(synthetic), 'rejudged');
  assert.deepEqual(rejudgedTargets([synthetic]), [src.id]);
  // 缺 no_counterevidence 的 proof 不合规（口径仍在）。
  const bad = { ...synthetic, body: JSON.stringify({ ...JSON.parse(proof), no_counterevidence: undefined }) };
  assert.equal(clearEffect(bad), null);

  const before = readFileSync(h.file, 'utf8');
  clearEffect(rev); rejudgedTargets(events); clearProofProblems(synthetic);
  assert.equal(readFileSync(h.file, 'utf8'), before, '只读派生不改账');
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

test('hot：scanHotEntities 必须喂入站消息才命中；动态上下文 text(context) 拿不到消息，也没有召起/调度钩子', async (t) => {
  const h = mount(t);
  const said = herSpeak({ file: h.file, body: '林檎今天在窗边晒太阳', entities: ['林檎'], audience: PUBLIC, now: AT });
  const events = readEvents(h.file);
  assert.ok(events.find((e) => e.id === said.id).tags.includes('entity:林檎'));

  // 事件里有实体；给一句入站消息能命中——语义是「入站命中即被动召起」，不是每轮呈现。
  const hit = scanHotEntities(events, '你还记得林檎吗', { limitPerEntity: 2 });
  assert.equal(hit.hits.length, 1);
  assert.equal(hit.hits[0].entity, '林檎');
  assert.ok(hit.hits[0].events.length >= 1);
  assert.deepEqual(scanHotEntities(events, '').hits, [], '没有消息不命中');
  assert.deepEqual(scanHotEntities(events, undefined).hits, [], 'message 非字符串不命中');

  // 呈现层只有 (sectionId, config)；注册的 dynamic context text(context) 只收会话上下文，拿不到当前消息。
  const l2defs = h.seen.contexts.filter((x) => String(x.name).startsWith('perch:l2-'));
  assert.equal(l2defs.length, 6);
  for (const def of l2defs) assert.ok(def.text.length <= 1, 'context text 只接 context，不接消息');
  assert.equal(presentL2RestPrompt('hot', h.config), '');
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

test('unit：buildUnit 的带出处冻结单元与 perch_recall 4 键条目形状冲突（既有测试已钉死 4 键），不硬接', async (t) => {
  const h = mount(t);
  const said = herSpeak({ file: h.file, body: '林檎今天在窗边晒太阳', audience: PUBLIC, now: AT });
  const events = readEvents(h.file);
  const r = await h.call('perch_recall', { query: '林檎', limit: 10 });
  assert.equal(r.ok, true);
  const item = r.items.find((x) => x.id === said.id);
  assert.ok(item);
  assert.deepEqual(Object.keys(item).sort(), ['citable', 'id', 'text', 'truncated']);

  const unit = buildUnit(events, { seq: said.seq });
  assert.equal(isUnit(unit), true);
  assert.equal(Object.isFrozen(unit), true);
  const keys = Object.keys(unit).sort();
  for (const k of ['audienceId', 'audienceKind', 'body', 'fidelity', 'personId', 'refs', 'seq', 'sourceKind', 'speaker', 'taint', 'taint_refs', 'tags', 'ts']) {
    assert.ok(keys.includes(k), `unit 应带 ${k}`);
  }
  assert.equal(keys.includes('citable'), false);
  assert.equal(keys.includes('text'), false);
  assert.equal(keys.includes('truncated'), false);
  assert.equal(unit.seq, said.seq);
  assert.equal(unit.body, '林檎今天在窗边晒太阳');
  assert.deepEqual(Object.keys(unitSource(unit)).sort(), ['audienceId', 'audienceKind', 'personId', 'refs', 'sourceKind', 'speaker', 'ts']);

  // 把 unit 直接塞进 recall 结果会破坏 core-l2self 已钉死的 4 键期望——本卡不改查询条目形状，因此不接。
  assert.notDeepEqual(keys, ['citable', 'id', 'text', 'truncated']);
  assert.equal(buildUnit(null, { seq: 1 }), null);
  assert.equal(buildUnit(events, null), null);
});
