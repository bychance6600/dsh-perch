// 接线回归（第 3 层规则/脚手架 + 第 4 层情绪呈现）：走 plugin.apply 真实挂载路径（systemPrompt 注册 / tools.register → perch_say），
// 只用合成文本与临时账本；不触模型、不连 QQ、不写真数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  apply, hostSend, AFFECT_SECTION_NAME, presentAffectPrompt,
  AFFECT_EVENTS_CACHE_MAX, affectEventsCacheStats, clearAffectEventsCache,
} from '../../plugin/index.js';
import { buildIdentityDoc } from '../../src/capabilities.js';
import {
  promptExposedRules, contractPromptLines, rulePromptLeaks, rulesInventoryProblems, RULES,
} from '../../src/rules.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';

const HER = { session: { id: 'her-s-1' } };
const OTHER = { session: { id: 'other-s-1' } };
const off = () => {};
const textOf = (s, ctx = HER) => (typeof s.text === 'function' ? s.text(ctx) : s.text);

function mount(t, cfgExtra = {}, opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'perch-l3rules-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'rooms'), { recursive: true });
  writeFileSync(join(root, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1,
    rows: [{ scope: 'perch-main', sessionId: 'her-s-1', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
    inbox: {},
  }));
  const seen = { sections: [], routes: [], tools: [] };
  const cleanups = []; // effect 返回的清理函数；dispose 用例手动执行它们
  const ctx = {
    webServer: { register(r) { seen.routes.push(r); return off; } },
    systemPrompt: { section(s) { seen.sections.push(s); return off; }, context() { return off; } },
    tools: { register(tool) { seen.tools.push(tool); return off; }, guard() { return off; } },
    effect(fn) { const r = fn(); if (typeof r === 'function') cleanups.push(r); return r; },
    ...(opts.ctx || {}),
  };
  const config = { root, ...(typeof opts.setup === 'function' ? opts.setup(root) : {}), ...cfgExtra };
  apply(ctx, config);
  return { root, seen, config, ctx, cleanups };
}

test('rules → 身份提示词：只有契约层两条进提示词，物理静默层一个字不进；走 apply 注册的 section', (t) => {
  assert.deepEqual(rulesInventoryProblems(), []);
  assert.deepEqual(promptExposedRules(), ['no-numeric-relationship', 'external-not-overwrite-self']);
  assert.equal(contractPromptLines().length, 2);
  for (const r of RULES.filter((x) => x.silent)) {
    assert.equal(contractPromptLines().some((line) => line.includes(r.id)), false, r.id);
  }
  const { seen } = mount(t, {});
  const idSection = seen.sections.find((s) => s.name === 'perch:identity');
  assert.ok(idSection, 'perch:identity 已注册');
  const text = textOf(idSection);
  for (const line of contractPromptLines()) assert.ok(text.includes(`- ${line}`), `缺契约规则短句：${line}`);
  assert.ok(text.indexOf('## 做事的分寸') > text.indexOf('## 被问起来的时候'));
  assert.deepEqual(rulePromptLeaks(text), []);
  for (const r of RULES) assert.equal(text.includes(r.id), false, `规则 id 不进提示词：${r.id}`);
  for (const term of ['不能读自己', '读自己的数值', '读自己的设定', '不能改自己', '不能调工具改自己']) {
    assert.equal(text.includes(term), false, `静默词不进提示词：${term}`);
  }
  // 没配账本时不注册情绪呈现段（既有 section 列表不变）
  assert.equal(seen.sections.some((s) => s.name === AFFECT_SECTION_NAME), false);
  // 直调身份装配与提示词同源
  assert.ok(buildIdentityDoc({ facts: ['我住在一台常开的电脑里。'] }).includes('## 做事的分寸'));
});

test('scaffold → 真实外发路径：perch_say 剥 DSML/工具汇报、保留括号动作；纯工具脚手架不发不落原文；合法不确定前缀不被误剥', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-l3rules-say-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const { seen } = mount(t, {
    ledgerFile: join(dir, 'events.jsonl'), indexFile: join(dir, 'idem.jsonl'), ownerId: '900000001',
    activeConversation: { audience: { kind: 'group', id: 'focus' } },
    send: async (payload) => { calls.push(payload); return { status: 'sent', messageId: 'm1' }; },
  });
  const say = seen.tools.find((x) => x.name === 'perch_say');
  assert.ok(say, 'apply 注册了 perch_say');
  const dsml = '<｜DSML｜function_calls>{"name":"read"}</｜DSML｜function_calls>';
  const r1 = await say.execute({ to: 'owner', text: `${dsml}\n调用：search_recall → 3 条\n你好` }, { callId: 'c-sc-1' });
  assert.deepEqual(r1, { ok: true, outcome: 'delivered' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, '你好');
  assert.ok(readEvents(join(dir, 'events.jsonl')).some((e) => e.type === 'speech-intent' && e.body === '你好'));

  const r2 = await say.execute({ to: 'owner', text: '嗯。（他好像在试探我）' }, { callId: 'c-sc-2' });
  assert.deepEqual(r2, { ok: true, outcome: 'delivered' });
  assert.equal(calls[1].text, '嗯。（他好像在试探我）', '括号动作与全角标点原样发出');

  const r3 = await say.execute({ to: 'owner', text: '（他好像在试探我）' }, { callId: 'c-sc-3' });
  assert.deepEqual(r3, { ok: true, outcome: 'delivered' });
  assert.equal(calls[2].text, '（他好像在试探我）', '纯括号动作也保留');
  const evs = readEvents(join(dir, 'events.jsonl'));
  assert.equal(evs.some((e) => e.id === 'c-sc-3:intent' && e.body === '（他好像在试探我）'), true);
  // 纯工具汇报仍整条不发、原文不进账本
  const r4 = await say.execute({ to: 'owner', text: '调用：search_recall → 3 条' }, { callId: 'c-sc-4' });
  assert.deepEqual(r4, { ok: false, why: 'blocked-outgate', reasons: [] });
  assert.equal(calls.length, 3, '纯工具汇报不调用 send');
  const evs4 = readEvents(join(dir, 'events.jsonl'));
  assert.equal(evs4.some((e) => e.body.includes('search_recall')), false);
  const sup = evs4.find((e) => e.id === 'c-sc-4:outgate');
  assert.ok(sup && sup.type === 'speech-suppressed' && sup.body === '（已隐去）');
  assert.deepEqual(sup.tags.filter((t) => t !== 'account:900000009'), ['outgate']);

  // hostSend 最后兜底同样剥；outputcheck 的合法前缀保留
  const envs = [];
  const qqState = { accountId: '900000009', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm2' } }; } } };
  const cfg = { ownerId: '900000001' };
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '（我不确定）也许吧' }), { status: 'sent', messageId: 'm2' });
  assert.equal(envs[0].segments[0].data.text, '（我不确定）也许吧');
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '调用：search_recall → 3 条\n正文' }), { status: 'sent', messageId: 'm2' });
  assert.equal(envs[1].segments[0].data.text, '正文');
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '（叹气）净给你添活了' }), { status: 'sent', messageId: 'm2' });
  assert.equal(envs[2].segments[0].data.text, '（叹气）净给你添活了', 'hostSend 兜底也不剥括号动作');
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '调用：search_recall → 3 条' }), { ok: false, why: 'outgate-blocked', reasons: [] });
  assert.equal(envs.length, 3, 'hostSend 纯工具汇报不调用 sendEnvelope');
});

