// T-131 · P4-H：全链隔离复核（合成临时账本、模拟入站/桥；不接真实 QQ/DSH、不外发、不碰真实数据目录）。
// 覆盖 S 矩阵（冷建/热追加/重启/缓存失效/换主体与房间/撤权/删除/重置/坏尾/补记）、F-a/F-b 与体验卡取证所需的入口现场。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openLedger, setLifecycleWriteFence } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { observe, herSpeak, writeNote, startEpisode } from '../../src/capture.js';
import { perchRemember, perchRecall } from '../../src/toolnotes.js';
import { presentAffectPrompt, clearAffectEventsCache, autoReplyDeliveryRecorder } from '../../plugin/index.js';
import { affectPresentation } from '../../src/affectpresent.js';
import { presentWill } from '../../src/l2wirepresent.js';
import { willState } from '../../src/will.js';
import { buildWakeContextInput, buildSituationText } from '../../src/wakecontext.js';
import { selectWakeContext, buildOwnTurnContent } from '../../src/ownturn.js';
import { associateMatterEvents } from '../../src/matterlink.js';
import { resumeProjection } from '../../src/relation.js';
import { coreMemoriesOf, presentRelevantGrowth, findMissedTeachings } from '../../src/growthloop.js';
import {
  claimDelivery, finishDelivery, cancelDelivery, deliveryRecoveryReport, deliveryRootIdOf,
  recordLateReceipt, deliveryRootStateOf,
} from '../../src/deliverysemantics.js';
import { perchSay } from '../../src/toolsay.js';
import { createQqWaker } from '../../src/qqwake.js';
import { ingestInbound, inboundIdentityOf, messageDedupeKey } from '../../src/inboundflow.js';

