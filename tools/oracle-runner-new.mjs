#!/usr/bin/env node
// M4 · 新侧 oracle runner（分进程、独立入口）：读迁移后账本 + 查询 → owner 读域 search → 结果 JSON。
// 协议：--events F --queries Q --out R；R = { pid, side:'new', results:[{qid,found,refs}] }。
import fs from 'node:fs';
import { readEvents } from '../src/snapshot.js';
import { search } from '../src/search.js';
const argv = process.argv.slice(2); const opts = {};
for (let i = 0; i < argv.length; i += 2) { if (!argv[i].startsWith('--') || argv[i + 1] === undefined) { process.stderr.write('bad-args\n'); process.exit(2); } opts[argv[i].slice(2)] = argv[i + 1]; }
if (!opts.events || !opts.queries || !opts.out) { process.stderr.write('usage: node tools/oracle-runner-new.mjs --events F --queries Q --out R\n'); process.exit(2); }
try {
  const events = readEvents(opts.events);
  const queries = JSON.parse(fs.readFileSync(opts.queries, 'utf8'));
  const results = [];
  for (const q of Array.isArray(queries) ? queries : []) {
    if (!q || typeof q.qid !== 'string' || typeof q.query !== 'string') continue;
    const r = search(events, q.query, { limit: 5, readScopes: ['owner'] });
    const refs = (Array.isArray(r?.results) ? r.results : []).map((h) => h && h.id).filter((id) => typeof id === 'string');
    results.push({ qid: q.qid, found: refs.length > 0, refs, expectedAbstain: q.expectedAbstain === true });
  }
  fs.writeFileSync(opts.out, JSON.stringify({ pid: process.pid, side: 'new', results }), 'utf8');
  process.exit(0);
} catch (e) { process.stderr.write(`oracle-runner-new failed: ${e && e.message ? e.message : e}\n`); process.exit(1); }
