// core-235 G2（A4）：G0 strangerPrivate 按 settingsschema 归一 + A4 运行时接线（启动 interrupted 补写 / apply→perch_say→deliveryflow/ownturn）
// + B7 挂账边界。全部合成假号/假文本/临时账本/临时设置，不连 QQ、不触模型、不真发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, qqInboundPolicy, createQqInboundHandler, recoverInterruptedWakes } from '../../plugin/index.js';
import { inbound } from '../../src/qqadapter.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { validateEvent } from '../../src/event.js';
import { wakeOpportunityEvent, wakeOutcomeEvent } from '../../src/schedulehost.js';

const SELF = '100000001', OWNER = '900000001', OTHER = '900000002', SIS = '900000003', G = '800000001';
const TIME = 1790000000;
const off = () => {};
const tmp = (t, tag = 'g2') => { const d = mkdtempSync(join(tmpdir(), `perch-c235-${tag}-`)); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const evOf = (raw) => { const r = inbound(raw); assert.equal(r.ok, true); return r.event; };
const rawPrivate = (id) => evOf({ post_type: 'message', message_type: 'private', self_id: SELF, user_id: OTHER, message_id: id, time: TIME, message: [{ type: 'text', data: { text: '合成陌生私聊' } }] });

test('① G0 裁决：strangerPrivate 按 schema 归一（G09 起缺省/undefined/坏值→false，显式 true 才放行陌生私聊）；结构坏/坏 JSON/缺失/读异常→drop；其它映射不变；入站行为', (t) => {
  // 内存 config.settings 路径
  assert.equal(qqInboundPolicy({ settings: { speech: {} } }).allowStrangerPrivate, false);
  assert.equal(qqInboundPolicy({ settings: { speech: { strangerPrivate: undefined } } }).allowStrangerPrivate, false);
  assert.equal(qqInboundPolicy({ settings: { speech: { strangerPrivate: false } } }).allowStrangerPrivate, false);
  assert.equal(qqInboundPolicy({ settings: { speech: { strangerPrivate: true } } }).allowStrangerPrivate, true);
  assert.equal(qqInboundPolicy({ settings: { speech: { strangerPrivate: 'broken' } } }).allowStrangerPrivate, false, '坏值按 settingsschema 回落默认 false');
  assert.equal(qqInboundPolicy({ settings: {} }).allowStrangerPrivate, false, 'settings 存在、speech 缺省 → schema 默认关闭陌生私聊');
  assert.equal(qqInboundPolicy({}).allowStrangerPrivate, undefined, '没有任何 settings 来源 → 不放大');
  assert.equal(qqInboundPolicy({ settings: { speech: null } }).allowStrangerPrivate, undefined, 'speech 结构坏 → drop');
  const keep = qqInboundPolicy({ settings: { speech: { groupWhitelist: [G], groupLevels: { [G]: 'quiet' }, sisterIds: [SIS] } } });
  assert.deepEqual(keep.groupAccess, { [G]: { access: 'mention-only', level: 'quiet' } }, '群映射不变');
  assert.deepEqual(keep.sisterIds, [SIS], '姐妹映射不变');
  assert.equal(keep.allowStrangerPrivate, false);
  // settingsRoot 落盘路径
  const root = join(tmp(t), 'root'); mkdirSync(root);
  const file = join(root, 'config.json');
  const pol = (text) => { writeFileSync(file, text, 'utf8'); return qqInboundPolicy({ settingsRoot: root }); };
  assert.equal(pol('{"speech":{}}').allowStrangerPrivate, false, '落盘 speech 缺省 → false');
  assert.equal(pol('{"speech":{"strangerPrivate":false}}').allowStrangerPrivate, false, '显式 false → drop');
  assert.equal(pol('{"speech":{"strangerPrivate":true}}').allowStrangerPrivate, true);
  assert.equal(pol('{}').allowStrangerPrivate, false, 'settings 存在、speech 整个缺省 → schema 默认 false');
  assert.equal(pol('{"speech":null}').allowStrangerPrivate, undefined, 'speech 结构坏 → drop');
  assert.equal(pol('{"speech":').allowStrangerPrivate, undefined, '坏 JSON → drop');
  assert.equal(pol('[]').allowStrangerPrivate, undefined, '非对象配置 → drop');
  rmSync(file);
  assert.equal(qqInboundPolicy({ settingsRoot: root }).allowStrangerPrivate, undefined, '文件缺失 → drop');
  assert.equal(qqInboundPolicy({ settingsRoot: root, fsImpl: { readFileSync() { throw new Error('EACCES'); } } }).allowStrangerPrivate, undefined, '读异常 → drop');
  // 入站行为（合成假号）
  const mk = (extra) => { const d = tmp(t); const cfg = { ledgerFile: join(d, 'events.jsonl'), ownerId: OWNER, ...extra }; return { cfg, on: createQqInboundHandler(cfg, { accountId: SELF, client: null }) }; };
  const yes = mk({ settings: { speech: {} } }); yes.on(rawPrivate('p-open')); assert.equal(existsSync(yes.cfg.ledgerFile), false, '缺省 false：完全不认识的陌生私聊 drop 不落账');
  const undef = mk({ settings: { speech: { strangerPrivate: undefined } } }); undef.on(rawPrivate('p-undef')); assert.equal(existsSync(undef.cfg.ledgerFile), false, 'undefined 同样 drop');
  const no = mk({ settings: { speech: { strangerPrivate: false } } }); no.on(rawPrivate('p-no')); assert.equal(existsSync(no.cfg.ledgerFile), false, '显式 false drop');
  const open = mk({ settings: { speech: { strangerPrivate: true } } }); open.on(rawPrivate('p-yes')); assert.equal(readEvents(open.cfg.ledgerFile).length, 1, '显式 true 放行陌生私聊');
  const d2 = tmp(t), r2 = join(d2, 'root'); mkdirSync(r2); const f2 = join(r2, 'config.json');
  writeFileSync(f2, '{"speech":{}}', 'utf8');
  const cf = { ledgerFile: join(d2, 'open.jsonl'), ownerId: OWNER, settingsRoot: r2 };
  createQqInboundHandler(cf, { accountId: SELF, client: null })(rawPrivate('p-file-open'));
  assert.equal(existsSync(cf.ledgerFile), false, '落盘缺省 false → drop 不落账');
  writeFileSync(f2, '{"speech":{"strangerPrivate":true}}', 'utf8');
  const cfOpen = { ledgerFile: join(d2, 'open2.jsonl'), ownerId: OWNER, settingsRoot: r2 };
  createQqInboundHandler(cfOpen, { accountId: SELF, client: null })(rawPrivate('p-file-yes'));
  assert.equal(readEvents(cfOpen.ledgerFile).length, 1, '落盘显式 true → 放行');
  writeFileSync(f2, '{bad', 'utf8');
  const cb = { ledgerFile: join(d2, 'bad.jsonl'), ownerId: OWNER, settingsRoot: r2 };
  createQqInboundHandler(cb, { accountId: SELF, client: null })(rawPrivate('p-file-bad'));
  assert.equal(existsSync(cb.ledgerFile), false, '坏 JSON → 陌生私聊 drop');
});

test('② apply 启动补写 interrupted：真实挂载路径调用 schedulehost.interruptedClaims；幂等、跨实例不动、已有 outcome 不重写、坏账本不抛', (t) => {
  const dir = tmp(t), file = join(dir, 'events.jsonl'), ledger = openLedger({ file });
  const day = '2026-12-20', ts = '2026-12-20T03:00:00.000Z', inst = 'inst-a';
  const a = wakeOpportunityEvent({ date: day, index: 0, instanceId: inst, ts });
  const b = wakeOpportunityEvent({ date: day, index: 1, instanceId: 'inst-b', ts });
  const c = wakeOpportunityEvent({ date: day, index: 2, instanceId: inst, ts });
  const d = wakeOpportunityEvent({ date: '2026-12-19', index: 0, instanceId: inst, ts: '2026-12-19T03:00:00.000Z' });
  const done = wakeOutcomeEvent({ claimId: c.id, outcome: 'ok', ts });
  for (const e of [a, b, c, d, done]) { assert.ok(validateEvent(e).ok); ledger.append(e); }
  const ctx = { webServer: { register() { return off; } }, effect(fn) { return fn(); } };
  assert.doesNotThrow(() => apply(ctx, { ledgerFile: file, instanceId: inst }));
  const outs = () => readEvents(file).filter((e) => e.type === 'wake-outcome');
  const o1 = outs().filter((e) => e.tags.includes('outcome:interrupted'));
  assert.deepEqual(outs().map((e) => e.id).sort(), [`${a.id}:outcome`, `${c.id}:outcome`, `${d.id}:outcome`].sort(), '只补本实例两天里未了结的领取（已有 ok 保留）');
  assert.deepEqual(o1.map((e) => e.id).sort(), [`${a.id}:outcome`, `${d.id}:outcome`].sort(), '补写两条 interrupted');
  assert.equal(o1.length, 2);
  for (const e of o1) {
    assert.ok(validateEvent(e).ok);
    assert.equal(e.body, 'wake-outcome interrupted');
    assert.deepEqual(e.refs, [e.id.slice(0, -8)]);
    assert.deepEqual(e.tags, ['outcome:interrupted']);
  }
  assert.equal(o1.find((e) => e.id === `${a.id}:outcome`).ts, a.ts, 'ts 缺省用 claim 自己的 ts');
  const all = readEvents(file);
  assert.equal(all.some((e) => e.id === `${b.id}:outcome`), false, '别的实例的领取不动');
  assert.equal(all.find((e) => e.id === `${c.id}:outcome`).tags.includes('outcome:ok'), true, '已有 outcome 不重写');
  assert.equal(recoverInterruptedWakes({ ledgerFile: file, instanceId: inst }), 0, '再跑幂等补 0 条');
  assert.equal(outs().length, 3);
  assert.equal(recoverInterruptedWakes({ ledgerFile: file }), 0, '无 instanceId 不写');
  const bad = join(dir, 'bad.jsonl'); writeFileSync(bad, '{"half":', 'utf8');
  assert.doesNotThrow(() => apply(ctx, { ledgerFile: bad, instanceId: inst }));
  assert.equal(readFileSync(bad, 'utf8'), '{"half":', '坏账本原样不动');
  assert.doesNotThrow(() => recoverInterruptedWakes({ ledgerFile: join(dir, 'no-such-dir', 'x.jsonl'), instanceId: inst }));
  assert.equal(recoverInterruptedWakes(null), 0);
});

// apply 挂载取注册的 perch_say（core235-outbound 同款最小 ctx）；send 为注入假发送，仅记录调用，不联网。
function mountSay(t, cfg = {}) {
  const dir = tmp(t, 'say'), registered = [], calls = [];
  const ctx = { webServer: { register() { return off; } }, tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } }, effect(fn) { return fn(); } };
  const full = { ledgerFile: join(dir, 'events.jsonl'), indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: OWNER,
    activeConversation: { audience: { kind: 'group', id: 'focus' } }, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, ...cfg };
  apply(ctx, full);
  const say = registered.find((x) => x.name === 'perch_say');
  assert.ok(say, 'perch_say 已注册');
  return { say, calls, cfg: full };
}
const suppressedOf = (h, id) => { const e = readEvents(h.cfg.ledgerFile).find((x) => x.id === `${id}:intent`); assert.ok(e, '有 suppressed 记录'); return e; };
const GIN = Object.freeze({ whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false });

