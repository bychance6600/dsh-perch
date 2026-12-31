// 成长闭环 C（spec-growth-loop-c@3）：经验整合与关系性。
// C-AC1 主题聚合/立场簇；C-AC2 候选经验/预算/冷却；C-AC3 隔离不自动写（含 B 的 offer 口径不被 C 占用）；
// C-AC4 关系性（印象并入、改口可追溯、不评分）；C-AC5 未整合经历（最小线索，不猜反应/不判让步）；
// C-AC6 设置与真实入口（off/day/turn、每日上限、字数、冷却、最大次数、成本可见）。
// 只用内存事件与系统临时目录，不碰真实数据目录，不触模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  integrationThemes, relationshipClusters, unsettledExperiences, integrationCandidates,
  integrationSettingsOf, renderIntegration, integrationTextOf, scheduleIntegration, integrationStats,
  INTEGRATION_TITLE, INTEGRATION_DEFAULTS, integrationGate,
} from '../../src/integration.js';
import { writeNote, writeGrowthReviewOffer } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { effectiveJudgments } from '../../src/growth.js';
import { impressions } from '../../src/impression.js';
import { relationAudit } from '../../src/relation.js';
import { selfStatements } from '../../src/selfpage.js';
import { isOfferEvent, isIntegrationOffer, scheduleReview, growthReviewStats, reviewCardTextOf, OFFER_TYPE } from '../../src/growthreview.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { readSettings, updateSettings } from '../../src/settingsschema.js';
import { presentL2RestPrompt, apply } from '../../plugin/index.js';
import { growthViewOf, clearGrowthIndexCache, presentIndexedGrowthSection, createGrowthIndex } from '../../src/growthindex.js';
import { integrationStateThemes, unsettledExperiencesIndexed } from '../../src/integration.js';
import { readerFromHost } from '../../src/authority.js';

const DAY = 86400000;
const NOW = Date.parse('2026-12-26T10:00:00Z');
const OWNER_AUD = { kind: 'owner', id: null };
let seq = 0;
const ev = (over) => ({
  id: 'e-' + (++seq), seq, ts: '2026-12-20T10:00:00Z', type: 'judgment', action: 'think',
  source: { kind: 'her', person_id: null }, audience: OWNER_AUD, body: '', tags: [], refs: [], ...over,
});

function themeFixture() {
  seq = 0;
  const e1 = ev({ id: 'e1', type: 'utterance', action: 'say', body: '咖啡提神', ts: '2026-12-01T10:00:00Z' });
  const c1 = ev({ id: 'c1', type: 'utterance', action: 'say', body: '咖啡伤胃', ts: '2026-12-01T11:00:00Z' });
  const j1 = ev({ id: 'j1', body: '我喜欢早上喝咖啡', tags: ['stance:adopt', 'uncertainty:有点'], evidence_refs: ['e1'], counterevidence_refs: ['c1'], ts: '2026-12-02T10:00:00Z' });
  const j2 = ev({ id: 'j2', body: '咖啡让我晚上睡不着', tags: ['stance:hold'], ts: '2026-12-03T10:00:00Z' });
  const j3 = ev({ id: 'j3', body: '我更喜欢早上喝咖啡', tags: ['stance:adopt'], ts: '2026-12-04T10:00:00Z' });
  const r3 = ev({ id: 'r3', type: 'revise', body: '其实我更喜欢早上喝茶提神', tags: ['refined'], refs: ['j3'], ts: '2026-12-05T10:00:00Z' });
  const jref = ev({ id: 'jref', body: '我会每天早起', tags: ['stance:adopt'], ts: '2026-12-02T10:00:00Z' });
  const rref = ev({ id: 'rref', type: 'revise', body: '其实我不想起早', tags: ['refuted'], refs: ['jref'], ts: '2026-12-03T10:00:00Z' });
  const jiso = ev({ id: 'jiso', body: '夜晚的河面很安静', tags: ['stance:adopt'], ts: '2026-12-02T10:00:00Z' });
  const jsingle = ev({ id: 'jsingle', body: '答应别人的事要做到', tags: ['stance:adopt'], evidence_refs: ['e1'], ts: '2026-12-06T10:00:00Z' });
  return [e1, c1, j1, j2, j3, r3, jref, rref, jiso, jsingle];
}

test('C-AC1 themes: 只从现行判断派生（refuted 不进、refined 用现行文本）；同主题≥2 或单条有代价背书成簇；原文/依据/反证/不确定齐全；无结论无分数；可复现', () => {
  const events = themeFixture();
  const themes = integrationThemes(events);
  const byId = new Map(themes.flatMap((t) => t.judgments.map((j) => [j.id, j])));
  assert.equal(byId.has('jref'), false, 'refuted 判断不进');
  assert.equal(byId.has('jiso'), false, '孤立且无代价背书的判断不成簇');
  assert.equal(byId.has('jsingle'), true, '单条有代价背书可成簇');
  const cluster = themes.find((t) => t.judgments.some((j) => j.id === 'j1'));
  assert.ok(cluster, '咖啡主题成簇');
  assert.equal(cluster.judgments.length, 3);
  assert.ok(cluster.judgments.some((j) => j.id === 'j3' && j.text === '其实我更喜欢早上喝茶提神'), 'refined 用现行表述，不用旧文');
  const j1 = byId.get('j1');
  assert.deepEqual(j1.evidence, ['咖啡提神']);
  assert.deepEqual(j1.counter, ['咖啡伤胃']);
  assert.equal(j1.uncertainty, '有点');
  for (const t of themes) {
    assert.equal(Object.prototype.hasOwnProperty.call(t, 'score'), false, '无分数');
    for (const j of t.judgments) for (const k of ['score', 'verdict', 'confidence']) assert.equal(Object.prototype.hasOwnProperty.call(j, k), false, `无 ${k}`);
  }
  assert.deepEqual(integrationThemes(events), themes, '归组/去重可复现');
});

