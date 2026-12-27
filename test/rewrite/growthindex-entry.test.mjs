// T-105 / spec-ledger-latency@1：真实入口 presentL2RestPrompt 的索引路径、账本缓存增量/失效、reader/grants/includeOffers/settings/now 不串。
// 对照物：同一账本用原数组实现重算的三节结果（presentGrowth / presentGrowthReview / presentRelevantGrowth）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, truncateSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  growthViewOf, clearGrowthIndexCache, growthIndexCacheStats,
} from '../../src/growthindex.js';
import * as L from '../../src/growthloop.js';
import * as R from '../../src/growthreview.js';
import { presentGrowth } from '../../src/l2wirepresent.js';
import { presentL2RestPrompt, clearAffectEventsCache } from '../../plugin/index.js';
import { readEvents } from '../../src/snapshot.js';
import { currentEpochEvents } from '../../src/epochview.js';
import { filterVisible } from '../../src/visibility.js';
import { readerFromHost } from '../../src/authority.js';
import { readSettings } from '../../src/settingsschema.js';

const DAY = 86400000;
const T0 = Date.parse('2026-12-26T04:41:00.000Z');
const OWNER_READER = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' });
const GUEST_READER = readerFromHost({ authenticated: true, viewer: 'guest', instanceId: 'dsh-perch' });

function makeEvent(seq, over = {}) {
  const ts = over.ts ?? new Date(T0 - (400 - seq) * 60000).toISOString();
  return {
    seq,
    id: `ev-${seq}`,
    turn_id: 't-105',
    type: 'judgment',
    ts,
    recorded_at: over.recorded_at ?? ts,
    body: `正文-${seq}`,
    body_hash: `sha256:${'0'.repeat(60)}${String(seq).padStart(4, '0')}`,
    refs: [],
    tags: [],
    fidelity: 'original',
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    inferred: false,
    taint: null,
    taint_refs: [],
    evidence_refs: [],
    counterevidence_refs: [],
    prev_hash: null,
    self_hash: `sha256:${'1'.repeat(60)}${String(seq).padStart(4, '0')}`,
    ...over,
  };
}

function writeLedger(file, events) {
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
}
function appendEv(file, events, over) {
  const last = events.length ? events[events.length - 1] : null;
  const seq = last ? last.seq + 1 : 1;
  const ev = makeEvent(seq, {
    ...over,
    prev_hash: last ? last.self_hash : null,
    self_hash: `sha256:${'2'.repeat(60)}${String(seq).padStart(4, '0')}`,
  });
  appendFileSync(file, `${JSON.stringify(ev)}\n`, 'utf8');
  events.push(ev);
  return ev;
}