const H_T0 = '2026-12-31T01:00:00.000Z';
const hAt = (min) => new Date(Date.parse(H_T0) + min * 60000);
const hTmp = (t, tag = 'p4h') => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-' + tag + '-'));
  t.after(() => { try { clearAffectEventsCache(join(dir, 'events.jsonl')); } catch { /* ignore */ } try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
};
const hBase = (over = {}) => ({
  turn_id: 't-h', type: 'utterance', action: 'say', ts: H_T0, recorded_at: H_T0, body: '', refs: [], tags: [],
  fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, taint: null, taint_refs: [], ...over,
});

test('H-AC1/S 感受链 A→B→G0：真实写入→提示→热追加删除→清缓存/重启→换人/撤权→重置→坏尾/截断/断链→补记一致', (t) => {
  const dir = hTmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const reader = { viewer: 'owner', instanceId: 'h' };
  const cfg = (over = {}) => ({ ledgerFile: file, instanceId: 'h', ...over });
  // A：真实 observe→perch_remember 写入两条有依据的报告（真实工具入口）
  const see1 = observe({ file, from: { kind: 'world', person_id: null }, body: '合成经历：听主人说今天很累', now: () => hAt(0) });
  const r1 = perchRemember({ text: '听你说完，我有点难过', kind: 'affect-report', refs: [see1.id] }, { file, now: () => hAt(1), reader, herSelf: true, toolUseId: 'h-rep-1' });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const see2 = observe({ file, from: { kind: 'world', person_id: null }, body: '合成经历：后来聊了晚饭', now: () => hAt(2) });
  const r2 = perchRemember({ text: '晚饭后轻松了一点', kind: 'affect-report', refs: [see2.id] }, { file, now: () => hAt(3), reader, herSelf: true, toolUseId: 'h-rep-2' });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  // B：真实提示入口出现原句与日期，预算 ≤480 字；不写标签/分数
  const initial = presentAffectPrompt(cfg());
  assert.ok(initial.includes('听你说完，我有点难过') && initial.includes('晚饭后轻松了一点'), initial);
  assert.ok(initial.length <= 480, '提示总预算 <=480: ' + initial.length);
  // G0 热追加删除第一条报告：隐藏被删及依赖，邻条仍在
  l.append(hBase({ id: 'h-del-r1', type: 'deleted', action: 'do', ts: hAt(4).toISOString(), body: '删除', refs: [r1.eventId], source: { kind: 'system', person_id: null }, audience: { kind: 'public', id: null } }));
  const hot = presentAffectPrompt(cfg());
  assert.equal(hot.includes('听你说完，我有点难过'), false, '热读不得再出现被删报告');
  assert.equal(hot.includes('h-rep-1'), false, '不泄露被删 id');
  assert.ok(hot.includes('晚饭后轻松了一点'), '未删邻条仍在');
  clearAffectEventsCache(file);
  const cold = presentAffectPrompt(cfg());
  assert.equal(cold, hot, '清缓存冷读=热读');
  // 真实重启（新进程/新模块实例）
  const pluginHref = pathToFileURL(fileURLToPath(new URL('../../plugin/index.js', import.meta.url))).href;
  const script = 'import { presentAffectPrompt } from ' + JSON.stringify(pluginHref) + ';process.stdout.write(presentAffectPrompt(' + JSON.stringify({ ledgerFile: file, instanceId: 'h' }) + '));';
  const restarted = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
  assert.equal(restarted, hot, '重启冷读=热读');
  // G0 换人/撤权/过期：同一账本不追加事件也生效，无权者不见私密标记
  l.append(hBase({ id: 'h-priv', type: 'affect-report', action: 'think', ts: hAt(5).toISOString(), body: '合成私密标记H-PRIV-7', refs: [], source: { kind: 'her', person_id: null }, audience: { kind: 'person', id: 'p1' } }));
  const grant = { viewer: 'owner', instanceId: 'h', scopes: ['person:p1'], purpose: 'h', expiresAt: Date.now() + 3600000 };
  const withGrant = presentAffectPrompt(cfg({ grants: [grant] }));
  assert.ok(withGrant.includes('合成私密标记H-PRIV-7'), '有效授权可见私密');
  const expired = presentAffectPrompt(cfg({ grants: [{ ...grant, expiresAt: Date.now() - 1000 }] }));
  assert.equal(expired.includes('H-PRIV-7'), false, '授权过期无新事件也失效');
  assert.ok(expired.includes('晚饭后轻松了一点'), '无关公开证词仍在');
  const guest = presentAffectPrompt(cfg({ viewer: 'guest', grants: [grant] }));
  assert.equal(guest.includes('H-PRIV-7'), false, '换人 guest 即便带授权也不见私密');
  const otherInst = presentAffectPrompt(cfg({ instanceId: 'other', grants: [grant] }));
  assert.equal(otherInst.includes('H-PRIV-7'), false, '换实例授权不生效');
  // 直接入口同样先删后授权过滤，无越权命中
  const pres = affectPresentation(readEvents(file), { viewer: 'guest', instanceId: 'h' }, { grants: [grant], now: Date.now() });
  assert.equal(JSON.stringify(pres).includes('H-PRIV-7'), false);
  // 重置：旧 epoch 证词隐藏，新证词出现；增量与全量一致
  l.append(hBase({ id: 'h-reset', type: 'reset-completed', action: 'do', ts: hAt(6).toISOString(), body: '重置', source: { kind: 'system', person_id: null }, audience: { kind: 'public', id: null } }));
  const see3 = observe({ file, from: { kind: 'world', person_id: null }, body: '合成经历：重置后的新一天', now: () => hAt(7) });
  const r3 = perchRemember({ text: '重置后重新开始', kind: 'affect-report', refs: [see3.id] }, { file, now: () => hAt(8), reader, herSelf: true, toolUseId: 'h-rep-3' });
  assert.equal(r3.ok, true, JSON.stringify(r3));
  const resetText = presentAffectPrompt(cfg());
  assert.ok(resetText.includes('重置后重新开始'), resetText);
  assert.equal(resetText.includes('晚饭后轻松了一点'), false, '重置后旧证词不出现');
  clearAffectEventsCache(file);
  assert.equal(presentAffectPrompt(cfg()), resetText, '重置后热读=冷读');
  // 坏尾不沿用旧缓存；恢复后正常
  const rawGood = readFileSync(file, 'utf8');
  appendFileSync(file, '{"seq":999,"id":"half', 'utf8');
  assert.equal(presentAffectPrompt(cfg()), '', '坏尾不沿用旧缓存');
  writeFileSync(file, rawGood, 'utf8');
  assert.ok(presentAffectPrompt(cfg()).includes('重置后重新开始'), '恢复完整账本后正常');
  // 截断（去掉末条新证词）不得沿用缓存
  const lines = rawGood.split('\n').filter((x) => x.trim() !== '');
  writeFileSync(file, lines.slice(0, lines.length - 1).join('\n') + '\n', 'utf8');
  assert.equal(presentAffectPrompt(cfg()).includes('重置后重新开始'), false, '截断后不沿用旧缓存');
  // 断链删除（seq 跳号）仍生效，且热读=冷读
  writeFileSync(file, rawGood, 'utf8');
  clearAffectEventsCache(file);
  assert.ok(presentAffectPrompt(cfg()).includes('重置后重新开始'));
  const lastEv = JSON.parse(lines[lines.length - 1]);
  appendFileSync(file, JSON.stringify({ ...lastEv, seq: lastEv.seq + 5, id: 'h-del-gap', type: 'deleted', body: '删除', refs: [r3.eventId], source: { kind: 'system', person_id: null }, audience: { kind: 'public', id: null } }) + '\n', 'utf8');
  const gapHot = presentAffectPrompt(cfg());
  assert.equal(gapHot.includes('重置后重新开始'), false, '断链追加删除仍生效');
  clearAffectEventsCache(file);
  assert.equal(presentAffectPrompt(cfg()), gapHot, '断链后冷读=热读');
  // 补记邻条：新证词出现，热读=冷读
  const see4 = observe({ file, from: { kind: 'world', person_id: null }, body: '合成经历：补记的新见闻', now: () => hAt(9) });
  const r4 = perchRemember({ text: '补记的一条独立感受', kind: 'affect-report', refs: [see4.id] }, { file, now: () => hAt(10), reader, herSelf: true, toolUseId: 'h-rep-4' });
  assert.equal(r4.ok, true, JSON.stringify(r4));
  const afterHot = presentAffectPrompt(cfg());
  assert.ok(afterHot.includes('补记的一条独立感受'), afterHot);
  assert.equal(afterHot.includes('重置后重新开始'), false);
  clearAffectEventsCache(file);
  assert.equal(presentAffectPrompt(cfg()), afterHot, '补记后热读=冷读');
});

test('H-AC1/S 机会与意愿链 C→D→G1→E：自主问题/读取可追、认领与尝试、改前/补记、接回投影', (t) => {
  // D：自述不自动立项；只有本人明确认领才写；尝试须指回目标与可见表达
  const dir = hTmp(t); const file = join(dir, 'events.jsonl'); const reader = { viewer: 'owner', instanceId: 'h' };
  const self = herSpeak({ file, body: '我想更耐心，也打算以后先听完再说', now: () => hAt(0) });
  const selfNote = perchRemember({ text: '我想更耐心，也打算以后先听完再说', kind: 'self', refs: [self.id] }, { file, now: () => hAt(1), reader, herSelf: true, toolUseId: 'h-self' });
  assert.equal(selfNote.ok, true, JSON.stringify(selfNote));
  assert.deepEqual(willState(readEvents(file)).items, [], '自述不自动成为意愿');
  const ownerClaim = perchRemember({ text: '我想更耐心', kind: 'intention-created', refs: [self.id] }, { file, now: () => hAt(2), reader, herSelf: false, toolUseId: 'h-owner-claim' });
  assert.equal(ownerClaim.ok, false, '主人会话不能替她认领');
  assert.equal(ownerClaim.why, 'denied');
  const claim = perchRemember({ text: '我想更耐心', kind: 'intention-created', refs: [self.id] }, { file, now: () => hAt(3), reader, herSelf: true, toolUseId: 'h-claim' });
  assert.equal(claim.ok, true, JSON.stringify(claim));
  const listen = herSpeak({ file, body: '我先听你把话说完', now: () => hAt(4) });
  const demand = observe({ file, from: { kind: 'owner', person_id: null }, body: '你先听我说完再回', now: () => hAt(4) });
  const ownerOnly = perchRemember({ text: '这次我先听', kind: 'intention-updated', refs: [claim.eventId, demand.id] }, { file, now: () => hAt(4), reader, herSelf: true, toolUseId: 'h-attempt-missing' });
  assert.equal(ownerOnly.ok, false, '只有主人的要求不算她的可见表达');
  assert.equal(ownerOnly.why, 'bad-refs');
  const attempt = perchRemember({ text: '这次我先听你说完', kind: 'intention-updated', refs: [claim.eventId, listen.id] }, { file, now: () => hAt(5), reader, herSelf: true, toolUseId: 'h-attempt' });
  assert.equal(attempt.ok, true, JSON.stringify(attempt));
  const willText = presentWill(readEvents(file), { now: Date.parse('2026-12-31T02:00:00.000Z') });
  assert.match(willText, /一次尝试：「这次我先听你说完」/);

  // G1：改前不冒充当前；补记旧进度只作改前，明确指当前修订才算当前；普通装配与自主装配一致
  const gEv = (id, seq, type, body, extra = {}) => ({
    seq, id, turn_id: 't-g1', type, action: 'think', ts: '2026-12-20T01:00:00.000Z', recorded_at: '2026-12-20T01:00:00.000Z',
    body, refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], ...extra,
  });
  const plan = [
    gEv('p1', 1, 'plan-proposed', '打算读一本书', { review_after: '2099-01-01T00:00:00.000Z', ts: '2026-11-01T00:00:00.000Z' }),
    gEv('p2', 2, 'plan-step-observed', '读完了第一章', { refs: ['p1'], ts: '2026-11-02T00:00:00.000Z' }),
    gEv('p3', 3, 'plan-revised', '改成先读短篇', { refs: ['p1'], ts: '2026-12-02T00:00:00.000Z' }),
  ];
  const nowMs = Date.parse('2026-12-31T00:00:00.000Z');
  const selected = [{ kind: 'open-plan', ref: 'p1' }];
  const w0 = presentWill(plan, { now: nowMs });
  assert.match(w0, /现在：「改成先读短篇」/);
  assert.ok(w0.includes('改前') && w0.includes('读完了第一章'), w0);
  assert.equal(w0.includes('；进度：「读完了第一章」'), false, '改前进度不得当当前');
  const sit0 = buildSituationText({ selected, events: plan, nowMs });
  assert.ok(sit0.includes('改前') && sit0.includes('读完了第一章'), sit0);
  const backfill = [...plan, gEv('p5', 4, 'plan-step-observed', '补记读完第一章', { refs: ['p1'], ts: '2026-11-20T00:00:00.000Z' })];
  const wb = presentWill(backfill, { now: nowMs });
  assert.ok(wb.includes('改前') && wb.includes('补记读完第一章'), wb);
  assert.equal(wb.includes('；进度：「补记读完第一章」'), false, '乱序补记只作历史');
  const explicit = [...plan, gEv('p6', 4, 'plan-step-observed', '按短篇目标补记', { refs: ['p1', 'p3'], ts: '2026-11-20T00:00:00.000Z' })];
  assert.match(presentWill(explicit, { now: nowMs }), /；进度：「按短篇目标补记」/);
  const abandoned = [...plan, gEv('p7', 5, 'plan-abandoned', '这本书先放下了', { refs: ['p1'], ts: '2026-12-05T00:00:00.000Z' }), gEv('p8', 6, 'plan-step-observed', '又补记读完第一章', { refs: ['p1'], ts: '2026-12-06T00:00:00.000Z' })];
  assert.equal(buildWakeContextInput({ events: abandoned, nowMs }).candidates.some((c) => c.ref === 'p1'), false, '放弃后不复活');

  // C：系统曝光/提醒/wake-outcome 不作新经历；读取成功内容可追到结果，允许空选安静
  const cBase = Date.parse('2026-12-30T01:00:00.000Z');
  const cEv = (id, seq, type, body, extra = {}) => ({
    seq, id, turn_id: 't-c', type, action: type === 'see' ? 'see' : (type === 'utterance' ? 'say' : 'think'),
    ts: new Date(cBase + seq * 60000).toISOString(), recorded_at: new Date(cBase + seq * 60000).toISOString(), body, refs: [], tags: [],
    fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, ...extra,
  });
  const q = cEv('q1', 1, 'utterance', '为什么云层像一层棉被', { tags: ['question'] });
  const e1 = cEv('e1', 2, 'see', '[look] source=bilibili what=home n=1\n- 云层为什么像一层棉被 | 合成作者 | - | https://example.test/cloud | 合成简介', { tags: ['host-see', 'look', 'untrusted'], source: { kind: 'world', person_id: null }, taint: 'untrusted', taint_refs: ['world-auto:c1'] });
  const selEv = cEv('w1', 3, 'wake-context-selected', 'wake-context-selected c-w1', { tags: ['candidate:open-question:q1'], refs: ['c-w1', 'q1'], source: { kind: 'system', person_id: null } });
  const sysOnly = [q, selEv, e1,
    cEv('rem', 4, 'growth-review-offer', '合成复盘提醒', { tags: ['growth-review-offer'], source: { kind: 'system', person_id: null } }),
    cEv('notice', 5, 'see', '[notice] synthetic scope=none actor=- target=-', { tags: ['notice'], source: { kind: 'system', person_id: null }, taint: 'untrusted' }),
    cEv('wo', 6, 'wake-outcome', 'wake-outcome ok', { refs: ['c-w1'], tags: ['outcome:ok'], source: { kind: 'system', person_id: null } })];
  const cNow = Date.parse('2026-12-30T02:00:00.000Z');
  const out0 = buildWakeContextInput({ events: sysOnly, nowMs: cNow });
  assert.equal(out0.newExperience, false, '曝光/提醒/notice/wake-outcome 不算新经历');
  assert.deepEqual(selectWakeContext(out0).refs, [], '只有系统侧事件时不重推旧问题');
  const readOk = cEv('r1', 7, 'see', '[web_fetch] {"url":"https://example.test/cloud"}\n云层由许多小冰晶组成，会散射光线。', { tags: ['host-see'], source: { kind: 'world', person_id: null }, refs: ['q1'], taint: 'untrusted', taint_refs: ['r1:host-source'], fidelity: 'summary' });
  const withRead = [...sysOnly, readOk];
  const out1 = buildWakeContextInput({ events: withRead, nowMs: cNow });
  const sel1 = selectWakeContext(out1);
  assert.ok(sel1.refs.includes('q1'), '读取成功的相关经历让问题重现');
  const situation = buildSituationText({ selected: sel1.selected, events: withRead, nowMs: cNow });
  assert.match(situation, /新读到（r1）/);
  assert.ok(situation.includes('云层由许多小冰晶组成'), '具体内容可追到成功结果');
  assert.equal(buildOwnTurnContent({}).content, '这一轮是你自己的。', '空选仍可安静');

  // E：接回投影只认明确承诺+原入站+已表达稍后答复；可接回排在活动前并重读原话
  const PERSON = { kind: 'person', id: '900000002' };
  const OTHER = '900000002';
  const eBase = Date.parse('2026-12-31T01:00:00.000Z');
  const eEv = (id, seq, type, body, extra = {}) => ({
    seq, id, turn_id: 't-e', type, action: type === 'see' ? 'see' : 'think', ts: new Date(eBase + seq * 1000).toISOString(), recorded_at: new Date(eBase + seq * 1000).toISOString(),
    body, refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: PERSON, inferred: false, taint: null, taint_refs: [], ...extra,
  });
  const inb = eEv('in:qq:999:m20', 1, 'utterance', '你忙完回我一下', { source: { kind: 'other', person_id: OTHER }, tags: ['inbound', 'channel:qq', 'account:999', 'msg:m20'], taint: 'untrusted', taint_refs: ['in:qq:999:m20:inbound'] });
  const reply = eEv('her:r20', 2, 'utterance', '等我一下');
  const pairEv = (recordId, base, s, outcome = 'delivered', body = '等我一下') => [
    eEv('auto-reply:' + recordId + ':' + base + ':intent', s, 'speech-intent', body, { tags: ['auto-reply'] }),
    eEv('auto-reply:' + recordId + ':' + base + ':attempt', s + 1, 'delivery-attempt', body, { tags: ['auto-reply'] }),
    eEv('auto-reply:' + recordId + ':' + base + ':result', s + 2, 'delivery-result', 'outcome:' + outcome, { tags: ['auto-reply'] }),
  ];
  const promise = eEv('p20', 6, 'utterance', '答应忙完回他', { tags: ['promise'], refs: ['in:qq:999:m20', 'her:r20'] });
  const verbal = [inb, reply, ...pairEv('in:qq:999:m20', 'b20', 3)];
  assert.equal(resumeProjection(verbal).promises.length, 0, '口头稍后无记录不造承诺');
  assert.equal(buildWakeContextInput({ events: verbal, nowMs: Date.parse('2026-12-31T03:00:00.000Z') }).candidates.some((c) => String(c.ref).startsWith('resume:')), false);
  const withPromise = [...verbal, promise];
  const proj = resumeProjection(withPromise);
  assert.equal(proj.promises[0].state, 'pending-resume');
  assert.equal(proj.promises[0].inboundKey, 'qq|999|m20');
  const eCand = buildWakeContextInput({ events: withPromise, nowMs: Date.parse('2026-12-31T03:00:00.000Z') });
  assert.equal(eCand.candidates[0].ref, 'resume:p20', '有效接回排在可选活动前');
  const eSel = selectWakeContext(eCand);
  assert.equal(eSel.refs[0], 'resume:p20');
  const eSit = buildSituationText({ selected: eSel.selected, events: withPromise, nowMs: Date.parse('2026-12-31T03:00:00.000Z') });
  assert.match(eSit, /答应过要回来接的话/);
  assert.ok(eSit.includes('你忙完回我一下'), '重读原话');
  assert.ok(eSit.includes('等我一下'), '重读当时已表达的稍后答复');
});

