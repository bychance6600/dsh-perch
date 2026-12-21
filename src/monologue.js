/**
 * 第 3 层补（core-132）：第三人称独白「先观测」。
 * 纯函数：不写盘、不读时钟、不联网、不改入参、无分数、永不抛。
 * 只判定 hitFlags + 脱敏观测记录；不返回拦/不拦动作（只观测，照常发）。
 */
import { createHash } from 'node:crypto';

export const RULE_ID = 'third-person-monologue';
export const AUDIT_VERSION = 1;
export const OBSERVE_ONLY = true;

export const HIT_PATTERNS = Object.freeze({
  subjects: Object.freeze(['她', '这个AI', '这个 AI', '这个助手', '本AI', '本 AI', '模型', '系统']),
  context: Object.freeze(['被读', '被看', '被设定', '被养', '被删', '被问', '记忆', '上下文', '提示词', '工具', '人格', '状态', '处境']),
  meta: Object.freeze(['她的处境', '她的状态', '她现在的', '她在被', '系统让我', '提示词说', '设定里']),
  assistant: Object.freeze(['作为一个AI', '作为一个 AI', '作为一个助手', '我是AI', '我是 AI', '语言模型']),
});

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 空格容忍只认半角空格（可有/可无），不跨换行、不认 tab/多空格
const spaceTolerant = (s) => escapeRe(s).replace(/ +/g, ' ?');
const SUBJECT_RE = new RegExp(`^(?:${HIT_PATTERNS.subjects.map(spaceTolerant).join('|')})`, 'i');
const ASSISTANT_RE = new RegExp(HIT_PATTERNS.assistant.map(spaceTolerant).join('|'), 'i');
const LEAD = /^[\s"'`“”‘’「」『』]+/;
const SENTENCE_SEP = /[。！？!?\n]/;

function hasAiSelfRef(text) {
  for (const raw of text.split(SENTENCE_SEP)) {
    const sentence = raw.trim().replace(LEAD, '');
    if (sentence === '' || !SUBJECT_RE.test(sentence)) continue;
    if (HIT_PATTERNS.context.some((w) => sentence.includes(w))) return true;
  }
  return false;
}

export function scanThirdPerson(text) {
  try {
    if (typeof text !== 'string' || text === '') return { hitFlags: [] };
    const hitFlags = [];
    if (hasAiSelfRef(text)) hitFlags.push('ai-self-ref');
    if (HIT_PATTERNS.meta.some((w) => text.includes(w))) hitFlags.push('meta-self-analysis');
    if (ASSISTANT_RE.test(text)) hitFlags.push('assistant-speak');
    return { hitFlags };
  } catch {
    return { hitFlags: [] };
  }
}

function readMeta(meta, key, fallback) {
  try {
    if (meta === null || meta === undefined) return fallback;
    const v = meta[key];
    return v === null || v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

export function thirdPersonAudit(text, meta = {}) {
  try {
    if (typeof text !== 'string') return null;
    const { hitFlags } = scanThirdPerson(text);
    if (hitFlags.length === 0) return null;
    const ts = readMeta(meta, 'ts', null);
    const channel = readMeta(meta, 'channel', null);
    const audience = readMeta(meta, 'audience', null);
    const version = readMeta(meta, 'version', AUDIT_VERSION);
    const confidence = Math.round((hitFlags.length / 3) * 100) / 100;
    const textHash = createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
    return {
      ts,
      channel,
      audience,
      ruleId: RULE_ID,
      hitFlags: [...hitFlags],
      confidence,
      textLen: text.length,
      textHash,
      sent: true,
      version,
    };
  } catch {
    return null;
  }
}
