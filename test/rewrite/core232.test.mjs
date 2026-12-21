import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyOutput, HARD_RULES, SOFT_RULES } from '../../src/outgate.js';
import { perchSay, readIdemIndex, SAY_TOOL_WHY, guardOutgoingText, reportOutboundAudit } from '../../src/toolsay.js';
import { readEvents } from '../../src/snapshot.js';
import { idemEntriesFromLedger } from '../../src/ledgerstore.js';
import { apply, hostSend } from '../../plugin/index.js';

const NOW = '2026-12-20T10:00:00Z';
const FOCUS = { audience: { kind: 'group', id: 'g0' } };
const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
const SK = 'sk-' + 'abc123456789';
const FRAG = '规则片段甲乙丙';
const HIDDEN = '（已隐去）';
const AUDIT_KEYS = ['action', 'chars', 'kind', 'reasons', 'sample'];
const BOOM = 'fragments-boom';

function mk(t, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'c232-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ev.jsonl'), indexFile = join(dir, 'idem.jsonl'), calls = [], audits = [];
  let acq = 0, rel = 0;
  const deps = { file, indexFile, toolUseId: 'tu1', now: () => new Date(NOW), send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN }, token: { acquire: () => { acq += 1; return true; }, release: () => { rel += 1; }, consume: () => {} }, onOutboundAudit: (a) => audits.push(a), ...over };
  return { file, indexFile, calls, audits, deps, acq: () => acq, rel: () => rel, evs: () => readEvents(file), idx: () => readIdemIndex(indexFile) };
}
const say = (deps, text, extra = {}) => perchSay({ text, to: 'owner', ...extra }, deps);
const pay = (text, extra = {}) => ({ audience: { kind: 'owner', id: null }, text, ...extra });
function host(cfg = {}) {
  const envs = [], audits = [];
  const qqState = { accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1' } }; } } };
  return { envs, audits, qqState, cfg: { ownerId: '1001', onOutboundAudit: (a) => audits.push(a), ...cfg } };
}

test('A1 硬禁 8 类 + 机制名：perchSay 主/留话与 hostSend 全 block、不发送、不落原文', async (t) => {
  const COOKIE = 'coo' + 'kie: sid=abcdef123456';
  const TOKEN = 'eyJhbGciOiJIUzI1NiJ9';
  const cases = [
    ['cookie', COOKIE, 'abcdef123456'],
    ['api-key', '令牌 ' + SK + ' 完', SK],
    ['bearer', '头 Authorization: ' + 'Bea' + 'rer ' + TOKEN, TOKEN],
    ['lan-ip', '服务器 192.168.1.10:8080', '192.168.1.10:8080'],
    ['phone', '电话 13800138000', '13800138000'],
    ['email', '邮箱 ' + 'user' + '@' + 'example.com', 'user@example.com'],
    ['id-card', '证件 110101199003077777', '110101199003077777'],
    ['bank-card', '卡 6222021234567890123', '6222021234567890123'],
    ['mechanism-name', '用 plugin_manager 装', 'plugin_manager'],
  ];
  for (const r of HARD_RULES) assert.ok(cases.some((c) => c[0] === r.id), r.id);
  assert.ok(SAY_TOOL_WHY.includes('blocked-outgate'));
  for (const [id, text, secret] of cases) {
    assert.ok(classifyOutput(text).reasons.includes(id), id);
    const want = { kind: 'outgate', action: 'block', reasons: classifyOutput(text).reasons, chars: text.length, sample: '' };
    const active = mk(t, { activeConversation: FOCUS }), lv = mk(t);
    for (const [h, label] of [[active, '主'], [lv, '留话']]) {
      const r = await say(h.deps, text);
      assert.deepEqual(r, { ok: false, why: 'blocked-outgate', reasons: want.reasons }, id + label);
      assert.ok(!JSON.stringify(r).includes(secret), id + label + ' 返回值');
      assert.equal(h.calls.length, 0); assert.equal(h.acq(), 0); assert.equal(h.rel(), 0); assert.equal(h.idx().length, 0);
      const evs = h.evs();
      assert.equal(evs.length, 1); assert.equal(evs[0].type, 'speech-suppressed'); assert.equal(evs[0].id, 'tu1:outgate');
      assert.equal(evs[0].body, HIDDEN); assert.ok(evs[0].tags.includes('outgate') && evs[0].tags.includes(id));
      assert.ok(!JSON.stringify(evs).includes(secret), id + label + ' 账本');
      assert.deepEqual(h.audits, [want]); assert.deepEqual(Object.keys(h.audits[0]).sort(), AUDIT_KEYS);
      assert.ok(!JSON.stringify(h.audits).includes(secret), id + label + ' 审计');
    }
    const m = host();
    const rh = await hostSend(m.qqState, m.cfg, pay(text));
    assert.deepEqual(rh, { ok: false, why: 'outgate-blocked', reasons: want.reasons }, id + ' host');
    assert.ok(!JSON.stringify(rh).includes(secret));
    assert.equal(m.envs.length, 0); assert.deepEqual(m.audits, [want]);
    assert.ok(!JSON.stringify(m.audits).includes(secret));
  }
});

test('A1 降级：SOFT abs-path/state-file + internal-name 替换后发送/记账/审计（perchSay 主/留话 + hostSend）', async (t) => {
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
    assert.equal(pre.action, 'downgrade', original); assert.ok(pre.reasons.includes(id)); assert.equal(pre.text, expected);
    const want = { kind: 'outgate', action: 'downgrade', reasons: pre.reasons, chars: original.length, sample: expected.slice(0, 40) };
    const h = mk(t, { activeConversation: FOCUS });
    assert.deepEqual(await say(h.deps, original), { ok: true, outcome: 'delivered' });
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].text, expected);
    const ev = h.evs();
    assert.deepEqual(ev.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
    assert.equal(ev[0].body, expected); assert.equal(ev[1].body, expected);
    assert.equal(ev[0].tags.includes('outgate'), false);
    assert.ok(!JSON.stringify(ev).includes(raw), id + ' 账本'); assert.deepEqual(h.audits, [want]);
    assert.ok(!String(h.audits[0].sample).includes(raw) && !JSON.stringify(h.audits[0].reasons).includes(raw));
    const lv = mk(t);
    assert.deepEqual(await say(lv.deps, original), { ok: true, queued: true, intentId: 'tu1:intent' });
    const le = lv.evs();
    assert.equal(le.length, 1); assert.equal(le[0].body, expected); assert.deepEqual(le[0].tags, ['leave', 'to:owner', 'no-active-conversation']);
    assert.ok(!JSON.stringify(le).includes(raw)); assert.deepEqual(lv.audits, [want]);
    const m = host();
    assert.deepEqual(await hostSend(m.qqState, m.cfg, pay(original)), { status: 'sent', messageId: 'm1' });
    assert.equal(m.envs[0].segments[0].data.text, expected); assert.ok(!JSON.stringify(m.envs).includes(raw));
    assert.deepEqual(m.audits, [want]); assert.ok(!String(m.audits[0].sample).includes(raw) && !JSON.stringify(m.audits[0].reasons).includes(raw));
  }
});

