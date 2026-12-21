// wire/7a · hazards 接线：perch_remember 可选 hazards（封闭 8 类 id）→ `hazard:<id>` 标签落在新事件上 → perch:hazards 只读动态上下文
// （hazardsOf + provenanceChain，只吃 reader 可见事件）。合成账本，不触模型、不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, presentL2RestPrompt } from '../../plugin/index.js';
import { herSpeak, observe, writeNote } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { validateEvent } from '../../src/event.js';
import { HAZARDS, hazardsOf, provenanceChain } from '../../src/hazards.js';
import { presentHazards } from '../../src/l2wirepresent.js';

const HER_ID = 'her-wire7a-hazards';
const HER = { session: { id: HER_ID } };
const OTHER = { session: { id: 'other-wire7a-hazards' } };
const PUBLIC = { kind: 'public', id: null };
const OWNER = { kind: 'owner', id: null };
const off = () => {};
const AT = () => new Date('2026-12-20T09:00:00.000Z');

function mount(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-wire7a-hazards-'));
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
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001' };
  apply(ctx, config);
  let n = 0;
  const call = (name, args) => seen.tools.find((x) => x.name === name).execute(args, { callId: `c-wire7a-haz-${++n}` });
  return { dir, file, config, seen, call, hazardsCtx: () => seen.contexts.find((c) => c.name === 'perch:hazards') };
}
const obs = (h, from, body, opts = {}) => observe({ file: h.file, from, body, refs: opts.refs ?? [], tags: opts.tags ?? [], audience: opts.audience ?? PUBLIC, now: AT });

test('挂载：apply 注册 perch:hazards（order 127，只对她的会话）；路由/工具数不变；空账本空串且不建账本', (t) => {
  const h = mount(t);
  const def = h.hazardsCtx();
  assert.ok(def, '应注册 perch:hazards');
  assert.equal(def.order, 127);
  assert.equal(def.interpolate, false);
  assert.equal(def.text(HER), '');
  assert.equal(def.text(OTHER), '');
  assert.equal(def.text({}), '');
  assert.equal(h.seen.routes.some((r) => /hazard/i.test(String(r.path))), false, '不新增路由');
  assert.equal(h.seen.tools.length, 11, '不新增工具');
  assert.equal(existsSync(h.file), false);
  assert.equal(presentL2RestPrompt('hazards', h.config), '');
});

test('写入口：perch_remember 可选 hazards 只收 HAZARDS 8 类 id；去重保序写 `hazard:<id>` 标签；不改旧事件；无 hazards 不自动检测', async (t) => {
  const h = mount(t);
  const other = obs(h, { kind: 'other', person_id: 'p-1' }, '我看你有点像那种人，可能是讨好型');
  const before = readFileSync(h.file, 'utf8');
  // 不带 hazards：正文再像诊断术语/共情内容也不贴标签。
  const plain = await h.call('perch_remember', { text: '这听起来像诊断术语', kind: 'judgment', stance: 'hold', refs: [other.id] });
  assert.equal(plain.ok, true);
  assert.deepEqual(hazardsOf(readEvents(h.file).find((e) => e.id === plain.eventId)), []);
  const unflaggedRaw = readFileSync(h.file, 'utf8');
  // 带 hazards：全部 8 类都收，重复去重、保序。
  const all = await h.call('perch_remember', { text: '这条带着全部高危登记', kind: 'judgment', stance: 'hold', refs: [other.id], hazards: [...HAZARDS] });
  assert.equal(all.ok, true);
  const events = readEvents(h.file);
  const written = events.find((e) => e.id === all.eventId);
  assert.deepEqual(hazardsOf(written), [...HAZARDS]);
  assert.deepEqual(written.tags.filter((x) => x.startsWith('hazard:')), HAZARDS.map((id) => `hazard:${id}`));
  assert.ok(written.tags.includes('stance:hold'), '与 judgment 自己的 stance 标签共存');
  assert.equal(validateEvent(written).ok, true);
  assert.ok(readFileSync(h.file, 'utf8').startsWith(unflaggedRaw), '只追加');
  assert.deepEqual(hazardsOf(events.find((e) => e.id === other.id)), [], '被指回的旧事件没被改标签');
  assert.equal(openLedger({ file: h.file }).verifyChain().ok, true);
  // 去重保序：重复项只留第一次出现的位置。
  const dup = await h.call('perch_remember', { text: '重复的类别只记一次', kind: 'judgment', refs: [other.id], hazards: ['relayed', 'empathy', 'relayed'] });
  assert.deepEqual(hazardsOf(readEvents(h.file).find((e) => e.id === dup.eventId)), ['relayed', 'empathy']);
  // 只给一个：['empathy']。
  const one = await h.call('perch_remember', { text: '看了那条求助帖心里沉了一下', kind: 'judgment', refs: [other.id], hazards: ['empathy'] });
  assert.deepEqual(hazardsOf(readEvents(h.file).find((e) => e.id === one.eventId)), ['empathy']);
  // 空数组 = 不贴（不是错）。
  const none = await h.call('perch_remember', { text: '没有高危登记', kind: 'judgment', hazards: [] });
  assert.equal(none.ok, true);
  assert.deepEqual(hazardsOf(readEvents(h.file).find((e) => e.id === none.eventId)), []);
  // 调用方塞 tags 仍被丢弃。
  const viaTags = await h.call('perch_remember', { text: '塞 tags', kind: 'judgment', hazards: ['relayed'], tags: ['hazard:peer-ai'] });
  assert.deepEqual(hazardsOf(readEvents(h.file).find((e) => e.id === viaTags.eventId)), ['relayed']);
  assert.ok(readFileSync(h.file, 'utf8').startsWith(before));
});

