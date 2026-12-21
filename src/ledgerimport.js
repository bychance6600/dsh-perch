/** 第 9 层 · 旧账迁移执行器（core-215）：legacy 6.2 → rewrite v1；仅副本、不改正文、不造假门槛、永不抛。 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openLedger } from './ledger.js';
import { readEvents } from './snapshot.js';
import { markLegacy } from './migrate.js';
import { spacePreflight, snapshotDigest, sourceUnchanged } from './migpreflight.js';
import { makeMigrationRecord, valueReconciliation, evaluateMigrationGate } from './migrationgate.js';
import { canRead } from './acl.js';
export const LEDGER_CONVERTER_VERSION = 'legacy-6.2-to-v1:1';
export const LEGACY_TYPE_MAP = Object.freeze({
  utterance: 'utterance', voice: 'utterance', heard: 'see', revise: 'revise', refusal: 'refusal', ask: 'utterance', answer: 'utterance',
  narration: 'utterance', seed: 'utterance', meta: 'think', openq: 'think', absence: 'think', grant_offer: 'utterance', grant: 'utterance', named: 'utterance', reflect: 'think',
});
const ACTION_MAP = Object.freeze({ utterance: 'say', voice: 'say', narration: 'say', ask: 'say', answer: 'say', grant_offer: 'say', grant: 'say', named: 'say', seed: 'say',
  heard: 'see', meta: 'think', openq: 'think', absence: 'think', revise: null, refusal: null, reflect: null });
/** 正文字节级原样（不归一化 Unicode/换行）：body = 旧 text 原串；哈希按该原串算。 */
/** M1：有损映射（转换器侧独立表）：多对一类型合并丢失旧类型；旧字段在新 schema 不承载而丢弃。 */
const TYPE_LOSSY_CONV = Object.freeze(['voice', 'ask', 'answer', 'narration', 'seed', 'meta', 'openq', 'absence', 'grant_offer', 'grant', 'named', 'reflect']);
const DROPPED_FIELDS_CONV = Object.freeze(['v', 'day', 'stage', 'verdict', 'confidence', 'flags']);
/** 转换器侧 lossy 计算（与校验侧 src/normative.js 独立实现、语义一致）。 */
function convLossyOf(o) {
  const lossy = [];
  if (TYPE_LOSSY_CONV.includes(o.type)) lossy.push(`type:${o.type}`);
  for (const f of DROPPED_FIELDS_CONV) if (o[f] !== undefined) lossy.push(`field:${f}`);
  if (o.influence !== undefined && o.influence !== 'untrusted') lossy.push('field:influence');
  if (Array.isArray(o.flags) && o.flags.includes('scrubbed')) lossy.push('text-scrubbed');
  return lossy;
}
const SOURCE_KINDS = Object.freeze(['her', 'owner', 'other', 'world', 'system']), AUDIENCE_KINDS = Object.freeze(['owner', 'person', 'group', 'public']);
const TZ_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const sha = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const normCase = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const sourceOf = (o) => { const heard = o.type === 'heard';
  if (heard) return o.origin === 'owner' ? { kind: 'owner', person_id: null } : o.origin === 'guest' && isNonEmpty(o.person) ? { kind: 'other', person_id: o.person } : { kind: 'world', person_id: null };
  // core-221：旧 reflect 是 source:'tool' 的工具复盘，不是她的话/判断 → think + 系统来源
  return o.type === 'seed' || o.type === 'meta' || o.type === 'reflect' ? { kind: 'system', person_id: null } : { kind: 'her', person_id: null }; };
/** core-221：只有 type==='judgment' 且 source.kind==='her' 的事件才算她的判断（think/heard/other/system 都不算）。永不抛。 */
export function isHerJudgment(event) {
  try { return isObj(event) && event.type === 'judgment' && isObj(event.source) && event.source.kind === 'her'; } catch { return false; }
}
const audienceOf = (o) => { const guest = o.origin === 'guest' && isNonEmpty(o.person);
  if (o.visibility === 'public') return { kind: 'public', id: null }; // 旧 visibility 优先：公开 heard 不收窄
  if (o.visibility === 'private' || o.type === 'heard') return guest ? { kind: 'person', id: o.person } : { kind: 'owner', id: null };
  // M1 修正（冻结 6.2 语义，见旧 guard.js「老事件没有 visibility 默认按 owner 算」）：缺失 → owner，绝不扩成 public。
  return { kind: 'owner', id: null }; };
