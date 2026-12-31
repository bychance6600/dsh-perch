/**
 * X2 AC1 · 离线只读账本恢复预检（不切换、不写入、不自动搜索）。
 *
 * 调用方式（同步、永不抛；坏入参返回 {ok:false, why:'bad-args'}）：
 *   import { preflightRecovery } from './recoverycheck.js';
 *   const report = preflightRecovery({
 *     currentFile,          // 必填：显式给出的原账 events.jsonl 路径（只读，不自动搜索 backups/）
 *     backupFile,           // 必填：显式给出的备份 events.jsonl 路径（只读）
 *     expectedInstanceId,   // 可选：调用方已知的实例号（config.instanceId）；用于核对账内标签里的实例
 *     anchorFile,           // 可选：原账旁证 anchor.json；不传则不校验锚点，也不会自动去找
 *   });
 *
 * 结果（只含计数、序号、哈希/类型统计与拒绝码，不返回任何事件正文或原始行）：
 *   verdict:
 *     'healthy-original'         原账严格读取、链校验健康；显式给出 anchorFile 时还须锚点存在、可读且匹配。
 *                                优先从原账重建派生内容，不切换。
 *     'backup-invalid'           原账不健康且备份缺失、读不出、链坏、坏尾、空或属于别的实例。
 *     'recovery-point-verifiable' 备份链有效且与原账同实例，能核对它与原账的先后/前缀关系与损失数量；
 *                                switchEligible 只有在本报告没有任何拒绝项时才为 true。
 *     'unknown-loss'             无法确认备份与原账的关系、实例或备份之后的删除/投递，损失未知，保守拒绝。
 *   switchEligible: 预检建议（从不执行切换）；只有 recovery-point-verifiable 且拒绝项为空才为 true。
 *   refusals: [{code, ...}]；含任何一项都拒绝切换。常见 code：bad-tail、fork、instance-mismatch、
 *     instance-mixed、instance-unconfirmed、reset、stale-after-deletion、delivery-after-backup、
 *     delivery-unconfirmed、delivery-incomplete、delivery-conflict、intent-unconfirmed、loss-unknown、anchor-missing、
 *     anchor-unreadable、anchor-mismatch、backup-predates-anchor 等。
 *   current/backup: {exists, readable, chainOk, badTail, entries, lastSeq, instanceIds, types}
 *   recoveryPoint: {verifiable, relation, lossKnown, lostEvents, backupExtraEvents, eventsAfterBackup,
 *                   anchor:{checked, ok, problems, backupCoversAnchor}}
 *
 * 复用：严格读取走 ledgerread.readEvents；完整性走 openLedger.verifyChain（逐条重算 seq/prev_hash/
 * body_hash/self_hash，并用 tail 识别坏尾）；给了 anchorFile 时走 anchor.verifyLedger；投递终局走
 * deliverysemantics.pairDeliveries / deliveryRecoveryReport（实际 :intent/:attempt/:result 后缀、引用解析、
 * 按 ts 排序的 delivery-corrected 最终更正、dk1 分段根与取消状态）；便利贴是否明确非投递用途走
 * ownernotes.isOwnerNote（type=speech-intent + leave/to:owner/no-active-conversation + audience owner）。
 * 不落盘、不加锁、不调用 append/appendFile/writeFile/rename/rm，不新增真实切换、重置、复制或回滚。
 *
 * 限制：
 * - 实例只能从事件 tags 的 lifecycle-instance:/instance:/dk:instance: 推断；每份账必须恰好一个且两边
 *   相符（有 expectedInstanceId 时还须等于它）。缺失 → instance-unconfirmed；混杂/多个 → instance-mixed +
 *   instance-mismatch；不回退去读 config 或猜目录。
 * - 备份与原账都健康且备份不领先时，原账优先；只有原账链不健康（含锚点不符）或备份被核验为
 *   严格领先的同一实例链时，才给出 recovery-point-verifiable。
 * - 原账坏尾/读不出时即使备份逐字节是它的前缀，损失仍按 unknown 处理并拒绝切换。
 * - 显式给出锚点时，锚点缺失、不可读或与原账不匹配（截尾/替换/回滚/坏链）一律加拒绝项，不得放行。
 * - 备份之后只要出现 deleted/deletion-*、reset-* 或投递类事件均保守拒绝；“无法确认后续删除或投递”同样拒绝。
 * - 候选备份的投递按产品最终更正规整：终局非 delivered/blocked_by_platform（含 delivery_unknown、未知/缺失
 *   结果、未尝试且未取消的意图/分段）→ 拒绝；重复/孤儿 result、重复 attempt、引用不指向原 result 或更正
 *   顺序不清的更正链 → delivery-conflict 拒绝。
 * - speech-intent 只有被 isOwnerNote 明确判为便利贴（非投递用途）时才可跳过投递核对；其余无法被产品
 *   投递配对识别的孤立/非规范 id intent 一律 intent-unconfirmed 拒绝，不猜测用途。
 * - 不评价内容好坏、不展示原文、不代替主人选择；真实切换需主人另行决定。
 */
