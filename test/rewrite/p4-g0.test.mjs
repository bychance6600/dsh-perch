// T-119 · P4-G0：删除与撤权读侧先行（合成临时账本；不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openLedger } from '../../src/ledger.js';
import { presentAffectPrompt, clearAffectEventsCache } from '../../plugin/index.js';
import { affectPresentation } from '../../src/affectpresent.js';
import { readEvents as ledgerReadEvents, clearReadEventsFileCache } from '../../src/ledgerread.js';
import { readEvents as snapshotReadEvents } from '../../src/snapshot.js';
import { cachedSectionOutput } from '../../src/l2outputcache.js';

const TS = '2026-12-30T00:00:00.000Z';
const OWNER = { viewer: 'owner', instanceId: 'i1' };
const PUB = { kind: 'public', id: null };
const OWN = { kind: 'owner', id: null };
const HER = { kind: 'her', person_id: null };
const base = (over = {}) => ({ turn_id: 't-g0', ts: TS, source: HER, audience: PUB, tags: [], refs: [], ...over });
const tmp = (t) => { const dir = mkdtempSync(join(tmpdir(), 'perch-p4g0-')); t.after(() => { clearAffectEventsCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }); return dir; };
const cfgOf = (file, over = {}) => ({ ledgerFile: file, instanceId: 'g0', ...over });
function add(ledger, spec) { return ledger.append(base(spec)); }

test('AC1/R0 热追加删除报告：presentAffectPrompt 隐藏被删感受及依赖它的回看/调节，未删邻条仍在；清缓存冷读一致', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const src = add(l, { id: 's1', type: 'utterance', body: '合成来源一' });
  const a1 = add(l, { id: 'a1', type: 'affect-report', body: '合成失落A', refs: ['s1'] });
  const n1 = add(l, { id: 'n1', type: 'affect-report', body: '合成邻条N', refs: [] });
  add(l, { id: 'v1', type: 'affect-revisited', body: '合成回看V', refs: ['a1'] });
  add(l, { id: 'g1', type: 'regulation-action', body: '合成调节G', refs: ['a1'] });
  const before = presentAffectPrompt(cfgOf(file));
  assert.ok(before.includes('合成失落A') && before.includes('合成邻条N') && before.includes('合成回看V') && before.includes('合成调节G'), before);
  assert.ok(a1.id === 'a1' && n1.id === 'n1' && src.id === 's1');
  // 追加 deleted 指向报告本身：热读（缓存里已有旧证词）必须立刻隐藏
  add(l, { id: 'del-a1', type: 'deleted', body: '删除', refs: ['a1'], source: { kind: 'system', person_id: null }, audience: OWN });
  const hot = presentAffectPrompt(cfgOf(file));
  assert.equal(hot.includes('合成失落A'), false, '热读不应再出现被删报告原文');
  assert.equal(hot.includes('合成回看V'), false, '热读不应再出现依赖被删报告的回看');
  assert.equal(hot.includes('合成调节G'), false, '热读不应再出现依赖被删报告的调节');
  assert.ok(hot.includes('合成邻条N'), '未删邻条仍在');
  assert.equal(hot.includes('a1'), false, '不泄露被删 id：' + hot);
  // 清缓存冷读与热读一致
  clearAffectEventsCache(file);
  const cold = presentAffectPrompt(cfgOf(file));
  assert.equal(cold, hot, '清缓存冷读与热追加结果一致');
});