const aclOf = (audience) => !isObj(audience) ? [] : audience.kind === 'public' ? ['public'] : audience.kind === 'owner' ? ['owner'] : audience.kind === 'person' && isNonEmpty(audience.id) ? [`person:${audience.id}`] : [];
/**
 * 迁移后 owner 读域对齐（wire/oracle-scope）：旧 raw legacy 事件能否被迁移后的 owner 读域读到。
 * 按 convertLegacyEvent 的 audience 映射（visibility → public/person/owner，再经 aclOf）复用 acl.canRead(['owner'], …)：
 * public（顶元）与 owner 可读，person:<id>（他人私聊/私有）不可读；不按 origin 猜。迁移不了的事件（convert 失败）不在迁移后读域里 → false。
 * 纯函数、永不抛。
 */
export function legacyVisibleToOwner(oldEvent) {
  try {
    const conv = convertLegacyEvent(oldEvent);
    return conv.ok === true && canRead(['owner'], aclOf(conv.event.audience));
  } catch { return false; }
}
const sourceAudienceOk = (event) => { const s = event.source, a = event.audience;
  return isObj(s) && SOURCE_KINDS.includes(s.kind) && (typeof s.person_id === 'string' || s.person_id === null) && isObj(a) && AUDIENCE_KINDS.includes(a.kind) && (typeof a.id === 'string' || a.id === null); };
