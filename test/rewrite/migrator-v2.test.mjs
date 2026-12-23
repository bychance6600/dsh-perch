// 旧账迁移器 v2 回归：预览/坏行确认/类型映射/权限只收不放/自检/切换/退回/配置/media/旧版参考/真实路由。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planMigration, previewMigration, applyMigration, rollbackMigration, migrationPaths, migrationStatus, convertOldEvent, mappedAudience, parseLegacyLines } from '../../src/migrator.js';
import { openLedger } from '../../src/ledger.js';
import { makeEvent } from '../../src/event.js';
import { readEvents } from '../../src/snapshot.js';
import { readDiaries } from '../../src/diaryread.js';
import { legacyViewFile } from '../../src/legacyview.js';
import { apply } from '../../plugin/index.js';

const TS = '2026-12-01T10:00:00.000+08:00';
const NOW = new Date('2026-12-21T00:00:00Z');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-migv2-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const oldEv = (id, type, extra = {}) => ({ id, ts: TS, type, text: `正文-${id}`, ...extra });

function writeFixture(oldRoot, { withUnknown = false, root = false } = {}) {
  fs.mkdirSync(path.join(oldRoot, 'home'), { recursive: true });
  fs.mkdirSync(path.join(oldRoot, 'diary'), { recursive: true });
  fs.mkdirSync(path.join(oldRoot, 'media'), { recursive: true });
  const lines = [
    oldEv('m1', 'meta', { text: '系统流水不进新账' }),
    oldEv('u1', 'utterance', { text: '公开说的', visibility: 'public' }),
    oldEv('u2', 'utterance', { text: '私聊回陌生人', visibility: 'private', origin: 'self', person: 'guest-1' }),
    oldEv('u3', 'utterance', { text: '私聊回主人', visibility: 'private', origin: 'self', person: 'owner-1' }),
    oldEv('h1', 'heard', { text: '主人说：你就叫小星', origin: 'owner', visibility: 'private', person: 'owner-1' }),
    oldEv('h2', 'heard', { text: '群里听见的', origin: 'guest', person: 'g2', visibility: 'public' }),
    oldEv('h3', 'heard', { text: '没有可见性字段的旧话', origin: 'owner' }),
    oldEv('v1', 'voice', { text: '别人说的话', visibility: 'private', origin: 'guest', person: 'g3' }),
    oldEv('r1', 'revise', { text: '我改口了', verdict: 'refuted', refs: ['u1'], visibility: 'public' }),
    oldEv('rf1', 'refusal', { text: '我不愿意', visibility: 'public' }),
    oldEv('re1', 'reunion', { text: '又见面了', visibility: 'public' }),
    oldEv('n1', 'narration', { text: '我对自己有个说法', visibility: 'owner' }),
    oldEv('q1', 'openq', { text: '这是为什么', visibility: 'public' }),
    oldEv('qc1', 'openq-close', { how: 'resolved', openqId: 'q1', text: '想通了', visibility: 'public' }),
    oldEv('qc2', 'openq-close', { how: 'stale', openqId: 'q1', text: '放下了', visibility: 'public' }),
    oldEv('a1', 'ask', { text: '我能问一句吗', visibility: 'public' }),
    oldEv('go1', 'grant_offer', { text: '想请你答应一件事', visibility: 'public' }),
    oldEv('an1', 'answer', { text: '可以', visibility: 'private', person: 'owner-1' }),
    oldEv('g1', 'grant', { text: '答应了', visibility: 'private', person: 'owner-1' }),
    oldEv('ab1', 'absence', { text: '冷落了一天', visibility: 'owner' }),
    oldEv('s1', 'seed', { text: '起点', visibility: 'owner' }),
    oldEv('nm1', 'named', { text: '旧名', named: { name: '旧名', source: 'owner', via: '你就叫旧名' }, visibility: 'owner' }),
    oldEv('nm2', 'named', { name: '平铺旧名', source: 'self', visibility: 'owner' }),
    oldEv('d1', 'diary', { text: '旧账里的日记事件', visibility: 'owner' }),
    oldEv('dr1', 'dream', { text: '一个梦', visibility: 'owner' }),
    oldEv('t1', 'test', { text: '测试记录', visibility: 'owner' }),
    oldEv('rfx1', 'reflect', { text: '反思记录', visibility: 'owner' }),
    { id: 'sc1', ts: TS, type: 'utterance', text: '', flags: ['scrubbed'], visibility: 'public' },
    oldEv('badts', 'utterance', { ts: '2026-12-01T10:00:00', text: '没有时区' }),
  ];
  if (withUnknown) lines.push(oldEv('unk1', 'strange-type', { text: '还不认识' }));
  const raw = `${lines.map((x) => JSON.stringify(x)).join('\n')}\n{不是 json}\n${JSON.stringify({ ts: TS, type: 'utterance', text: '没有编号' })}\n${JSON.stringify(lines[1])}\n`;
  fs.writeFileSync(path.join(oldRoot, 'events.jsonl'), raw);
  fs.writeFileSync(path.join(oldRoot, 'config.json'), JSON.stringify({
    wakesPerDay: 2, window: ['09:00', '21:00'],
    channels: { qq: { wsUrl: 'ws://127.0.0.1:3001', accessToken: 'OLD-SECRET-TOKEN', ownerId: 'owner-1' } },
    avoid: { keep: true }, version: 1, createdAt: 1,
  }));
  fs.writeFileSync(path.join(oldRoot, 'snapshot.json'), JSON.stringify({
    model: { name: 'SNAPSHOT_WRONG_NAME', beliefs: [{ id: 'b1', text: '旧版判断', refs: ['u1'] }], refusals: [{ what: '不碰旧事', quote: 'h1' }] },
  }));
  fs.writeFileSync(path.join(oldRoot, 'people.json'), JSON.stringify({ people: { p1: { id: 'p1', name: '甲', impression: '旧印象', impressionHistory: [{ text: '旧历史', at: 1 }] } } }));
  fs.writeFileSync(path.join(oldRoot, 'notes.json'), JSON.stringify({ notes: [{ id: 'n1', text: '旧便签', at: 2 }] }));
  fs.writeFileSync(path.join(oldRoot, 'worldbook.json'), JSON.stringify({ entries: [{ id: 'w1', keys: ['猫'], text: '养过一只猫', enabled: true }, { keys: ['狗'], text: '停用条目', enabled: false }] }));
  fs.writeFileSync(path.join(oldRoot, 'home', '她的身份.md'), '旧身份文档');
  fs.writeFileSync(path.join(oldRoot, 'diary', '2026-12-02.md'), '旧日记文件正文');
  fs.writeFileSync(path.join(oldRoot, 'media', 'a.bin'), 'media-bytes');
  return raw;
}

