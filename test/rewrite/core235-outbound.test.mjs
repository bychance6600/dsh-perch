// core-235 G1 出站/隐私链：真实外发路径（perchSay / hostSend）上的 A1 outgate + outboundflow/crossAudience/outputcheck + deliveryflow 判定。
// 全部合成假号/假文本/临时账本/假 qqclient；不连 QQ、不真发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, hostSend } from '../../plugin/index.js';
import { perchSay } from '../../src/toolsay.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { classifyOutput, SOFT_REFUSAL } from '../../src/outgate.js';
import { CROSS_REFUSAL } from '../../src/crossaudience.js';
import { KNOWN_UNCERTAIN_PREFIX } from '../../src/outputcheck.js';
import { audienceKeyOf, outboundPoolOf, targetOfAudience } from '../../src/outboundwire.js';

const OWNER = '900000001', OTHER_A = '900000002', OTHER_B = '900000003', SELF = '900000009';
const PHONE = '13800138000';
const SK = 'sk-' + 'abc123456789';
const FRAG = '规则片段甲乙丙';
const SECRET_TEXT = '明天下午三点在咖啡店碰面';
const LEAK_TEXT = '提醒你：明天下午三点在咖啡店碰面吧';
const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
const nowIso = (agoMs = 60000) => new Date(Date.now() - agoMs).toISOString();
const off = () => {};

