// QQ 气泡拆分：纯文字按空行拆、图片保持单条、顺序发送与延迟、一次表达一次账、部分失败不整条重试。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hostSend } from '../../plugin/index.js';
import { splitQqBubbles, QQ_BUBBLE_DELAY_MS } from '../../src/qqbubbles.js';
import { perchSay } from '../../src/toolsay.js';
import { readEvents } from '../../src/snapshot.js';
import { createQqWaker } from '../../src/qqwake.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-bubbles-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const pay = (text, extra = {}) => ({ audience: { kind: 'owner', id: null }, text, ...extra });
const sentClient = (envs, ids = []) => ({ accountId: '999', client: { async sendEnvelope(env) { envs.push(env); return { ok: true, result: { status: 'sent', messageId: ids[envs.length - 1] ?? 'm' + envs.length } }; } } });

test('splitQqBubbles：只按空行拆；单换行/无空行保持原样；空白与 CRLF 归一', () => {
  assert.equal(QQ_BUBBLE_DELAY_MS, 800);
  assert.deepEqual(splitQqBubbles('（没多说，蹭过去，身子靠进你怀里，胳膊环住你）\n\n嗯。抱着等。\n\n（安静了片刻，声音轻轻的）她走她的账，咱们等咱们的。会好的。'), [
    '（没多说，蹭过去，身子靠进你怀里，胳膊环住你）',
    '嗯。抱着等。',
    '（安静了片刻，声音轻轻的）她走她的账，咱们等咱们的。会好的。',
  ]);
  assert.deepEqual(splitQqBubbles('第一段\r\n \r\n第二段\n\n\n第三段'), ['第一段', '第二段', '第三段']);
  assert.deepEqual(splitQqBubbles('第一段\n第二段'), ['第一段\n第二段'], '段落内单换行不拆');
  assert.deepEqual(splitQqBubbles('只有一段'), ['只有一段']);
  assert.deepEqual(splitQqBubbles('   '), []);
  assert.deepEqual(splitQqBubbles(null), []);
});

test('hostSend：纯文字按空行拆成多条气泡，顺序发送、每条间隔默认 800ms、整段只过一次闸', async () => {
  const envs = [], audits = [], sleeps = [];
  const qqState = sentClient(envs);
  const text = '第一段。\n\n第二段。\n\n第三段。';
  const r = await hostSend(qqState, { ownerId: '1001', onOutboundAudit: (a) => audits.push(a), qqBubbleSleep: async (ms) => { sleeps.push(ms); } }, pay(text));
  assert.deepEqual(r, { status: 'sent', messageId: 'm3' });
  assert.deepEqual(envs.map((e) => e.segments.map((s) => s.data.text).join('')), ['第一段。', '第二段。', '第三段。']);
  assert.ok(envs.every((e) => e.segments.length === 1 && e.segments[0].type === 'text'));
  assert.deepEqual(sleeps, [800, 800], '只在第 2、3 条前等待');
  assert.equal(audits.length, 1, '整段只过闸一次');
  assert.equal(audits[0].chars, text.length);
  assert.equal(audits[0].action, 'pass');

  const envs2 = [], sleeps2 = [];
  await hostSend(sentClient(envs2), { ownerId: '1001', qqBubbleDelayMs: 0, qqBubbleSleep: async (ms) => { sleeps2.push(ms); } }, pay('一\n\n二'));
  assert.equal(envs2.length, 2);
  assert.deepEqual(sleeps2, [], '延迟可被内部测试配置关掉');
});

test('hostSend：带图片的消息保持单条，不拆气泡', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'media', 'a.png'), 'PNGDATA');
  const envs = [];
  let slept = 0;
  const r = await hostSend(sentClient(envs), { ownerId: '1001', root: dir, settingsRoot: dir, qqBubbleSleep: async () => { slept += 1; } }, pay('第一段。\n\n第二段。\n[图片]media/a.png'));
  assert.equal(r.status, 'sent');
  assert.equal(envs.length, 1);
  assert.equal(envs[0].segments.length, 2);
  assert.equal(envs[0].segments[0].data.text, '第一段。\n\n第二段。');
  assert.equal(envs[0].segments[1].type, 'image');
  assert.equal(slept, 0);
});

