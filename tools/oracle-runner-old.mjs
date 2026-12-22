#!/usr/bin/env node
// M4 · 旧侧 oracle runner（分进程、独立入口）：只从配置的冻结 6.2 `lib/recall.js` 取 `searchEvents`，
// 读 raw legacy 账本 + 同题集 JSON → 旧 literal（weigh=true、top5、solidIds=[]、固定 now）→ 结果 JSON。
// 协议与 oracle-runner-new 同形：--events F --queries Q --out R；R = { pid, side:'old', results:[{qid,found,refs}] }。
// 冻结旧库：--old-recall PATH（recall.js 文件，或其 lib 目录，或仓库根）| 环境 DSH_OLD_RECALL_PATH / MIG_OLD_RECALL |
// 缺省找本仓同级 dsh-perch-stable/lib/recall.js（兼容主仓与 .worktrees 布局）。只读该目录，不写入。
// 读域（wire/oracle-scope）：--read-scope owner → 调旧 searchEvents 前先按 src/ledgerimport.js 的迁移 audience 映射
// 过滤 raw legacy 事件（legacyVisibleToOwner：迁移后 owner 可见的 public + owner 保留，person:<他人> 等排除），
// 与被迁移后 readScopes:['owner'] 的新侧读域对齐；缺省 legacy-all（不过滤，保持原 raw 重放行为）。
// 协议 fail-closed（core-275）：只有合法 `{ rows: Array }` 才算旧侧可用（`{ rows: [] }` = 合法零命中，exit 0）；
// searchEvents 抛错、返回 null/非对象、缺 rows、rows 非数组 → 非零退出（exit 1）+ stderr 安全码 `old-search-failed: <reason>`，
// 不写结果文件、不打印原始错误消息/账本正文/查询原文（避免被当成「旧侧零命中」误算成新侧检索改善）。
// core-282：r.rows 只读一次存进局部变量，Array.isArray 校验与 rows.map 消费都用这同一份局部数组；消费阶段抛错也只报 bad-result。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { legacyVisibleToOwner } from '../src/ledgerimport.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2); const opts = {};
for (let i = 0; i < argv.length; i += 2) { if (!argv[i].startsWith('--') || argv[i + 1] === undefined) { process.stderr.write('bad-args\n'); process.exit(2); } opts[argv[i].slice(2)] = argv[i + 1]; }
if (!opts.events || !opts.queries || !opts.out) { process.stderr.write('usage: node tools/oracle-runner-old.mjs --events F --queries Q --out R [--old-recall PATH] [--read-scope owner|legacy-all]\n'); process.exit(2); }
const readScope = opts['read-scope'] === undefined ? 'legacy-all' : opts['read-scope'];
if (readScope !== 'owner' && readScope !== 'legacy-all') { process.stderr.write(`bad-read-scope: ${readScope}（--read-scope 只认 owner|legacy-all）\n`); process.exit(2); }

/** core-275：旧侧 search 协议异常（只带安全原因码，不带原始错误消息/账本正文）→ exit 1。 */
class OldSearchFailed extends Error {
  constructor(reason) { super(`old-search-failed: ${reason}`); this.name = 'OldSearchFailed'; }
}

/** 解析冻结旧 recall.js：显式参数/环境变量优先（只认给定路径），否则找本仓同级的 dsh-perch-stable。 */
function resolveRecallFile() {
  const env = process.env.DSH_OLD_RECALL_PATH || process.env.MIG_OLD_RECALL || '';
  const explicit = opts['old-recall'] || env;
  const cands = explicit
    ? [explicit]
    : [path.resolve(here, '../../dsh-perch-stable/lib/recall.js'), path.resolve(here, '../../../dsh-perch-stable/lib/recall.js')];
  for (const c of cands) {
    const r = path.resolve(c);
    for (const f of [r, path.join(r, 'recall.js'), path.join(r, 'lib', 'recall.js')]) {
      try { if (fs.statSync(f).isFile()) return f; } catch { /* 试下一个 */ }
    }
  }
  return null;
}

