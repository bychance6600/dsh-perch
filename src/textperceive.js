/**
 * 第 5 层 · 看文字：读原文（fidelity=original，不摘要）；>500 码点截断成首尾 + 省略标记并给可下钻，
 * 弹幕不进上下文，空/读不懂/隐私闸各自失败。纯函数、只读、永不抛、不改入参、不读时钟、无 score。
 */
import { truncateText } from './injectbudget.js';
import { makeMaterial, gateMaterial, contentHash } from './materialunit.js';
import { isGarbled } from './intake.js';

export const TEXT_FAILURES = Object.freeze(['unopenable', 'not-the-content', 'empty', 'unreadable']);
export const TEXT_LIMIT_CHARS = 500;
export const DANMAKU_EXCLUDED = true;
export const ORIGINAL_ONLY = true;

const MATERIAL_FIELDS = ['source_trust', 'visibility', 'perceivedAt', 'channel', 'publishedAt', 'originUrl', 'id', 'perceivedAs'];

function fail(reason, failure = null) {
  return { ok: false, reason, material: null, text: null, truncated: false, drillRef: null, looked: false, failure };
}

function isPlain(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}

export function textReading(input) {
  try {
    if (!isPlain(input)) return fail('bad-input');
    let isDanmaku, body, fields;
    try {
      isDanmaku = input.isDanmaku;
      body = input.body;
      fields = {};
      for (const key of MATERIAL_FIELDS) {
        const value = input[key];
        if (value !== undefined) fields[key] = value;
      }
    } catch { return fail('bad-input'); }
    if (isDanmaku === true) return fail('danmaku-excluded');
    if (typeof body !== 'string' || body.trim().length === 0) return fail('empty', 'empty');
    if (isGarbled(body)) return fail('unreadable', 'unreadable');
    const made = makeMaterial({ kind: 'text', fidelity: 'original', ...fields, body });
    if (!made.ok) return fail(made.reason);
    if (!gateMaterial(made.material).ok) return fail('intake-drop');
    const t = truncateText(body, { limit: TEXT_LIMIT_CHARS });
    if (!t.ok) return fail('bad-input');
    const id = fields.id;
    const drillRef = t.truncated ? (typeof id === 'string' && id.length > 0 ? id : 'text:' + contentHash(body)) : null;
    const material = { ...made.material, text: t.text };
    return { ok: true, reason: null, material, text: t.text, truncated: t.truncated, drillRef, looked: true, failure: null };
  } catch { return fail('bad-input'); }
}
