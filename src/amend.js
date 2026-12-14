/**
 * 第 1 层 · 删改程序（B1 §3）：三种合法改动 —— 系统更正（追加 correction）、隐私删除（正文清空成墓碑 +
 * deleted 审计 + derived-invalidated）、派生失效只追加事件。
 * 只追加：correction 绝不覆盖原事件，派生时按后写覆盖解释（派生实现归 061）；
 * 墓碑是 B1 明文例外 —— 只把目标行 body 改成 ''，body_hash / self_hash 原样保留（self_hash 不含 body），
 * 该行其它字段与其它行逐字节不变，写回用同目录 tmp + fsync + rename 原子替换；
 * 只有主人能删（by:'owner' 且 confirm:true）；ACL 字段 source / audience 不可被任何校正覆盖。
 * 失败先校验、后动文件：所有抛错路径账本字节不变；异常统一 PerchError。
 */
import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { canonicalize, makeEvent } from './event.js';
import { fail } from './errors.js';
import { openLedger } from './ledger.js';

const CORRECTABLE = new Set(['body', 'refs', 'tags', 'inferred', 'fidelity', 'action', 'taint', 'taint_refs']);
const FORBIDDEN = new Set(['source', 'audience', 'seq', 'id', 'type', 'ts', 'recorded_at', 'self_hash', 'prev_hash', 'body_hash']);
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFileArg = (value) => typeof value === 'string' && value !== '';
const isSeq = (value) => Number.isInteger(value) && value >= 1;
const isReason = (value) => typeof value === 'string' && value.trim() !== '';