test('affectpresent → 提示词读呈现：先按 reader 过滤，只出她自己的证词与时间，无标签/当前状态；无账本不注册', (t) => {
  // 账本与 rooms 同根（herRootOf 优先取 ledgerFile 所在目录）
  const { seen, root } = mount(t, { instanceId: 'inst-1' }, {
    setup(root) {
      const file = join(root, 'events.jsonl');
      const ledger = openLedger({ file });
      const base = { turn_id: 't1', refs: [], source: { kind: 'her', person_id: null }, tags: [] };
      ledger.append({ ...base, id: 'aff-then', type: 'affect-report', ts: '2026-12-16T10:00:00.000Z', body: '有点累', audience: { kind: 'public', id: null } });
      ledger.append({ ...base, id: 'aff-private', type: 'affect-report', ts: '2026-12-16T10:05:00.000Z', body: '私下难过', audience: { kind: 'person', id: 'p-1' } });
      // affect-revisited 必须指向有效 affect-report 才会出现在 later
      ledger.append({ ...base, refs: ['aff-then'], id: 'aff-later', type: 'affect-revisited', ts: '2026-12-16T11:00:00.000Z', body: '后来觉得还好', audience: { kind: 'public', id: null } });
      ledger.append({ ...base, id: 'aff-reg', type: 'regulation-action', ts: '2026-12-16T11:05:00.000Z', body: '去倒了杯水', audience: { kind: 'public', id: null } });
      return { ledgerFile: file };
    },
  });
  const sec = seen.sections.find((s) => s.name === AFFECT_SECTION_NAME);
  assert.ok(sec, '配置账本后注册 perch:affect');
  const text = textOf(sec);
  assert.ok(text.includes('- 有点累（2026-12-16T10:00:00.000Z）'), text);
  assert.ok(text.includes('- 后来觉得还好'), text);
  assert.ok(text.includes('- 去倒了杯水'), text);
  assert.equal(text.includes('私下难过'), false, '别人私聊里的证词不因 viewer=owner 而默认可见');
  for (const banned of ['mood', 'score', 'current', 'seq', 'certainty', 'low']) assert.equal(text.includes(banned), false, banned);
  assert.equal(textOf(sec, OTHER), '');
  // 账本只追加：新证词下一次 assemble 就能读到（缓存按尾巴判鲜）；非 her 来源不算她的证词
  openLedger({ file: join(root, 'events.jsonl') }).append({
    id: 'aff-new', turn_id: 't1', type: 'affect-report', ts: '2026-12-16T12:00:00.000Z', body: '后来轻松些', refs: [],
    source: { kind: 'owner', person_id: null }, tags: [], audience: { kind: 'public', id: null },
  });
  assert.equal(textOf(sec).includes('后来轻松些'), false, '非 her 来源不是她的证词');
  openLedger({ file: join(root, 'events.jsonl') }).append({
    id: 'aff-her2', turn_id: 't1', type: 'affect-report', ts: '2026-12-16T12:05:00.000Z', body: '现在踏实了', refs: [],
    source: { kind: 'her', person_id: null }, tags: [], audience: { kind: 'public', id: null },
  });
  assert.ok(textOf(sec).includes('- 现在踏实了（2026-12-16T12:05:00.000Z）'), '追加后的新证词立即可见');
  assert.equal(sec.order > 0 && sec.interpolate === false, true);
  assert.equal(presentAffectPrompt({}), '');
  // 无账本不注册（既有 identity-wiring 的 section 列表保持）
  const plain = mount(t, {});
  assert.equal(plain.seen.sections.some((s) => s.name === AFFECT_SECTION_NAME), false);
});

