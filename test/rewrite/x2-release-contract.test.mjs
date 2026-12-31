// T-143 · 发布契约修补（B1 根入口恢复预检 / B2 非 live 停止联系）。
// 仅临时目录合成账本 + 模拟桥；不读真实数据、不联网、不外发、不提交发布。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { inbound } from '../../src/qqadapter.js';
import { ingestInbound } from '../../src/inboundflow.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { currentEpochEvents } from '../../src/epochview.js';
import { contactRecordsOf, contactStatus } from '../../src/contactgate.js';
import { perchSay } from '../../src/toolsay.js';
import { preflightRecovery as srcPreflightRecovery } from '../../src/recoverycheck.js';
import { apply, preflightRecovery } from '../../plugin/index.js';

const SELF = '100000001', OWNER = '900000001', OP = '900000009', GROUP = '800000001';
const NOW = '2026-12-20T10:00:00.000Z', NOW_MS = Date.parse(NOW);
const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
const UTTERANCE = { id: 'u1', turn_id: 't1', type: 'utterance', ts: '2026-12-31T00:00:00.000Z', body: '合成原话', refs: [], tags: ['instance:inst-release'], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], action: null };

function tmp(t, tag = 'x2-release') {
  const dir = mkdtempSync(join(tmpdir(), 'perch-' + tag + '-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}
function bridge() {
  const calls = [];
  return { calls, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; } };
}
/** 真实停止入口：QQ 适配器 notice → ingestInbound → 逐条落账（群禁言 → contact-stop-requested）。 */
function appendMute(file) {
  const mapped = inbound({ post_type: 'notice', self_id: SELF, time: 1790000000, notice_type: 'group_ban', group_id: GROUP, user_id: SELF, operator_id: OP, duration: 600 });
  assert.equal(mapped.ok, true, '适配器应接受合成 notice');
  const r = ingestInbound({ msg: mapped.event, deps: { accountId: SELF, channel: 'qq', now: NOW } });
  assert.equal(r.action, 'notice');
  for (const e of r.events) openLedger({ file }).append(e);
  return r.events;
}
const contactsOf = (file) => contactRecordsOf(currentEpochEvents(readEvents(file)));
/** 与插件工具依赖同形，但故意不传 contact（模拟非 live 注入 send 的调用方）。 */
function sayDeps(file, b, toolUseId, extra = {}) {
  return {
    file, indexFile: join(dirname(file), 'idem.jsonl'), accountId: SELF, channel: 'qq', now: () => new Date(NOW_MS),
    send: b.send, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN },
    activeConversation: null, ownerId: OWNER, toolUseId, ...extra,
  };
}
/** 真实插件挂载：apply(ctx, config) 注册 perch_say；不传 qqState，走非 live 注入 send 路径。 */
function mountPlugin(dir, file, b, cfgExtra = {}) {
  const registered = [];
  const off = () => {};
  const tools = { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } };
  const ctx = { webServer: { register() { return off; } }, tools, effect(fn) { return fn(); } };
  const cfg = {
    ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: OWNER, accountId: SELF, channel: 'qq',
    speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN }, send: b.send, ...cfgExtra,
  };
  apply(ctx, cfg);
  const tool = registered.find((x) => x.name === 'perch_say');
  assert.ok(tool, '根入口 apply 应注册 perch_say');
  return { tool, cfg };
}

test('B1 发布包根入口导出恢复预检：离线只读、显式路径、不自动切换', (t) => {
  assert.equal(preflightRecovery, srcPreflightRecovery, '根入口与 src 路径是同一实现');
  assert.equal(typeof preflightRecovery, 'function');
  const dir = tmp(t, 'x2-release-b1');
  const file = join(dir, 'events.jsonl'), backup = join(dir, 'backup.jsonl');
  openLedger({ file }).append(UTTERANCE);
  copyFileSync(file, backup);
  const before = [readFileSync(file, 'utf8'), readFileSync(backup, 'utf8')];
  const report = preflightRecovery({ currentFile: file, backupFile: backup, expectedInstanceId: 'inst-release' });
  assert.equal(report.ok, true);
  assert.equal(report.readOnly, true);
  assert.equal(report.verdict, 'healthy-original');
  assert.equal(report.switchEligible, false, '健康原账只建议重建，不执行也不宣称可切换');
  assert.deepEqual([readFileSync(file, 'utf8'), readFileSync(backup, 'utf8')], before, '预检不得改写原账或备份');
  assert.deepEqual(preflightRecovery({}), { ok: false, why: 'bad-args', readOnly: true }, '不传显式路径即拒绝，不自动搜索备份');
});

