/**
 * 第 3 层 · 多模态 / 工具参数过闸组合（core-158）：文字替身/OCR/转写走 intake，
 * 图像 findings 走 privacyImageVerdict，工具参数字符串叶子递归走 outgate。
 * 纯函数：永不抛、不改入参、不读时钟、无分数。
 */
import { classifyIntake } from './intake.js';
import { privacyImageVerdict } from './materialunit.js';
import { classifyOutput } from './outgate.js';

export const GATE_CHANNELS = Object.freeze(['text', 'image', 'video', 'audio']);
export const GATE_MAX_DEPTH = 8;
export const TOOL_GATE = true;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const p = Object.getPrototypeOf(value); return p === Object.prototype || p === null; } catch { return false; }
}
const isArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const containerKind = (value) => (isArray(value) ? 'array' : isPlainObject(value) ? 'object' : null);
const rejectBad = () => ({ ok: false, action: 'reject', reasons: ['bad-input'] });
const badArgs = () => ({ ok: true, allowed: false, action: 'block', reasons: ['bad-args'], args: null });

function pushAll(out, items) {
  if (!isArray(items)) return;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (typeof item === 'string' && !out.includes(item)) out.push(item);
  }
}

/** 按通道合成感知闸：文字替身/OCR/转写过 intake，图像 findings 过 privacyImageVerdict，reject 优先。 */
export function gatePerception(input) {
  try {
    if (!isPlainObject(input)) return rejectBad();
    const kind = input.kind;
    if (typeof kind !== 'string' || !GATE_CHANNELS.includes(kind)) return rejectBad();
    const text = input.text;

    if (kind !== 'image') {
      if (typeof text !== 'string' || text === '') return { ok: false, action: 'reject', reasons: ['no-content'] };
      const r = classifyIntake(text);
      const reasons = [];
      let action = 'pass';
      if (r.decision === 'drop') { action = 'reject'; pushAll(reasons, ['intake-drop', r.reason]); }
      else pushAll(reasons, r.flags);
      if (kind !== 'text') {
        const findings = input.imageFindings;
        if (findings !== undefined && findings !== null) {
          if (!isPlainObject(findings)) return rejectBad();
          const pv = privacyImageVerdict(findings);
          pushAll(reasons, pv.kinds);
          if (pv.action === 'reject') { action = 'reject'; pushAll(reasons, ['image-reject']); }
          else if (pv.action === 'redact' && action === 'pass') action = 'redact';
        }
      }
      return { ok: action !== 'reject', action, reasons };
    }

    const findings = input.imageFindings;
    if (!isPlainObject(findings)) return rejectBad();
    const pv = privacyImageVerdict(findings);
    let action = pv.action === 'allow' ? 'pass' : pv.action;
    const reasons = [];
    pushAll(reasons, pv.kinds);
    if (text !== undefined) {
      if (typeof text !== 'string') return rejectBad();
      if (text !== '') {
        const r = classifyIntake(text);
        if (r.decision === 'drop') { action = 'reject'; pushAll(reasons, ['intake-drop', r.reason]); }
        else if (r.flags.length > 0) {
          if (action === 'pass') action = 'redact';
          pushAll(reasons, r.flags);
        }
      }
    }
    return { ok: action !== 'reject', action, reasons };
  } catch { return rejectBad(); }
}

const BAD_ARGS = Symbol('bad-args');

function walkValue(value, depth, path) {
  if (depth > GATE_MAX_DEPTH) throw BAD_ARGS;
  if (typeof value === 'string') {
    const v = classifyOutput(value);
    if (v.action === 'block') return { value: null, action: 'block', reasons: v.reasons.slice() };
    if (v.action === 'downgrade') return { value: v.text, action: 'downgrade', reasons: v.reasons.slice() };
    return { value: v.text, action: 'pass', reasons: [] };
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return { value, action: 'pass', reasons: [] };
  }
  const kind = containerKind(value);
  if (kind === null) throw BAD_ARGS;
  if (path.has(value)) throw BAD_ARGS;
  path.add(value);
  try {
    const out = kind === 'array' ? [] : {};
    const reasons = [];
    let action = 'pass';
    const absorb = (child) => {
      if (child.action === 'block') action = 'block';
      else if (child.action === 'downgrade' && action === 'pass') action = 'downgrade';
      pushAll(reasons, child.reasons);
    };
    if (kind === 'array') {
      const len = value.length;
      if (!Number.isInteger(len) || len < 0) throw BAD_ARGS;
      for (let i = 0; i < len; i += 1) {
        const child = walkValue(value[i], depth + 1, path);
        out.push(child.value);
        absorb(child);
      }
    } else {
      for (const k of Object.keys(value)) {
        const child = walkValue(value[k], depth + 1, path);
        Object.defineProperty(out, k, { value: child.value, enumerable: true, writable: true, configurable: true });
        absorb(child);
      }
    }
    return { value: out, action, reasons };
  } finally { path.delete(value); }
}

/** 工具参数独立出口：递归深拷贝并逐字符串过 outgate；block → args:null，downgrade → 改写后新副本。 */
export function gateToolArgs(args) {
  try {
    if (containerKind(args) === null) {
      return { ok: false, allowed: false, action: 'block', reasons: ['bad-input'], args: null };
    }
    let res;
    try { res = walkValue(args, 0, new Set()); }
    catch { return badArgs(); }
    if (res.action === 'block') {
      const reasons = ['outgate-block'];
      pushAll(reasons, res.reasons);
      return { ok: true, allowed: false, action: 'block', reasons, args: null };
    }
    if (res.action === 'downgrade') {
      return { ok: true, allowed: true, action: 'downgrade', reasons: res.reasons, args: res.value };
    }
    return { ok: true, allowed: true, action: 'pass', reasons: [], args: res.value };
  } catch { return badArgs(); }
}