test('H-AC1/S 主体与房间边界 G2→G3：换房不互绑、无权零泄露、失败回执不冒充旧话、现行标注一致', (t) => {
  const ownerSrc = { kind: 'owner', person_id: null };
  const dir = hTmp(t, 'p4h-room'); const file = join(dir, 'events.jsonl');
  startEpisode({ file, name: '周末', now: () => hAt(0) });
  const pub = observe({ file, from: ownerSrc, body: '合成公开事：周四复查', audience: { kind: 'public', id: null }, tags: ['session:room-cross'], now: () => hAt(1) });
  const priv = observe({ file, from: ownerSrc, body: '合成私密标记H-ROOM-9：改到下周了', audience: { kind: 'owner', id: null }, tags: ['session:room-cross'], now: () => hAt(2) });
  const guest = perchRecall({ query: '复查' }, { file, now: () => hAt(10), reader: { viewer: 'guest', instanceId: 'h' } });
  assert.deepEqual(guest.items.map((i) => i.id), [pub.id], '无权房间只见公开条目');
  assert.equal(JSON.stringify(guest).includes('H-ROOM-9'), false, '无权房间零泄露标记');
  assert.equal(JSON.stringify(guest).includes(priv.id), false, '不泄露无权条目 id');
  const owner = perchRecall({ query: '复查' }, { file, now: () => hAt(10), reader: { viewer: 'owner', instanceId: 'h' } });
  assert.equal(owner.items.some((i) => i.text.includes('H-ROOM-9')), false, '跨受众同片段不互绑为确定关联');
  // 缺房间标识：片段/弱推断停止，显式引用保留
  const splitEv = { seq: 1, id: 'split-x', turn_id: 'sys', type: 'episode-split', action: 'do', ts: H_T0, recorded_at: H_T0, body: '合成片段', refs: [], tags: [], fidelity: 'original', source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null }, taint: null, taint_refs: [] };
  const noRoom = [
    splitEv,
    { ...hBase({ body: '合成事项：周四复查', type: 'see', action: 'see' }), seq: 2, id: 'a', turn_id: '', tags: [] },
    { ...hBase({ body: '合成后话：改到下周了', type: 'see', action: 'see' }), seq: 3, id: 'b', turn_id: '', tags: [], ts: '2026-12-31T01:10:00.000Z', recorded_at: '2026-12-31T01:10:00.000Z' },
  ];
  noRoom[1].audience = { kind: 'owner', id: null }; noRoom[2].audience = { kind: 'owner', id: null };
  noRoom[1].source = { kind: 'owner', person_id: null }; noRoom[2].source = { kind: 'owner', person_id: null };
  assert.deepEqual(associateMatterEvents(noRoom, { anchorIds: ['a'] }), { links: [], ambiguous: [], unresolved: [] }, '缺房间标识不展开片段');
  const withRef = [...noRoom, { ...noRoom[2], seq: 4, id: 'c', refs: ['a'] }];
  assert.deepEqual(associateMatterEvents(withRef, { anchorIds: ['a'] }).links, [{ anchorId: 'a', eventId: 'c', strength: 'explicit' }], '显式引用不受缺房间阻断');
  // 不同房间（session 标签）不互绑
  const dir2 = hTmp(t, 'p4h-room2'); const file2 = join(dir2, 'events.jsonl');
  startEpisode({ file: file2, name: '周末', now: () => hAt(0) });
  const ra = observe({ file: file2, from: ownerSrc, body: '合成房间A：周四复查', audience: { kind: 'owner', id: null }, tags: ['session:room-A'], now: () => hAt(1) });
  const rb = observe({ file: file2, from: ownerSrc, body: '合成房间B：改到下周了', audience: { kind: 'owner', id: null }, tags: ['session:room-B'], now: () => hAt(2) });
  assert.equal(associateMatterEvents(readEvents(file2), { anchorIds: [ra.id] }).links.some((l) => l.strength === 'episode'), false, '不同房间不互绑');
  assert.equal(perchRecall({ query: '复查' }, { file: file2, now: () => hAt(10), reader: { viewer: 'owner', instanceId: 'h' } }).items.some((i) => i.id === rb.id), false);

  // G3：系统/工具失败回执不冒充她的旧话与承诺；真实表达不被词面误杀
  const dir3 = hTmp(t, 'p4h-g3'); const file3 = join(dir3, 'events.jsonl');
  observe({ file: file3, from: ownerSrc, body: '以后要有自己的想法，记住', now: () => hAt(0) });
  const fail = herSpeak({ file: file3, id: 'tool-fail-h', body: '这条印象**没能记上**。\`perch_remember\` 返回了 \`bad-args\`，提示是：\`about 没对上账本里认得的人\`。我答应了但没能记下，现在没有任何印象记录。', now: () => hAt(1) });
  const real = herSpeak({ file: file3, id: 'real-say-h', body: '我答应你，以后先问清称呼再记下。', now: () => hAt(2) });
  const g3Now = Date.parse('2026-12-31T02:00:00.000Z');
  const core = coreMemoriesOf(readEvents(file3), { nowMs: g3Now });
  assert.equal(core.some((c) => c.id === fail.id), false, '失败回执不得进要紧旧话');
  assert.equal(core.some((c) => c.id === real.id), true, '真实表达保留');
  const prompt = presentRelevantGrowth(readEvents(file3), { nowMs: g3Now });
  assert.equal(prompt.includes('没能记上'), false, '提示里不得把失败回执当她的旧话');
  assert.ok(prompt.includes(real.id), '提示保留真实表达');
  const missed = findMissedTeachings(readEvents(file3), { nowMs: g3Now });
  assert.equal(missed.some((m) => m.replyId === fail.id), false, '失败回执不得当口头应下');
  // 现行标注 A→B→confirmed→refuted：通用查询标出已推翻，旧判断不再现行
  const deps3 = { file: file3, now: () => hAt(20), reader: { viewer: 'owner', instanceId: 'h' } };
  const j = writeNote({ file: file3, kind: 'judgment', body: '旧判断H：我不适合喝咖啡', now: () => hAt(5) });
  writeNote({ file: file3, kind: 'revise', verdict: 'confirmed', body: '回头看仍成立', refs: [j.id], now: () => hAt(6) });
  const refute = writeNote({ file: file3, kind: 'revise', verdict: 'refuted', body: '那条不成立了', refs: [j.id], now: () => hAt(7) });
  const hit = perchRecall({ query: '不适合喝咖啡' }, deps3).items.find((i) => i.id === j.id);
  assert.ok(hit, '旧判断仍可查');
  assert.ok(hit.text.includes('已推翻：refuted') && hit.text.includes('修订 ' + refute.id), hit.text);
  assert.ok(hit.text.includes('旧判断不再现行：「旧判断H：我不适合喝咖啡」'), hit.text);
  assert.equal(hit.text.includes('仍现行'), false, '已推翻不得仍标现行');
});