// ── core-237 NOTE 加固（wire/harden-237-239）：缓存收窄 + 容量/生命周期，及两条负向降级回归 ──
/** 合成账本（测试临时目录）：noise 条她自己的普通话语 + 一条 her 情绪证词（+ 可选末尾一条他人证词）。 */
function writeAffectLedger(file, { noise = 0, id = 'aff-1', body = '有点累', tailSource = 'her' } = {}) {
  const base = { turn_id: 't1', refs: [], tags: [], ts: '2026-12-16T10:00:00.000Z', audience: { kind: 'public', id: null } };
  const lines = [];
  for (let i = 1; i <= noise; i += 1) {
    lines.push(JSON.stringify({ ...base, seq: i, id: `noise-${i}`, type: 'utterance', body: `无关的流水账第${i}条`, source: { kind: 'her', person_id: null } }));
  }
  lines.push(JSON.stringify({ ...base, seq: noise + 1, id, type: 'affect-report', body, source: { kind: 'her', person_id: null }, self_hash: `tail-${id}` }));
  if (tailSource === 'owner') {
    lines.push(JSON.stringify({ ...base, seq: noise + 2, id: 'aff-owner-tail', type: 'affect-report', body: '这不是她的证词', source: { kind: 'owner', person_id: null }, self_hash: 'tail-owner' }));
  }
  writeFileSync(file, lines.join('\n') + '\n', 'utf8');
}

