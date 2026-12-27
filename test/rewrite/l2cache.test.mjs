// T-105 返工：其余 11 节共享账本视图 + 输出缓存（9 节）的失效判定 / 追加增量 / perch:affect 追加增量。
// 对照物：同一账本用「旧全量路径」（readEvents + filterVisible + 各节原 present）重算的 14 节输出。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { presentL2RestPrompt, presentAffectPrompt, clearAffectEventsCache, affectEventsCacheStats } from '../../plugin/index.js';
import { clearGrowthIndexCache } from '../../src/growthindex.js';
import { l2OutputCacheStats, resetL2OutputCacheStats } from '../../src/l2outputcache.js';
import { readEvents } from '../../src/snapshot.js';
import { currentEpochEvents } from '../../src/epochview.js';
import { filterVisible } from '../../src/visibility.js';
import { readerFromHost } from '../../src/authority.js';
import { readSettings } from '../../src/settingsschema.js';
import { classifyClaim } from '../../src/claims.js';
import { L2_REST_SECTIONS } from '../../src/l2restpresent.js';
import { L2_WIRE_SECTIONS } from '../../src/l2wirepresent.js';
import * as G from '../../src/growth.js';
import * as L from '../../src/growthloop.js';
import * as R from '../../src/growthreview.js';
import { presentGrowth } from '../../src/l2wirepresent.js';

const DAY = 86400000;
const T0 = Date.parse('2026-12-26T04:41:00.000Z');
const ALL = [...L2_REST_SECTIONS, ...L2_WIRE_SECTIONS].map((s) => s.id);
const OWNER = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' });

let readSpy = 0;
const origReadFileSync = fs.readFileSync;
fs.readFileSync = function spy(...args) { readSpy += 1; return origReadFileSync.apply(fs, args); };

let seqNo = 0;
function mk(over = {}) {
  seqNo += 1;
  const seq = over.seq ?? seqNo;
  const ts = over.ts ?? new Date(T0 - (200 - seq) * 60000).toISOString();
  return {
    seq, id: `e-${seq}`, turn_id: 't105', type: 'judgment', action: 'think', ts, recorded_at: over.recorded_at ?? ts,
    body: `正文-${seq}`, body_hash: `sha256:${'0'.repeat(60)}${String(seq).padStart(4, '0')}`,
    refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'public', id: null },
    inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
    prev_hash: null, self_hash: `sha256:${'1'.repeat(60)}${String(seq).padStart(4, '0')}`,
    ...over,
  };
}

