/**
 * 第 8 层 · 换房交接运行时（胶水）：herhome 真换房（store.swap）前后调用，把 rotation / rotationpair / roomcarry /
 * residentlife / profilegate / ledgersplit 在真实换房路径上接起来。
 * 不改账本本体、不改 ensureTalkSession 的返回形状；产物全部是 <root>/rooms 与 <root>/derived 下的派生理账（可从账本/入参重建）。
 * 永不抛：任何一步坏输入/坏文件只记 warning，不影响换房本身。可注入输入全部走 opts.rotation（见各函数注释）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { rotationAction, hysteresisState, selectL0, selectHeat, rebuildVerdict, rotationRecord, BUDGET } from './rotation.js';
import { naturalBoundary, rotationSuggestion, rotationEvent, failClosedVerdict } from './rotationpair.js';
import { roomSwapCarryPlan } from './roomcarry.js';
import { closeVerdict, evictResident, l2Placeholder } from './residentlife.js';
import { makeCompressRecord, compressVerdict, applyCompress, rollbackProfile, isCompressEvent } from './profilegate.js';
import { makeRawTurn, makeDerivedNote, applyTombstone, costEntry, savingOrder } from './ledgersplit.js';
import { estimateTokens } from './injectbudget.js';
import { readEvents } from './ledgerread.js';
import { memoryView } from './epochview.js';
import { openItems } from './relation.js';
import { makeContinuityPacket, continuityRelPath } from './rotationprompt.js';
import { openLedger } from './ledger.js';
import { buildRoomDebug } from './roomstate.js';

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isRatio = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
const sha256Of = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

/** 换房派生日志文件（系统侧，不是她的账本）：<root>/rooms/rotation-events.jsonl。 */
export function rotationEventsFile(root) { return path.join(root, 'rooms', 'rotation-events.jsonl'); }