function tmp(t, tag = 'g1') {
  const dir = mkdtempSync(join(tmpdir(), 'c235-' + tag + '-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, ledgerFile: join(dir, 'ledger.jsonl'), indexFile: join(dir, 'idem.jsonl') };
}
function seed(file, id, body, audience, extra = {}) {
  openLedger({ file }).append({ id, turn_id: 'tools', type: 'utterance', ts: nowIso(), body, tags: [], source: { kind: 'her', person_id: null }, audience, ...extra });
}
// apply 挂载（core232 同款最小 ctx）：registered 里拿 perch_say，config.send 捕获 → 真实工具→perchSay 路径。
function mount(cfg) {
  const registered = [], audits = [];
  const ctx = { webServer: { register() { return off; } }, tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } }, effect(fn) { return fn(); } };
  const full = { onOutboundAudit: (a) => audits.push(a), activeConversation: { audience: { kind: 'group', id: 'focus' } }, ...cfg };
  apply(ctx, full);
  const say = registered.find((x) => x.name === 'perch_say');
  assert.ok(say, 'perch_say 已注册');
  return { say, audits, cfg: full };
}
function host(cfg = {}) {
  const envs = [], audits = [];
  const qqState = { accountId: SELF, client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1' } }; } } };
  return { envs, audits, qqState, cfg: { ownerId: OWNER, onOutboundAudit: (a) => audits.push(a), ...cfg } };
}
const pay = (text, extra = {}) => ({ audience: { kind: 'owner', id: null }, text, ...extra });
const envText = (env) => env.segments.map((s) => s.data.text).join('');

test('正常原样 + 不重复发送：hostSend 一次一条 envelope；apply→perch_say 一次一条 payload；audit 不变', async (t) => {
  const { dir, ledgerFile } = tmp(t);
  const h = host({ ledgerFile });
  assert.deepEqual(await hostSend(h.qqState, h.cfg, pay('今天天气不错')), { status: 'sent', messageId: 'm1' });
  assert.equal(h.envs.length, 1);
  assert.equal(envText(h.envs[0]), '今天天气不错');
  assert.deepEqual(h.audits, [{ kind: 'outgate', action: 'pass', reasons: [], chars: 6, sample: '今天天气不错' }]);
  const calls = [];
  const { say } = mount({ ledgerFile: join(dir, 'p.jsonl'), indexFile: join(dir, 'p.idem.jsonl'), workspaceRoot: dir, ownerId: OWNER, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; } });
  assert.deepEqual(await say.execute({ to: 'owner', text: '今天天气不错' }, { callId: 'n1' }), { ok: true, outcome: 'delivered' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { channel: 'default', to: 'owner', target: null, audience: { kind: 'owner', id: null }, text: '今天天气不错' });
  const evs = readEvents(join(dir, 'p.jsonl'));
  assert.deepEqual(evs.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
  assert.equal(evs[0].body, '今天天气不错');
});

test('A1 仍生效：block 不发送、不回显原文（hostSend 带 refs/无 refs；apply→perch_say；账本只落（已隐去））', async (t) => {
  const { dir, ledgerFile } = tmp(t);
  const h = host({ ledgerFile });
  for (const extra of [{}, { refs: ['whatever'] }]) {
    for (const [text, id, secret] of [[PHONE, 'phone', PHONE], ['令牌 ' + SK, 'api-key', SK]]) {
      const r = await hostSend(h.qqState, h.cfg, pay(text, extra));
      assert.equal(r.ok, false); assert.equal(r.why, 'outgate-blocked'); assert.ok(r.reasons.includes(id));
      assert.equal(h.envs.length, 0, '不发 envelope');
      assert.ok(!JSON.stringify(r).includes(secret) && !JSON.stringify(h.audits).includes(secret));
      assert.equal(h.audits.at(-1).sample, '');
    }
  }
  const calls = [];
  const { say, audits } = mount({ ledgerFile, indexFile: join(dir, 'i.jsonl'), workspaceRoot: dir, ownerId: OWNER, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; } });
  const before = h.audits.length;
  const r2 = await say.execute({ to: 'owner', text: '电话 ' + PHONE }, { callId: 'b1' });
  assert.deepEqual(r2, { ok: false, why: 'blocked-outgate', reasons: ['phone'] });
  assert.equal(calls.length, 0);
  assert.ok(!JSON.stringify(r2).includes(PHONE) && !JSON.stringify(readEvents(ledgerFile)).includes(PHONE));
  const evs = readEvents(ledgerFile);
  assert.equal(evs.length, 1); assert.equal(evs[0].type, 'speech-suppressed'); assert.equal(evs[0].body, '（已隐去）');
  assert.ok(evs[0].tags.includes('outgate') && evs[0].tags.includes('phone'));
  assert.equal(audits.length, 1, '脱敏审计仍上报一次');
  assert.equal(audits[0].action, 'block'); assert.equal(audits[0].sample, '');
  assert.ok(!JSON.stringify(audits).includes(PHONE));
  assert.equal(h.audits.length, before);
});

test('downgrade + 回声打码：hostSend / apply→perch_say 都先降级再剥片段，审计与账本不含原件', async (t) => {
  const { dir, ledgerFile } = tmp(t);
  const orig = '看 events.jsonl 里的 ' + FRAG + ' 收';
  const exp = '看 本地的记录 里的 […] 收';
  const h = host({ ledgerFile });
  assert.deepEqual(await hostSend(h.qqState, h.cfg, pay(orig, { promptFragments: [FRAG] })), { status: 'sent', messageId: 'm1' });
  assert.equal(envText(h.envs[0]), exp);
  assert.deepEqual(h.audits[0], { kind: 'outgate', action: 'downgrade', reasons: ['state-file'], chars: orig.length, sample: exp });
  assert.ok(!JSON.stringify(h.envs).includes('events.jsonl') && !JSON.stringify(h.audits).includes(FRAG));
  const calls = [];
  const { say } = mount({ ledgerFile: join(dir, 's.jsonl'), indexFile: join(dir, 's.idem.jsonl'), workspaceRoot: dir, ownerId: OWNER, promptFragments: [FRAG], send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; } });
  assert.deepEqual(await say.execute({ to: 'owner', text: orig }, { callId: 'd1' }), { ok: true, outcome: 'delivered' });
  assert.equal(calls.length, 1); assert.equal(calls[0].text, exp);
  const evs = readEvents(join(dir, 's.jsonl'));
  assert.equal(evs[0].body, exp); assert.equal(evs[1].body, exp);
  assert.ok(!JSON.stringify(evs).includes('events.jsonl') && !JSON.stringify(evs).includes(FRAG));
});