test('AC1/R0 删除唯一来源：依赖它的报告/回看隐藏；邻条仍在；热读、冷读与真实重启进程一致', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 's2', type: 'utterance', body: '合成来源二' });
  add(l, { id: 's3', type: 'utterance', body: '合成来源三' });
  add(l, { id: 'a2', type: 'affect-report', body: '合成来源报告', refs: ['s2'] });
  add(l, { id: 'b2', type: 'affect-report', body: '合成邻报告', refs: ['s3'] });
  add(l, { id: 'v2', type: 'affect-revisited', body: '合成来源回看', refs: ['a2'] });
  const before = presentAffectPrompt(cfgOf(file));
  assert.ok(before.includes('合成来源报告') && before.includes('合成来源回看') && before.includes('合成邻报告'), before);
  // 只删来源，不删报告本身：报告失去必要依据，应随之隐藏
  add(l, { id: 'del-s2', type: 'deleted', body: '删除', refs: ['s2'], source: { kind: 'system', person_id: null }, audience: OWN });
  const hot = presentAffectPrompt(cfgOf(file));
  assert.equal(hot.includes('合成来源报告'), false, '唯一来源被删后报告不出现（热读）');
  assert.equal(hot.includes('合成来源回看'), false, '依赖报告的回看不出现（热读）');
  assert.ok(hot.includes('合成邻报告'), '未删邻条仍在');
  clearAffectEventsCache(file);
  const cold = presentAffectPrompt(cfgOf(file));
  assert.equal(cold, hot, '清缓存冷读一致');
  // 真实重启：新进程/新模块实例冷读同一账本
  const pluginHref = pathToFileURL(fileURLToPath(new URL('../../plugin/index.js', import.meta.url))).href;
  const script = 'import { presentAffectPrompt } from ' + JSON.stringify(pluginHref) + ';'
    + 'process.stdout.write(presentAffectPrompt(' + JSON.stringify({ ledgerFile: file, instanceId: 'g0' }) + '));';
  const fresh = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
  assert.equal(fresh, hot, '重启/冷读与热读一致，不回流被删材料');
});

test('AC3 换人、撤权、授权过期无需新事件即生效；无权者不得条目或数量', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 'pub1', type: 'affect-report', body: '合成公开证词', refs: [], audience: PUB });
  add(l, { id: 'priv1', type: 'affect-report', body: '合成私密证词', refs: [], audience: { kind: 'person', id: 'p1' } });
  const grant = (over = {}) => ({ viewer: 'owner', instanceId: 'g0', scopes: ['person:p1'], purpose: 'g0', expiresAt: Date.now() + 3600000, ...over });
  // 无授权：只出公开
  const no = presentAffectPrompt(cfgOf(file));
  assert.ok(no.includes('合成公开证词'));
  assert.equal(no.includes('合成私密证词'), false);
  // 有效授权：私密出现（并建立缓存）
  const yes = presentAffectPrompt(cfgOf(file, { grants: [grant()] }));
  assert.ok(yes.includes('合成私密证词'), '有效授权可见');
  // 同一账本、不追加任何事件：授权过期即失效
  const expired = presentAffectPrompt(cfgOf(file, { grants: [grant({ expiresAt: Date.now() - 1000 })] }));
  assert.equal(expired.includes('合成私密证词'), false, '授权过期无新事件也失效');
  assert.ok(expired.includes('合成公开证词'));
  // 换实例：授权不匹配
  const other = presentAffectPrompt(cfgOf(file, { grants: [grant({ instanceId: 'other' })] }));
  assert.equal(other.includes('合成私密证词'), false, '别的实例授权不生效');
  // 换人（guest）即便带着 owner 授权也看不到私密；公开仍在
  const guest = presentAffectPrompt(cfgOf(file, { viewer: 'guest', grants: [grant()] }));
  assert.equal(guest.includes('合成私密证词'), false, 'guest 无权看私密');
  assert.ok(guest.includes('合成公开证词'));
  // 模块入口：未授权时连条目/数量/id 都不给；失败与空可区分（ok:false vs ok:true 空）
  const events = [
    base({ seq: 1, id: 'pub1', type: 'affect-report', body: '合成公开证词', refs: [], audience: PUB }),
    base({ seq: 2, id: 'priv1', type: 'affect-report', body: '合成私密证词', refs: [], audience: { kind: 'person', id: 'p1' } }),
  ];
  const pres = affectPresentation(events, OWNER, { grants: [], now: Date.now() });
  assert.equal(pres.ok, true);
  assert.deepEqual(pres.then.map((x) => x.id), ['pub1']);
  assert.equal(JSON.stringify(pres).includes('priv1'), false, '不泄露无权条目 id');
  assert.equal(JSON.stringify(pres).includes('合成私密证词'), false, '不泄露无权正文');
  assert.equal(Object.prototype.hasOwnProperty.call(pres, 'count'), false, '没有数量字段');
  const bad = affectPresentation(null, OWNER, {});
  assert.equal(bad.ok, false, '读取/输入失败返回 ok:false，不伪装成 ok:true 的空视图');
});