function ensureDir(dir) { try { fs.mkdirSync(dir, { recursive: true }); return true; } catch { return false; } }
function appendJsonLines(file, rows) {
  try {
    if (!Array.isArray(rows) || rows.length === 0) return true;
    if (!ensureDir(path.dirname(file))) return false;
    fs.appendFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    return true;
  } catch { return false; }
}
function writeAtomic(file, text) {
  let tmp = null;
  try {
    if (!ensureDir(path.dirname(file))) return false;
    tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch { try { if (tmp) fs.unlinkSync(tmp); } catch { /* 忽略 */ } return false; }
}
function readJsonSafe(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
/** 账本事件：rotation.events 若给了数组就用它（合成/测试/调用方已读）；否则读真实 ledgerFile（若有），再回落 <root>/ledger/events.jsonl；坏账本不生成携带包。 */
function ledgerEventsOf(root, rotation, ledgerFile) {
  try { if (Array.isArray(rotation.events)) return rotation.events; } catch { /* 忽略 */ }
  const files = [];
  if (isStr(ledgerFile)) files.push(ledgerFile);
  files.push(path.join(root, 'ledger', 'events.jsonl'));
  for (const file of files) {
    if (fs.existsSync(file)) return readEvents(file);
  }
  return [];
}
function scopeIdOf(aud) {
  try {
    if (!isObj(aud)) return null;
    if (aud.kind === 'public' || aud.kind === 'owner') return aud.kind;
    if ((aud.kind === 'group' || aud.kind === 'person' || aud.kind === 'private') && isStr(aud.id)) return `${aud.kind}:${aud.id}`;
  } catch { /* 坏项 */ }
  return null;
}
function speakerOf(src) {
  try {
    if (!isObj(src) || !isStr(src.kind)) return null;
    return isStr(src.person_id) ? `${src.kind}:${src.person_id}` : src.kind;
  } catch { return null; }
}
/** 墓碑：type==='deleted' 的事件 refs 指到的 id。与 writeSplitViews 的删除语义同源（core-238）。 */
function deletedIdsOf(events) {
  const deleted = new Set();
  for (const e of events) {
    try { if (isObj(e) && e.type === 'deleted' && Array.isArray(e.refs)) for (const r of e.refs) if (typeof r === 'string') deleted.add(r); } catch { /* 坏项跳过 */ }
  }
  return deleted;
}

/** 可注入写盘：rotation.io.writeAtomic(file, text) 仅供测试注入故障；缺省走本模块 writeAtomic。 */
function writerOf(rotation) {
  try {
    if (isObj(rotation) && isObj(rotation.io) && typeof rotation.io.writeAtomic === 'function') {
      const io = rotation.io;
      return (file, text) => io.writeAtomic(file, text);
    }
  } catch { /* 坏注入走默认 */ }
  return writeAtomic;
}

/** 体温层数据源：账本里她说过的话 + 主人说过的话（source.kind==='her'|'owner' 的 utterance 原文），只映射字段，不改写、不摘要。
 *  who 区分说话人（'her' → 你，'owner' → 他），让换会话后能成对接上刚才的对话。
 *  已删除（deleted.refs 墓碑）的自述原文不进体温层、不进预算与 bodyTurns（core-238）。 */
function heatTurnsOf(events) {
  const deleted = deletedIdsOf(events);
  const out = [];
  for (const e of events) {
    try {
      if (!isObj(e) || !isObj(e.source) || e.type !== 'utterance') continue;
      const who = e.source.kind;
      if (who !== 'her' && who !== 'owner') continue;
      if (typeof e.id === 'string' && deleted.has(e.id)) continue;
      out.push({
        id: typeof e.id === 'string' ? e.id : null,
        who,
        text: typeof e.body === 'string' ? e.body : '',
        tainted: e.taint === 'untrusted',
        fidelity: typeof e.fidelity === 'string' ? e.fidelity : 'original',
        late: Array.isArray(e.tags) && e.tags.includes('late'),
      });
    } catch { /* 坏项跳过 */ }
  }
  return out.slice(-16);
}

function carryRefs(events) {
  const open = new Set(openItems(events).promises.map((p) => p.id));
  const closed = new Set(events.filter((e) => e.source?.kind === 'her' && e.type === 'utterance' && Array.isArray(e.tags) && e.tags.includes('promise') && !open.has(e.id)).map((e) => e.id));
  return { ids: new Set(events.map((e) => e.id)), closed };
}
function permitsCarry(id, { allowed, revision, deleted }) {
  const raw = typeof id === 'string' ? id : '';
  const ref = typeof id === 'string' ? id.replace(/^(?:style|dialogue):/, '') : id;
  const isDialogue = raw.startsWith('dialogue:');
  return !deleted.has(ref) && (isDialogue || !allowed.closed.has(ref)) && (revision === null || allowed.ids.has(ref));
}

/** 真实换房运行时默认输入：读取上一次常驻层/派生笔记/成本与账本里的承诺、风格样本；显式 config.rotation 可覆盖。永不抛。 */
export function rotationInputsFromRoot(root, opts = {}) {
  const out = {};
  try {
    if (!isStr(root)) return out;
    const { visible: events, revision, deleted } = memoryView(ledgerEventsOf(root, opts, opts.ledgerFile));
    const allowed = carryRefs(events);
    const permits = (id) => permitsCarry(id, { allowed, revision, deleted });
    const kept = (() => { const j = readJsonSafe(path.join(root, 'rooms', 'residents.json')); return isObj(j) && Array.isArray(j.kept) ? j.kept : []; })();
    const pool = [], l0 = [], seenText = new Set();
    const l0Kinds = new Set(['promise', 'relationship', 'time-anchor', 'dialogue', 'style']);
    for (const it of kept) {
      try {
        if (!isObj(it) || !isStr(it.text)) continue;
        const id = isStr(it.id) ? it.id : null;
        if (!permits(id)) continue;
        if (isStr(it.layer)) pool.push({ id, layer: it.layer, tokens: typeof it.tokens === 'number' && Number.isFinite(it.tokens) ? it.tokens : estimateTokens(it.text), text: it.text, status: 'active' });
        if (l0Kinds.has(it.layer) && !seenText.has(it.text)) { l0.push({ id, kind: it.layer, text: it.text }); seenText.add(it.text); }
      } catch { /* 坏项跳过 */ }
    }
    const readLines = (file) => {
      try {
        if (!fs.existsSync(file)) return [];
        return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => isObj(x));
      } catch { return []; }
    };
    const notes = readLines(path.join(root, 'derived', 'room-split', 'derived-notes.jsonl')).filter((n) => permits(n.derived_from));
    if (notes.length > 0) out.derivedNotes = notes;
    const costs = readLines(path.join(root, 'derived', 'room-split', 'costs.jsonl'));
    if (costs.length > 0) out.costs = costs;
    // 账本里的承诺、刚才的对话与风格样本（只读；最近几条，不推断）
    if (Array.isArray(events)) {
      const promises = [], styles = [], dialogueTurns = [];
      for (const e of events) {
        try {
          if (!isObj(e) || e.type !== 'utterance' || !isObj(e.source)) continue;
          const kind = e.source.kind;
          if (kind !== 'her' && kind !== 'owner') continue;
          if (typeof e.id === 'string' && deleted.has(e.id)) continue;
          if (typeof e.body !== 'string' || e.body.trim() === '') continue;
          if (e.fidelity === 'summary') continue;
          const tags = Array.isArray(e.tags) ? e.tags : [];
          if (tags.includes('late') || tags.includes('sticker')) continue;
          if (kind === 'her' && allowed.closed.has(e.id)) continue;
          dialogueTurns.push({ id: isStr(e.id) ? e.id : null, who: kind, text: e.body.slice(0, 80) });
          if (kind !== 'her') continue;
          if ((tags.includes('promise') || tags.includes('agreement')) && !allowed.closed.has(e.id) && !seenText.has(e.body)) {
            promises.push({ id: isStr(e.id) ? e.id : null, kind: 'promise', text: e.body.slice(0, 300) });
            seenText.add(e.body);
          }
          if (!allowed.closed.has(e.id)) styles.push({ id: isStr(e.id) ? 'style:' + e.id : null, kind: 'style', text: e.body.slice(0, 200) });
        } catch { /* 坏项跳过 */ }
      }
      const recentDialogue = dialogueTurns.slice(-4);
      const recentPromises = promises.slice(-3);
      const recentStyles = styles.slice(-3);
      const dialogueItems = [];
      if (recentDialogue.length > 0) {
        const lastId = recentDialogue[recentDialogue.length - 1].id;
        const text = '刚才在聊：' + recentDialogue.map((t) => `${t.who === 'owner' ? '他' : '你'}：${t.text}`).join('／');
        dialogueItems.push({ id: lastId ? 'dialogue:' + lastId : null, kind: 'dialogue', text });
      }
      for (const it of [...recentPromises, ...dialogueItems, ...recentStyles]) {
        if (!seenText.has(it.text) || !l0.some((x) => x.text === it.text)) { l0.push(it); seenText.add(it.text); }
      }
      if (pool.length === 0) {
        for (const it of l0) pool.push({ id: it.id, layer: it.kind, tokens: estimateTokens(it.text), text: it.text, status: 'active' });
      }
    }
    if (l0.length > 0) out.l0Items = l0;
    if (pool.length > 0) out.residentPool = pool;
  } catch { /* 读取失败按无输入 */ }
  return out;
}
function appendLedgerRotationEvent(ctx, ev) {
  try {
    if (!isObj(ctx) || !isStr(ctx.ledgerFile) || !isObj(ev) || !isStr(ev.phase)) return false;
    const phase = ev.phase;
    if (!['started', 'completed', 'failed'].includes(phase)) return false;
    const ts = isStr(ctx.now) ? ctx.now : new Date().toISOString();
    const body = `[rotation] phase=${phase} trigger=${ctx.trigger} old=${ctx.fromSessionId} new=${ctx.toSessionId} epoch=${ctx.epoch}`.slice(0, 400);
    const event = {
      seq: null, id: `rotation:${phase}:${ctx.toSessionId}:${String(ctx.epoch)}`, turn_id: 'rotation', type: `rotation-${phase}`, action: 'do',
      ts, recorded_at: ts, body, body_hash: null, refs: [ctx.fromSessionId, ctx.toSessionId],
      tags: ['rotation', `phase:${phase}`, `trigger:${ctx.trigger}`], fidelity: 'summary',
      source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [],
      prev_hash: null, self_hash: null,
    };
    openLedger({ file: ctx.ledgerFile }).append(event);
    return true;
  } catch { return false; }
}
/**
 * 换房开始（store.swap 之前调用）：算策略/携带包/体温层/常驻层整理/预算，写 rotation-started 事件到系统日志。
 * input: { root, rows, scope, fromSessionId, toSessionId, epoch, now, ledgerFile, rotation }（ledgerFile 缺省读 <root>/ledger/events.jsonl）。
 * rotation（全部可选，可注入）：
 *   events 已读账本事件 | ratio(0..1) | turns | failure:true | manual:'owner' | boundary:{closing,questionAnswered,noPendingActions}
 *   suggestion:{refs,reason}（她的建议换房） | maxHeatTurns(2..4) | heatTurns | l0Items | l0Limit | residentPool | earlierCount
 *   carry:{persons,blindJudged,compressRun} | derivedNotes | costs | profileCompress:{record,next} | profileRollback:true
 *   io:{writeAtomic(file,text)} 仅供测试注入派生产物写盘故障（缺省走真实 writeAtomic）
 * 返回 ctx（ok:false 时 finishRoomRotation 为 no-op）；永不抛、不阻断换房。
 */
export function beginRoomRotation(input) {
  const ctx = { ok: false, warnings: [] };
  try {
    const i = isObj(input) ? input : {};
    const { root, rows, scope, fromSessionId: from, toSessionId: to, epoch } = i;
    if (!isStr(root) || !Array.isArray(rows) || !isStr(scope) || !isStr(from) || !isStr(to) || from === to) return ctx;
    if (!((typeof epoch === 'number' && Number.isFinite(epoch)) || isStr(epoch))) return ctx;
    const rotation = isObj(i.rotation) ? i.rotation : {};
    const ledgerFile = isStr(i.ledgerFile) ? i.ledgerFile : (isStr(rotation.ledgerFile) ? rotation.ledgerFile : null);
    const now = isStr(i.now) ? i.now : new Date().toISOString();
    const { revision, deleted, current: events, visible } = memoryView(ledgerEventsOf(root, rotation, ledgerFile));
    const allowed = carryRefs(visible);
    const permits = (item) => permitsCarry(item?.id, { allowed, revision, deleted });

    // roomcarry：roomtx.planSwap 计划 + 成长/关系/盲测/漂移闸汇聚的携带包（纯函数；失败不改换房结果）
    const carryInput = { rows, scope, fromSessionId: from, toSessionId: to, epoch, now, events: visible };
    if (isObj(rotation.carry)) carryInput.opts = rotation.carry;
    const carryPlan = roomSwapCarryPlan(carryInput);

    // rotationpair：自然边界 / 她的建议 / 缺信息 fail-closed
    const boundary = naturalBoundary(isObj(rotation.boundary) ? rotation.boundary : null);
    let suggestion = null;
    try { if (rotation.suggestion !== undefined) suggestion = rotationSuggestion(rotation.suggestion); } catch { suggestion = null; }
    const herSuggest = !!(suggestion && suggestion.ok === true && suggestion.valid === true);
    const manual = rotation.manual === 'owner' ? 'owner' : herSuggest ? 'her-suggest' : undefined;
    // 边界信息缺失/坏输入（ok:false, missing:null）同样按缺信息处理 → fail-closed continue-old（不把“没判定”当“齐全”）
    const failClosed = failClosedVerdict({ missing: boundary.ok === true && Array.isArray(boundary.missing) ? boundary.missing : ['boundary'] });

    // rotation：滞回（上次 armed 落 rooms/rotation-state.json）+ 触发判定（只有给了实测 ratio 才判水位；恢复性换房不因判定被阻断）
    let ratioOk = false, ratio;
    try { ratio = rotation.ratio; ratioOk = isRatio(ratio); } catch { ratioOk = false; }
    let hyst = null, action = null, pendingRotationState = null;
    if (ratioOk) {
      const stateFile = path.join(root, 'rooms', 'rotation-state.json');
      const prev = readJsonSafe(stateFile);
      const previousArmed = isObj(prev) && typeof prev.armed === 'boolean' ? prev.armed : true;
      hyst = hysteresisState({ ratio, previousArmed });
      // 滞回状态先只算不写：store.swap 成功后才由 finishRoomRotation 落盘；失败不消耗 armed（core-238）。
      if (hyst.ok) pendingRotationState = { file: stateFile, text: JSON.stringify({ armed: hyst.armed, ratio }) };
      let turns = 0;
      try { const t = rotation.turns; if (typeof t === 'number' && Number.isFinite(t) && t >= 0) turns = t; } catch { turns = 0; }
      action = rotationAction({
        ratio, turns, naturalBoundary: boundary.ok === true && boundary.boundary === 'natural', manual,
        failure: rotation.failure === true, hysteresisArmed: previousArmed,
      });
    }
    let trigger = 'session-lost';
    if (manual === 'owner') trigger = 'manual-owner';
    else if (manual === 'her-suggest') trigger = 'her-suggest';
    if (action && action.ok === true && (action.action === 'rotate' || action.action === 'suggest') && isStr(action.reason)) trigger = action.reason;
    const boundaryBasis = boundary.boundary;

    // rotation.selectHeat：账本里她说过的话（原文、taint、fidelity、late）→ 体温层
    let turnsIn = heatTurnsOf(visible);
    try { if (Array.isArray(rotation.heatTurns)) turnsIn = rotation.heatTurns; } catch { /* 用账本推导 */ }
    const heat = selectHeat({ turns: turnsIn.filter(permits), maxTurns: rotation.maxHeatTurns });
    const heatLines = heat.ok === true && Array.isArray(heat.lines) ? heat.lines : [];
    const heatHoles = heat.ok === true ? heat.holes : 0;
    const heatSkippedLate = heat.ok === true ? heat.skippedLate : 0;
    const l1Tokens = heatLines.reduce((n, l) => n + estimateTokens(l.text), 0);

    // rotation.selectL0：常驻条目（可注入 l0Items）按优先级整项裁 ≤1.5k
    let l0In = [];
    try { if (Array.isArray(rotation.l0Items)) l0In = rotation.l0Items; } catch { l0In = []; }
    const l0 = selectL0({ items: l0In.filter(permits), limit: rotation.l0Limit });
    const l0Tokens = l0.ok === true ? l0.tokens : 0;

    // residentlife：常驻层生命周期——关闭项剔出、其余按 L0 内部分层淘汰（降级为指针，不静默丢）
    let pool = [];
    try { if (Array.isArray(rotation.residentPool)) pool = rotation.residentPool; } catch { pool = []; }
    const closed = [], active = [], textById = new Map();
    for (const it of pool) {
      try {
        if (!isObj(it) || !permits(it)) continue;
        const cv = closeVerdict(it);
        if (cv.ok !== true) continue;
        const id = typeof it.id === 'string' ? it.id : null;
        if (id !== null && !textById.has(id)) textById.set(id, typeof it.text === 'string' ? it.text : null);
        if (cv.closed === true) { closed.push({ id, reason: cv.reason }); continue; }
        active.push(it);
      } catch { /* 坏项跳过 */ }
    }
    const l0Limit = typeof rotation.l0Limit === 'number' && Number.isFinite(rotation.l0Limit) && rotation.l0Limit >= 0 ? rotation.l0Limit : BUDGET.l0Max;
    const ev = evictResident(active, l0Limit);
    let residents = null;
    if (ev.ok === true) {
      const kept = ev.kept.map((k) => ({ id: k.id, layer: k.layer, tokens: k.tokens, text: textById.get(k.id) ?? null }));
      let earlierCount = ev.evicted.length;
      try { if (Number.isInteger(rotation.earlierCount) && rotation.earlierCount >= 0) earlierCount = rotation.earlierCount; } catch { /* 用淘汰数 */ }
      const ph = l2Placeholder({ earlierCount });
      residents = {
        kept, evicted: ev.evicted, closed, anchorsOverLimit: ev.anchorsOverLimit, silentDrop: ev.silentDrop,
        placeholder: { text: ph.ok === true ? ph.text : null, count: ph.ok === true ? ph.count : 0 },
      };
    }

    // rotation.rebuildVerdict + rotationRecord：重建预算判定与换房记录（数字全部来自上面实际选出的内容）
    const budget = rebuildVerdict({ l0Tokens, l1Tokens, l2Tokens: 0 });
    const made = rotationRecord({
      rotationReason: trigger, assembledTokens: budget.ok === true ? budget.totalTokens : 0, l0Tokens, l1Tokens,
      bodyTurns: heatLines.length, holes: heatHoles, overLimit: budget.ok === true ? !budget.withinLimit : true,
    });

    // 决策摘要随 rotation-completed 的 evaluation 落盘（可观察：触发判定/边界/她的建议是否有效/缺信息 fail-closed 结论）
    const evaluation = {
      action: action && action.ok === true ? { action: action.action, reason: action.reason, drain: action.drain } : null,
      boundary: { boundary: boundary.boundary, missing: boundary.missing },
      suggestion: suggestion && suggestion.ok === true ? { valid: suggestion.valid, reason: suggestion.reason } : null,
      failClosed: failClosed && failClosed.ok === true ? { action: failClosed.action, canProvision: failClosed.canProvision } : null,
    };

    Object.assign(ctx, {
      ok: true, root, scope, fromSessionId: from, toSessionId: to, epoch, now, trigger, boundaryBasis, rotation, events, evaluation, ledgerFile, memoryRevision: revision, deleted,
      pendingRotationState,
      carryPlan, decision: { action, hysteresis: hyst, suggestion, failClosed, manual },
      heat: { ok: heat.ok === true, lines: heatLines, holes: heatHoles, skippedLate: heatSkippedLate, tokens: l1Tokens },
      l0: { ok: l0.ok === true, kept: l0.ok === true ? l0.kept.length : 0, dropped: l0.ok === true ? l0.dropped.length : 0, tokens: l0Tokens, items: l0.ok === true ? l0.kept : [] },
      residents, budget, record: made.ok === true ? made.record : null,
    });
    const started = rotationEvent({
      phase: 'started', trigger, boundaryBasis, snapshotRefs: [], oldSession: from, newSession: to, epoch, evaluation: null,
    });
    if (started.ok === true) {
      if (!appendJsonLines(rotationEventsFile(root), [started.event])) ctx.warnings.push('rotation-started-write-failed');
      if (ctx.ledgerFile !== null && !appendLedgerRotationEvent(ctx, started.event)) ctx.warnings.push('rotation-ledger-write-failed');
    } else ctx.warnings.push('rotation-started-invalid');
  } catch { ctx.ok = false; }
  return ctx;
}

/** 压缩画像缓存（rooms/profile-cache.json，有损缓存不是人格事实）：只认 cache-compress；accepted 才替换 active，旧版进 history。
 *  写盘失败不谎报成功：applied / rolledBack 置 false，带 writeFailed:true；收尾按 writeFailed 记 warning（core-238）。 */
export function applyProfileCache(root, rotation) {
  let compress, rollback;
  try { compress = rotation.profileCompress; rollback = rotation.profileRollback === true; } catch { return null; }
  if (compress === undefined && rollback !== true) return null;
  const write = writerOf(rotation);
  const stateFile = path.join(root, 'rooms', 'profile-cache.json');
  const cur = readJsonSafe(stateFile);
  const state = isObj(cur) && Array.isArray(cur.history) && (cur.active === null || isObj(cur.active)) ? { active: cur.active, history: cur.history } : { active: null, history: [] };
  if (rollback === true) {
    const rb = rollbackProfile(state);
    if (rb.ok === true && rb.rolledBack === true && !write(stateFile, JSON.stringify(rb.state))) {
      return { ok: false, rolledBack: false, writeFailed: true, reason: 'profile-cache-write-failed' };
    }
    return { ok: rb.ok === true, rolledBack: rb.rolledBack === true, reason: rb.reason ?? null };
  }
  if (!isObj(compress)) return { ok: false, reason: 'bad-compress' };
  let record, next;
  try { record = compress.record; next = compress.next; } catch { return { ok: false, reason: 'bad-compress' }; }
  const made = makeCompressRecord(record);
  if (made.ok !== true) return { ok: false, reason: made.reason };
  const verdict = compressVerdict(made.record);
  const applied = applyCompress(state, next, verdict);
  const isCompress = isCompressEvent(made.record);
  if (applied.ok === true && applied.applied === true && !write(stateFile, JSON.stringify(applied.state))) {
    return { ok: false, decision: verdict.decision, applied: false, isCompress, writeFailed: true, reason: 'profile-cache-write-failed' };
  }
  return { ok: applied.ok === true, decision: verdict.decision, applied: applied.ok === true ? applied.applied === true : false, isCompress };
}

/** 账本拆层视图（<root>/derived/room-split/）：账本事件 → 账本外 raw-turn log（带 tombstone 语义）；可选派生笔记/成本账本。 */
function writeSplitViews(root, ctx) {
  const dir = path.join(root, 'derived', 'room-split');
  const events = Array.isArray(ctx.events) ? ctx.events : [];
  const deleted = ctx.deleted ?? deletedIdsOf(events);
  const lines = [];
  for (const e of events) {
    try {
      if (!isObj(e)) continue;
      const made = makeRawTurn({
        turn_id: e.turn_id, scope_id: scopeIdOf(e.audience), speaker: speakerOf(e.source), channel: 'ledger', ts: e.ts,
        content_hash: isStr(e.body_hash) ? e.body_hash : sha256Of(typeof e.body === 'string' ? e.body : ''),
        content: typeof e.body === 'string' ? e.body : '',
      });
      if (made.ok !== true) continue;
      let raw = made.raw;
      if ((typeof e.id === 'string' && deleted.has(e.id)) || raw.content === '') {
        const t = applyTombstone(raw);
        if (t.ok === true) raw = t.record;
      }
      lines.push(raw);
    } catch { /* 单条坏事件跳过 */ }
  }
  if (!writeAtomic(path.join(dir, 'raw-turns.jsonl'), lines.map((r) => JSON.stringify(r)).join('\n') + (lines.length ? '\n' : ''))) ctx.warnings.push('split-raw-write-failed');
  let rotation; try { rotation = ctx.rotation; } catch { rotation = null; }
  if (isObj(rotation)) {
    const write = writerOf(rotation);
    try {
      if (Array.isArray(rotation.derivedNotes) || ctx.memoryRevision !== null) {
        const notes = [];
        const view = memoryView(events);
        const allowed = carryRefs(view.visible);
        for (const n of rotation.derivedNotes ?? []) {
          if (!permitsCarry(n?.derived_from, { allowed, revision: ctx.memoryRevision, deleted: ctx.deleted ?? view.deleted })) continue;
          const m = makeDerivedNote(n);
          if (m.ok === true) notes.push(m.note);
        }
        if (!write(path.join(dir, 'derived-notes.jsonl'), notes.map((n) => JSON.stringify(n)).join('\n') + (notes.length ? '\n' : ''))) ctx.warnings.push('split-notes-failed');
      }
    } catch { ctx.warnings.push('split-notes-failed'); }
    try {
      if (Array.isArray(rotation.costs)) {
        const entries = [];
        for (const c of rotation.costs) { const m = costEntry(c); if (m.ok === true) entries.push(m.entry); }
        if (!write(path.join(dir, 'costs.jsonl'), entries.map((c) => JSON.stringify(c)).join('\n') + (entries.length ? '\n' : ''))) ctx.warnings.push('split-costs-failed');
        if (!write(path.join(dir, 'cost-order.json'), JSON.stringify({ order: savingOrder() }))) ctx.warnings.push('split-costs-failed');
      }
    } catch { ctx.warnings.push('split-costs-failed'); }
  }
}

/**
 * 换房收尾（store.swap 之后调用）：成功写 rotation-completed + 携带包快照 + 常驻层整理 + 拆层视图 + 压缩画像缓存 + rotation 记录；
 * 失败写 rotation-failed（不写完成产物）。永不抛、不改变换房结果。outcome: { ok:true } | { ok:false, why }。
 */
export function finishRoomRotation(ctx, outcome = {}) {
  try {
    if (!isObj(ctx) || ctx.ok !== true) return { ok: false };
    const root = ctx.root;
    const success = isObj(outcome) && outcome.ok === true;
    const refs = [];
    if (success) {
      const cp = ctx.carryPlan;
      let packetMade = null;
      if (isObj(cp) && cp.ok === true && isObj(cp.carryover)) {
        const rel = `rooms/carryover/${encodeURIComponent(ctx.toSessionId)}.json`;
        if (writeAtomic(path.join(root, rel), JSON.stringify(cp.carryover, null, 2))) refs.push(rel);
        else ctx.warnings.push('carryover-write-failed');
      }
      if (isObj(ctx.residents)) { if (!writeAtomic(path.join(root, 'rooms', 'residents.json'), JSON.stringify(ctx.residents))) ctx.warnings.push('residents-write-failed'); }
      // 换房记忆接续：给新会话写一次性携带包（时间锚/L0/常驻/体温层/关系近况），由 perch:continuity 注入首轮并在轮末消费。
      try {
        const packet = makeContinuityPacket({
          fromSessionId: ctx.fromSessionId, toSessionId: ctx.toSessionId, epoch: ctx.epoch,
          createdAt: ctx.now, trigger: ctx.trigger, memoryRevision: ctx.memoryRevision,
          carryover: isObj(cp) && cp.ok === true ? cp.carryover : null,
          heat: isObj(ctx.heat) && Array.isArray(ctx.heat.lines) ? ctx.heat.lines : [],
          l0: isObj(ctx.l0) && Array.isArray(ctx.l0.items) ? ctx.l0.items : [],
          residents: ctx.residents,
        });
        const rel = continuityRelPath(ctx.toSessionId);
        if (packet !== null && rel !== null) {
          if (writeAtomic(path.join(root, rel), JSON.stringify(packet, null, 2))) packetMade = packet; else ctx.warnings.push('continuity-write-failed');
        } else ctx.warnings.push('continuity-write-failed');
      } catch { ctx.warnings.push('continuity-write-failed'); }
      // 滞回状态只在换房真正成功后落盘（core-238）：swap 失败走下面的 failed 分支，不消耗 armed、不写此文件。
      if (isObj(ctx.pendingRotationState)) {
        if (!writeAtomic(ctx.pendingRotationState.file, ctx.pendingRotationState.text)) ctx.warnings.push('rotation-state-write-failed');
      }
      try {
        const dbg = buildRoomDebug({ rotationReason: ctx.trigger, memoryBundle: packetMade });
        if (dbg && dbg.ok === true) {
          const relDbg = path.join('rooms', 'debug', encodeURIComponent(String(ctx.toSessionId)) + '.json');
          if (!writeAtomic(path.join(root, relDbg), JSON.stringify(dbg.record))) ctx.warnings.push('room-debug-write-failed');
        }
      } catch { /* 调试摘要失败不影响换房 */ }
      writeSplitViews(root, ctx);
      try {
        const profile = applyProfileCache(root, ctx.rotation);
        if (isObj(profile) && profile.writeFailed === true) ctx.warnings.push('profile-cache-write-failed');
      } catch { ctx.warnings.push('profile-cache-failed'); }
    }
    const ev = rotationEvent({
      phase: success ? 'completed' : 'failed', trigger: ctx.trigger, boundaryBasis: ctx.boundaryBasis, snapshotRefs: refs,
      oldSession: ctx.fromSessionId, newSession: ctx.toSessionId, epoch: ctx.epoch, evaluation: isObj(ctx.evaluation) ? ctx.evaluation : null,
    });
    if (ev.ok === true) {
      if (!appendJsonLines(rotationEventsFile(root), [ev.event])) ctx.warnings.push('rotation-event-write-failed');
      if (ctx.ledgerFile && !appendLedgerRotationEvent(ctx, ev.event)) ctx.warnings.push('rotation-ledger-write-failed');
    } else ctx.warnings.push('rotation-event-invalid');
    // 完成事件之后再写 rotation 成本/体量记录（只在换房成功时）
    if (success && isObj(ctx.record)) { if (!appendJsonLines(rotationEventsFile(root), [ctx.record])) ctx.warnings.push('rotation-record-write-failed'); }
    return { ok: true, success };
  } catch { return { ok: false }; }
}