test('H-AC2/F-a 真实入口可达：合成 QQ 入站→自动回复 vs 工具发送竞争、同键至多一次、异意图同文可达、缺键/停止零调用', async (t) => {
  const NOW = '2026-12-31T10:00:00.000Z';
  const NOW_MS = Date.parse(NOW);
  const INST = 'inst-h';
  const ACC = '1001';
  const OWNER_ID = '900000001';
  const dir = hTmp(t, 'p4h-fa'); const file = join(dir, 'events.jsonl');
  const msg = { kind: 'message', messageId: 'm1', scope: 'private:' + OWNER_ID, sender: { id: OWNER_ID }, text: '在吗', ts: NOW };
  const ing = ingestInbound({ msg, deps: { accountId: ACC, ownerId: OWNER_ID, events: [] } });
  assert.equal(ing.ok, true); assert.equal(ing.action, 'wake'); assert.equal(ing.wake, true);
  const record = ing.record;
  assert.ok(record, '合成入站落成 utterance');
  openLedger({ file }).append(record);
  const identity = inboundIdentityOf(record);
  assert.equal(identity.key, 'qq|' + ACC + '|m1');
  // 真实自动回复入口（模拟桥）
  const autoSend = [];
  const waker = createQqWaker({
    config: { ownerId: OWNER_ID }, now: () => NOW_MS, getSessionId: () => 's1',
    getAgent: () => ({ status: 'idle', followup() {} }), createUserMessage: (input) => ({ id: 'um', ...input }),
    send: async (p) => { autoSend.push(p); return { status: 'sent' }; },
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW_MS), { instanceId: INST, channel: 'qq', accountId: ACC }),
  });
  await waker.wakeFromInbound({ records: [record], result: { wake: true } });
  await waker.onAssistantMessage({ sessionId: 's1', body: '自动回复在' });
  await waker.onTurnEnd({ sessionId: 's1' });
  assert.equal(autoSend.length, 1, '自动回复经模拟桥发出一次');
  // 工具发送同键同文：零调用，返回同一已递结果
  const calls = [];
  const biz = { instanceId: INST, channel: 'qq', accountId: ACC, inboundKey: identity.key, purpose: 'reply', target: { kind: 'owner', id: null }, epoch: 1 };
  const mkDeps = (toolUseId, business) => ({ file, indexFile: join(dir, 'idem-' + toolUseId + '.jsonl'), toolUseId, accountId: ACC, now: () => new Date(NOW_MS), send: async (p) => { calls.push(p); return { status: 'sent' }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, activeConversation: null, ownerQqReady: true, business });
  const rTool = await perchSay({ text: '自动回复在', to: 'owner' }, mkDeps('tu-same', biz));
  assert.equal(rTool.outcome, 'delivered');
  assert.equal(calls.length, 0, '同键同文不重复发送');
  // 重复入站（seen 去重）与重放自动回复均不再处理
  const dk = messageDedupeKey(msg, { channel: 'qq', accountId: ACC });
  const dupIng = ingestInbound({ msg, deps: { accountId: ACC, ownerId: OWNER_ID, events: [], seen: [dk] } });
  assert.equal(dupIng.action, 'drop'); assert.equal(dupIng.why, 'duplicate'); assert.equal(dupIng.wake, false);
  const replaySend = [];
  const waker2 = createQqWaker({
    config: { ownerId: OWNER_ID }, now: () => NOW_MS, getSessionId: () => 's1', getAgent: () => ({ status: 'idle', followup() {} }), createUserMessage: (input) => ({ id: 'um', ...input }),
    send: async (p) => { replaySend.push(p); return { status: 'sent' }; },
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW_MS), { instanceId: INST, channel: 'qq', accountId: ACC }),
  });
  await waker2.wakeFromInbound({ records: [record], result: { wake: true } });
  await waker2.onAssistantMessage({ sessionId: 's1', body: '自动回复在' });
  await waker2.onTurnEnd({ sessionId: 's1' });
  assert.equal(replaySend.length, 0, '重复入站不再发送');
  assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 1, '合计仅一次模拟效果');
  // 不同意图同文：独立入站键可分别送达
  const msg2 = { kind: 'message', messageId: 'm2', scope: 'private:' + OWNER_ID, sender: { id: OWNER_ID }, text: '再来一条', ts: NOW };
  const ing2 = ingestInbound({ msg: msg2, deps: { accountId: ACC, ownerId: OWNER_ID, events: [] } });
  assert.equal(ing2.action, 'wake');
  openLedger({ file }).append(ing2.record);
  const send2 = [];
  const waker3 = createQqWaker({
    config: { ownerId: OWNER_ID }, now: () => NOW_MS, getSessionId: () => 's1', getAgent: () => ({ status: 'idle', followup() {} }), createUserMessage: (input) => ({ id: 'um', ...input }),
    send: async (p) => { send2.push(p); return { status: 'sent' }; },
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW_MS), { instanceId: INST, channel: 'qq', accountId: ACC }),
  });
  await waker3.wakeFromInbound({ records: [ing2.record], result: { wake: true } });
  await waker3.onAssistantMessage({ sessionId: 's1', body: '自动回复在' });
  await waker3.onTurnEnd({ sessionId: 's1' });
  assert.equal(send2.length, 1, '不同意图同文在独立机会可达');
  // 缺键 / 停止：效果前零调用
  const dir2 = hTmp(t, 'p4h-fa2'); const file2 = join(dir2, 'events.jsonl');
  const calls2 = [];
  const missing = await perchSay({ text: '缺键不该发出', to: 'owner' }, mkDeps2(file2, dir2, calls2, { instanceId: INST, channel: 'qq', accountId: ACC, inboundKey: null, purpose: 'reply', target: { kind: 'owner', id: null }, epoch: 1 }));
  assert.equal(missing.ok, false); assert.equal(missing.why, 'missing-key'); assert.equal(calls2.length, 0);
  setLifecycleWriteFence(file2, true);
  try {
    const stopped = await perchSay({ text: '停止不该发出', to: 'owner' }, mkDeps2(file2, dir2, calls2, biz, 'tu-y'));
    assert.equal(stopped.ok, false); assert.equal(stopped.why, 'stopped'); assert.equal(calls2.length, 0);
  } finally { setLifecycleWriteFence(file2, false); }
});