test('AC4 增量与全量一致：删除→重置→新证词；坏尾/截断/断链不沿用旧缓存', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); let l = openLedger({ file });
  add(l, { id: 's4', type: 'utterance', body: '合成来源四' });
  add(l, { id: 'a4', type: 'affect-report', body: '合成旧证词A4', refs: ['s4'] });
  add(l, { id: 'n4', type: 'affect-report', body: '合成邻条N4', refs: [] });
  add(l, { id: 'v4', type: 'affect-revisited', body: '合成回看V4', refs: ['a4'] });
  const before = presentAffectPrompt(cfgOf(file));
  assert.ok(before.includes('合成旧证词A4') && before.includes('合成邻条N4') && before.includes('合成回看V4'));
  // 热追加删除：增量路径
  add(l, { id: 'del-a4', type: 'deleted', body: '删除', refs: ['a4'], source: { kind: 'system', person_id: null }, audience: OWN });
  const hot1 = presentAffectPrompt(cfgOf(file));
  const final1 = presentAffectPrompt(cfgOf(file));
  assert.equal(final1, hot1, '第二次热读稳定');
  assert.equal(hot1.includes('合成旧证词A4'), false);
  assert.equal(hot1.includes('合成回看V4'), false);
  assert.ok(hot1.includes('合成邻条N4'));
  // 全量重建对照
  clearAffectEventsCache(file);
  const cold1 = presentAffectPrompt(cfgOf(file));
  assert.equal(cold1, hot1, '同一事件序列增量与全量重建可见结果一致');
  // 追加 reset-completed + 新证词：旧 epoch 全部不可见；增量与全量一致
  add(l, { id: 'reset-1', type: 'reset-completed', body: '重置', source: { kind: 'system', person_id: null }, audience: PUB });
  add(l, { id: 'a5', type: 'affect-report', body: '合成重置后A5', refs: [] });
  const hot2 = presentAffectPrompt(cfgOf(file));
  clearAffectEventsCache(file);
  const cold2 = presentAffectPrompt(cfgOf(file));
  assert.equal(cold2, hot2, 'reset 后增量与全量一致');
  assert.ok(hot2.includes('合成重置后A5'));
  assert.equal(hot2.includes('合成邻条N4'), false, 'reset 后旧 epoch 证词不出现');
  // 坏尾（半行、无换行）不沿用旧缓存，失败返回空串
  const rawGood = readFileSync(file, 'utf8');
  appendFileSync(file, '{"seq":999,"id":"half', 'utf8');
  assert.equal(presentAffectPrompt(cfgOf(file)), '', '坏尾不沿用旧缓存');
  writeFileSync(file, rawGood, 'utf8');
  assert.ok(presentAffectPrompt(cfgOf(file)).includes('合成重置后A5'), '完整账本恢复后正常');
  // 截断（文件变短、去掉末条新证词）：不得沿用缓存里的旧派生
  const lines = rawGood.split('\n').filter((x) => x.trim() !== '');
  writeFileSync(file, lines.slice(0, lines.length - 1).join('\n') + '\n', 'utf8');
  const truncated = presentAffectPrompt(cfgOf(file));
  assert.equal(truncated.includes('合成重置后A5'), false, '截断后不沿用旧缓存中的新证词');
  // 断链：追加 seq 不连续的 deleted（首条 seq ≠ lastSeq+1）→ 回退全量重建，删除仍生效
  writeFileSync(file, rawGood, 'utf8');
  clearAffectEventsCache(file);
  assert.ok(presentAffectPrompt(cfgOf(file)).includes('合成重置后A5'));
  const rawLines = rawGood.split('\n').filter((x) => x.trim() !== '');
  const lastEv = JSON.parse(rawLines[rawLines.length - 1]);
  const gapDel = { ...lastEv, seq: lastEv.seq + 5, id: 'del-a5-gap', type: 'deleted', body: '删除', refs: ['a5'], source: { kind: 'system', person_id: null }, audience: OWN };
  appendFileSync(file, JSON.stringify(gapDel) + '\n', 'utf8');
  const gapHot = presentAffectPrompt(cfgOf(file));
  assert.equal(gapHot.includes('合成重置后A5'), false, '断链追加删除后不沿用旧派生');
  clearAffectEventsCache(file);
  assert.equal(presentAffectPrompt(cfgOf(file)), gapHot, '断链后冷读与热读一致');
  assert.ok(l);
});

