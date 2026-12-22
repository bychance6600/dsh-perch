// 旧判断复核自动续批：进度只从 ledger 推导；按钮只发标准提示词、不写账；无进展立即停，不重发同一 offset。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { legacyJudgmentEntries } from '../../src/legacyview.js';
import { legacyReviewProgress, legacyReviewPrompt, createLegacyReviewRunner, LEGACY_REVIEW_PAGES_PER_TURN, LEGACY_REVIEW_SELF_TAG } from '../../src/legacyreview.js';
import { writeNote } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { perchRemember } from '../../src/toolnotes.js';
import { createRoomStore } from '../../src/roomtx.js';
import { apply } from '../../plugin/index.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-legacy-review-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const judgmentEvent = (refs, extra = {}) => ({ type: 'judgment', source: { kind: 'her' }, refs, tags: [LEGACY_REVIEW_SELF_TAG], ...extra });
const viewOf = (n) => ({ judgments: Array.from({ length: n }, (_, i) => ({ text: '旧判断 ' + (i + 1), sourceId: 'old-' + (i + 1), since: `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` })) });

test('legacyJudgmentEntries / legacyReviewProgress：按旧判断顺序推导，只认她写的新 judgment refs', () => {
  const view = viewOf(4);
  assert.deepEqual(legacyJudgmentEntries(view).map((x) => [x.index, x.sourceId]), [[0, 'old-1'], [1, 'old-2'], [2, 'old-3'], [3, 'old-4']]);
  assert.equal(legacyJudgmentEntries(null).length, 0);

  const none = legacyReviewProgress(view, []);
  assert.deepEqual(none, { total: 4, processed: 0, remaining: 4, offset: 0, done: false });

  // 只认她本人写的新 judgment（带本人标记）的 refs；没标记的旧判断/别的会话代判/旧迁移事件/别人的事件都不算。
  const unmarked = judgmentEvent(['old-2'], { tags: ['stance:adopt'] });
  const events = [
    judgmentEvent(['old-1']),
    unmarked,
    { type: 'judgment', source: { kind: 'old-account' }, refs: ['old-2'], tags: [LEGACY_REVIEW_SELF_TAG] },
    { type: 'utterance', source: { kind: 'her' }, refs: ['old-3'], tags: [LEGACY_REVIEW_SELF_TAG] },
  ];
  assert.deepEqual(legacyReviewProgress(view, events), { total: 4, processed: 1, remaining: 3, offset: 1, done: false });
  // 整批没有本人标记的 her judgment（未绑定会话代判）不算进度：offset 回到 0，重新由本人判断
  assert.deepEqual(legacyReviewProgress(view, [unmarked, judgmentEvent(['old-3'], { tags: ['stance:adopt'] })]), { total: 4, processed: 0, remaining: 4, offset: 0, done: false });
  assert.deepEqual(legacyReviewProgress(view, [...events.map((e) => ({ ...e })), judgmentEvent(['old-2']), judgmentEvent(['old-3']), judgmentEvent(['old-4'])]),
    { total: 4, processed: 4, remaining: 0, offset: 4, done: true });
  // 中间漏了一条：下一批 offset 指回漏掉的那条，不跳过
  assert.equal(legacyReviewProgress(view, [judgmentEvent(['old-1']), judgmentEvent(['old-3'])]).offset, 1);
});

test('legacyReviewPrompt：只让她自己用 perch_recall / perch_remember，最多连续 3 页，offset 按实际条数推进', () => {
  const first = legacyReviewPrompt(0);
  assert.ok(first.includes('perch_recall') && first.includes('perch_remember'));
  assert.ok(first.includes('offset=0') && first.includes(`最多 ${LEGACY_REVIEW_PAGES_PER_TURN} 页`));
  assert.ok(first.includes('perch_remember({"kind":"judgment"') && first.includes('refs 必须包含'));
  const next = legacyReviewPrompt(172);
  assert.ok(next.includes('offset=172') && next.includes('limit=10'));
  assert.ok(next.includes('最多 3 页') && next.includes('按本页实际处理条数推进 offset'));
  assert.ok(!next.includes('写账') && !next.includes('自动认领接口'));
  assert.ok(legacyReviewPrompt(-5).includes('offset=0'), '非法 offset 回到 0');
});