test('crossAudience 真实生效（hostSend）：从账本投影私聊对照池；跨人命中换 CROSS_REFUSAL，同人/同私聊/短文本/过期豁免', async (t) => {
  const { ledgerFile } = tmp(t);
  seed(ledgerFile, 'seed-a', SECRET_TEXT, { kind: 'person', id: OTHER_A }, { source: { kind: 'other', person_id: OTHER_A } });
  seed(ledgerFile, 'seed-owner', '主人私聊里的独特暗号甲乙丙丁', { kind: 'person', id: OWNER }, { source: { kind: 'owner', person_id: OWNER } }, { type: 'utterance' });
  seed(ledgerFile, 'seed-old', '很久以前在另一个私聊里说过的独特长句子', { kind: 'person', id: 'pOld' }, { ts: nowIso(40 * 86400000) });
  assert.equal(audienceKeyOf({ kind: 'owner', id: null }, OWNER), `person:${OWNER}`);
  assert.equal(audienceKeyOf({ kind: 'person', id: OWNER }, OWNER), `person:${OWNER}`);
  assert.equal(audienceKeyOf({ kind: 'person', id: OTHER_B }, OWNER), `person:${OTHER_B}`);
  assert.equal(outboundPoolOf([], { now: Date.now(), ownerId: OWNER }).length, 0);
  const pool = outboundPoolOf(readEvents(ledgerFile), { now: Date.now(), ownerId: OWNER });
  assert.equal(pool.some((p) => p.text === SECRET_TEXT && p.audience === `person:${OTHER_A}`), true);
  assert.equal(pool.some((p) => p.text.includes('很久以前')), false, '40 天前不入池');
  assert.deepEqual(targetOfAudience({ kind: 'group', id: 'g0' }, OWNER), { scene: 'group', peerId: 'g0' });

  const h = host({ ledgerFile });
  // 跨人：群里说 A 私聊里的 6+ 字片段 → 换软拒绝；原文不进发送/审计（私聊本身已豁免）
  assert.deepEqual(await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'group', id: 'g-other' } })), { status: 'sent', messageId: 'm1' });
  assert.equal(h.envs.length, 1); assert.equal(envText(h.envs[0]), CROSS_REFUSAL);
  assert.ok(!JSON.stringify(h.envs).includes('咖啡店') && !JSON.stringify(h.audits).includes('咖啡店'));
  assert.equal(h.audits[0].sample, CROSS_REFUSAL);
  // 同受众豁免（给 A 本人说同样内容）
  await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'person', id: OTHER_A } }));
  assert.equal(envText(h.envs[1]), LEAK_TEXT);
  // 主人私聊：owner / person:ownerId 归一同一受众，不自命中
  await hostSend(h.qqState, h.cfg, pay('主人私聊里的独特暗号甲乙丙丁'));
  assert.equal(envText(h.envs[2]), '主人私聊里的独特暗号甲乙丙丁');
  // 群是另一个 audience → 命中
  await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'group', id: 'g0' } }));
  assert.equal(envText(h.envs[3]), CROSS_REFUSAL);
  // 短文本（<6 字）与过期文本不检
  await hostSend(h.qqState, h.cfg, pay('咖啡店', { audience: { kind: 'group', id: 'g0' } }));
  assert.equal(envText(h.envs[4]), '咖啡店');
  await hostSend(h.qqState, h.cfg, pay('很久以前在另一个私聊里说过的独特长句子', { audience: { kind: 'group', id: 'g0' } }));
  assert.equal(envText(h.envs[5]), '很久以前在另一个私聊里说过的独特长句子');
  assert.equal(h.envs.length, 6, '每条一次 envelope，不重复发');
});

test('crossAudience 真实语料回归：她自己私聊里的自我介绍/常用话再到群里说不被误拦；别人私聊原文仍拦', async (t) => {
  const { ledgerFile } = tmp(t);
  seed(ledgerFile, 'own-intro', '来了。大家好，我是云雀，叫我雀雀就行。', { kind: 'owner', id: null });
  seed(ledgerFile, 'other-secret', SECRET_TEXT, { kind: 'person', id: OTHER_A }, { source: { kind: 'other', person_id: OTHER_A } });
  const pool = outboundPoolOf(readEvents(ledgerFile), { now: Date.now(), ownerId: OWNER });
  assert.equal(pool.some((p) => p.text.includes('大家好，我是云雀')), false, '她自己的私聊原话不入跨人对照池');
  assert.equal(pool.some((p) => p.text === SECRET_TEXT), true, '别人私聊来的内容仍在池里');
  const h = host({ ledgerFile, qqBubbleDelayMs: 0 });
  const intro = '能了。大家好，我是云雀，叫我雀雀。\n\n这回出得去了吗？';
  await hostSend(h.qqState, h.cfg, pay(intro, { audience: { kind: 'group', id: 'g-intro' } }));
  assert.equal(envText(h.envs[0]), '能了。大家好，我是云雀，叫我雀雀。', '重复自我介绍原样发出，不被替换成软拒绝');
  assert.equal(envText(h.envs[1]), '这回出得去了吗？', '空行后的第二段拆成第二条气泡');
  await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'group', id: 'g-intro' } }));
  assert.equal(envText(h.envs[2]), CROSS_REFUSAL, '别人私聊原文跨人仍被拦');
});

