// DSH 会话自动入账：纯映射（过滤系统提醒/reasoning/tool-call/interrupted）+ 写入/幂等。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dshMessageOf, recordDshMessage } from '../../src/dshcapture.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';

const session = { id: 'session-test-1', header: { id: 'session-test-1' } };
const userEv = (text, seq = 10, sourceKind = 'user') => ({ type: 'user/message', seq, time: 1797857951643, data: { role: 'user', source: { kind: sourceKind }, content: [{ type: 'text', text }], id: `u-${seq}` } });
const assistantEv = (content, seq = 18, extra = {}) => ({ type: 'assistant/message', seq, time: 1797857955463, data: { turn: 1, step: 1, interrupted: extra.interrupted, message: { role: 'assistant', id: `a-${seq}`, content } } });

test('dshMessageOf：只取主人真实 user 消息（排除注入/系统提醒/空文本），过滤 reasoning/tool-call/interrupted，id 稳定', () => {
  const u = dshMessageOf(session, userEv('你好，我最喜欢青提。'));
  assert.equal(u.role, 'owner'); assert.equal(u.body, '你好，我最喜欢青提。'); assert.equal(u.sessionId, 'session-test-1');
  assert.match(u.id, /^ev-dsh-u-[0-9a-f]{24}$/); assert.equal(u.ts, '2026-12-21T12:59:11.643Z');
  assert.equal(dshMessageOf(session, userEv('提醒', 11, 'ptc-mode')), null, '环境注入不算对话');
  assert.equal(dshMessageOf(session, userEv('时间', 12, 'time-context')), null);
  assert.equal(dshMessageOf(session, userEv('<system-reminder>x</system-reminder>', 13, 'user')), null, '系统提醒就算标 user 也不收');
  assert.equal(dshMessageOf(session, userEv('   ', 14)), null);
  const a = dshMessageOf(session, assistantEv([{ type: 'reasoning', text: '私密思考' }, { type: 'tool-call', id: 't1' }, { type: 'text', text: '记住了，你最喜欢青提。' }]));
  assert.equal(a.role, 'her'); assert.equal(a.body, '记住了，你最喜欢青提。'); assert.ok(!a.body.includes('私密思考'));
  assert.match(a.id, /^ev-dsh-a-[0-9a-f]{24}$/);
  assert.equal(dshMessageOf(session, assistantEv([{ type: 'text', text: '半句' }], 19, { interrupted: true })), null, '被中断的半句不落账');
  assert.equal(dshMessageOf(session, assistantEv([{ type: 'reasoning', text: '只有思考' }], 20)), null);
  assert.equal(dshMessageOf({}, userEv('没有会话 id')), null);
  assert.equal(dshMessageOf(session, { type: 'turn/end', seq: 30, time: 1 }), null);
});

test('recordDshMessage：主人→see/see source owner；她→utterance/say source her；v1 可读、重复调用不重复写', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'perch-dshcap-'));
  try {
    const file = path.join(dir, 'events.jsonl'); openLedger({ file });
    const seen = new Set();
    const u = dshMessageOf(session, userEv('我最喜欢的水果是青提。', 10));
    const a = dshMessageOf(session, assistantEv([{ type: 'text', text: '记住了，主人。' }], 18));
    const w1 = recordDshMessage({ file, message: u, seen }); const w2 = recordDshMessage({ file, message: a, seen });
    assert.ok(w1 && w2);
    assert.equal(recordDshMessage({ file, message: u, seen }), null, '同一条重复回调跳过');
    const evs = readEvents(file);
    assert.equal(evs.length, 2, '只有两条：一问一答，没有重复');
    assert.equal(evs[0].id, u.id); assert.equal(evs[0].type, 'see'); assert.equal(evs[0].action, 'see');
    assert.deepEqual(evs[0].source, { kind: 'owner', person_id: null }); assert.deepEqual(evs[0].audience, { kind: 'owner', id: null });
    assert.equal(evs[0].body, '我最喜欢的水果是青提。'); assert.equal(evs[0].ts, '2026-12-21T12:59:11.643Z');
    assert.equal(evs[1].id, a.id); assert.equal(evs[1].type, 'utterance'); assert.equal(evs[1].action, 'say');
    assert.deepEqual(evs[1].source, { kind: 'her', person_id: null }); assert.equal(evs[1].body, '记住了，主人。');
    // 无 seen（模拟重启）但 id 已存在时由调用方预装 seen；这里验证新 seen 对旧 id 的幂等由调用方负责，record 对重复 id 不成功
    const seen2 = new Set([u.id, a.id]);
    assert.equal(recordDshMessage({ file, message: u, seen: seen2 }), null);
    assert.equal(readEvents(file).length, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('recordDshMessage：她的 QQ 回复可指定实际受众（群/陌生人），坏受众回落 owner', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'perch-dshcap-aud-'));
  try {
    const file = path.join(dir, 'events.jsonl'); openLedger({ file });
    const seen = new Set();
    const a1 = dshMessageOf(session, assistantEv([{ type: 'text', text: '群里好，我是雀雀。' }], 18));
    const a2 = dshMessageOf(session, assistantEv([{ type: 'text', text: '私聊你好。' }], 20));
    const a3 = dshMessageOf(session, assistantEv([{ type: 'text', text: '坏受众回落。' }], 22));
    assert.ok(recordDshMessage({ file, message: a1, seen, audience: { kind: 'group', id: '800001' } }));
    assert.ok(recordDshMessage({ file, message: a2, seen, audience: { kind: 'person', id: '900002' } }));
    assert.ok(recordDshMessage({ file, message: a3, seen, audience: { kind: 'bad', id: 'x' } }));
    const evs = readEvents(file);
    assert.deepEqual(evs[0].audience, { kind: 'group', id: '800001' });
    assert.deepEqual(evs[1].audience, { kind: 'person', id: '900002' });
    assert.deepEqual(evs[2].audience, { kind: 'owner', id: null });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
