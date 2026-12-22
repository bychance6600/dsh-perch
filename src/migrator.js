/**
 * 第 9 层 · 旧账 → 新版迁移器（按 2026-12-21 定稿口径重写）。
 * 旧账只读不改；新账另写到 <newRoot>/ledger/events.jsonl；确定性逐条转换、不调用模型；
 * 先预览 + 本机自检，过关才切换；切换前可退回，新版写入后只前滚。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { makeEvent } from './event.js';
import { openLedger } from './ledger.js';
import { withLedgerAppendLock } from './ledgerlock.js';
import { readEvents } from './snapshot.js';
import { pathsFor } from './home.js';
import { spacePreflight, snapshotDigest, sourceUnchanged } from './migpreflight.js';
import { cleanupStaleMigrateTemps } from './ledgerimport.js';
import { STATE_FILE, readPhase, writePhase, acquireMigrationLock, releaseMigrationLock, canRollback, rollbackMarkerOf } from './migrationstate.js';
import { buildLegacyView, legacyViewFile, legacyWorldbookEntries, readLegacyReferenceInputs, writeLegacyView } from './legacyview.js';
import { deriveNameState, LEGACY_NAME_TYPE_TAG, LEGACY_NAME_VALUE_PREFIX, LEGACY_NAME_SOURCE_PREFIX } from './names.js';

export const MIGRATION_VERSION = 'migrator-v2:2026-12-21';
export const LEGACY_TYPES = Object.freeze([
  'utterance', 'heard', 'voice', 'revise', 'refusal', 'reunion', 'narration', 'openq', 'openq-close',
  'ask', 'grant_offer', 'answer', 'grant', 'absence', 'seed', 'named', 'diary', 'dream', 'test', 'reflect',
]);
const LEGACY_TYPE_SET = new Set(LEGACY_TYPES);
const TZ_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_BAD_PREVIEW = 80;
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isStr = (v) => typeof v === 'string';
const nonEmpty = (v) => isStr(v) && v.trim() !== '';
const sha256 = (text) => createHash('sha256').update(String(text), 'utf8').digest('hex');

function isoAt(now) {
  try {
    const d = now instanceof Date ? now : new Date(now);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  } catch { /* 忽略 */ }
  return new Date().toISOString();
}

export function migrationPaths({ root, oldRoot, newRoot } = {}) {
  const nr = nonEmpty(newRoot) ? path.resolve(newRoot) : nonEmpty(root) ? path.resolve(root) : '';
  const or = nonEmpty(oldRoot) ? path.resolve(oldRoot) : nr;
  if (nr === '') return null;
  const p = pathsFor(nr);
  const migrationDir = path.join(nr, 'migration');
  return {
    root: path.resolve(root || nr), oldRoot: or, newRoot: nr,
    sourceFile: path.join(or, 'events.jsonl'), targetFile: p.events,
    stateFile: path.join(path.dirname(p.events), STATE_FILE),
    migrationDir, reportFile: path.join(migrationDir, 'report.json'),
    extrasFile: path.join(migrationDir, 'legacy-extras.jsonl'),
    legacyViewFile: legacyViewFile(nr), configFile: p.config,
    diaryDir: path.join(or, 'diary'), worldbookFile: path.join(or, 'worldbook.json'),
  };
}

/** 读旧账：逐行解析，坏 JSON / 非对象 / 没编号 / 重复编号都进 badLines，绝不静默跳过。 */
export function parseLegacyLines(rawText) {
  if (!isStr(rawText)) return { events: [], badLines: [] };
  const events = [], badLines = [], seen = new Set();
  rawText.split('\n').forEach((raw, i) => {
    const text = raw.trim();
    if (text === '') return;
    const line = i + 1;
    const preview = text.slice(0, MAX_BAD_PREVIEW);
    let o;
    try { o = JSON.parse(text); } catch { badLines.push({ line, why: 'bad-json', preview }); return; }
    if (!isObj(o)) { badLines.push({ line, why: 'bad-old', preview }); return; }
    if (!nonEmpty(o.id)) { badLines.push({ line, why: 'bad-id', preview }); return; }
    if (seen.has(o.id)) { badLines.push({ line, why: 'duplicate-id', preview }); return; }
    seen.add(o.id);
    events.push({ ...o, __line: line, __preview: preview });
  });
  return { events, badLines };
}

function ownerIdsFrom(events, extra = []) {
  const ids = new Set();
  for (const x of Array.isArray(extra) ? extra : []) if (nonEmpty(x)) ids.add(x.trim());
  for (const o of Array.isArray(events) ? events : []) {
    if (!isObj(o)) continue;
    if (o.origin === 'owner' && nonEmpty(o.person)) ids.add(o.person.trim());
  }
  return ids;
}

/** 新版可见范围换算（只收不放）：公开→公开；私聊陌生人→person；私聊主人/她回主人→owner；缺 visibility 默认 owner。 */
export function mappedAudience(oldEvent, ownerIds = new Set()) {
  const o = isObj(oldEvent) ? oldEvent : {};
  if (o.type === 'voice') return { kind: 'public', id: null };
  if (o.visibility === 'public') return { kind: 'public', id: null };
  if (o.visibility === 'private') {
    const person = nonEmpty(o.person) ? o.person.trim() : '';
    if (o.origin === 'guest' && person !== '') return { kind: 'person', id: person };
    if (o.origin === 'self' && person !== '' && !ownerIds.has(person)) return { kind: 'person', id: person };
    if (person !== '' && !ownerIds.has(person) && o.origin !== 'owner') return { kind: 'person', id: person };
    return { kind: 'owner', id: null };
  }
  return { kind: 'owner', id: null };
}

function mappedSource(o) {
  switch (o.type) {
    case 'heard':
      if (o.origin === 'owner') return { kind: 'owner', person_id: null };
      if (o.origin === 'guest' && nonEmpty(o.person)) return { kind: 'other', person_id: o.person.trim() };
      return { kind: 'world', person_id: null };
    case 'voice': return { kind: 'other', person_id: null };
    case 'answer': case 'grant': return { kind: 'owner', person_id: null };
    case 'openq-close': case 'absence': case 'seed': case 'named': case 'diary': case 'dream': case 'test':
      return { kind: 'system', person_id: null };
    case 'reflect': return o.source === 'tool' ? { kind: 'her', person_id: null } : { kind: 'system', person_id: null };
    default: return { kind: 'her', person_id: null };
  }
}

function baseTags(o) {
  const tags = [];
  if (Array.isArray(o.tags)) for (const t of o.tags) if (isStr(t) && t !== '') tags.push(t);
  return tags;
}
function addTag(tags, t) { if (isStr(t) && t !== '' && !tags.includes(t)) tags.push(t); }