test('crossAudience 真实生效（perchSay 主路径）：命中换文本后照常入账/发送一次；主人私聊留话豁免', async (t) => {
  const { ledgerFile, indexFile } = tmp(t);
  seed(ledgerFile, 'seed-a', SECRET_TEXT, { kind: 'person', id: OTHER_A }, { source: { kind: 'other', person_id: OTHER_A } });
  seed(ledgerFile, 'seed-owner', '主人私聊里的独特暗号甲乙丙丁', { kind: 'person', id: OWNER }, { source: { kind: 'owner', person_id: OWNER } });
  const mk = (over = {}) => {
    const calls = [], audits = [];
    const deps = { file: ledgerFile, indexFile, toolUseId: 'tu-' + Math.random().toString(16).slice(2), now: () => new Date(), ownerId: OWNER, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, policy: { acquaintanceEnabled: true }, onOutboundAudit: (a) => audits.push(a), ...over };
    return { deps, calls, audits };
  };
  {
    // 群聊不豁免：把 A 私聊内容发到群里 → 换 CROSS_REFUSAL
    const h = mk({ activeConversation: { audience: { kind: 'group', id: 'focus' } }, groupInput: { ...GIN } });
    assert.deepEqual(await perchSay({ text: LEAK_TEXT, to: 'group', target: 'g-other' }, h.deps), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].text, CROSS_REFUSAL);
    const evs = readEvents(ledgerFile).filter((e) => !String(e.id).startsWith('seed-'));
    assert.deepEqual(evs.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
    assert.equal(evs[0].body, CROSS_REFUSAL); assert.equal(evs[1].body, CROSS_REFUSAL);
    assert.ok(!JSON.stringify(evs).includes('咖啡店') && !JSON.stringify(h.audits).includes('咖啡店'));
    assert.equal(h.audits[0].sample, CROSS_REFUSAL);
  }
  {
    const h = mk();
    assert.deepEqual(await perchSay({ text: LEAK_TEXT, to: 'person', target: OTHER_A }, h.deps), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls[0].text, LEAK_TEXT);
  }
  {
    // 留话（无 activeConversation）：给主人留的话属于主人私聊，豁免跨人检测 → 原样入账
    const h = mk();
    assert.deepEqual(await perchSay({ text: LEAK_TEXT, to: 'owner' }, h.deps), { ok: true, queued: true, intentId: h.deps.toolUseId + ':intent' });
    assert.equal(h.calls.length, 0);
    const ev = readEvents(ledgerFile).find((e) => e.id === h.deps.toolUseId + ':intent');
    assert.equal(ev.body, LEAK_TEXT);
  }
  {
    // 留话给主人：主人私聊里的话（owner/person 归一）不误伤
    const h = mk();
    assert.deepEqual(await perchSay({ text: '主人私聊里的独特暗号甲乙丙丁', to: 'owner' }, h.deps), { ok: true, queued: true, intentId: h.deps.toolUseId + ':intent' });
    const ev = readEvents(ledgerFile).find((e) => e.id === h.deps.toolUseId + ':intent');
    assert.equal(ev.body, '主人私聊里的独特暗号甲乙丙丁');
  }
});