function realish(p) {
  const abs = path.resolve(p);
  if (fs.existsSync(abs)) try { return fs.realpathSync.native(abs); } catch { /* 忽略 */ }
  const up = path.dirname(abs);
  return up === abs ? abs : path.join(realish(up), path.basename(abs));
}
function hasDataSeg(p) { return p.split(/[\\/]+/).some((s) => s !== '' && s.toLowerCase().startsWith('.dsh')); }
function inRoot(root, file) { const rel = path.relative(root, file); return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !rel.startsWith('../') && !path.isAbsolute(rel); }
function pathOk(root, rootReal, file) {
  if (!isNonEmpty(file)) return false;
  const abs = path.resolve(file), real = realish(abs);
  return inRoot(root, abs) && inRoot(rootReal, real) && !hasDataSeg(path.dirname(real));
}
function rootInfo(copyRoot) {
  if (!isNonEmpty(copyRoot)) return null;
  const root = path.resolve(copyRoot), rootReal = realish(root);
  return hasDataSeg(root) || hasDataSeg(rootReal) ? null : { root, rootReal };
}
function guarded(copyRoot, files) {
  try { const info = rootInfo(copyRoot); return !!info && files.every((f) => pathOk(info.root, info.rootReal, f)); } catch { return false; }
}
function sameFile(a, b) { try { return normCase(realish(a)) === normCase(realish(b)); } catch { return false; } }
export function assertCopyTarget({ targetFile, copyRoot } = {}) { return guarded(copyRoot, [targetFile]) ? { ok: true } : { ok: false, why: 'outside-copy' }; }
export function assertCopySource({ sourceFile, copyRoot } = {}) { return guarded(copyRoot, [sourceFile]) ? { ok: true } : { ok: false, why: 'outside-copy' }; }
const sameOrIn = (root, p) => { const rel = path.relative(root, p); return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !rel.startsWith('../') && !path.isAbsolute(rel)); };
/** core-221 审查 BLOCK：目录级真实路径守卫（软链接/junction 解析到最近存在祖先）；真实路径须在真实 copyRoot 内且真实链不含 .dsh* 段。永不抛。 */
export function assertCopyDir({ dir, copyRoot } = {}) {
  try {
    if (!isNonEmpty(dir)) return { ok: false, why: 'outside-copy' };
    const info = rootInfo(copyRoot); if (!info) return { ok: false, why: 'outside-copy' };
    const abs = path.resolve(dir), real = realish(abs);
    return sameOrIn(info.root, abs) && sameOrIn(info.rootReal, real) && !hasDataSeg(real) && !hasDataSeg(abs) ? { ok: true } : { ok: false, why: 'outside-copy' };
  } catch { return { ok: false, why: 'outside-copy' }; }
}
export function convertLegacyEvent(oldEvent) {
  try {
    if (!isObj(oldEvent)) return { ok: false, why: 'bad-old' };
    if (!isNonEmpty(oldEvent.id)) return { ok: false, why: 'bad-id' };
    const ts = oldEvent.ts;
    if (typeof ts !== 'string' || !TZ_SUFFIX.test(ts) || Number.isNaN(Date.parse(ts))) return { ok: false, why: 'bad-ts' };
    if (!Object.hasOwn(LEGACY_TYPE_MAP, oldEvent.type)) return { ok: false, why: 'unknown-type' };
    const scrubbed = Array.isArray(oldEvent.flags) && oldEvent.flags.includes('scrubbed');
    const emptyOk = scrubbed && (oldEvent.text === '' || oldEvent.text === undefined);
    if (!emptyOk && (typeof oldEvent.text !== 'string' || oldEvent.text === '')) return { ok: false, why: 'bad-body' };
    const refs = Array.isArray(oldEvent.refs) ? oldEvent.refs.filter((r) => typeof r === 'string') : [];
    const oldTags = Array.isArray(oldEvent.tags) && oldEvent.tags.every((t) => typeof t === 'string') ? [...oldEvent.tags] : [];
    const marked = markLegacy({ tags: oldTags });
    const tags = marked ? marked.tags : ['old-account'];
    if (scrubbed && !tags.includes('scrubbed')) tags.push('scrubbed');
    const body = emptyOk ? '（旧账已脱敏）' : oldEvent.text;
    const event = { id: oldEvent.id, turn_id: `legacy:${oldEvent.id}`, type: LEGACY_TYPE_MAP[oldEvent.type], ts, body, refs,
      tags, fidelity: emptyOk ? 'summary' : 'original', source: sourceOf(oldEvent), audience: audienceOf(oldEvent), action: ACTION_MAP[oldEvent.type] };
    if (oldEvent.influence === 'untrusted') event.taint = 'untrusted';
    return { ok: true, event };
  } catch { return { ok: false, why: 'bad-old' }; }
}
export function parseLegacyLedger(rawText) {
  if (typeof rawText !== 'string') return { events: [], badLines: [{ line: 0, why: 'bad-raw' }] };
  const events = [], badLines = [];
  rawText.split('\n').forEach((raw, i) => {
    const text = raw.trim(); if (text === '') return;
    const line = i + 1; let o;
    try { o = JSON.parse(text); } catch { badLines.push({ line, why: 'bad-json' }); return; }
    if (!isObj(o)) { badLines.push({ line, why: 'bad-old' }); return; }
    if (!isNonEmpty(o.id)) { badLines.push({ line, why: 'bad-id' }); return; }
    events.push({ ...o, line });
  });
  return { events, badLines };
}
export function classifyRef(ref) {
  try {
    if (typeof ref !== 'string') return 'external-other';
    if (/^ev_/.test(ref)) return 'event';
    if (/^BV[0-9A-Za-z]+$/.test(ref)) return 'external-bilibili';
    if (/^inbound:/.test(ref)) return 'external-inbound';
    return 'external-other';
  } catch { return 'external-other'; }
}
export function planLegacyImport(input) {
  try {
    if (!isObj(input) || typeof input.rawText !== 'string') return { ok: false, why: 'bad-args' };
    const { rawText, evaluations } = input; const parsed = parseLegacyLedger(rawText);
    let events = parsed.events; const badLines = parsed.badLines;
    // 重复 ID（旧账损坏；方案 v4：不静默跳过、不改原账）：同 id 只认第一条，后续出现的行记 badLines why:'duplicate-id' → gate data-integrity 不过、报人工；人工可用 waiveLines 豁免具体行。
    const seenIds = new Set();
    const dupLines = [];
    for (const e of events) { if (seenIds.has(e.id)) dupLines.push({ line: e.line, why: 'duplicate-id' }); else seenIds.add(e.id); }
    if (dupLines.length > 0) { const dupSet = new Set(dupLines.map((d) => d.line)); events = events.filter((e) => !dupSet.has(e.line)); badLines.push(...dupLines); badLines.sort((a, b) => a.line - b.line); }
    const sourceEventsTotal = events.length + badLines.length, lines = rawText.split('\n');
    const badByLine = new Map(badLines.map((b) => [b.line, b]));
    const waived = [], waivedIgnored = [], seenWaive = new Set();
    for (const n of Array.isArray(input.waiveLines) ? input.waiveLines : []) {
      if (!Number.isInteger(n) || n < 1 || seenWaive.has(n)) continue;
      seenWaive.add(n);
      const b = badByLine.get(n);
      if (b) waived.push({ line: n, why: b.why, preview: (lines[n - 1] ?? '').slice(0, 80) }); else waivedIgnored.push(n);
    }
    const waivedSet = new Set(waived.map((w) => w.line)), keptBad = badLines.filter((b) => !waivedSet.has(b.line));
    const sourceEvents = sourceEventsTotal - waived.length, ids = new Set(events.map((e) => e.id));
    const records = [], migratedEvents = [], pairs = [], pending = [], rejected = [];
    const parseErrors = keptBad.map(({ line, why }) => ({ line, why })); for (const b of keptBad) rejected.push({ line: b.line, why: b.why });
    for (const o of events) {
      const line = o.line, conv = convertLegacyEvent(o), sourceHash = sha(typeof o.text === 'string' ? o.text : '');
      if (conv.ok) {
        const ev = conv.event;
        const m = makeMigrationRecord({ sourceId: o.id, targetId: o.id, converterVersion: LEDGER_CONVERTER_VERSION, sourceHash, targetHash: sha(ev.body),
          sourceMapping: { oldType: o.type ?? null, newType: ev.type, source: ev.source, audience: ev.audience, action: ev.action, lossy: convLossyOf(o) }, acl: aclOf(ev.audience), taint: ev.taint === 'untrusted' ? ['untrusted'] : false, result: 'migrated' });
        if (!m.ok) { pending.push({ sourceId: o.id, line, why: m.reason }); continue; }
        records.push(m.record); migratedEvents.push(ev);
        pairs.push({ old: o, ev, badProvenance: !sourceAudienceOk(ev) || ev.refs.some((r) => classifyRef(r) === 'event' && !ids.has(r)) });
      } else {
        const isPending = conv.why === 'unknown-type' || conv.why === 'bad-ts' || conv.why === 'bad-body';
        const m = makeMigrationRecord({ sourceId: o.id, targetId: `rejected:${line}`, converterVersion: LEDGER_CONVERTER_VERSION, sourceHash, targetHash: sha(''),
          sourceMapping: { oldType: o.type ?? null, newType: null, source: null, audience: null, action: null }, acl: [], taint: false, result: isPending ? 'pending-human' : 'rejected' });
        if (m.ok) records.push(m.record);
        (isPending ? pending : rejected).push({ sourceId: o.id, line, why: conv.why });
      }
    }
    const reconciliation = valueReconciliation(records);
    const totals = reconciliation.report?.totals ?? { migrated: 0, rejected: 0, tombstoned: 0, pendingHuman: 0 };
    // M1：scrubbed 占位（主人定「已脱敏」）正文有意改写 → 哈希匹配按豁免计（lossy 含 text-scrubbed）。
    const scrubbedOk = (r) => Array.isArray(r.sourceMapping?.lossy) && r.sourceMapping.lossy.includes('text-scrubbed');
    const hashMatches = records.filter((r) => r.result === 'migrated' && (r.sourceHash === r.targetHash || scrubbedOk(r))).length;
    const badPrivacy = ({ old: o, ev }) => o.visibility === 'private' && ev.audience.kind !== 'owner' && ev.audience.kind !== 'person';
    const privacyViolations = pairs.filter(badPrivacy).length, provenanceErrors = pairs.filter((p) => p.badProvenance).length;
    const violationIds = pairs.filter((p) => p.badProvenance || badPrivacy(p)).map((p) => p.old.id);
    const external = { bilibili: 0, inbound: 0, other: 0 }, missingEventRefs = []; let eventRefs = 0;
    for (const p of pairs) for (const r of p.ev.refs) {
      const kind = classifyRef(r);
      if (kind === 'event') { eventRefs++; if (!ids.has(r)) missingEventRefs.push({ sourceId: p.old.id, ref: r }); }
      else if (kind === 'external-bilibili') external.bilibili++; else if (kind === 'external-inbound') external.inbound++; else external.other++;
    }
    const externalTotal = external.bilibili + external.inbound + external.other;
    const references = { total: eventRefs + externalTotal, eventRefs, missingEventRefs, external, externalTotal };
    const pick = (k) => { try { return isObj(evaluations) && Object.hasOwn(evaluations, k) && evaluations[k] !== undefined ? evaluations[k] : false; } catch { return false; } };
    const gate = evaluateMigrationGate({ records, data: { sourceEvents, migratedEvents: totals.migrated, hashMatches, hashTotal: sourceEvents }, access: { privacyViolations, provenanceErrors },
      retrieval: pick('retrieval'), selfRelation: pick('selfRelation'), continuity: pick('continuity') });
    const affectedIds = [...new Set([...(Array.isArray(gate.affectedIds) ? gate.affectedIds : []), ...keptBad.map((b) => `line:${b.line}`), ...violationIds])];
    const summary = { migrated: totals.migrated, rejected: totals.rejected, tombstoned: totals.tombstoned, pendingHuman: totals.pendingHuman, hashMatches, byCategory: gate.categories, failedCategories: gate.failedCategories, affectedIds,
      sourceEventsTotal, sourceEvents, waived: waived.map(({ line, why }) => ({ line, why })), waivedCount: waived.length, waivedIgnored, waivedPreview: waived.map(({ line, preview }) => ({ line, preview })),
      lossy: { migratedWithLoss: pairs.filter(({ old: o }) => convLossyOf(o).length > 0).length, byDimension: pairs.flatMap(({ old: o }) => convLossyOf(o)).reduce((acc, d) => { acc[d] = (acc[d] ?? 0) + 1; return acc; }, {}) },
      references: { total: references.total, eventRefs, missingEventRefs: missingEventRefs.length, external: { ...external }, externalTotal } };
    return { ok: true, converterVersion: LEDGER_CONVERTER_VERSION, sourceEvents, sourceEventsTotal, events, badLines, records, pending, rejected, parseErrors, migratedEvents, reconciliation, gate, waived, waivedIgnored, references, summary };
  } catch { return { ok: false, why: 'bad-args' }; }
}
function stampOf(now) { try { const raw = typeof now === 'function' ? now() : new Date(), d = raw instanceof Date ? raw : new Date(raw); if (!Number.isNaN(d.getTime())) return d.toISOString(); } catch { /* 忽略 */ } return new Date().toISOString(); }
function unlinkQuiet(fsImpl, file) { try { fsImpl.unlinkSync(file); } catch { /* 忽略 */ } }
/** M3：fsync 文件（失败向上抛，由调用方回滚）。fsImpl 缺 openSync/fsyncSync（测试替身）→ 跳过。 */
function fsyncFile(fsImpl, file) {
  if (typeof fsImpl.openSync !== 'function' || typeof fsImpl.fsyncSync !== 'function') return;
  let fd = null;
  try { fd = fsImpl.openSync(file, 'r+'); fsImpl.fsyncSync(fd); } finally { if (fd !== null && typeof fsImpl.closeSync === 'function') { try { fsImpl.closeSync(fd); } catch { /* 忽略 */ } } }
}
/** M3：fsync 目录（POSIX；Windows 无目录 fsync 语义，rename 原子性由 NTFS 保证）。 */
function fsyncDir(fsImpl, dir) {
  if (process.platform === 'win32') return;
  if (typeof fsImpl.openSync !== 'function' || typeof fsImpl.fsyncSync !== 'function') return;
  let fd = null;
  try { fd = fsImpl.openSync(dir, 'r'); fsImpl.fsyncSync(fd); } finally { if (fd !== null && typeof fsImpl.closeSync === 'function') { try { fsImpl.closeSync(fd); } catch { /* 忽略 */ } } }
}
/** M5 临时文件命名口径：`<target>.tmp-migrate-<pid>` 与 `<target>.migration.json.tmp-migrate-<pid>`（pid 为十进制正整数）。 */
const MIGRATE_TMP_RE = /\.tmp-migrate-(\d+)$/;
/** core-280：只有 `cause?.code === 'ESRCH'` 才算「不存活」(false)；EPERM/EIO/EINVAL/非对象等一律保守视为存活/不确定 (true)。 */
function defaultPidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (cause) { return cause?.code !== 'ESRCH'; }
}
/**
 * M5：清理同目录陈旧迁移临时文件（`*.tmp-migrate-<pid>`）。applyLegacyImport 入口调用（每次 apply 先清一次）。
 * - 只有属主 pid 确认不存活才删；pid 存活、本进程自己、pid 非法（0/超大）→ 跳过；
 *   默认判活只认 ESRCH 为不存活，其它任何异常/返回值都保守当作存活（core-280）；
 * - 只删普通文件（**只认 lstatSync**；符号链接/目录一律跳过）；fsImpl 缺 lstatSync 时不回落 statSync（它会跟随符号链接），
 *   对该删的候选记 `unsupported-fs` 保守跳过，不删除任何东西（core-280）；不匹配这个名字的（`.bak-migrate-*`、`.tmp-rollback-*`、非数字后缀…）不碰；
 * - 读目录/stat/unlink 失败都静默跳过，不挡住迁移；永不抛。返回 { ok, removed:[names], skipped:[{name,why}] }
 *   （ok=true 表示清理流程跑完，不代表每个候选都被处理；未处理的在 skipped 里带 why）。
 * opts: { fsImpl, isPidAlive, pid }（isPidAlive 仅供测试注入；它抛错时保守当作存活=保留）。
 */
