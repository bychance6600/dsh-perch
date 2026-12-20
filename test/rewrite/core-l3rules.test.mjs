// 接线回归（第 3 层规则/脚手架 + 第 4 层情绪呈现）：走 plugin.apply 真实挂载路径（systemPrompt 注册 / tools.register → perch_say），
// 只用合成文本与临时账本；不触模型、不连 QQ、不写真数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  apply, hostSend, AFFECT_SECTION_NAME, presentAffectPrompt,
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
  const ctx = {
    webServer: { register(r) { seen.routes.push(r); return off; } },
    systemPrompt: { section(s) { seen.sections.push(s); return off; }, context() { return off; } },
    tools: { register(tool) { seen.tools.push(tool); return off; }, guard() { return off; } },
    effect(fn) { return fn(); },
    ...(opts.ctx || {}),
  };
  const config = { root, ...(typeof opts.setup === 'function' ? opts.setup(root) : {}), ...cfgExtra };
  apply(ctx, config);
  return { root, seen, config, ctx };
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

test('scaffold → 真实外发路径：perch_say 剥 DSML/工具汇报/括号旁白；纯脚手架不发不落原文；合法不确定前缀不被误剥', async (t) => {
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
  assert.equal(calls[1].text, '嗯。');

  const r3 = await say.execute({ to: 'owner', text: '（他好像在试探我）' }, { callId: 'c-sc-3' });
  assert.deepEqual(r3, { ok: false, why: 'blocked-outgate', reasons: ['scaffold'] });
  assert.equal(calls.length, 2, '纯脚手架不调用 send');
  const evs = readEvents(join(dir, 'events.jsonl'));
  assert.equal(evs.some((e) => e.body.includes('他好像在试探我')), false, '原文不进账本');
  const sup = evs.find((e) => e.id === 'c-sc-3:outgate');
  assert.ok(sup && sup.type === 'speech-suppressed' && sup.body === '（已隐去）');
  assert.ok(sup.tags.includes('outgate') && sup.tags.includes('scaffold'));
  assert.equal(evs.some((e) => e.id === 'c-sc-3:intent'), false);

  // hostSend 最后兜底同样剥；outputcheck 的合法前缀保留
  const envs = [];
  const qqState = { accountId: '900000009', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm2' } }; } } };
  const cfg = { ownerId: '900000001' };
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '（我不确定）也许吧' }), { status: 'sent', messageId: 'm2' });
  assert.equal(envs[0].segments[0].data.text, '（我不确定）也许吧');
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '调用：search_recall → 3 条\n正文' }), { status: 'sent', messageId: 'm2' });
  assert.equal(envs[1].segments[0].data.text, '正文');
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '（旁白）' }), { ok: false, why: 'outgate-blocked', reasons: ['scaffold'] });
  assert.equal(envs.length, 2, 'hostSend 纯脚手架不调用 sendEnvelope');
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