test('③ deliveryflow toolDeps 直通（apply→perch_say）：config.groupInput/groupPolicy/policy/speech 原样交给 planDelivery；缺省仍 deferred；owner own-turn 走 ownturn.ownTurnDelivery', async (t) => {
  // 群：缺省无 groupInput → bad-input deferred（既有缺口未硬造）
  const g0 = mountSay(t);
  assert.deepEqual(await g0.say.execute({ to: 'group', target: 'g0', text: '群里先不冒泡' }, { callId: 'g-def' }), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(g0.calls.length, 0); assert.deepEqual(suppressedOf(g0, 'g-def').tags, ['bad-input']);
  // 群：config.groupInput 直通 → 七条全过放行一次；whitelisted:false 被挡
  const g1 = mountSay(t, { groupInput: { ...GIN }, groupPolicy: { groupCooldownMin: 10 } });
  assert.deepEqual(await g1.say.execute({ to: 'group', target: 'g0', text: '群里冒个泡' }, { callId: 'g-ok' }), { ok: true, outcome: 'delivered' });
  assert.equal(g1.calls.length, 1); assert.equal(g1.calls[0].to, 'group'); assert.equal(g1.calls[0].text, '群里冒个泡');
  const g2 = mountSay(t, { groupInput: { ...GIN, whitelisted: false } });
  assert.deepEqual(await g2.say.execute({ to: 'group', target: 'g0', text: '白名单外不冒泡' }, { callId: 'g-no' }), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(g2.calls.length, 0); assert.deepEqual(suppressedOf(g2, 'g-no').tags, ['not-whitelisted']);
  // person：缺 policy → 熟人开关默认关 deferred；config.policy + config.speech 直通 → 放行
  const p0 = mountSay(t, { speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 } });
  assert.deepEqual(await p0.say.execute({ to: 'person', target: OTHER, text: '没开熟人开关' }, { callId: 'p-def' }), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(p0.calls.length, 0); assert.deepEqual(suppressedOf(p0, 'p-def').tags, ['switch-off']);
  const p1 = mountSay(t, { policy: { acquaintanceEnabled: true }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 } });
  assert.deepEqual(await p1.say.execute({ to: 'person', target: OTHER, text: '给熟人的合成话' }, { callId: 'p-ok' }), { ok: true, outcome: 'delivered' });
  assert.equal(p1.calls.length, 1); assert.equal(p1.calls[0].to, 'person'); assert.equal(p1.calls[0].target, OTHER);
  // owner own-turn（activeConversation 是群，to=owner 走 planDelivery own-turn → ownturn.ownTurnDelivery → leaveVerdict）
  const o1 = mountSay(t, { policy: { ownerCooldownMin: 30 }, speech: { sentThisRound: 0, sinceLastContactMin: 5, hour: 10 } });
  assert.deepEqual(await o1.say.execute({ to: 'owner', text: '冷却里的一句合成话' }, { callId: 'o-cd' }), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(o1.calls.length, 0); assert.deepEqual(suppressedOf(o1, 'o-cd').tags, ['cooldown']);
  const o2 = mountSay(t, { policy: { ownerCooldownMin: 30 }, speech: { sentThisRound: 0, sinceLastContactMin: 30, hour: 10 } });
  assert.deepEqual(await o2.say.execute({ to: 'owner', text: '到点说的合成话' }, { callId: 'o-ok' }), { ok: true, outcome: 'delivered' });
  assert.equal(o2.calls.length, 1); assert.equal(o2.calls[0].to, 'owner'); assert.equal(o2.calls[0].text, '到点说的合成话');
});

// B7 挂账清单（评估结论，不硬造接口）：
// - 2026-12-20 不可达模块审计：旧出站编排 outboundchain（与 toolsay 重复）与旧叫醒消息构造 wake（由 ownturn 取代）已清理退役。
// - A15 已收口：schedulehost 的 planDay/tickWake/preFollowupRecheck/selectContextForClaim/settleWorldScreen 与 scheduler 排期经
//   wakeruntime 在 mount 里挂成 60s tick（createWakeRuntime + setInterval；清理并进既有 disposer：clearInterval + wake.stop）。
//   行为断言见 a15-mount.test.mjs；createUserMessage 拿不到时 runtime 自己 skip host-unavailable，plugin 不直接调 agent.followup。
test('④ A15 挂载边界：createWakeRuntime 与 60s timer 已接且清理齐；plugin 不直调宿主 followup；旧出站编排不进 plugin；依赖三字段仍空', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const k of ['dependencies', 'peerDependencies', 'devDependencies']) assert.deepEqual(pkg[k], {}, k);
  const idx = readFileSync(new URL('../../plugin/index.js', import.meta.url), 'utf8');
  assert.ok(idx.includes('createWakeRuntime('), '叫醒运行时已挂进 mount');
  assert.ok(/setInterval\s*\(\s*\(\)\s*=>\s*\{\s*void wake\.tick\(\);\s*\},\s*TICK_INTERVAL_MS\s*\)/.test(idx), '真实 60s tick 调 wake.tick()');
  assert.ok(/\bclearInterval\s*\(\s*wakeTimer\s*\)/.test(idx), 'dispose 清 timer');
  assert.ok(/\bwake\.stop\s*\(\s*\)/.test(idx), 'dispose 停 runtime');
  assert.equal(/\.followup\s*\(/.test(idx), false, 'plugin 不直调宿主 agent.followup（只经 wakeruntime 注入的 agent）');
  assert.equal(idx.includes('outboundchain'), false, '旧出站编排（已退役）不进 plugin');
  // harden-th：wake.js 已删，但防回流口径与原断言一致（显式禁止静态导回已退役的叫醒构造模块）。
  assert.equal(idx.includes("from '../src/wake.js'") || idx.includes("from '../src/outboundchain.js'"), false, 'wake/outboundchain（已退役）不进 plugin');
  assert.ok(idx.includes('interruptedClaims(') && idx.includes('recoverInterruptedWakes('), 'schedulehost 启动补写已接');
});