test('createLegacyReviewRunner：自动连续发批，直到翻完；每条提示只发一次，不写账', async () => {
  let progress = { ok: true, total: 5, processed: 0, remaining: 5, offset: 0, done: false };
  const sent = [], waits = [];
  const r = createLegacyReviewRunner({
    readProgress: () => progress,
    sendPrompt: async ({ text, requestId, offset }) => { sent.push({ text, requestId, offset }); return { ok: true }; },
    waitIdle: async (_sid, { offset }) => {
      waits.push(offset);
      const advance = offset === 0 ? 2 : 3;
      const processed = Math.min(progress.total, progress.processed + advance);
      progress = { ok: true, total: 5, processed, remaining: 5 - processed, offset: processed, done: processed >= 5 };
      return { ok: true };
    },
    now: () => 1000,
    maxBatches: 10,
  });
  const started = r.start({ sessionId: 'rev-1' });
  assert.equal(started.ok, true);
  assert.equal(started.legacyReview.status, 'running');
  await r.wait();
  assert.equal(r.status().status, 'done');
  assert.equal(r.status().processed, 5);
  assert.deepEqual(waits, [0, 2], '每批等待一次，offset 由账本推导');
  assert.equal(sent.length, 2);
  assert.ok(sent[0].text.includes('offset=0') && sent[1].text.includes('offset=2'));
  assert.notEqual(sent[0].requestId, sent[1].requestId, '每批 requestId 不同');
  assert.equal(r.status().remaining, 0);
  assert.equal(r.start({ sessionId: 'rev-1' }).alreadyDone, true, '翻完后不再发');
  assert.equal(sent.length, 2);
});

test('createLegacyReviewRunner：这一批没写入新判断就停，不重复发同一 offset；等待中停止不再续下一批', async () => {
  let progress = { ok: true, total: 5, processed: 1, remaining: 4, offset: 1, done: false };
  const sent = [];
  const stalled = createLegacyReviewRunner({
    readProgress: () => progress,
    sendPrompt: async ({ offset }) => { sent.push(offset); return { ok: true }; },
    waitIdle: async () => ({ ok: true }), // 账本没变
    now: () => 2000,
  });
  assert.equal(stalled.start({ sessionId: 'rev-1' }).ok, true);
  await stalled.wait();
  assert.equal(sent.length, 1, '没有进展不重发');
  assert.equal(stalled.status().status, 'stopped');
  assert.ok(stalled.status().message.includes('没有写入新的判断'));

  let release;
  const waitGate = new Promise((resolve) => { release = resolve; });
  const stoppedSent = [];
  const block = createLegacyReviewRunner({
    readProgress: () => progress,
    sendPrompt: async ({ offset }) => { stoppedSent.push(offset); return { ok: true }; },
    waitIdle: async () => { await waitGate; progress = { ok: true, total: 5, processed: 3, remaining: 2, offset: 3, done: false }; return { ok: true }; },
    now: () => 3000,
  });
  assert.equal(block.start({ sessionId: 'rev-1' }).ok, true);
  await new Promise((r) => setImmediate(r));
  const stop = block.stop();
  assert.equal(stop.ok, true);
  assert.equal(block.status().stopping, true);
  release();
  await block.wait();
  assert.equal(stoppedSent.length, 1, '已经发出的那一批结束后不再发下一批');
  assert.equal(block.status().status, 'stopped');
  assert.equal(block.status().offset, 3, '进度仍如实显示到 3');
});

