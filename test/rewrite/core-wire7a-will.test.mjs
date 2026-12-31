// wire/7a · will 接线：perch_remember 的 13 个 will kind（capture.writeWill）→ 账本 v1 只追加事件 → willState → perch:will 只读动态上下文。
// 真实 apply 挂载 + 合成账本；不触模型、不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, presentL2RestPrompt, registerL2RestPrompt } from '../../plugin/index.js';
import { herSpeak, observe, writeNote, writeWill, writeDiary } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { validateEvent } from '../../src/event.js';
import { willState, STATUS_BY_TYPE } from '../../src/will.js';
import { presentWill, L2_WIRE_SECTIONS } from '../../src/l2wirepresent.js';

const HER_ID = 'her-wire7a-will';
const HER = { session: { id: HER_ID } };
const OTHER = { session: { id: 'other-wire7a-will' } };
const off = () => {};
const AT = () => new Date('2026-12-20T09:00:00.000Z');

function mount(t, cfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-wire7a-will-'));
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
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001', ...cfg };
  apply(ctx, config);
  let n = 0;
  // D-2026-12-31-003：认领写入口按本人绑定会话判定（exec.agent.id）；旧夹具未给 agent 会落成 herSelf=false。
  const call = (name, args) => seen.tools.find((x) => x.name === name).execute(args, { callId: `c-wire7a-will-${++n}`, agent: { id: HER_ID } });
  const remember = (args) => call('perch_remember', args);
  const willCtx = () => seen.contexts.find((c) => c.name === 'perch:will');
  return { dir, file, config, seen, call, remember, willCtx };
}

test('挂载：apply 注册 perch:will（order 126，只对她的会话）；既有 perch:l2-* 仍恰好 6 节、名字不变；无账本不注册', (t) => {
  const h = mount(t);
  const willCtx = h.willCtx();
  assert.ok(willCtx, '应注册 perch:will');
  assert.equal(willCtx.order, 126);
  assert.equal(willCtx.interpolate, false);
  assert.equal(typeof willCtx.text, 'function');
  assert.equal(h.seen.contexts.filter((c) => String(c.name).startsWith('perch:l2-')).length, 6, '既有 6 节不变');
  assert.equal(h.seen.routes.some((r) => /will/i.test(String(r.path))), false, '不新增路由');
  assert.equal(h.seen.tools.length, 11, '工具数仍 11');
  assert.equal(willCtx.text(HER), '', '空账本对她也回空串');
  assert.equal(willCtx.text(OTHER), '');
  assert.equal(willCtx.text({}), '');
  assert.equal(willCtx.text({ session: { id: '' } }), '');
  assert.equal(existsSync(h.file), false, '呈现只读，不建账本');
  assert.deepEqual(L2_WIRE_SECTIONS.filter((s) => s.id === 'will').map((s) => [s.id, s.name, s.order]), [['will', 'perch:will', 126]]);
  const calls = [];
  const sp = { context(def) { calls.push(def); return off; } };
  assert.equal(registerL2RestPrompt({ systemPrompt: sp }, {}), null);
  assert.equal(calls.length, 0);
  assert.equal(presentL2RestPrompt('will', h.config), '');
  assert.equal(presentL2RestPrompt('no-such', h.config), '');
});