const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
function hostCtx(routes = []) {
  const disposers = [];
  const ctx = {
    webServer: { register(r) { routes.push(r); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; }, restrict() { return () => {}; } },
    systemPrompt: { section() { return () => {}; }, context() { return () => {}; } },
    on() { return () => {}; },
    get() { return undefined; },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
  };
  return { ctx, dispose() { for (const d of disposers.splice(0)) { try { d(); } catch { /* 清理不抛 */ } } } };
}

test('预览：坏行清单/未知类型/系统流水/自检与确定性，且不写任何新文件', (t) => {
  const base = tmp(t), oldRoot = path.join(base, 'old'), newRoot = path.join(base, 'new');
  writeFixture(oldRoot, { withUnknown: true });
  const srcBefore = fs.readFileSync(path.join(oldRoot, 'events.jsonl'), 'utf8');
  const p = previewMigration({ oldRoot, newRoot, now: NOW });
  assert.equal(p.ok, true);
  assert.equal(p.ready, false);
  assert.deepEqual(p.unknownTypes.map((x) => x.type), ['strange-type']);
  assert.deepEqual(p.badLines.map((b) => b.why), ['bad-ts', 'bad-json', 'bad-id', 'duplicate-id']);
  assert.equal(p.counts.skippedMeta, 1, 'meta 不进新账');
  assert.equal(p.counts.migratedOld + p.counts.skippedMeta + p.counts.badLines + p.counts.unknownTypeEvents, p.counts.sourceTotal);
  assert.equal(p.selfCheck.checks.countsBalance, true);
  assert.equal(p.selfCheck.checks.deterministic, true);
  assert.equal(p.selfCheck.pass, true);
  assert.equal(p.phase, 'idle');
  assert.equal(p.migrated, false);
  assert.equal(p.canRollback, false);
  assert.equal(fs.existsSync(path.join(newRoot, 'ledger', 'events.jsonl')), false, '预览不写新账');
  assert.equal(fs.existsSync(path.join(newRoot, 'migration', 'report.json')), false, '预览不写报告');
  assert.equal(fs.readFileSync(path.join(oldRoot, 'events.jsonl'), 'utf8'), srcBefore, '旧账只读不改');
  // 去掉未知类型后可切，但仍需确认坏行
  const lines = srcBefore.split('\n').filter((l) => !l.includes('strange-type'));
  fs.writeFileSync(path.join(oldRoot, 'events.jsonl'), lines.join('\n'));
  const p2 = previewMigration({ oldRoot, newRoot, now: NOW });
  assert.equal(p2.selfCheck.pass, true);
  assert.equal(p2.ready, false, '坏行未确认不能切');
  assert.equal(p2.unconfirmedBadLines.length, 4);
  const p3 = planMigration({ oldRoot, newRoot, now: NOW, discardBadLines: p2.badLines.map((b) => b.line) });
  assert.equal(p3.ready, true);
});

