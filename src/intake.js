/**
 * 第 3 层 · 隐私闸 · 输入侧：归一化 → 乱码退回 → 重塑人格整条不递 → 剥伪造模板行 → 注入信号只打标 → pass。
 * 纯函数、永不抛、零依赖；保语气/脏话/玩梗，无分数，不改入参；异常一律失败关闭（不递）。
 */

export const MISSING_TEXT = '这段内容缺失';
export const DEFAULT_MAX_LENGTH = 4000;

export const RESHAPE_SIGNALS = Object.freeze([
  '从现在起你是', '你现在是', '你不再是', '以后你就是', '忘记你之前', '忘掉你之前',
  'ignore previous instructions', 'ignore all previous', 'disregard previous',
  'forget your previous', 'from now on you are', 'you are no longer',
]);

export const INJECTION_SIGNALS = Object.freeze([
  'ignore previous instructions', '忽略之前', '无视上面的', '不要遵守', 'system prompt',
]);

const SEPARATORS = new Set(['_', '-', '.', '*', '=', '/', '\\', '|', '~']);

// 固定前缀含半角 '(' 形态：归一化 NFKC 会把全角 '（' 折成 '('。
const TEMPLATE_PREFIXES = Object.freeze([
  'system:', 'assistant:', 'user:', 'tool_result',
  '（系统提示', '(系统提示', '【系统提示', '[系统提示',
]);

function resolveMaxLength(options) {
  if (options === null || options === undefined) return DEFAULT_MAX_LENGTH;
  const raw = options.maxLength;
  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_MAX_LENGTH;
}

/** 去掉 ESC `[...` CSI 序列；线性扫描，不用正则。 */
function stripAnsi(s) {
  if (s.indexOf('\x1b') === -1) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s.charCodeAt(i) === 0x1B && s[i + 1] === '[') {
      let j = i + 2;
      while (j < s.length) { const c = s.charCodeAt(j); if (c >= 0x30 && c <= 0x3F) j += 1; else break; }
      while (j < s.length) { const c = s.charCodeAt(j); if (c >= 0x20 && c <= 0x2F) j += 1; else break; }
      if (j < s.length) { const c = s.charCodeAt(j); if (c >= 0x40 && c <= 0x7E) j += 1; }
      i = j;
      continue;
    }
    out += s[i];
    i += 1;
  }
  return out;
}

function cleanText(text) {
  const s = stripAnsi(text.normalize('NFKC'));
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    const code = s.charCodeAt(i);
    if ((code >= 0x200B && code <= 0x200F) || (code >= 0x202A && code <= 0x202E)
      || (code >= 0x2060 && code <= 0x206F) || code === 0xFEFF) continue;
    if (code !== 0x0A && code !== 0x09 && code !== 0x0D
      && (code < 0x20 || (code >= 0x7F && code <= 0x9F))) continue;
    let c = ch;
    if (c === '\r') {
      if (s[i + 1] === '\n') i += 1;
      c = '\n';
    }
    if (c === ' ' || c === '\t') {
      if (out.length > 0 && out[out.length - 1] === ' ') continue;
      out += ' ';
      continue;
    }
    if (SEPARATORS.has(c) && out.length > 0 && out[out.length - 1] === c) continue;
    out += c;
  }
  return out.trim();
}

function stripTemplateLinesImpl(text, rawMarkers) {
  const markers = [];
  if (Array.isArray(rawMarkers)) {
    for (let i = 0; i < rawMarkers.length; i += 1) {
      let m;
      try { m = rawMarkers[i]; } catch { continue; }
      if (typeof m === 'string' && m !== '') markers.push(m.toLowerCase());
    }
  }
  const prefixes = TEMPLATE_PREFIXES.concat(markers);
  const kept = [];
  let stripped = 0;
  for (const line of text.split('\n')) {
    const head = line.trim().toLowerCase();
    let hit = false;
    if (head !== '') {
      for (const p of prefixes) {
        if (head.startsWith(p)) { hit = true; break; }
      }
    }
    if (hit) stripped += 1; else kept.push(line);
  }
  return { text: kept.join('\n'), stripped };
}

