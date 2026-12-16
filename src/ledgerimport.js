/**
 * 第 9 层 · 旧账迁移执行器（core-215）：legacy 6.2 → rewrite v1。
 * 纯映射/计划 + 仅副本写盘/回滚；不联网、不改旧账原文、不改写正文、不造假门槛、永不抛。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openLedger } from './ledger.js';
import { readEvents } from './snapshot.js';
import { markLegacy } from './migrate.js';
import { makeMigrationRecord, valueReconciliation, evaluateMigrationGate } from './migrationgate.js';
export const LEDGER_CONVERTER_VERSION = 'legacy-6.2-to-v1:1';
export const LEGACY_TYPE_MAP = Object.freeze({
  utterance: 'utterance', voice: 'utterance', heard: 'see', revise: 'revise', refusal: 'refusal',
  ask: 'utterance', answer: 'utterance', narration: 'utterance', seed: 'utterance', meta: 'think',
  openq: 'think', absence: 'think', grant_offer: 'utterance', grant: 'utterance', named: 'utterance', reflect: 'judgment',
});
const ACTION_MAP = Object.freeze({
  utterance: 'say', voice: 'say', narration: 'say', ask: 'say', answer: 'say', grant_offer: 'say', grant: 'say', named: 'say', seed: 'say',
  heard: 'see', meta: 'think', openq: 'think', absence: 'think', revise: null, refusal: null, reflect: null,
});
const SOURCE_KINDS = Object.freeze(['her', 'owner', 'other', 'world', 'system']);
const AUDIENCE_KINDS = Object.freeze(['owner', 'person', 'group', 'public']);
const TZ_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const sha = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
function sourceOf(o) {
  const heard = o.type === 'heard';
  if (heard && o.origin === 'owner') return { kind: 'owner', person_id: null };
  if (heard && o.origin === 'guest' && isNonEmpty(o.person)) return { kind: 'other', person_id: o.person };
  if (heard) return { kind: 'world', person_id: null };
  return o.type === 'seed' || o.type === 'meta' ? { kind: 'system', person_id: null } : { kind: 'her', person_id: null };
}
function audienceOf(o) {
  const guest = o.origin === 'guest' && isNonEmpty(o.person);
  if (o.type === 'heard' || o.visibility === 'private') return guest ? { kind: 'person', id: o.person } : { kind: 'owner', id: null };
  return { kind: 'public', id: null };
}
function aclOf(audience) {
  if (!isObj(audience)) return [];
  if (audience.kind === 'public') return ['public'];
  if (audience.kind === 'owner') return ['owner'];
  return audience.kind === 'person' && isNonEmpty(audience.id) ? [`person:${audience.id}`] : [];
}
function sourceAudienceOk(event) {
  const s = event.source, a = event.audience;
  return isObj(s) && SOURCE_KINDS.includes(s.kind) && (typeof s.person_id === 'string' || s.person_id === null)
    && isObj(a) && AUDIENCE_KINDS.includes(a.kind) && (typeof a.id === 'string' || a.id === null);
}
/** 旧事件 → 新事件（不含 seq/body_hash/prev_hash/self_hash）；不合法回 why，永不抛。 */
export function convertLegacyEvent(oldEvent) {
  try {
    if (!isObj(oldEvent)) return { ok: false, why: 'bad-old' };
    if (!isNonEmpty(oldEvent.id)) return { ok: false, why: 'bad-id' };
    const ts = oldEvent.ts;
    if (typeof ts !== 'string' || !TZ_SUFFIX.test(ts) || Number.isNaN(Date.parse(ts))) return { ok: false, why: 'bad-ts' };
    if (!Object.hasOwn(LEGACY_TYPE_MAP, oldEvent.type)) return { ok: false, why: 'unknown-type' };
    if (typeof oldEvent.text !== 'string') return { ok: false, why: 'bad-body' };
    const refs = Array.isArray(oldEvent.refs) ? oldEvent.refs.filter((r) => typeof r === 'string') : [];
    const oldTags = Array.isArray(oldEvent.tags) && oldEvent.tags.every((t) => typeof t === 'string') ? [...oldEvent.tags] : [];
    const marked = markLegacy({ tags: oldTags });
    const event = {
      id: oldEvent.id, turn_id: `legacy:${oldEvent.id}`, type: LEGACY_TYPE_MAP[oldEvent.type], ts, body: oldEvent.text,
      refs, tags: marked ? marked.tags : ['old-account'], fidelity: 'original',
      source: sourceOf(oldEvent), audience: audienceOf(oldEvent), action: ACTION_MAP[oldEvent.type],
    };
    if (oldEvent.influence === 'untrusted') event.taint = 'untrusted';
    return { ok: true, event };
  } catch { return { ok: false, why: 'bad-old' }; }
}
/** 按行解析旧账：返回 {events:[{...old,line}], badLines:[{line,why}]}；不吐正文。 */
export function parseLegacyLedger(rawText) {
  if (typeof rawText !== 'string') return { events: [], badLines: [{ line: 0, why: 'bad-raw' }] };
  const events = [], badLines = [];
  rawText.split('\n').forEach((raw, i) => {
    const text = raw.trim();
    if (text === '') return;
    const line = i + 1;
    let o;
    try { o = JSON.parse(text); } catch { badLines.push({ line, why: 'bad-json' }); return; }
    if (!isObj(o)) { badLines.push({ line, why: 'bad-old' }); return; }
    if (!isNonEmpty(o.id)) { badLines.push({ line, why: 'bad-id' }); return; }
    events.push({ ...o, line });
  });
  return { events, badLines };
}
/** 纯计划：映射/记录/对账/五类门槛，不写盘、永不抛。 */
export function planLegacyImport(input) {
  try {
    if (!isObj(input) || typeof input.rawText !== 'string') return { ok: false, why: 'bad-args' };
    const { rawText, evaluations } = input;
    const { events, badLines } = parseLegacyLedger(rawText);
    const sourceEvents = events.length + badLines.length;
    const ids = new Set(events.map((e) => e.id));
    const records = [], migratedEvents = [], pairs = [], pending = [], rejected = [];
    const parseErrors = badLines.map(({ line, why }) => ({ line, why }));
    for (const b of badLines) rejected.push({ line: b.line, why: b.why });
    for (const o of events) {
      const line = o.line;
      const conv = convertLegacyEvent(o);
      const sourceHash = sha(typeof o.text === 'string' ? o.text : '');
      if (conv.ok) {
        const ev = conv.event;
        const m = makeMigrationRecord({
          sourceId: o.id, targetId: o.id, converterVersion: LEDGER_CONVERTER_VERSION, sourceHash, targetHash: sha(ev.body),
          sourceMapping: { oldType: o.type ?? null, newType: ev.type, source: ev.source, audience: ev.audience, action: ev.action },
          acl: aclOf(ev.audience), taint: ev.taint === 'untrusted' ? ['untrusted'] : false, result: 'migrated',
        });
        if (!m.ok) { pending.push({ sourceId: o.id, line, why: m.reason }); continue; }
        records.push(m.record);
        migratedEvents.push(ev);
        pairs.push({ old: o, ev, badProvenance: !sourceAudienceOk(ev) || ev.refs.some((r) => !ids.has(r)) });
      } else {
        const isPending = conv.why === 'unknown-type' || conv.why === 'bad-ts' || conv.why === 'bad-body';
        const m = makeMigrationRecord({
          sourceId: o.id, targetId: `rejected:${line}`, converterVersion: LEDGER_CONVERTER_VERSION, sourceHash, targetHash: sha(''),
          sourceMapping: { oldType: o.type ?? null, newType: null, source: null, audience: null, action: null },
          acl: [], taint: false, result: isPending ? 'pending-human' : 'rejected',
        });
        if (m.ok) records.push(m.record);
        (isPending ? pending : rejected).push({ sourceId: o.id, line, why: conv.why });
      }
    }
    const reconciliation = valueReconciliation(records);
    const totals = reconciliation.report?.totals ?? { migrated: 0, rejected: 0, tombstoned: 0, pendingHuman: 0 };
    const hashMatches = records.filter((r) => r.result === 'migrated' && r.sourceHash === r.targetHash).length;
    const privacyViolations = pairs.filter(({ old: o, ev }) => o.visibility === 'private' && ev.audience.kind !== 'owner' && ev.audience.kind !== 'person').length;
    const provenanceErrors = pairs.filter((p) => p.badProvenance).length;
    const pick = (k) => { try { return isObj(evaluations) && Object.hasOwn(evaluations, k) && evaluations[k] !== undefined ? evaluations[k] : false; } catch { return false; } };
    const gate = evaluateMigrationGate({
      records,
      data: { sourceEvents, migratedEvents: totals.migrated, hashMatches, hashTotal: sourceEvents },
      access: { privacyViolations, provenanceErrors },
      retrieval: pick('retrieval'), selfRelation: pick('selfRelation'), continuity: pick('continuity'),
    });
    const affectedIds = [...new Set([...(Array.isArray(gate.affectedIds) ? gate.affectedIds : []), ...badLines.map((b) => `line:${b.line}`)])];
    const summary = {
      migrated: totals.migrated, rejected: totals.rejected, tombstoned: totals.tombstoned, pendingHuman: totals.pendingHuman,
      byCategory: gate.categories, failedCategories: gate.failedCategories, affectedIds,
    };
    return { ok: true, converterVersion: LEDGER_CONVERTER_VERSION, sourceEvents, events, badLines, records, pending, rejected, parseErrors, migratedEvents, reconciliation, gate, summary };
  } catch { return { ok: false, why: 'bad-args' }; }
}
/** 守卫：targetFile 必须在 copyRoot 内；copyRoot/target 任一段以 .dsh 开头（正式数据根风格）→ outside-copy。 */
export function assertCopyTarget({ targetFile, copyRoot } = {}) {
  try {
    if (!isNonEmpty(targetFile) || !isNonEmpty(copyRoot)) return { ok: false, why: 'outside-copy' };
    const root = path.resolve(copyRoot);
    const target = path.resolve(targetFile);
    const rel = path.relative(root, target);
    if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../') || path.isAbsolute(rel)) return { ok: false, why: 'outside-copy' };
    for (const p of [root, target]) {
      for (const seg of p.split(/[\\/]+/)) if (seg !== '' && seg.toLowerCase().startsWith('.dsh')) return { ok: false, why: 'outside-copy' };
    }
    return { ok: true };
  } catch { return { ok: false, why: 'outside-copy' }; }
}
function stampOf(now) {
  try {
    const raw = typeof now === 'function' ? now() : new Date();
    const d = raw instanceof Date ? raw : new Date(raw);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  } catch { /* 落到当前时间 */ }
  return new Date().toISOString();
}
function unlinkQuiet(fsImpl, file) { try { fsImpl.unlinkSync(file); } catch { /* 忽略 */ } }
/** 仅副本写盘：gate 不过不写；通过后备份 → tmp 追加 → 校验 → rename → manifest。 */
export function applyLegacyImport({ sourceFile, targetFile, copyRoot, evaluations, now, fsImpl = fs } = {}) {
  const guard = assertCopyTarget({ targetFile, copyRoot });
  if (!guard.ok) return { ok: false, why: 'outside-copy' };
  const target = path.resolve(targetFile);
  let tmp = null;
  try {
    if (!isNonEmpty(sourceFile)) return { ok: false, why: 'bad-source' };
    let rawText;
    try { rawText = fsImpl.readFileSync(sourceFile, 'utf8'); } catch { return { ok: false, why: 'bad-source' }; }
    const plan = planLegacyImport({ rawText, evaluations, now });
    if (!plan.ok) return plan;
    if (plan.gate.pass !== true) return { ok: false, why: 'gate-blocked', gate: plan.gate, summary: plan.summary };
    const at = stampOf(now);
    let backup = null;
    if (fsImpl.existsSync(target)) {
      backup = `${target}.bak-migrate-${at.replace(/[:.]/g, '-')}`;
      fsImpl.copyFileSync(target, backup);
    }
    tmp = `${target}.tmp-migrate-${process.pid}`;
    unlinkQuiet(fsImpl, tmp);
    fsImpl.mkdirSync(path.dirname(target), { recursive: true });
    const ledger = openLedger({ file: tmp });
    for (const ev of plan.migratedEvents) ledger.append(ev);
    const written = readEvents(tmp);
    if (written.length !== plan.migratedEvents.length || !ledger.verifyChain().ok) throw new Error('verify-failed');
    fsImpl.renameSync(tmp, target);
    tmp = null;
    const manifestFile = `${target}.migration.json`;
    const manifest = {
      converterVersion: plan.converterVersion, at, sourceFile, targetFile: target, backup,
      summary: plan.summary, records: plan.records, reconciliation: plan.reconciliation, gate: plan.gate,
    };
    fsImpl.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), 'utf8');
    return { ok: true, written: written.length, backup, manifest: manifestFile, gate: plan.gate, summary: plan.summary };
  } catch {
    if (tmp) unlinkQuiet(fsImpl, tmp);
    return { ok: false, why: 'io-error' };
  }
}
/** 回滚：manifest.backup 在 → 原子复制回 target；否则移除 target（或 absent）；坏 manifest → bad-manifest。 */
export function rollbackImport({ targetFile, manifestFile, copyRoot, fsImpl = fs } = {}) {
  const guard = assertCopyTarget({ targetFile, copyRoot });
  if (!guard.ok) return { ok: false, why: 'outside-copy' };
  const target = path.resolve(targetFile);
  try {
    const mf = manifestFile === undefined || manifestFile === null ? `${target}.migration.json` : manifestFile;
    if (!assertCopyTarget({ targetFile: mf, copyRoot }).ok) return { ok: false, why: 'outside-copy' };
    let manifest;
    try { manifest = JSON.parse(fsImpl.readFileSync(mf, 'utf8')); } catch { return { ok: false, why: 'bad-manifest' }; }
    if (!isObj(manifest) || !(manifest.backup === null || isNonEmpty(manifest.backup))) return { ok: false, why: 'bad-manifest' };
    if (isNonEmpty(manifest.backup)) {
      if (!assertCopyTarget({ targetFile: manifest.backup, copyRoot }).ok) return { ok: false, why: 'outside-copy' };
      if (!fsImpl.existsSync(manifest.backup)) return { ok: false, why: 'bad-manifest' };
      const tmp = `${target}.tmp-rollback-${process.pid}`;
      try {
        fsImpl.copyFileSync(manifest.backup, tmp);
        fsImpl.renameSync(tmp, target);
      } catch { unlinkQuiet(fsImpl, tmp); return { ok: false, why: 'io-error' }; }
      return { ok: true, restored: manifest.backup };
    }
    if (fsImpl.existsSync(target)) { fsImpl.unlinkSync(target); return { ok: true, restored: 'removed' }; }
    return { ok: true, restored: 'absent' };
  } catch { return { ok: false, why: 'bad-manifest' }; }
}
