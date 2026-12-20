import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyOutput, outboundAudit, HARD_RULES, SOFT_RULES } from '../../src/outgate.js';
import { perchSay, readIdemIndex, SAY_TOOL_WHY, guardOutgoingText, reportOutboundAudit } from '../../src/toolsay.js';
import { readEvents } from '../../src/snapshot.js';
import { idemEntriesFromLedger } from '../../src/ledgerstore.js';
import { apply, hostSend } from '../../plugin/index.js';

const NOW = '2026-12-20T10:00:00Z';
const FOCUS = { audience: { kind: 'group', id: 'g0' } };
const GROUP_IN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
const SK = 'sk-' + 'abc123456789';

function mk(t, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'c232-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ev.jsonl');
  const indexFile = join(dir, 'idem.jsonl');
  const calls = [];
  const audits = [];
  let acquires = 0;
  let releases = 0;
  const deps = {
    file, indexFile, toolUseId: 'tu1', now: () => new Date(NOW),
    send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; },
    speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 },
    groupInput: { ...GROUP_IN },
    token: { acquire: () => { acquires += 1; return true; }, release: () => { releases += 1; }, consume: () => {} },
    onOutboundAudit: (a) => { audits.push(a); },
    ...over,
  };
  return { file, indexFile, calls, audits, deps, acquires: () => acquires, releases: () => releases, events: () => readEvents(file), idx: () => readIdemIndex(indexFile) };
}
const sayTo = (deps, text, extra = {}) => perchSay({ text, to: 'owner', ...extra }, deps);
const auditKeys = (a) => Object.keys(a).sort();