function craftedEvents() {
  const out = [];
  const add = (type, id, offsetMs, body, opts = {}) => {
    const ts = new Date(T0 + offsetMs).toISOString();
    out.push(makeEvent(out.length + 1, { id, type, ts, recorded_at: ts, body, ...opts }));
  };
  add('judgment', 'j-old', -20 * DAY, '我认下一条旧判断：不为了迎合别人把自己丢掉', { tags: ['stance:adopt'] });
  add('judgment', 'j-refine', -15 * DAY, '旧表述：先顾好自己', { tags: ['stance:adopt'] });
  add('revise', 'r-refine', -14 * DAY, '新表述：先顾好自己，再顾别人', { tags: ['refined'], refs: ['j-refine'] });
  add('judgment', 'j-pend', -8 * DAY, '累了就停下来，不硬撑', { tags: ['stance:adopt'] });
  add('action-observed', 'a-pend', -7 * DAY, '累了那天我停下来休息。', { refs: ['j-pend'] });
  add('judgment', 'j-linked', -8 * DAY, '答应自己的事要做到', { tags: ['stance:adopt'] });
  add('action-observed', 'a-linked', -7 * DAY, '我按答应的做了。', { refs: ['j-linked'] });
  add('outcome-observed', 'o-linked', -6 * DAY, '做完之后心里踏实。', { refs: ['j-linked', 'a-linked'] });
  add('revise', 'r-linked', -5 * DAY, '确认，照旧', { tags: ['confirmed'], refs: ['j-linked'] });
  add('judgment', 'j-ca', -8 * DAY, '我什么都可以自己扛', { tags: ['stance:adopt'] });
  add('judgment', 'j-cb', -5 * DAY, '我其实需要别人搭把手', { tags: ['stance:adopt', 'contradicts'], refs: ['j-ca'] });
  add('see', 'see-old', -9 * DAY, '我最近一直在硬撑，也不想再迎合谁了', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  add('judgment', 'j1', -9 * DAY, '不为了迎合别人把自己丢掉，要有自己的想法', { tags: ['stance:adopt'], refs: ['see-old'] });
  add('refusal', 'refusal-1', -3 * DAY, '每天整理清单发给他这件事我不接');
  add('see', 'see-recent', -30 * 60000, '今天又在想迎合别人和自己的想法', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null }, refs: ['j1'] });
  add('see', 'see-recent-2', -20 * 60000, '听他们说先顾好自己', { source: { kind: 'other', person_id: 'x' }, audience: { kind: 'public', id: null } });
  add('see', 'see-recent-3', -10 * 60000, '也别忘了答应过的事', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  return out;
}

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-t105-'));
  t.after(() => { clearGrowthIndexCache(); clearAffectEventsCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}

/** 与 presentL2RestPrompt 同口径：settings 经 readSettings 规范化；三节可见集分别 includeOffers=true/true/false。 */
function oldSections(file, { viewer = 'owner', instanceId = 'dsh-perch', grants = [], now, settings, tz } = {}) {
  const reader = viewer === 'guest' ? readerFromHost({ authenticated: true, viewer: 'guest', instanceId }) : readerFromHost({ authenticated: true, viewer: 'owner', instanceId });
  const raw = currentEpochEvents(readEvents(file));
  const inc = filterVisible(reader, raw, { grants, now, includeOffers: true });
  const exc = filterVisible(reader, raw, { grants, now, includeOffers: false });
  const o = { now, settings, timeZone: tz };
  return {
    growth: presentGrowth(inc, o),
    nudge: R.presentGrowthReview(inc, o),
    relevant: L.presentRelevantGrowth(exc, o),
  };
}

function withNow(now, fn) {
  const orig = Date.now;
  Date.now = () => now;
  try { return fn(); } finally { Date.now = orig; }
}

function callSections(cfg, now, { assemble = true } = {}) {
  return withNow(now, () => ({
    growth: presentL2RestPrompt('growth', cfg, assemble ? { toolStep: 1 } : undefined),
    nudge: presentL2RestPrompt('growth-nudge', cfg, assemble ? { toolStep: 1 } : undefined),
    relevant: presentL2RestPrompt('growth-relevant', cfg, assemble ? { toolStep: 1 } : undefined),
  }));
}

function normSettings(settings) {
  const r = readSettings(settings ?? {});
  return r && r.ok ? r.settings : undefined;
}

test('T-105 真实入口等价：同一账本多组 now/settings/timeZone 顺序调用（缓存共享）都与原实现一致，assemble 不写账本', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const events = craftedEvents();
  writeLedger(file, events);
  const before = readFileSync(file);
  const cases = [
    { now: T0, tz: 'Asia/Shanghai', settings: undefined },
    { now: T0 + 8 * DAY, tz: 'Asia/Shanghai', settings: undefined },
    { now: T0 + 95 * DAY, tz: 'UTC', settings: undefined },
    { now: T0, tz: 'America/New_York', settings: { day: { growthReviewMode: 'turn', growthReviewEveryTurns: 2, growthReviewDailyLimit: 2, growthReviewMaxChars: 900, growthReviewAfterDays: 3, growthReviewFadeDays: 30, growthReviewCooldownDays: 1, growthReviewMaxItems: 3, growthReviewMaxOffers: 1 } } },
    { now: T0, tz: 'Asia/Shanghai', settings: { day: { growthReviewMode: 'off' } } },
    { now: T0 + 8 * DAY, tz: 'Not/AZone', settings: { day: { growthReviewAfterDays: 3, growthReviewFadeDays: 30 } } },
  ];
  let sawGrowth = false; let sawNudge = false;
  for (const c of cases) {
    const cfg = { ledgerFile: file, timeZone: c.tz, ...(c.settings === undefined ? {} : { settings: c.settings }) };
    const got = callSections(cfg, c.now, { assemble: true });
    const exp = oldSections(file, { now: c.now, tz: c.tz, settings: normSettings(c.settings) });
    assert.equal(got.growth, exp.growth, `growth @${new Date(c.now).toISOString()} ${c.tz}`);
    assert.equal(got.nudge, exp.nudge.text, `nudge @${new Date(c.now).toISOString()} ${c.tz}`);
    assert.equal(got.relevant, exp.relevant, `relevant @${new Date(c.now).toISOString()} ${c.tz}`);
    if (got.growth !== '') sawGrowth = true;
    if (got.nudge !== '') sawNudge = true;
  }
  assert.ok(sawGrowth && sawNudge, '用例应覆盖非空 growth / nudge 输出');
  assert.deepEqual(readFileSync(file), before, 'assemble 阶段不写账本');
});