/** 旧事件里新账装不下的结构：放进迁移留底（extras），不进账本。 */
export function retainedExtrasOf(o) {
  const newKeys = new Set(['id', 'ts', 'type', 'text', 'refs', 'tags']);
  const extras = {};
  for (const k of Object.keys(o)) {
    if (newKeys.has(k) || k.startsWith('__')) continue;
    extras[k] = o[k];
  }
  if (o.type === 'revise' && o.verdict !== undefined) extras.verdict = o.verdict;
  return extras;
}

/** 确定性转换单条旧事件 → { ok:true, event, kind:'migrated'|'meta' } 或 { ok:false, why }。 */
export function convertOldEvent(o, { at, ownerIds = new Set() } = {}) {
  try {
    if (!isObj(o)) return { ok: false, why: 'bad-old' };
    if (!nonEmpty(o.id)) return { ok: false, why: 'bad-id' };
    if (!nonEmpty(o.type)) return { ok: false, why: 'bad-old' };
    if (o.type === 'meta') return { ok: true, kind: 'meta' };
    if (!LEGACY_TYPE_SET.has(o.type)) return { ok: false, why: 'unknown-type' };
    if (!isStr(o.ts) || !TZ_SUFFIX.test(o.ts) || Number.isNaN(Date.parse(o.ts))) return { ok: false, why: 'bad-ts' };
    const flags = Array.isArray(o.flags) ? o.flags.filter((x) => isStr(x)) : [];
    const scrubbed = flags.includes('scrubbed') && (o.text === '' || o.text === undefined);
    if (!scrubbed && (!isStr(o.text) || o.text === '')) return { ok: false, why: 'bad-body' };
    const body = scrubbed ? '（旧账已脱敏）' : o.text;
    const refs = [];
    if (Array.isArray(o.refs)) for (const r of o.refs) if (isStr(r) && r !== '' && !refs.includes(r)) refs.push(r);
    const tags = baseTags(o);
    if (scrubbed) addTag(tags, 'scrubbed');
    addTag(tags, 'old-account');
    addTag(tags, `old-type:${o.type}`);
    let type = 'think', action = 'think';
    const source = mappedSource(o);
    const audience = mappedAudience(o, ownerIds);
    switch (o.type) {
      case 'utterance': type = 'utterance'; action = 'say'; break;
      case 'heard': type = 'see'; action = 'see'; break;
      case 'voice': type = 'see'; action = 'see'; break;
      case 'revise':
        type = 'revise'; action = 'think';
        if (o.verdict === 'refuted' || o.verdict === 'refined' || o.verdict === 'confirmed') addTag(tags, o.verdict);
        break;
      case 'refusal': type = 'refusal'; action = 'think'; break;
      case 'reunion': type = 'reunion'; action = 'think'; break;
      case 'narration': type = 'think'; action = 'think'; addTag(tags, 'self-statement'); break;
      case 'openq': type = 'think'; action = 'think'; addTag(tags, 'question'); break;
      case 'openq-close': {
        type = 'think'; action = 'think';
        const how = typeof o.how === 'string' ? o.how.trim() : '';
        const resolved = how === 'resolved' || how === 'concluded';
        addTag(tags, resolved ? 'question-answered' : 'question-dropped');
        if (refs.length === 0 && nonEmpty(o.openqId)) refs.push(o.openqId.trim());
        break;
      }
      case 'ask': type = 'utterance'; action = 'say'; break;
      case 'grant_offer': type = 'utterance'; action = 'say'; break;
      case 'answer': type = 'see'; action = 'see'; break;
      case 'grant': type = 'see'; action = 'see'; break;
      case 'absence': type = 'think'; action = 'think'; break;
      case 'seed': type = 'think'; action = 'think'; break;
      case 'named': {
        type = 'think'; action = 'think';
        addTag(tags, LEGACY_NAME_TYPE_TAG);
        const ns = isObj(o.named) ? o.named : {};
        const rawName = nonEmpty(ns.name) ? ns.name : (nonEmpty(o.name) ? o.name : String(o.text || '').trim());
        const name = rawName.trim().replace(/\s+/g, '').slice(0, 8);
        if (name) addTag(tags, `${LEGACY_NAME_VALUE_PREFIX}${name}`);
        const nameSource = nonEmpty(ns.source) ? ns.source : (nonEmpty(o.source) ? o.source : '');
        if (nameSource === 'owner' || nameSource === 'self') addTag(tags, `${LEGACY_NAME_SOURCE_PREFIX}${nameSource}`);
        break;
      }
      case 'diary': case 'dream': case 'test': case 'reflect':
        type = 'think'; action = 'think';
        break;
      default: return { ok: false, why: 'unknown-type' };
    }
    const event = makeEvent({
      id: o.id, turn_id: `legacy:${o.id}`, type, ts: o.ts, recorded_at: at,
      body, refs, tags, fidelity: scrubbed ? 'summary' : 'original', source, audience, action, inferred: false,
    }, { now: () => new Date(at) });
    if (o.taint === 'untrusted' || o.influence === 'untrusted') {
      event.taint = 'untrusted';
      event.taint_refs = Array.isArray(o.taint_refs) && o.taint_refs.every(isStr) && o.taint_refs.length > 0 ? [...o.taint_refs] : [o.id];
    }
    return { ok: true, kind: 'migrated', event, bodyCompare: scrubbed ? null : body };
  } catch { return { ok: false, why: 'bad-event' }; }
}