test('A1 硬禁：八类 HARD_RULES + 机制名在 perchSay（主分支/离线留话）与 hostSend 都 block、不发送、不写原文', async (t) => {
  const cases = [
    ['cookie', 'coo' + 'kie: sid=abcdef123456', 'abcdef123456'],
    ['api-key', '令牌 ' + SK + ' 完', SK],
    ['bearer', '头 Authorization: ' + 'Bea' + 'rer ' + 'eyJhbGciOiJIUzI1NiJ9', 'eyJhbGciOiJIUzI1NiJ9'],
    ['lan-ip', '服务器 192.168.1.10:8080', '192.168.1.10:8080'],
    ['phone', '电话 13800138000', '13800138000'],
    ['email', '邮箱 ' + 'user' + '@' + 'example.com', 'user@example.com'],
    ['id-card', '证件 110101199003077777', '110101199003077777'],
    ['bank-card', '卡 6222021234567890123', '6222021234567890123'],
    ['mechanism-name', '用 plugin_manager 装', 'plugin_manager'],
  ];
  for (const rule of HARD_RULES) assert.ok(cases.some((c) => c[0] === rule.id), 'HARD_RULES 覆盖 ' + rule.id);
  assert.ok(SAY_TOOL_WHY.includes('blocked-outgate'));

  for (const [id, text, secret] of cases) {
    const pre = classifyOutput(text);
    assert.equal(pre.action, 'block', id);
    assert.ok(pre.reasons.includes(id), id + ' reasons=' + pre.reasons.join(','));

    // ① perchSay 主分支（有别的活跃会话，发 owner）
    const active = mk(t, { activeConversation: FOCUS });
    const ra = await sayTo(active.deps, text);
    assert.deepEqual(ra, { ok: false, why: 'blocked-outgate', reasons: ra.reasons }, id);
    assert.ok(ra.reasons.includes(id), id);
    assert.ok(!JSON.stringify(ra).includes(secret), id + ' 返回值泄露');
    assert.equal(active.calls.length, 0, id + ' 不得 send');
    assert.equal(active.acquires(), 0, id + ' 不得占 token');
    assert.equal(active.idx().length, 0, id + ' 不得写幂等索引');
    const evA = active.events();
    assert.deepEqual(evA.map((e) => e.type), ['speech-suppressed'], id);
    assert.equal(evA[0].id, 'tu1:outgate', '审计事件 id 不冒充 :intent 幂等提交');
    assert.equal(evA[0].body, '（已隐去）');
    assert.ok(evA[0].tags.includes('outgate') && evA[0].tags.includes(id), id + ' tags=' + evA[0].tags.join(','));
    assert.ok(!JSON.stringify(evA).includes(secret), id + ' 账本泄露');
    assert.equal(active.audits.length, 1);
    assert.deepEqual(active.audits[0], { kind: 'outgate', action: 'block', reasons: ra.reasons, chars: text.length, sample: '' });
    assert.deepEqual(auditKeys(active.audits[0]), ['action', 'chars', 'kind', 'reasons', 'sample']);
    assert.ok(!JSON.stringify(active.audits).includes(secret), id + ' 审计泄露');

    // ② perchSay 离线留话（owner + 无活跃会话，写 speech-intent 前过闸）
    const leave = mk(t);
    const rl = await sayTo(leave.deps, text);
    assert.deepEqual(rl, { ok: false, why: 'blocked-outgate', reasons: rl.reasons }, id + ' leave');
    assert.ok(rl.reasons.includes(id));
    assert.ok(!JSON.stringify(rl).includes(secret));
    assert.equal(leave.calls.length, 0);
    assert.equal(leave.idx().length, 0, id + ' 留话 blocked 不得写索引');
    const evL = leave.events();
    assert.deepEqual(evL.map((e) => e.type), ['speech-suppressed'], id + ' leave');
    assert.equal(evL[0].body, '（已隐去）');
    assert.ok(evL[0].tags.includes('outgate') && evL[0].tags.includes(id));
    assert.ok(!JSON.stringify(evL).includes(secret), id + ' 留话账本泄露');
    assert.equal(leave.audits.length, 1);
    assert.equal(leave.audits[0].action, 'block');
    assert.equal(leave.audits[0].sample, '');
    assert.ok(!JSON.stringify(leave.audits).includes(secret));

    // ③ hostSend 最后兜底（绕过 perchSay 直接调）
    const envs = [];
    const hAudits = [];
    const qqState = { accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1' } }; } } };
    const rh = await hostSend(qqState, { ownerId: '1001', onOutboundAudit: (a) => hAudits.push(a) }, { audience: { kind: 'owner', id: null }, text });
    assert.deepEqual(rh, { ok: false, why: 'outgate-blocked', reasons: rh.reasons }, id + ' host');
    assert.ok(rh.reasons.includes(id));
    assert.ok(!JSON.stringify(rh).includes(secret), id + ' host 返回值泄露');
    assert.equal(envs.length, 0, id + ' hostSend 不得调 sendEnvelope');
    assert.equal(hAudits.length, 1);
    assert.deepEqual(hAudits[0], { kind: 'outgate', action: 'block', reasons: rh.reasons, chars: text.length, sample: '' });
    assert.ok(!JSON.stringify(hAudits).includes(secret), id + ' host 审计泄露');
  }
});

test('A1 降级：SOFT_RULES（abs-path/state-file）+ internal-name 替换后发送与记账，审计为降级样本文本', async (t) => {
  assert.deepEqual(SOFT_RULES.map((r) => r.id), ['abs-path', 'state-file']);
  const cases = [
    ['abs-path', '看 C:\\Users\\me\\notes.txt 吧', '看 本地的路径 吧', 'C:\\Users\\me\\notes.txt'],
    ['abs-path', '读 /home/me/notes.txt 吧', '读 本地的路径 吧', '/home/me/notes.txt'],
    ['state-file', '在 events.jsonl 里', '在 本地的记录 里', 'events.jsonl'],
    ['state-file', '看 在飞.json 吧', '看 本地的记录 吧', '在飞.json'],
    ['internal-name', 'outgate 模块', '一个内部名称 模块', 'outgate'],
    ['internal-name', '改 acl.js 吧', '改 一个内部名称 吧', 'acl.js'],
  ];
  for (const [id, original, expected, raw] of cases) {
    const pre = classifyOutput(original);
    assert.equal(pre.action, 'downgrade', id + ' ' + original);
    assert.ok(pre.reasons.includes(id), id + ' ' + pre.reasons.join(','));
    assert.equal(pre.text, expected);
    const wantAudit = { kind: 'outgate', action: 'downgrade', reasons: pre.reasons, chars: original.length, sample: expected.slice(0, 40) };

    // ① perchSay 主分支
    const h = mk(t, { activeConversation: FOCUS });
    assert.deepEqual(await sayTo(h.deps, original), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].text, expected);
    const ev = h.events();
    assert.deepEqual(ev.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
    assert.equal(ev[0].body, expected);
    assert.equal(ev[1].body, expected);
    assert.equal(ev[0].tags.includes('outgate'), false, '正常降级不额外改标签');
    assert.ok(!JSON.stringify(ev).includes(raw), id + ' 账本泄露原文');
    assert.deepEqual(h.audits, [wantAudit]);
    assert.ok(!String(h.audits[0].sample).includes(raw) && !JSON.stringify(h.audits[0].reasons).includes(raw), id + ' 审计泄露原文');

    // ② 离线留话
    const lv = mk(t);
    assert.deepEqual(await sayTo(lv.deps, original), { ok: true, queued: true, intentId: 'tu1:intent' });
    const lvEv = lv.events();
    assert.equal(lvEv.length, 1);
    assert.equal(lvEv[0].type, 'speech-intent');
    assert.equal(lvEv[0].body, expected);
    assert.deepEqual(lvEv[0].tags, ['leave', 'to:owner', 'no-active-conversation']);
    assert.ok(!JSON.stringify(lvEv).includes(raw));
    assert.deepEqual(lv.audits, [wantAudit]);

    // ③ hostSend 最后兜底
    const envs = [];
    const hAudits = [];
    const qqState = { accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1' } }; } } };
    const r = await hostSend(qqState, { ownerId: '1001', onOutboundAudit: (a) => hAudits.push(a) }, { audience: { kind: 'owner', id: null }, text: original });
    assert.deepEqual(r, { status: 'sent', messageId: 'm1' });
    assert.equal(envs.length, 1);
    assert.equal(envs[0].segments[0].data.text, expected);
    assert.ok(!JSON.stringify(envs).includes(raw));
    assert.deepEqual(hAudits, [wantAudit]);
    assert.ok(!String(hAudits[0].sample).includes(raw) && !JSON.stringify(hAudits[0].reasons).includes(raw));
  }
});

test('A1 提示词回声：只按调用方传入的 fragments 逐字打码，再发送/记账/审计；两条路径都覆盖', async (t) => {
  const frag = '规则片段甲乙丙';
  const original = '你好 规则片段甲乙丙 再见';
  const expected = '你好 […] 再见';
  assert.equal(classifyOutput(original).action, 'pass');

  // ① perchSay：有片段 → 打码后发送与记账
  const h = mk(t, { activeConversation: FOCUS, promptFragments: [frag] });
  assert.deepEqual(await sayTo(h.deps, original), { ok: true, outcome: 'delivered' });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].text, expected);
  const ev = h.events();
  assert.equal(ev[0].body, expected);
  assert.equal(ev[1].body, expected);
  assert.ok(!JSON.stringify(ev).includes(frag), '账本不得留片段原文');
  const want = { kind: 'outgate', action: 'pass', reasons: [], chars: original.length, sample: expected };
  assert.deepEqual(h.audits, [want]);
  assert.ok(!JSON.stringify(h.audits).includes(frag));

  // ② 无片段 → 原样（未自创规则）
  const plain = mk(t, { activeConversation: FOCUS });
  assert.deepEqual(await sayTo(plain.deps, original), { ok: true, outcome: 'delivered' });
  assert.equal(plain.calls[0].text, original);
  assert.equal(plain.events()[0].body, original);
  assert.equal(plain.audits[0].sample, original);

  // ③ 只认传入的片段：不相干片段不改文本
  const other = mk(t, { activeConversation: FOCUS, promptFragments: ['完全不相干的片段辛'] });
  assert.deepEqual(await sayTo(other.deps, original), { ok: true, outcome: 'delivered' });
  assert.equal(other.calls[0].text, original);

  // ④ 非数组/坏项被忽略（scrubEcho 容错）；重复出现全部打码
  const nonArray = mk(t, { activeConversation: FOCUS, promptFragments: frag });
  assert.deepEqual(await sayTo(nonArray.deps, original), { ok: true, outcome: 'delivered' });
  assert.equal(nonArray.calls[0].text, original);
  const mixed = mk(t, { activeConversation: FOCUS, promptFragments: [null, 123, '', 'abc', frag] });
  assert.deepEqual(await sayTo(mixed.deps, `${frag} 和 ${frag}`), { ok: true, outcome: 'delivered' });
  assert.equal(mixed.calls[0].text, '[…] 和 […]');

  // ⑤ 离线留话也打码
  const lv = mk(t, { promptFragments: [frag] });
  assert.deepEqual(await sayTo(lv.deps, original), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.equal(lv.events()[0].body, expected);
  assert.ok(!JSON.stringify(lv.events()).includes(frag));
  assert.equal(lv.audits[0].sample, expected);

  // ⑥ hostSend：payload.promptFragments / 兼容别名 payload.echoFragments
  for (const field of ['promptFragments', 'echoFragments']) {
    const envs = [];
    const audits = [];
    const qqState = { accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1' } }; } } };
    const r = await hostSend(qqState, { ownerId: '1001', onOutboundAudit: (a) => audits.push(a) }, { audience: { kind: 'owner', id: null }, text: original, [field]: [frag] });
    assert.deepEqual(r, { status: 'sent', messageId: 'm1' });
    assert.equal(envs[0].segments[0].data.text, expected, field);
    assert.ok(!JSON.stringify(envs).includes(frag));
    assert.deepEqual(audits, [want], field);
    assert.ok(!JSON.stringify(audits).includes(frag));
  }
  const envs2 = [];
  const qqState2 = { accountId: '999', client: { async sendEnvelope(env) { envs2.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1' } }; } } };
  await hostSend(qqState2, { ownerId: '1001' }, { audience: { kind: 'owner', id: null }, text: original, promptFragments: 'not-array' });
  assert.equal(envs2[0].segments[0].data.text, original);
});

test('A1 降级 + 回声顺序：先软替换再打码，审计 action 保留降级/样本为打码后文本', async () => {
  const frag = '规则片段甲乙丙';
  const original = '看 C:\\Users\\me\\notes.txt 规则片段甲乙丙 收';
  const expected = '看 本地的路径 […] 收';
  const opts = Object.freeze({ fragments: Object.freeze([frag]) });
  const g = guardOutgoingText(original, opts);
  assert.equal(g.blocked, false);
  assert.equal(g.action, 'downgrade');
  assert.deepEqual(g.reasons, ['abs-path']);
  assert.equal(g.text, expected);
  assert.equal(g.echo.stripped, frag.length);
  assert.equal(g.echo.used, frag.length);
  assert.deepEqual(g.audit, { kind: 'outgate', action: 'downgrade', reasons: ['abs-path'], chars: original.length, sample: expected });
  assert.ok(!JSON.stringify(g).includes('C:\\Users') && !JSON.stringify(g).includes(frag));
  assert.deepEqual(opts.fragments, [frag], '入参不改');
});

test('A1 guardOutgoingText 纯函数与失败关闭：坏 options/坏片段 getter/非字符串不发送、不回显原文', () => {
  const plain = guardOutgoingText('今天天气不错', { fragments: [] });
  assert.equal(plain.blocked, false);
  assert.equal(plain.text, '今天天气不错');
  assert.deepEqual(plain.echo, { stripped: 0, used: 0 });
  assert.deepEqual(plain.audit, { kind: 'outgate', action: 'pass', reasons: [], chars: '今天天气不错'.length, sample: '今天天气不错' });

  const hasSecret = guardOutgoingText('令牌 ' + SK + ' 完');
  assert.equal(hasSecret.blocked, true);
  assert.deepEqual(hasSecret.reasons, ['api-key']);
  assert.equal(hasSecret.text, '');
  assert.equal(hasSecret.audit.sample, '');
  assert.ok(!JSON.stringify(hasSecret).includes(SK));

  for (const bad of [undefined, null, 42, {}, []]) {
    const r = guardOutgoingText(bad);
    assert.equal(r.blocked, true);
    assert.deepEqual(r.reasons, ['not-text']);
    assert.equal(r.text, '');
    assert.equal(r.audit.sample, '');
  }

  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const rRevoked = guardOutgoingText('普通文本 abc', revoked.proxy);
  assert.equal(rRevoked.blocked, true);
  assert.deepEqual(rRevoked.reasons, ['internal-error']);
  assert.equal(rRevoked.text, '');
  assert.equal(rRevoked.audit.action, 'block');
  assert.equal(rRevoked.audit.sample, '');
  assert.ok(!JSON.stringify(rRevoked).includes('普通文本'));

  const throwing = { get fragments() { throw new Error('boom-secret-detail'); } };
  const rThrow = guardOutgoingText('普通文本 abc', throwing);
  assert.equal(rThrow.blocked, true);
  assert.deepEqual(rThrow.reasons, ['internal-error']);
  assert.equal(rThrow.text, '');
  assert.equal(rThrow.audit.sample, '');
  assert.ok(!JSON.stringify(rThrow).includes('普通文本') && !JSON.stringify(rThrow).includes('boom-secret-detail'));

  // 审计回调本身抛错/异步拒绝不阻塞，也不外泄
  const a = { kind: 'outgate', action: 'pass', reasons: [], chars: 2, sample: '好' };
  assert.doesNotThrow(() => reportOutboundAudit(() => { throw new Error('observer-down'); }, a));
  assert.doesNotThrow(() => reportOutboundAudit(42, a));
  let seen = null;
  reportOutboundAudit((x) => { seen = x; }, a);
  assert.equal(seen, a);
});

test('A1 幂等/去重：blocked 不标 done 不占 token 不重复审计事件；done 返原结果；24h 去重按脱敏后文本', async (t) => {
  // 主分支 blocked 重试
  const h = mk(t, { activeConversation: FOCUS });
  const badText = '泄露 ' + SK;
  const bad = await sayTo(h.deps, badText);
  assert.deepEqual(bad, { ok: false, why: 'blocked-outgate', reasons: ['api-key'] });
  assert.equal(h.idx().length, 0, 'blocked 不写 processing/done');
  assert.equal(h.acquires(), 0);
  assert.equal(h.releases(), 0);
  assert.equal(h.calls.length, 0);
  assert.equal(h.events().length, 1);
  assert.deepEqual(idemEntriesFromLedger(h.events()), [], '账本重建不把被硬禁的调用当成 deferred done');
  assert.deepEqual(await sayTo(h.deps, badText), bad, '同 toolUseId 重试仍 blocked');
  assert.equal(h.idx().length, 0);
  assert.equal(h.events().length, 1, '同一 toolUseId 的 outgate 审计事件不重复追加');
  assert.equal(h.calls.length, 0);
  // blocked 没污染该 toolUseId：换正常文本可以发，之后同参数 done 幂等、不同文本 conflict
  assert.deepEqual(await sayTo(h.deps, '正常说话'), { ok: true, outcome: 'delivered' });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].text, '正常说话');
  const rebuilt = idemEntriesFromLedger(h.events());
  assert.equal(rebuilt.length, 1);
  assert.equal(rebuilt[0].toolUseId, 'tu1');
  assert.equal(rebuilt[0].outcome, 'delivered');
  assert.deepEqual(await sayTo(h.deps, '正常说话'), { ok: true, outcome: 'delivered' });
  assert.equal(h.calls.length, 1);
  assert.equal((await sayTo(h.deps, '换一句')).why, 'bad-args');

  // 离线留话 blocked 重试
  const lv = mk(t);
  const lvBad = await sayTo(lv.deps, badText);
  assert.deepEqual(lvBad, { ok: false, why: 'blocked-outgate', reasons: ['api-key'] });
  assert.equal(lv.idx().length, 0);
  assert.equal(lv.events().length, 1);
  assert.deepEqual(await sayTo(lv.deps, badText), lvBad);
  assert.equal(lv.idx().length, 0);
  assert.equal(lv.events().length, 1);
  // 同 toolUseId 正常文本 → queued；再调（即使回到活跃会话）仍 queued 原结果
  assert.deepEqual(await sayTo(lv.deps, '留一句'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.deepEqual(await sayTo({ ...lv.deps, activeConversation: FOCUS }, '留一句'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.equal(lv.idx().at(-1).queued, true);

  // downgrade 已 done：同 toolUseId 同参数、换 activeConversation → 返回原 outcome，不重发不重写
  const d = mk(t, { activeConversation: FOCUS });
  const orig = '在 events.jsonl 里';
  assert.deepEqual(await sayTo(d.deps, orig), { ok: true, outcome: 'delivered' });
  assert.equal(d.calls.length, 1);
  assert.equal(d.calls[0].text, '在 本地的记录 里');
  const evCount = d.events().length;
  const auditsBefore = d.audits.length;
  assert.deepEqual(await sayTo({ ...d.deps, activeConversation: null }, orig), { ok: true, outcome: 'delivered' });
  assert.equal(d.calls.length, 1);
  assert.equal(d.events().length, evCount);
  assert.equal(d.audits.length, auditsBefore, '幂等返回不产生新外发审计');

  // 24h 去重基于脱敏后文本：同原文 / 不同原文但降级结果相同 → 均判 duplicate，不发送、不落原文
  const dd = mk(t, { activeConversation: FOCUS });
  assert.deepEqual(await sayTo(dd.deps, orig), { ok: true, outcome: 'delivered' });
  assert.equal(dd.calls.length, 1);
  dd.deps.toolUseId = 'tu2';
  assert.deepEqual(await sayTo(dd.deps, orig), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(dd.calls.length, 1);
  const sup2 = dd.events().find((e) => e.id === 'tu2:intent');
  assert.equal(sup2.type, 'speech-suppressed');
  assert.deepEqual(sup2.tags, ['duplicate-24h']);
  assert.equal(sup2.body, '在 本地的记录 里');
  dd.deps.toolUseId = 'tu3';
  assert.deepEqual(await sayTo(dd.deps, '在 state.json 里'), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(dd.calls.length, 1);
  const sup3 = dd.events().find((e) => e.id === 'tu3:intent');
  assert.equal(sup3.body, '在 本地的记录 里');
  assert.deepEqual(sup3.tags, ['duplicate-24h']);
  assert.ok(!JSON.stringify(dd.events()).includes('events.jsonl'));
  assert.ok(!JSON.stringify(dd.events()).includes('state.json'));
});

test('A1 既有抑制顺序/标签不变：token/contact/group 拒绝仍 deferred，入账 body 为脱敏后文本', async (t) => {
  // token acquire 失败 → suppressed tags ['token']，不 release
  let rel = 0;
  const h1 = mk(t, { activeConversation: FOCUS, token: { acquire: () => false, release: () => { rel += 1; }, consume: () => {} } });
  assert.deepEqual(await sayTo(h1.deps, '在 events.jsonl 里'), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(h1.events().length, 1);
  assert.equal(h1.events()[0].type, 'speech-suppressed');
  assert.deepEqual(h1.events()[0].tags, ['token']);
  assert.equal(h1.events()[0].body, '在 本地的记录 里');
  assert.equal(h1.acquires(), 0, '自定义 token 覆盖计数不走默认');
  assert.equal(rel, 0);
  assert.equal(h1.calls.length, 0);
  assert.ok(!JSON.stringify(h1.events()).includes('events.jsonl'));

  // contact 拒绝 → suppressed tags ['contact']，release token
  const h2 = mk(t, { activeConversation: FOCUS, contact: { records: [{ kind: 'stop', audience: 'owner', ts: 1, reason: 'block' }] } });
  assert.deepEqual(await sayTo(h2.deps, 'outgate 模块'), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(h2.events().length, 1);
  assert.deepEqual(h2.events()[0].tags, ['contact']);
  assert.equal(h2.events()[0].body, '一个内部名称 模块');
  assert.equal(h2.releases(), 1);
  assert.equal(h2.calls.length, 0);
  assert.ok(!JSON.stringify(h2.events()).includes('outgate'));

  // speech/group 规则拒绝 → suppressed tags ['not-whitelisted']，入账为降级后文本
  const h3 = mk(t, { groupInput: { ...GROUP_IN, whitelisted: false } });
  assert.deepEqual(await perchSay({ text: '看 C:\\Users\\me\\notes.txt', to: 'group', target: 'g0' }, h3.deps), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(h3.events().length, 1);
  assert.deepEqual(h3.events()[0].tags, ['not-whitelisted']);
  assert.equal(h3.events()[0].body, '看 本地的路径');
  assert.equal(h3.calls.length, 0);
  assert.ok(!JSON.stringify(h3.events()).includes('C:\\Users'));
});

test('A1 两条路径读取 fragments 异常时失败关闭：不发送、不写含原文事件、返回安全错误', async (t) => {
  const plainText = '普通文本abc';
  const h = mk(t, { activeConversation: FOCUS });
  const deps = { ...h.deps };
  Object.defineProperty(deps, 'promptFragments', { get() { throw new Error('fragments-boom'); } });
  const r = await sayTo(deps, plainText);
  assert.deepEqual(r, { ok: false, why: 'internal', message: '刚才没处理好，等下再试' });
  assert.equal(h.calls.length, 0);
  assert.equal(h.events().length, 0);
  assert.equal(h.idx().length, 0);
  assert.equal(h.acquires(), 0);
  assert.ok(!JSON.stringify(r).includes(plainText) && !JSON.stringify(r).includes('fragments-boom'));

  const lv = mk(t);
  const lvDeps = { ...lv.deps };
  Object.defineProperty(lvDeps, 'promptFragments', { get() { throw new Error('fragments-boom'); } });
  const rl = await sayTo(lvDeps, plainText);
  assert.equal(rl.why, 'internal');
  assert.equal(lv.calls.length, 0);
  assert.equal(lv.events().length, 0);
  assert.equal(lv.idx().length, 0);
  assert.ok(!JSON.stringify(rl).includes(plainText));

  const envs = [];
  const hAudits = [];
  const qqState = { accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent' } }; } } };
  const payload = { audience: { kind: 'owner', id: null }, text: plainText, get promptFragments() { throw new Error('fragments-boom'); } };
  const rh = await hostSend(qqState, { ownerId: '1001', onOutboundAudit: (a) => hAudits.push(a) }, payload);
  assert.deepEqual(rh, { ok: false, why: 'outgate-blocked', reasons: ['internal-error'] });
  assert.equal(envs.length, 0);
  assert.equal(hAudits.length, 1);
  assert.equal(hAudits[0].action, 'block');
  assert.equal(hAudits[0].sample, '');
  assert.ok(!JSON.stringify(rh).includes(plainText) && !JSON.stringify(rh).includes('fragments-boom'));
  assert.ok(!JSON.stringify(hAudits).includes(plainText) && !JSON.stringify(hAudits).includes('fragments-boom'));
});

test('A1 hostSend：block/downgrade/echo/正常 + 审计；旧返回语义保持；审计回调失败不影响发送', async () => {
  const envs = [];
  const audits = [];
  const qqState = { accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1', error: null, at: null } }; } } };
  const cfg = { ownerId: '1001', onOutboundAudit: (a) => audits.push(a) };
  const payload = (text, extra = {}) => ({ audience: { kind: 'owner', id: null }, text, ...extra });

  // 正常原样
  assert.deepEqual(await hostSend(qqState, cfg, payload('在吗')), { status: 'sent', messageId: 'm1', error: null, at: null });
  assert.equal(envs[0].segments[0].data.text, '在吗');
  assert.deepEqual(audits[0], { kind: 'outgate', action: 'pass', reasons: [], chars: 2, sample: '在吗' });
  // 降级
  assert.deepEqual(await hostSend(qqState, cfg, payload('在 events.jsonl 里')), { status: 'sent', messageId: 'm1', error: null, at: null });
  assert.equal(envs[1].segments[0].data.text, '在 本地的记录 里');
  assert.deepEqual(audits[1], { kind: 'outgate', action: 'downgrade', reasons: ['state-file'], chars: '在 events.jsonl 里'.length, sample: '在 本地的记录 里' });
  assert.ok(!JSON.stringify(envs).includes('events.jsonl'));
  // 硬禁：不调 sendEnvelope，返回值只有安全原因
  const n = envs.length;
  const secretText = '令牌 ' + SK;
  const blocked = await hostSend(qqState, cfg, payload(secretText));
  assert.deepEqual(blocked, { ok: false, why: 'outgate-blocked', reasons: ['api-key'] });
  assert.equal(envs.length, n);
  assert.ok(!JSON.stringify(blocked).includes(SK));
  assert.deepEqual(audits.at(-1), { kind: 'outgate', action: 'block', reasons: ['api-key'], chars: secretText.length, sample: '' });
  assert.ok(!JSON.stringify(audits).includes(SK));
  // 旧错误语义保持
  assert.deepEqual(await hostSend({ client: null }, cfg, payload('x')), { ok: false, why: 'no-transport' });
  assert.deepEqual(await hostSend(qqState, cfg, payload('令牌 ' + SK, { audience: { kind: 'nope', id: '1' } })), { ok: false, why: 'bad-target' });
  assert.deepEqual(await hostSend(qqState, cfg, payload('   ')), { ok: false, why: 'empty' });
  assert.deepEqual(await hostSend({ accountId: '999', client: { async sendEnvelope() { return { ok: true }; } } }, cfg, payload('x')), { ok: false, why: 'send-failed' });
  assert.deepEqual(await hostSend({ accountId: '999', client: { async sendEnvelope() { throw new Error('ws down'); } } }, cfg, payload('x')), { ok: false, why: 'send-failed' });
  // 审计回调抛错（同步/异步）不影响发送结果
  const envs2 = [];
  const qqState2 = { accountId: '999', client: { async sendEnvelope(env) { envs2.push(env); return { ok: true, result: { status: 'sent', messageId: 'm2' } }; } } };
  assert.deepEqual(await hostSend(qqState2, { ownerId: '1001', onOutboundAudit() { throw new Error('boom'); } }, payload('照发')), { status: 'sent', messageId: 'm2' });
  assert.deepEqual(await hostSend(qqState2, { ownerId: '1001', onOutboundAudit: async () => { throw new Error('boom'); } }, payload('照发2')), { status: 'sent', messageId: 'm2' });
  assert.equal(envs2.length, 2);
  await new Promise((r) => setImmediate(r));
});

test('A1 plugin 接线：config.promptFragments / onOutboundAudit 经 toolDeps 传给 perch_say；perch_say 外发前过闸', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'c232-plugin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = [];
  const audits = [];
  const calls = [];
  const off = () => {};
  const tools = { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } };
  const ctx = { webServer: { register() { return off; } }, tools, effect(fn) { return fn(); } };
  const frag = '规则片段甲乙丙';
  const cfg = {
    ledgerFile: join(dir, 'ledger.jsonl'), indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '1001',
    activeConversation: { audience: { kind: 'group', id: '9' } },
    promptFragments: [frag],
    onOutboundAudit: (a) => audits.push(a),
    send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; },
  };
  apply(ctx, cfg);
  const say = registered.find((x) => x.name === 'perch_say');
  assert.ok(say, 'perch_say 已注册');
  const r1 = await say.execute({ to: 'owner', text: '你好 规则片段甲乙丙 再见' }, { callId: 'c1' });
  assert.deepEqual(r1, { ok: true, outcome: 'delivered' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, '你好 […] 再见');
  assert.ok(audits.length >= 1);
  assert.equal(audits[0].action, 'pass');
  assert.equal(audits[0].sample, '你好 […] 再见');
  assert.ok(!JSON.stringify(audits).includes(frag));
  const r2 = await say.execute({ to: 'owner', text: '令牌 ' + SK }, { callId: 'c2' });
  assert.deepEqual(r2, { ok: false, why: 'blocked-outgate', reasons: ['api-key'] });
  assert.equal(calls.length, 1, 'blocked 不调用 config.send');
  assert.ok(!JSON.stringify(r2).includes(SK));
  const evs = readEvents(cfg.ledgerFile);
  assert.ok(!JSON.stringify(evs).includes(frag) && !JSON.stringify(evs).includes(SK));
  const sup = evs.find((e) => e.type === 'speech-suppressed' && e.tags.includes('outgate'));
  assert.ok(sup && sup.body === '（已隐去）' && sup.tags.includes('api-key'));
});