test('AC4 返工：删除→非 affect 隐藏引用→新证词，热读=冷读（闭包跨类型/来源传播）', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 's1', type: 'utterance', body: '合成来源S1' });
  add(l, { id: 'a1', type: 'affect-report', body: '合成报告A1', refs: ['s1'] });
  add(l, { id: 'del-a1', type: 'deleted', body: '删除', refs: ['a1'], source: { kind: 'system', person_id: null }, audience: OWN });
  // 先读一次建立缓存（缓存里已有删除集合）
  const initial = presentAffectPrompt(cfgOf(file));
  assert.equal(initial.includes('合成报告A1'), false, '已删报告不出现');
  // 追加非 affect 的 her utterance，refs 指向已删 a1：它本身不是证词，但进入删除闭包
  add(l, { id: 'x1', type: 'utterance', body: '合成隐藏引用X1', refs: ['a1'] });
  // 追加引用 x1 的新 her 证词：依赖链不得因增量缓存被截断
  add(l, { id: 'v1', type: 'affect-report', body: '合成基于X1的新报告V1', refs: ['x1'] });
  const hot = presentAffectPrompt(cfgOf(file));
  assert.equal(hot.includes('合成基于X1的新报告V1'), false, '热读不显示依赖已删隐藏引用的新证词');
  assert.equal(hot.includes('合成隐藏引用X1'), false, '隐藏引用本身不出现在证词');
  assert.equal(hot, '', '本序列无任何可见证词');
  clearAffectEventsCache(file);
  const cold = presentAffectPrompt(cfgOf(file));
  assert.equal(hot, cold, '热读=冷读（全量重算）');
  assert.equal(cold, '');
  // 再追加独立邻条：热读与冷读都只显示邻条
  add(l, { id: 'n1', type: 'affect-report', body: '合成独立邻条N1', refs: [] });
  const hot2 = presentAffectPrompt(cfgOf(file));
  assert.ok(hot2.includes('合成独立邻条N1'), '未删邻条仍在');
  assert.equal(hot2.includes('合成基于X1的新报告V1'), false, '隐藏链新证词仍不出现');
  clearAffectEventsCache(file);
  assert.equal(hot2, presentAffectPrompt(cfgOf(file)), '追加邻条后热冷一致');
});

test('affectPresentation 直接入口：当前 epoch + 删除反向依赖（来源/报告/回看/调节）先于授权过滤；不改入参', () => {
  const mk = (seq, id, type, body, refs, over = {}) => ({ ...base({ seq, id, type, body, refs, ...over }) });
  const oldReport = mk(1, 'old-a', 'affect-report', '合成旧纪report', ['old-s']);
  const reset = mk(2, 'rst', 'reset-completed', '', [], { source: { kind: 'system', person_id: null } });
  const source = mk(3, 's', 'utterance', '合成来源');
  const report = mk(4, 'a', 'affect-report', '合成报告正文', ['s'], { certainty: '确定' });
  const revisit = mk(5, 'v', 'affect-revisited', '合成回看正文', ['a']);
  const regulate = mk(6, 'g', 'regulation-action', '合成调节正文', ['a']);
  const neighbor = mk(7, 'n', 'affect-report', '合成邻条', []);
  const delSource = mk(8, 'del-s', 'deleted', '删除来源', ['s'], { source: { kind: 'system', person_id: null }, audience: OWN });
  const events = [oldReport, reset, source, report, revisit, regulate, neighbor, delSource];
  const snapshot = JSON.stringify(events);
  const out = affectPresentation(events, OWNER, { grants: [], now: Date.now() });
  assert.equal(out.ok, true);
  assert.deepEqual(out.then.map((x) => x.id), ['n'], '旧 epoch 与失去唯一来源的报告都隐藏，邻条仍在');
  assert.deepEqual(out.later.map((x) => x.id), []);
  assert.deepEqual(out.regulation.map((x) => x.id), []);
  assert.equal(JSON.stringify(out).includes('合成报告正文'), false);
  assert.equal(JSON.stringify(out).includes('合成回看正文'), false);
  assert.equal(JSON.stringify(out).includes('合成调节正文'), false);
  assert.equal(JSON.stringify(events), snapshot, '不改入参');
  // 删除报告本身：回看/调节隐藏；来源未删不单独成证词
  const del2 = { ...reset, seq: 20, id: 'del-a2', type: 'deleted', body: '删除报告', refs: ['a'], source: { kind: 'system', person_id: null }, audience: OWN };
  const out2 = affectPresentation([oldReport, reset, source, report, revisit, regulate, neighbor, del2], OWNER, {});
  assert.deepEqual(out2.then.map((x) => x.id), ['n']);
  assert.deepEqual(out2.later.map((x) => x.id), []);
  assert.deepEqual(out2.regulation.map((x) => x.id), []);
});