function readDiaryEvents(oldRoot, fsImpl, at) {
  const dir = path.join(oldRoot, 'diary');
  const out = [];
  let names = [];
  try { if (fsImpl.existsSync(dir)) names = fsImpl.readdirSync(dir); } catch { names = []; }
  for (const name of names.map(String).sort()) {
    const m = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(name);
    if (!m) continue;
    const date = m[1];
    let text = '';
    try { text = fsImpl.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    if (typeof text !== 'string' || text.trim() === '') continue;
    const id = `ev-legacy-diary-${date}`;
    const ts = `${date}T12:00:00.000Z`;
    try {
      const event = makeEvent({
        id, turn_id: `legacy:diary:${date}`, type: 'think', action: 'think', ts, recorded_at: at,
        body: text, refs: [], tags: ['diary', 'old-account', 'old-type:diary-file'], fidelity: 'original',
        source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false,
      }, { now: () => new Date(at) });
      out.push({ date, file: name, hash: sha256(text), event });
    } catch { /* skip bad diary file */ }
  }
  return out;
}

function worldbookEvents(entries, at) {
  const out = [];
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    const id = `ev-legacy-worldbook-${i + 1}`;
    let ts = at;
    if (Number.isFinite(e.at) && e.at > 0) { const d = new Date(e.at); if (!Number.isNaN(d.getTime())) ts = d.toISOString(); }
    const tags = ['old-account', 'old-type:worldbook', 'knowledge'];
    for (const k of e.keys || []) if (nonEmpty(k)) addTag(tags, `worldbook-key:${String(k).trim().slice(0, 40)}`);
    try {
      const event = makeEvent({
        id, turn_id: `legacy:worldbook:${i + 1}`, type: 'see', action: 'see', ts, recorded_at: at,
        body: e.text, refs: [], tags, fidelity: 'original',
        source: { kind: 'world', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false,
      }, { now: () => new Date(at) });
      out.push({ index: i + 1, hash: sha256(e.text), event });
    } catch { /* skip bad entry */ }
  }
  return out;
}

function readOldConfig(oldRoot, fsImpl) {
  try {
    const file = path.join(oldRoot, 'config.json');
    if (!fsImpl.existsSync(file)) return null;
    const o = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    return isObj(o) ? o : null;
  } catch { return null; }
}

function planData({ oldRoot, fsImpl, at, ownerIdExtra }) {
  const sourceFile = path.join(oldRoot, 'events.jsonl');
  let rawText = null;
  try { rawText = fsImpl.readFileSync(sourceFile, 'utf8'); } catch { rawText = null; }
  if (!isStr(rawText)) return { ok: false, why: 'no-legacy-ledger' };
  const parsed = parseLegacyLines(rawText);
  const oldCfg = readOldConfig(oldRoot, fsImpl);
  const cfgOwner = oldCfg && isObj(oldCfg.channels) && isObj(oldCfg.channels.qq) && nonEmpty(oldCfg.channels.qq.ownerId) ? [oldCfg.channels.qq.ownerId] : [];
  const ownerIds = ownerIdsFrom(parsed.events, [...cfgOwner, ...(Array.isArray(ownerIdExtra) ? ownerIdExtra : [])]);
  const badLines = [...parsed.badLines];
  const unknownTypes = new Map();
  const convertedOld = [], extras = [];
  let skippedMeta = 0;
  for (const o of parsed.events) {
    const line = o.__line;
    const conv = convertOldEvent(o, { at, ownerIds });
    if (conv.ok && conv.kind === 'meta') { skippedMeta += 1; continue; }
    if (!conv.ok) {
      if (conv.why === 'unknown-type') {
        const k = String(o.type ?? '(none)');
        if (!unknownTypes.has(k)) unknownTypes.set(k, []);
        unknownTypes.get(k).push(line);
      } else {
        badLines.push({ line, why: conv.why, preview: o.__preview || '' });
      }
      continue;
    }
    convertedOld.push({ line, old: o, event: conv.event, bodyCompare: conv.bodyCompare });
    const extra = retainedExtrasOf(o);
    if (Object.keys(extra).length > 0) extras.push({ line, id: o.id, oldType: o.type, extras: extra });
  }
  badLines.sort((a, b) => a.line - b.line);
  const unknownTypeEvents = [...unknownTypes.values()].reduce((n, arr) => n + arr.length, 0);
  const refsInput = readLegacyReferenceInputs({ oldRoot, oldEvents: parsed.events, fsImpl });
  const diary = readDiaryEvents(oldRoot, fsImpl, at);
  const wb = legacyWorldbookEntries(refsInput.worldbook);
  const worldbook = worldbookEvents(wb.enabled, at);
  const allConverted = [...convertedOld.map((x) => x.event), ...diary.map((x) => x.event), ...worldbook.map((x) => x.event)];
  const ids = new Set();
  const duplicateIds = [];
  for (const e of allConverted) { if (ids.has(e.id)) duplicateIds.push(e.id); else ids.add(e.id); }
  // 旧账视角：按新账事件派生 legacyNames（旧 named 记录为主）；不用旧快照名字
  let legacyNames = [];
  try {
    const convertedForNames = [...convertedOld.map((x) => x.event), ...diary.map((x) => x.event), ...worldbook.map((x) => x.event)];
    legacyNames = deriveNameState(convertedForNames).legacyNames;
  } catch { legacyNames = []; }
  const legacyView = buildLegacyView({
    snapshot: refsInput.snapshot, people: refsInput.people, notes: refsInput.notes,
    oldEvents: parsed.events, identityDocs: refsInput.identityDocs, legacyNames,
    now: new Date(at),
  });
  if (refsInput.snapshot && isObj(refsInput.snapshot.model) && isObj(refsInput.snapshot.model.name)) { /* 旧快照名字不搬运，也不读 */ }
  const missingRefs = [];
  let eventRefs = 0; const externalRefs = { bilibili: 0, inbound: 0, other: 0 };
  for (const e of allConverted) for (const r of e.refs) {
    if (/^ev_/.test(r)) { eventRefs += 1; if (!ids.has(r)) missingRefs.push({ id: e.id, ref: r }); }
    else if (/^BV[0-9A-Za-z]+$/.test(r)) externalRefs.bilibili += 1;
    else if (/^inbound:/.test(r)) externalRefs.inbound += 1;
    else externalRefs.other += 1;
  }
  let bodiesMatch = true, bodyMismatches = [];
  for (const c of convertedOld) {
    if (c.bodyCompare === null) continue;
    if (sha256(c.event.body) !== sha256(c.bodyCompare)) { bodiesMatch = false; bodyMismatches.push(c.old.id); }
  }
  const deterministicHash = sha256(JSON.stringify(allConverted));
  // audience 检查（逐条独立核对，只收不放）
  const accessMismatches = [];
  for (const c of convertedOld) {
    const want = mappedAudience(c.old, ownerIds);
    const got = c.event.audience;
    if (!isObj(got) || got.kind !== want.kind || (got.id ?? null) !== (want.id ?? null)) accessMismatches.push(c.old.id);
  }
  const oldDerivedLeak = convertedOld.some((c) => c.event.type === 'judgment');
  const diaryOk = diary.every((d) => sha256(d.event.body) === d.hash);
  const worldbookOk = worldbook.every((w, i) => sha256(w.event.body) === sha256(wb.enabled[i].text));
  const counts = {
    sourceTotal: parsed.events.length + parsed.badLines.length,
    validEvents: parsed.events.length,
    migratedOld: convertedOld.length,
    skippedMeta,
    badLines: badLines.length,
    unavailableTypes: unknownTypes.size,
    unknownTypeEvents,
    diaryFiles: diary.length,
    worldbookEnabled: worldbook.length,
    worldbookDisabled: wb.disabled.length,
    migratedTotal: allConverted.length,
    retainedExtras: extras.length,
    eventRefs, externalRefs: { ...externalRefs },
  };
  const equation = counts.migratedOld + counts.skippedMeta + counts.badLines + counts.unknownTypeEvents === counts.sourceTotal;
  const selfCheck = {
    pass: false,
    checks: {
      countsBalance: equation,
      idsUnique: duplicateIds.length === 0,
      refsResolved: missingRefs.length === 0,
      bodiesMatch,
      audienceOnlyShrunk: accessMismatches.length === 0,
      noLegacyDerived: !oldDerivedLeak,
      diaryMatch: diaryOk,
      worldbookMatch: worldbookOk,
    },
    missingRefs: missingRefs.slice(0, 20), bodyMismatches: bodyMismatches.slice(0, 20), accessMismatches: accessMismatches.slice(0, 20),
    duplicateIds: duplicateIds.slice(0, 20),
  };
  selfCheck.pass = Object.values(selfCheck.checks).every(Boolean);
  return {
    ok: true, at, sourceFile, rawText, sourceDigest: snapshotDigest(rawText), ownerIds,
    parsed, badLines, unknownTypes: [...unknownTypes.entries()].map(([type, lines]) => ({ type, count: lines.length, lines: lines.slice(0, 20) })),
    convertedOld, diary, worldbook, allConverted, extras, legacyView, legacyNames,
    counts, selfCheck, deterministicHash, missingRefs, oldConfig: oldCfg,
  };
}

function isDiscardSetConfirmed(badLines, discardBadLines) {
  const set = new Set((Array.isArray(discardBadLines) ? discardBadLines : []).filter((n) => Number.isInteger(n) && n > 0));
  const unconfirmed = badLines.filter((b) => !set.has(b.line));
  const ignored = [...set].filter((n) => !badLines.some((b) => b.line === n));
  return { confirmed: badLines.length >= 0 && unconfirmed.length === 0, unconfirmed, ignored };
}

/** 纯预览 / 计划：不写盘。返回完整自检、坏行清单与是否可切换。 */
export function planMigration({ root, oldRoot, newRoot, now = new Date(), discardBadLines = [], fsImpl = fs, ownerIdExtra = [] } = {}) {
  const paths = migrationPaths({ root, oldRoot, newRoot });
  if (!paths) return { ok: false, why: 'bad-args' };
  const at = isoAt(now);
  const a = planData({ oldRoot: paths.oldRoot, fsImpl, at, ownerIdExtra });
  if (!a.ok) return a;
  const b = planData({ oldRoot: paths.oldRoot, fsImpl, at, ownerIdExtra });
  const deterministic = b.ok && b.deterministicHash === a.deterministicHash;
  a.selfCheck.checks.deterministic = deterministic;
  a.selfCheck.pass = Object.values(a.selfCheck.checks).every(Boolean);
  const disc = isDiscardSetConfirmed(a.badLines, discardBadLines);
  let targetBytes = 0;
  try { if (fsImpl.existsSync(paths.targetFile)) targetBytes = Number(fsImpl.statSync(paths.targetFile).size) || 0; } catch { targetBytes = 1; }
  const targetBlocked = targetBytes > 0;
  const ready = a.selfCheck.pass && a.unknownTypes.length === 0 && disc.confirmed && !targetBlocked;
  return {
    ok: true, ready, at, paths,
    counts: a.counts, badLines: a.badLines, unknownTypes: a.unknownTypes,
    discarded: a.badLines.filter((b) => new Set(discardBadLines).has(b.line)).map((b) => b.line),
    unconfirmedBadLines: disc.unconfirmed.map((b) => b.line),
    ignoredDiscardLines: disc.ignored,
    selfCheck: a.selfCheck, legacyViewCounts: a.legacyView.counts,
    targetExists: targetBlocked,
    // 供 apply 内部复用；公开 preview 会裁掉
    _data: a,
  };
}

function publicPreviewOf(plan) {
  if (!plan || plan.ok !== true) return plan;
  const out = {
    ok: true, ready: plan.ready === true, counts: plan.counts, badLines: plan.badLines, unknownTypes: plan.unknownTypes,
    unconfirmedBadLines: plan.unconfirmedBadLines, ignoredDiscardLines: plan.ignoredDiscardLines,
    selfCheck: plan.selfCheck, legacyViewCounts: plan.legacyViewCounts, targetExists: plan.targetExists === true,
  };
  return out;
}

const EMPTY_MIGRATION_COUNTS = Object.freeze({
  sourceTotal: 0, validEvents: 0, migratedOld: 0, skippedMeta: 0, badLines: 0, unavailableTypes: 0,
  unknownTypeEvents: 0, diaryFiles: 0, worldbookEnabled: 0, worldbookDisabled: 0, migratedTotal: 0,
  retainedExtras: 0, eventRefs: 0, externalRefs: Object.freeze({ bilibili: 0, inbound: 0, other: 0 }),
});

/** 只读预览入口（供路由 GET / 预览）。没有旧账文件（events.jsonl 不存在）不是错误：返回空状态（sourceExists:false, emptyLegacy:true）。 */
export function previewMigration(opts = {}) {
  const p = planMigration(opts);
  const fsImpl = opts.fsImpl || fs;
  if (!p.ok) {
    if (p.why !== 'no-legacy-ledger') return p;
    const paths = migrationPaths(opts);
    if (!paths) return p;
    let sourceExists = true;
    try { sourceExists = fsImpl.existsSync(paths.sourceFile) === true; } catch { sourceExists = true; }
    if (!sourceExists) {
      const st = readPhase(paths.stateFile, fsImpl);
      const info = rollbackInfo(paths, fsImpl);
      let targetExists = false;
      try { targetExists = fsImpl.existsSync(paths.targetFile) === true && (Number(fsImpl.statSync(paths.targetFile).size) || 0) > 0; } catch { targetExists = false; }
      return {
        ok: true, ready: false, emptyLegacy: true, sourceExists: false, migrated: false, targetExists,
        counts: { ...EMPTY_MIGRATION_COUNTS, externalRefs: { ...EMPTY_MIGRATION_COUNTS.externalRefs } },
        badLines: [], unknownTypes: [], unconfirmedBadLines: [], ignoredDiscardLines: [],
        selfCheck: { pass: false, checks: {}, skipped: true, reason: 'no-legacy-ledger' }, legacyViewCounts: {},
        phase: st.ok ? st.phase : 'failed', ...info,
      };
    }
    return p;
  }
  const st = readPhase(p.paths.stateFile, fsImpl);
  const info = rollbackInfo(p.paths, fsImpl);
  let sourceExists = false;
  try { sourceExists = fsImpl.existsSync(p.paths.sourceFile) === true; } catch { sourceExists = false; }
  let migrated = false;
  try { migrated = st.ok && st.phase === 'verified' && fsImpl.existsSync(p.paths.targetFile) === true; } catch { migrated = false; }
  return { ...publicPreviewOf(p), phase: st.ok ? st.phase : 'failed', migrated, sourceExists, ...info };
}

function rollbackInfo(paths, fsImpl) {
  try {
    const st = readPhase(paths.stateFile, fsImpl);
    if (!st.ok) return { canRollback: false, phase: 'failed' };
    const gate = canRollback(st.raw);
    let targetCount = null;
    try { if (fsImpl.existsSync(paths.targetFile)) targetCount = readEvents(paths.targetFile).length; } catch { targetCount = null; }
    let written = null;
    try { const m = JSON.parse(fsImpl.readFileSync(paths.reportFile, 'utf8')); written = Number.isInteger(m?.counts?.migratedTotal) ? m.counts.migratedTotal : null; } catch { written = null; }
    const unchanged = targetCount !== null && written !== null && targetCount === written && fsImpl.existsSync(undoPath(paths)) && !fsImpl.existsSync(rollbackMarkerOf(paths.stateFile));
    return { canRollback: gate.ok === true && unchanged, phase: st.phase, targetCount, written };
  } catch { return { canRollback: false, phase: null }; }
}

function stripLegacyConfigSecrets(cfg) {
  let dropped = 0;
  try {
    if (isObj(cfg) && isObj(cfg.channels) && isObj(cfg.channels.qq) && Object.prototype.hasOwnProperty.call(cfg.channels.qq, 'accessToken')) {
      if (nonEmpty(cfg.channels.qq.accessToken)) dropped += 1;
      delete cfg.channels.qq.accessToken;
    }
  } catch { /* 忽略 */ }
  return dropped;
}

function migrateLegacyConfig({ oldRoot, newRoot, oldConfig, fsImpl = fs }) {
  const result = { ok: true, migrated: [], secrets: 0, unknownCount: 0, skipped: true, strippedPlaintextSecrets: 0 };
  try {
    let cfg = oldConfig;
    if (!isObj(cfg)) {
      const file = path.join(oldRoot, 'config.json');
      if (!fsImpl.existsSync(file)) return result;
      cfg = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    }
    if (!isObj(cfg)) return { ...result, ok: false, why: 'bad-config' };
    const patch = {};
    if (Number.isInteger(cfg.wakesPerDay) && cfg.wakesPerDay >= 0 && cfg.wakesPerDay <= 4) { patch['day.wakesPerDay'] = cfg.wakesPerDay; result.migrated.push('wakesPerDay'); }
    if (Array.isArray(cfg.window) && cfg.window.length === 2 && cfg.window.every((x) => isStr(x) && /^([01]\d|2[0-3]):[0-5]\d$/.test(x))) {
      patch['day.windowStart'] = cfg.window[0]; patch['day.windowEnd'] = cfg.window[1]; result.migrated.push('window');
    }
    const qq = isObj(cfg.channels) && isObj(cfg.channels.qq) ? cfg.channels.qq : {};
    // QQ 桥配置归宿主插件 config.qq 管理，不写进设置；旧令牌不搬明文，只计数。
    if (nonEmpty(qq.wsUrl) && /^wss?:\/\/\S+$/.test(qq.wsUrl)) result.qqBridgeNotMigrated = true;
    if (nonEmpty(qq.accessToken)) result.secrets = 1; // 凭据不搬明文，只计数
    result.unknownCount = Object.keys(cfg).filter((k) => !['wakesPerDay', 'window', 'channels'].includes(k)).length;
    const file = path.join(newRoot, 'config.json');
    const existing = fsImpl.existsSync(file) ? JSON.parse(fsImpl.readFileSync(file, 'utf8')) : {};
    if (!isObj(existing)) return { ...result, ok: false, why: 'bad-config' };
    result.strippedPlaintextSecrets = stripLegacyConfigSecrets(existing);
    if (result.strippedPlaintextSecrets === 0 && Object.keys(patch).length === 0) return result;
    if (Object.keys(patch).length > 0) {
      existing.day = { ...(isObj(existing.day) ? existing.day : {}) };
      for (const [key, value] of Object.entries(patch)) existing.day[key.slice(4)] = value;
      // 与新版配置原有口径一致：不把桥接参数从旧 channels 复制进 qq。
      if (!isObj(existing.qq)) existing.qq = {};
    }
    writeJsonAtomic(fsImpl, file, existing);
    result.skipped = false;
    return result;
  } catch { return { ok: false, why: 'config-failed', migrated: [], secrets: 0, unknownCount: 0, strippedPlaintextSecrets: 0 }; }
}

function copyMediaIfNeeded({ oldRoot, newRoot, fsImpl = fs, remember }) {
  const out = { ok: true, copied: 0, bytes: 0, skipped: true };
  try {
    if (path.resolve(oldRoot) === path.resolve(newRoot)) return out;
    const src = path.join(oldRoot, 'media');
    if (!fsImpl.existsSync(src) || typeof fsImpl.readdirSync !== 'function') return out;
    const walk = (from, to) => {
      fsImpl.mkdirSync(to, { recursive: true });
      for (const ent of fsImpl.readdirSync(from, { withFileTypes: true })) {
        const s = path.join(from, ent.name), d = path.join(to, ent.name);
        if (ent.isDirectory()) walk(s, d);
        else if (ent.isFile()) { remember(d); fsImpl.copyFileSync(s, d); out.copied += 1; out.bytes += Number(fsImpl.statSync(s).size) || 0; }
      }
    };
    walk(src, path.join(newRoot, 'media'));
    out.skipped = false;
  } catch { out.ok = false; }
  return out;
}

function writeJsonAtomic(fsImpl, file, data) {
  fsImpl.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fsImpl.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fsImpl.renameSync(tmp, file);
  } catch (error) { try { fsImpl.unlinkSync(tmp); } catch { /* 未写出 */ } throw error; }
}

