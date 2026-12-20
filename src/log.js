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
