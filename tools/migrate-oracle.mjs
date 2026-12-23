#!/usr/bin/env node
// M4 · 独立 oracle 差分 CLI（分进程对照）：
//   node tools/migrate-oracle.mjs --mode queries --events F --out Q [--limit N]
//   node tools/migrate-oracle.mjs --mode run --queries Q --old-runner SCRIPT --new-runner SCRIPT --old-events F --new-events F --out REPORT
// 两侧 runner 各起一个独立 node 子进程（不共享库/内存），协议：--events F --queries Q --out R；R = {pid, results:[{qid,found,refs,leak?,expectedAbstain?}]}。
// 旧侧冻结 6.2 重放器不在本仓默认路径：--old-runner 必须由调用方显式指定（可传 tools/oracle-runner-old.mjs 并配置冻结旧库；缺失即报 old-runner-required，不造假）。新侧内置 tools/oracle-runner-new.mjs。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { diffQueries, historyQueries } from './offline/migratediff.js';

const here = path.dirname(fileURLToPath(import.meta.url));
function parse() { const argv = process.argv.slice(2), o = {}; for (let i = 0; i < argv.length; i += 2) { if (!argv[i].startsWith('--') || argv[i + 1] === undefined) return null; o[argv[i].slice(2)] = argv[i + 1]; } return o; }
const bail = (code, msg) => { process.stderr.write(`${typeof msg === 'string' ? msg : JSON.stringify(msg)}\n`); process.exit(code); };
const opts = parse();
if (!opts || !opts.mode) bail(2, 'usage: --mode queries|run ...');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
/** 读事件：整文件是 JSON 数组则用之；否则按 JSONL 逐行（坏行跳过，留给评测链报告）。 */
const readEventsLoose = (f) => {
  const text = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  try { const j = JSON.parse(text); if (Array.isArray(j)) return j; } catch { /* JSONL */ }
  const out = [];
  for (const line of text.split('\n')) { if (!line.trim()) continue; try { const e = JSON.parse(line); if (e && typeof e === 'object') out.push(e); } catch { /* 跳过坏行 */ } }
  return out;
};

if (opts.mode === 'queries') {
  if (!opts.events || !opts.out) bail(2, 'usage: --mode queries --events F --out Q [--limit N]');
  try {
    const events = readEventsLoose(opts.events);
    const limit = opts.limit !== undefined && /^\d+$/.test(opts.limit) ? Number(opts.limit) : 300;
    const qs = historyQueries(Array.isArray(events) ? events : [], { limit });
    fs.writeFileSync(opts.out, JSON.stringify(qs, null, 2), 'utf8');
    console.log(JSON.stringify({ ok: true, queries: qs.length, out: opts.out }));
    process.exit(0);
  } catch (e) { bail(1, `queries failed: ${e && e.message ? e.message : e}`); }
}

if (opts.mode === 'run') {
  if (!opts.queries || !opts['old-runner'] || !opts['new-runner'] || !opts['old-events'] || !opts['new-events'] || !opts.out) bail(2, 'usage: --mode run --queries Q --old-runner S --new-runner S --old-events F --new-events F --out REPORT');
  const oldRunner = path.resolve(opts['old-runner']);
  if (!fs.existsSync(oldRunner)) { console.log(JSON.stringify({ ok: false, why: 'old-runner-required', note: '冻结 6.2 重放器适配脚本需显式指定 --old-runner（可用 tools/oracle-runner-old.mjs 并配置冻结旧库）' })); process.exit(2); }
  const newRunner = path.resolve(opts['new-runner'] ?? path.join(here, 'oracle-runner-new.mjs'));
  if (!fs.existsSync(newRunner)) bail(2, 'new-runner-missing');
  const dir = path.dirname(path.resolve(opts.out));
  fs.mkdirSync(dir, { recursive: true });
  const runSide = (side, runner, eventsFile) => {
    const outFile = path.join(dir, `.oracle-${side}-${process.pid}.json`);
    try { fs.unlinkSync(outFile); } catch { /* 无残留 */ }
    const r = spawnSync(process.execPath, [runner, '--events', eventsFile, '--queries', opts.queries, '--out', outFile], { encoding: 'utf8', cwd: process.cwd(), env: { ...process.env, MIG_ORACLE_SIDE: side } });
    if (r.status !== 0) throw new Error(`${side}-runner-failed:${r.status}:${(r.stderr || '').slice(0, 200)}`);
    const parsed = readJson(outFile);
    try { fs.unlinkSync(outFile); } catch { /* 忽略 */ }
    const results = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.results) ? parsed.results : null;
    if (!results) throw new Error(`${side}-runner-bad-output`);
    return { results, pid: Array.isArray(parsed) ? null : parsed.pid ?? null };
  };
  let oldSide, newSide;
  try { oldSide = runSide('old', oldRunner, opts['old-events']); newSide = runSide('new', newRunner, opts['new-events']); }
  catch (e) { console.log(JSON.stringify({ ok: false, why: 'runner-failed', detail: String(e && e.message ? e.message : e).slice(0, 300) })); process.exit(2); }
  let queries;
  try { queries = readJson(opts.queries); } catch { bail(2, 'bad-queries'); }
  const report = diffQueries(queries, oldSide.results, newSide.results);
  report.meta = { oracle: 'v4-diff', oldPid: oldSide.pid, newPid: newSide.pid, mainPid: process.pid, separateProcesses: oldSide.pid !== null && newSide.pid !== null && oldSide.pid !== newSide.pid && oldSide.pid !== process.pid && newSide.pid !== process.pid, historyReplay: Array.isArray(queries) && queries.some((q) => q && q.origin === 'history') };
  fs.writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ ok: report.ok, summary: report.summary, meta: report.meta, out: opts.out }));
  process.exit(report.ok && !report.summary.fail ? 0 : 1);
}
bail(2, `unknown mode: ${opts.mode}`);
