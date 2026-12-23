#!/usr/bin/env node
/**
 * core-231（mig-231）主人侧校准执行器：只读本地副本，按预注册 plan 的 criteria 值逐项实测。
 *
 * 定位：不改迁移器/校准器行为（不 import makeCalibrationPlan、不改 migrate-calibrate.mjs）；
 * 仅调用既有纯函数 planLegacyImport / 语义对账 / buildEvaluations / 共同前缀对照，
 * 为 7.4 消融（删一本重跑）、7.8 反向轮换（补充）、7.6 判定提供可复算读数。
 * 角色（calibrate/validate）只作为标注，不进入迁移/评测计算——同一本账换角色重跑读数必然相同，
 * 这正是「反向轮换只是补充、不算独立验证」的机制原因之一。
 *
 * 只读：副本文件只 readFileSync；不写副本、不写正式 ~/.dsh-perch*；输出仅汇总数字/布尔，
 * 不含正文、事件 ID、行预览、继承抽样文本。
 *
 * 用法（在公开仓 rewrite 根目录）：
 *   node tools/migrate-calibrate-owner231.mjs run --ledger yunque|yunmei --role calibrate|validate
 *        [--waive-lines 763] [--inherited <derived-6.2 目录>] [--supplemental ABLATION|ROTATION]
 *        [--old-recall <冻结 dsh-perch-stable/lib/recall.js>] [--no-continuity] [--out F]
 *   node tools/migrate-calibrate-owner231.mjs compare --a yunque --b yunmei [--waive-a 763] [--waive-b 763] [--out F]
 *
 * core-273 NOTE 加固：
 *   - 豁免行号必须是逗号分隔的正整数；--waive-lines 只用于单本 run。compare 两本账本各行号不同，
 *     必须分开给 --waive-a / --waive-b（旧写法 compare --waive-lines 直接报错引导，不再把同一份豁免同时套两本）。
 *   - 报告只出白名单投影：copy.badLines 仅 {line, why∈固定枚举}，evaluations.selfRelation 仅两个布尔。
 *   - baselineCommit 保留为预注册基线（兼容旧读者）；preregisteredBaseline 同值新名；executedHead 记录本次实际运行的 git HEAD（拿不到为 null）。
 *   - --out 必须给路径；目标不得落在任一输入副本目录或正式数据目录 ~/.dsh-perch* 内，且以 flag:'wx' 排他创建，绝不覆盖已有文件。
 *
 * wire/cont-oracle：run 默认尝试真 continuity —— 同题集（buildRetrievalSet，qid=迁移后/旧事件同 id）冻结到 OS tmp，
 * 旧侧 tools/oracle-runner-old.mjs（冻结 6.2 searchEvents）与新侧 tools/oracle-runner-new.mjs 各起独立子进程配对，
 * 经 src/pairedci.js 算丢失率差/配对差/单侧 95% 下界后传给 buildEvaluations({continuity})。找不到冻结旧库或 runner 失败时
 * 如实 unavailable 并记 continuityRun.why；--no-continuity 可完全跳过（评估回到原 unavailable 口径）。不写副本/不写仓库。
 * wire/oracle-scope：旧侧 runner 显式传 `--read-scope owner`——旧侧先按 ledgerimport 的迁移 audience 映射过滤 raw legacy 事件，
 * 与 新侧 readScopes:['owner'] 读域对齐（只对齐读域，不改判据/阈值/题集/新系统 ACL）。
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, statSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planLegacyImport, parseLegacyLedger, LEDGER_CONVERTER_VERSION } from '../src/ledgerimport.js';
import { reconcileSemantics } from './offline/normative.js';
import { buildEvaluations, buildRetrievalSet } from './offline/migrateeval.js';
import { pairedContinuity } from './offline/pairedci.js';
import { buildInheritedView } from '../src/inheritedview.js';
import { commonEvents, comparePrefixOutputs } from './offline/calibration.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** 预注册 plan（core-230 落盘，team docs/迁移器v4-预注册计划-2026-12-20.json）里与判定有关的冻结值。 */
export const PREREGISTERED = Object.freeze({
  id: 'migrator-v4-calibration-2026-12-20',
  planHash: 'sha256:f465bb1dacc72794da5c8f478d36eb42461369ee4a3af8f4477b0eaab9ca41be',
  converterVersion: 'legacy-6.2-to-v1:1',
  criteria: Object.freeze({ gatePass: true, prefixMatch: true, hashMatchRate: 1, allowedIterations: 3, maxPrefixMismatch: 0 }),
  iterationsUsed: 0,
});
/** 卡面 core-231 指定的两份本地只读副本（不扫描其它目录、不找鱼欣）。 */
export const COPIES = Object.freeze({
  yunque: 'D:/perch/integration/2026-12-19/data-root-copy/events.legacy-62.jsonl',
  yunmei: 'D:/perch/integration/2026-12-16/backup/yunmei/events.jsonl',
});
const ROLES = ['calibrate', 'validate'];
/** core-230 预注册计划落盘时的仓库基线（core-266 修补提交）；只作来源标注，不代表实跑代码版本。实际版本见每份报告的 executedHead。 */
export const PREREGISTERED_BASELINE_COMMIT = '1f4461a97c50fa1e35c2a5dda01804f3f9346f1c';