test('T-105 真实入口：refresh 才写 offer；写完下一次求值看见新状态（growth 让位 / 当日不再出卡）', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const events = craftedEvents();
  writeLedger(file, events);
  clearGrowthIndexCache();
  const cfg = { ledgerFile: file, timeZone: 'Asia/Shanghai' };
  // 注意：writeGrowthReviewOffer 用真实 new Date() 给 offer 记 ts（不读 Date.now），所以这里用真实当前时间当 now，
  // 保证「写完 offer → 下一次求值」落在同一本地日（与真实会话一致）。
  const now = Date.now();

  const assemble = callSections(cfg, now, { assemble: true });
  const size0 = statSync(file).size;
  const beforeAssemble = oldSections(file, { now, tz: 'Asia/Shanghai', settings: normSettings(undefined) });
  assert.equal(assemble.nudge, beforeAssemble.nudge.text);
  assert.ok(assemble.nudge.includes('成长回看'), 'assemble 应有卡文本');
  assert.equal(statSync(file).size, size0, 'assemble 不写 offer');

  // refresh：无 toolStep → 写 offer（读路径除现有 offer 写入外不写账本）
  const countBefore = currentEpochEvents(readEvents(file)).length;
  const refresh = callSections(cfg, now, { assemble: false });
  const size1 = statSync(file).size;
  assert.ok(size1 > size0, 'refresh 后账本追加了 offer');
  assert.equal(refresh.nudge, beforeAssemble.nudge.text, '同一 scheduleReview 口径 → 文本一致');
  assert.equal(refresh.growth, beforeAssemble.growth);
  const afterWrite = currentEpochEvents(readEvents(file));
  const offers = afterWrite.filter((e) => e.type === 'growth-review-offer');
  assert.ok(offers.length >= 1, '账本里出现 growth-review-offer');
  assert.ok(offers.every((e) => e.tags.some((x) => typeof x === 'string' && x.startsWith('growth-review-card:'))));
  const added = afterWrite.slice(countBefore);
  assert.equal(added.length, offers.length, 'refresh 之后新增事件只有 offer，没有别的写入');
  assert.ok(added.every((e) => e.type === 'growth-review-offer'), '只追加 offer 事件（不改旧行/不写第二份真相）');

  // 写完后的第一次求值：与原实现在新账本上一致（growth 让位、当日 dailyLimit 命中）
  const next = callSections(cfg, now, { assemble: true });
  const expNext = oldSections(file, { now, tz: 'Asia/Shanghai', settings: normSettings(undefined) });
  assert.equal(next.growth, expNext.growth);
  assert.equal(next.nudge, expNext.nudge.text);
  assert.equal(next.relevant, expNext.relevant);
  assert.equal(next.nudge, '', '当日卡已出过 → 不再出卡');
  const size2 = statSync(file).size;
  assert.equal(size2, size1, '后续 assemble 不再写账本');
});