/** now() 给出的时间转成 ISO 串；给不出合法时间就拒（与 event.js 同一口径）。 */
function nowIso(now) {
  let raw;
  try { raw = now(); } catch (cause) { fail('E_BAD_ARGUMENT', 'now() 没给出时间，账本时间补不出来', { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', 'now() 给出的不是能用的时间，账本时间补不出来');
  return time.toISOString();
}

/** 逐行读出账本（保留原始行文本，好让其它行逐字节不变）；文件不存在 = 空账本；坏一行就 E_LEDGER_PARSE。 */
function readEntries(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (cause) {
    if (cause?.code === 'ENOENT') return [];
    fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
  }
  if (raw === '') return [];
  const bad = (why) => fail('E_LEDGER_PARSE', `账本读不出来（${file}）：${why}`, { context: { file, why } });
  if (!raw.endsWith('\n')) bad('末行没有以换行结尾（写到一半？）');
  return raw.slice(0, -1).split('\n').map((text) => {
    let event;
    try { event = JSON.parse(text); } catch (cause) { bad(`JSON 解析失败：${cause.message}`); }
    if (!isPlainObject(event) || !isSeq(event.seq)) bad('有一行不是带 seq 的事件');
    return { text, event };
  });
}

/** 同目录临时文件 + fsync + rename 原子替换整个文件；失败清理临时文件并抛 E_LEDGER_APPEND。 */
function writeAtomic(file, text) {
  const temp = `${file}.tmp-${process.pid}`;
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
    fail('E_LEDGER_APPEND', `账本写不进去：${file}`, { cause, context: { file } });
  }
}

/** 新追加的删改类事件的公共字段；source / audience 由调用方按规则给。 */
function amendInput({ type, target, sourceKind, body, refs, time }) {
  return {
    id: `ev-${randomUUID()}`,
    turn_id: target.turn_id,
    type,
    ts: time,
    recorded_at: time,
    body,
    refs,
    source: { kind: sourceKind, person_id: null },
    audience: target.audience,
  };
}

/** 系统/主人更正：追加一条 correction（refs 指目标），原事件一个字节都不动。返回新追加的 correction 事件。 */
export function correctEvent({ file, targetSeq, patch, reason, by = 'system', now = () => new Date() } = {}) {
  if (!isFileArg(file)) fail('E_BAD_ARGUMENT', 'correctEvent：file 必须是账本文件的路径');
  if (!isSeq(targetSeq)) fail('E_BAD_ARGUMENT', 'correctEvent：targetSeq 必须是 ≥1 的整数');
  if (!isPlainObject(patch)) fail('E_BAD_ARGUMENT', 'correctEvent：patch 必须是普通对象');
  const keys = Object.keys(patch);
  if (keys.length === 0) fail('E_BAD_ARGUMENT', 'correctEvent：patch 不能为空');
  for (const key of keys) {
    if (FORBIDDEN.has(key)) {
      const acl = key === 'source' || key === 'audience';
      fail('E_BAD_ARGUMENT', `correctEvent：${key} 不可更正${acl ? '（ACL 字段只能以新事件表达）' : ''}`, { context: { field: key } });
    }
    if (!CORRECTABLE.has(key)) fail('E_BAD_ARGUMENT', `correctEvent：${key} 不是可更正字段`, { context: { field: key } });
  }
  if (by !== 'system' && by !== 'owner') fail('E_BAD_ARGUMENT', "correctEvent：by 只能是 'system' 或 'owner'");
  if (!isReason(reason)) fail('E_BAD_ARGUMENT', 'correctEvent：reason 必须是非空字符串');
  const target = readEntries(file).find((entry) => entry.event.seq === targetSeq)?.event;
  if (!target) fail('E_BAD_ARGUMENT', `correctEvent：账本里没有 seq=${targetSeq} 的事件`);
  if (target.body === '') fail('E_BAD_ARGUMENT', `correctEvent：seq=${targetSeq} 已是墓碑，不能再更正`);
  if (typeof target.id !== 'string') fail('E_LEDGER_PARSE', `账本事件 seq=${targetSeq} 缺少 id`);
  const time = nowIso(now);
  const input = amendInput({
    type: 'correction', target, sourceKind: by, time,
    body: JSON.stringify({ seq: targetSeq, patch }), refs: [target.id],
  });
  makeEvent(input); // 先校验、后动文件：append 前不合法就拒，账本一个字节不改
  return openLedger({ file }).append(input);
}

/** 主人隐私删除：目标行 body 改 ''（body_hash / self_hash 留），追加 deleted 审计与 derived-invalidated。 */
export function tombstoneEvent({ file, targetSeq, reason, by, confirm, now = () => new Date() } = {}) {
  if (!isFileArg(file)) fail('E_BAD_ARGUMENT', 'tombstoneEvent：file 必须是账本文件的路径');
  if (!isSeq(targetSeq)) fail('E_BAD_ARGUMENT', 'tombstoneEvent：targetSeq 必须是 ≥1 的整数');
  if (by !== 'owner' || confirm !== true) fail('E_BAD_ARGUMENT', "tombstoneEvent：只有主人能删（by:'owner' 且 confirm:true）");
  if (!isReason(reason)) fail('E_BAD_ARGUMENT', 'tombstoneEvent：reason 必须是非空字符串');
  const entries = readEntries(file);
  const found = entries.find((entry) => entry.event.seq === targetSeq);
  const target = found?.event;
  if (!target) fail('E_BAD_ARGUMENT', `tombstoneEvent：账本里没有 seq=${targetSeq} 的事件`);
  if (target.body === '') return { targetSeq, audit: null, invalidated: [] }; // 已墓碑：幂等，不重复写审计
  // 目标行必须本来就是规范格式（canonicalize 写出的），否则整行重写会连别的字节一起改；拒写、不碰文件。
  if (canonicalize(target) !== found.text) fail('E_LEDGER_PARSE', `tombstoneEvent：seq=${targetSeq} 的目标行不是规范格式，先修账本再墓碑`);
  if (typeof target.id !== 'string') fail('E_LEDGER_PARSE', `账本事件 seq=${targetSeq} 缺少 id`);
  const time = nowIso(now);
  const auditInput = amendInput({ type: 'deleted', target, sourceKind: 'system', time, body: reason, refs: [target.id] });
  const derived = entries.filter(
    (entry) => entry.event.type === 'derived' && Array.isArray(entry.event.refs) && entry.event.refs.includes(target.id),
  );
  const invalidInputs = derived.map((entry) => {
    if (typeof entry.event.id !== 'string') fail('E_LEDGER_PARSE', '账本里有一条 derived 事件缺少 id');
    return amendInput({
      type: 'derived-invalidated', target: entry.event, sourceKind: 'system', time,
      body: `deleted:${target.id}`, refs: [entry.event.id],
    });
  });
  // 全部先校验、后动文件。
  makeEvent(auditInput);
  for (const input of invalidInputs) makeEvent(input);
  const rewritten = entries.map((entry) => (
    entry.event.seq === targetSeq ? canonicalize({ ...entry.event, body: '' }) : entry.text
  ));
  const original = `${entries.map((entry) => entry.text).join('\n')}\n`;
  writeAtomic(file, `${rewritten.join('\n')}\n`);
  try {
    const ledger = openLedger({ file });
    const audit = ledger.append(auditInput);
    const invalidated = invalidInputs.map((input) => ledger.append(input));
    return { targetSeq, audit, invalidated };
  } catch (cause) {
    // 审计 / 失效追加没能落盘：尽量把账本还原成动之前的样子，再把原错误抛给调用方。
    try { writeAtomic(file, original); } catch { /* 还原也失败：原错误优先 */ }
    throw cause;
  }
}

// 哈希只经 canonicalize：本文件不另算 body_hash / self_hash，追加一律走 ledger.append。