/** 解析 --waive-lines/--waive-a/--waive-b：未给 → []；给了必须是逗号分隔的正整数（去重、保序），否则 ok:false。 */
export function parseWaiveLines(raw) {
  if (raw === undefined) return { ok: true, lines: [] };
  if (typeof raw !== 'string') return { ok: false };
  const parts = raw.split(',').map((s) => s.trim());
  if (parts.length === 0 || !parts.every((s) => /^[1-9]\d*$/.test(s))) return { ok: false };
  const lines = [...new Set(parts.map(Number))];
  if (!lines.every((n) => Number.isSafeInteger(n) && n >= 1)) return { ok: false };
  return { ok: true, lines };
}
/** run 只认 --waive-lines；compare 只认分开的 --waive-a/--waive-b（同一份豁免同时套两本不同账本会误豁免，旧写法报错引导）。 */
export function waiveOptions(mode, o) {
  const opts = o && typeof o === 'object' ? o : {};
  if (mode === 'run') {
    if (opts['waive-a'] !== undefined || opts['waive-b'] !== undefined) return { ok: false, why: 'run takes --waive-lines only (--waive-a/--waive-b are for compare)' };
    const w = parseWaiveLines(opts['waive-lines']);
    return w.ok ? { ok: true, lines: w.lines } : { ok: false, why: 'bad --waive-lines (expected comma-separated positive integers)' };
  }
  if (mode === 'compare') {
    if (opts['waive-lines'] !== undefined) return { ok: false, why: 'compare takes --waive-a and --waive-b separately; --waive-lines is only for single-ledger run' };
    const a = parseWaiveLines(opts['waive-a']);
    if (!a.ok) return { ok: false, why: 'bad --waive-a (expected comma-separated positive integers)' };
    const b = parseWaiveLines(opts['waive-b']);
    if (!b.ok) return { ok: false, why: 'bad --waive-b (expected comma-separated positive integers)' };
    return { ok: true, a: a.lines, b: b.lines };
  }
  return { ok: false, why: 'unknown mode' };
}