test('A1 回声打码：只按调用方传入片段逐字打码，再发送/记账/审计；perchSay 主/留话与 hostSend 都覆盖', async (t) => {
  const orig = '你好 ' + FRAG + ' 再见', exp = '你好 […] 再见';
  assert.equal(classifyOutput(orig).action, 'pass');
  const want = { kind: 'outgate', action: 'pass', reasons: [], chars: orig.length, sample: exp };
  const h = mk(t, { activeConversation: FOCUS, promptFragments: [FRAG] });
  assert.deepEqual(await say(h.deps, orig), { ok: true, outcome: 'delivered' });
  assert.equal(h.calls[0].text, exp);
  const he = h.evs(); assert.equal(he[0].body, exp); assert.equal(he[1].body, exp);
  assert.ok(!JSON.stringify(he).includes(FRAG)); assert.deepEqual(h.audits, [want]); assert.ok(!JSON.stringify(h.audits).includes(FRAG));
  const plain = mk(t, { activeConversation: FOCUS });
  assert.deepEqual(await say(plain.deps, orig), { ok: true, outcome: 'delivered' });
  assert.equal(plain.calls[0].text, orig); assert.equal(plain.evs()[0].body, orig); assert.equal(plain.audits[0].sample, orig);
  const other = mk(t, { activeConversation: FOCUS, promptFragments: ['完全不相干的片段辛'] });
  assert.deepEqual(await say(other.deps, orig), { ok: true, outcome: 'delivered' }); assert.equal(other.calls[0].text, orig);
  const nonArr = mk(t, { activeConversation: FOCUS, promptFragments: FRAG });
  assert.deepEqual(await say(nonArr.deps, orig), { ok: true, outcome: 'delivered' }); assert.equal(nonArr.calls[0].text, orig);
  const mixed = mk(t, { activeConversation: FOCUS, promptFragments: [null, 123, '', 'abc', FRAG] });
  assert.deepEqual(await say(mixed.deps, `${FRAG} 和 ${FRAG}`), { ok: true, outcome: 'delivered' }); assert.equal(mixed.calls[0].text, '[…] 和 […]');
  const lv = mk(t, { promptFragments: [FRAG] });
  assert.deepEqual(await say(lv.deps, orig), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.equal(lv.evs()[0].body, exp); assert.ok(!JSON.stringify(lv.evs()).includes(FRAG)); assert.equal(lv.audits[0].sample, exp);
  for (const field of ['promptFragments', 'echoFragments']) {
    const m = host();
    assert.deepEqual(await hostSend(m.qqState, m.cfg, pay(orig, { [field]: [FRAG] })), { status: 'sent', messageId: 'm1' });
    assert.equal(m.envs[0].segments[0].data.text, exp, field); assert.ok(!JSON.stringify(m.envs).includes(FRAG));
    assert.deepEqual(m.audits, [want], field); assert.ok(!JSON.stringify(m.audits).includes(FRAG));
  }
  const m2 = host();
  await hostSend(m2.qqState, m2.cfg, pay(orig, { promptFragments: 'not-array' })); assert.equal(m2.envs[0].segments[0].data.text, orig);
});

test('A1 降级+回声顺序：先软替换再打码，审计 action 保留降级/样本为打码后文本', () => {
  const orig = '看 C:\\Users\\me\\notes.txt ' + FRAG + ' 收', exp = '看 本地的路径 […] 收';
  const opts = Object.freeze({ fragments: Object.freeze([FRAG]) });
  const g = guardOutgoingText(orig, opts);
  assert.equal(g.blocked, false); assert.equal(g.action, 'downgrade'); assert.deepEqual(g.reasons, ['abs-path']); assert.equal(g.text, exp);
  assert.equal(g.echo.stripped, FRAG.length); assert.equal(g.echo.used, FRAG.length);
  assert.deepEqual(g.audit, { kind: 'outgate', action: 'downgrade', reasons: ['abs-path'], chars: orig.length, sample: exp });
  assert.ok(!JSON.stringify(g).includes('C:\\Users') && !JSON.stringify(g).includes(FRAG)); assert.deepEqual(opts.fragments, [FRAG]);
});

test('A1 guardOutgoingText 纯函数与失败关闭：不回显原文、sample 脱敏', () => {
  const g0 = guardOutgoingText('今天天气不错', { fragments: [] });
  assert.equal(g0.blocked, false); assert.equal(g0.text, '今天天气不错'); assert.deepEqual(g0.echo, { stripped: 0, used: 0 });
  assert.deepEqual(g0.audit, { kind: 'outgate', action: 'pass', reasons: [], chars: '今天天气不错'.length, sample: '今天天气不错' });
  const hs = guardOutgoingText('令牌 ' + SK + ' 完');
  assert.equal(hs.blocked, true); assert.deepEqual(hs.reasons, ['api-key']); assert.equal(hs.text, ''); assert.equal(hs.audit.sample, '');
  assert.ok(!JSON.stringify(hs).includes(SK));
  for (const bad of [undefined, null, 42, {}, []]) { const r = guardOutgoingText(bad); assert.equal(r.blocked, true); assert.deepEqual(r.reasons, ['not-text']); assert.equal(r.text, ''); assert.equal(r.audit.sample, ''); }
  const rp = Proxy.revocable({}, {}); rp.revoke();
  for (const o of [rp.proxy, { get fragments() { throw new Error('boom-secret-detail'); } }]) {
    const r = guardOutgoingText('普通文本 abc', o);
    assert.equal(r.blocked, true); assert.deepEqual(r.reasons, ['internal-error']); assert.equal(r.text, ''); assert.equal(r.audit.action, 'block'); assert.equal(r.audit.sample, '');
    assert.ok(!JSON.stringify(r).includes('普通文本') && !JSON.stringify(r).includes('boom-secret-detail'));
  }
  const a = { kind: 'outgate', action: 'pass', reasons: [], chars: 2, sample: '好' };
  assert.doesNotThrow(() => reportOutboundAudit(() => { throw new Error('observer-down'); }, a));
  assert.doesNotThrow(() => reportOutboundAudit(42, a));
  let seen = null; reportOutboundAudit((x) => { seen = x; }, a); assert.equal(seen, a);
});

test('A1 幂等/去重：blocked 不标 done 不占 token 不重复审计；done 返原结果；24h 去重按脱敏后文本', async (t) => {
  const h = mk(t, { activeConversation: FOCUS }); const badText = '泄露 ' + SK;
  const bad = await say(h.deps, badText);
  assert.deepEqual(bad, { ok: false, why: 'blocked-outgate', reasons: ['api-key'] });
  assert.equal(h.idx().length, 0); assert.equal(h.acq(), 0); assert.equal(h.rel(), 0); assert.equal(h.calls.length, 0); assert.equal(h.evs().length, 1);
  assert.deepEqual(idemEntriesFromLedger(h.evs()), [], '重建不把硬禁当 deferred done');
  assert.deepEqual(await say(h.deps, badText), bad); assert.equal(h.idx().length, 0); assert.equal(h.evs().length, 1); assert.equal(h.calls.length, 0);
  assert.deepEqual(await say(h.deps, '正常说话'), { ok: true, outcome: 'delivered' }); assert.equal(h.calls.length, 1); assert.equal(h.calls[0].text, '正常说话');
  const rb = idemEntriesFromLedger(h.evs()); assert.equal(rb.length, 1); assert.equal(rb[0].toolUseId, 'tu1'); assert.equal(rb[0].outcome, 'delivered');
  assert.deepEqual(await say(h.deps, '正常说话'), { ok: true, outcome: 'delivered' }); assert.equal(h.calls.length, 1);
  assert.equal((await say(h.deps, '换一句')).why, 'bad-args');
  const lv = mk(t); const lb = await say(lv.deps, badText);
  assert.deepEqual(lb, { ok: false, why: 'blocked-outgate', reasons: ['api-key'] }); assert.equal(lv.idx().length, 0); assert.equal(lv.evs().length, 1);
  assert.deepEqual(await say(lv.deps, badText), lb); assert.equal(lv.idx().length, 0); assert.equal(lv.evs().length, 1);
  assert.deepEqual(await say(lv.deps, '留一句'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.deepEqual(await say({ ...lv.deps, activeConversation: FOCUS }, '留一句'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.equal(lv.idx().at(-1).queued, true);
  const d = mk(t, { activeConversation: FOCUS }); const orig = '在 events.jsonl 里';
  assert.deepEqual(await say(d.deps, orig), { ok: true, outcome: 'delivered' }); assert.equal(d.calls[0].text, '在 本地的记录 里');
  const n = d.evs().length, na = d.audits.length;
  assert.deepEqual(await say({ ...d.deps, activeConversation: null }, orig), { ok: true, outcome: 'delivered' });
  assert.equal(d.calls.length, 1); assert.equal(d.evs().length, n); assert.equal(d.audits.length, na, '幂等返回不产生新外发审计');
  const dd = mk(t, { activeConversation: FOCUS });
  assert.deepEqual(await say(dd.deps, orig), { ok: true, outcome: 'delivered' }); assert.equal(dd.calls.length, 1);
  dd.deps.toolUseId = 'tu2';
  assert.deepEqual(await say(dd.deps, orig), { ok: true, outcome: 'deferred_by_policy' }); assert.equal(dd.calls.length, 1);
  const s2 = dd.evs().find((e) => e.id === 'tu2:intent');
  assert.equal(s2.type, 'speech-suppressed'); assert.deepEqual(s2.tags, ['duplicate-24h']); assert.equal(s2.body, '在 本地的记录 里');
  dd.deps.toolUseId = 'tu3';
  assert.deepEqual(await say(dd.deps, '在 state.json 里'), { ok: true, outcome: 'deferred_by_policy' }); assert.equal(dd.calls.length, 1);
  const s3 = dd.evs().find((e) => e.id === 'tu3:intent');
  assert.equal(s3.body, '在 本地的记录 里'); assert.deepEqual(s3.tags, ['duplicate-24h']);
  assert.ok(!JSON.stringify(dd.evs()).includes('events.jsonl') && !JSON.stringify(dd.evs()).includes('state.json'));
});

test('A1 既有抑制顺序/标签不变：token/contact/group 拒绝仍 deferred，入账为脱敏后文本', async (t) => {
  let rel = 0;
  const h1 = mk(t, { activeConversation: FOCUS, token: { acquire: () => false, release: () => { rel += 1; }, consume: () => {} } });
  assert.deepEqual(await say(h1.deps, '在 events.jsonl 里'), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(h1.evs()[0].type, 'speech-suppressed'); assert.deepEqual(h1.evs()[0].tags, ['token']); assert.equal(h1.evs()[0].body, '在 本地的记录 里');
  assert.equal(h1.acq(), 0); assert.equal(rel, 0); assert.equal(h1.calls.length, 0); assert.ok(!JSON.stringify(h1.evs()).includes('events.jsonl'));
  const h2 = mk(t, { activeConversation: FOCUS, contact: { records: [{ kind: 'stop', audience: 'owner', ts: 1, reason: 'block' }] } });
  assert.deepEqual(await say(h2.deps, 'outgate 模块'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(h2.evs()[0].tags, ['contact']); assert.equal(h2.evs()[0].body, '一个内部名称 模块'); assert.equal(h2.rel(), 1); assert.equal(h2.calls.length, 0);
  assert.ok(!JSON.stringify(h2.evs()).includes('outgate'));
  const h3 = mk(t, { groupInput: { ...GIN, whitelisted: false } });
  assert.deepEqual(await perchSay({ text: '看 C:\\Users\\me\\notes.txt', to: 'group', target: 'g0' }, h3.deps), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(h3.evs()[0].tags, ['not-whitelisted']); assert.equal(h3.evs()[0].body, '看 本地的路径'); assert.equal(h3.calls.length, 0);
  assert.ok(!JSON.stringify(h3.evs()).includes('C:\\Users'));
});

test('A1 fragments 读取异常失败关闭：不发送、不写含原文事件、返回安全错误', async (t) => {
  const plain = '普通文本abc';
  const boom = () => { throw new Error(BOOM); };
  const h = mk(t, { activeConversation: FOCUS }); const deps = { ...h.deps }; Object.defineProperty(deps, 'promptFragments', { get: boom });
  const r = await say(deps, plain);
  assert.deepEqual(r, { ok: false, why: 'internal', message: '刚才没处理好，等下再试' });
  assert.equal(h.calls.length, 0); assert.equal(h.evs().length, 0); assert.equal(h.idx().length, 0); assert.equal(h.acq(), 0);
  assert.ok(!JSON.stringify(r).includes(plain) && !JSON.stringify(r).includes(BOOM));
  const lv = mk(t); const ld = { ...lv.deps }; Object.defineProperty(ld, 'promptFragments', { get: boom });
  const rl = await say(ld, plain);
  assert.equal(rl.why, 'internal'); assert.equal(lv.calls.length, 0); assert.equal(lv.evs().length, 0); assert.equal(lv.idx().length, 0); assert.ok(!JSON.stringify(rl).includes(plain));
  const envs = [], hAudits = [];
  const qqState = { accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent' } }; } } };
  const payload = { audience: { kind: 'owner', id: null }, text: plain, get promptFragments() { throw new Error(BOOM); } };
  const rh = await hostSend(qqState, { ownerId: '1001', onOutboundAudit: (a) => hAudits.push(a) }, payload);
  assert.deepEqual(rh, { ok: false, why: 'outgate-blocked', reasons: ['internal-error'] });
  assert.equal(envs.length, 0); assert.equal(hAudits.length, 1); assert.equal(hAudits[0].action, 'block'); assert.equal(hAudits[0].sample, '');
  assert.ok(!JSON.stringify(rh).includes(plain) && !JSON.stringify(rh).includes(BOOM) && !JSON.stringify(hAudits).includes(plain) && !JSON.stringify(hAudits).includes(BOOM));
});

test('A1 hostSend：block 不调 sendEnvelope；downgrade/echo/正常 + 审计；旧返回语义与回调异常', async () => {
  const m = host();
  assert.deepEqual(await hostSend(m.qqState, m.cfg, pay('在吗')), { status: 'sent', messageId: 'm1' });
  assert.equal(m.envs[0].segments[0].data.text, '在吗');
  assert.deepEqual(m.audits[0], { kind: 'outgate', action: 'pass', reasons: [], chars: 2, sample: '在吗' });
  assert.deepEqual(await hostSend(m.qqState, m.cfg, pay('在 events.jsonl 里')), { status: 'sent', messageId: 'm1' });
  assert.equal(m.envs[1].segments[0].data.text, '在 本地的记录 里');
  assert.deepEqual(m.audits[1], { kind: 'outgate', action: 'downgrade', reasons: ['state-file'], chars: '在 events.jsonl 里'.length, sample: '在 本地的记录 里' });
  assert.ok(!JSON.stringify(m.envs).includes('events.jsonl'));
  const n = m.envs.length, secretText = '令牌 ' + SK;
  const blocked = await hostSend(m.qqState, m.cfg, pay(secretText));
  assert.deepEqual(blocked, { ok: false, why: 'outgate-blocked', reasons: ['api-key'] }); assert.equal(m.envs.length, n);
  assert.ok(!JSON.stringify(blocked).includes(SK));
  assert.deepEqual(m.audits.at(-1), { kind: 'outgate', action: 'block', reasons: ['api-key'], chars: secretText.length, sample: '' });
  assert.ok(!JSON.stringify(m.audits).includes(SK));
  assert.deepEqual(await hostSend({ client: null }, m.cfg, pay('x')), { ok: false, why: 'no-transport' });
  assert.deepEqual(await hostSend(m.qqState, m.cfg, pay('令牌 ' + SK, { audience: { kind: 'nope', id: '1' } })), { ok: false, why: 'bad-target' });
  assert.deepEqual(await hostSend(m.qqState, m.cfg, pay('   ')), { ok: false, why: 'empty' });
  assert.deepEqual(await hostSend({ accountId: '999', client: { async sendEnvelope() { return { ok: true }; } } }, m.cfg, pay('x')), { ok: false, why: 'send-failed' });
  assert.deepEqual(await hostSend({ accountId: '999', client: { async sendEnvelope() { throw new Error('ws down'); } } }, m.cfg, pay('x')), { ok: false, why: 'send-failed' });
  const envs2 = [];
  const q2 = { accountId: '999', client: { async sendEnvelope(env) { envs2.push(env); return { ok: true, result: { status: 'sent', messageId: 'm2' } }; } } };
  assert.deepEqual(await hostSend(q2, { ownerId: '1001', onOutboundAudit() { throw new Error('boom'); } }, pay('照发')), { status: 'sent', messageId: 'm2' });
  assert.deepEqual(await hostSend(q2, { ownerId: '1001', onOutboundAudit: async () => { throw new Error('boom'); } }, pay('照发2')), { status: 'sent', messageId: 'm2' });
  assert.equal(envs2.length, 2); await new Promise((r) => setImmediate(r));
});

test('A1 plugin 接线：config.promptFragments / onOutboundAudit 经 toolDeps 到 perch_say', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'c232-plugin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = [], audits = [], calls = [], off = () => {};
  const tools = { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } };
  const ctx = { webServer: { register() { return off; } }, tools, effect(fn) { return fn(); } };
  const cfg = { ledgerFile: join(dir, 'ledger.jsonl'), indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '1001', activeConversation: { audience: { kind: 'group', id: '9' } }, promptFragments: [FRAG], onOutboundAudit: (a) => audits.push(a), send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; } };
  apply(ctx, cfg);
  const tool = registered.find((x) => x.name === 'perch_say'); assert.ok(tool);
  assert.deepEqual(await tool.execute({ to: 'owner', text: '你好 ' + FRAG + ' 再见' }, { callId: 'c1' }), { ok: true, outcome: 'delivered' });
  assert.equal(calls.length, 1); assert.equal(calls[0].text, '你好 […] 再见');
  assert.ok(audits.length >= 1); assert.equal(audits[0].action, 'pass'); assert.equal(audits[0].sample, '你好 […] 再见'); assert.ok(!JSON.stringify(audits).includes(FRAG));
  const r2 = await tool.execute({ to: 'owner', text: '令牌 ' + SK }, { callId: 'c2' });
  assert.deepEqual(r2, { ok: false, why: 'blocked-outgate', reasons: ['api-key'] }); assert.equal(calls.length, 1); assert.ok(!JSON.stringify(r2).includes(SK));
  const evs = readEvents(cfg.ledgerFile);
  assert.ok(!JSON.stringify(evs).includes(FRAG) && !JSON.stringify(evs).includes(SK));
  const sup = evs.find((e) => e.type === 'speech-suppressed' && e.tags.includes('outgate'));
  assert.ok(sup && sup.body === HIDDEN && sup.tags.includes('api-key'));
});
