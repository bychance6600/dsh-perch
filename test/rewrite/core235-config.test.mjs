// core-235 G0（A10）：设置页 speech → QQ 入站策略映射（群白名单/level/姐妹/陌生私聊安全默认）；合成号、假事件、临时账本。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQqInboundHandler, qqInboundPolicy, speechPolicyFromSettings } from '../../plugin/index.js';
import { inbound } from '../../src/qqadapter.js';
import { ingestInbound } from '../../src/inboundflow.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { readEvents } from '../../src/snapshot.js';

const SELF = '100000001', SELF2 = '100000004', OWNER = '900000001', OTHER = '900000002', SIS = '900000003', G = '800000001', G2 = '800000002', G3 = '800000003';
const TIME = 1790000000;
const T = (text) => ({ type: 'text', data: { text } }), AT = (qq) => ({ type: 'at', data: { qq: String(qq) } });
const raw = (o = {}) => ({ post_type: 'message', message_type: 'private', self_id: SELF, user_id: OTHER, message_id: 'm1', time: TIME, message: [T('合成消息')], ...o });
const evOf = (r) => { const x = inbound(r); assert.equal(x.ok, true); return x.event; };
const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-c235-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
function mk(t, extra = {}) {
  const dir = tmp(t), ledgerFile = join(dir, 'ledger.jsonl'), cfg = { ledgerFile, ownerId: OWNER, ...extra };
  return { dir, ledgerFile, cfg, onEvent: createQqInboundHandler(cfg, { accountId: SELF, client: null }) };
}
const on = (m, r) => m.onEvent(evOf(r)), all = (m) => readEvents(m.ledgerFile);

test('① 缺省：无 settings 来源 / settingsRoot 空目录不放大权限——群 drop、陌生私聊 drop、owner 私聊仍落账', (t) => {
  const p = qqInboundPolicy({});
  assert.equal(p.allowStrangerPrivate, undefined); assert.equal(p.sisterIds, undefined); assert.equal(p.groupAccess, undefined); assert.equal(p.ownerId, null);
  const a = mk(t);
  on(a, raw({ message_type: 'group', group_id: G, user_id: OTHER, message_id: 'g-drop' }));
  on(a, raw({ user_id: OTHER, message_id: 'p-drop' }));
  assert.equal(existsSync(a.ledgerFile), false, '缺省群/陌生私聊都不落账');
  on(a, raw({ user_id: OWNER, message_id: 'o-ok' }));
  assert.deepEqual(all(a).map((e) => [e.id, e.source.kind]), [[`in:qq:${SELF}:o-ok`, 'owner']]);
  const b = mk(t, { settingsRoot: tmp(t) }); // 目录里没有 config.json（设置页从没保存过）
  on(b, raw({ user_id: OTHER, message_id: 'p-drop2' })); on(b, raw({ message_type: 'group', group_id: G, user_id: OTHER, message_id: 'g-drop2' }));
  assert.equal(existsSync(b.ledgerFile), false, 'settingsRoot 无 config.json（读不到）→ 安全默认 drop');
});

test('② 设置→策略形状：白名单→groupAccess；groupRandom 开关控制随机搭话（关=全只接点名；开=按每群参与度，缺省/非法回落 balanced）；sisterIds/strangerPrivate 映射；顶层显式优先', () => {
  const speech = { groupWhitelist: [G, G2, G3, ' ', 7], groupRandom: true, groupLevels: { [G]: 'lively', [G2]: 'quiet', [OTHER]: 'lively', [G3]: 'loud' }, sisterIds: [SIS, ''], strangerPrivate: true };
  const p = qqInboundPolicy({ settings: { speech } });
  assert.deepEqual(p.groupAccess, {
    [G]: { access: 'active', level: 'lively' },
    [G2]: { access: 'mention-only', level: 'quiet' },
    [G3]: { access: 'active', level: 'balanced' },
  });
  const closed = qqInboundPolicy({ settings: { speech: { groupWhitelist: [G], groupLevels: { [G]: 'lively' } } } });
  assert.deepEqual(closed.groupAccess, { [G]: { access: 'mention-only', level: 'quiet' } }, '开关默认关闭：即使配了每群参与度也只接点名');
  assert.equal(p.groupAccess[OTHER], undefined, 'groupLevels 不是准入名单');
  assert.deepEqual(p.sisterIds, [SIS]); assert.equal(p.allowStrangerPrivate, true);
  assert.equal(p.groupPolicy, undefined); assert.equal(p.allowedPersons, undefined); assert.equal(p.ownAccountIds, undefined);
  const q = qqInboundPolicy({ settings: { speech }, allowStrangerPrivate: false, sisterIds: [OWNER], groupAccess: { [G2]: 'mention-only' }, allowedPersons: [SIS], ownAccountIds: [SELF2], groupPolicy: { access: 'ignore' } });
  assert.equal(q.allowStrangerPrivate, false); assert.deepEqual(q.sisterIds, [OWNER]); assert.deepEqual(q.groupAccess, { [G2]: 'mention-only' });
  assert.deepEqual(q.allowedPersons, [SIS]); assert.deepEqual(q.ownAccountIds, [SELF2]); assert.deepEqual(q.groupPolicy, { access: 'ignore' });
  const r = qqInboundPolicy({ settings: { speech: { groupWhitelist: [G] } } });
  assert.equal(r.allowStrangerPrivate, false, 'speech 缺 strangerPrivate 字段 → 按 settingsschema 默认 false（G09：完全不认识的陌生私聊不理）');
  assert.deepEqual(r.groupAccess, { [G]: { access: 'mention-only', level: 'quiet' } });
});