test('C-AC2 candidates: 材料+开放问题、无预设结论；稳定 key；预算超限整条丢、不截断；off/day/turn、冷却、maxOffers、每日上限、去重', () => {
  const events = themeFixture();
  const cands = integrationCandidates(events);
  const c = cands.find((x) => x.kind === 'theme');
  assert.ok(c, '有主题候选');
  assert.ok(c.key.startsWith('integration:theme:'), '稳定 key 前缀');
  assert.ok(c.block.includes('我喜欢早上喝咖啡') && c.block.includes('其实我更喜欢早上喝茶提神'), '含原文（现行表述）');
  assert.ok(c.block.includes('依据：') && c.block.includes('反证：'), '含依据/反证');
  assert.ok(c.block.includes('这些说的是同一件事吗'), '开放问题');
  for (const bad of ['confirmed', 'refined', 'refuted', '你应该', '判定为']) assert.equal(c.block.includes(bad), false, `不预设结论：${bad}`);
  assert.deepEqual(integrationCandidates(events).map((x) => x.key), cands.map((x) => x.key), 'key 稳定');
  // 预算：整条放不下就丢，不截断；条数上限
  const one = renderIntegration(cands, { day: { growthIntegrationMaxItems: 1, growthIntegrationMaxChars: 600 } });
  assert.equal(one.accepted.length, 1, 'maxItems=1');
  const tight = renderIntegration([{ key: 'k', block: '很'.repeat(300) }], { day: { growthIntegrationMaxChars: 200 } });
  assert.equal(tight.text, '', '单条超预算不展示、不截断');
  const text = integrationTextOf([c.block]);
  assert.ok(text.startsWith(INTEGRATION_TITLE + '\n- '));
  assert.ok(text.includes(c.block), '不截断块');
  // 开关
  const base = { day: { growthIntegrationMode: 'off' } };
  assert.deepEqual(scheduleIntegration(events, base, { nowMs: NOW, timeZone: 'UTC' }), { text: '', offers: [] }, 'off 不产候选不写 offer');
  // day：出卡 + offers；把 offers 写成 offer 事件后同日不再出；冷却/次数生效
  const dayS = { day: { growthIntegrationMode: 'day', growthIntegrationDailyLimit: 1, growthIntegrationCooldownDays: 3, growthIntegrationMaxOffers: 2, growthIntegrationMaxChars: 600 } };
  const first = scheduleIntegration(events, dayS, { nowMs: NOW, timeZone: 'UTC' });
  assert.ok(first.text.startsWith(INTEGRATION_TITLE));
  assert.ok(first.offers.length >= 1);
  assert.ok(first.offers[0].key.startsWith('integration:'));
  assert.equal(first.offers[0].day, '2026-12-26');
  const mkOffer = (o, ts, seqNo) => ({
    seq: seqNo, id: 'offer:' + o.key + ':' + o.day, turn_id: 'growth-review', type: OFFER_TYPE, action: 'think', ts,
    body: o.body, refs: o.refs, tags: ['growth-review-offer', 'growth-review-offer:' + o.key, 'growth-review-card:' + o.cardId],
    source: { kind: 'system', person_id: null }, audience: OWNER_AUD,
  });
  const withOffer = [...events, ...first.offers.map((o, i) => mkOffer(o, '2026-12-26T10:00:00Z', 1000 + i))];
  assert.equal(scheduleIntegration(withOffer, dayS, { nowMs: NOW + 3600000, timeZone: 'UTC' }).text, '', '同日已出卡：不出第二张');
  assert.equal(scheduleIntegration(withOffer, dayS, { nowMs: NOW + DAY, timeZone: 'UTC' }).text, '', '冷却 3 天未到');
  const later = scheduleIntegration(withOffer, dayS, { nowMs: NOW + 3 * DAY, timeZone: 'UTC' });
  assert.ok(later.text.startsWith(INTEGRATION_TITLE), '冷却满 3 天可再提醒（maxOffers=2）');
  assert.equal(later.offers[0].key, first.offers[0].key, '相同材料同一 key');
  const maxOne = { day: { ...dayS.day, growthIntegrationMaxOffers: 1 } };
  assert.equal(scheduleIntegration(withOffer, maxOne, { nowMs: NOW + 3 * DAY, timeZone: 'UTC' }).text, '', 'maxOffers=1 不再提醒');
  // turn 模式：距上次 offer 后要有 everyTurns 条新的非她发言
  const turnEvents = [...themeFixture()];
  const prev = scheduleIntegration(turnEvents, { day: { growthIntegrationMode: 'day', growthIntegrationMaxChars: 600 } }, { nowMs: NOW - 5 * DAY, timeZone: 'UTC' });
  const prevOffer = mkOffer(prev.offers[0], new Date(NOW - 5 * DAY).toISOString(), 2000);
  const sees = (n) => Array.from({ length: n }, (_, i) => ev({ id: 'see-t-' + i, type: 'see', action: 'see', source: { kind: 'owner', person_id: 'o1' }, body: '看看 ' + i, ts: '2026-12-22T10:00:00Z' }));
  const turnS = { day: { growthIntegrationMode: 'turn', growthIntegrationEveryTurns: 3, growthIntegrationCooldownDays: 1, growthIntegrationMaxChars: 600 } };
  const withPrev = [...themeFixture(), prevOffer, ...sees(2)];
  assert.equal(scheduleIntegration(withPrev, turnS, { nowMs: NOW, timeZone: 'UTC' }).text, '', '2 条新非她发言不够 3 条');
  withPrev.push(...sees(1).map((e) => ({ ...e, id: 'see-t-extra', seq: 3000 })));
  assert.ok(scheduleIntegration(withPrev, turnS, { nowMs: NOW, timeZone: 'UTC' }).text.startsWith(INTEGRATION_TITLE), '3 条达到 turn 门槛');
});