const BAD_LINE_WHY = Object.freeze(['bad-json', 'bad-old', 'bad-id', 'bad-raw', 'duplicate-id']);
/** 脱敏投影：坏行只带 {line, why∈固定枚举}；上游即便附加 preview/正文/事件 ID 也不外泄。 */
export function projectBadLines(badLines) {
  if (!Array.isArray(badLines)) return [];
  return badLines.map((b) => ({
    line: b && Number.isSafeInteger(b.line) && b.line >= 0 ? b.line : 0,
    why: b && typeof b.why === 'string' && BAD_LINE_WHY.includes(b.why) ? b.why : 'other',
  }));
}
/** 脱敏投影：evaluations.selfRelation 只留两个布尔（丢任何附加字段）。 */
export function projectSelfRelation(sr) {
  const s = sr && typeof sr === 'object' ? sr : {};
  return { selfEvidence: s.selfEvidence === true, relationEvidence: s.relationEvidence === true };
}
/** 本次实际运行的代码版本：git rev-parse --verify HEAD；git 不可用/非仓库/输出异常 → null（不猜、不造假）。 */
export function resolveExecutedHead({ repoDir = path.resolve(here, '..'), run = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 5000, windowsHide: true }) } = {}) {
  try {
    const r = run(['rev-parse', '--verify', 'HEAD'], repoDir);
    const out = r && r.status === 0 ? String(r.stdout || '').trim().toLowerCase() : '';
    if (/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(out)) return out;
  } catch { /* 忽略：拿不到就如实 null */ }
  return null;
}
/** 解析路径的“真实位置”：对已存在的最长前缀做 realpath，再拼回尚不存在的尾部（防 .. 与软链接绕过目录限制）。 */
function realTargetOf(p) {
  let cur = path.resolve(p); const tail = [];
  while (!existsSync(cur)) { const parent = path.dirname(cur); if (parent === cur) break; tail.unshift(path.basename(cur)); cur = parent; }
  let real = cur; try { real = realpathSync(cur); } catch { /* 保留原样 */ }
  return path.join(real, ...tail);
}
const isInsideDir = (dir, target) => { const rel = path.relative(dir, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
/** --out 安全目标解析：拒绝空路径、输入副本目录内、正式数据目录 ~/.dsh-perch* 内；返回真实绝对路径（尚未写入）。 */
export function resolveOutTarget(outPath, { copies = COPIES, cwd = process.cwd(), home = os.homedir() } = {}) {
  if (typeof outPath !== 'string' || outPath.trim() === '') throw new Error('--out requires a file path');
  const target = realTargetOf(path.resolve(cwd, outPath));
  for (const copy of Object.values(copies)) {
    const dir = realTargetOf(path.dirname(path.resolve(copy)));
    if (isInsideDir(dir, target)) throw new Error('--out must not point inside an input copy directory');
  }
  const homeReal = realTargetOf(home), rel = path.relative(homeReal, target);
  if (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep)[0].toLowerCase().startsWith('.dsh-perch')) throw new Error('--out must not point inside official ~/.dsh-perch data');
  return target;
}
/** 排他写报告：flag:'wx' 绝不覆盖已有文件；目录/已存在/权限等错误向上抛，由入口转成安全报错（退出码 2，不打印堆栈/正文）。 */
export function writeSummaryOut(outPath, result, opts = {}) {
  const target = resolveOutTarget(outPath, opts);
  writeFileSync(target, JSON.stringify(result, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  return target;
}

function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const opts = { mode, _: [] };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a.startsWith('--')) {
      const k = a.slice(2), v = rest[i + 1];
      if (v === undefined || v.startsWith('--')) { opts[k] = true; } else { opts[k] = v; i += 1; }
    } else opts._.push(a);
  }
  return opts;
}
function die(msg) { process.stderr.write(`${msg}\n`); process.exit(2); }
function loadInherited(dir) {
  const j = (p) => JSON.parse(readFileSync(`${dir}/${p}`, 'utf8'));
  return buildInheritedView({ snapshot: j('snapshot-6.2.json'), people: j('people-6.2.json'), notes: j('notes-6.2.json') });
}
const sha256Upper = (buf) => createHash('sha256').update(buf).digest('hex').toUpperCase();