test('AC4 同型检查：l2outputcache 遇到删除/失效追加必须重算受影响节，不复用旧输出', () => {
  const ix = { events: [], appendLog: [], version: 0, appendBase: 0 };
  let calls = 0;
  const compute = () => { calls += 1; return calls === 1 ? '旧输出' : '重算输出'; };
  assert.equal(cachedSectionOutput(ix, 'claims', compute), '旧输出');
  const deleted = { id: 'del-x', type: 'deleted', body: '删除', refs: ['claim-1'], source: { kind: 'system', person_id: null }, audience: PUB, tags: [] };
  ix.events.push(deleted); ix.appendLog.push(deleted); ix.version = 1;
  assert.equal(cachedSectionOutput(ix, 'claims', compute), '重算输出', '追加 deleted 必须重算 claims');
  assert.equal(calls, 2);
  // derived-invalidated 同理
  calls = 0;
  const ix2 = { events: [], appendLog: [], version: 0, appendBase: 0 };
  const compute2 = () => { calls += 1; return calls === 1 ? '旧输出' : '重算输出'; };
  assert.equal(cachedSectionOutput(ix2, 'knowledge', compute2), '旧输出');
  const inval = { id: 'inv-1', type: 'derived-invalidated', body: '', refs: ['k-1'], source: { kind: 'system', person_id: null }, audience: PUB, tags: [] };
  ix2.events.push(inval); ix2.appendLog.push(inval); ix2.version = 1;
  assert.equal(cachedSectionOutput(ix2, 'knowledge', compute2), '重算输出', '追加 derived-invalidated 必须重算 knowledge');
});

test('AC4 同型检查：ledgerread 追加/截断/坏尾与 snapshot 冷读一致，旧缓存不回流', (t) => {
  const dir = tmp(t); const file = join(dir, 'ledger.jsonl'); const l = openLedger({ file });
  add(l, { id: 'lr-1', type: 'utterance', body: '合成流水一' });
  add(l, { id: 'lr-2', type: 'affect-report', body: '合成流水证词', refs: [] });
  clearReadEventsFileCache(file);
  const first = ledgerReadEvents(file);
  assert.deepEqual(first, snapshotReadEvents(file));
  // 追加 deleted：增量读到的也是含删除事件的新账本，与冷读一致
  add(l, { id: 'lr-del', type: 'deleted', body: '删除', refs: ['lr-2'], source: { kind: 'system', person_id: null }, audience: OWN });
  const appended = ledgerReadEvents(file);
  assert.deepEqual(appended, snapshotReadEvents(file), '追加后与冷读一致');
  assert.ok(appended.some((e) => e.id === 'lr-del' && e.type === 'deleted'), '删除事件不被缓存吞掉');
  // 坏尾（半行）：按 readEvents 原口径报错，不返回旧缓存
  const raw = readFileSync(file, 'utf8');
  writeFileSync(file, raw.slice(0, raw.length - 7), 'utf8');
  assert.throws(() => ledgerReadEvents(file), /账本读不出来/);
  assert.throws(() => snapshotReadEvents(file), /账本读不出来/);
  // 截断为更短合法前缀：重读新内容，不沿用旧缓存
  writeFileSync(file, raw, 'utf8');
  const lines = raw.split('\n').filter((x) => x.trim() !== '');
  writeFileSync(file, lines.slice(0, 1).join('\n') + '\n', 'utf8');
  const truncated = ledgerReadEvents(file);
  assert.deepEqual(truncated, snapshotReadEvents(file));
  assert.equal(truncated.some((e) => e.id === 'lr-del'), false, '截断后不返回旧缓存事件');
});