test('真实入口：perch_remember 的 will kind 产出 v1 合法事件（source 写死 her、body=text），账本只追加且链校验通过', async (t) => {
  const h = mount(t);
  const seed = await h.call('perch_diary', { text: '今天想起一件事', date: '2026-12-20' });
  assert.equal(seed.ok, true);
  // D-2026-12-31-003：新认领必须有她本人可见来源/本人表达；旧断言钉住的无 refs 创建改为指回她本人原话。
  const said = herSpeak({ file: h.file, body: '我想以后每周去一次图书馆，也打算周末整理书架', audience: { kind: 'owner', id: null }, now: AT });
  const before = readFileSync(h.file, 'utf8');
  const beforeEvents = readEvents(h.file).length;
  assert.equal((await h.remember({ text: '想以后每周去一次图书馆', kind: 'intention-created', refs: [said.id] })).ok, true);
  assert.equal((await h.remember({ text: '对潮汐为什么涨落很好奇', kind: 'interest-noted' })).ok, true);
  assert.equal((await h.remember({ text: '打算周末整理书架', kind: 'plan-proposed', refs: [said.id], review_after: '2026-12-31T00:00:00.000Z' })).ok, true);
  const afterRaw = readFileSync(h.file, 'utf8');
  assert.ok(afterRaw.startsWith(before), '旧账本字节不动（只追加）');
  const events = readEvents(h.file);
  assert.equal(events.length, beforeEvents + 3);
  for (const ev of events) assert.equal(validateEvent(ev).ok, true, `事件要过账本 v1 校验：${ev.type}`);
  assert.equal(openLedger({ file: h.file }).verifyChain().ok, true, '哈希链完整');
  const wills = events.filter((ev) => Object.prototype.hasOwnProperty.call(STATUS_BY_TYPE, ev.type));
  assert.deepEqual(wills.map((e) => e.type), ['intention-created', 'interest-noted', 'plan-proposed']);
  assert.deepEqual(wills.map((e) => e.body), ['想以后每周去一次图书馆', '对潮汐为什么涨落很好奇', '打算周末整理书架']);
  for (const ev of wills) {
    assert.equal(ev.source.kind, 'her');
    assert.equal(ev.source.person_id, null);
    assert.deepEqual(ev.audience, { kind: 'owner', id: null });
    assert.equal(ev.action, 'think');
    assert.equal(Object.hasOwn(ev, 'review_after'), false, 'v1 事件顶层不夹带 review_after 字段');
  }
  // 认领（intention-created / plan-proposed）指回她本人原话；interest-noted 保持原契约（无 refs）。
  assert.deepEqual(wills[0].refs, [said.id]);
  assert.deepEqual(wills[1].refs, []);
  assert.deepEqual(wills[2].refs, [said.id]);
  assert.deepEqual(wills[2].tags, ['review_after:2026-12-31T00:00:00.000Z'], '复审时间编成 tag 承载');
  assert.deepEqual(wills[0].tags, []);
  // 直接喂 reducer：三项都建出；plan 的 review_after 可读出（读侧认 tag）。
  const state = willState(events);
  assert.deepEqual(state.items.map((i) => [i.id, i.kind, i.status]), [
    [wills[0].id, 'intention', 'open'], [wills[1].id, 'interest', 'open'], [wills[2].id, 'plan', 'proposed'],
  ]);
  assert.equal(state.items[2].review_after, '2026-12-31T00:00:00.000Z');
  assert.equal(willState(events, { now: '2026-12-31T00:00:00.000Z' }).items[2].status, 'proposed', '恰好到期不算逾期');
  assert.equal(willState(events, { now: '2027-01-01T00:00:00.000Z' }).items[2].status, 'pending-reconfirm');
});

test('呈现：perch:will 只对她的会话，列出未结束的意愿/兴趣/计划（种类+状态+正文+日期+id），只读不写账', async (t) => {
  const h = mount(t);
  const said = herSpeak({ file: h.file, body: '想以后每周去一次图书馆，也打算周末整理书架', audience: { kind: 'owner', id: null }, now: AT });
  await h.remember({ text: '想以后每周去一次图书馆', kind: 'intention-created', refs: [said.id] });
  await h.remember({ text: '对潮汐为什么涨落很好奇', kind: 'interest-noted' });
  await h.remember({ text: '打算周末整理书架', kind: 'plan-proposed', refs: [said.id], review_after: '2020-01-01T00:00:00.000Z' });
  const before = readFileSync(h.file, 'utf8');
  const text = h.willCtx().text(HER);
  assert.ok(text.startsWith('## 我还放在心上的意愿、兴趣和计划\n'), text.slice(0, 80));
  assert.match(text, /- 意愿·还愿意：「想以后每周去一次图书馆」（\d{4}-\d{2}-\d{2}，.+）/);
  assert.match(text, /- 兴趣·还愿意：「对潮汐为什么涨落很好奇」/);
  assert.match(text, /- 计划·到期了，待重新确认：「打算周末整理书架」/, '传了 now 的计划逾期只标待重新确认，不判违约');
  const events = readEvents(h.file);
  for (const ev of events.filter((e) => STATUS_BY_TYPE[e.type])) assert.ok(text.includes(ev.id), '行内带事件 id');
  assert.equal(h.willCtx().text(OTHER), '');
  assert.equal(h.willCtx().text({}), '');
  assert.equal(presentL2RestPrompt('will', h.config), text, 'presentL2RestPrompt 走同一呈现');
  assert.equal(readFileSync(h.file, 'utf8'), before, '呈现不改账本');
  assert.equal(existsSync(h.config.indexFile), false);
  // 直接调用 presentWill：坏输入一律空串；不传 now 不判逾期。
  assert.equal(presentWill(null), '');
  assert.equal(presentWill('x'), '');
  assert.equal(presentWill([{ id: 'bad', type: 'intention-created', seq: 'x' }]), '');
  const noNow = presentWill(events);
  assert.match(noNow, /计划·打算着：「打算周末整理书架」/);
  const frozen = JSON.stringify(events);
  presentWill(events, { now: '2027-01-01T00:00:00.000Z' });
  assert.equal(JSON.stringify(events), frozen, '不改入参');
});