function mkDeps2(file, dir, calls, business, toolUseId = 'tu-x') {
  return { file, indexFile: join(dir, 'idem-x.jsonl'), toolUseId, accountId: '1001', now: () => new Date(Date.parse('2026-12-31T10:00:00.000Z')), send: async (p) => { calls.push(p); return { status: 'sent' }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, activeConversation: null, ownerQqReady: true, business };
}

test('H-AC2/F-b 分段故障与未知不重发：仅登记不自动执行、领取后中断留 unknown、1/1/0、取消、迟到只补正一次', async (t) => {
  const NOW = '2026-12-31T10:00:00.000Z';
  const NOW_MS = Date.parse(NOW);
  const INST = 'inst-h-fb';
  const ACC = '999';
  const TARGET = { kind: 'group', id: 'g0' };
  const BIZ = (over = {}) => ({ instanceId: INST, channel: 'qq', accountId: ACC, inboundKey: 'qq|999|m1', purpose: 'reply', target: TARGET, epoch: 1, ...over });
  const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
  const makeBridge = (steps = []) => {
    const calls = [];
    const send = async (payload) => {
      calls.push(payload);
      const step = steps[calls.length - 1] === undefined ? { status: 'sent' } : steps[calls.length - 1];
      if (step && step.throw) throw new Error('bridge-down');
      return step;
    };
    return { calls, send, n: () => calls.length };
  };
  const toolDeps = (file, dir, bridge, over = {}) => {
    const { toolUseId = 'tu-fb-1', business = BIZ(), ...rest } = over;
    return { file, indexFile: join(dir, 'idem-' + toolUseId + '.jsonl'), toolUseId, accountId: ACC, now: () => new Date(NOW_MS), send: bridge.send, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN }, activeConversation: null, business, ...rest };
  };
  const say = (deps, text) => perchSay({ text, to: 'group', target: 'g0' }, deps);

  // (1) 登记后中断：只有根、无 attempt；恢复扫描/无重新审视领取不自动执行；重新审视后只发一次
  {
    const dir = hTmp(t, 'p4h-fb1'); const file = join(dir, 'events.jsonl'); const bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|reg' });
    const reg = claimDelivery({ file, ...parts, text: '只登记', now: NOW, turnId: 't-fb', registerOnly: true });
    assert.equal(reg.ok, true); assert.equal(reg.action, 'registered');
    assert.deepEqual(readEvents(file).map((e) => e.type), ['speech-intent'], '登记后只有根');
    for (let i = 0; i < 2; i += 1) { const no = claimDelivery({ file, ...parts, text: '只登记', now: NOW }); assert.equal(no.ok, false); assert.equal(no.why, 'unattempted'); }
    const scan1 = deliveryRecoveryReport(readEvents(file)); const scan2 = deliveryRecoveryReport(readEvents(file));
    assert.deepEqual(scan1, scan2); assert.equal(scan1.sends, 0); assert.equal(scan1.roots[0].unattempted, true);
    assert.equal(bridge.n(), 0, '仅登记未尝试不自动执行');
    const re = await say(toolDeps(file, dir, bridge, { toolUseId: 'tu-reg-b', business: parts }), '只登记');
    assert.equal(re.ok, true); assert.equal(re.outcome, 'delivered'); assert.equal(bridge.n(), 1, '重新审视后发一次');
    const again = await say(toolDeps(file, dir, bridge, { toolUseId: 'tu-reg-c', business: parts }), '只登记');
    assert.equal(again.outcome, 'delivered'); assert.equal(bridge.n(), 1, '再次重放不增加');
  }
  // (2) 领取后中断：attempt 无结果 → unknown；重复恢复零调用；迟到回执只补正一次；重复无效果
  {
    const dir = hTmp(t, 'p4h-fb2'); const file = join(dir, 'events.jsonl'); const bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|claim' });
    const c = claimDelivery({ file, ...parts, text: '领取后中断', now: NOW, turnId: 't-fb' });
    assert.equal(c.ok, true); assert.equal(bridge.n(), 0, '领取本身不外发');
    for (let i = 0; i < 3; i += 1) { const r = claimDelivery({ file, ...parts, text: '领取后中断', now: NOW, reexamine: true }); assert.equal(r.ok, false); assert.equal(r.why, 'already-unknown'); }
    assert.equal(bridge.n(), 0, '无结果 attempt 重复恢复不调用');
    assert.equal(deliveryRecoveryReport(readEvents(file)).roots[0].segments[0].outcome, 'delivery_unknown');
    const late = recordLateReceipt({ file, toolUseId: c.segmentBase, status: 'sent', attemptId: c.attemptId, epoch: 1, evidence: 'bridge-receipt-h', now: NOW });
    assert.equal(late.ok, true); assert.equal(late.appended, 1); assert.equal(late.type, 'delivery-result');
    const dup = recordLateReceipt({ file, toolUseId: c.segmentBase, status: 'sent', attemptId: c.attemptId, epoch: 1, evidence: 'bridge-receipt-h', now: NOW });
    assert.equal(dup.duplicate, true); assert.equal(dup.appended, 0, '重复迟到回执无效果');
    const done = claimDelivery({ file, ...parts, text: '领取后中断', now: NOW, reexamine: true });
    assert.equal(done.why, 'already-done'); assert.equal(done.outcome, 'delivered');
    assert.equal(bridge.n(), 0, '迟到校正不是补发');
  }
  // (3) 首段成功/次段未知/末段未试：调用数 1/1/0；重复恢复不增加，迟到不补发未试段
  {
    const dir = hTmp(t, 'p4h-fb3'); const file = join(dir, 'events.jsonl');
    const parts = BIZ({ inboundKey: 'qq|999|seg3', segments: ['第一段', '第二段', '第三段'] });
    const b1 = makeBridge([{ status: 'sent' }]);
    const r1 = await say(toolDeps(file, dir, b1, { toolUseId: 'tu-seg-1', business: parts }), '第一段');
    assert.equal(r1.outcome, 'delivered'); assert.equal(b1.n(), 1);
    const b2 = makeBridge([{ ok: true }]);
    const r2 = await say(toolDeps(file, dir, b2, { toolUseId: 'tu-seg-2', business: parts }), '第二段');
    assert.equal(r2.outcome, 'delivery_unknown'); assert.equal(b2.n(), 1);
    for (let i = 0; i < 3; i += 1) {
      const r3 = await say(toolDeps(file, dir, makeBridge(), { toolUseId: 'tu-seg-3-' + i, business: parts }), '第三段');
      assert.equal(r3.ok, true); assert.equal(r3.outcome, 'delivery_unknown');
    }
    const evs = readEvents(file);
    assert.equal(evs.filter((e) => e.type === 'delivery-attempt').length, 2, '末段未试不领取');
    const st = deliveryRootStateOf(evs, deliveryRootIdOf(parts));
    assert.deepEqual(st.segments.map((s) => s.outcome), ['delivered', 'delivery_unknown', null], '逐段保留、未试段冻结');
    assert.deepEqual(deliveryRecoveryReport(evs).roots[0].segments.map((s) => s.outcome), ['delivered', 'delivery_unknown', null]);
    const late = recordLateReceipt({ file, toolUseId: deliveryRootIdOf(parts) + ':s2', status: 'sent', attemptId: deliveryRootIdOf(parts) + ':s2:attempt', epoch: 1, evidence: 'rcpt-seg2-h', now: NOW });
    assert.equal(late.ok, true); assert.equal(late.appended, 1);
    const after = await say(toolDeps(file, dir, makeBridge(), { toolUseId: 'tu-seg-3-late', business: parts }), '第三段');
    assert.equal(after.ok, true); assert.equal(after.outcome, 'delivery_unknown');
    assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 2, '迟到不补发未试段');
  }
  // (4) 取消：attempt 前零调用；attempt 后只阻断余段；取消后迟到成功只修原记录一次、冲突待核
  {
    const dir = hTmp(t, 'p4h-fb4'); const file = join(dir, 'events.jsonl'); const bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|cancel0' });
    const base = deliveryRootIdOf(parts);
    assert.equal(cancelDelivery({ file, rootBase: base, now: NOW }).ok, true);
    assert.equal(cancelDelivery({ file, rootBase: base, now: NOW }).duplicate, true);
    const r = await say(toolDeps(file, dir, bridge, { toolUseId: 'tu-cancel-0', business: parts }), '取消前不该发');
    assert.equal(r.ok, false); assert.equal(r.why, 'cancelled'); assert.equal(bridge.n(), 0);
    assert.equal(readEvents(file).filter((e) => e.type === 'speech-intent').length, 0, '取消在登记前终止');
  }
  {
    const dir = hTmp(t, 'p4h-fb5'); const file = join(dir, 'events.jsonl'); const bridge = makeBridge([{ ok: true }]);
    const parts = BIZ({ inboundKey: 'qq|999|cancel-late', segments: ['原段', '次段'] });
    const rootBase = deliveryRootIdOf(parts);
    const r1 = await say(toolDeps(file, dir, bridge, { toolUseId: 'tu-cl-1', business: parts }), '原段');
    assert.equal(r1.outcome, 'delivery_unknown'); assert.equal(bridge.n(), 1);
    assert.equal(cancelDelivery({ file, rootBase, now: NOW }).ok, true);
    const late1 = recordLateReceipt({ file, toolUseId: rootBase + ':s1', status: 'sent', attemptId: rootBase + ':s1:attempt', epoch: 1, evidence: 'rcpt-cl-h', now: NOW });
    assert.equal(late1.ok, true); assert.equal(late1.appended, 1); assert.equal(late1.type, 'delivery-corrected');
    const lateDup = recordLateReceipt({ file, toolUseId: rootBase + ':s1', status: 'sent', attemptId: rootBase + ':s1:attempt', epoch: 1, evidence: 'rcpt-cl-h', now: NOW });
    assert.equal(lateDup.duplicate, true); assert.equal(lateDup.appended, 0);
    const lateConflict = recordLateReceipt({ file, toolUseId: rootBase + ':s1', status: 'failed', attemptId: rootBase + ':s1:attempt', epoch: 1, evidence: 'rcpt-cl-h2', now: NOW });
    assert.equal(lateConflict.ok, false); assert.equal(lateConflict.why, 'conflict', '矛盾回执待核');
    assert.equal(readEvents(file).filter((e) => e.type === 'delivery-corrected').length, 1, '只修一次');
    const next = await say(toolDeps(file, dir, makeBridge(), { toolUseId: 'tu-cl-2', business: parts }), '次段');
    assert.equal(next.why, 'cancelled'); assert.equal(bridge.n(), 1, '取消+迟到都不补发'); assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 1);
  }
});