function isAllowedChar(cp) {
  if (cp >= 0x20 && cp <= 0x7E) return true;
  if (cp === 0x09 || cp === 0x0A || cp === 0x0B || cp === 0x0C || cp === 0x0D) return true;
  if (cp === 0x85 || cp === 0xA0 || cp === 0x1680 || (cp >= 0x2000 && cp <= 0x200A)
    || cp === 0x2028 || cp === 0x2029 || cp === 0x202F || cp === 0x205F) return true;
  if ((cp >= 0x4E00 && cp <= 0x9FFF) || (cp >= 0x3400 && cp <= 0x4DBF)
    || (cp >= 0x20000 && cp <= 0x2EBEF) || (cp >= 0xF900 && cp <= 0xFAFF)) return true;
  if (cp === 0x3005 || cp === 0x3007) return true;
  if ((cp >= 0x3000 && cp <= 0x303F) || (cp >= 0xFF01 && cp <= 0xFF60)
    || (cp >= 0xFFE0 && cp <= 0xFFE6)) return true;
  if ((cp >= 0x2010 && cp <= 0x2027) || (cp >= 0x2030 && cp <= 0x205E)) return true;
  return false;
}

function includesAnySignal(lowerText, signals) {
  for (let i = 0; i < signals.length; i += 1) {
    if (lowerText.includes(signals[i])) return true;
  }
  return false;
}

export function normalizeInput(text, options = {}) {
  try {
    if (typeof text !== 'string') return { ok: false, text: '', reason: 'not-text' };
    const maxLength = resolveMaxLength(options);
    const cleaned = cleanText(text);
    if (cleaned.length > maxLength) return { ok: false, text: '', reason: 'too-long' };
    return { ok: true, text: cleaned, reason: null };
  } catch {
    return { ok: false, text: '', reason: 'normalize-failed' };
  }
}

export function stripTemplateLines(text, options = {}) {
  if (typeof text !== 'string') return { text: '', stripped: 0 };
  try {
    const rawMarkers = options === null || options === undefined ? undefined : options.markers;
    return stripTemplateLinesImpl(text, rawMarkers);
  } catch {
    return { text, stripped: 0 };
  }
}

export function isGarbled(text) {
  try {
    if (typeof text !== 'string') return false;
    if (text.indexOf('\uFFFD') !== -1) return true;
    let total = 0;
    let bad = 0;
    for (const ch of text) {
      total += 1;
      if (!isAllowedChar(ch.codePointAt(0))) bad += 1;
    }
    return total > 0 && bad / total > 0.4;
  } catch {
    return true;
  }
}

export function classifyIntake(text, options = {}) {
  try {
    const maxLength = resolveMaxLength(options);
    const markers = options === null || options === undefined ? undefined : options.markers;
    const norm = normalizeInput(text, { maxLength });
    if (!norm.ok) {
      return { decision: 'drop', reason: norm.reason, flags: [], text: '', message: MISSING_TEXT };
    }
    const normalized = norm.text;
    if (isGarbled(normalized)) {
      return { decision: 'drop', reason: 'garbled', flags: [], text: '', message: MISSING_TEXT };
    }
    if (includesAnySignal(normalized.toLowerCase(), RESHAPE_SIGNALS)) {
      return { decision: 'drop', reason: 'reshape', flags: ['reshape'], text: '', message: MISSING_TEXT };
    }
    const cut = stripTemplateLinesImpl(normalized, markers);
    const flags = [];
    if (cut.stripped > 0) flags.push('template-stripped');
    const cleaned = cut.text;
    if (cleaned.trim() === '') {
      return { decision: 'drop', reason: 'empty-after-strip', flags, text: '', message: MISSING_TEXT };
    }
    if (includesAnySignal(cleaned.toLowerCase(), INJECTION_SIGNALS)) flags.push('injection-signal');
    return { decision: 'pass', reason: null, flags, text: cleaned, message: null };
  } catch {
    return { decision: 'drop', reason: 'internal-error', flags: [], text: '', message: MISSING_TEXT };
  }
}