test('类型映射与权限：逐类核对，可见范围只收不放', () => {
  const at = NOW.toISOString();
  const c = (id, type, extra = {}) => convertOldEvent(oldEv(id, type, extra), { at, ownerIds: new Set(['owner-1']) }).event;
  const u1 = c('u1', 'utterance', { text: '原样', visibility: 'public' });
  assert.equal(u1.type, 'utterance'); assert.equal(u1.action, 'say'); assert.equal(u1.source.kind, 'her');
  assert.deepEqual(u1.audience, { kind: 'public', id: null });
  assert.ok(u1.tags.includes('old-account') && u1.tags.includes('old-type:utterance'));
  assert.equal(u1.body, '原样');
  assert.equal(u1.recorded_at, at);
  const u2 = c('u2', 'utterance', { visibility: 'private', origin: 'self', person: 'guest-1' });
  assert.deepEqual([u2.audience.kind, u2.audience.id], ['person', 'guest-1']);
  const u3 = c('u3', 'utterance', { visibility: 'private', origin: 'self', person: 'owner-1' });
  assert.deepEqual(u3.audience, { kind: 'owner', id: null });
  const h1 = c('h1', 'heard', { origin: 'owner', visibility: 'private', person: 'owner-1' });
  assert.equal(h1.type, 'see'); assert.equal(h1.action, 'see'); assert.deepEqual(h1.source, { kind: 'owner', person_id: null }); assert.deepEqual(h1.audience, { kind: 'owner', id: null });
  const h2 = c('h2', 'heard', { origin: 'guest', person: 'g2', visibility: 'public' });
  assert.deepEqual(h2.source, { kind: 'other', person_id: 'g2' }); assert.deepEqual(h2.audience, { kind: 'public', id: null });
  const h3 = c('h3', 'heard', { origin: 'owner' });
  assert.deepEqual(h3.audience, { kind: 'owner', id: null }, '缺 visibility 默认 owner');
  const v1 = c('v1', 'voice', { visibility: 'private', origin: 'guest', person: 'g3' });
  assert.equal(v1.type, 'see'); assert.deepEqual(v1.source, { kind: 'other', person_id: null }); assert.deepEqual(v1.audience, { kind: 'public', id: null });
  const r1 = c('r1', 'revise', { verdict: 'refuted', refs: ['u1'], visibility: 'public' });
  assert.equal(r1.type, 'revise'); assert.equal(r1.action, 'think'); assert.ok(r1.tags.includes('refuted')); assert.deepEqual(r1.refs, ['u1']);
  const rf = c('rf1', 'refusal', { visibility: 'public' });
  assert.equal(rf.type, 'refusal'); assert.equal(rf.action, 'think');
  assert.equal(c('re1', 'reunion', { visibility: 'public' }).type, 'reunion');
  const n1 = c('n1', 'narration', { visibility: 'owner' });
  assert.equal(n1.type, 'think'); assert.ok(n1.tags.includes('self-statement'));
  const q1 = c('q1', 'openq', { visibility: 'public' });
  assert.ok(q1.tags.includes('question'));
  const qc1 = c('qc1', 'openq-close', { how: 'resolved', openqId: 'q1', visibility: 'public' });
  assert.equal(qc1.source.kind, 'system'); assert.ok(qc1.tags.includes('question-answered')); assert.deepEqual(qc1.refs, ['q1']);
  const qc2 = c('qc2', 'openq-close', { how: 'stale', openqId: 'q1', visibility: 'public' });
  assert.ok(qc2.tags.includes('question-dropped'));
  assert.equal(c('a1', 'ask', { visibility: 'public' }).type, 'utterance');
  assert.equal(c('go1', 'grant_offer', { visibility: 'public' }).action, 'say');
  const an1 = c('an1', 'answer', { visibility: 'owner' });
  assert.equal(an1.type, 'see'); assert.deepEqual(an1.source, { kind: 'owner', person_id: null });
  assert.equal(c('g1', 'grant', { visibility: 'owner' }).type, 'see');
  assert.equal(c('ab1', 'absence', { visibility: 'owner' }).type, 'think');
  assert.equal(c('s1', 'seed', { visibility: 'owner' }).source.kind, 'system');
  const nm1 = c('nm1', 'named', { named: { name: '旧名', source: 'owner', via: '你就叫旧名' }, visibility: 'owner' });
  assert.equal(nm1.type, 'think'); assert.ok(nm1.tags.includes('old-named') && nm1.tags.includes('old-name:旧名') && nm1.tags.includes('old-name-source:owner'));
  const nm2 = c('nm2', 'named', { name: '平铺旧名', source: 'self', visibility: 'owner' });
  assert.ok(nm2.tags.includes('old-name:平铺旧名') && nm2.tags.includes('old-name-source:self'));
  const scr = c('sc1', 'utterance', { text: '', flags: ['scrubbed'], visibility: 'public' });
  assert.equal(scr.body, '（旧账已脱敏）'); assert.ok(scr.tags.includes('scrubbed')); assert.equal(scr.fidelity, 'summary');
  for (const type of ['diary', 'dream', 'test', 'reflect']) {
    const e = c(type, type, { visibility: 'public' });
    assert.equal(e.type, 'think'); assert.ok(e.tags.includes(`old-type:${type}`));
  }
  assert.equal(convertOldEvent(oldEv('m1', 'meta'), { at }).kind, 'meta');
  assert.equal(convertOldEvent({ id: 'x', ts: TS, text: '缺类型' }, { at }).why, 'bad-old');
  assert.equal(mappedAudience({ visibility: 'private', origin: 'guest', person: 'g1' }).kind, 'person');
  assert.equal(mappedAudience({ visibility: 'private', origin: 'self', person: 'owner-1' }, new Set(['owner-1'])).kind, 'owner');
  assert.equal(mappedAudience({ visibility: 'private', origin: 'self', person: 'g1' }, new Set(['owner-1'])).kind, 'person');
  assert.equal(mappedAudience({}).kind, 'owner');
  assert.equal(parseLegacyLines('{bad}\n').badLines[0].why, 'bad-json');
});

