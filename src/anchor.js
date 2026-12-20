/** 第 1 层 · 账本锚点：把「这一刻账本的尾巴是哪一条」记在账本之外的旁证文件里（`anchor.json`），
 * 用来发现截尾 / 整体回滚 / 同长换内容 / 末行半截。检测器只报事实：不修账本、不删锚点、不猜；
 * 锚点不是事件、永远不进账本，也不能反过来证明链一定对。
 * `root_hash` = 锚定时刻末条事件的 `self_hash`（链头；B1 §2 只写了字段名，口径见 core-059 §七.1）。 */
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { fail } from './errors.js';
import { openLedger } from './ledger.js';

const ANCHOR_FORMAT = 1; // 锚点文件自己的格式版本，和账本格式版本各管各的
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFileArg = (value) => typeof value === 'string' && value !== '';
const whyOf = (cause) => (cause instanceof Error ? cause.message : String(cause));

/** 锚点字段不合法：一律 E_LEDGER_PARSE —— 锚点坏了要人知道，不能当没有。 */
function badAnchor(file, why) {
  fail('E_LEDGER_PARSE', `锚点文件不合法（${file}）：${why}`, { context: { file, why } });
}

/** now() 给出的时间转成 ISO 串；给不出合法时间就拒（和 event.js 的 recordedAt 同一口径）。 */
function createdAtOf(now) {
  let raw;
  try { raw = now(); } catch (cause) { fail('E_BAD_ARGUMENT', 'now() 没给出时间，锚点时间补不出来', { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', 'now() 给出的不是能用的时间，锚点时间补不出来');
  return time.toISOString();
}

/** 读锚点：不存在 → `{ exists:false }`（不是错）；坏 JSON / 字段不合法 → 抛 E_LEDGER_PARSE。 */
export function readAnchor({ file } = {}) {
  if (!isFileArg(file)) fail('E_BAD_ARGUMENT', 'readAnchor：file 必须是锚点文件的路径');
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (cause) {
    if (cause?.code === 'ENOENT') return { exists: false };
    fail('E_LEDGER_PARSE', `锚点读不出来：${file}`, { cause, context: { file } });
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    badAnchor(file, `JSON 解析失败：${whyOf(cause)}`);
  }
  if (!isPlainObject(parsed)) badAnchor(file, '不是一个对象');
  const { format, seq, root_hash: rootHash, created_at: createdAt } = parsed;
  if (!Number.isInteger(format) || format < 1) badAnchor(file, `format 必须是 ≥1 的整数，收到 ${JSON.stringify(format)}`);
  if (!Number.isInteger(seq) || seq < 1) badAnchor(file, `seq 必须是 ≥1 的整数，收到 ${JSON.stringify(seq)}`);
  if (typeof rootHash !== 'string' || rootHash === '') badAnchor(file, 'root_hash 必须是非空字符串');
  if (typeof createdAt !== 'string' || createdAt === '' || Number.isNaN(Date.parse(createdAt))) {
    badAnchor(file, `created_at 必须是能被 Date.parse 读出来的非空时间，收到 ${JSON.stringify(createdAt)}`);
  }
  return { exists: true, format, seq, root_hash: rootHash, created_at: createdAt };
}

/**
 * 写锚点：空账本或账本末条坏了（partial / self_hash 不可用）都拒锚，且不碰已有锚点；临时文件 → fsync → rename 覆盖，失败抛 E_LEDGER_APPEND。
 * `expected`（可选，core-242 加固）：刚校验通过的那对账本尾 `{ seq, root_hash }`。给了就要求当前账本尾与它逐项相同，
 * 否则拒写（抛 E_LEDGER_APPEND，旧锚点不动）——校验之后账本被并发追加/改写时，绝不把没校验过的尾巴落成锚点。
 * 落盘内容只取 expected 绑定过的 (seq, root_hash)，因此锚点文件里始终是校验过的那条尾；之后账本再增长只会让它显得稍旧（正常）。
 */
export function writeAnchor({ file, ledgerFile, now = () => new Date(), format = ANCHOR_FORMAT, expected = null } = {}) {
  if (!isFileArg(file)) fail('E_BAD_ARGUMENT', 'writeAnchor：file 必须是锚点文件的路径');
  if (!isFileArg(ledgerFile)) fail('E_BAD_ARGUMENT', 'writeAnchor：ledgerFile 必须是账本文件的路径');
  if (!Number.isInteger(format) || format < 1) fail('E_BAD_ARGUMENT', `writeAnchor：format 必须是 ≥1 的整数，收到 ${String(format)}`);
  let expectSeq = null;
  let expectHash = null;
  if (expected !== null && expected !== undefined) {
    if (!isPlainObject(expected) || !Number.isInteger(expected.seq) || expected.seq < 1
      || typeof expected.root_hash !== 'string' || expected.root_hash === '') {
      fail('E_BAD_ARGUMENT', 'writeAnchor：expected 必须是 { seq: ≥1 的整数, root_hash: 非空字符串 }');
    }
    expectSeq = expected.seq;
    expectHash = expected.root_hash;
  }
  const tail = openLedger({ file: ledgerFile }).tail();
  if (tail.seq === 0) fail('E_BAD_ARGUMENT', `账本还没有可锚的条目：${ledgerFile}`, { context: { ledgerFile } });
  // 末行半截 / 末条 self_hash 不可用 = 账本坏了：拿它落锚点会写出一份 readAnchor 自己都读不回来的旁证，还覆盖掉旧锚点。
  if (tail.partial || typeof tail.self_hash !== 'string' || tail.self_hash === '') {
    fail('E_LEDGER_PARSE', `账本末条不完整或末条 self_hash 不可用，先修账本再落锚点：${ledgerFile}`, { context: { ledgerFile } });
  }
  // 与已校验的快照绑定：账本尾在校验之后变过（追加 / 截尾 / 同长替换）就不写，宁可不刷新也不落一份没验过的锚。
  if (expectSeq !== null && (tail.seq !== expectSeq || tail.self_hash !== expectHash)) {
    fail('E_LEDGER_APPEND', `账本尾与已校验的快照不一致，拒绝刷新锚点：${ledgerFile}`, {
      context: { ledgerFile, expectedSeq: expectSeq, actualSeq: tail.seq },
    });
  }
  const anchor = { format, seq: tail.seq, root_hash: tail.self_hash, created_at: createdAtOf(now) };
  const text = `${JSON.stringify(anchor)}\n`;
  const temp = `${file}.tmp-${process.pid}`; // 同目录：rename 才是同卷的原子替换
  let fd;
  try {
    fd = openSync(temp, 'w');
    if (writeSync(fd, text) !== Buffer.byteLength(text)) throw new Error('写入字节数对不上（短写）');
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temp, file);
  } catch (cause) {
    if (fd !== undefined) try { closeSync(fd); } catch { /* 忽略 */ }
    try { unlinkSync(temp); } catch { /* 临时文件没建 / 已改名，都不影响结论 */ }
    fail('E_LEDGER_APPEND', `锚点写不进去：${file}`, { cause, context: { file } });
  }
  return anchor;
}

/** 查锚点：**永不抛**。没有锚点就如实说没验过（ok:true + 空 problems + anchor.exists:false）。 */
export function checkAnchor({ anchorFile, ledgerFile } = {}) {
  const problems = [];
  let tail = null;
  let anchor = { exists: false };
  try {
    tail = openLedger({ file: ledgerFile }).tail();
  } catch (cause) {
    problems.push({ code: 'ledger-unreadable', why: `账本读不出来：${whyOf(cause)}` });
  }
  try {
    anchor = readAnchor({ file: anchorFile });
  } catch (cause) {
    // 锚点文件在但读不懂：记成问题，不当作「没有锚点」。
    anchor = { exists: true, unreadable: true };
    problems.push({ code: 'anchor-unreadable', why: `锚点读不出来：${whyOf(cause)}` });
  }
  if (!anchor.exists) return { ok: problems.length === 0, problems, anchor, tail };
  // 账本本身读不出来时 tail 是 null：已记 problem，不再猜是截尾还是回滚。
  if (tail?.exists === false) {
    problems.push({ code: 'rollback', why: `锚点说有 ${anchor.seq} 条，账本文件却不见了：${String(ledgerFile)}` });
  } else if (tail !== null) {
    if (tail.partial) problems.push({ code: 'partial', why: `末行不完整（最后一条完整的是 ${tail.seq}）` });
    if (tail.seq < anchor.seq) {
      problems.push({ code: 'truncated', why: `账本只剩 ${tail.seq} 条，锚点记的是 ${anchor.seq} 条` });
    } else if (tail.seq === anchor.seq && tail.self_hash !== anchor.root_hash) {
      problems.push({ code: 'replaced', why: `同是 ${anchor.seq} 条，但末条 self_hash 与锚点 root_hash 不同` });
    }
    // tail.seq > anchor.seq = 锚点之后又长了，正常。
  }
  return { ok: problems.length === 0, problems, anchor, tail };
}

/**
 * 链校验 + 锚点校验一次做完，问题合并去重（同一 seq 同一 why 只留一条）。**永不抛**。
 * `tail`（core-242 加固）：本次校验通过、且能绑定到同一账本尾时的 `{ seq, root_hash }`，供 writeAnchor({ expected })
 * 使用；任何一项对不上（校验有问题 / 末尾不完整 / 校验期间账本又变了导致条数与尾巴不符）→ null，调用方不得刷新锚点。
 */
export function verifyLedger({ ledgerFile, anchorFile, afterChain } = {}) {
  let chain;
  try {
    chain = openLedger({ file: ledgerFile }).verifyChain();
  } catch (cause) {
    chain = { ok: false, entries: 0, problems: [{ seq: null, why: `账本读不出来：${whyOf(cause)}` }] };
  }
  // 仅测试注入点：模拟链校验完成、checkAnchor 读账本之前的交错（生产调用不传）
  if (typeof afterChain === 'function') { try { afterChain(); } catch { /* 注入回调自身的错不影响校验结论 */ } }
  const checked = checkAnchor({ anchorFile, ledgerFile });
  const seen = new Set();
  const problems = [];
  for (const problem of [...chain.problems, ...checked.problems]) {
    const entry = problem.code === undefined ? { seq: problem.seq ?? null, why: problem.why } : { code: problem.code, why: problem.why };
    const key = `${entry.seq ?? ''}\u0000${entry.why}`;
    if (seen.has(key)) continue;
    seen.add(key);
    problems.push(entry);
  }
  const ok = problems.length === 0;
  const tail = checked.tail;
  // 绑定：checkAnchor 读到的尾必须与 verifyChain 本次实际校验过的末条同 seq 且同 self_hash（不能只比条数）
  const verified = chain.verifiedTail && typeof chain.verifiedTail === 'object' ? chain.verifiedTail : null;
  const bound = ok && chain.ok === true && chain.entries > 0 && verified !== null
    && verified.seq === chain.entries && typeof verified.root_hash === 'string' && verified.root_hash !== ''
    && tail !== null && typeof tail === 'object'
    && tail.exists !== false && tail.partial === false && Number.isInteger(tail.seq) && tail.seq === chain.entries
    && typeof tail.self_hash === 'string' && tail.self_hash !== '' && tail.self_hash === verified.root_hash
    ? { seq: tail.seq, root_hash: tail.self_hash } : null;
  return { ok, entries: chain.entries, problems, chain, anchor: checked.anchor, tail: bound };
}