test('②b 默认只接点名：白名单群未配参与度时普通消息不叫醒；@ 后同人紧跟一句仍算叫她', (t) => {
  const dir = tmp(t), ledgerFile = join(dir, 'ledger.jsonl');
  const cfg = { ledgerFile, ownerId: OWNER, settings: { speech: { groupWhitelist: [G] } } };
  const wakes = [];
  const onEvent = createQqInboundHandler(cfg, { accountId: SELF, client: null, random: () => 0, onWake: (info) => wakes.push(info.result && info.result.why) });
  onEvent(evOf(raw({ message_type: 'group', group_id: G, user_id: OTHER, message_id: 'plain', message: [T('随便聊聊')] })));
  assert.deepEqual(wakes, [], '没点名不因随机参与叫醒');
  onEvent(evOf(raw({ message_type: 'group', group_id: G, user_id: OTHER, message_id: 'at1', message: [AT(SELF)] })));
  assert.deepEqual(wakes, ['addressed'], '@ 了就叫醒（即使没带正文）');
  onEvent(evOf(raw({ message_type: 'group', group_id: G, user_id: OTHER, message_id: 'fu', time: TIME + 10, message: [T('出来啊~')] })));
  assert.deepEqual(wakes, ['addressed', 'addressed'], '@ 之后同人紧跟的一句仍算叫她');
  const evs = readEvents(ledgerFile).filter((e) => e.type === 'utterance');
  assert.equal(evs.length, 3);
  assert.equal(evs.find((e) => e.id.endsWith(':at1')).tags.includes('addressed:self'), true);
});

test('③ settingsRoot 真落盘 → handler：白名单群 record/wake 都落账、非白名单群与关闭的陌生私聊 drop；保存后同 handler 立即生效；入站的昵称/群名片随 source 落账（B8 core-233）', (t) => {
  const m = mk(t, { settingsRoot: tmp(t) });
  const saved = writeSettingsStore({ root: m.cfg.settingsRoot, patch: { 'speech.groupWhitelist': [G, G2], 'speech.groupLevels': { [G]: 'lively', [G2]: 'quiet' }, 'speech.strangerPrivate': false, 'speech.sisterIds': [SIS] } });
  assert.equal(saved.ok, true);
  const base = { message_type: 'group', group_id: G, user_id: OTHER, sender: { nickname: '合成昵称', card: '合成名片' } };
  on(m, raw({ ...base, message_id: 'g-record' }));
  on(m, raw({ ...base, message_id: 'g-at', message: [AT(SELF), T(' 点名')] }));
  on(m, raw({ ...base, group_id: G2, message_id: 'g2-quiet' }));
  on(m, raw({ ...base, group_id: G3, message_id: 'g3-drop', message: [AT(SELF), T(' 不在白名单')] }));
  on(m, raw({ user_id: OTHER, message_id: 'p-drop' }));
  let evs = all(m);
  assert.deepEqual(evs.map((e) => [e.id, e.audience.kind, e.source.kind]), [
    [`in:qq:${SELF}:g-record`, 'group', 'other'], [`in:qq:${SELF}:g-at`, 'group', 'other'], [`in:qq:${SELF}:g2-quiet`, 'group', 'other'],
  ]);
  for (const e of evs) assert.deepEqual([e.source.nickname, e.source.card], ['合成昵称', '合成名片'], '入站名字随 source 落账，只在 source 里');
  assert.equal(writeSettingsStore({ root: m.cfg.settingsRoot, patch: { 'speech.strangerPrivate': true, 'speech.groupWhitelist': [] } }).ok, true);
  on(m, raw({ user_id: OTHER, message_id: 'p-open' }));
  on(m, raw({ ...base, message_id: 'g-after-clear' }));
  evs = all(m);
  assert.deepEqual(evs.map((e) => e.id), [`in:qq:${SELF}:g-record`, `in:qq:${SELF}:g-at`, `in:qq:${SELF}:g2-quiet`, `in:qq:${SELF}:p-open`]);
  assert.deepEqual(evs[3].source, { kind: 'other', person_id: OTHER });
});