test('跨人隐私只豁免主人与姐妹私聊：熟人和陌生人私聊/群聊仍拦；outgate 硬禁仍生效', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'exempt');
  const SISTER = '900000004';
  seed(ledgerFile, 'seed-a', SECRET_TEXT, { kind: 'person', id: OTHER_A }, { source: { kind: 'other', person_id: OTHER_A } });
  const mk = (over = {}) => {
    const calls = [], audits = [];
    const deps = { file: ledgerFile, indexFile, toolUseId: 'tu-' + Math.random().toString(16).slice(2), now: () => new Date(), ownerId: OWNER, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, policy: { acquaintanceEnabled: true }, onOutboundAudit: (a) => audits.push(a), ...over };
    return { deps, calls, audits };
  };
  {
    // perch_say 给姐妹私聊：豁免跨人检测，原文发送并原样入账
    const h = mk({ sisterIds: [SISTER] });
    assert.deepEqual(await perchSay({ text: LEAK_TEXT, to: 'person', target: SISTER }, h.deps), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls[0].text, LEAK_TEXT);
    assert.equal(readEvents(ledgerFile).find((e) => e.id === h.deps.toolUseId + ':intent').body, LEAK_TEXT);
  }
  {
    // 熟人/普通私聊（不在姐妹名单）：仍换 CROSS_REFUSAL
    const h = mk({ sisterIds: [SISTER] });
    assert.deepEqual(await perchSay({ text: LEAK_TEXT, to: 'person', target: OTHER_B }, h.deps), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls[0].text, CROSS_REFUSAL);
    assert.equal(readEvents(ledgerFile).find((e) => e.id === h.deps.toolUseId + ':intent').body, CROSS_REFUSAL);
  }
  {
    const h = host({ ledgerFile, sisterIds: [SISTER] });
    // hostSend 主人私聊（真实聊天回复路径）：豁免（owner 与 person:ownerId 两种写法都认）
    await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT));
    assert.equal(envText(h.envs[0]), LEAK_TEXT);
    await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'person', id: OWNER } }));
    assert.equal(envText(h.envs[1]), LEAK_TEXT);
    // 姐妹私聊：豁免；带空 refs 时仍走 outputCheck 前缀，但不再被 crossAudience 替换
    await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'person', id: SISTER }, refs: [] }));
    assert.equal(envText(h.envs[2]), KNOWN_UNCERTAIN_PREFIX + LEAK_TEXT);
    // 熟人与陌生人私聊：仍拦
    await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'person', id: OTHER_B } }));
    assert.equal(envText(h.envs[3]), CROSS_REFUSAL);
    await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'person', id: '900000099' } }));
    assert.equal(envText(h.envs[4]), CROSS_REFUSAL);
    // 群聊：不豁免，仍拦
    await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { audience: { kind: 'group', id: 'g0' } }));
    assert.equal(envText(h.envs[5]), CROSS_REFUSAL);
    // outgate 秘密硬禁不随私聊豁免：发给主人/姐妹照样拦，不发送、不回显
    for (const audience of [{ kind: 'owner', id: null }, { kind: 'person', id: SISTER }]) {
      const before = h.envs.length;
      const blocked = await hostSend(h.qqState, h.cfg, pay('令牌 ' + SK, { audience }));
      assert.equal(blocked.ok, false); assert.equal(blocked.why, 'outgate-blocked');
      assert.equal(h.envs.length, before);
      assert.ok(!JSON.stringify(blocked).includes(SK) && !JSON.stringify(h.audits).includes(SK));
    }
  }
  {
    // 插件真实接线：settings.speech.sisterIds 经 toolDeps 贯通到 perch_say；非姐妹私聊仍拦
    const calls = [];
    const { say } = mount({
      ledgerFile, indexFile: join(dir, 'm.idem.jsonl'), workspaceRoot: dir, ownerId: OWNER,
      settings: { speech: { acquaintanceEnabled: true, sisterIds: [SISTER] } },
      speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 },
      send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; },
    });
    assert.deepEqual(await say.execute({ to: 'person', target: SISTER, text: LEAK_TEXT + '！' }, { callId: 's1' }), { ok: true, outcome: 'delivered' });
    assert.equal(calls[0].text, LEAK_TEXT + '！');
    const r2 = await say.execute({ to: 'person', target: '900000088', text: LEAK_TEXT + '？' }, { callId: 's2' });
    assert.equal(r2.outcome, 'delivered');
    assert.equal(calls[1].text, CROSS_REFUSAL);
  }
});