const undoDir = (p) => path.join(p.migrationDir, 'undo-v1');
const undoPath = (p) => path.join(undoDir(p), 'manifest.json');
const DAY_KEYS = ['wakesPerDay', 'windowStart', 'windowEnd'];
function undoTarget(p, rel) {
  if (typeof rel !== 'string' || path.isAbsolute(rel)) throw new Error('bad-undo-path');
  const file = path.resolve(p.newRoot, rel);
  if (![p.targetFile, p.configFile, p.legacyViewFile, p.extrasFile, p.reportFile].includes(file) && !file.startsWith(path.join(p.newRoot, 'media') + path.sep)) throw new Error('bad-undo-path');
  return file;
}
function isRegular(fsImpl, file) {
  try { if (!fsImpl.lstatSync(file).isFile()) throw new Error('not-regular-file'); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
function fingerprint(f, file) {
  if (!isRegular(f, file)) return null;
  const fd = f.openSync(file, 'r'), hash = createHash('sha256'), buf = Buffer.alloc(64 * 1024);
  try { for (let n; (n = f.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n)); }
  finally { f.closeSync(fd); }
  return hash.digest('hex');
}
function filePath(p, i, suffix) { return path.join(undoDir(p), `${i}.${suffix}`); }
function priorDay(cfg) {
  if (!isObj(cfg) || ('day' in cfg && !isObj(cfg.day)) || ('qq' in cfg && !isObj(cfg.qq))) throw new Error('bad-config');
  const day = {};
  for (const key of DAY_KEYS) {
    if (!Object.hasOwn(cfg.day ?? {}, key)) continue;
    const val = cfg.day[key];
    const valid = key === 'wakesPerDay' ? Number.isInteger(val) && val >= 0 && val <= 4 : isStr(val) && /^([01]\d|2[0-3]):[0-5]\d$/.test(val);
    if (!valid) throw new Error('bad-config');
    day[key] = val;
  }
  return { hadDay: 'day' in cfg, hadQq: 'qq' in cfg, day };
}
function restoreConfig(f, file, cfg, previous) {
  const day = { ...(cfg.day ?? {}) };
  for (const key of DAY_KEYS) delete day[key];
  Object.assign(day, priorDay({ day: previous.day }).day);
  if (previous.hadDay || Object.keys(day).length) cfg.day = day; else delete cfg.day;
  if (!previous.hadQq && isObj(cfg.qq) && Object.keys(cfg.qq).length === 0) delete cfg.qq;
  stripLegacyConfigSecrets(cfg);
  writeJsonAtomic(f, file, cfg);
}
function restoreCopy(f, source, file) {
  const tmp = `${file}.tmp-migrate-restore-${process.pid}`;
  try { f.copyFileSync(source, tmp); f.renameSync(tmp, file); }
  catch (error) { try { f.unlinkSync(tmp); } catch { /* 未写出 */ } throw error; }
}
function createUndo(p, f) {
  f.mkdirSync(undoDir(p), { mode: 0o700 });
  const entries = [];
  const save = () => writeJsonAtomic(f, undoPath(p), { version: 1, entries });
  return { entries, save, remember(file) {
    const rel = path.relative(p.newRoot, file);
    undoTarget(p, rel);
    if (entries.some((e) => e.rel === rel)) return;
    const existed = isRegular(f, file);
    const entry = { rel, existed };
    if (file === p.configFile) {
      // 配置备份只允许三个校验过的日程值，不复制配置原文，也不记录凭据。
      if (existed) entry.previous = priorDay(JSON.parse(f.readFileSync(file, 'utf8')));
    } else if (existed) f.copyFileSync(file, filePath(p, entries.length, 'before'));
    entries.push(entry);
    save();
  } };
}
function clearUndo(p, f) { try { f.rmSync(undoDir(p), { recursive: true, force: true }); } catch { /* 残留不覆盖 */ } }
function restoreBefore(p, f, entries) {
  for (const [i, entry] of [...entries.entries()].reverse()) {
    const file = undoTarget(p, entry.rel);
    if (!entry.existed) { if (f.existsSync(file)) f.unlinkSync(file); }
    else if (file === p.configFile) restoreConfig(f, file, JSON.parse(f.readFileSync(file, 'utf8')), entry.previous);
    else restoreCopy(f, filePath(p, i, 'before'), file);
  }
}

/** 执行迁移：校验、自检、写候选、切换、写报告/参考件/配置；失败不留下半截新账。 */
export function applyMigration({ root, oldRoot, newRoot, now = new Date(), discardBadLines = [], fsImpl = fs, ownerIdExtra = [], lockOptions } = {}) {
  const paths = migrationPaths({ root, oldRoot, newRoot });
  if (!paths) return { ok: false, why: 'bad-args' };
  const at = isoAt(now);
  try { fsImpl.mkdirSync(path.dirname(paths.targetFile), { recursive: true }); fsImpl.mkdirSync(paths.migrationDir, { recursive: true }); } catch { /* 下面会报 */ }
  let lock;
  try { lock = acquireMigrationLock(path.dirname(paths.targetFile), fsImpl, { now: () => new Date(at), ...(isObj(lockOptions) ? lockOptions : {}) }); }
  catch { return { ok: false, why: 'lock-failed' }; }
  if (!lock || lock.ok !== true) return { ok: false, why: (lock && lock.why) || 'lock-held' };
  let tmpFile = null, undo = null, failure = 'io-error';
  const unlinkQuiet = (f) => { try { if (f && fsImpl.existsSync(f)) fsImpl.unlinkSync(f); } catch { /* 忽略 */ } };
  try {
    const st = readPhase(paths.stateFile, fsImpl);
    if (!st.ok) return { ok: false, why: st.why || 'bad-state', phase: st.phase };
    if (!['idle', 'failed', 'rollback-done'].includes(st.phase)) {
      if (st.phase === 'verified' && fsImpl.existsSync(paths.targetFile)) return { ok: false, why: 'already-migrated', phase: st.phase };
      return { ok: false, why: 'bad-phase', phase: st.phase };
    }
    if (fsImpl.existsSync(paths.targetFile)) {
      let size = 0; try { size = Number(fsImpl.statSync(paths.targetFile).size) || 0; } catch { size = 1; }
      if (size > 0) return { ok: false, why: 'target-exists', phase: st.phase };
    }
    const plan = planMigration({ root, oldRoot, newRoot, now: new Date(at), discardBadLines, fsImpl, ownerIdExtra });
    if (!plan.ok) return plan;
    if (plan.selfCheck.pass !== true) return { ok: false, why: 'selfcheck-failed', selfCheck: plan.selfCheck, counts: plan.counts };
    if (plan.unknownTypes.length > 0) return { ok: false, why: 'unsupported-types', unknownTypes: plan.unknownTypes };
    if (plan.unconfirmedBadLines.length > 0) return { ok: false, why: 'bad-lines-unconfirmed', badLines: plan.badLines, unconfirmedBadLines: plan.unconfirmedBadLines };
    if (plan.targetExists) return { ok: false, why: 'target-exists' };
    const data = plan._data;
    const preflight = spacePreflight({ targetFile: paths.targetFile, sourceBytes: Buffer.byteLength(data.rawText, 'utf8'), fsImpl });
    if (preflight.ok !== true) return { ok: false, why: preflight.why || 'insufficient-space', preflight };
    cleanupStaleMigrateTemps(path.dirname(paths.targetFile), { fsImpl });
    const prepared = withLedgerAppendLock(paths.targetFile, () => {
      if (fsImpl.existsSync(rollbackMarkerOf(paths.stateFile))) return { ok: false, why: 'rollback-recovery-required' };
      if (fsImpl.existsSync(paths.targetFile) && fsImpl.statSync(paths.targetFile).size > 0) return { ok: false, why: 'target-exists' };
      return writePhase(paths.stateFile, fsImpl, 'preparing', { converterVersion: MIGRATION_VERSION, now: new Date(at) });
    }, { fsImpl });
    if (!prepared.ok) return { ok: false, why: prepared.why };
    // 候选临时账本
    tmpFile = `${paths.targetFile}.tmp-migrate-${process.pid}`;
    unlinkQuiet(tmpFile);
    fsImpl.writeFileSync(tmpFile, '', 'utf8');
    const ledger = openLedger({ file: tmpFile, migrationGuard: false });
    for (const ev of data.allConverted) ledger.append(ev);
    const written = readEvents(tmpFile);
    if (written.length !== data.allConverted.length || !ledger.verifyChain().ok) {
      unlinkQuiet(tmpFile); writePhase(paths.stateFile, fsImpl, 'failed', { converterVersion: MIGRATION_VERSION, now: new Date(at) });
      return { ok: false, why: 'candidate-verify-failed' };
    }
    for (let i = 0; i < written.length; i += 1) {
      const a = written[i], b = data.allConverted[i];
      if (a.id !== b.id || a.body !== b.body || a.type !== b.type || a.ts !== b.ts) {
        unlinkQuiet(tmpFile); writePhase(paths.stateFile, fsImpl, 'failed', { converterVersion: MIGRATION_VERSION, now: new Date(at) });
        return { ok: false, why: 'candidate-mismatch' };
      }
    }
    if (!writePhase(paths.stateFile, fsImpl, 'committing', { converterVersion: MIGRATION_VERSION, now: new Date(at) }).ok) throw new Error('state-write-failed');
    const recheck = sourceUnchanged(paths.sourceFile, data.sourceDigest, fsImpl);
    if (recheck.ok !== true) {
      unlinkQuiet(tmpFile); writePhase(paths.stateFile, fsImpl, 'failed', { converterVersion: MIGRATION_VERSION, now: new Date(at) });
      return { ok: false, why: 'source-changed' };
    }
    undo = createUndo(paths, fsImpl);
    undo.remember(paths.targetFile);
    fsImpl.renameSync(tmpFile, paths.targetFile); tmpFile = null;
    const commit = writePhase(paths.stateFile, fsImpl, 'committed', { converterVersion: MIGRATION_VERSION, now: new Date(at) });
    if (commit.ok !== true) throw new Error('state-committed-failed');
    // 切换后严格读 + 链校验
    const after = readEvents(paths.targetFile);
    const chain = openLedger({ file: paths.targetFile, migrationGuard: false }).verifyChain();
    if (after.length !== data.allConverted.length || chain.ok !== true) throw new Error('post-verify-failed');
    // 报告与旧版参考件（owner-only 文件）
    const report = {
      migrationVersion: MIGRATION_VERSION, at, sourceDigest: data.sourceDigest,
      counts: data.counts, badLines: data.badLines.map((b) => ({ ...b, discarded: plan.discarded.includes(b.line) })),
      unknownTypes: data.unknownTypes, selfCheck: { ...plan.selfCheck, checks: { ...plan.selfCheck.checks, strictRead: true, chain: true } },
      legacyViewCounts: data.legacyView.counts, diary: data.diary.map((d) => ({ date: d.date, file: d.file, hash: d.hash })),
      worldbook: { enabled: data.counts.worldbookEnabled, disabled: data.counts.worldbookDisabled },
      config: null, media: null,
    };
    failure = 'migration-extras-write-failed';
    undo.remember(paths.extrasFile);
    const lines = data.extras.map((x) => JSON.stringify(x)).join('\n');
    fsImpl.writeFileSync(paths.extrasFile, lines + (lines ? '\n' : ''), 'utf8');
    failure = 'migration-config-write-failed';
    undo.remember(paths.configFile);
    const cfg = migrateLegacyConfig({ oldRoot: paths.oldRoot, newRoot: paths.newRoot, oldConfig: data.oldConfig, fsImpl });
    if (!cfg.ok) throw new Error(failure);
    failure = 'migration-media-copy-failed';
    const media = copyMediaIfNeeded({ oldRoot: paths.oldRoot, newRoot: paths.newRoot, fsImpl, remember: undo.remember });
    if (!media.ok) throw new Error(failure);
    report.config = { ok: true, migrated: cfg.migrated || [], secrets: cfg.secrets || 0, unknownCount: cfg.unknownCount || 0, strippedPlaintextSecrets: cfg.strippedPlaintextSecrets || 0, qqBridgeNotMigrated: cfg.qqBridgeNotMigrated === true };
    report.media = media;
    failure = 'migration-legacy-view-write-failed';
    undo.remember(paths.legacyViewFile);
    const lv = writeLegacyView({ root: paths.newRoot, view: data.legacyView, fsImpl, now: new Date(at) });
    if (!lv.ok) throw new Error(failure);
    report.legacyViewWritten = true;
    failure = 'migration-report-write-failed';
    undo.remember(paths.reportFile);
    writeJsonAtomic(fsImpl, paths.reportFile, report);
    for (const entry of undo.entries) {
      const file = undoTarget(paths, entry.rel);
      entry.after = file === paths.configFile && isRegular(fsImpl, file) ? priorDay(JSON.parse(fsImpl.readFileSync(file, 'utf8'))) : fingerprint(fsImpl, file);
    }
    undo.save();
    failure = 'state-write-failed';
    const verified = writePhase(paths.stateFile, fsImpl, 'verified', { converterVersion: MIGRATION_VERSION, newEventsCount: 0, selfCheckPassed: true, now: new Date(at) });
    if (verified.ok !== true) throw new Error('state-verified-failed');
    return {
      ok: true, phase: 'verified', at, counts: data.counts, badLines: report.badLines, selfCheck: report.selfCheck,
      legacyViewCounts: data.legacyView.counts, config: report.config, media, canRollback: true,
    };
  } catch {
    if (tmpFile) unlinkQuiet(tmpFile);
    if (undo) {
      try { restoreBefore(paths, fsImpl, undo.entries); clearUndo(paths, fsImpl); }
      catch { return { ok: false, why: 'migration-recovery-required' }; }
    }
    const st = readPhase(paths.stateFile, fsImpl);
    if (st.ok && ['preparing', 'committing', 'committed'].includes(st.phase) && !writePhase(paths.stateFile, fsImpl, 'failed', { converterVersion: MIGRATION_VERSION, now: new Date(at) }).ok) return { ok: false, why: 'migration-recovery-required' };
    return { ok: false, why: failure };
  } finally {
    try { releaseMigrationLock(path.dirname(paths.targetFile), fsImpl, lock.token); } catch { /* 忽略 */ }
  }
}

/** 切换前退回：只允许 committed/verified 且新账没有新增事件（新增后只能前滚）。 */
export function rollbackMigration({ root, oldRoot, newRoot, fsImpl = fs } = {}) {
  const paths = migrationPaths({ root, oldRoot, newRoot });
  if (!paths) return { ok: false, why: 'bad-args' };
  let lock;
  try { lock = acquireMigrationLock(path.dirname(paths.targetFile), fsImpl); } catch { return { ok: false, why: 'lock-failed' }; }
  if (!lock || lock.ok !== true) return { ok: false, why: (lock && lock.why) || 'lock-held' };
  try {
    return withLedgerAppendLock(paths.targetFile, () => {
      const st = readPhase(paths.stateFile, fsImpl);
      if (!st.ok) return { ok: false, why: st.why || 'bad-state', phase: st.phase };
      const marker = rollbackMarkerOf(paths.stateFile);
      if (fsImpl.existsSync(marker)) return { ok: false, why: 'rollback-recovery-required', phase: st.phase };
      if (st.phase === 'rollback-done') return { ok: true, phase: st.phase };
      const gate = canRollback(st.raw);
      if (!gate.ok) return { ok: false, why: gate.why, phase: st.phase };
      if (!fsImpl.existsSync(undoPath(paths))) return { ok: false, why: 'rollback-journal-missing', phase: st.phase };
      const journal = JSON.parse(fsImpl.readFileSync(undoPath(paths), 'utf8'));
      if (journal.version !== 1 || !Array.isArray(journal.entries)) return { ok: false, why: 'rollback-journal-invalid', phase: st.phase };
      const changes = journal.entries.map((entry, i) => ({ ...entry, i, target: undoTarget(paths, entry.rel), parked: filePath(paths, i, 'after') }));
      if (!changes.some((e) => e.target === paths.targetFile) || new Set(changes.map((e) => e.target)).size !== changes.length) return { ok: false, why: 'rollback-journal-invalid', phase: st.phase };
      for (const e of changes) {
        if (fsImpl.existsSync(e.parked)) return { ok: false, why: 'rollback-recovery-required', phase: st.phase };
        if (e.target === paths.configFile) {
          // 失败时的临时恢复只在内存，绝不另写完整配置备份。
          e.config = isRegular(fsImpl, e.target) ? JSON.parse(fsImpl.readFileSync(e.target, 'utf8')) : null;
          if (JSON.stringify(e.config ? priorDay(e.config) : null) !== JSON.stringify(e.after)) return { ok: false, why: 'migration-files-changed', phase: st.phase };
          continue;
        }
        if (fingerprint(fsImpl, e.target) !== e.after) return { ok: false, why: e.target === paths.targetFile ? 'new-events-exist' : 'migration-files-changed', phase: st.phase };
        if (e.existed && !isRegular(fsImpl, filePath(paths, e.i, 'before'))) return { ok: false, why: 'rollback-journal-invalid', phase: st.phase };
      }
      fsImpl.writeFileSync(marker, 'rollback-pending\n', { flag: 'wx', mode: 0o600 });
      const changed = [];
      let failure = 'rollback-io-error';
      try {
        for (const e of changes) {
          if (e.target === paths.configFile) {
            if (!e.config) continue;
            if (e.existed) restoreConfig(fsImpl, e.target, structuredClone(e.config), e.previous);
            else if (Object.keys(e.config).every((k) => k === 'day' || (k === 'qq' && Object.keys(e.config.qq).length === 0)) && Object.keys(e.config.day ?? {}).every((k) => DAY_KEYS.includes(k))) fsImpl.unlinkSync(e.target);
            else throw new Error('config-changed');
            changed.push(e);
            continue;
          }
          if (e.after !== null) fsImpl.renameSync(e.target, e.parked);
          changed.push(e);
          if (e.existed) restoreCopy(fsImpl, filePath(paths, e.i, 'before'), e.target);
        }
        failure = 'state-write-failed';
        if (!writePhase(paths.stateFile, fsImpl, 'rollback-done', { converterVersion: MIGRATION_VERSION, now: new Date() }).ok) throw new Error(failure);
      } catch {
        try {
          for (const e of changed.reverse()) {
            if (e.target === paths.configFile) { stripLegacyConfigSecrets(e.config); writeJsonAtomic(fsImpl, e.target, e.config); }
            else if (e.after !== null) fsImpl.renameSync(e.parked, e.target);
            else if (fsImpl.existsSync(e.target)) fsImpl.unlinkSync(e.target);
          }
          fsImpl.unlinkSync(marker);
        } catch { return { ok: false, why: 'rollback-recovery-required', phase: st.phase }; }
        return { ok: false, why: failure, phase: st.phase };
      }
      try { fsImpl.unlinkSync(marker); } catch { return { ok: false, why: 'rollback-recovery-required', phase: 'rollback-done' }; }
      clearUndo(paths, fsImpl);
      return { ok: true, phase: 'rollback-done' };
    }, { fsImpl });
  } catch { return { ok: false, why: 'io-error' }; }
  finally {
    try { releaseMigrationLock(path.dirname(paths.targetFile), fsImpl, lock.token); } catch { /* 忽略 */ }
  }
}

/** 只读状态：相位、是否已迁、是否可退回、旧账是否存在；不含正文。 */
export function migrationStatus({ root, oldRoot, newRoot, fsImpl = fs } = {}) {
  const paths = migrationPaths({ root, oldRoot, newRoot });
  if (!paths) return { ok: false, why: 'bad-args' };
  try {
    const st = readPhase(paths.stateFile, fsImpl);
    const sourceExists = fsImpl.existsSync(paths.sourceFile);
    let targetCount = null;
    try { if (fsImpl.existsSync(paths.targetFile)) targetCount = readEvents(paths.targetFile).length; } catch { targetCount = null; }
    let reportCounts = null, reportAt = null;
    try {
      const rep = JSON.parse(fsImpl.readFileSync(paths.reportFile, 'utf8'));
      if (isObj(rep)) { reportCounts = rep.counts ?? null; reportAt = rep.at ?? null; }
    } catch { /* 没报告 */ }
    return {
      ok: true, phase: st.ok ? st.phase : 'failed', sourceExists, targetCount,
      migrated: st.ok && st.phase === 'verified' && targetCount !== null,
      reportCounts, reportAt, ...rollbackInfo(paths, fsImpl),
    };
  } catch { return { ok: false, why: 'io-error' }; }
}