export function cleanupStaleMigrateTemps(dir, { fsImpl = fs, isPidAlive = defaultPidAlive, pid = process.pid } = {}) {
  const removed = [], skipped = [];
  try {
    if (!isNonEmpty(dir) || !isObj(fsImpl) || typeof fsImpl.readdirSync !== 'function') return { ok: false, removed, skipped, why: 'bad-args' };
    let names;
    try { names = fsImpl.readdirSync(dir); } catch (cause) { return { ok: false, removed, skipped, why: cause?.code === 'ENOENT' ? 'no-dir' : 'readdir-failed' }; }
    // core-280：只认 lstatSync；缺它就保守跳过（statSync 会跟随符号链接，把指向普通文件的 symlink 误当普通文件删掉）。
    const statOf = typeof fsImpl.lstatSync === 'function' ? (p) => fsImpl.lstatSync(p) : null;
    for (const name of names) {
      const m = MIGRATE_TMP_RE.exec(String(name));
      if (!m) continue;
      const owner = Number(m[1]);
      if (!Number.isSafeInteger(owner) || owner <= 0) { skipped.push({ name, why: 'bad-pid' }); continue; }
      if (owner === pid) { skipped.push({ name, why: 'self' }); continue; }
      let alive = true;
      try { alive = isPidAlive(owner) !== false; } catch { alive = true; }
      if (alive) { skipped.push({ name, why: 'owner-alive' }); continue; }
      if (statOf === null || typeof fsImpl.unlinkSync !== 'function') { skipped.push({ name, why: 'unsupported-fs' }); continue; }
      const full = path.join(dir, name);
      let st;
      try { st = statOf(full); } catch (cause) { if (cause?.code !== 'ENOENT') skipped.push({ name, why: 'stat-failed' }); continue; }
      if (!st || typeof st.isFile !== 'function' || st.isFile() !== true) { skipped.push({ name, why: 'not-regular-file' }); continue; }
      try { fsImpl.unlinkSync(full); removed.push(name); } catch { skipped.push({ name, why: 'unlink-failed' }); }
    }
    return { ok: true, removed, skipped };
  } catch { return { ok: false, removed, skipped, why: 'cleanup-failed' }; }
}
export function applyLegacyImport({ sourceFile, targetFile, copyRoot, evaluations, now, waiveLines, fsImpl = fs } = {}) {
  if (!guarded(copyRoot, [targetFile])) return { ok: false, why: 'outside-copy' };
  if (!isNonEmpty(sourceFile)) return { ok: false, why: 'bad-source' }; if (!guarded(copyRoot, [sourceFile])) return { ok: false, why: 'outside-copy' };
  const target = path.resolve(targetFile); if (sameFile(sourceFile, target)) return { ok: false, why: 'same-file' };
  // M5：下次 apply 的入口先清同目录陈旧 `.tmp-migrate-<pid>` 残留（只清属主已死的普通文件；活进程的/不匹配的不碰；失败不挡迁移）。
  cleanupStaleMigrateTemps(path.dirname(target), { fsImpl });
  let tmp = null, manTmp = null, backup = null, replaced = false, manifestCommitted = false;
  try {
    let rawText; try { rawText = fsImpl.readFileSync(sourceFile, 'utf8'); } catch { return { ok: false, why: 'bad-source' }; }
    const plan = planLegacyImport({ rawText, evaluations, now, waiveLines }); if (!plan.ok) return plan;
    if (plan.gate.pass !== true) return { ok: false, why: 'gate-blocked', gate: plan.gate, summary: plan.summary };
    // M3 升级前预检①：磁盘 3 倍空间（3×(源账本字节+已存在目标字节)）；不够（insufficient-space）或目标大小读不到/不合法（space-check-failed）→ 在备份/临时文件/状态任何写入之前中止。
    const preflight = spacePreflight({ targetFile: target, sourceBytes: Buffer.byteLength(rawText, 'utf8'), fsImpl });
    if (preflight.ok !== true) return { ok: false, why: preflight.why, requiredBytes: preflight.requiredBytes, availableBytes: preflight.availableBytes };
    // M3 升级前预检②（TOCTOU）：记下本次快照（rawText）的摘要；rename 切换前再读源账复核，变了/读不到 → source-changed，不切换。
    const sourceDigest = snapshotDigest(rawText);
    if (sourceDigest === null) return { ok: false, why: 'bad-source' };
    const at = stampOf(now);
    if (fsImpl.existsSync(target)) { backup = `${target}.bak-migrate-${at.replace(/[:.]/g, '-')}`; fsImpl.copyFileSync(target, backup); }
    tmp = `${target}.tmp-migrate-${process.pid}`; unlinkQuiet(fsImpl, tmp); fsImpl.mkdirSync(path.dirname(target), { recursive: true });
    fsImpl.writeFileSync(tmp, '', 'utf8'); // 先落一个空候选：0 条事件的旧账也要有一个可 rename 的空账本（否则 rename ENOENT → io-error）
    // 迁移器自己的候选写入：写的是临时文件，不是运行时新账；由状态机（preparing→committing→committed→自检）管，不受运行时写闸拦截。
    const ledger = openLedger({ file: tmp, migrationGuard: false });
    for (const ev of plan.migratedEvents) ledger.append(ev);
    const written = readEvents(tmp);
    if (written.length !== plan.migratedEvents.length || !ledger.verifyChain().ok) throw new Error('verify-failed');
    const manifestFile = `${target}.migration.json`; manTmp = `${manifestFile}.tmp-migrate-${process.pid}`;
    const manifest = { converterVersion: plan.converterVersion, at, sourceFile, targetFile: target, backup, sourceDigest, summary: plan.summary, records: plan.records, reconciliation: plan.reconciliation, gate: plan.gate };
    fsImpl.writeFileSync(manTmp, JSON.stringify(manifest, null, 2), 'utf8');
    fsyncFile(fsImpl, tmp); fsyncFile(fsImpl, manTmp);
    // TOCTOU 复核：紧贴切换前重读源账，与快照摘要比对；不一致就抛特定码进清理分支（目标一个字节都不动）。
    const recheck = sourceUnchanged(sourceFile, sourceDigest, fsImpl);
    if (recheck.ok !== true) { const changed = new Error('migration-source-changed'); changed.code = 'MIG_SOURCE_CHANGED'; changed.detail = recheck.why; throw changed; }
    fsImpl.renameSync(tmp, target); tmp = null; replaced = true; fsImpl.renameSync(manTmp, manifestFile); manTmp = null; manifestCommitted = true;
    fsyncDir(fsImpl, path.dirname(target));
    return { ok: true, written: written.length, backup, manifest: manifestFile, gate: plan.gate, summary: plan.summary, preflight: { checked: preflight.checked, requiredBytes: preflight.requiredBytes, availableBytes: preflight.availableBytes, why: preflight.why } };
  } catch (cause) {
    if (tmp) unlinkQuiet(fsImpl, tmp); if (manTmp) unlinkQuiet(fsImpl, manTmp);
    if (replaced) { try { if (backup) fsImpl.copyFileSync(backup, target); else if (fsImpl.existsSync(target)) fsImpl.unlinkSync(target); } catch { /* 仍报 io-error */ } }
    if (manifestCommitted) unlinkQuiet(fsImpl, `${target}.migration.json`);
    if (cause && cause.code === 'MIG_SOURCE_CHANGED') return { ok: false, why: 'source-changed' };
    return { ok: false, why: 'io-error' };
  }
}
export function rollbackImport({ targetFile, manifestFile, copyRoot, fsImpl = fs } = {}) {
  if (!guarded(copyRoot, [targetFile])) return { ok: false, why: 'outside-copy' };
  const target = path.resolve(targetFile);
  try {
    const mf = manifestFile === undefined || manifestFile === null ? `${target}.migration.json` : manifestFile; if (!guarded(copyRoot, [mf])) return { ok: false, why: 'outside-copy' };
    let manifest;
    try { manifest = JSON.parse(fsImpl.readFileSync(mf, 'utf8')); } catch { return { ok: false, why: 'bad-manifest' }; }
    if (!isObj(manifest) || !isNonEmpty(manifest.converterVersion) || !Array.isArray(manifest.records) || !isObj(manifest.gate) || !isNonEmpty(manifest.targetFile) || !sameFile(manifest.targetFile, target) || !(manifest.backup === null || isNonEmpty(manifest.backup))) return { ok: false, why: 'bad-manifest' };
    if (isNonEmpty(manifest.backup)) {
      if (!guarded(copyRoot, [manifest.backup])) return { ok: false, why: 'outside-copy' }; if (!fsImpl.existsSync(manifest.backup)) return { ok: false, why: 'bad-manifest' };
      const tmp = `${target}.tmp-rollback-${process.pid}`;
      try { fsImpl.copyFileSync(manifest.backup, tmp); fsyncFile(fsImpl, tmp); fsImpl.renameSync(tmp, target); fsyncDir(fsImpl, path.dirname(target)); } catch { unlinkQuiet(fsImpl, tmp); return { ok: false, why: 'io-error' }; }
      return { ok: true, restored: manifest.backup };
    }
    if (fsImpl.existsSync(target)) { fsImpl.unlinkSync(target); return { ok: true, restored: 'removed' }; }
    return { ok: true, restored: 'absent' };
  } catch { return { ok: false, why: 'bad-manifest' }; }
}