test('G02 真实入站 handler：每条群消息带 roll，lively 可按 0.8 参与度叫醒，roll 不中则只落账', (t) => {
  const dir = tmp(t), ledgerFile = join(dir, 'ledger.jsonl');
  const cfg = { ledgerFile, ownerId: OWNER, settings: { speech: { groupWhitelist: [G], groupRandom: true, groupLevels: { [G]: 'lively' } } } };
  const wakes = []; let roll = 0.1;
  const state = { accountId: SELF, client: null, random: () => roll, onWake: (info) => wakes.push(info.result && info.result.why) };
  const onEvent = createQqInboundHandler(cfg, state);
  onEvent(evOf(raw({ message_type: 'group', group_id: G, user_id: OTHER, message_id: 'gr-g02-hit', message: [T('普通群聊')] })));
  assert.deepEqual(wakes, ['participation'], 'roll=0.1 < lively 0.8 → 主动参与叫醒');
  roll = 0.9;
  onEvent(evOf(raw({ message_type: 'group', group_id: G, user_id: OTHER, message_id: 'gr-g02-miss', message: [T('普通群聊二')] })));
  assert.deepEqual(wakes, ['participation'], 'roll=0.9 不中 → 不叫醒');
  const evs = readEvents(ledgerFile);
  assert.equal(evs.length, 2, '两条普通群消息都落账');
});
test('④ 映射后的 deps 按 inboundflow 规则：群 record/wake、level 参与度、姐妹号 AI 链、陌生私聊仅 true 才 wake', () => {
  const p = qqInboundPolicy({ ownerId: OWNER, settings: { speech: { groupWhitelist: [G, G2], groupRandom: true, groupLevels: { [G]: 'lively', [G2]: 'quiet' }, sisterIds: [SIS], strangerPrivate: true } } });
  const deps = { ...p, channel: 'qq', accountId: SELF, events: [] };
  const gm = (gid, uid, id, extra = {}) => evOf(raw({ message_type: 'group', group_id: gid, user_id: uid, message_id: id, ...extra }));
  const plainG = gm(G, OTHER, 'r1');
  let r = ingestInbound({ msg: plainG, deps });
  assert.equal(r.action, 'record'); assert.equal(r.wake, false); assert.equal(r.record.body, '合成消息');
  r = ingestInbound({ msg: gm(G, OTHER, 'w1', { message: [AT(SELF), T(' 点名')] }), deps });
  assert.equal(r.action, 'wake'); assert.equal(r.wake, true); assert.equal(r.why, 'addressed');
  r = ingestInbound({ msg: gm(G2, OTHER, 'q1'), deps });
  assert.equal(r.action, 'record'); assert.equal(r.wake, false); assert.equal(r.why, 'mention-only');
  r = ingestInbound({ msg: gm(G2, OTHER, 'q2', { message: [AT(SELF), T(' 点名')] }), deps });
  assert.equal(r.action, 'wake'); assert.equal(r.why, 'addressed'); // 安静 = 只应 @
  r = ingestInbound({ msg: plainG, deps: { ...deps, roll: 0.1 } });
  assert.equal(r.action, 'wake'); assert.equal(r.why, 'participation'); // lively 可按参与度 wake（roll 由 inboundflow 决定；handler 不传 roll）
  r = ingestInbound({ msg: gm(G2, OTHER, 'q3'), deps: { ...deps, roll: 0.1 } });
  assert.equal(r.action, 'record'); assert.equal(r.why, 'mention-only');
  r = ingestInbound({ msg: evOf(raw({ user_id: OWNER, message_id: 'op' })), deps });
  assert.equal(r.action, 'wake'); assert.equal(r.why, 'owner-private'); assert.equal(r.record.source.kind, 'owner');
  r = ingestInbound({ msg: evOf(raw({ user_id: OTHER, message_id: 'sp' })), deps });
  assert.equal(r.action, 'wake'); assert.equal(r.why, 'person-private'); assert.equal(r.record.source.kind, 'other');
  r = ingestInbound({ msg: evOf(raw({ user_id: OTHER, message_id: 'sp2' })), deps: { ...deps, allowStrangerPrivate: false } });
  assert.equal(r.action, 'drop'); assert.equal(r.why, 'not-accepted'); assert.equal(r.events.length, 0);
  // 姐妹号：历史 10 条姐妹消息计 bot 链（上限 10）→ 第 11 条即便 @ 她也只 record；不带 sisterIds 时同批消息算人类 → wake
  const hist = Array.from({ length: 10 }, (_, i) => ingestInbound({ msg: gm(G, SIS, `sh${i}`), deps }).record); // 真实落账形状的 10 条姐妹群消息
  const sisAt = gm(G, SIS, 'sis-at', { message: [AT(SELF), T(' 姐妹点名')] });
  r = ingestInbound({ msg: sisAt, deps: { ...deps, events: hist } });
  assert.equal(r.action, 'record'); assert.equal(r.wake, false); assert.equal(r.why, 'ai-chain-limit');
  r = ingestInbound({ msg: sisAt, deps: { ...deps, events: hist, sisterIds: [] } });
  assert.equal(r.action, 'wake'); assert.equal(r.why, 'addressed');
});