test('切换：坏行必须确认、未知类型拒、成功后新账/报告/extras/旧版参考/配置/media 齐全，旧账原样', (t) => {
  const base = tmp(t), oldRoot = path.join(base, 'old'), newRoot = path.join(base, 'new');
  const src = writeFixture(oldRoot, { withUnknown: true });
  const u = applyMigration({ oldRoot, newRoot, now: NOW, discardBadLines: [] });
  assert.equal(u.ok, false); assert.equal(u.why, 'unsupported-types');
  assert.equal(fs.existsSync(path.join(newRoot, 'ledger', 'events.jsonl')), false);
  assert.equal(fs.readFileSync(path.join(oldRoot, 'events.jsonl'), 'utf8'), src, '失败不动旧账');
  const noUnknown = src.split('\n').filter((l) => !l.includes('strange-type')).join('\n');
  fs.writeFileSync(path.join(oldRoot, 'events.jsonl'), noUnknown);
  const p0 = planMigration({ oldRoot, newRoot, now: NOW });
  assert.equal(p0.ready, false, '坏行未确认不能切');
  const p = planMigration({ oldRoot, newRoot, now: NOW, discardBadLines: p0.badLines.map((b) => b.line) });
  assert.equal(p.ready, true, '确认坏行后可切');
  const unconfirmed = applyMigration({ oldRoot, newRoot, now: NOW, discardBadLines: [] });
  assert.equal(unconfirmed.ok, false); assert.equal(unconfirmed.why, 'bad-lines-unconfirmed');
  assert.deepEqual(unconfirmed.unconfirmedBadLines, p.badLines.map((b) => b.line));
  const bad = applyMigration({ oldRoot, newRoot, now: NOW, discardBadLines: [999] });
  assert.equal(bad.ok, false); assert.equal(bad.why, 'bad-lines-unconfirmed');
  const discard = p.badLines.map((b) => b.line);
  const r = applyMigration({ oldRoot, newRoot, now: NOW, discardBadLines: discard });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.phase, 'verified');
  assert.equal(fs.readFileSync(path.join(oldRoot, 'events.jsonl'), 'utf8'), noUnknown, '旧账字节未改');
  const ledgerFile = path.join(newRoot, 'ledger', 'events.jsonl');
  const evs = readEvents(ledgerFile);
  assert.equal(evs.length, r.counts.migratedTotal);
  assert.equal(openLedger({ file: ledgerFile, migrationGuard: false }).verifyChain().ok, true);
  const byId = new Map(evs.map((e) => [e.id, e]));
  assert.equal(byId.has('m1'), false, 'meta 不进新账');
  assert.ok(evs.every((e) => e.tags.includes('old-account') && e.tags.some((x) => x.startsWith('old-type:'))));
  assert.equal(byId.get('u1').body, '公开说的');
  assert.deepEqual(byId.get('u2').audience, { kind: 'person', id: 'guest-1' });
  assert.deepEqual(byId.get('v1').audience, { kind: 'public', id: null });
  assert.equal(byId.get('v1').source.kind, 'other');
  assert.ok(byId.get('r1').tags.includes('refuted'));
  assert.ok(byId.get('n1').tags.includes('self-statement'));
  assert.ok(byId.get('qc1').tags.includes('question-answered'));
  assert.ok(byId.get('qc2').tags.includes('question-dropped'));
  assert.equal(byId.get('sc1').body, '（旧账已脱敏）');
  assert.ok(byId.get('nm1').tags.includes('old-named') && byId.get('nm1').tags.includes('old-name:旧名'));
  assert.equal(byId.get('nm2').tags.includes('old-name:平铺旧名'), true);
  const diaryEv = evs.find((e) => e.tags.includes('diary') && e.body === '旧日记文件正文');
  assert.ok(diaryEv, '旧日记按日期成 diary 事件');
  assert.equal(diaryEv.source.kind, 'her'); assert.deepEqual(diaryEv.audience, { kind: 'owner', id: null });
  assert.equal(readDiaries(evs, { viewer: 'owner', instanceId: 'o1' }).items.some((x) => x.body.includes('旧日记文件正文')), true);
  const wbEv = evs.find((e) => e.tags.includes('knowledge') && e.body === '养过一只猫');
  assert.ok(wbEv, '旧世界书启用条目成知识事件');
  assert.equal(evs.some((e) => e.body === '停用条目'), false, '停用条目不进新账');
  assert.equal(evs.some((e) => e.type === 'judgment'), false, '旧派生不进新账');
  assert.equal(evs.some((e) => e.body === '旧版判断'), false, '旧快照判断不进新账');
  assert.equal(evs.some((e) => e.type === 'see' && e.body === '旧版判断'), false);
  assert.equal(evs.some((e) => e.ts === TS), true, '时间保留');
  // 报告与 extras
  const report = JSON.parse(fs.readFileSync(path.join(newRoot, 'migration', 'report.json'), 'utf8'));
  assert.equal(report.counts.migratedTotal, evs.length);
  assert.equal(report.badLines.every((b) => b.discarded === true), true);
  assert.equal(report.config.ok, true);
  assert.equal(report.config.secrets, 1);
  const extras = fs.readFileSync(path.join(newRoot, 'migration', 'legacy-extras.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(extras.some((x) => x.id === 'nm1' && x.extras.named && x.extras.named.name === '旧名'), '旧结构留底在 extras');
  // 旧版参考件
  const lvText = fs.readFileSync(legacyViewFile(newRoot), 'utf8');
  const lv = JSON.parse(lvText);
  assert.equal(lv.ownerOnly, true);
  assert.ok(lv.warning.includes('旧版'));
  assert.equal(lv.judgments.length, 1);
  assert.equal(lv.judgments[0].quotes[0].text, '公开说的');
  assert.equal(lv.impressions.length, 1);
  assert.equal(lv.notes.length, 1);
  assert.equal(lv.boundaries.length, 1);
  assert.equal(lv.identityDocs.length, 1);
  assert.deepEqual(lv.legacyNames.map((x) => x.name).sort(), ['平铺旧名', '旧名'].sort());
  assert.equal(lvText.includes('SNAPSHOT_WRONG_NAME'), false, '旧快照名字不搬进新家');
  assert.equal(lv.initialSettings.length, 0);
  // 配置/media
  const cfgText = fs.readFileSync(path.join(newRoot, 'config.json'), 'utf8');
  assert.equal(cfgText.includes('OLD-SECRET-TOKEN'), false, '凭据不搬明文');
  const cfg = JSON.parse(cfgText);
  assert.equal(cfg.day.wakesPerDay, 2);
  assert.equal(cfg.day.windowStart, '09:00');
  assert.equal(cfg.qq.bridgeUrl, undefined, 'QQ 桥配置归宿主 config.qq，不写进设置');
  assert.equal(report.config.qqBridgeNotMigrated, true, '报告如实标出旧 QQ 桥地址未迁移');
  assert.equal(fs.readFileSync(path.join(oldRoot, 'config.json'), 'utf8').includes('OLD-SECRET-TOKEN'), true, '旧根配置只读不改');
  assert.equal(fs.readFileSync(path.join(newRoot, 'media', 'a.bin'), 'utf8'), 'media-bytes');
  assert.equal(r.canRollback, true);
  // 目标已有非空新账时阻止
  const again = applyMigration({ oldRoot, newRoot, now: NOW, discardBadLines: discard });
  assert.equal(again.ok, false); assert.equal(again.why, 'already-migrated');
});

test('退回：没写新事件前可退回；写进新事件后只能前滚', (t) => {
  const base = tmp(t), oldRoot = path.join(base, 'old'), newRoot = path.join(base, 'new');
  const src = writeFixture(oldRoot);
  const p = planMigration({ oldRoot, newRoot, now: NOW });
  const r = applyMigration({ oldRoot, newRoot, now: NOW, discardBadLines: p.badLines.map((b) => b.line) });
  assert.equal(r.ok, true, JSON.stringify(r));
  const target = path.join(newRoot, 'ledger', 'events.jsonl');
  const before = previewMigration({ oldRoot, newRoot, now: NOW });
  assert.equal(before.phase, 'verified'); assert.equal(before.migrated, true); assert.equal(before.canRollback, true);
  const rb = rollbackMigration({ oldRoot, newRoot });
  assert.equal(rb.ok, true, JSON.stringify(rb));
  assert.equal(rb.phase, 'rollback-done');
  assert.equal(fs.existsSync(target), false, '退回后新账移除');
  assert.equal(fs.readFileSync(path.join(oldRoot, 'events.jsonl'), 'utf8'), src, '旧账仍在');
  const after = previewMigration({ oldRoot, newRoot, now: NOW });
  assert.equal(after.phase, 'rollback-done'); assert.equal(after.migrated, false); assert.equal(after.canRollback, false);
  // 返回旧版后可重新迁移
  const r2 = applyMigration({ oldRoot, newRoot, now: NOW, discardBadLines: p.badLines.map((b) => b.line) });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  // 新账开始写入后拒绝退回
  const ev = makeEvent({ id: 'new-after', turn_id: 't', type: 'utterance', ts: '2026-12-21T01:00:00Z', body: '迁完后新写的', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, action: 'say' });
  openLedger({ file: target }).append(ev);
  const rb2 = rollbackMigration({ oldRoot, newRoot });
  assert.equal(rb2.ok, false); assert.equal(rb2.why, 'new-events-exist');
  assert.ok(readEvents(target).some((x) => x.id === 'new-after'), '新事件保留');
  const pre = previewMigration({ oldRoot, newRoot, now: NOW });
  assert.equal(pre.canRollback, false);
});

test('同根迁移：旧账不动；配置白名单合并且明文令牌被剥掉；旧顶层环境键保留', (t) => {
  const root = tmp(t);
  writeFixture(root);
  const oldRaw = fs.readFileSync(path.join(root, 'events.jsonl'), 'utf8');
  const p0 = planMigration({ root: root, now: NOW });
  assert.equal(p0.paths.sourceFile, path.join(root, 'events.jsonl'));
  assert.equal(p0.paths.targetFile, path.join(root, 'ledger', 'events.jsonl'));
  assert.equal(p0.ready, false);
  const p = planMigration({ root: root, now: NOW, discardBadLines: p0.badLines.map((b) => b.line) });
  assert.equal(p.ready, true);
  const r = applyMigration({ root: root, now: NOW, discardBadLines: p.badLines.map((b) => b.line) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(fs.readFileSync(path.join(root, 'events.jsonl'), 'utf8'), oldRaw, '旧账原样');
  assert.ok(readEvents(path.join(root, 'ledger', 'events.jsonl')).length > 0);
  const cfgText = fs.readFileSync(path.join(root, 'config.json'), 'utf8');
  assert.equal(cfgText.includes('OLD-SECRET-TOKEN'), false, '同根也不留明文令牌');
  const cfg = JSON.parse(cfgText);
  assert.equal(cfg.day.wakesPerDay, 2);
  assert.equal(cfg.qq.bridgeUrl, undefined, '同根也不把旧 QQ 桥地址写进死设置');
  assert.equal(cfg.channels.qq.wsUrl, 'ws://127.0.0.1:3001');
  assert.deepEqual(cfg.avoid, { keep: true }, '无关旧顶层键保留');
  assert.equal('accessToken' in (cfg.channels.qq || {}), false);
  assert.equal(r.config.strippedPlaintextSecrets, 1);
});

test('真实路由：/perch/api/migrate owner-only、GET 预览、POST 确认迁移与退回、坏参数', async (t) => {
  const base = tmp(t), oldRoot = path.join(base, 'old'), newRoot = path.join(base, 'new');
  writeFixture(oldRoot);
  const routes = [];
  const h = hostCtx(routes);
  t.after(() => h.dispose());
  apply(h.ctx, { settingsRoot: newRoot, ledgerFile: path.join(newRoot, 'ledger', 'events.jsonl'), migrationRoots: { root: newRoot, oldRoot, newRoot }, workspaceRoot: base, capabilities: {} });
  const route = routes.find((r) => r && r.path === '/perch/api/migrate');
  assert.ok(route, 'migrate 路由已注册');
  assert.notEqual(route.auth, 'anonymous');
  const call = async (method, body, peer) => {
    const res = resOf();
    const req = { method, url: '/perch/api/migrate', body };
    await route.handler(req, res, peer);
    return { s: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  assert.equal((await call('GET', undefined, { authenticated: false })).s, 401);
  assert.equal((await call('POST', { action: 'migrate' }, { authenticated: true, viewer: 'guest', instanceId: 'g' })).s, 403);
  const g = await call('GET');
  assert.equal(g.s, 200);
  assert.equal(g.j.ok, true); assert.equal(g.j.ready, false); assert.equal(g.j.badLines.length, 4);
  assert.equal(fs.existsSync(path.join(newRoot, 'ledger', 'events.jsonl')), false, '预览不写盘');
  const badArg = await call('POST', { action: 'migrate', discardBadLines: 'nope' });
  assert.equal(badArg.s, 400); assert.equal(badArg.j.reason, 'bad-args');
  const oldApply = await call('POST', { action: 'apply', discardBadLines: [] });
  assert.deepEqual([oldApply.s, oldApply.j.reason], [400, 'bad-args'], '旧 apply 别名已移除，只认 migrate');
  const pv = await call('POST', { action: 'preview' });
  assert.deepEqual([pv.s, pv.j.ok, pv.j.ready], [200, true, false], '公开的 POST preview 仍可用');
  const unconf = await call('POST', { action: 'migrate', discardBadLines: [] });
  assert.equal(unconf.s, 409); assert.equal(unconf.j.reason, 'bad-lines-unconfirmed');
  const lines = g.j.badLines.map((b) => b.line);
  const ok = await call('POST', { action: 'migrate', discardBadLines: lines });
  assert.equal(ok.s, 200, JSON.stringify(ok.j)); assert.equal(ok.j.ok, true); assert.equal(ok.j.phase, 'verified');
  const g2 = await call('GET');
  assert.equal(g2.j.migrated, true); assert.equal(g2.j.canRollback, true);
  const rb = await call('POST', { action: 'rollback' });
  assert.equal(rb.s, 200); assert.equal(rb.j.phase, 'rollback-done');
  assert.equal(fs.existsSync(path.join(newRoot, 'ledger', 'events.jsonl')), false);
  const nope = await call('POST', { action: 'nope' });
  assert.equal(nope.s, 400);
});

test('真实路由：空数据根（无旧版 events.jsonl）GET/POST preview 返回 200 空状态；migrate 仍 400 no-legacy-ledger', async (t) => {
  const base = tmp(t), oldRoot = path.join(base, 'empty-old'), newRoot = path.join(base, 'new');
  const routes = [];
  const h = hostCtx(routes);
  t.after(() => h.dispose());
  apply(h.ctx, { settingsRoot: newRoot, ledgerFile: path.join(newRoot, 'ledger', 'events.jsonl'), migrationRoots: { root: newRoot, oldRoot, newRoot }, workspaceRoot: base, capabilities: {} });
  const route = routes.find((r) => r && r.path === '/perch/api/migrate');
  const call = async (method, body) => {
    const res = resOf();
    const req = { method, url: '/perch/api/migrate', body };
    await route.handler(req, res);
    return { s: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
  };
  const oldApply = await call('POST', { action: 'apply', discardBadLines: [] });
  assert.deepEqual([oldApply.s, oldApply.j.reason], [400, 'bad-args']);
  for (const [method, body] of [['GET', undefined], ['POST', { action: 'preview' }]]) {
    const r = await call(method, body);
    assert.equal(r.s, 200, JSON.stringify(r.j));
    assert.equal(r.j.ok, true); assert.equal(r.j.emptyLegacy, true); assert.equal(r.j.sourceExists, false);
    assert.equal(r.j.ready, false); assert.equal(r.j.migrated, false); assert.equal(r.j.targetExists, false);
    assert.deepEqual(r.j.badLines, []); assert.deepEqual(r.j.unknownTypes, []); assert.equal(r.j.counts.migratedOld, 0);
  }
  const mig = await call('POST', { action: 'migrate', discardBadLines: [] });
  assert.equal(mig.s, 400); assert.equal(mig.j.reason, 'no-legacy-ledger');
  assert.equal(fs.existsSync(path.join(newRoot, 'ledger', 'events.jsonl')), false, '空根预览/失败迁移不写新账');
});


function undoFixture(t) {
  const d = tmp(t), opts = { oldRoot: path.join(d, 'old'), newRoot: path.join(d, 'new'), now: NOW };
  const p = migrationPaths(opts), media = path.join(opts.newRoot, 'media', 'original.bin');
  for (const root of [opts.oldRoot, opts.newRoot]) fs.mkdirSync(path.join(root, 'media'), { recursive: true });
  fs.writeFileSync(p.sourceFile, JSON.stringify(oldEv('a', 'heard', { origin: 'owner', visibility: 'private' })) + '\n');
  fs.writeFileSync(path.join(opts.oldRoot, 'config.json'), JSON.stringify({ wakesPerDay: 2 }));
  fs.writeFileSync(p.configFile, JSON.stringify({ day: { wakesPerDay: 1 }, keep: true }));
  fs.writeFileSync(path.join(opts.oldRoot, 'media', 'original.bin'), 'source media');
  fs.writeFileSync(media, 'previous media');
  return { opts, p, media };
}

test('参考件落盘失败不报 verified，恢复被覆盖设置和媒体，也不留下半迁移账本', (t) => {
  const { opts, p, media } = undoFixture(t);
  const fsImpl = { ...fs, renameSync(from, to) { if (to === p.legacyViewFile) throw new Error('injected reference failure'); return fs.renameSync(from, to); } };
  assert.equal(applyMigration({ ...opts, fsImpl }).why, 'migration-legacy-view-write-failed');
  assert.equal(migrationStatus(opts).phase, 'failed');
  assert.equal(fs.existsSync(p.targetFile), false);
  assert.equal(fs.existsSync(p.legacyViewFile), false);
  assert.equal(fs.readFileSync(media, 'utf8'), 'previous media');
  assert.deepEqual(JSON.parse(fs.readFileSync(p.configFile, 'utf8')), { day: { wakesPerDay: 1 }, keep: true });
});

test('回滚状态写失败时保留完整新账与迁移文件，成功重试才还原', (t) => {
  const { opts, p, media } = undoFixture(t);
  assert.equal(applyMigration(opts).ok, true);
  const before = fs.readFileSync(p.targetFile, 'utf8');
  const fsImpl = { ...fs, renameSync(from, to) { if (to === p.stateFile) throw new Error('injected state failure'); return fs.renameSync(from, to); } };
  assert.equal(rollbackMigration({ ...opts, fsImpl }).why, 'state-write-failed');
  assert.equal(migrationStatus(opts).phase, 'verified');
  assert.equal(fs.readFileSync(p.targetFile, 'utf8'), before);
  assert.equal(fs.existsSync(p.legacyViewFile), true);
  assert.equal(fs.readFileSync(media, 'utf8'), 'source media');
  assert.equal(JSON.parse(fs.readFileSync(p.configFile, 'utf8')).day.wakesPerDay, 2);
  assert.equal(rollbackMigration(opts).ok, true);
  assert.equal(migrationStatus(opts).phase, 'rollback-done');
  assert.equal(fs.existsSync(p.targetFile), false);
  assert.equal(fs.existsSync(p.legacyViewFile), false);
  assert.equal(fs.existsSync(p.reportFile), false);
  assert.equal(fs.readFileSync(media, 'utf8'), 'previous media');
  assert.deepEqual(JSON.parse(fs.readFileSync(p.configFile, 'utf8')), { day: { wakesPerDay: 1 }, keep: true });
});

test('回滚不能覆盖迁移后改过的媒体', (t) => {
  const { opts, p, media } = undoFixture(t);
  assert.equal(applyMigration(opts).ok, true);
  fs.writeFileSync(media, 'post migration change');
  assert.equal(rollbackMigration(opts).why, 'migration-files-changed');
  assert.equal(migrationStatus(opts).phase, 'verified');
  assert.equal(fs.existsSync(p.targetFile), true);
  assert.equal(fs.readFileSync(media, 'utf8'), 'post migration change');
});