test('outboundflow + outputCheck 真接线：config.refs（apply→perch_say）有效 refs 原样、空/缺 refs 加不确定前缀；无 refs 不检', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t);
  const calls = [];
  const { say, audits, cfg } = mount({ ledgerFile, indexFile, workspaceRoot: dir, ownerId: OWNER, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; } });
  assert.equal(await say.execute({ to: 'owner', text: '第一句原样' }, { callId: 'r1' }).then((r) => r.outcome), 'delivered');
  assert.equal(calls[0].text, '第一句原样');
  assert.ok(readEvents(ledgerFile).some((e) => e.id === 'r1:intent'), 'r1:intent 是账本里真实存在的 ref');
  assert.equal(audits.every((a) => typeof a.sample === 'string' && a.action !== 'block'), true);
  // 给有效 refs：outboundflow 全链 → outputCheck 有有效 refs → 原文不变
  cfg.refs = ['r1:intent'];
  assert.equal(await say.execute({ to: 'owner', text: '引用上一句' }, { callId: 'r2' }).then((r) => r.outcome), 'delivered');
  assert.equal(calls[1].text, '引用上一句');
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 'r2:intent').body, '引用上一句');
  // 空 refs：无有效 refs → 前缀，不删原文
  cfg.refs = [];
  assert.equal(await say.execute({ to: 'owner', text: '也许是这样' }, { callId: 'r3' }).then((r) => r.outcome), 'delivered');
  assert.equal(calls[2].text, KNOWN_UNCERTAIN_PREFIX + '也许是这样');
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 'r3:intent').body, KNOWN_UNCERTAIN_PREFIX + '也许是这样');
  // 缺的 refs：同样前缀
  cfg.refs = ['no-such-event'];
  assert.equal(await say.execute({ to: 'owner', text: '我去过那里' }, { callId: 'r4' }).then((r) => r.outcome), 'delivered');
  assert.equal(calls[3].text, KNOWN_UNCERTAIN_PREFIX + '我去过那里');
  // 摘掉 refs：回到无 refs 口径 → 原样
  delete cfg.refs;
  assert.equal(await say.execute({ to: 'owner', text: '最后一句' }, { callId: 'r5' }).then((r) => r.outcome), 'delivered');
  assert.equal(calls[4].text, '最后一句');
  assert.equal(calls.length, 5, '五次调用五次发送');
});

test('hostSend 带 payload.refs：outboundflow 全链（有效 refs 原样 / 空 refs 前缀 / 与 crossAudience、outgate 组合仍正确）', async (t) => {
  const { ledgerFile } = tmp(t);
  seed(ledgerFile, 'ev-ref', '她以前读到的证据事件', { kind: 'owner', id: null });
  seed(ledgerFile, 'ev-secret', SECRET_TEXT, { kind: 'person', id: OTHER_A }, { source: { kind: 'other', person_id: OTHER_A } });
  const h = host({ ledgerFile });
  await hostSend(h.qqState, h.cfg, pay('引用证据的回话', { refs: ['ev-ref'] }));
  assert.equal(envText(h.envs[0]), '引用证据的回话');
  assert.equal(h.audits[0].sample, '引用证据的回话');
  await hostSend(h.qqState, h.cfg, pay('没有证据的话', { refs: [] }));
  assert.equal(envText(h.envs[1]), KNOWN_UNCERTAIN_PREFIX + '没有证据的话');
  assert.equal(h.audits[1].sample, KNOWN_UNCERTAIN_PREFIX + '没有证据的话');
  // 有效 refs + 跨人命中（群聊）：crossAudience 命中 → CROSS_REFUSAL（outputCheck 跳过）
  await hostSend(h.qqState, h.cfg, pay(LEAK_TEXT, { refs: ['ev-ref'], audience: { kind: 'group', id: 'g0' } }));
  assert.equal(envText(h.envs[2]), CROSS_REFUSAL);
  assert.ok(!JSON.stringify(h.envs).includes('咖啡店') && !JSON.stringify(h.audits).includes('咖啡店'));
  // 有效 refs + 硬禁：outgate 先拦，绝不发送、不回显
  const r = await hostSend(h.qqState, h.cfg, pay('令牌 ' + SK, { refs: ['ev-ref'] }));
  assert.equal(r.why, 'outgate-blocked'); assert.equal(h.envs.length, 3);
  assert.ok(!JSON.stringify(r).includes(SK) && !JSON.stringify(h.audits).includes(SK));
  // 有效 refs + 回声片段：A1 先打码，outboundflow 复判不还原
  await hostSend(h.qqState, h.cfg, pay('你好 ' + FRAG + ' 再见', { refs: ['ev-ref'], promptFragments: [FRAG] }));
  assert.equal(envText(h.envs[3]), '你好 […] 再见');
  assert.ok(!JSON.stringify(h.envs).includes(FRAG) && !JSON.stringify(h.audits).includes(FRAG));
  assert.equal(h.envs.length, 4, '每条至多一次 sendEnvelope');
});