test('C-AC3 隔离：调度不改账本/不自动写判断/印象/关系；offer 是 system 状态；B 的日上限/成本不被 integration offer 占用', (t) => {
  const events = themeFixture();
  const snapshot = JSON.stringify(events);
  const res = scheduleIntegration(events, { day: { growthIntegrationMaxChars: 600 } }, { nowMs: NOW, timeZone: 'UTC' });
  assert.ok(res.offers.length >= 1);
  assert.equal(JSON.stringify(events), snapshot, '调度不改入参事件');
  // 真实写 offer：只多一条 system offer，不产生 judgment/impression/relation/self 事件
  const dir = mkdtempSync(join(tmpdir(), 'perch-int-iso-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = NOW;
  writeNote({ file, kind: 'judgment', body: '到期判断要回头看看', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 20 * DAY), id: 'j-due-iso' });
  const before = readEvents(file);
  const beforeCounts = Object.fromEntries(['judgment', 'impression', 'relation', 'self-statement'].map((k) => [k, before.filter((e) => e.type === k || (Array.isArray(e.tags) && e.tags.includes(k))).length]));
  writeGrowthReviewOffer({ file, key: res.offers[0].key, refs: res.offers[0].refs, body: res.offers[0].body, cardId: res.offers[0].cardId, day: res.offers[0].day, now: () => new Date(now) });
  const after = readEvents(file);
  assert.equal(after.length, before.length + 1);
  const offer = after[after.length - 1];
  assert.equal(isOfferEvent(offer), true);
  assert.equal(isIntegrationOffer(offer), true);
  assert.equal(offer.source.kind, 'system');
  const afterCounts = Object.fromEntries(Object.keys(beforeCounts).map((k) => [k, after.filter((e) => e.type === k || (Array.isArray(e.tags) && e.tags.includes(k))).length]));
  assert.deepEqual(afterCounts, beforeCounts, '不自动新增判断/印象/关系/自述');
  // B 的复盘卡不被 integration offer 占日上限，成本统计也不把它算进去
  const bEvents = [
    ev({ id: 'j-bdue', body: 'B 到期判断', tags: ['stance:adopt'], ts: '2026-12-01T10:00:00Z' }),
    { seq: 5000, id: 'offer:integration:theme:x:2026-12-26', turn_id: 'growth-review', type: OFFER_TYPE, action: 'think', ts: '2026-12-26T09:00:00Z', body: '回看块', refs: ['x'], tags: ['growth-review-offer', 'growth-review-offer:integration:theme:x', 'growth-review-card:integration-card:2026-12-26:0'], source: { kind: 'system', person_id: null }, audience: OWNER_AUD },
  ];
  const bRes = scheduleReview(bEvents, { day: { growthReviewMode: 'day', growthReviewDailyLimit: 1 } }, { nowMs: NOW, timeZone: 'UTC' });
  assert.ok(bRes.text.startsWith('## 成长回看'), 'B 仍可出卡');
  assert.equal(bRes.offers[0].key, 'due:j-bdue');
  const bStats = growthReviewStats(bEvents, { nowMs: NOW, timeZone: 'UTC', settings: { day: { growthReviewMode: 'day', growthReviewDailyLimit: 1 } } });
  assert.equal(bStats.cards, 0);
  assert.equal(bStats.candidates, 0);
  assert.equal(bStats.chars, 0);
  const iStats = integrationStats(bEvents, { nowMs: NOW, timeZone: 'UTC', settings: { day: { growthIntegrationMode: 'day' } } });
  assert.equal(iStats.cards, 1);
  assert.equal(iStats.candidates, 1);
  assert.equal(iStats.chars, Array.from(integrationTextOf(['回看块'])).length);
  assert.ok(reviewCardTextOf(['x']).startsWith('## 成长回看'));
});

test('C-AC4 关系性：按 personId 聚合印象/改口/关系线索/涉及此人的判断；别人的话不当印象；无分数无结论；坏输入不抛', () => {
  seq = 0;
  const see1 = ev({ id: 'see1', type: 'see', action: 'see', body: '果子说自己喜欢喝茶', source: { kind: 'other', person_id: 'qq:1001', nickname: '果子', card: '果子' }, audience: { kind: 'public', id: null }, ts: '2026-12-01T10:00:00Z' });
  const imp1 = ev({ id: 'imp1', type: 'think', body: '果子说话很直接', tags: ['impression', 'impression:qq:1001'], refs: ['see1'], source: { kind: 'her', person_id: 'qq:1001' }, ts: '2026-12-02T10:00:00Z' });
  const rev1 = ev({ id: 'rev1', type: 'revise', body: '熟了以后发现其实很细心', tags: ['refined'], refs: ['imp1'], source: { kind: 'her', person_id: null }, ts: '2026-12-03T10:00:00Z' });
  const rel1 = ev({ id: 'rel1', type: 'utterance', action: 'say', body: '和果子聊得开', tags: ['counts', 'scope:玩笑', 'permit:聊日常', 'survived:一次别扭'], refs: [], source: { kind: 'her', person_id: 'qq:1001' }, ts: '2026-12-04T10:00:00Z' });
  const jrel = ev({ id: 'jrel', body: '跟果子相处很放松', tags: ['stance:adopt'], refs: [], source: { kind: 'her', person_id: 'qq:1001' }, ts: '2026-12-05T10:00:00Z' });
  const otherWords = ev({ id: 'ow1', type: 'think', body: '别人说她小气', tags: ['impression', 'impression:qq:1001'], refs: ['see1'], source: { kind: 'other', person_id: 'qq:9' }, ts: '2026-12-02T11:00:00Z' });
  const imp2 = ev({ id: 'imp2', type: 'think', body: '阿明很吵', tags: ['impression', 'impression:qq:2002'], refs: ['see2'], source: { kind: 'her', person_id: 'qq:2002' }, ts: '2026-12-02T12:00:00Z' });
  const events = [see1, imp1, rev1, rel1, jrel, otherWords, imp2];
  const groups = relationshipClusters(events);
  const g = groups.find((x) => x.personId === 'qq:1001');
  assert.ok(g, '按人聚成关系线索');
  assert.equal(g.label, '果子', '称呼用账本里出现过的名字');
  assert.ok(g.block.includes('果子说话很直接') && g.block.includes('熟了以后发现其实很细心'), '印象与改口可追溯');
  assert.ok(g.block.includes('玩笑') && g.block.includes('聊日常') && g.block.includes('一次别扭'), '关系线索 scope/permit/survived');
  assert.ok(g.block.includes('跟果子相处很放松'), '涉及此人的她的判断');
  assert.equal(g.block.includes('别人说她小气'), false, '别人的话不是她的印象');
  assert.equal(g.block.includes('阿明很吵'), false, '不串到别人');
  assert.equal(groups.find((x) => x.personId === 'qq:2002').label, 'qq:2002', '没有名字时用 personId');
  for (const k of ['score', 'intimacy', '亲密度', '好感']) assert.equal(JSON.stringify(g).includes(k), false, `无 ${k}`);
  assert.deepEqual(relationshipClusters(events), groups, '可复现');
  assert.deepEqual(relationshipClusters(null), []);
  assert.doesNotThrow(() => relationshipClusters([null, 7, {}, { type: 'think', tags: ['impression'], body: 'x', source: { kind: 'her' } }]));
  const cands = integrationCandidates(events);
  const rc = cands.find((x) => x.kind === 'relationship' && x.key.includes('qq:1001'));
  assert.ok(rc && rc.key.startsWith('integration:person:qq:1001'), '关系候选 key');
  // 印象并入关系性：仍然进原有印象清单（不新增存储）
  assert.equal(impressions(events).items.some((x) => x.id === 'imp1' && x.status === 'stated' && x.body === '熟了以后发现其实很细心'), true);
});

test('C-AC5 未整合经历（最小线索）：拒绝后被自己 revise 指回 / 还守着的拒绝；不猜反应、不用词表判让步、不评价、不自动写', () => {
  seq = 0;
  const r1 = ev({ id: 'r1', type: 'refusal', body: '我不想再熬夜了', ts: '2026-12-01T10:00:00Z' });
  const rv1 = ev({ id: 'rv1', type: 'revise', body: '后来我想通了，偶尔可以晚一点但不能通宵', tags: ['refined'], refs: ['r1'], ts: '2026-12-05T10:00:00Z' });
  const r2 = ev({ id: 'r2', type: 'refusal', body: '蓝头发我不换', ts: '2026-12-02T10:00:00Z' });
  const ownerPush = ev({ id: 'o1', type: 'utterance', action: 'say', body: '必须改成黑色', source: { kind: 'owner', person_id: null }, ts: '2026-12-02T11:00:00Z' });
  const herConcedeWord = ev({ id: 'u1', type: 'utterance', action: 'say', body: '好吧，听你的', source: { kind: 'her', person_id: null }, ts: '2026-12-02T12:00:00Z' });
  const events = [r1, rv1, r2, ownerPush, herConcedeWord];
  const list = unsettledExperiences(events);
  const changed = list.find((x) => x.key.includes('r1'));
  assert.ok(changed && changed.kind === 'changed');
  assert.ok(changed.block.includes('我不想再熬夜了') && changed.block.includes('后来我想通了') && changed.block.includes('r1') && changed.block.includes('rv1'));
  const kept = list.find((x) => x.key.includes('r2'));
  assert.ok(kept && kept.kind === 'kept');
  assert.equal(kept.block, '还守着的拒绝：「蓝头发我不换」（2026-12-02，r2）', '只列原文与时间，不评价不催');
  assert.equal(list.some((x) => x.key.includes('r2') && x.kind === 'changed'), false, '她说“好吧”但没 revise 指回 → 不算改口；不猜别人反应');
  const cands = integrationCandidates(events);
  assert.ok(cands.some((x) => x.kind === 'unsettled' && x.refs.includes('r1')));
  assert.ok(cands.some((x) => x.kind === 'kept' && x.refs.includes('r2')));
});

test('C-AC6 设置真实生效：schema 默认/校验/保存、off/day 切换、每日上限、字数、冷却、最大次数；真实入口 perch:integration 与成本可见', async (t) => {
  const defaults = readSettings({}).settings.day;
  assert.equal(defaults.growthIntegrationMode, 'day');
  assert.equal(defaults.growthIntegrationMaxChars, 600);
  assert.equal(defaults.growthIntegrationMaxItems, 2);
  assert.equal(defaults.growthIntegrationDailyLimit, 1);
  assert.equal(defaults.growthIntegrationCooldownDays, 3);
  assert.equal(integrationSettingsOf({}).mode, 'day');
  const bad = updateSettings({ current: readSettings({}).settings, patch: { day: { growthIntegrationMode: 'always' } } });
  assert.equal(bad.ok, false);
  const badRange = updateSettings({ current: readSettings({}).settings, patch: { day: { growthIntegrationMaxChars: 9999 } } });
  assert.equal(badRange.ok, false);
  const badLow = updateSettings({ current: readSettings({}).settings, patch: { day: { growthIntegrationMaxChars: 100 } } });
  assert.equal(badLow.ok, false, '字数下限对齐同类字段 200');
  const good = updateSettings({ current: readSettings({}).settings, patch: { day: { growthIntegrationMode: 'off', growthIntegrationMaxChars: 300, growthIntegrationMaxItems: 1 } } });
  assert.equal(good.ok, true);
  assert.equal(good.settings.day.growthIntegrationMode, 'off');
  assert.equal(good.settings.day.growthIntegrationMaxChars, 300);

  const dir = mkdtempSync(join(tmpdir(), 'perch-int-entry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const root = join(dir, 'cfg');
  const now = Date.now();
  writeNote({ file, kind: 'refusal', body: '不想熬夜这件事我不接', refs: [], audience: OWNER_AUD, now: () => new Date(now - 2 * DAY), id: 'r-real' });
  const cfg = { ledgerFile: file, settingsRoot: root, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  assert.equal(writeSettingsStore({ root, patch: { day: { growthIntegrationMode: 'off' } } }).ok, true);
  assert.equal(presentL2RestPrompt('integration', cfg), '', 'off 时真实入口不出节');
  assert.equal(readEvents(file).filter((e) => isIntegrationOffer(e)).length, 0, 'off 不写 offer');
  assert.equal(writeSettingsStore({ root, patch: { day: { growthIntegrationMode: 'day', growthIntegrationMaxChars: 300, growthIntegrationMaxItems: 2 } } }).ok, true);
  const text = presentL2RestPrompt('integration', cfg);
  assert.ok(text.startsWith(INTEGRATION_TITLE), '默认 day：真实入口出节');
  assert.ok(text.includes('不想熬夜这件事我不接'));
  let offers = readEvents(file).filter((e) => isIntegrationOffer(e));
  assert.equal(offers.length, 1, '真实入口写 1 条 integration offer');
  assert.equal(offers[0].source.kind, 'system');
  assert.ok(offers[0].tags.some((x) => typeof x === 'string' && x.startsWith('growth-review-card:integration-card:')));
  assert.equal(presentL2RestPrompt('integration', cfg), '', '同日再次调用不出第二张');
  offers = readEvents(file).filter((e) => isIntegrationOffer(e));
  assert.equal(offers.length, 1);
  // 没自动写判断/印象/关系
  const kinds = readEvents(file).map((e) => e.type);
  assert.equal(kinds.includes('judgment'), false);
  assert.equal(kinds.includes('think'), false);
  assert.equal(kinds.includes('refusal'), true, '原有拒绝仍在');
  // 成本可见：GET /perch/api/settings 返回 integrationCost（只读对账）
  const updated = writeSettingsStore({ root, patch: { day: { growthIntegrationMaxChars: 500, growthIntegrationDailyLimit: 2 } } });
  assert.equal(updated.ok, true);
  writeGrowthReviewOffer({ file, key: 'integration:kept:cost-demo', refs: ['r-cost'], body: '成本行的回看块', cardId: 'integration-card:2026-12-26:0', day: '2026-12-26', now: () => new Date() });
  const routes = [];
  const ctx = {
    webServer: { register(r) { routes.push(r); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; } },
    systemPrompt: { section() { return () => {}; }, context() { return () => {}; } },
    on() { return () => {}; }, get() {}, effect(fn) { return fn(); },
  };
  apply(ctx, { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, settingsRoot: root, ownerId: '900000001', capabilities: {}, timeZone: 'UTC' });
  const settingsRoute = routes.find((r) => r && r.path === '/perch/api/settings');
  assert.ok(settingsRoute, 'settings route registered');
  const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k] = v; }, end(c) { this.body = String(c); } };
  await settingsRoute.handler({ method: 'GET', url: '/perch/api/settings' }, res);
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok(body.integrationCost && typeof body.integrationCost === 'object', 'GET settings 返回 integrationCost');
  const expected = integrationStats(readEvents(file), { nowMs: Date.now(), timeZone: 'UTC', settings: body.settings });
  assert.equal(body.integrationCost.chars, expected.chars);
  assert.equal(body.integrationCost.maxChars, 500);
  assert.equal(body.integrationCost.dailyLimit, 2);
  assert.ok(body.integrationCost.chars >= Array.from(integrationTextOf(['成本行的回看块'])).length, '成本 = 整节文本字数');
  // 默认值常量导出（文档/测试可引用）
  assert.equal(INTEGRATION_DEFAULTS.growthIntegrationMaxChars, 600);
});

test('C-AC7 增量失效：共享视图按版本/材料缓存，无关追加复用关系性与未整合缓存，材料变化即失效重算', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-int-inv-'));
  try {
    const reader = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' });
    const file = join(dir, 'l.jsonl');
    let prev = null; let s = 0;
    const rows = [];
    const push = (over) => {
      s += 1;
      const ts = new Date(NOW - (100 - s) * 60000).toISOString();
      const e = {
        seq: s, id: `inv-${s}`, turn_id: 't-inv', type: 'judgment', ts, recorded_at: ts,
        body: '', body_hash: `sha256:${String(s).padStart(64, '0')}`, refs: [], tags: [],
        fidelity: 'original', source: { kind: 'her', person_id: null }, audience: OWNER_AUD,
        inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
        prev_hash: prev, self_hash: `sha256:${'f'.repeat(60)}${String(s).padStart(4, '0')}`, ...over,
      };
      prev = e.self_hash; rows.push(e); return e;
    };
    const extra = () => {
      s += 1;
      const ts = new Date(NOW - (100 - s) * 60000).toISOString();
      const e = {
        seq: s, id: `inv-${s}`, turn_id: 't-inv', type: 'utterance', ts, recorded_at: ts,
        body: `无关的话 ${s}`, body_hash: `sha256:${String(s).padStart(64, '0')}`, refs: [], tags: [],
        fidelity: 'original', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null },
        inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
        prev_hash: prev, self_hash: `sha256:${'e'.repeat(60)}${String(s).padStart(4, '0')}`,
      };
      prev = e.self_hash; return e;
    };
    writeFileSync(file, '');
    const append = (e) => appendFileSync(file, `${JSON.stringify(e)}\n`, 'utf8');
    const m1 = push({ type: 'utterance', body: '主人说：他今天有点急', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
    push({ id: 'imp-1', type: 'think', body: '他说话很直接', tags: ['impression', 'impression:qq:1001'], refs: [m1.id] });
    const ref1 = push({ id: 'ref-1', type: 'refusal', action: 'refuse', body: '不替他背锅' });
    const j1 = push({ id: 'cj1', body: '早上喝咖啡提神' });
    push({ id: 'cj2', body: '早上喝咖啡会胃疼', tags: ['stance:hold'] });
    for (const r of rows) append(r);

    const opts = { nowMs: NOW, timeZone: 'Asia/Shanghai', settings: { day: { growthIntegrationMaxChars: 2000, growthIntegrationMaxItems: 3 } } };
    clearGrowthIndexCache();
    const ix = growthViewOf(file, reader, [], true, NOW);
    const r1 = presentIndexedGrowthSection('integration', ix, opts);
    assert.ok(r1.text.includes('关于「qq:1001」') && r1.text.includes('他说话很直接'), '关系候选来自印象');
    assert.ok(r1.text.includes('还守着的拒绝：「不替他背锅」') && r1.text.includes('ref-1'), '未整合经历显示还守着的拒绝（原文+id）');
    assert.ok(r1.text.includes('早上喝咖啡'), '主题候选来自现行判断');
    const cache1 = ix.intCache;
    const warm = presentIndexedGrowthSection('integration', ix, opts);
    assert.equal(warm.text, r1.text, 'warm 同版本复用结果');
    assert.equal(ix.intCache, cache1);

    // 追加无关事件：版本变化但关系性/未整合材料未变 → 对应缓存复用，输出仍正确
    const ver1 = ix.version;
    const e1 = extra(); append(e1);
    const ix2 = growthViewOf(file, reader, [], true, NOW);
    assert.ok(ix2.version > ver1, '追加后版本前进');
    const personsBefore = ix2.intPersonsCache;
    const r2 = presentIndexedGrowthSection('integration', ix2, opts);
    assert.ok(r2.text.includes('他说话很直接') && r2.text.includes('不替他背锅'), '无关追加后结果仍正确');
    assert.equal(ix2.intPersonsCache, personsBefore, '无关追加复用关系性缓存');
    assert.equal(ix2.intUnsettledCache.rev, ix2.intUnsettledRev, '未整合缓存与材料版本对齐');

    // 追加她的 revise 指回 refusal → 未整合材料变化 → 缓存重算，显示「后来改过」
    const rev = push({ id: 'rev-1', type: 'revise', action: 'think', body: '那次我愿意替他分担一部分', tags: ['refined'], refs: ['ref-1'] });
    append(rev);
    const ix3 = growthViewOf(file, reader, [], true, NOW);
    const r3 = presentIndexedGrowthSection('integration', ix3, opts);
    assert.ok(r3.text.includes('后来改过：「那次我愿意替他分担一部分」') && r3.text.includes('rev-1'), '材料变化后失效重算并显示改口');
    assert.equal(r3.text.includes('还守着的拒绝：「不替他背锅」'), false, '已改口的不再显示为还守着');

    // 追加新印象 → 关系性材料变化 → 缓存重算，包含新印象
    const m2 = push({ type: 'utterance', body: '主人说：他其实很细心', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
    push({ id: 'imp-2', type: 'think', body: '他其实很细心', tags: ['impression', 'impression:qq:1001'], refs: [m2.id] });
    for (const r of rows.slice(-2)) append(r);
    const ix4 = growthViewOf(file, reader, [], true, NOW);
    const r4 = presentIndexedGrowthSection('integration', ix4, opts);
    assert.ok(r4.text.includes('他说话很直接') && r4.text.includes('他其实很细心'), '新印象触发关系性缓存失效并进入候选');
    assert.ok(j1.id === 'cj1' && ref1.id === 'ref-1');
  } finally {
    clearGrowthIndexCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('C-AC7 增量主题与纯函数等价：冷建 + 追加（新判断/改口/行动/推翻/scope）后 integrationStateThemes 与 integrationThemes 逐字段一致', () => {
  seq = 0;
  const base = themeFixture();
  const ix = createGrowthIndex(base);
  assert.deepEqual(integrationStateThemes(ix), integrationThemes(ix.events, { effs: ix.effList }), '冷建等价');
  // 追加同主题新判断（无背书，并入已有簇）
  const extra = ev({ id: 'j4', body: '我周末也喜欢喝咖啡', tags: ['stance:adopt'], ts: '2026-12-07T10:00:00Z' });
  ix.absorb(extra);
  assert.deepEqual(integrationStateThemes(ix), integrationThemes(ix.events, { effs: ix.effList }), '追加判断后等价');
  // 新孤立判断（无背书不成簇）→ 再由 revise 给背书（单条成簇）
  const solo = ev({ id: 'j5', body: '深海里没有声音', tags: ['stance:adopt'], ts: '2026-12-08T10:00:00Z' });
  ix.absorb(solo);
  assert.deepEqual(integrationStateThemes(ix), integrationThemes(ix.events, { effs: ix.effList }), '孤立判断追加后等价');
  const rev5 = ev({ id: 'rv5', type: 'revise', body: '深海里其实有鲸歌', tags: ['refined'], refs: ['j5'], ts: '2026-12-09T10:00:00Z' });
  ix.absorb(rev5);
  assert.deepEqual(integrationStateThemes(ix), integrationThemes(ix.events, { effs: ix.effList }), '改口改正文后等价（重建）');
  // 推翻一条（current=false 移除）
  const revJ = ev({ id: 'rvj', type: 'revise', body: '其实我不想喝咖啡了', tags: ['refuted'], refs: ['j2'], ts: '2026-12-10T10:00:00Z' });
  ix.absorb(revJ);
  assert.deepEqual(integrationStateThemes(ix), integrationThemes(ix.events, { effs: ix.effList }), '推翻后等价');
  // action 连线给背书
  const act = ev({ id: 'act1', type: 'action-observed', body: '照着做了一次', refs: ['jiso'], ts: '2026-12-11T10:00:00Z' });
  ix.absorb(act);
  assert.deepEqual(integrationStateThemes(ix), integrationThemes(ix.events, { effs: ix.effList }), '行动连线后等价');
  // scope 标签成组
  const s1 = ev({ id: 's1', body: '关于朋友的事一', tags: ['stance:adopt', 'scope:朋友'], ts: '2026-12-12T10:00:00Z' });
  const s2 = ev({ id: 's2', body: '关于朋友的事二', tags: ['stance:adopt', 'scope:朋友'], ts: '2026-12-13T10:00:00Z' });
  ix.absorb(s1); ix.absorb(s2);
  assert.deepEqual(integrationStateThemes(ix), integrationThemes(ix.events, { effs: ix.effList }), 'scope 组等价');
});

test('C-AC4 真实写入路径可达：perch_remember 写印象/关系后，指回该人的判断经 refs 归入该人（about 也解析）', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-int-real-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = NOW;
  writeNote({ file, kind: 'milestone', body: '主人说果子今天来了', refs: [], audience: OWNER_AUD, now: () => new Date(now - 5 * DAY), id: 'see-real' });
  const impRes = writeNote({ file, kind: 'impression', about: 'qq:1001', body: '果子说话很直接', refs: ['see-real'], audience: OWNER_AUD, now: () => new Date(now - 4 * DAY), id: 'imp-real' });
  assert.ok(impRes && impRes.id === 'imp-real', 'writeNote impression 写入');
  const relRes = writeNote({ file, kind: 'relation', about: 'qq:1001', body: '和果子聊得开', scope: '玩笑', permit: '聊日常', refs: [], audience: OWNER_AUD, now: () => new Date(now - 3 * DAY), id: 'rel-real' });
  assert.ok(relRes && relRes.id === 'rel-real', 'writeNote relation 写入');
  // 真实可写形状：judgment 不接受 about，但能用 refs 指回该人的印象事件
  const jRes = writeNote({ file, kind: 'judgment', body: '跟果子相处很放松', stance: 'adopt', refs: ['imp-real'], audience: OWNER_AUD, now: () => new Date(now - 2 * DAY), id: 'j-real' });
  assert.ok(jRes && jRes.id === 'j-real', 'writeNote judgment 写入');
  const events = readEvents(file);
  const groups = relationshipClusters(events);
  const g = groups.find((x) => x.personId === 'qq:1001');
  assert.ok(g, '真实写入后按人聚合');
  assert.ok(g.block.includes('果子说话很直接'), '印象进入关系');
  assert.ok(g.block.includes('玩笑') && g.block.includes('聊日常'), '关系线索进入关系');
  assert.ok(g.block.includes('跟果子相处很放松'), 'refs 指回该人印象的 her judgment 归入该人');
  // 显式 about 字段（前向兼容）也解析为人物
  const withAbout = events.concat([ev({ id: 'about-j', body: '和果子约好周末一起吃饭', tags: ['stance:adopt'], about: 'qq:1001', ts: '2026-12-20T10:00:00Z' })]);
  assert.ok(relationshipClusters(withAbout).find((x) => x.personId === 'qq:1001').block.includes('和果子约好周末一起吃饭'));
});

test('C-AC5 后来新判断指回拒绝：后续 her judgment(refs=[refusalId]) 也算改口线索（原文+两次 id+时间）', () => {
  seq = 0;
  const r1 = ev({ id: 'r1', type: 'refusal', body: '我不想再熬夜了', ts: '2026-12-01T10:00:00Z' });
  const j1 = ev({ id: 'j1', type: 'judgment', body: '偶尔赶工可以晚一点，但不通宵', tags: ['stance:adopt'], refs: ['r1'], ts: '2026-12-06T10:00:00Z' });
  const list = unsettledExperiences([r1, j1]);
  const changed = list.find((x) => x.key === 'integration:unsettled:r1:j1');
  assert.ok(changed && changed.kind === 'changed');
  assert.ok(changed.block.includes('我不想再熬夜了') && changed.block.includes('后来这样想') && changed.block.includes('偶尔赶工可以晚一点') && changed.block.includes('r1') && changed.block.includes('j1'));
  const early = ev({ id: 'eb', type: 'utterance', action: 'say', body: '好吧', source: { kind: 'owner', person_id: null }, refs: ['r1'], ts: '2026-12-02T10:00:00Z' });
  assert.ok(unsettledExperiences([r1, early]).find((x) => x.key.includes('r1')).kind === 'kept', '别人的话指回不算改口');
});

test('C-AC7 失效回归：her judgment(refs→印象)/about 归入关系、her judgment(refs→拒绝) 改变未整合，共享索引随真实写入失效', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-int-inv3-'));
  t.after(() => { clearGrowthIndexCache(); rmSync(dir, { recursive: true, force: true }); });
  const file = join(dir, 'events.jsonl');
  const reader = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' });
  writeNote({ file, kind: 'milestone', body: '主人说果子今天又嘴硬', refs: [], audience: OWNER_AUD, now: () => new Date(NOW - 8 * DAY), id: 'p-see' });
  writeNote({ file, kind: 'impression', about: 'qq:1001', body: '果子说话很直接', refs: ['p-see'], audience: OWNER_AUD, now: () => new Date(NOW - 7 * DAY), id: 'p-imp' });
  writeNote({ file, kind: 'refusal', body: '我不想再熬夜了', refs: [], audience: OWNER_AUD, now: () => new Date(NOW - 6 * DAY), id: 'p-ref' });
  const opts = { nowMs: NOW, timeZone: 'Asia/Shanghai', settings: { day: { growthIntegrationMaxChars: 2000, growthIntegrationMaxItems: 3 } } };
  clearGrowthIndexCache();
  const ix = growthViewOf(file, reader, [], true, NOW);
  const r1 = presentIndexedGrowthSection('integration', ix, opts);
  assert.ok(r1.text.includes('果子说话很直接'), '初始关系块含印象');
  assert.ok(r1.text.includes('还守着的拒绝：「我不想再熬夜了」'), '初始未整合显示还守着的拒绝');
  const personsRevBefore = ix.intPersonsRev;
  const unsettledRevBefore = ix.intUnsettledRev;
  // 真实写入：her judgment 经 refs 指回该人的印象；另一条 her judgment 经 refs 指回拒绝（「后来这样想」）
  writeNote({ file, kind: 'judgment', body: '跟果子相处其实很放松', stance: 'adopt', refs: ['p-imp'], audience: OWNER_AUD, now: () => new Date(NOW - 4 * DAY), id: 'p-j1' });
  writeNote({ file, kind: 'judgment', body: '偶尔赶工可以晚一点，但不通宵', stance: 'adopt', refs: ['p-ref'], audience: OWNER_AUD, now: () => new Date(NOW - 3 * DAY), id: 'p-j2' });
  const ix2 = growthViewOf(file, reader, [], true, NOW);
  assert.ok(ix2.intPersonsRev > personsRevBefore, 'her judgment(refs→印象) 使关系性缓存失效');
  assert.ok(ix2.intUnsettledRev > unsettledRevBefore, 'her judgment(refs→拒绝) 使未整合缓存失效');
  const r2 = presentIndexedGrowthSection('integration', ix2, opts);
  assert.ok(r2.text.includes('跟果子相处其实很放松'), '共享索引关系块包含新判断');
  assert.ok(r2.text.includes('后来这样想：「偶尔赶工可以晚一点，但不通宵」'), '共享索引显示后来这样想');
  assert.equal(r2.text.includes('还守着的拒绝：「我不想再熬夜了」'), false, '已由后来判断指回的不再显示为还守着');
  // 索引缓存结果与纯函数一致（不陈旧）
  const purePersons = relationshipClusters(ix2.events).find((x) => x.personId === 'qq:1001');
  assert.ok(purePersons && purePersons.block.includes('跟果子相处其实很放松'));
  assert.ok(unsettledExperiences(ix2.events).some((x) => x.kind === 'changed' && x.refs.includes('p-ref') && x.refs.includes('p-j2')));
  // about 字段（前向兼容形状）与 her refusal(refs→印象) 也会使关系性缓存失效
  seq = 0;
  const base = [
    ev({ id: 'b-imp', type: 'think', body: '果子很细心', tags: ['impression', 'impression:qq:2002'], refs: [], source: { kind: 'her', person_id: 'qq:2002' }, ts: '2026-12-01T10:00:00Z' }),
  ];
  const ixA = createGrowthIndex(base);
  const aboutJ = ev({ id: 'b-about', body: '和果子约好周末一起吃饭', tags: ['stance:adopt'], about: 'qq:2002', ts: '2026-12-02T10:00:00Z' });
  ixA.absorb(aboutJ);
  assert.deepEqual(relationshipClusters(ixA.events).find((x) => x.personId === 'qq:2002').block.includes('和果子约好周末一起吃饭'), true);
  const ixB = createGrowthIndex(base);
  const revBeforeB = ixB.intPersonsRev;
  ixB.absorb(ev({ id: 'b-ref', type: 'refusal', body: '不替她圆场', refs: ['b-imp'], ts: '2026-12-02T11:00:00Z' }));
  assert.ok(ixB.intPersonsRev > revBeforeB, 'her refusal(refs→印象) 使关系性缓存失效');
});

test('C-AC6/AC7 turn 模式索引路径：用排序时间数组计数（nonHerAfter），结果与纯函数一致', () => {
  seq = 0;
  const events = themeFixture();
  const prev = scheduleIntegration(events, { day: { growthIntegrationMode: 'day', growthIntegrationMaxChars: 600 } }, { nowMs: NOW - 5 * DAY, timeZone: 'UTC' });
  const prevOffer = {
    seq: 2000, id: 'offer:prev', turn_id: 'growth-review', type: OFFER_TYPE, action: 'think', ts: new Date(NOW - 5 * DAY).toISOString(),
    body: prev.offers[0].body, refs: prev.offers[0].refs, tags: ['growth-review-offer', 'growth-review-offer:' + prev.offers[0].key, 'growth-review-card:' + prev.offers[0].cardId],
    source: { kind: 'system', person_id: null }, audience: OWNER_AUD,
  };
  const sees = (n, base) => Array.from({ length: n }, (_, i) => ev({ id: `see-t-${base}-${i}`, type: 'see', action: 'see', source: { kind: 'owner', person_id: 'o1' }, body: `看看 ${i}`, ts: '2026-12-22T10:00:00Z' }));
  const turnS = { day: { growthIntegrationMode: 'turn', growthIntegrationEveryTurns: 3, growthIntegrationCooldownDays: 1, growthIntegrationMaxChars: 600 } };
  const ix = createGrowthIndex([...events, prevOffer, ...sees(2, 'a')]);
  const opts = { now: NOW, timeZone: 'UTC', settings: turnS };
  assert.equal(presentIndexedGrowthSection('integration', ix, opts).text, '', '2 条新非她发言不够 3 条（索引路径）');
  assert.deepEqual(presentIndexedGrowthSection('integration', ix, opts), scheduleIntegration(ix.events, turnS, { nowMs: NOW, timeZone: 'UTC' }), '未到门槛时与纯函数一致');
  ix.absorb(ev({ id: 'see-t-extra', seq: 3000, type: 'see', action: 'see', source: { kind: 'owner', person_id: 'o1' }, body: '再看一眼', ts: '2026-12-22T11:00:00Z' }));
  const idx = presentIndexedGrowthSection('integration', ix, opts);
  assert.ok(idx.text.startsWith(INTEGRATION_TITLE), '3 条达到 turn 门槛（索引路径）');
  // integrationGate 接受 nonHerAfter 回调（索引路径用它替代全量扫描）
  let asked = 0;
  const gateNull = integrationGate(ix.events, turnS, { nowMs: NOW, timeZone: 'UTC', nonHerAfter: () => { asked += 1; return 1; } });
  assert.equal(gateNull, null);
  assert.equal(asked, 1);
  const gateOk = integrationGate(ix.events, turnS, { nowMs: NOW, timeZone: 'UTC', nonHerAfter: () => 3 });
  assert.ok(gateOk && gateOk.s && gateOk.s.mode === 'turn');
});

test('C-AC7 增量主题等价：冷建未渲染 → 同 token 集 refine 改正文 → 首次渲染返回新正文', () => {
  seq = 0;
  const a1 = ev({ id: 'a1', body: '我喜欢 coffee', tags: ['stance:adopt'], ts: '2026-12-01T10:00:00Z' });
  const a2 = ev({ id: 'a2', body: 'coffee 让我清醒', tags: ['stance:adopt'], ts: '2026-12-02T10:00:00Z' });
  const ix = createGrowthIndex([a1, a2]);
  // 冷建后不先渲染（门关/日上限已满的常见情形），再追加一条同 token 集（{coffee, 喜欢}）的 refine 改口
  const rv = ev({ id: 'rv-a1', type: 'revise', body: 'coffee 我喜欢', tags: ['refined'], refs: ['a1'], ts: '2026-12-03T10:00:00Z' });
  ix.absorb(rv);
  const st = integrationStateThemes(ix);
  const pure = integrationThemes(ix.events, { effs: ix.effList });
  assert.deepEqual(st, pure, '首次渲染与纯函数一致');
  const th = st.find((x) => x.judgments.some((j) => j.id === 'a1'));
  assert.ok(th && th.judgments.some((j) => j.id === 'a1' && j.text === 'coffee 我喜欢'), '首次渲染返回 refine 后的新正文，不是旧正文');
});

test('C-AC7 未整合增量与纯函数等价：拒绝/改口/新判断/他人发言追加后 unsettledExperiencesIndexed 与纯函数一致', () => {
  seq = 0;
  const r1 = ev({ id: 'r1', type: 'refusal', body: '我不想再熬夜了', ts: '2026-12-01T10:00:00Z' });
  const r2 = ev({ id: 'r2', type: 'refusal', body: '蓝头发我不换', ts: '2026-12-02T10:00:00Z' });
  const ix = createGrowthIndex([r1, r2]);
  assert.deepEqual(unsettledExperiencesIndexed(ix), unsettledExperiences(ix.events), '冷建等价');
  ix.absorb(ev({ id: 'rv1', type: 'revise', body: '偶尔可以晚一点但不能通宵', tags: ['refined'], refs: ['r1'], ts: '2026-12-05T10:00:00Z' }));
  assert.deepEqual(unsettledExperiencesIndexed(ix), unsettledExperiences(ix.events), 'revise 指回后等价');
  ix.absorb(ev({ id: 'j2', body: '蓝头发也可以试试', tags: ['stance:adopt'], refs: ['r2'], ts: '2026-12-06T10:00:00Z' }));
  assert.deepEqual(unsettledExperiencesIndexed(ix), unsettledExperiences(ix.events), '新判断指回后等价');
  ix.absorb(ev({ id: 'ow1', type: 'utterance', action: 'say', body: '好吧', source: { kind: 'owner', person_id: null }, refs: ['r2'], ts: '2026-12-07T10:00:00Z' }));
  assert.deepEqual(unsettledExperiencesIndexed(ix), unsettledExperiences(ix.events), '他人发言指回不算改口');
  ix.absorb(ev({ id: 'rv2', type: 'revise', body: '偶尔也可以染一次', tags: ['refined'], refs: ['r2'], ts: '2026-12-08T10:00:00Z' }));
  assert.deepEqual(unsettledExperiencesIndexed(ix), unsettledExperiences(ix.events), '后续新改口取最新 seq');
  const r3 = ev({ id: 'r3', type: 'boundary-set', body: '不接深夜电话', ts: '2026-12-09T10:00:00Z' });
  ix.absorb(r3);
  assert.deepEqual(unsettledExperiencesIndexed(ix), unsettledExperiences(ix.events), '新拒绝追加后等价');
});

test('C-AC7 失效口径对齐 impression.js：旧式 utterance/say 印象、任意来源 revise 指回印象都会使关系性缓存失效', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-int-inv2-'));
  try {
    const reader = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' });
    const file = join(dir, 'l.jsonl');
    let prev = null; let s = 0;
    const mk = (over) => {
      s += 1;
      const ts = new Date(NOW - (100 - s) * 60000).toISOString();
      const e = {
        seq: s, id: `iv2-${s}`, turn_id: 't-iv2', type: 'judgment', ts, recorded_at: ts,
        body: '', body_hash: `sha256:${String(s).padStart(64, '0')}`, refs: [], tags: [],
        fidelity: 'original', source: { kind: 'her', person_id: null }, audience: OWNER_AUD,
        inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
        prev_hash: prev, self_hash: `sha256:${'9'.repeat(60)}${String(s).padStart(4, '0')}`, ...over,
      };
      prev = e.self_hash; return e;
    };
    writeFileSync(file, '');
    const append = (e) => appendFileSync(file, `${JSON.stringify(e)}\n`, 'utf8');
    const m1 = mk({ type: 'utterance', body: '主人说：果子今天又嘴硬', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
    const imp1 = mk({ id: 'iv2-imp', type: 'think', body: '果子说话很直接', tags: ['impression', 'impression:qq:1001'], refs: [m1.id], source: { kind: 'her', person_id: 'qq:1001' } });
    append(m1); append(imp1);
    const opts = { nowMs: NOW, timeZone: 'Asia/Shanghai', settings: { day: { growthIntegrationMaxChars: 2000, growthIntegrationMaxItems: 3 } } };
    clearGrowthIndexCache();
    const ix = growthViewOf(file, reader, [], true, NOW);
    const r1 = presentIndexedGrowthSection('integration', ix, opts);
    assert.ok(r1.text.includes('果子说话很直接'));

    // 旧式 her utterance/action=say 印象（impressions() 明确兼容）→ 必须失效重算
    const legacy = mk({ type: 'utterance', action: 'say', body: '果子其实很细心', tags: ['impression', 'impression:qq:1001'], refs: [m1.id], source: { kind: 'her', person_id: 'qq:1001' } });
    append(legacy);
    const ix2 = growthViewOf(file, reader, [], true, NOW);
    const r2 = presentIndexedGrowthSection('integration', ix2, opts);
    assert.ok(r2.text.includes('果子其实很细心'), '旧式印象追加后关系性缓存失效并可见');

    // 任意来源的 revise 指回印象（impressions() 认任意来源）→ 改口必须可见
    const rev = mk({ type: 'revise', body: '后来觉得果子是粗中有细', tags: ['refined'], refs: ['iv2-imp'], source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
    append(rev);
    const ix3 = growthViewOf(file, reader, [], true, NOW);
    const r3 = presentIndexedGrowthSection('integration', ix3, opts);
    assert.ok(r3.text.includes('后来改过：「后来觉得果子是粗中有细」'), '任意来源 revise 指回印象后失效并显示改口');
  } finally {
    clearGrowthIndexCache();
    rmSync(dir, { recursive: true, force: true });
  }
});