import fs from 'node:fs';
import { readEvents } from './ledgerread.js';
import { openLedger } from './ledger.js';
import { verifyLedger } from './anchor.js';
import { pairDeliveries, deliveryRecoveryReport } from './deliverysemantics.js';
import { isOwnerNote } from './ownernotes.js';

const RESET_TYPES = Object.freeze(['reset-started', 'reset-completed']);
const DELETE_TYPES = Object.freeze(['deleted', 'deletion-requested', 'deletion-completed']);
const DELIVERY_TYPES = Object.freeze(['speech-intent', 'speech-suppressed', 'delivery-attempt', 'delivery-result', 'delivery-corrected']);
const RESET_SET = new Set(RESET_TYPES);
const DELETE_SET = new Set(DELETE_TYPES);
const DELIVERY_SET = new Set(DELIVERY_TYPES);
const KNOWN_TERMINAL_OUTCOMES = new Set(['delivered', 'blocked_by_platform', 'chosen_silence', 'deferred_by_policy']);
const INSTANCE_PREFIXES = Object.freeze(['lifecycle-instance:', 'instance:', 'dk:instance:']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const badArgs = () => ({ ok: false, why: 'bad-args', readOnly: true });

function countTypes(events) {
  const out = {};
  for (const e of events) {
    if (!isObj(e) || typeof e.type !== 'string') continue;
    out[e.type] = (out[e.type] || 0) + 1;
  }
  return out;
}

/** 只从明确的 tag 前缀取实例号；返回值排序去重，不含其它内容。 */
function instanceIdsOf(events) {
  const ids = new Set();
  for (const e of events) {
    if (!isObj(e) || !Array.isArray(e.tags)) continue;
    for (const tag of e.tags) {
      if (typeof tag !== 'string') continue;
      for (const prefix of INSTANCE_PREFIXES) {
        if (tag.startsWith(prefix) && tag.length > prefix.length) ids.add(tag.slice(prefix.length));
      }
    }
  }
  return [...ids].sort();
}

function inspectLedger(file, anchorFile) {
  const out = {
    exists: false, readable: false, chainOk: false, badTail: false, entries: 0, lastSeq: 0,
    instanceIds: [], types: {}, problemCount: 0,
    raw: null, events: null,
    anchorChecked: false, anchorOk: null, anchorProblems: [], anchor: null,
  };
  try { out.exists = fs.existsSync(file); } catch { out.exists = false; }
  if (!out.exists) {
    if (nonEmpty(anchorFile)) {
      out.anchorChecked = true;
      out.anchorOk = false;
      let anchorExists = false;
      try { anchorExists = fs.existsSync(anchorFile); } catch { anchorExists = false; }
      out.anchorProblems = [anchorExists ? 'anchor-mismatch' : 'anchor-missing'];
    }
    return out;
  }
  try { out.raw = fs.readFileSync(file, 'utf8'); } catch { out.raw = null; }
  try { out.events = readEvents(file); out.readable = true; } catch { out.events = null; out.readable = false; }
  try {
    const ledger = openLedger({ file });
    const chain = ledger.verifyChain();
    out.chainOk = chain.ok === true;
    out.entries = Number.isInteger(chain.entries) ? chain.entries : 0;
    out.problemCount = Array.isArray(chain.problems) ? chain.problems.length : 0;
    const tail = ledger.tail();
    out.badTail = tail.partial === true;
    out.lastSeq = Number.isInteger(tail.seq) ? tail.seq : 0;
  } catch {
    out.chainOk = false;
    out.badTail = false;
  }
  if (Array.isArray(out.events)) {
    out.instanceIds = instanceIdsOf(out.events);
    out.types = countTypes(out.events);
  }
  if (nonEmpty(anchorFile)) {
    out.anchorChecked = true;
    try {
      const verified = verifyLedger({ ledgerFile: file, anchorFile });
      const anchor = isObj(verified.anchor) ? verified.anchor : null;
      out.anchor = anchor;
      const codes = [];
      for (const p of Array.isArray(verified.problems) ? verified.problems : []) {
        if (isObj(p) && typeof p.code === 'string' && !codes.includes(p.code)) codes.push(p.code);
      }
      if (anchor === null || anchor.exists !== true) {
        out.anchorOk = false;
        if (!codes.includes('anchor-missing')) codes.push('anchor-missing');
      } else if (anchor.unreadable === true) {
        out.anchorOk = false;
        if (!codes.includes('anchor-unreadable')) codes.push('anchor-unreadable');
      } else {
        out.anchorOk = verified.ok === true && codes.length === 0;
      }
      out.anchorProblems = codes;
    } catch {
      out.anchorOk = false;
      out.anchorProblems = ['anchor-check-failed'];
    }
  }
  return out;
}

function compareEvents(backupEvents, currentEvents) {
  const prefixOf = (a, b) => {
    if (a.length > b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      const x = a[i]; const y = b[i];
      if (!isObj(x) || !isObj(y)) return false;
      if (x.seq !== y.seq || x.id !== y.id || x.self_hash !== y.self_hash) return false;
    }
    return true;
  };
  if (prefixOf(backupEvents, currentEvents)) {
    return backupEvents.length === currentEvents.length ? 'equal' : 'backup-ancestor';
  }
  if (prefixOf(currentEvents, backupEvents)) return 'current-ancestor';
  return 'fork';
}

function analyzeIdentity(curIds, bakIds, expected) {
  const cur = Array.isArray(curIds) ? curIds : [];
  const bak = Array.isArray(bakIds) ? bakIds : [];
  const base = { expected: nonEmpty(expected) ? expected : null, current: cur, backup: bak };
  // 任一份账出现多个实例号（混杂）都不能确认；必须两边各唯一且相符。
  if (cur.length > 1 || bak.length > 1) return { ...base, confirmed: false, mismatch: true, mixed: true };
  if (cur.length === 0 || bak.length === 0) {
    const present = cur.length === 1 ? cur[0] : bak.length === 1 ? bak[0] : null;
    if (base.expected !== null && present !== null && present !== base.expected) return { ...base, confirmed: false, mismatch: true, mixed: false };
    return { ...base, confirmed: false, mismatch: false, mixed: false };
  }
  if (cur[0] !== bak[0]) return { ...base, confirmed: false, mismatch: true, mixed: false };
  if (base.expected !== null && cur[0] !== base.expected) return { ...base, confirmed: false, mismatch: true, mixed: false };
  return { ...base, confirmed: true, mismatch: false, mixed: false };
}

/** 用产品实际投递语义（pairDeliveries / deliveryRecoveryReport）核对候选账本的投递终局。
 * 只返回计数：unknown=终局未知或非终局结果；incomplete=有意图/尝试但缺终局；conflict=重复/孤儿结果、
 * 引用断裂或更正链顺序不清。任一非零都不得 switchEligible。 */
function deliverySafety(events) {
  const out = { unknown: 0, incomplete: 0, conflict: 0, intentUnconfirmed: 0 };
  const list = Array.isArray(events) ? events : [];
  let pairs;
  try { pairs = pairDeliveries(list); } catch { out.unknown += 1; return out; }

  const rawCounts = (type) => {
    const map = new Map();
    for (const e of list) {
      if (!isObj(e) || e.type !== type || typeof e.id !== 'string' || e.id === '') continue;
      map.set(e.id, (map.get(e.id) || 0) + 1);
    }
    return map;
  };
  const pairedIds = (pick) => {
    const set = new Set();
    for (const p of pairs) {
      for (const x of pick(p)) if (isObj(x) && typeof x.id === 'string' && x.id !== '') set.add(x.id);
    }
    return set;
  };
  const checkRaw = (type, ids) => {
    for (const [id, n] of rawCounts(type)) {
      if (n > 1 || !ids.has(id)) out.conflict += 1;
    }
  };
  checkRaw('delivery-attempt', pairedIds((p) => [p.attempt]));
  checkRaw('delivery-result', pairedIds((p) => [p.result]));
  checkRaw('delivery-corrected', pairedIds((p) => p.corrected || []));

  for (const p of pairs) {
    const noteOnly = isObj(p.intent) && isOwnerNote(p.intent)
      && p.attempt === null && p.result === null && (p.corrected || []).length === 0;
    if (noteOnly) continue; // 产品便利贴契约：明确非投递用途，不计入未完成投递
    const intentTags = isObj(p.intent) && Array.isArray(p.intent.tags) ? p.intent.tags : [];
    const dkRootRegistration = intentTags.includes('dk:v1') && intentTags.includes('dk-root')
      && p.attempt === null && p.result === null && (p.corrected || []).length === 0;
    if (dkRootRegistration) continue;
    const corrected = Array.isArray(p.corrected) ? p.corrected : [];
    if (corrected.length > 0) {
      if (!isObj(p.result)) out.conflict += 1;
      else {
        const ids = corrected.map((c) => c.id);
        if (new Set(ids).size !== ids.length) out.conflict += 1;
        const times = corrected.map((c) => Date.parse(c.ts));
        for (let i = 0; i < corrected.length; i += 1) {
          const c = corrected[i];
          if (!Array.isArray(c.refs) || !c.refs.includes(p.result.id)) out.conflict += 1;
          if (!Number.isFinite(times[i])) out.conflict += 1;
          if (i > 0 && Number.isFinite(times[i]) && times[i] === times[i - 1]) out.conflict += 1;
        }
      }
    }
    // pairDeliveries 的最终结果：最后一条更正（按 ts）> result > attempt(delivery_unknown) > null。
    if (p.outcome === null || p.outcome === undefined) out.incomplete += 1;
    else if (!KNOWN_TERMINAL_OUTCOMES.has(p.outcome)) out.unknown += 1;
    else if (p.status === 'unknown') out.unknown += 1;
  }

  // 孤立/非规范 id 的 speech-intent：产品配对识别不到，又不是明确便利贴 → 用途无法确认，保守拒绝。
  const pairedIntentIds = new Set();
  for (const p of pairs) if (isObj(p.intent) && typeof p.intent.id === 'string' && p.intent.id !== '') pairedIntentIds.add(p.intent.id);
  const intentIdCounts = new Map();
  for (const e of list) {
    if (!isObj(e) || e.type !== 'speech-intent') continue;
    const id = typeof e.id === 'string' ? e.id : '';
    if (id !== '') intentIdCounts.set(id, (intentIdCounts.get(id) || 0) + 1);
    if (id !== '' && pairedIntentIds.has(id)) continue;
    if (isOwnerNote(e)) continue;
    out.intentUnconfirmed += 1;
  }
  for (const n of intentIdCounts.values()) if (n > 1) out.conflict += 1;

  let dkReport = null;
  try { dkReport = deliveryRecoveryReport(list); } catch { dkReport = null; }
  if (!dkReport || dkReport.ok !== true) out.unknown += 1;
  else {
    for (const root of dkReport.roots || []) {
      if (!Number.isInteger(root.total) || root.total < 1) { out.conflict += 1; continue; }
      for (const seg of root.segments || []) {
        if (seg.attempted === true) {
          if (seg.outcome === null || !KNOWN_TERMINAL_OUTCOMES.has(seg.outcome)) out.unknown += 1;
        } else if (root.cancelled !== true) {
          out.incomplete += 1;
        }
      }
    }
  }
  return out;
}

function publicView(v, withAnchor) {
  const out = {
    exists: v.exists, readable: v.readable, chainOk: v.chainOk, badTail: v.badTail,
    entries: v.entries, lastSeq: v.lastSeq, instanceIds: [...v.instanceIds], types: { ...v.types },
  };
  if (withAnchor) {
    out.anchorChecked = v.anchorChecked;
    out.anchorOk = v.anchorOk;
    out.anchorProblems = [...v.anchorProblems];
  }
  return out;
}

/** 离线只读恢复预检入口。见文件头注释；永不抛，永不写。 */
export function preflightRecovery(input) {
  try {
    if (!isObj(input)) return badArgs();
    const { currentFile, backupFile, expectedInstanceId, anchorFile } = input;
    if (!nonEmpty(currentFile) || !nonEmpty(backupFile)) return badArgs();
    if (expectedInstanceId !== undefined && expectedInstanceId !== null && typeof expectedInstanceId !== 'string') return badArgs();
    if (anchorFile !== undefined && anchorFile !== null && typeof anchorFile !== 'string') return badArgs();

    const cur = inspectLedger(currentFile, anchorFile);
    const bak = inspectLedger(backupFile, null);

    const curBaseHealthy = cur.exists && cur.readable && cur.chainOk && !cur.badTail && cur.anchorOk !== false;
    const bakUsable = bak.exists && bak.readable && bak.chainOk && !bak.badTail && bak.entries > 0;
    const identity = analyzeIdentity(cur.instanceIds, bak.instanceIds, expectedInstanceId);

    const resetCount = (cur.types['reset-started'] || 0) + (cur.types['reset-completed'] || 0)
      + (bak.types['reset-started'] || 0) + (bak.types['reset-completed'] || 0);
    const resetPresent = resetCount > 0;

    let relation = 'unknown';
    let afterEvents = null;
    if (cur.readable && cur.chainOk && bakUsable) {
      relation = compareEvents(bak.events, cur.events);
      if (relation === 'backup-ancestor' || relation === 'equal') afterEvents = cur.events.slice(bak.entries);
    } else if (bakUsable && typeof cur.raw === 'string' && typeof bak.raw === 'string'
      && bak.raw.length > 0 && cur.raw.startsWith(bak.raw) && bak.raw.endsWith('\n')) {
      relation = 'backup-prefix-raw';
    }

    let lostEvents = null;
    let backupExtraEvents = null;
    if (relation === 'backup-ancestor') {
      lostEvents = cur.readable && cur.chainOk ? cur.entries - bak.entries : null;
      backupExtraEvents = 0;
    } else if (relation === 'equal') {
      lostEvents = 0; backupExtraEvents = 0;
    } else if (relation === 'current-ancestor') {
      lostEvents = 0; backupExtraEvents = bak.entries - cur.entries;
    }
    const lossKnown = lostEvents !== null;
    let eventsAfterBackup = null;
    if (Array.isArray(afterEvents)) eventsAfterBackup = afterEvents.length;

    const refusals = [];
    const add = (code, extra) => {
      if (refusals.some((r) => r.code === code)) return;
      refusals.push({ code, ...(extra || {}) });
    };

    if (!cur.exists) add('current-missing');
    else {
      if (!cur.readable) add('current-unreadable');
      if (cur.badTail) add('bad-tail');
      if (!cur.chainOk) add('current-chain-invalid');
    }
    // 显式给出锚点时，缺失、不可读或与原账不匹配都不得放行（即使备份恰好覆盖锚点）。
    if (cur.anchorChecked && cur.anchorOk !== true) {
      if (cur.anchorProblems.includes('anchor-missing')) add('anchor-missing');
      else if (cur.anchorProblems.includes('anchor-unreadable') || cur.anchorProblems.includes('anchor-check-failed')) add('anchor-unreadable');
      else add('anchor-mismatch', { problems: [...cur.anchorProblems] });
    }
    if (!bak.exists) add('backup-missing');
    else {
      if (!bak.readable) add('backup-unreadable');
      if (bak.badTail) add('backup-bad-tail');
      if (!bak.chainOk) add('backup-chain-invalid');
      if (bak.entries === 0) add('backup-empty');
    }
    if (identity.mixed) add('instance-mixed');
    if (identity.mismatch) add('instance-mismatch');
    if (!identity.confirmed && !identity.mismatch) add('instance-unconfirmed');
    if (relation === 'fork') add('fork');
    if (resetPresent) add('reset', { events: resetCount });

    let delivery = { unknown: 0, incomplete: 0, conflict: 0, intentUnconfirmed: 0 };
    if (bakUsable) {
      delivery = deliverySafety(bak.events);
      if (delivery.unknown > 0) add('delivery-unconfirmed', { events: delivery.unknown });
      if (delivery.incomplete > 0) add('delivery-incomplete', { events: delivery.incomplete });
      if (delivery.conflict > 0) add('delivery-conflict', { events: delivery.conflict });
      if (delivery.intentUnconfirmed > 0) add('intent-unconfirmed', { events: delivery.intentUnconfirmed });
    }

    if (Array.isArray(afterEvents)) {
      const deletionCount = afterEvents.filter((e) => isObj(e) && DELETE_SET.has(e.type)).length;
      const deliveryCount = afterEvents.filter((e) => isObj(e) && DELIVERY_SET.has(e.type)).length;
      const resetAfter = afterEvents.filter((e) => isObj(e) && RESET_SET.has(e.type)).length;
      if (deletionCount > 0) add('stale-after-deletion', { events: deletionCount });
      if (deliveryCount > 0) add('delivery-after-backup', { events: deliveryCount });
      if (resetAfter > 0) add('reset-after-backup', { events: resetAfter });
    }

    let backupCoversAnchor = null;
    const anchor = cur.anchor;
    if (cur.anchorChecked && isObj(anchor) && anchor.exists === true && !anchor.unreadable
      && Number.isInteger(anchor.seq) && anchor.seq >= 1) {
      if (bakUsable && Array.isArray(bak.events)) {
        const at = bak.events[anchor.seq - 1];
        backupCoversAnchor = isObj(at) && at.seq === anchor.seq && at.self_hash === anchor.root_hash;
      } else {
        backupCoversAnchor = false;
      }
      if (backupCoversAnchor === false) add('backup-predates-anchor');
    }

    if (relation === 'unknown') add('continuity-unconfirmed');
    if (afterEvents === null && relation !== 'current-ancestor') add('deletion-delivery-unconfirmed');
    if (!lossKnown) add('loss-unknown');

    const recoveryPoint = {
      verifiable: lossKnown && (relation === 'backup-ancestor' || relation === 'equal' || relation === 'current-ancestor'),
      relation,
      lossKnown,
      lostEvents,
      backupExtraEvents,
      eventsAfterBackup,
      anchor: {
        checked: cur.anchorChecked,
        ok: cur.anchorOk,
        problems: [...cur.anchorProblems],
        backupCoversAnchor,
      },
    };

    const backupAheadUsable = curBaseHealthy && bakUsable && relation === 'current-ancestor'
      && identity.confirmed && !identity.mismatch
      && !resetPresent && delivery.unknown === 0 && delivery.incomplete === 0 && delivery.conflict === 0 && delivery.intentUnconfirmed === 0;

    let verdict;
    if (curBaseHealthy) {
      // 原账链健康且备份没有核验为「严格领先」时，优先从原账重建，不切换。
      verdict = backupAheadUsable && recoveryPoint.verifiable ? 'recovery-point-verifiable' : 'healthy-original';
    } else if (!bakUsable || identity.mismatch) {
      verdict = 'backup-invalid';
    } else if (!identity.confirmed) {
      verdict = 'unknown-loss';
    } else if (recoveryPoint.verifiable && relation !== 'equal') {
      verdict = 'recovery-point-verifiable';
    } else {
      verdict = 'unknown-loss';
    }

    const switchEligible = verdict === 'recovery-point-verifiable' && refusals.length === 0;

    return {
      ok: true,
      readOnly: true,
      verdict,
      switchEligible,
      preferRebuildOriginal: verdict === 'healthy-original',
      refusals,
      current: publicView(cur, true),
      backup: publicView(bak, false),
      recoveryPoint,
    };
  } catch {
    return { ok: false, why: 'preflight-failed', readOnly: true, verdict: 'unknown-loss', switchEligible: false };
  }
}