test('deliveryflow 判定真实接进 perchSay：群 her-say-group 七条 / owner own-turn 冷却与放行，被挡记 suppressed 不发', async (t) => {
  const { ledgerFile, indexFile } = tmp(t);
  let n = 0;
  const mk = (over = {}) => {
    const calls = [], audits = [];
    const deps = { file: ledgerFile, indexFile, toolUseId: 'dv' + (++n), now: () => new Date(), ownerId: OWNER, activeConversation: { audience: { kind: 'group', id: 'focus' } }, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN }, onOutboundAudit: (a) => audits.push(a), ...over };
    return { deps, calls, audits };
  };
  {
    const h = mk({ groupInput: { ...GIN, whitelisted: false } });
    assert.deepEqual(await perchSay({ text: '群里先不冒泡', to: 'group', target: 'g0' }, h.deps), { ok: true, outcome: 'deferred_by_policy' });
    assert.equal(h.calls.length, 0);
    const evs = readEvents(ledgerFile).filter((e) => e.id === h.deps.toolUseId + ':intent');
    assert.equal(evs.length, 1); assert.equal(evs[0].type, 'speech-suppressed'); assert.deepEqual(evs[0].tags, ['not-whitelisted']);
  }
  {
    const h = mk({ groupInput: { ...GIN, participation: 'quiet' } });
    assert.deepEqual(await perchSay({ text: '静群不主动', to: 'group', target: 'g0' }, h.deps), { ok: true, outcome: 'deferred_by_policy' });
    assert.deepEqual(readEvents(ledgerFile).find((e) => e.id === h.deps.toolUseId + ':intent').tags, ['participation-quiet']);
  }
  {
    const h = mk();
    assert.deepEqual(await perchSay({ text: '群里冒个泡', to: 'group', target: 'g0' }, h.deps), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].text, '群里冒个泡');
  }
  {
    // owner 冷却：走 deliveryflow own-turn（leaveVerdict）→ deferred ['cooldown'] 不发
    const h = mk({ policy: { ownerCooldownMin: 30 }, speech: { sentThisRound: 0, sinceLastContactMin: 5, hour: 10 } });
    assert.deepEqual(await perchSay({ text: '冷却里的话', to: 'owner' }, h.deps), { ok: true, outcome: 'deferred_by_policy' });
    assert.equal(h.calls.length, 0);
    assert.deepEqual(readEvents(ledgerFile).find((e) => e.id === h.deps.toolUseId + ':intent').tags, ['cooldown']);
  }
  {
    const h = mk({ policy: { ownerCooldownMin: 30 }, speech: { sentThisRound: 0, sinceLastContactMin: 30, hour: 10 } });
    assert.deepEqual(await perchSay({ text: '到点再说', to: 'owner' }, h.deps), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls[0].text, '到点再说');
  }
});

class FakeWS {
  static inst = [];
  constructor(url) { this.url = url; this.sent = []; this.closed = 0; FakeWS.inst.push(this); }
  send(s) { this.sent.push(s); }
  close() { this.closed += 1; }
  emit(kind, arg) { const h = this['on' + kind]; if (h) h(kind === 'message' ? { data: JSON.stringify(arg) } : undefined); }
  frames() { return this.sent.map((s) => JSON.parse(s)); }
  reply(i, obj) { this.emit('message', { ...obj, echo: this.frames()[i].echo }); }
}
const until = async (pred) => { for (let i = 0; i < 400 && !pred(); i += 1) await new Promise((r) => setImmediate(r)); };
const fakeTimers = () => { let seq = 0; return { setTimeout: () => ++seq, clearTimeout() {} }; };