/** 读 raw legacy 账本：整文件 JSON 数组或 JSONL；与冻结 6.2 store.readEvents 一样跳过坏行与无 id 的行。 */
function readLegacyEvents(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const keep = (e) => e !== null && typeof e === 'object' && !Array.isArray(e) && Boolean(e.id);
  try { const j = JSON.parse(text); if (Array.isArray(j)) return j.filter(keep); } catch { /* JSONL */ }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { const e = JSON.parse(line); if (keep(e)) out.push(e); } catch { /* 跳过坏行 */ }
  }
  return out;
}

try {
  const recallFile = resolveRecallFile();
  if (recallFile === null) {
    process.stderr.write('old-recall-not-found: 用 --old-recall 或 DSH_OLD_RECALL_PATH 指向冻结的 dsh-perch-stable/lib/recall.js\n');
    process.exit(2);
  }
  const mod = await import(pathToFileURL(recallFile).href);
  const searchEvents = mod.searchEvents;
  if (typeof searchEvents !== 'function') {
    process.stderr.write('old-recall-bad-module: 冻结旧 recall.js 缺少 searchEvents 导出\n');
    process.exit(2);
  }
  const rawEvents = readLegacyEvents(opts.events);
  // 读域过滤：只给旧 searchEvents 看迁移后 owner 可见的事件；时钟仍按 raw 账本最大 ts 算，不因过滤漂移。
  const events = readScope === 'owner' ? rawEvents.filter(legacyVisibleToOwner) : rawEvents;
  const queries = JSON.parse(fs.readFileSync(opts.queries, 'utf8').replace(/^\uFEFF/, ''));
  // 确定性重放时钟：账本最大 ts + 1 天（literal 不用新鲜度；仅让 rows 的 ago 等字段不随挂钟漂）。
  let now = 0;
  for (const ev of rawEvents) { const ts = Date.parse(ev && ev.ts); if (Number.isFinite(ts) && ts > now) now = ts; }
  now += 86400000;
  const results = [];
  for (const q of Array.isArray(queries) ? queries : []) {
    if (!q || typeof q.qid !== 'string' || typeof q.query !== 'string') continue;
    // 调旧 searchEvents：抛错只报安全码，不携带原始 message（可能夹带账本/查询正文）。
    let r;
    try {
      r = searchEvents(events, q.query, { mode: 'literal', weigh: true, limit: 5, now, solidIds: [] });
    } catch {
      throw new OldSearchFailed('search-threw');
    }
    // 协议校验：合法返回必须是对象且 rows 为数组；{ rows: [] } 合法（零命中），其余一律异常。
    // 只读一次 r.rows 存进局部变量，校验与消费都用这同一个局部数组（防 getter 首次返数组、再次读返回 null/抛错）。
    let rows;
    try {
      if (r === null || typeof r !== 'object') throw new OldSearchFailed('bad-result');
      rows = r.rows;
      if (!Array.isArray(rows)) throw new OldSearchFailed('bad-result');
    } catch (e) {
      if (e instanceof OldSearchFailed) throw e;
      throw new OldSearchFailed('bad-result'); // 读 r.rows 时 getter 抛错也不外带原始 message
    }
    // 消费阶段（元素 id getter / Proxy 等抛错）同样只报安全码，不外带可能夹带正文的原始 message。
    let refs;
    try {
      refs = rows.map((h) => h && h.id).filter((id) => typeof id === 'string');
    } catch {
      throw new OldSearchFailed('bad-result');
    }
    results.push({ qid: q.qid, found: refs.length > 0, refs });
  }
  fs.writeFileSync(opts.out, JSON.stringify({ pid: process.pid, side: 'old', readScope, eventsIn: rawEvents.length, eventsKept: events.length, results }), 'utf8');
  process.exit(0);
} catch (e) {
  if (e instanceof OldSearchFailed) process.stderr.write(`${e.message}\n`);
  else process.stderr.write(`oracle-runner-old failed: ${e && e.message ? e.message : e}\n`);
  process.exit(1);
}