test('⑤ ownerId 只认真实合成 QQ 号（占位 → other/drop）；ownAccountIds/allowedPersons/qq.ownerId 透传不变', (t) => {
  const placeholder = mk(t, { ownerId: 'owner', settings: { speech: { strangerPrivate: false } } });
  on(placeholder, raw({ user_id: OWNER, message_id: 'ph-drop' }));
  assert.equal(existsSync(placeholder.ledgerFile), false, '占位 ownerId + 陌生私聊关 → other/drop');
  const open = mk(t, { ownerId: 'owner', settings: { speech: { strangerPrivate: true } } });
  on(open, raw({ user_id: OWNER, message_id: 'ph-other' }));
  assert.deepEqual(all(open)[0].source, { kind: 'other', person_id: OWNER }); // 放行也只是 other，不是 owner
  const real = mk(t, { settings: { speech: { strangerPrivate: false } } });
  on(real, raw({ user_id: OWNER, message_id: 'real-owner' }));
  assert.deepEqual(all(real)[0].source, { kind: 'owner', person_id: OWNER });
  const p = qqInboundPolicy({ qq: { ownerId: OWNER }, ownAccountIds: [SELF2], allowedPersons: [SIS] });
  assert.equal(p.ownerId, OWNER); assert.deepEqual(p.ownAccountIds, [SELF2]); assert.deepEqual(p.allowedPersons, [SIS]);
  const m = mk(t, { settings: { speech: { strangerPrivate: false } }, ownAccountIds: [SELF2], allowedPersons: [SIS] });
  on(m, raw({ user_id: SELF2, message_id: 'own' })); // 自己账号列表命中的发送者 → 自回流 record-only（her）
  on(m, raw({ user_id: SIS, message_id: 'allow' }));
  on(m, raw({ user_id: OTHER, message_id: 'other-drop' }));
  assert.deepEqual(all(m).map((e) => [e.id, e.source.kind]), [[`in:qq:${SELF}:own`, 'her'], [`in:qq:${SELF}:allow`, 'other']]);
});


test('G14：设置 hh:mm 转成分钟内静默边界，不再截断成整点', () => {
  assert.deepEqual(speechPolicyFromSettings({ speech: { quietStart: '22:30', quietEnd: '07:15' } }), {
    quietStartHour: 22, quietStartMin: 1350, quietEndHour: 7, quietEndMin: 435,
  });
  assert.deepEqual(speechPolicyFromSettings({ speech: { quietStart: '23:00', quietEnd: '08:00', ownerCooldownMin: 20, groupDailyLimit: 3, perRoundMax: 2 } }), {
    ownerCooldownMin: 20, groupDailyMax: 3, perRoundMax: 2,
    quietStartHour: 23, quietStartMin: 1380, quietEndHour: 8, quietEndMin: 480,
  });
  assert.deepEqual(speechPolicyFromSettings({ speech: { quietStart: '24:00', quietEnd: '8:5' } }), {});
  assert.deepEqual(speechPolicyFromSettings({ speech: { quietStart: '08:00', quietEnd: '08:00' } }), {
    quietStartHour: 8, quietStartMin: 480, quietEndHour: 8, quietEndMin: 480,
  });
  assert.deepEqual(speechPolicyFromSettings(null), {});
});