test('真实路由：/perch/api/migrate 只列绑定会话（她本人）；开始自动续批只送进绑定会话，完成后停；别的会话不发', async (t) => {
  const root = tmp(t), ledgerFile = path.join(root, 'ledger', 'events.jsonl');
  fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
  fs.mkdirSync(path.join(root, 'memory'), { recursive: true });
  const ids = ['old-a', 'old-b', 'old-c', 'old-d', 'old-e'];
  fs.writeFileSync(path.join(root, 'memory', 'legacy-view.json'), JSON.stringify({
    judgments: ids.map((id, i) => ({ text: '旧判断 ' + id, sourceId: id, since: `2026-11-0${i + 1}T00:00:00.000Z` })),
  }));
  // 没有本人标记的旧代判不算复核进度（旧记录是别的会话批量写的，要由她本人重新判断）。
  writeNote({ file: ledgerFile, kind: 'judgment', body: '旧代判 old-a', refs: ['old-a'], stance: 'adopt', now: () => new Date('2026-12-22T01:00:00.000Z') });
  assert.equal((await createRoomStore({ root }).bind('perch-main', 'her-1', 1)).ok, true);

  const prompts = [];
  const listeners = {};
  const emit = (name, ...args) => { for (const fn of listeners[name] || []) { try { fn(...args); } catch { /* 测试监听失败不挡 */ } } };
  let seq = 1;
  let pendingIdle = Promise.resolve();
  const agent = { status: 'idle', whenIdle() { return pendingIdle; } };
  const sc = {
    async list() {
      return { items: [
        { sessionId: 'her-1', updatedAt: 10, running: false, blank: false, projections: { values: { title: '跟她说话' } } },
        { sessionId: 'rev-1', updatedAt: 9, running: false, blank: false, projections: { values: { title: '旧判断复核' } } },
        { sessionId: 'blank-1', updatedAt: 8, running: false, blank: true },
        { sessionId: 'child-1', updatedAt: 7, running: false, blank: false, parentSessionId: 'rev-1', origin: 'subagent' },
      ] };
    },
    async prompt(req) {
      prompts.push({ req });
      const text = req.content[0].text;
      const m = /offset=(\d+)/.exec(text);
      const offset = m ? Number(m[1]) : 0;
      const take = ids.slice(offset, offset + 3);
      // 第 1 批按宿主透传的 rpcId 命中；第 2 批不带 rpcId，按标准提示词原文命中（两条路都能静默）。
      const source = prompts.length === 1 ? { kind: 'user', rpcId: req.requestId } : { kind: 'user' };
      emit('session/event', { id: req.sessionId }, { type: 'user/message', seq: seq++, time: Date.now(), data: { role: 'user', source, content: [{ type: 'text', text }] } });
      emit('tools/result', { name: 'read', arguments: { path: 'review-should-not-record.txt' }, callId: 'review-tool-' + seq, agent: { id: req.sessionId } }, { isError: false, value: 'SHOULD_NOT_RECORD_REVIEW_READ' });
      pendingIdle = new Promise((resolve) => {
        setImmediate(() => {
          for (const ref of take) writeNote({ file: ledgerFile, kind: 'judgment', body: '本人重判 ' + ref, refs: [ref], stance: 'adopt', tags: [LEGACY_REVIEW_SELF_TAG], now: () => new Date('2026-12-22T02:00:00.000Z') });
          emit('session/event', { id: req.sessionId }, { type: 'assistant/message', seq: seq++, time: Date.now(), data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '本批复核完毕：' + take.join(',') }] } } });
          emit('session/event', { id: req.sessionId }, { type: 'turn/end', seq: seq++, time: Date.now(), data: { turn: 1 } });
          agent.status = 'idle';
          resolve();
        });
      });
      agent.status = 'running';
      return { accepted: true };
    },
  };
  const routes = [], disposers = [];
  const ctx = {
    webServer: { register(r) { routes.push(r); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; }, restrict() { return () => {}; } },
    systemPrompt: { section() { return () => {}; }, context() { return () => {}; } },
    on(name, fn) { (listeners[name] || (listeners[name] = [])).push(fn); return () => {}; },
    get(name) {
      if (name === 'sessionController') return sc;
      if (name === 'agents') return { get(id) { return id === 'her-1' ? agent : null; } };
      return undefined;
    },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
  };
  apply(ctx, { settingsRoot: root, ledgerFile, migrationRoots: { root, oldRoot: root, newRoot: root }, workspaceRoot: root, capabilities: {} });
  t.after(() => { for (const d of disposers.splice(0)) { try { d(); } catch { /* 清理不抛 */ } } });
  const route = routes.find((r) => r && r.path === '/perch/api/migrate');
  assert.ok(route, 'migrate route registered');
  const call = async (method, body) => {
    const res = resOf();
    await route.handler({ method, url: '/perch/api/migrate', body }, res);
    return { s: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };

  const g0 = await call('GET');
  assert.equal(g0.s, 200, JSON.stringify(g0.j));
  const rv0 = g0.j.legacyReview;
  assert.equal(rv0.available, true);
  assert.equal(rv0.total, 5); assert.equal(rv0.processed, 0); assert.equal(rv0.offset, 0); assert.equal(rv0.remaining, 5);
  assert.deepEqual(rv0.sessions.map((s) => [s.id, s.title]), [['her-1', '跟她说话']], '只列绑定会话（她本人）');
  assert.equal(rv0.status, 'idle');

  assert.equal((await call('POST', { action: 'legacy-review/start', sessionId: 'rev-1' })).j.reason, 'not-bound');
  assert.equal((await call('POST', { action: 'legacy-review/start', sessionId: 'nope' })).j.reason, 'not-bound');
  assert.equal(prompts.length, 0, '被拒绝的 start 不发任何提示');

  const start = await call('POST', { action: 'legacy-review/start', sessionId: 'her-1' });
  assert.equal(start.s, 200, JSON.stringify(start.j));
  assert.equal(start.j.ok, true);
  assert.equal(start.j.legacyReview.status, 'running');

  let final = null;
  for (let i = 0; i < 400; i += 1) {
    await new Promise((r) => setImmediate(r));
    const g = await call('GET');
    final = g.j.legacyReview;
    if (final.status !== 'running') break;
  }
  assert.equal(final.status, 'done', JSON.stringify(final));
  assert.equal(final.processed, 5); assert.equal(final.remaining, 0); assert.equal(final.offset, 5);
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0].req.mode, 'queue');
  assert.equal(prompts[0].req.sessionId, 'her-1');
  assert.ok(prompts[0].req.content[0].text.includes('offset=0') && prompts[0].req.content[0].text.includes('最多 3 页'));
  assert.ok(prompts[1].req.content[0].text.includes('offset=3'));
  assert.notEqual(prompts[0].req.requestId, prompts[1].req.requestId);

  const during = readEvents(ledgerFile);
  assert.equal(during.filter((e) => e.type === 'see').length, 0, '复核提示词不当主人消息入账');
  assert.equal(during.filter((e) => e.type === 'utterance').length, 0, '她的复核汇报不当成她平时说话入账');
  assert.ok(!JSON.stringify(during).includes('SHOULD_NOT_RECORD_REVIEW_READ'), '复核轮里宿主工具读取不入账');
  assert.equal(during.filter((e) => e.type === 'judgment' && Array.isArray(e.tags) && e.tags.includes(LEGACY_REVIEW_SELF_TAG)).length, 5, '只有她自己写的 judgment 落账');

  // 复核结束后的普通聊天照常自动入账，静默不误伤平时对话。
  emit('session/event', { id: 'her-1' }, { type: 'user/message', seq: seq++, time: Date.now(), data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '普通聊天' }] } });
  emit('session/event', { id: 'her-1' }, { type: 'assistant/message', seq: seq++, time: Date.now(), data: { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '普通回复' }] } } });
  emit('session/event', { id: 'her-1' }, { type: 'turn/end', seq: seq++, time: Date.now(), data: { turn: 2 } });
  const after = readEvents(ledgerFile);
  assert.ok(after.some((e) => e.type === 'see' && e.source && e.source.kind === 'owner' && e.body === '普通聊天'), '复核结束后的主人消息照常入账');
  assert.ok(after.some((e) => e.type === 'utterance' && e.source && e.source.kind === 'her' && e.body === '普通回复'), '复核结束后的回复照常入账');
});