test('B2 插件非 live 接线：账本群禁言时未传 contact 也 deferred，发送 0 次；显式 contact 优先', async (t) => {
  const dir = tmp(t, 'x2-release-plugin');
  const file = join(dir, 'events.jsonl');
  const b = bridge();
  const stopEvents = appendMute(file);
  assert.ok(stopEvents.some((e) => e.type === 'contact-stop-requested' && e.tags.includes('reason:muted')), '账本应真实写入群禁言停止');
  assert.deepEqual(contactStatus(contactsOf(file), 'group:' + GROUP), { stopped: true, reason: 'muted' });
  const { tool } = mountPlugin(dir, file, b);
  const r = await tool.execute({ to: 'group', target: GROUP, text: '停止后再联系她' }, { callId: 'c-plugin-stop' });
  assert.equal(r.ok, true);
  assert.equal(r.outcome, 'deferred_by_policy');
  assert.equal(b.calls.length, 0, '非 live 注入 send 不得绕过群禁言停止');
  assert.ok(readEvents(file).some((e) => e.type === 'speech-suppressed' && Array.isArray(e.tags) && e.tags.includes('contact')), '应记 contact 抑制');
  // 显式 contact 优先：records 为空（无停止）时照常发送。
  const dir2 = tmp(t, 'x2-release-plugin-explicit');
  const file2 = join(dir2, 'events.jsonl');
  const b2 = bridge();
  appendMute(file2);
  const mounted2 = mountPlugin(dir2, file2, b2, { contact: { records: [] } });
  const r2 = await mounted2.tool.execute({ to: 'group', target: GROUP, text: '显式 contact 优先' }, { callId: 'c-plugin-explicit' });
  assert.equal(r2.ok, true);
  assert.equal(r2.outcome, 'delivered');
  assert.equal(b2.calls.length, 1, '显式 contact 替换账本记录后按显式口径发送');
});

test('B2 toolsay 安全回退：直接调 perchSay 缺 contact.records 也按账本停止；无停记录不新增失败', async (t) => {
  const dir = tmp(t, 'x2-release-say');
  const file = join(dir, 'events.jsonl');
  const b = bridge();
  appendMute(file);
  const stopped = await perchSay({ text: '停止后直接调 perchSay', to: 'group', target: GROUP }, sayDeps(file, b, 'tu-direct-stop'));
  assert.equal(stopped.ok, true);
  assert.equal(stopped.outcome, 'deferred_by_policy');
  assert.equal(b.calls.length, 0, '缺 contact.records 时也必须从账本读出群禁言并停止');
  // 显式 contact 优先于账本记录。
  const dir2 = tmp(t, 'x2-release-say-explicit');
  const file2 = join(dir2, 'events.jsonl');
  const b2 = bridge();
  appendMute(file2);
  const explicit = await perchSay({ text: '显式 contact 优先', to: 'group', target: GROUP }, sayDeps(file2, b2, 'tu-direct-explicit', { contact: { records: [] } }));
  assert.equal(explicit.outcome, 'delivered');
  assert.equal(b2.calls.length, 1);
  // 账本没有停止记录：不传 contact 的旧调用照常发送。
  const dir3 = tmp(t, 'x2-release-say-normal');
  const file3 = join(dir3, 'events.jsonl');
  const b3 = bridge();
  openLedger({ file: file3 }).append(UTTERANCE);
  const normal = await perchSay({ text: '平常一句', to: 'group', target: GROUP }, sayDeps(file3, b3, 'tu-direct-normal'));
  assert.equal(normal.outcome, 'delivered');
  assert.equal(b3.calls.length, 1);
});
