/** 结构化日志：一行一条 JSON、只追加、落盘前脱敏；写失败不抛穿调用方。 */

import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, fail, isPerchError } from './errors.js';

const IDENT = /^[a-z0-9_.:-]+$/;
const CTX_MAX = 2048;
const CTX_RESERVE = 24;

// 长的先脱：六类秘密一个都不许原样落盘；占位统一 ***，方便 grep「这行被脱过」。
const SECRETS = [
  [/\bsk-[A-Za-z0-9_-]+/g, 'sk-***'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***'],
  [/\bcookie\s*[:=]\s*[^\r\n]+/gi, 'cookie=***'],
  [/\btoken\s*[:=]\s*[^\s,;&"'\])}]+/gi, 'token=***'],
  [/[A-Za-z0-9+/=]{200,}/g, '***'],
  [/\d{9,}/g, '***'],
];

export function redactText(text, options) {
  if (typeof text !== 'string') return text;
  const max = Number.isFinite(options?.max) ? Math.trunc(options.max) : 120;
  let out = text;
  for (const [pattern, placeholder] of SECRETS) out = out.replace(pattern, placeholder);
  if (out.length <= max) return out;
  return max <= 0 ? '' : `${out.slice(0, max - 1)}…`;
}

const byteLength = (text) => Buffer.byteLength(text, 'utf8');

function ident(value, field) {
  if (typeof value === 'string' && value.length > 0 && value.length <= 64 && IDENT.test(value)) return value;
  const shown = typeof value === 'string' ? value.slice(0, 80) : String(value);
  fail('E_BAD_ARGUMENT', `${field} 必须是 /^[a-z0-9_.:-]+$/ 且不超过 64 字符，收到：${shown}`);
}

function toIso(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

// ctx 的叶子都走这里：字符串一律脱敏，数字/布尔留原类型；数组 join 成一句，深了不展开。
function leaf(value, depth) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string') return redactText(value);
  if (type === 'number' || type === 'boolean') return value;
  if (type === 'undefined') return 'undefined';
  if (value instanceof Error) return redactText(value.message || value.name || 'Error');
  if (Array.isArray(value)) return depth >= 3 ? '[…]' : value.map((item) => String(leaf(item, depth + 1))).join(', ');
  if (type !== 'object') return redactText(String(value));
  if (depth >= 3) return '{…}';
  try { return redactText(JSON.stringify(value) ?? 'null'); } catch { return '[unserializable]'; }
}

// 普通对象才逐键展开；字符串/数组/Map 之类整体当叶子——否则 ctx 会被拆成逐字符，脱敏就漏了。
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

// ctx 只留一层：嵌套对象压成 k.v，数组转成一句字符串；键名也要过脱敏。
function flatten(ctx) {
  if (!isPlainObject(ctx)) return { value: leaf(ctx, 0) };
  const flat = {};
  for (const [key, value] of Object.entries(ctx)) {
    if (!isPlainObject(value)) { flat[redactText(key)] = leaf(value, 0); continue; }
    for (const [inner, innerValue] of Object.entries(value)) flat[redactText(`${key}.${inner}`)] = leaf(innerValue, 1);
  }
  return flat;
}

// 序列化总长封顶 2KB：超了从尾巴上丢键并标 ctxTruncated。
function capCtx(flat) {
  if (byteLength(JSON.stringify(flat)) <= CTX_MAX) return flat;
  const capped = {};
  for (const key of Object.keys(flat)) {
    if (byteLength(JSON.stringify({ ...capped, [key]: flat[key] })) > CTX_MAX - CTX_RESERVE) break;
    capped[key] = flat[key];
  }
  capped.ctxTruncated = true;
  return capped;
}

function softFail() {
  try { process.stderr.write('[log] write failed\n'); } catch { /* stderr 也坏了就算了 */ }
}

/** 写路径的实际口径（只读事实，供启动治理如实呈现；改轮转阈值仍以 createLogger 选项为准）。 */
export const LOG_ACTUALS = Object.freeze({ maxBytes: 5 * 1024 * 1024, keep: 3, encrypt: false });

export function createLogger(options) {
  const { root, component, now = () => new Date(), maxBytes = LOG_ACTUALS.maxBytes, keep = LOG_ACTUALS.keep } = options ?? {};
  if (typeof root !== 'string' || root.length === 0) fail('E_BAD_ARGUMENT', 'logger 需要一个非空的 root（日志落在 <root>/logs/perch.log）');
  if (typeof now !== 'function') fail('E_BAD_ARGUMENT', 'now 必须是函数');
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) fail('E_BAD_ARGUMENT', 'maxBytes 必须是正数');
  if (!Number.isInteger(keep) || keep < 1) fail('E_BAD_ARGUMENT', 'keep 必须是 ≥1 的整数');
  ident(component, 'component');

  const dir = path.join(root, 'logs');
  const file = path.join(dir, 'perch.log');

  function rotate() {
    fs.rmSync(`${file}.${keep}`, { force: true });
    for (let index = keep - 1; index >= 1; index -= 1) {
      if (fs.existsSync(`${file}.${index}`)) fs.renameSync(`${file}.${index}`, `${file}.${index + 1}`);
    }
    if (fs.existsSync(file)) fs.renameSync(file, `${file}.1`);
  }

  function append(line) {
    const payload = `${JSON.stringify(line)}\n`;
    try {
      fs.mkdirSync(dir, { recursive: true });
      let size = 0;
      try { size = fs.statSync(file).size; } catch { size = 0; }
      if (size + byteLength(payload) > maxBytes) rotate();
      fs.appendFileSync(file, payload, 'utf8');
      return true;
    } catch {
      softFail();
      return false;
    }
  }

  function write(level, event, input, context) {
    ident(event, 'event');
    let code;
    let message = input;
    let ctx = context;
    if (input instanceof Error) {
      message = input.message;
      if (isPerchError(input)) code = input.code;
    } else if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
      code = input.code;
      message = input.msg;
      ctx = input.ctx;
    }
    if (code !== undefined && !Object.hasOwn(ERROR_CODES, code)) fail('E_BAD_ARGUMENT', `code 必须是码表里的键，收到：${String(code).slice(0, 80)}`);
    const line = { ts: toIso(now()), level, component, event };
    if (code !== undefined) line.code = code;
    if (message !== undefined && message !== null) line.msg = redactText(typeof message === 'string' ? message : String(message));
    if (ctx !== undefined && ctx !== null) line.ctx = capCtx(flatten(ctx));
    return append(line);
  }

  return Object.freeze({
    debug: (event, input, ctx) => write('debug', event, input, ctx),
    info: (event, input, ctx) => write('info', event, input, ctx),
    warn: (event, input, ctx) => write('warn', event, input, ctx),
    error: (event, input, ctx) => write('error', event, input, ctx),
    child: (next) => createLogger({ root, component: next, now, maxBytes, keep }),
  });
}

// 诊断包不是原始日志的副本。只输出已知的技术事件，永不带 msg/ctx 或未识别的事件名。
const DIAGNOSTIC_EVENTS = new Map([
  ['governance', new Set(['start.unclean', 'start.selfcheck', 'start.log-policy', 'start.ledger-anchor', 'start.assets', 'start.ready'])],
  ['selfcheck', new Set(['logs.probe'])],
]);
const DIAGNOSTIC_LEVELS = new Set(['debug', 'info', 'warn', 'error']);
const DIAGNOSTIC_TAIL_BYTES = 32 * 1024;
const DIAGNOSTIC_MAX_ROWS = 40;

function diagnosticTail(file, fsImpl) {
  let fd;
  try {
    const before = fsImpl.lstatSync(file);
    if (!before.isFile()) return [];
    fd = fsImpl.openSync(file, fsImpl.constants.O_RDONLY | (fsImpl.constants.O_NOFOLLOW ?? 0) | (fsImpl.constants.O_NONBLOCK ?? 0));
    const opened = fsImpl.fstatSync(fd);
    if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev) return [];
    const start = Math.max(0, opened.size - DIAGNOSTIC_TAIL_BYTES);
    const buf = Buffer.alloc(opened.size - start);
    let used = 0;
    while (used < buf.length) {
      const n = fsImpl.readSync(fd, buf, used, buf.length - used, start + used);
      if (n === 0) break;
      used += n;
    }
    const lines = buf.toString('utf8', 0, used).split('\n');
    if (start > 0) lines.shift(); // 从文件中间开始时丢掉第一条可能截断的记录
    lines.pop(); // 只认写完换行的记录
    const out = [];
    for (const line of lines) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (!isPlainObject(row) || !DIAGNOSTIC_LEVELS.has(row.level) || !DIAGNOSTIC_EVENTS.get(row.component)?.has(row.event)) continue;
      const ts = typeof row.ts === 'string' ? Date.parse(row.ts) : NaN;
      if (!Number.isFinite(ts) || new Date(ts).toISOString() !== row.ts) continue;
      const code = typeof row.code === 'string' && Object.hasOwn(ERROR_CODES, row.code) ? row.code : null;
      out.push({ line: `${row.ts} ${row.level} ${row.component} ${row.event}${code ? ' ' + code : ''}`, code });
    }
    return out;
  } catch { return []; }
  finally { if (fd !== undefined) { try { fsImpl.closeSync(fd); } catch { /* 诊断不影响正常运行 */ } } }
}

/** 仅读当前日志和最近一份轮转日志的尾部；缺失、异常或非普通文件一律忽略。 */
export function readDiagnosticLogTail(root, fsImpl = fs) {
  const empty = { logLines: [], errorCodes: [] };
  try {
    if (typeof root !== 'string' || root.trim() === '') return empty;
    const dir = path.join(root, 'logs');
    if (!fsImpl.lstatSync(dir).isDirectory()) return empty; // 不跟随日志目录符号链接
    const file = path.join(dir, 'perch.log');
    const rows = [...diagnosticTail(`${file}.1`, fsImpl), ...diagnosticTail(file, fsImpl)].slice(-DIAGNOSTIC_MAX_ROWS);
    return { logLines: rows.map((r) => r.line), errorCodes: [...new Set(rows.map((r) => r.code).filter(Boolean))].slice(-20) };
  } catch { return empty; }
}