/** 只保留汇总数字/布尔，过滤 planLegacyImport summary 里的预览与事件 ID。 */
function safeSummary(p) {
  const s = p.summary;
  return {
    migrated: s.migrated, rejected: s.rejected, tombstoned: s.tombstoned, pendingHuman: s.pendingHuman,
    sourceEventsTotal: s.sourceEventsTotal, sourceEvents: s.sourceEvents,
    waivedCount: s.waivedCount, waivedLines: s.waived.map((w) => w.line), waivedIgnored: s.waivedIgnored,
    byCategory: s.byCategory, failedCategories: s.failedCategories,
    references: s.references, lossy: s.lossy,
    affectedIdsCount: Array.isArray(s.affectedIds) ? s.affectedIds.length : null,
  };
}
/** 与 src/ledgerimport.js:165-166 同一哈希口径：migrated 且 sourceHash===targetHash，或 lossy 含 text-scrubbed。 */
function hashStats(p) {
  const scrubbedOk = (r) => Array.isArray(r.sourceMapping?.lossy) && r.sourceMapping.lossy.includes('text-scrubbed');
  let hashMatches = 0, scrubbedExempt = 0, hashTotal = 0;
  for (const r of p.records) {
    if (r.result !== 'migrated') continue;
    hashTotal += 1;
    if (r.sourceHash === r.targetHash) hashMatches += 1;
    else if (scrubbedOk(r)) { hashMatches += 1; scrubbedExempt += 1; }
  }
  return { hashMatches, hashTotal, scrubbedExempt };
}
/** 解析冻结旧 recall.js 路径：显式参数 > 环境 DSH_OLD_RECALL_PATH / MIG_OLD_RECALL > 本仓同级 dsh-perch-stable（兼容 .worktrees）。 */
export function resolveOldRecallFile(explicit, toolsDir = here) {
  const env = process.env.DSH_OLD_RECALL_PATH || process.env.MIG_OLD_RECALL || '';
  const chosen = typeof explicit === 'string' && explicit !== '' ? explicit : env;
  const cands = chosen !== ''
    ? [chosen]
    : [path.resolve(toolsDir, '../../dsh-perch-stable/lib/recall.js'), path.resolve(toolsDir, '../../../dsh-perch-stable/lib/recall.js')];
  for (const c of cands) {
    const r = path.resolve(c);
    for (const f of [r, path.join(r, 'recall.js'), path.join(r, 'lib', 'recall.js')]) {
      try { if (existsSync(f) && statSync(f).isFile()) return f; } catch { /* 试下一个 */ }
    }
  }
  return null;
}

/**
 * 真 continuity 编排（wire/cont-oracle）：迁移后事件 → buildRetrievalSet 同题集（qid=事件 id，critical 分组）→ 冻结到 OS tmp；
 * 旧侧 oracle-runner-old（冻结 6.2 searchEvents，rawText 写 tmp legacy 账本）+ 新侧 oracle-runner-new（tmp 迁移账本带 seq）分进程各跑一次；
 * 按「qid 本身或同文别名在 refs」判 hit（与 evaluateRetrieval 同口径）→ pairedContinuity（all / critical / non-critical）。
 * 只读入参；只写 OS tmp，finally 清理；返回汇总数字，不含正文/查询原文/事件 ID。永不抛。
 * readScope 缺省 'owner'（旧侧按迁移后 owner 读域过滤 raw legacy 事件；'legacy-all' 仅供对照：不过滤）。
 */