test('T-105 增量：追加 1 条后首次 pass 只读新增字节（growth 索引不整本重建），输出立即反映且与原实现一致', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const events = craftedEvents();
  writeLedger(file, events);
  clearGrowthIndexCache();
  const cfg = { ledgerFile: file, timeZone: 'Asia/Shanghai' };
  const now = T0;
  const stats0 = growthIndexCacheStats();
  const cold = callSections(cfg, now, { assemble: true });
  const stats1 = growthIndexCacheStats();
  assert.equal(stats1.fullReads - stats0.fullReads, 1, '冷启动整本读一次建索引');
  assert.equal(stats1.appendReads - stats0.appendReads, 0);
  assert.equal(cold.relevant.includes('j1'), true, '相关节不是空');

  const warm = callSections(cfg, now, { assemble: true });
  const stats2 = growthIndexCacheStats();
  assert.equal(stats2.fullReads, stats1.fullReads, 'warm 不整本重读');
  assert.equal(stats2.appendReads, stats1.appendReads, 'warm 不读新增字节');
  assert.ok(stats2.tailChecks > stats1.tailChecks, 'warm 仍做 tail 判鲜');
  assert.equal(warm.growth, cold.growth);
  assert.equal(warm.relevant, cold.relevant);

  // 追加 1 条判断（旧 ts → 立刻 due；正文能命中最近话题）
  const appended = appendEv(file, events, {
    id: 'j-appended',
    type: 'judgment',
    ts: new Date(T0 - 10 * DAY).toISOString(),
    body: '不为了迎合别人把自己丢掉，要有自己的想法（追加）',
    tags: ['stance:adopt'],
  });
  void appended;
  const stats3 = growthIndexCacheStats();
  const after1 = callSections(cfg, now, { assemble: true });
  const stats4 = growthIndexCacheStats();
  assert.equal(stats4.fullReads, stats3.fullReads, '追加 1 条后不整本重建成长索引');
  assert.equal(stats4.appendReads - stats3.appendReads, 1, '追加只读新增字节一次');
  assert.ok(stats4.bytesAppended - stats3.bytesAppended > 0, '记到新增字节数');
  const exp1 = oldSections(file, { now, tz: 'Asia/Shanghai', settings: normSettings(undefined) });
  assert.equal(after1.growth, exp1.growth, '追加后 growth 与原实现一致');
  assert.equal(after1.nudge, exp1.nudge.text, '追加后 nudge 与原实现一致');
  assert.equal(after1.relevant, exp1.relevant, '追加后 relevant 与原实现一致');
  assert.ok(after1.relevant.includes('j-appended'), '新判断立刻进相关节（与原实现一致）');

  // 再追加一条发言（话题变化）：查询变了但候选池不整池重建；输出仍与原实现一致
  appendEv(file, events, {
    id: 'see-append', type: 'see', ts: new Date(T0 - 5 * 60000).toISOString(),
    body: '现在最想先顾好自己，再考虑迎合别人',
    source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null },
  });
  const stats5 = growthIndexCacheStats();
  const after2 = callSections(cfg, now, { assemble: true });
  const stats6 = growthIndexCacheStats();
  assert.equal(stats6.fullReads, stats5.fullReads, '追加发言不整本重建');
  assert.equal(stats6.appendReads - stats5.appendReads, 1);
  const exp2 = oldSections(file, { now, tz: 'Asia/Shanghai', settings: normSettings(undefined) });
  assert.equal(after2.growth, exp2.growth);
  assert.equal(after2.nudge, exp2.nudge.text);
  assert.equal(after2.relevant, exp2.relevant, '话题变化后 relevant 与原实现一致');
});