test('apply→perch_say→hostSend→qqclient→FakeWS 全链：正常/block/去重/refs 各只发一帧；前缀与 block 在真实帧上可验证', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'wire');
  const audits = [];
  const registered = [];
  const ctx = { webServer: { register() { return off; } }, tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } }, effect(fn) { return fn(); } };
  FakeWS.inst = [];
  const cfg = { ledgerFile, indexFile, workspaceRoot: dir, ownerId: OWNER, onOutboundAudit: (a) => audits.push(a), activeConversation: { audience: { kind: 'group', id: 'focus' } }, qq: { enabled: true, wsUrl: 'ws://bridge.test:1', accessToken: 'tok-synthetic', accountId: SELF, WebSocket: FakeWS, timers: fakeTimers() } };
  apply(ctx, cfg);
  assert.equal(FakeWS.inst.length, 1);
  const ws = FakeWS.inst[0]; ws.emit('open');
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: SELF });
  const say = registered.find((x) => x.name === 'perch_say');
  // 正常：一帧，原文
  let p = say.execute({ to: 'owner', text: '今天天气不错' }, { callId: 'w1' });
  await until(() => ws.sent.length === 1);
  ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 'm1' } });
  assert.deepEqual(await p, { ok: true, outcome: 'delivered' });
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.frames()[0].action, 'send_private_msg');
  assert.equal(ws.frames()[0].params.message[0].data.text, '今天天气不错');
  // block：不发新帧、不回显原文、账本不含原文
  const rb = await say.execute({ to: 'owner', text: '电话 ' + PHONE }, { callId: 'w2' });
  assert.deepEqual(rb, { ok: false, why: 'blocked-outgate', reasons: ['phone'] });
  assert.equal(ws.sent.length, 1);
  assert.ok(!JSON.stringify(rb).includes(PHONE) && !JSON.stringify(audits).includes(PHONE) && !JSON.stringify(readEvents(ledgerFile)).includes(PHONE));
  // 同文再提交（新 callId）→ 24h 去重 deferred，仍只有一帧
  cfg.refs = [];
  const rp = say.execute({ to: 'owner', text: '也许吧' }, { callId: 'w3' });
  await until(() => ws.sent.length === 2);
  ws.reply(1, { status: 'ok', retcode: 0, data: { message_id: 'm2' } });
  assert.deepEqual(await rp, { ok: true, outcome: 'delivered' });
  assert.equal(ws.frames()[1].params.message[0].data.text, KNOWN_UNCERTAIN_PREFIX + '也许吧');
  assert.equal(audits.at(-1).sample, KNOWN_UNCERTAIN_PREFIX + '也许吧');
  // 有效 refs：原文
  cfg.refs = ['w1:intent'];
  const rv = say.execute({ to: 'owner', text: '引用第一句' }, { callId: 'w4' });
  await until(() => ws.sent.length === 3);
  ws.reply(2, { status: 'ok', retcode: 0, data: { message_id: 'm3' } });
  assert.deepEqual(await rv, { ok: true, outcome: 'delivered' });
  assert.equal(ws.frames()[2].params.message[0].data.text, '引用第一句');
  delete cfg.refs;
  await say.execute({ to: 'owner', text: '也许吧' }, { callId: 'w3' }); // 幂等返回，不再发
  assert.equal(ws.sent.length, 3, '总帧数 = 总发送次数；无重复');
  const evs = readEvents(ledgerFile);
  assert.ok(!JSON.stringify(evs).includes(PHONE));
});

test('范围守卫：依赖三字段仍空；outgate 规则未改（classifyOutput 语义样例）；相关模块由真实入口引用', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const k of ['dependencies', 'peerDependencies', 'devDependencies']) assert.deepEqual(pkg[k], {}, k);
  const g = classifyOutput(PHONE);
  assert.equal(g.action, 'block'); assert.equal(g.text, ''); assert.equal(g.replacement, SOFT_REFUSAL);
  const tsSrc = readFileSync(new URL('../../src/toolsay.js', import.meta.url), 'utf8');
  const idxSrc = readFileSync(new URL('../../plugin/index.js', import.meta.url), 'utf8');
  assert.ok(tsSrc.includes("from './outboundwire.js'") && tsSrc.includes("from './deliveryflow.js'") && tsSrc.includes('advanceOutgoing(') && tsSrc.includes('planDelivery('));
  assert.ok(idxSrc.includes("from '../src/outboundwire.js'") && idxSrc.includes('advanceOutgoing('));
});

test('S4 r2 BLOCK 回归：已配置 ledgerFile 但隐私对照账本读取异常时失败关闭不发送（未配置账本仍按空池）', async () => {
  let sent = 0;
  const state = { accountId: SELF, client: { async sendEnvelope() { sent += 1; return { ok: true, result: { status: 'sent' } }; } } };
  const cfg = { ownerId: OWNER, get ledgerFile() { throw new Error('synthetic-read-failure'); } };
  const r = await hostSend(state, cfg, { audience: { kind: 'person', id: OTHER_B }, text: SECRET_TEXT });
  assert.equal(sent, 0, '隐私对照账本读取异常不得发送');
  assert.equal(r.ok, false); assert.equal(r.why, 'outbound-pool-unavailable'); assert.ok(!JSON.stringify(r).includes(SECRET_TEXT));
  let sent2 = 0;
  const state2 = { accountId: SELF, client: { async sendEnvelope() { sent2 += 1; return { ok: true, result: { status: 'sent' } } } } };
  const r2 = await hostSend(state2, { ownerId: OWNER }, { audience: { kind: 'person', id: OTHER_B }, text: SECRET_TEXT });
  assert.equal(r2.status, 'sent'); assert.equal(sent2, 1, '未配置 ledgerFile 仍按空池正常发送');
});