export function runContinuityOracle({ rawText, migratedEvents, oldRecallPath, samples = 150, toolsDir = here, readScope = 'owner' } = {}) {
  let dir = null;
  try {
    if (typeof rawText !== 'string' || !Array.isArray(migratedEvents) || migratedEvents.length === 0) return { ok: false, why: 'bad-input' };
    if (readScope !== 'owner' && readScope !== 'legacy-all') return { ok: false, why: 'bad-read-scope' };
    const recallFile = resolveOldRecallFile(oldRecallPath, toolsDir);
    if (recallFile === null) return { ok: false, why: 'old-recall-not-found' };
    const oldRunner = path.join(toolsDir, 'oracle-runner-old.mjs');
    const newRunner = path.join(toolsDir, 'oracle-runner-new.mjs');
    if (!existsSync(oldRunner) || !existsSync(newRunner)) return { ok: false, why: 'runner-missing' };
    const set = buildRetrievalSet(migratedEvents, { samples });
    const queries = set.queries.map((q) => ({ qid: q.id, query: q.query, critical: q.critical === true, category: q.critical === true ? 'critical' : 'non-critical' }));
    if (queries.length === 0) return { ok: false, why: 'no-queries' };
    dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-cont-oracle-'));
    const legacyFile = path.join(dir, 'legacy.events.jsonl');
    const migratedFile = path.join(dir, 'migrated.events.jsonl');
    const queriesFile = path.join(dir, 'queries.json');
    const oldOut = path.join(dir, 'old-results.json');
    const newOut = path.join(dir, 'new-results.json');
    writeFileSync(legacyFile, rawText, 'utf8');
    writeFileSync(migratedFile, migratedEvents.map((e, i) => JSON.stringify({ ...e, seq: i + 1 })).join('\n') + '\n', 'utf8');
    writeFileSync(queriesFile, JSON.stringify(queries), 'utf8');
    const rOld = spawnSync(process.execPath, [oldRunner, '--events', legacyFile, '--queries', queriesFile, '--out', oldOut, '--old-recall', recallFile, '--read-scope', readScope], { encoding: 'utf8', cwd: dir, env: { ...process.env, MIG_ORACLE_SIDE: 'old' } });
    if (rOld.status !== 0) return { ok: false, why: 'old-runner-failed', detail: String(rOld.stderr || '').slice(0, 240) };
    const rNew = spawnSync(process.execPath, [newRunner, '--events', migratedFile, '--queries', queriesFile, '--out', newOut], { encoding: 'utf8', cwd: dir, env: { ...process.env, MIG_ORACLE_SIDE: 'new' } });
    if (rNew.status !== 0) return { ok: false, why: 'new-runner-failed', detail: String(rNew.stderr || '').slice(0, 240) };
    const readJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
    const oldSide = readJson(oldOut), newSide = readJson(newOut);
    if (!oldSide || !Array.isArray(oldSide.results) || !newSide || !Array.isArray(newSide.results)) return { ok: false, why: 'runner-bad-output' };
    // 同文别名：新侧 body 相同 / 旧侧 text 相同的事件 id 集合都算命中 gold（evaluateRetrieval 的 gold-id-or-same-body 口径）。
    const oldEvents = parseLegacyLedger(rawText).events;
    const groupIds = (list, keyOf) => { const m = new Map(); for (const e of list) { const k = keyOf(e); if (typeof k !== 'string') continue; if (!m.has(k)) m.set(k, []); m.get(k).push(e.id); } return m; };
    const oldByText = groupIds(oldEvents, (e) => e.text);
    const newByBody = groupIds(migratedEvents, (e) => e.body);
    const oldById = new Map(oldEvents.map((e) => [e.id, e]));
    const newById = new Map(migratedEvents.map((e) => [e.id, e]));
    const oldGold = new Map(), newGold = new Map();
    for (const q of queries) {
      const ot = oldById.get(q.qid)?.text;
      oldGold.set(q.qid, typeof ot === 'string' ? (oldByText.get(ot) ?? [q.qid]) : [q.qid]);
      const nb = newById.get(q.qid)?.body;
      newGold.set(q.qid, typeof nb === 'string' ? (newByBody.get(nb) ?? [q.qid]) : [q.qid]);
    }
    const continuity = pairedContinuity({ queries, oldResults: oldSide.results, newResults: newSide.results, oldGold, newGold });
    return {
      ok: true, continuity,
      meta: {
        queryCount: queries.length, oldResultCount: oldSide.results.length, newResultCount: newSide.results.length,
        oldPid: Number.isInteger(oldSide.pid) ? oldSide.pid : null, newPid: Number.isInteger(newSide.pid) ? newSide.pid : null, mainPid: process.pid,
        separateProcesses: Number.isInteger(oldSide.pid) && Number.isInteger(newSide.pid) && oldSide.pid !== newSide.pid && oldSide.pid !== process.pid && newSide.pid !== process.pid,
        oldRecallPath: recallFile, oldReadScope: oldSide.readScope ?? null,
        oldEventsIn: Number.isInteger(oldSide.eventsIn) ? oldSide.eventsIn : null,
        oldEventsKept: Number.isInteger(oldSide.eventsKept) ? oldSide.eventsKept : null,
        oldMode: 'literal', oldWeigh: true, limit: 5, hitRule: 'gold-id-or-same-body',
      },
    };
  } catch (e) {
    return { ok: false, why: 'continuity-oracle-failed', detail: String(e && e.message ? e.message : e).slice(0, 240) };
  } finally { try { if (dir !== null) rmSync(dir, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ } }
}

function retrievalFailures(m) {
  const out = [];
  if (!(m.recallAt5 >= 0.90)) out.push('recallAt5<0.90');
  if (!(m.criticalRecallAt5 >= 0.98)) out.push('criticalRecallAt5<0.98');
  if (!(m.criticalCount > 0)) out.push('criticalCount==0');
  if (!(m.errorRecallRate <= 0.02)) out.push('errorRecallRate>0.02');
  if (!(m.provenanceAccuracy >= 0.99)) out.push('provenanceAccuracy<0.99');
  if (!(m.abstainRate >= 0.95)) out.push('abstainRate<0.95');
  if (m.unauthorizedCount !== 0) out.push('unauthorizedCount!==0');
  return out;
}

/**
 * run 模式装配（core-282 NOTE：导出并允许注入 copies/toolsDir，测试可用合成账本直接走生产装配，不碰真实副本）。
 * CLI 走默认 copies=COPIES、toolsDir=本 tools 目录；参数错误仍由 die 以退出码 2 结束（仅 CLI 路径会触发）。
 */
export function runLedger(o, { copies = COPIES, toolsDir = here } = {}) {
  const ledger = o.ledger, role = o.role;
  if (!Object.hasOwn(copies, ledger)) die(`unknown --ledger (expected yunque|yunmei): ${ledger}`);
  if (!ROLES.includes(role)) die(`unknown --role (expected calibrate|validate): ${role}`);
  const waiveLines = Array.isArray(o.waiveLines) ? o.waiveLines : [];
  const buf = readFileSync(copies[ledger]);
  const rawText = buf.toString('utf8');
  const lines = rawText.split('\n');
  const parsed = parseLegacyLedger(rawText);
  const ids = parsed.events.map((e) => e.id);

  // (a) 不带任何 evaluations 的原始 dry-run（五类 gate 的后三类必为 false，仅看数据/出处两类的原始读数）
  const bare = planLegacyImport({ rawText, waiveLines });
  if (!bare.ok) die(`planLegacyImport failed: ${bare.why}`);

  // (b) 自动评测（buildEvaluations；可选 inherited 继承视图；wire/cont-oracle：默认跑真 continuity，失败如实 unavailable）
  let inherited = null;
  if (o.inherited) inherited = loadInherited(String(o.inherited));
  let continuityInput, continuityRun;
  if (o['no-continuity'] === true) {
    continuityRun = { attempted: false, why: 'disabled-by-flag' };
  } else {
    const co = runContinuityOracle({ rawText, migratedEvents: bare.migratedEvents, oldRecallPath: typeof o['old-recall'] === 'string' ? o['old-recall'] : undefined, samples: 150, toolsDir });
    if (co.ok) { continuityInput = co.continuity; continuityRun = { attempted: true, ok: true, ...co.meta }; }
    else { continuityInput = { pairedDiffs: [], unavailable: true, reason: co.why }; continuityRun = { attempted: true, ok: false, why: co.why, detail: co.detail ?? null }; }
  }
  const evals = buildEvaluations({ events: bare.migratedEvents, sourceEvents: bare.events.filter((e) => e.id), limit: 5, samples: 150, inherited, continuity: continuityInput });
  // (c) 把真实评测结果回填给 gate（与 tools/verify-copy.mjs 同口径）
  const p = planLegacyImport({ rawText, waiveLines, evaluations: evals });
  const rec = reconcileSemantics(parsed.events, p.migratedEvents);
  const hs = hashStats(p);
  // 口径与预注册 plan 对齐（mig-f judgeCalibration）：ΣhashMatches / ΣsourceEvents；空账本记 1。
  // 无豁免时 sourceEvents 含坏行（坏行永远到不了 migrated），所以哈希率会 < 1；豁免后才是 1。
  const hashDenominator = p.summary.sourceEvents;
  const hashMatchRate = hashDenominator > 0 ? hs.hashMatches / hashDenominator : 1;
  const m = evals.retrieval.metrics;
  const checks = {
    gatePass: { expected: PREREGISTERED.criteria.gatePass, actual: p.gate.pass, ok: p.gate.pass === PREREGISTERED.criteria.gatePass },
    hashMatchRate: { expected: PREREGISTERED.criteria.hashMatchRate, actual: hashMatchRate, ok: hashMatchRate >= PREREGISTERED.criteria.hashMatchRate },
  };
  return {
    tool: 'migrate-calibrate-owner231',
    at: new Date().toISOString(),
    preregisteredPlan: { id: PREREGISTERED.id, planHash: PREREGISTERED.planHash },
    baselineCommit: PREREGISTERED_BASELINE_COMMIT, // 兼容旧读者：同 preregisteredBaseline（不是实跑版本）
    preregisteredBaseline: PREREGISTERED_BASELINE_COMMIT,
    executedHead: resolveExecutedHead(),
    ledger, role,
    supplemental: o.supplemental ? String(o.supplemental) : null,
    countsTowardPreregisteredVerdict: false, // 本执行器只出读数；最终判定由 lead/主人按 plan 汇总
    copy: { path: copies[ledger], bytes: buf.length, sha256: sha256Upper(buf), nonEmptyLines: lines.filter((l) => l.trim() !== '').length, eventsParsed: parsed.events.length, badLines: projectBadLines(parsed.badLines), duplicateIds: ids.length - new Set(ids).size },
    waiveLines, inheritedUsed: inherited ? true : false,
    continuityRun,
    converterVersion: p.converterVersion, converterVersionMatchesPlan: p.converterVersion === PREREGISTERED.converterVersion && LEDGER_CONVERTER_VERSION === PREREGISTERED.converterVersion,
    migration: safeSummary(p),
    bareGateCategories: bare.gate.categories,
    semantics: { ok: rec.ok, matched: rec.matched, missing: rec.missing.length, drifted: rec.drifted.length, extra: rec.extra.length },
    evaluations: {
      retrieval: { metrics: m, verdict: evals.retrieval.verdict, failingChecks: retrievalFailures(m), gapsCount: evals.retrieval.gaps.length },
      selfRelation: projectSelfRelation(evals.selfRelation), selfRelationCounts: evals.meta.selfRelationCounts,
      continuity: { pairedDiffsCount: evals.continuity.pairedDiffs.length, unavailable: evals.continuity.unavailable === true, reason: evals.continuity.reason,
        ...(evals.continuity.pairedDiffs.length > 0 ? { pairedDiffs: evals.continuity.pairedDiffs } : {}) },
      gapsCount: evals.gaps.length,
      inheritedCounts: evals.inherited ? evals.inherited.counts : null,
    },
    gate: { pass: p.gate.pass, categories: p.gate.categories, failedCategories: p.gate.failedCategories, reason: p.gate.reason },
    hash: { ...hs, hashDenominator, hashMatchRate },
    checks,
    ledgerMeetsGatePass: checks.gatePass.ok,
    allPerLedgerChecksOk: checks.gatePass.ok && checks.hashMatchRate.ok,
  };
}

/**
 * compare 两本账本：豁免行号必须分开传（waiveA 只作用于 a，waiveB 只作用于 b）。
 * copies 可注入（测试用合成账本）；参数非法/迁移失败抛 Error，由 CLI 入口转成退出码 2。
 * 报告字段 waiveLines 形状为 { a: number[], b: number[] }（不再有共享的一份豁免）。
 */
export function compareLedgers(a, b, waiveA, waiveB, { copies = COPIES, plan = planLegacyImport } = {}) {
  if (!Object.hasOwn(copies, a)) throw new Error(`unknown --a: ${a}`);
  if (!Object.hasOwn(copies, b)) throw new Error(`unknown --b: ${b}`);
  const wa = Array.isArray(waiveA) ? waiveA : [], wb = Array.isArray(waiveB) ? waiveB : [];
  const mig = (k, waiveLines) => { const p = plan({ rawText: readFileSync(copies[k], 'utf8'), waiveLines }); if (!p.ok) throw new Error(`planLegacyImport failed: ${p.why}`); return p.migratedEvents; };
  const A = mig(a, wa), B = mig(b, wb);
  const c = commonEvents(A, B);
  const mism = comparePrefixOutputs(A, B);
  const fieldHistogram = {};
  for (const mm of mism) for (const f of mm.fields) fieldHistogram[f] = (fieldHistogram[f] ?? 0) + 1;
  const within = mism.length <= PREREGISTERED.criteria.maxPrefixMismatch;
  return {
    tool: 'migrate-calibrate-owner231', mode: 'compare', at: new Date().toISOString(),
    preregisteredPlan: { id: PREREGISTERED.id, planHash: PREREGISTERED.planHash },
    baselineCommit: PREREGISTERED_BASELINE_COMMIT, // 兼容旧读者：同 preregisteredBaseline（不是实跑版本）
    preregisteredBaseline: PREREGISTERED_BASELINE_COMMIT,
    executedHead: resolveExecutedHead(),
    a, b, waiveLines: { a: wa, b: wb },
    common: c.common.length, aOnly: c.aOnly.length, bOnly: c.bOnly.length,
    mismatches: mism.length, mismatchFields: fieldHistogram,
    expectedMaxPrefixMismatch: PREREGISTERED.criteria.maxPrefixMismatch,
    prefixMatch: within,
    note: '匹配键 = 源事件 ID + 正文字节哈希（bodyKeyOf）；同键事件比较规范化语义投影（忽略迁移元数据）。仅数字，不含键/正文。',
  };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const o = parseArgs(process.argv.slice(2));
  let result;
  if (o.mode === 'run') {
    const w = waiveOptions('run', o); if (!w.ok) die(w.why);
    result = runLedger({ ...o, waiveLines: w.lines });
  } else if (o.mode === 'compare') {
    const w = waiveOptions('compare', o); if (!w.ok) die(w.why);
    try { result = compareLedgers(o.a, o.b, w.a, w.b); } catch (e) { die(String(e && e.message ? e.message : e)); }
  } else die('usage: node tools/migrate-calibrate-owner231.mjs run --ledger yunque|yunmei --role calibrate|validate [--waive-lines 763] [--inherited DIR] [--supplemental LABEL] [--old-recall PATH] [--no-continuity] [--out F]\n       node tools/migrate-calibrate-owner231.mjs compare --a yunque --b yunmei [--waive-a 763] [--waive-b 763] [--out F]\n       (--waive-lines is single-ledger run only; compare needs separate --waive-a/--waive-b; --out creates a new file only, never inside input copies or ~/.dsh-perch*)');
  if (o.out !== undefined) {
    try { writeSummaryOut(o.out, result); } catch (e) {
      const msg = e && e.code === 'EEXIST' ? 'file already exists' : e && e.code === 'ENOENT' ? 'parent directory does not exist' : String(e && e.message ? e.message : e);
      die(`--out refused: ${msg}`);
    }
  }
  process.stdout.write(JSON.stringify(result, null, 1) + '\n');
  process.exit(0);
}