function withNow(now, fn) { const orig = Date.now; Date.now = () => now; try { return fn(); } finally { Date.now = orig; } }
function writeLedger(file, events) { writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8'); }
function appendEvent(file, events, over) {
  const last = events[events.length - 1];
  const ev = mk({ ...over, seq: (last ? last.seq : 0) + 1, prev_hash: last ? last.self_hash : null, self_hash: `sha256:${'2'.repeat(60)}${String((last ? last.seq : 0) + 1).padStart(4, '0')}` });
  appendFileSync(file, `${JSON.stringify(ev)}\n`, 'utf8');
  events.push(ev);
  return ev;
}

/** 旧全量路径：直接 readEvents + filterVisible + 各节原 present；settings 与 presentL2RestPrompt 同口径（readSettings）。 */
function oldAll(file, now = T0) {
  const raw = currentEpochEvents(readEvents(file));
  const settings = readSettings({}).settings;
  const inc = filterVisible(OWNER, raw, { grants: [], now, includeOffers: true });
  const exc = filterVisible(OWNER, raw, { grants: [], now, includeOffers: false });
  const out = {};
  for (const spec of [...L2_REST_SECTIONS, ...L2_WIRE_SECTIONS]) {
    const o = { now, settings, timeZone: 'Asia/Shanghai' };
    if (spec.id === 'growth') out[spec.id] = presentGrowth(inc, o);
    else if (spec.id === 'growth-nudge') out[spec.id] = R.presentGrowthReview(inc, o).text;
    else if (spec.id === 'growth-relevant') out[spec.id] = L.presentRelevantGrowth(exc, o);
    else out[spec.id] = spec.present(exc, o);
  }
  return out;
}
function callAll(file, now = T0) {
  return withNow(now, () => {
    const out = {};
    // 统一传 assemble context（growth-nudge 只算文本不写 offer），保证与 oldAll 读的是同一份账本；offer 写入时机由
    // growthindex-entry.test.mjs 的真实入口用例覆盖。
    for (const id of ALL) out[id] = presentL2RestPrompt(id, { ledgerFile: file, timeZone: 'Asia/Shanghai' }, { toolStep: 1 });
    return out;
  });
}

function baseEvents() {
  seqNo = 0;
  const claimBody = ['我总是很怕生', '我现在很累', '我一向如此', '你总是这样'].find((b) => classifyClaim(b).kind !== null);
  assert.ok(claimBody, '测试需要一条 classifyClaim 能分类的正文');
  const ev = [];
  const inWindow = (i) => new Date(T0 - (300 - i) * 60000).toISOString();
  let i = 0;
  const push = (over) => { i += 1; ev.push(mk({ ts: inWindow(i), ...over })); };
  push({ id: 'see-1', type: 'see', action: 'see', body: '看到窗外有一棵树', source: { kind: 'owner', person_id: null } });
  push({ id: 'see-alice', type: 'see', action: 'see', body: '阿丽说过一句话', source: { kind: 'other', person_id: 'alice' } });
  push({ id: 'claim-1', type: 'utterance', body: claimBody, source: { kind: 'owner', person_id: null } });
  push({ id: 'refusal-1', type: 'refusal', body: '每天整理清单发给他这件事我不接' });
  push({ id: 'promise-1', type: 'utterance', body: '答应过周末一起去逛书店', tags: ['promise'] });
  push({ id: 'question-1', type: 'utterance', body: '你那天说的那句话是什么意思', tags: ['question'] });
  push({ id: 'will-1', type: 'plan-proposed', body: '学一门新手艺', tags: ['review_after:2026-12-01T00:00:00.000Z'] });
  push({ id: 'imp-1', type: 'think', action: 'think', body: '我对他有点佩服', tags: ['impression', 'impression:alice'], refs: ['see-alice'] });
  for (let k = 1; k <= 20; k += 1) {
    push({ id: `self-${k}`, type: 'judgment', body: k % 2 === 0 ? `我总是很怕生（${k}）` : `我一向如此（${k}）`, tags: ['self-statement', 'stance:adopt'], refs: ['see-1'] });
  }
  return ev;
}

const VARIANTS = [
  ['judgment-adopt-norefs', { id: 'v-j', type: 'judgment', body: '追加判断：今天去河边走了走', tags: ['stance:adopt'], refs: [] }],
  ['judgment-self-refs', { id: 'v-self', type: 'judgment', body: '我是个慢热的人', tags: ['self-statement', 'stance:adopt'], refs: ['see-1'] }],
  ['judgment-adopt-refs', { id: 'v-adopt-refs', type: 'judgment', body: '认下这句话', tags: ['stance:adopt'], refs: ['see-1'] }],
  ['see-owner', { id: 'v-see', type: 'see', action: 'see', body: '又看到一件事', source: { kind: 'owner', person_id: null } }],
  ['see-knowledge-tag', { id: 'v-know', type: 'see', action: 'see', body: '一条知识', tags: ['knowledge'], source: { kind: 'owner', person_id: null } }],
  ['claim-utterance', { id: 'v-claim', type: 'utterance', body: '你总是这样', source: { kind: 'owner', person_id: null } }],
  ['see-perception-claim', { id: 'v-perc', type: 'see', action: 'see', body: '你总是这样', tags: ['host-see'], source: { kind: 'owner', person_id: null } }],
  ['refusal-her', { id: 'v-refusal', type: 'refusal', body: '不接的事：每天迎合别人' }],
  ['think-impression', { id: 'v-imp', type: 'think', action: 'think', body: '我对他有点新的佩服', tags: ['impression', 'impression:alice'], refs: ['see-alice'] }],
  ['promise', { id: 'v-promise', type: 'utterance', body: '答应过下周一起去爬山', tags: ['promise'] }],
  ['question', { id: 'v-question', type: 'utterance', body: '后来那句问话是什么意思', tags: ['question'] }],
  ['revise-impression', { id: 'v-rev-imp', type: 'revise', body: '改口：其实不太佩服', tags: ['refined'], refs: ['imp-1'] }],
  ['revise-self', { id: 'v-rev-self', type: 'revise', body: '改口：我其实不慢热', tags: ['refined'], refs: ['self-2'] }],
  ['withdraw-self', { id: 'v-withdraw', type: 'judgment', body: '收回那条自述', tags: ['withdraw'], refs: ['self-4'] }],
  ['narrative-review', { id: 'v-narr', type: 'utterance', body: '回头看看', tags: ['narrative-review'] }],
  ['hazard', { id: 'v-haz', type: 'utterance', body: '一句高危的话', tags: ['hazard:empathy'], refs: ['see-1'] }],
  ['hot', { id: 'v-hot', type: 'think', action: 'think', body: '刚提到小明', source: { kind: 'system', person_id: null }, tags: ['hot-entity', 'hot-entity:小明'], refs: ['see-1'] }],
  ['alias-confirmed', { id: 'v-alias', type: 'entity-alias-confirmed', body: JSON.stringify({ alias: '小A', canonical: 'alice' }), source: { kind: 'system', person_id: null } }],
  ['person-name', { id: 'v-name', type: 'see', action: 'see', body: '看到阿丽', source: { kind: 'other', person_id: 'alice', nickname: '阿丽' } }],
  ['superseded', { id: 'v-super', type: 'utterance', body: '已更正', tags: ['superseded'], refs: ['see-1'], source: { kind: 'system', person_id: null } }],
  ['offer', { id: 'v-offer', type: 'growth-review-offer', body: '提醒', source: { kind: 'system', person_id: null }, tags: ['growth-review-offer', 'growth-review-offer:due:x', 'growth-review-card:review-card:2026-12-26:0'], refs: ['see-1'] }],
  ['old-account', { id: 'v-old', type: 'judgment', body: '旧账里的判断', tags: ['stance:adopt', 'old-account'] }],
  ['action', { id: 'v-act', type: 'action-observed', body: '照着做了', refs: ['self-2'] }],
];

test('T-105 输出缓存/共享视图：追加任意事件后 14 节输出都与旧全量路径逐字一致（9 节缓存按依赖失效）', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-t105-l2cache-'));
  t.after(() => { fs.readFileSync = origReadFileSync; clearGrowthIndexCache(); clearAffectEventsCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  clearGrowthIndexCache(); resetL2OutputCacheStats();
  let reused = 0;
  for (const [name, over] of VARIANTS) {
    const file = join(dir, `v-${name}.jsonl`);
    const events = baseEvents();
    writeLedger(file, events);
    const before = callAll(file); // 冷 + 第一遍（建缓存）
    const before2 = callAll(file); // warm（命中缓存）
    assert.deepEqual(before, before2, `${name}: warm 输出应一致`);
    const statsBefore = l2OutputCacheStats();
    appendEvent(file, events, over);
    const after = callAll(file);
    const exp = oldAll(file);
    for (const id of ALL) assert.equal(after[id], exp[id], `${name}: ${id} 输出必须等于旧全量路径`);
    reused += l2OutputCacheStats().reusedAfterAppend - statsBefore.reusedAfterAppend;
  }
  assert.ok(l2OutputCacheStats().hits >= 9 * VARIANTS.length, 'warm pass 命中 9 节输出缓存');
  assert.ok(reused > 0, '多数追加事件下，与时间无关的节应复用缓存而不是全量重算');
});

test('T-105 追加 1 条判断（无引用）只重算受影响节：9 节输出缓存复用、其余输出仍与旧路径一致', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-t105-l2reuse-'));
  t.after(() => { fs.readFileSync = origReadFileSync; clearGrowthIndexCache(); clearAffectEventsCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  clearGrowthIndexCache(); resetL2OutputCacheStats();
  const file = join(dir, 'reuse.jsonl');
  const events = baseEvents();
  writeLedger(file, events);
  callAll(file); callAll(file);
  const s0 = l2OutputCacheStats();
  appendEvent(file, events, { id: 'app-1', type: 'judgment', body: '追加判断：今天去河边走了走', tags: ['stance:adopt'], refs: [] });
  const after = callAll(file);
  const s1 = l2OutputCacheStats();
  assert.equal(s1.reusedAfterAppend - s0.reusedAfterAppend, 9, '9 个与时间无关的节全部复用');
  assert.equal(s1.affectedRecomputes - s0.affectedRecomputes, 0, '没有节被误判为受影响');
  const exp = oldAll(file);
  for (const id of ALL) assert.equal(after[id], exp[id], `${id} 追加后等于旧路径`);
  assert.ok(after.material !== '', 'material 每次现算');
});

test('T-105 perch:affect：追加只读新增字节增量并入证词子集；非证词事件不增；reset 后旧证词不再可见', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-t105-affect-'));
  t.after(() => { fs.readFileSync = origReadFileSync; clearGrowthIndexCache(); clearAffectEventsCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  clearAffectEventsCache();
  const file = join(dir, 'affect.jsonl');
  const base = [
    mk({ id: 'a1', type: 'utterance', body: '普通的话' }),
    mk({ id: 'a2', type: 'affect-report', body: '有点累' }),
    mk({ id: 'a3', type: 'affect-report', body: '这不是她的证词', source: { kind: 'owner', person_id: null } }),
  ];
  writeLedger(file, base);
  const cfg = { ledgerFile: file, timeZone: 'Asia/Shanghai' };
  assert.ok(presentAffectPrompt(cfg).includes('有点累'));
  assert.equal(affectEventsCacheStats().events, 1, '只缓存 her 的证词子集');
  readSpy = 0;
  assert.ok(presentAffectPrompt(cfg).includes('有点累'));
  assert.equal(readSpy, 0, 'warm 不整本读账本');
  // 追加一条 her 证词：只读新增字节（不 readFileSync 整本），证词子集 +1
  const events = base.slice();
  appendEvent(file, events, { id: 'a4', type: 'affect-report', body: '追加后仍只留证词' });
  readSpy = 0;
  const out1 = presentAffectPrompt(cfg);
  assert.ok(out1.includes('追加后仍只留证词'));
  assert.equal(readSpy, 0, '追加证词只读新增字节，不整本读');
  assert.equal(affectEventsCacheStats().events, 2);
  // 追加非证词事件：子集不变、仍不整本读
  appendEvent(file, events, { id: 'a5', type: 'utterance', body: '又一句普通的话' });
  readSpy = 0;
  assert.ok(presentAffectPrompt(cfg).includes('追加后仍只留证词'));
  assert.equal(readSpy, 0);
  assert.equal(affectEventsCacheStats().events, 2);
  // reset-completed：旧 epoch 证词不可见，只留新 epoch 的
  appendEvent(file, events, { id: 'reset-1', type: 'reset-completed', body: '', source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null } });
  appendEvent(file, events, { id: 'a6', type: 'affect-report', body: '重置后的新证词' });
  readSpy = 0;
  const out2 = presentAffectPrompt(cfg);
  assert.ok(out2.includes('重置后的新证词'));
  assert.equal(out2.includes('有点累'), false, 'reset 旧 epoch 证词不可见');
  assert.equal(readSpy, 0, 'reset 追加也走新增字节');
  assert.equal(affectEventsCacheStats().events, 1);
});