test('affect 缓存只驻留证词子集：大账本（1200 条普通事件 + 1 条 her 证词 + 1 条他人证词）只缓存 1 条派生所需证词', (t) => {
  clearAffectEventsCache();
  const root = mkdtempSync(join(tmpdir(), 'perch-affcache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'events.jsonl');
  writeAffectLedger(file, { noise: 1200, id: 'aff-big', body: '账本很长但我只留该留的', tailSource: 'owner' });
  const out = presentAffectPrompt({ ledgerFile: file, instanceId: 'inst-big' });
  assert.ok(out.includes('账本很长但我只留该留的'));
  assert.equal(out.includes('这不是她的证词'), false, '他人来源的证词不进呈现');
  const stats = affectEventsCacheStats();
  assert.equal(stats.size, 1);
  assert.equal(stats.events, 1, '缓存的是证词子集（1 条），不是 1202 条整本账');
  // 同一账本再组装：命中尾巴判鲜，仍不增长；追加一条 her 证词后只重读并缓存新子集
  assert.ok(presentAffectPrompt({ ledgerFile: file, instanceId: 'inst-big' }).includes('账本很长'));
  assert.equal(affectEventsCacheStats().events, 1);
  appendFileSync(file, JSON.stringify({ seq: 1203, id: 'aff-big-2', type: 'affect-report', ts: '2026-12-16T11:00:00.000Z', body: '追加后仍只留证词', refs: [], tags: [], audience: { kind: 'public', id: null }, source: { kind: 'her', person_id: null }, self_hash: 'tail-2' }) + '\n', 'utf8');
  const out2 = presentAffectPrompt({ ledgerFile: file, instanceId: 'inst-big' });
  assert.ok(out2.includes('追加后仍只留证词'));
  assert.equal(affectEventsCacheStats().events, 2);
});

test('affect 缓存多实例硬上限：20 个不同账本跨实例组装后条数封顶 8（独立锁死，不引用被测常量放宽），dispose 清掉本实例条目', (t) => {
  clearAffectEventsCache();
  assert.equal(AFFECT_EVENTS_CACHE_MAX, 8, '硬上限锁死 8（不随实现放宽）');
  // 20 个独立挂载实例各自带一个账本；未 dispose 时缓存也不得超过硬上限
  const mounted = [];
  for (let i = 0; i < 20; i += 1) {
    const h = mount(t, { instanceId: `inst-many-${i}` }, {
      setup(root) { const file = join(root, 'events.jsonl'); writeAffectLedger(file, { id: `aff-many-${i}`, body: `第${i}个实例的证词` }); return { ledgerFile: file }; },
    });
    const sec = h.seen.sections.find((s) => s.name === AFFECT_SECTION_NAME);
    assert.ok(sec);
    assert.ok(textOf(sec).includes(`第${i}个实例的证词`), `实例 ${i} 能读到自己的证词`);
    mounted.push(h);
  }
  const stats = affectEventsCacheStats();
  assert.equal(stats.max, 8, 'stats 自报上限也是 8');
  assert.equal(stats.size, 8, '条数封顶 8，不随实例线性增长');
  assert.equal(stats.events, 8, '每个条目只含 1 条证词子集');
  // dispose：只清本实例账本对应条目，不动其他实例
  const dispose = (h) => { for (const fn of h.cleanups) { try { fn(); } catch { /* 清理不抛 */ } } };
  dispose(mounted[19]);
  assert.equal(affectEventsCacheStats().size, AFFECT_EVENTS_CACHE_MAX - 1, 'dispose 清掉最近使用实例的账本条目');
  dispose(mounted[18]);
  assert.equal(affectEventsCacheStats().size, AFFECT_EVENTS_CACHE_MAX - 2, '再 dispose 一个，继续按账本精确清理');
  dispose(mounted[0]);
  assert.equal(affectEventsCacheStats().size, 6, '已被 LRU 淘汰的旧实例 dispose 是 no-op，不误删其他条目');
});

test('affect 缓存是 LRU 不是 FIFO：填满 8 后命中提升最旧条目的使用顺序，再写第 9 个账本淘汰的是次旧条目而不是刚命中过的', (t) => {
  clearAffectEventsCache();
  const mounted = [];
  const add = (i) => {
    const h = mount(t, { instanceId: `inst-lru-${i}` }, {
      setup(root) { const file = join(root, 'events.jsonl'); writeAffectLedger(file, { id: `aff-lru-${i}`, body: `第${i}个账本的证词` }); return { ledgerFile: file }; },
    });
    const sec = h.seen.sections.find((s) => s.name === AFFECT_SECTION_NAME);
    assert.ok(sec);
    mounted.push({ h, sec });
    return mounted[mounted.length - 1];
  };
  const dispose = ({ h }) => { for (const fn of h.cleanups) { try { fn(); } catch { /* 清理不抛 */ } } };
  // 写入顺序 0,1,2,3,4,5,6,7 → 缓存满 8，最旧是 0（次旧是 1）。
  for (let i = 0; i < 8; i += 1) {
    const m = add(i);
    assert.ok(textOf(m.sec).includes(`第${i}个账本的证词`));
  }
  assert.equal(affectEventsCacheStats().size, 8);
  // 淘汰前再次命中 0 的账本：0 被移到最近使用端。若实现是 FIFO（命中不调整顺序），下面第 9 个账本会淘汰 0。
  assert.ok(textOf(mounted[0].sec).includes('第0个账本的证词'), '命中旧账本（尾巴未变，走缓存）');
  assert.ok(textOf(mounted[0].sec).includes('第0个账本的证词'));
  assert.equal(affectEventsCacheStats().size, 8, '命中不增加条数');
  // 第 9 个账本入缓存 → 超上限淘汰最久未用：此时应是 1（次旧），不是被刚提升过的 0。
  const ninth = add(8);
  assert.ok(textOf(ninth.sec).includes('第8个账本的证词'));
  assert.equal(affectEventsCacheStats().size, 8, '写入第 9 个后仍封顶 8');
  assert.equal(affectEventsCacheStats().max, 8);
  // 外部可观测证据：按账本精确清理。1 已被淘汰 → dispose 是 no-op（size 不变）；0 因命中提升仍在 → dispose 后 size 减 1。
  dispose(mounted[1]);
  assert.equal(affectEventsCacheStats().size, 8, 'FIFO 会淘汰 0 而留下 1；这里 1 先被淘汰，dispose(1) 无变化');
  dispose(mounted[0]);
  assert.equal(affectEventsCacheStats().size, 7, '0 被命中提升过，仍在缓存里，dispose(0) 精确清掉它');
  dispose(ninth);
  assert.equal(affectEventsCacheStats().size, 6, '刚写入的第 9 个账本条目也在缓存里，dispose 精确清掉');
  // 收尾：清空全局缓存，避免给同文件后续用例留状态。
  dispose(mounted[7]);
  clearAffectEventsCache();
  assert.equal(affectEventsCacheStats().size, 0);
});

test('affect 负向：已配置 ledgerFile 但 reader 缺失/未认证 → 空串降级（section 仍注册、不吐任何证词）；同一账本有 reader 时正常出', (t) => {
  clearAffectEventsCache();
  const { root, seen } = mount(t, { instanceId: 'inst-noauth', authenticated: false }, {
    setup(root) { const file = join(root, 'events.jsonl'); writeAffectLedger(file, { id: 'aff-noauth', body: '这句不该被念出来' }); return { ledgerFile: file }; },
  });
  const sec = seen.sections.find((s) => s.name === AFFECT_SECTION_NAME);
  assert.ok(sec, '配置了 ledgerFile 仍注册 perch:affect');
  assert.equal(textOf(sec), '', 'reader 缺失（config.authenticated=false）→ 空串');
  const file = join(root, 'events.jsonl');
  assert.equal(presentAffectPrompt({ ledgerFile: file, hostContext: { authenticated: false } }), '', '坏 hostContext → reader 缺失 → 空串');
  assert.ok(presentAffectPrompt({ ledgerFile: file, instanceId: 'inst-ok' }).includes('这句不该被念出来'), '同一账本换合法 reader 正常出证词');
});

test('affect 负向：账本尾部不完整（半行，无换行）→ 空串降级，即便缓存里已有该账本的完整旧视图；同账本完整时正常', (t) => {
  clearAffectEventsCache();
  const { root, seen } = mount(t, { instanceId: 'inst-partial' }, {
    setup(root) { const file = join(root, 'events.jsonl'); writeAffectLedger(file, { id: 'aff-partial', body: '尾部完整时的证词' }); return { ledgerFile: file }; },
  });
  const file = join(root, 'events.jsonl');
  const sec = seen.sections.find((s) => s.name === AFFECT_SECTION_NAME);
  assert.ok(sec);
  assert.ok(textOf(sec).includes('尾部完整时的证词'), '完整账本正常');
  assert.equal(affectEventsCacheStats().size, 1, '已进缓存');
  appendFileSync(file, '{"seq":2,"id":"half-written', 'utf8'); // 写到一半的末行：无换行、非法 JSON
  assert.equal(textOf(sec), '', '账本尾部不完整 → 空串降级，不命中旧缓存');
  assert.equal(presentAffectPrompt({ ledgerFile: file, instanceId: 'inst-partial' }), '');
});