test('hostSend：中途失败停住后面的气泡；首条失败保持旧返回，部分失败带 partial 信息', async () => {
  const firstFail = [];
  const r0 = await hostSend({ accountId: '999', client: { async sendEnvelope(env) { firstFail.push(env); return { ok: false, why: 'not-connected' }; } } }, { ownerId: '1001', qqBubbleSleep: async () => {} }, pay('a\n\nb\n\nc'));
  assert.deepEqual(r0, { ok: false, why: 'not-connected' });
  assert.equal(firstFail.length, 1);

  const partialEnvs = [];
  const r1 = await hostSend({
    accountId: '999',
    client: {
      async sendEnvelope(env) {
        partialEnvs.push(env);
        return partialEnvs.length === 1 ? { ok: true, result: { status: 'sent', messageId: 'm1' } } : { ok: false, why: 'not-connected' };
      },
    },
  }, { ownerId: '1001', qqBubbleSleep: async () => {} }, pay('a\n\nb\n\nc'));
  assert.deepEqual(r1, { ok: false, why: 'not-connected', partial: true, sent: 1, total: 3 });
  assert.equal(partialEnvs.length, 2, '第二条失败后第三条不再发');

  const failedEnvs = [];
  const r2 = await hostSend({
    accountId: '999',
    client: {
      async sendEnvelope(env) {
        failedEnvs.push(env);
        return failedEnvs.length === 1
          ? { ok: true, result: { status: 'sent', messageId: 'm1' } }
          : { ok: true, result: { status: 'failed', messageId: null, error: 'bridge down' } };
      },
    },
  }, { ownerId: '1001', qqBubbleSleep: async () => {} }, pay('a\n\nb\n\nc'));
  assert.deepEqual(r2, { status: 'failed', messageId: null, error: 'bridge down', partial: true, sent: 1, total: 3 });
  assert.equal(failedEnvs.length, 2);
});

test('perchSay + hostSend：拆成多条气泡，账本仍只记一次表达', async (t) => {
  const dir = tmp(t), file = path.join(dir, 'ledger.jsonl'), indexFile = path.join(dir, 'idem.jsonl');
  const envs = [];
  const qqState = sentClient(envs);
  const cfg = { ownerId: '1001', ledgerFile: file, qqBubbleSleep: async () => {} };
  const r = await perchSay({ text: '第一段。\n\n第二段。', to: 'owner' }, {
    file, indexFile, toolUseId: 'bubble-ledger-1', now: () => new Date('2026-12-23T10:00:00.000Z'),
    ownerId: '1001', ownerQqReady: true, ownerInteractive: true, activeConversation: null, channel: 'default',
    send: (payload) => hostSend(qqState, cfg, payload),
    speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 },
  });
  assert.deepEqual(r, { ok: true, outcome: 'delivered' });
  assert.equal(envs.length, 2);
  const evs = readEvents(file);
  assert.equal(evs.filter((e) => e.type === 'speech-intent').length, 1);
  assert.equal(evs.filter((e) => e.type === 'delivery-attempt').length, 1);
  assert.equal(evs.filter((e) => e.type === 'delivery-result').length, 1);
  assert.equal(evs.find((e) => e.type === 'speech-intent').body, '第一段。\n\n第二段。');
});

test('createQqWaker：气泡部分失败不把整条回复退回重发，避免重复刷屏', async () => {
  let now = 1000;
  const followups = [], sent = [];
  const agent = { status: 'idle', followup: (m) => followups.push(m) };
  const w = createQqWaker({
    config: { ownerId: '900000001' }, now: () => now, timeoutMs: 100, batchMs: 50, retryMs: 10,
    getSessionId: () => 'her-1', getAgent: () => agent,
    createUserMessage: (input) => ({ id: 'um-1', ...input }),
    send: async (payload) => { sent.push(payload); return { ok: false, why: 'not-connected', partial: true, sent: 1, total: 2 }; },
  });
  const rec = { id: 'in:qq:acc:m1', type: 'utterance', action: 'say', body: '你好', source: { kind: 'owner', person_id: '900000001' }, audience: { kind: 'person', id: '900000001' } };
  assert.equal((await w.wakeFromInbound({ records: [rec] })).ok, true);
  await w.onAssistantMessage({ sessionId: 'her-1', body: '第一段\n\n第二段' });
  const end = await w.onTurnEnd({ sessionId: 'her-1' });
  assert.equal(end.ok, false);
  assert.equal(end.partial, true);
  assert.equal(end.requeued, false);
  assert.equal(sent.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(sent.length, 1, '部分失败不自动重试整条');
  assert.equal(w.pendingCount('her-1'), 0);
});