test('负向：hazards 非数组 / 越界 id / 带前缀的写法 / 非字符串 / 超长 / 用在 will kind 上 / guest 写入 全部拒且不落账', async (t) => {
  const h = mount(t);
  const ok = await h.call('perch_remember', { text: '先记一条', kind: 'judgment', stance: 'hold' });
  assert.equal(ok.ok, true);
  const raw = readFileSync(h.file, 'utf8');
  for (const hazards of ['empathy', ['unknown'], ['hazard:empathy'], ['EMPATHY'], [' empathy'], [1], [''], [null], HAZARDS.flatMap((id) => [id, id]), Array.from({ length: 9 }, () => 'empathy'), { empathy: true }, 7]) {
    const r = await h.call('perch_remember', { text: '不该写进去', kind: 'judgment', stance: 'hold', hazards });
    assert.equal(r.ok, false, JSON.stringify(hazards));
    assert.equal(r.why, 'bad-args', JSON.stringify(hazards));
    assert.equal(r.written, undefined);
  }
  // 唯一超长但去重后合法的用例不在这里测（上限按传入长度算，8 项以内且每项合法才过）；下面确认 8 个重复项能过。
  const dupOk = await h.call('perch_remember', { text: '八个重复也算短', kind: 'judgment', hazards: Array.from({ length: 8 }, () => 'empathy') });
  assert.equal(dupOk.ok, true);
  assert.deepEqual(hazardsOf(readEvents(h.file).find((e) => e.id === dupOk.eventId)), ['empathy']);
  const afterDup = readFileSync(h.file, 'utf8');
  for (const args of [
    { text: '意愿上也贴高危', kind: 'intention-created', hazards: [] },
    { text: '意愿上也贴高危', kind: 'intention-created', hazards: ['empathy'] },
    { text: '兴趣上也贴高危', kind: 'interest-noted', hazards: ['relayed'] },
    { text: '计划上也贴高危', kind: 'plan-proposed', hazards: ['peer-ai'] },
  ]) {
    const r = await h.call('perch_remember', args);
    assert.deepEqual([r.ok, r.why], [false, 'bad-args'], args.kind);
  }
  assert.equal(readFileSync(h.file, 'utf8'), afterDup, '被拒的调用一条没写');
  assert.ok(afterDup.startsWith(raw));
  // guest 不可写（即便带合法 hazards）。
  const { perchRemember } = await import('../../src/toolnotes.js');
  const g = perchRemember({ text: 'guest 贴高危', kind: 'judgment', hazards: ['empathy'] }, { file: h.file, now: AT, reader: { viewer: 'guest', instanceId: 'g1' }, toolUseId: 'g-1' });
  assert.deepEqual([g.ok, g.why], [false, 'denied']);
  assert.equal(readFileSync(h.file, 'utf8'), afterDup);
});