test('状态机：搁置/恢复/撤回、暂停/重游/结束、做了一步/修订/放弃 都经真实入口；终态不再呈现；三组互不串 kind', async (t) => {
  const h = mount(t);
  const ids = {};
  const said = herSpeak({ file: h.file, body: '想学游泳，也打算读一本书', audience: { kind: 'owner', id: null }, now: AT });
  for (const [key, args] of Object.entries({
    intention: { text: '想学游泳', kind: 'intention-created', refs: [said.id] },
    interest: { text: '喜欢看云', kind: 'interest-noted' },
    plan: { text: '打算读一本书', kind: 'plan-proposed', refs: [said.id], review_after: '2099-01-01T00:00:00.000Z' },
  })) {
    const r = await h.remember(args);
    assert.equal(r.ok, true);
    ids[key] = r.eventId;
  }
  const step = async (kind, key, text) => {
    const r = await h.remember({ kind, text, refs: [ids[key]] });
    assert.equal(r.ok, true, `${kind} ${r.why ?? ''}`);
    return r.eventId;
  };
  const stateOf = async () => {
    const events = readEvents(h.file);
    return Object.fromEntries(willState(events).items.map((i) => [i.id, i.status]));
  };
  await step('intention-suspended', 'intention', '先搁一搁游泳');
  assert.equal((await stateOf())[ids.intention], 'suspended');
  await step('intention-resumed', 'intention', '又想学了');
  assert.equal((await stateOf())[ids.intention], 'open');
  await step('intention-updated', 'intention', '改成夏天去学');
  assert.equal((await stateOf())[ids.intention], 'open');

  await step('interest-paused', 'interest', '云先少看一阵');
  assert.equal((await stateOf())[ids.interest], 'paused');
  await step('interest-revisited', 'interest', '今天又抬头看了');
  assert.equal((await stateOf())[ids.interest], 'open');

  await step('plan-step-observed', 'plan', '读完了第一章');
  assert.equal((await stateOf())[ids.plan], 'active');
  await step('plan-revised', 'plan', '改成先读短篇');
  assert.equal((await stateOf())[ids.plan], 'proposed');
  // P1：原始目标仍保留，同时呈现最新修订，不能拿旧正文冒充当前计划。
  const updated = h.willCtx().text(HER);
  assert.match(updated, /打算读一本书/);
  assert.match(updated, /现在：「改成先读短篇」/);

  // 终止态：撤回 / 结束 / 放弃 → 状态落终态且不再呈现。
  await step('intention-withdrawn', 'intention', '游泳先不学了');
  await step('interest-ended', 'interest', '云看够了');
  await step('plan-abandoned', 'plan', '这本书先放下了');
  const final = await stateOf();
  assert.deepEqual([final[ids.intention], final[ids.interest], final[ids.plan]], ['withdrawn', 'ended', 'abandoned']);
  assert.equal(h.willCtx().text(HER), '', '终态条目不呈现');
  // 终态不复活：任何更新都拒，也不写盘。
  const raw = readFileSync(h.file, 'utf8');
  for (const [kind, id] of [['intention-updated', ids.intention], ['intention-resumed', ids.intention], ['interest-revisited', ids.interest], ['plan-step-observed', ids.plan], ['plan-revised', ids.plan]]) {
    const r = await h.remember({ kind, text: '想让它复活', refs: [id] });
    assert.equal(r.ok, false, kind);
    assert.equal(r.why, 'bad-args', kind);
    assert.equal(r.written, undefined);
  }
  assert.equal(readFileSync(h.file, 'utf8'), raw, '被拒的更新一条都不落账');
});