test('T-105 失效：reset / 截短 / 替换 / 换文件 / 删除 / partial 末行 都不返回过期结果', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const fileB = join(dir, 'other.jsonl');
  const events = craftedEvents();
  writeLedger(file, events);
  const cfg = { ledgerFile: file, timeZone: 'Asia/Shanghai' };
  const now = T0 + 8 * DAY;
  const exp = (f, o = {}) => oldSections(f, { now, tz: 'Asia/Shanghai', settings: normSettings(undefined), ...o });
  let got = callSections(cfg, now, { assemble: true });
  let e = exp(file);
  assert.equal(got.growth, e.growth); assert.equal(got.nudge, e.nudge.text); assert.equal(got.relevant, e.relevant);
  const gBeforeReset = got.growth;

  // reset-completed：当前 epoch 从这条起；旧判断不再可见（结果必须等于原实现在新账本上重算）
  appendEv(file, events, { id: 'reset-1', type: 'reset-completed', ts: new Date(T0).toISOString(), body: '', source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null } });
  appendEv(file, events, { id: 'j-after-reset', type: 'judgment', ts: new Date(T0 - 60000).toISOString(), body: '重置之后：不要一味迎合别人，要有自己的想法', tags: ['stance:adopt'] });
  got = callSections(cfg, now, { assemble: true });
  e = exp(file);
  assert.equal(got.growth, e.growth, 'reset 后 growth 与原实现一致');
  assert.equal(got.nudge, e.nudge.text, 'reset 后 nudge 与原实现一致');
  assert.equal(got.relevant, e.relevant, 'reset 后 relevant 与原实现一致');
  assert.notEqual(got.growth, gBeforeReset, 'reset 后不再返回旧 epoch 的成长轨迹');
  assert.equal(got.nudge.includes('j-after-reset'), true, 'reset 后新事件可见（到期回看）');
  assert.equal(got.relevant, '', 'reset 后无最近发言 → 相关节为空（旧 epoch 发言不再可见）');

  // 截短（写回更小的前缀）→ 整份重建
  writeLedger(file, events.slice(0, 9));
  got = callSections(cfg, now, { assemble: true });
  e = exp(file);
  assert.equal(got.growth, e.growth); assert.equal(got.nudge, e.nudge.text); assert.equal(got.relevant, e.relevant);

  // 替换成另一份账本（不同内容/长度）
  const eventsB = [
    makeEvent(1, { id: 'b1', ts: new Date(T0 - 9 * DAY).toISOString(), body: '另一份账本：先顾好自己，不要迎合别人', tags: ['stance:adopt'] }),
    makeEvent(2, { id: 'b2', type: 'see', ts: new Date(T0 - 30000).toISOString(), body: '另一份账本的最近发言：迎合别人还是先顾好自己', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } }),
  ];
  writeLedger(file, eventsB);
  got = callSections(cfg, now, { assemble: true });
  e = exp(file);
  assert.equal(got.growth, e.growth); assert.equal(got.nudge, e.nudge.text); assert.equal(got.relevant, e.relevant);
  assert.equal(got.relevant.includes('b1'), true);
  assert.equal(got.relevant.includes('j-after-reset'), false, '替换后不残留旧账本结果');

  // 多账本切换：A/B 各自结果不串
  writeLedger(fileB, craftedEvents());
  const cfgB = { ledgerFile: fileB, timeZone: 'Asia/Shanghai' };
  const gotB = callSections(cfgB, now, { assemble: true });
  const eB = exp(fileB);
  assert.equal(gotB.growth, eB.growth); assert.equal(gotB.nudge, eB.nudge.text); assert.equal(gotB.relevant, eB.relevant);
  assert.equal(gotB.relevant.includes('j-after-reset'), false, '账本 B 不受 A 影响');
  assert.equal(gotB.relevant.includes('b1'), false);
  const gotA = callSections(cfg, now, { assemble: true });
  const eA = exp(file);
  assert.equal(gotA.growth, eA.growth); assert.equal(gotA.relevant, eA.relevant);

  // 删除账本 → 三节都空（与旧 l2EventsOf 口径一致）；重新出现后可重建
  rmSync(file);
  got = callSections(cfg, now, { assemble: true });
  assert.deepEqual(got, { growth: '', nudge: '', relevant: '' });
  writeLedger(file, eventsB);
  got = callSections(cfg, now, { assemble: true });
  e = exp(file);
  assert.equal(got.growth, e.growth); assert.equal(got.relevant, e.relevant);

  // partial 末行 → 不返回旧缓存（三节空）；截掉半行 + 追加合法事件后恢复
  const completeBytes = statSync(file).size;
  appendFileSync(file, '{"seq":', 'utf8');
  got = callSections(cfg, now, { assemble: true });
  assert.deepEqual(got, { growth: '', nudge: '', relevant: '' }, 'partial 末行不返回旧结果');
  truncateSync(file, completeBytes);
  const last = eventsB[eventsB.length - 1];
  const newEv = makeEvent(last.seq + 1, { id: 'b3', type: 'judgment', ts: new Date(T0 - 8 * DAY).toISOString(), body: '恢复后追加：不为了迎合别人把自己丢掉', tags: ['stance:adopt'], prev_hash: last.self_hash, self_hash: `sha256:${'3'.repeat(60)}0003` });
  appendFileSync(file, `${JSON.stringify(newEv)}\n`, 'utf8');
  got = callSections(cfg, now, { assemble: true });
  e = exp(file);
  assert.equal(got.growth, e.growth); assert.equal(got.nudge, e.nudge.text); assert.equal(got.relevant, e.relevant);
});