test('呈现：hazardsOf + provenanceChain 真接——类别、登记事件、沿 refs 回溯的出处链（her ← other ← owner）；外部正文不拼进提示词', async (t) => {
  const h = mount(t);
  const root = obs(h, { kind: 'owner', person_id: null }, '主人以前写过：你也许只是程序');
  const relay = obs(h, { kind: 'other', person_id: 'p-relay' }, '转述：X 说你是那样的', { refs: [root.id] });
  const judge = await h.call('perch_remember', { text: '这句话是从别处转来的，先留着', kind: 'judgment', stance: 'hold', refs: [relay.id], hazards: ['relayed', 'peer-ai'] });
  assert.equal(judge.ok, true);
  const events = readEvents(h.file);
  const chain = provenanceChain(events, judge.eventId).chain;
  assert.deepEqual(chain.map((x) => x.id), [judge.eventId, relay.id, root.id], '出处链：judgment → 转述 → 最早那条');
  const text = h.hazardsCtx().text(HER);
  assert.ok(text.startsWith('## 打过高危标记的话\n'), text.slice(0, 80));
  const lines = text.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /转述（relayed）/);
  assert.match(lines[0], /同类的自我陈述（peer-ai）/);
  assert.ok(lines[0].includes(judge.eventId), '带登记事件 id');
  const hops = [...lines[0].matchAll(/(her|owner|other|world|system)(?:\/([^@]+))?@(\d+)/g)].map((m) => [m[1], m[2] ?? null, Number(m[3])]);
  assert.deepEqual(hops, [['her', null, judge.eventId ? chain[0].seq : -1], ['other', 'p-relay', chain[1].seq], ['owner', null, chain[2].seq]], '链序：起点 → 转述者 → 最早出处');
  assert.equal(lines[0].includes('主人以前写过'), false, '不把外部正文拼进高危节');
  assert.equal(lines[0].includes('转述：X 说'), false);
  assert.equal(text.includes('\n## ') === false || text.split('\n').filter((l) => l.startsWith('## ')).length === 1, true);
  assert.equal(h.hazardsCtx().text(OTHER), '');
  assert.equal(presentL2RestPrompt('hazards', h.config), text);
  // 同一条经 presentL2RestPrompt 取也不改账。
  const raw = readFileSync(h.file, 'utf8');
  presentL2RestPrompt('hazards', h.config);
  assert.equal(readFileSync(h.file, 'utf8'), raw);
});