test('perchRemember：旧判断复核只由她本人在绑定会话写，并自动带本人标记；别的会话代写被拒', (t) => {
  const dir = tmp(t), file = path.join(dir, 'ledger', 'events.jsonl'), legacyViewFile = path.join(dir, 'legacy-view.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(legacyViewFile, JSON.stringify({ judgments: [{ text: '旧判断', sourceId: 'old-a', since: '2026-11-01T00:00:00.000Z' }] }));
  writeNote({ file, kind: 'judgment', body: '旧判断原话', refs: [], id: 'old-a', now: () => new Date('2026-12-22T03:00:00.000Z') });
  const deps = (extra = {}) => ({ file, now: () => new Date('2026-12-22T04:00:00.000Z'), reader: { viewer: 'owner', instanceId: 'o1' }, legacyViewFile, ...extra });

  const denied = perchRemember({ text: '别的会话代写', kind: 'judgment', stance: 'adopt', refs: ['old-a'] }, deps({ toolUseId: 'call-other' }));
  assert.equal(denied.ok, false);
  assert.equal(denied.why, 'denied');
  assert.equal(readEvents(file).length, 1, '被拒时不写账');

  const ok = perchRemember({ text: '本人重判', kind: 'judgment', stance: 'adopt', refs: ['old-a'] }, deps({ toolUseId: 'call-self', herSelf: true }));
  assert.equal(ok.ok, true);
  const written = readEvents(file).at(-1);
  assert.ok(written.tags.includes('stance:adopt'));
  assert.ok(written.tags.includes(LEGACY_REVIEW_SELF_TAG), '本人写入自动带标记');

  // 不是针对旧判断出处的普通 judgment 不受影响，也不带复核标记。
  writeNote({ file, kind: 'judgment', body: '另一条原话', refs: [], id: 'other-1', now: () => new Date('2026-12-22T03:30:00.000Z') });
  const plain = perchRemember({ text: '普通判断', kind: 'judgment', refs: ['other-1'] }, deps({ toolUseId: 'call-plain' }));
  assert.equal(plain.ok, true);
  assert.equal(readEvents(file).at(-1).tags.includes(LEGACY_REVIEW_SELF_TAG), false);
});