test('T-105 reader / grants / includeOffers / settings / now 不串；视图键与缓存有界', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const events = [];
  const add = (type, id, body, extra = {}) => {
    const ts = new Date(T0 - (events.length + 1) * 60000).toISOString();
    events.push(makeEvent(events.length + 1, { id, type, ts, recorded_at: ts, body, ...extra }));
  };
  add('see', 'talk-1', '最近在想迎合别人和自己的想法', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  add('see', 'talk-2', '先顾好自己', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  add('see', 'talk-3', '答应过的事要做到', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  add('judgment', 'j-public', '公开判断：不为了迎合别人把自己丢掉，要有自己的想法', { tags: ['stance:adopt'], audience: { kind: 'public', id: null } });
  add('judgment', 'j-owner', '主人私域判断：先顾好自己再顾别人', { tags: ['stance:adopt'], audience: { kind: 'owner', id: null } });
  add('judgment', 'j-alice', '私聊判断：答应过的事要做到', { tags: ['stance:adopt'], audience: { kind: 'person', id: 'alice' } });
  add('refusal', 'refusal-pub', '不接的事：每天迎合别人', { audience: { kind: 'public', id: null } });
  add('growth-review-offer', 'offer-1', '旧的提醒不应进相关节', { source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null }, tags: ['growth-review-offer', 'growth-review-offer:due:j-public', 'growth-review-card:review-card:2026-12-25:0'], refs: ['j-public'], ts: new Date(T0 - 3600000).toISOString() });
  writeLedger(file, events);
  clearGrowthIndexCache();

  const grantAlice = { viewer: 'owner', instanceId: 'dsh-perch', scopes: ['person:alice'], purpose: 't105-test', expiresAt: new Date(T0 + DAY).toISOString() };
  const grantExpired = { ...grantAlice, expiresAt: new Date(T0 - DAY).toISOString() };
  const grantOtherInstance = { ...grantAlice, instanceId: 'other-instance' };
  const cases = [
    { name: 'owner', cfg: { ledgerFile: file, timeZone: 'Asia/Shanghai' }, opts: { viewer: 'owner', grants: [] } },
    { name: 'owner+grant', cfg: { ledgerFile: file, timeZone: 'Asia/Shanghai', grants: [grantAlice] }, opts: { viewer: 'owner', grants: [grantAlice] } },
    { name: 'guest', cfg: { ledgerFile: file, timeZone: 'Asia/Shanghai', viewer: 'guest' }, opts: { viewer: 'guest', grants: [] } },
    { name: 'owner+expired-grant', cfg: { ledgerFile: file, timeZone: 'Asia/Shanghai', grants: [grantExpired] }, opts: { viewer: 'owner', grants: [grantExpired] } },
    { name: 'owner+other-instance-grant', cfg: { ledgerFile: file, timeZone: 'Asia/Shanghai', grants: [grantOtherInstance] }, opts: { viewer: 'owner', grants: [grantOtherInstance] } },
  ];
  const got = {};
  for (const c of cases) {
    const g = callSections(c.cfg, T0, { assemble: true });
    const e = oldSections(file, { now: T0, tz: 'Asia/Shanghai', settings: normSettings(undefined), viewer: c.opts.viewer, grants: c.opts.grants });
    assert.equal(g.growth, e.growth, `${c.name}: growth`);
    assert.equal(g.nudge, e.nudge.text, `${c.name}: nudge`);
    assert.equal(g.relevant, e.relevant, `${c.name}: relevant`);
    got[c.name] = g;
  }
  assert.ok(got.owner.relevant.includes('j-public'));
  assert.ok(got.owner.relevant.includes('j-owner'));
  assert.equal(got.owner.relevant.includes('j-alice'), false, 'owner 无授权看不到 person:alice');
  assert.ok(got['owner+grant'].relevant.includes('j-alice'), 'owner 带有效授权可看 person:alice');
  assert.equal(got.guest.relevant.includes('j-owner'), false, 'guest 看不到 owner 私有');
  assert.equal(got.guest.relevant.includes('j-alice'), false);
  assert.ok(got.guest.relevant.includes('j-public'));
  assert.equal(got['owner+expired-grant'].relevant.includes('j-alice'), false, '过期授权不生效');
  assert.equal(got['owner+other-instance-grant'].relevant.includes('j-alice'), false, '别的 instanceId 的授权不生效');
  for (const name of Object.keys(got)) assert.equal(got[name].relevant.includes('旧的提醒不应进相关节'), false, `${name}: offer 不泄漏进 relevant`);

  // includeOffers：growth/nudge 的视图含 offer；relevant 的视图不含。
  const inc = growthViewOf(file, OWNER_READER, [], true, T0);
  const exc = growthViewOf(file, OWNER_READER, [], false, T0);
  assert.ok(inc.events.some((e) => e.type === 'growth-review-offer'), 'includeOffers=true 视图含 offer');
  assert.equal(exc.events.some((e) => e.type === 'growth-review-offer'), false, 'includeOffers=false 视图剔除 offer');
  assert.equal(growthViewOf(file, GUEST_READER, [], true, T0).events.some((e) => e.type === 'growth-review-offer'), false, 'guest 看不到 owner-only offer');
  assert.equal(inc.events.some((e) => e.id === 'j-alice'), false);
  assert.equal(growthViewOf(file, OWNER_READER, [grantAlice], true, T0).events.some((e) => e.id === 'j-alice'), true);

  // settings / now：同一缓存状态下换 now、换 settings（含 turn/off）结果都跟原实现一致，不串。
  const cfg = { ledgerFile: file, timeZone: 'Asia/Shanghai' };
  for (const now of [T0, T0 + 8 * DAY, T0 + 95 * DAY, T0 - 12 * DAY]) {
    for (const settings of [undefined, { day: { growthReviewMode: 'turn', growthReviewEveryTurns: 2, growthReviewDailyLimit: 2, growthReviewAfterDays: 3, growthReviewFadeDays: 30, growthReviewMaxOffers: 1, growthReviewCooldownDays: 1 } }, { day: { growthReviewMode: 'off' } }]) {
      const c2 = { ...cfg, ...(settings === undefined ? {} : { settings }) };
      const g = callSections(c2, now, { assemble: true });
      const e = oldSections(file, { now, tz: 'Asia/Shanghai', settings: normSettings(settings) });
      assert.equal(g.growth, e.growth, `now=${new Date(now).toISOString()} settings=${JSON.stringify(settings)} growth`);
      assert.equal(g.nudge, e.nudge.text, `now=${new Date(now).toISOString()} settings=${JSON.stringify(settings)} nudge`);
      assert.equal(g.relevant, e.relevant, `now=${new Date(now).toISOString()} settings=${JSON.stringify(settings)} relevant`);
    }
  }
  // off / 全 faded 的显著差异（确认 now/settings 真的生效而不是串用旧结果）
  assert.equal(callSections({ ...cfg, settings: { day: { growthReviewMode: 'off' } } }, T0 + 8 * DAY, { assemble: true }).nudge, '');
  assert.notEqual(callSections(cfg, T0 + 8 * DAY, { assemble: true }).nudge, '', '默认 day 模式在到期时出卡');
  const farRelevant = callSections(cfg, T0 + 200 * DAY, { assemble: true }).relevant;
  assert.equal(farRelevant.includes('公开判断'), false, '全部判断淡出后不再进 relevant');
  assert.equal(farRelevant.includes('不接的'), true, '不接的事不走淡出（与原实现一致）');

  // 缓存有界：多文件 + 多视图不超上限
  for (let i = 0; i < 6; i += 1) {
    const f = join(dir, `extra-${i}.jsonl`);
    writeLedger(f, [makeEvent(1, { id: `x${i}`, body: `额外账本 ${i}`, ts: new Date(T0 - 60000).toISOString() })]);
    growthViewOf(f, OWNER_READER, [], true, T0);
    growthViewOf(f, GUEST_READER, [], true, T0);
  }
  const st = growthIndexCacheStats();
  assert.ok(st.files <= st.maxFiles, `账本缓存 ${st.files} ≤ ${st.maxFiles}`);
  assert.ok(st.views <= st.files * st.maxViewsPerFile, `视图缓存 ${st.views} ≤ ${st.files}×${st.maxViewsPerFile}`);
  clearGrowthIndexCache();
  assert.equal(growthIndexCacheStats().files, 0, '清理后归零');
});