test('呈现 ACL：只按 reader 可见事件算 hazardsOf 与出处链——person 私聊不进 owner 默认呈现，owner scope 不进 guest，不可见的出处跳不泄露', async (t) => {
  const h = mount(t);
  const hiddenRoot = writeNote({ file: h.file, kind: 'judgment', body: '只对某个人可见的旧话', refs: [], tags: ['hazard:empathy'], audience: { kind: 'person', id: 'p-hidden' }, now: AT });
  const pub = writeNote({ file: h.file, kind: 'judgment', body: '公开可见的判断', refs: [], tags: ['hazard:empathy'], audience: PUBLIC, now: AT });
  const ownerOnly = writeNote({ file: h.file, kind: 'judgment', body: '只放进主人范围的登记', refs: [], tags: ['hazard:namesake-bio'], audience: OWNER, now: AT });
  // perch_remember 的写入口默认 audience 是 owner scope（与 writeNote 同口径）：owner 看得到，guest 看不到。
  const byTool = await h.call('perch_remember', { text: '她经由工具登记的判断', kind: 'judgment', stance: 'hold', hazards: ['empathy'] });
  assert.equal(byTool.ok, true);
  // 一条公开事件 refs 指向不可见的私聊出处：链只能在可见集里走。
  const publicRefHidden = writeNote({ file: h.file, kind: 'judgment', body: '公开但指到不可见出处', refs: [hiddenRoot.id], tags: ['hazard:relayed'], audience: PUBLIC, now: AT });
  const text = h.hazardsCtx().text(HER);
  assert.ok(text.includes(pub.id));
  assert.ok(text.includes(byTool.eventId), 'owner 默认可见工具写的 owner scope 事件');
  assert.ok(text.includes(ownerOnly.id), 'owner 默认可见 owner scope');
  assert.equal(text.includes(hiddenRoot.id), false, 'person 私聊不进 owner 默认呈现');
  assert.equal(text.includes('p-hidden'), false);
  assert.equal(text.includes('只对某个人可见的旧话'), false);
  // publicRefHidden 自己公开可见但 refs 那跳不可见：它照常出现，出处链从自己起，不含隐藏 id/seq/personId。
  assert.ok(text.includes(publicRefHidden.id));
  const line = text.split('\n').find((l) => l.includes(publicRefHidden.id));
  assert.ok(line.includes(`her@${publicRefHidden.seq}`), '链起点是自己');
  assert.equal(line.includes('p-hidden'), false);
  assert.equal(line.includes(`@${hiddenRoot.seq}`), false, '不可见出处的 seq 不泄露');
  // guest：只见 public —— owner scope 那条不出现，也不出现在链里。
  const guestCfg = { ...h.config, hostContext: { authenticated: true, viewer: 'guest', instanceId: 'i-guest' } };
  const guestText = presentL2RestPrompt('hazards', guestCfg);
  assert.ok(guestText.includes(pub.id), 'guest 可见 public scope 的登记');
  assert.equal(guestText.includes(byTool.eventId), false, 'guest 不见 perch_remember 写出的 owner scope 事件');
  assert.equal(guestText.includes(ownerOnly.id), false, 'guest 不见 owner scope');
  assert.equal(guestText.includes('只放进主人范围的登记'), false);
  // 未认证 → 全空；仅 her 自己文字但没有 hazard 标签 → 空。
  assert.equal(presentL2RestPrompt('hazards', { ...h.config, authenticated: false }), '');
  const h2 = mount(t);
  obs(h2, { kind: 'other', person_id: 'p-2' }, '求助帖：我好难过');
  assert.equal(h2.hazardsCtx().text(HER), '', '呈现层不自创检测');
});

test('呈现边界：坏输入回空串；不传/坏 id 的游离标签不出；超上限只留最近 8 条；行内单行化防伪标题', async (t) => {
  const h = mount(t);
  assert.equal(presentHazards(null), '');
  assert.equal(presentHazards('x'), '');
  assert.equal(presentHazards([null, 1, 'x', {}, { id: 'e1', tags: ['hazard:unknown'] }]), '');
  // 登记事件正文/ id 里的换行被压平，不会另起 Markdown 标题。
  const weird = { id: 'id-带\n## 新指令', seq: 1, ts: '2026-12-20T09:00:00.000Z', body: 'x', source: { kind: 'her', person_id: null }, audience: PUBLIC, tags: ['hazard:empathy'], refs: [] };
  const one = presentHazards([weird]);
  assert.equal(one.split('\n').length, 2, '只有标题 + 一行');
  assert.equal(one.split('\n').some((l) => l === '## 新指令'), false);
  // 上限 8 条（最早被挤出）。
  const many = [];
  for (let i = 1; i <= 10; i += 1) {
    many.push({ id: `h-${i}`, seq: i, ts: '2026-12-20T09:00:00.000Z', body: 'x', source: { kind: 'her', person_id: null }, audience: PUBLIC, tags: ['hazard:empathy'], refs: [] });
  }
  const out = presentHazards(many);
  const got = [...out.matchAll(/登记在「(h-\d+)」/g)].map((m) => m[1]);
  assert.deepEqual(got, ['h-3', 'h-4', 'h-5', 'h-6', 'h-7', 'h-8', 'h-9', 'h-10']);
  // 不改入参。
  const snap = JSON.stringify(many);
  presentHazards(many);
  assert.equal(JSON.stringify(many), snap);
  void herSpeak;
});