test('负向：更新缺 refs / 指不到 / 跨 kind / 指向非 will / 用判断字段 / review_after 规则 / guest 写入，全部拒且不写盘', async (t) => {
  const h = mount(t);
  const said = herSpeak({ file: h.file, body: '想学画画', audience: { kind: 'owner', id: null }, now: AT });
  const base = await h.remember({ text: '想学画画', kind: 'intention-created', refs: [said.id] });
  assert.equal(base.ok, true);
  const other = await h.remember({ text: '喜欢看海', kind: 'interest-noted' });
  const see = observe({ file: h.file, body: '窗外有只鸟', from: { kind: 'world', person_id: null }, now: AT });
  const ownerSay = observe({ file: h.file, body: '你要更有耐心', from: { kind: 'owner', person_id: null }, now: AT });
  const judge = writeNote({ file: h.file, kind: 'judgment', body: '一句判断', now: AT });
  const diary = writeDiary({ file: h.file, body: '一篇日记', now: AT });
  const raw = readFileSync(h.file, 'utf8');
  const rejected = [
    [{ text: 'x', kind: 'intention-updated' }, 'bad-args'], // 更新缺 refs
    [{ text: 'x', kind: 'intention-updated', refs: ['nope'] }, 'bad-refs'], // 指不到条目
    [{ text: 'x', kind: 'intention-updated', refs: [see.id] }, 'bad-refs'], // 指到非 will 事件
    [{ text: 'x', kind: 'intention-updated', refs: [diary.id] }, 'bad-refs'], // 日记不能当条目
    [{ text: 'x', kind: 'plan-step-observed', refs: [base.eventId] }, 'bad-args'], // 跨 kind
    [{ text: 'x', kind: 'intention-withdrawn', refs: [other.eventId] }, 'bad-args'], // 跨 kind
    [{ text: 'x', kind: 'intention-created', stance: 'hold' }, 'bad-args'], // judgment 字段不带进 will
    [{ text: 'x', kind: 'intention-created', verdict: 'refuted' }, 'bad-args'],
    [{ text: 'x', kind: 'intention-created', happened_at: '2026-12-20T08:00:00Z' }, 'bad-args'],
    [{ text: 'x', kind: 'intention-created', review_after: '2099-01-01T00:00:00Z' }, 'bad-args'], // 只有 plan-proposed 有复审时间
    [{ text: 'x', kind: 'plan-proposed', review_after: '不是时间' }, 'bad-args'],
    [{ text: 'x', kind: 'plan-proposed', review_after: 123 }, 'bad-args'],
    [{ text: '', kind: 'intention-created' }, 'bad-args'],
    [{ text: 'a'.repeat(2001), kind: 'intention-created' }, 'bad-args'],
    [{ text: 'x', kind: 'interes-noted' }, 'bad-args'], // 拼错 kind 不猜
    [{ text: 'x', kind: 'intention-created', refs: 'x' }, 'bad-args'],
    [{ text: 'x', kind: 'intention-created', refs: Array.from({ length: 21 }, (_, i) => `e${i}`) }, 'bad-args'],
    // D-2026-12-31-003：新认领必须有她本人可见来源/本人表达；空 refs、主人来源、非本人表达的世界见闻都拒。
    [{ text: 'x', kind: 'intention-created' }, 'bad-args'],
    [{ text: 'x', kind: 'plan-proposed' }, 'bad-args'],
    [{ text: 'x', kind: 'intention-created', refs: [ownerSay.id] }, 'bad-refs'],
    [{ text: 'x', kind: 'plan-proposed', refs: [see.id] }, 'bad-refs'],
  ];
  for (const [args, why] of rejected) {
    const r = await h.remember(args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.equal(r.why, why, JSON.stringify(args));
  }
  // 未知字段 review_after 对旧 kind 也不接；旧 kind 行为不变。
  assert.equal((await h.remember({ text: '判断', kind: 'judgment', review_after: '2099-01-01T00:00:00Z' })).why, 'bad-args');
  assert.equal((await h.remember({ text: '旧判断照写', kind: 'judgment', stance: 'hold' })).ok, true);
  assert.equal(readFileSync(h.file, 'utf8').startsWith(raw), true, '所有被拒的调用一条都没写');
  // 合法更新指到同类条目：成。
  assert.equal((await h.remember({ text: '又想起画画', kind: 'interest-revisited', refs: [other.eventId] })).ok, true);
  // 引用校验仍生效：写意愿时 refs 指到被删事件要拒。
  const { tombstoneEvent } = await import('../../tools/offline/amend.js');
  tombstoneEvent({ file: h.file, targetSeq: judge.seq, reason: '删', by: 'owner', confirm: true, now: AT });
  assert.equal((await h.remember({ text: '想回应那句被删的判断', kind: 'intention-created', refs: [judge.id] })).why, 'bad-refs');
  // 创建带 refs 指向她本人原话（另附可见经历作背景）：允许，且 taint 按写时继承规则算（world see 本身无 taint → 仍 null）。
  const withRef = await h.remember({ text: '看到鸟以后想学观鸟', kind: 'intention-created', refs: [said.id, see.id] });
  assert.equal(withRef.ok, true);
  assert.deepEqual(readEvents(h.file).at(-1).refs, [said.id, see.id]);
  // guest 不可写她的意愿：denied，不落账。
  const { perchRemember } = await import('../../src/toolnotes.js');
  const gRaw = readFileSync(h.file, 'utf8');
  const g = perchRemember({ text: 'guest 想写意愿', kind: 'intention-created' }, { file: h.file, now: AT, reader: { viewer: 'guest', instanceId: 'g1' }, toolUseId: 'g-1' });
  assert.deepEqual([g.ok, g.why], [false, 'denied']);
  assert.equal(readFileSync(h.file, 'utf8'), gRaw, 'guest 写入被拒且不落账');
});

test('capture.writeWill 自身：写死 her 来源、拒传 source、坏类型/坏 body 抛 E_BAD_ARGUMENT、不合法时不建账本；源事件不被改写', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-wire7a-will-cap-'));
  try {
    const file = join(dir, 'events.jsonl');
    const seen = herSpeak({ file, body: '先有一句', now: AT });
    const snap = readFileSync(file, 'utf8');
    const ev = writeWill({ file, type: 'interest-noted', body: '看见星星会停下来', refs: [seen.id], now: AT });
    assert.equal(ev.type, 'interest-noted');
    assert.equal(ev.source.kind, 'her');
    assert.ok(ev.seq > seen.seq);
    assert.ok(readFileSync(file, 'utf8').startsWith(snap));
    for (const bad of [
      { type: 'judgment', body: 'x' }, { type: 'intention-created', body: '' }, { type: 'intention-created', body: 1 },
      { type: 'intention-created', body: 'x', review_after: '不是时间' }, { type: 'intention-created', body: 'x', source: { kind: 'owner' } },
      { type: 'intention-created', body: 'a'.repeat(2001) },
    ]) {
      const before = readFileSync(file, 'utf8');
      assert.throws(() => writeWill({ file, now: AT, ...bad }), (e) => e?.code === 'E_BAD_ARGUMENT' && e?.name === 'PerchError' || /E_BAD_ARGUMENT/.test(String(e?.code ?? e?.message)));
      assert.equal(readFileSync(file, 'utf8'), before, '不合法调用不追加');
    }
    const empty = join(dir, 'none.jsonl');
    assert.throws(() => writeWill({ file: empty, type: 'nope', body: 'x', now: AT }));
    assert.equal(existsSync(empty), false, '写盘前校验失败不创建账本');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
