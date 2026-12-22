/**
 * 第 3 层 · 输出侧脚手架精确剥除 + 「没读懂」失败文案池（core-129）。
 * 纯函数、永不抛、零依赖、不改入参、无分数；对外只给 verdict / publicText / reasonCode。
 */
export const FAILURE_TEXTS = Object.freeze(['这段内容缺失', '刚才那段没读上来', '这段没收到']);
const PICK_LAST = 0.9999999999;
export function pickFailureText(rng = Math.random) {
  try {
    const f = typeof rng === 'function' ? rng : Math.random;
    let x = f();
    if (typeof x !== 'number' || Number.isNaN(x)) return FAILURE_TEXTS[0];
    if (x < 0) x = 0;
    else if (x >= 1) x = PICK_LAST;
    return FAILURE_TEXTS[Math.floor(x * 3)] ?? FAILURE_TEXTS[0];
  } catch { return FAILURE_TEXTS[0]; }
}
function normalize(text) {
  const s = text.normalize('NFKC');
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if ((code >= 0x200B && code <= 0x200F) || (code >= 0x202A && code <= 0x202E)
      || (code >= 0x2060 && code <= 0x206F) || code === 0xFEFF) continue;
    if (code !== 0x0A && code !== 0x09 && (code < 0x20 || (code >= 0x7F && code <= 0x9F))) continue;
    out += s[i];
  }
  return out;
}
// 归一化后全角 ｜/（/） 已折成半角；保留 ｜ 分支以兼容原文形态。
const DSML_FENCE = /<[｜|]DSML[｜|][\s\S]*?<\/[｜|]DSML[｜|][^>]*>/g;
const DSML_PIPE = /<\|[^>\n]+\|>[\s\S]*?<\|[^>\n]+\|>/g;
const TOOL_LINE = /^\s*(?:工具|调用|调用工具|已调用|工具返回|结果|tool\s*result|tool\s*call)\s*[：:]\s*/i;
const TOOL_PARA = /^\s*我调用了\s*\S+?\s*工具[，,]\s*返回/gm;
const BRACKET_ONLY = /^\s*(?:[（(][^（）()]*[）)]\s*)+$/;
const BRACKET_MIXED = /[（(][^（）()]*[）)]/g;
const PROTECTED = /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|「[^」]*」/g;
const MAX_ROUNDS = 10;
/** 先切出保护段（围栏/行内代码、引用）换成 PUA 占位符；无可用占位符则原样处理。 */
function mask(text) {
  const d = [];
  for (let cp = 0xE000; d.length < 2 && cp <= 0xF8FF; cp += 1) {
    const c = String.fromCharCode(cp);
    if (!text.includes(c)) d.push(c);
  }
  if (d.length < 2) return { s: text, unmask: (x) => x };
  const store = [];
  const s = text.replace(PROTECTED, (m) => { store.push(m); return d[0] + (store.length - 1) + d[1]; });
  const re = new RegExp(`${d[0]}(\\d+)${d[1]}`, 'g');
  return { s, unmask: (x) => x.replace(re, (_, i) => store[Number(i)] ?? '') };
}
function stripToolLines(s) {
  const kept = [];
  let hit = false;
  for (const line of s.split('\n')) {
    if (TOOL_LINE.test(line)) { hit = true; continue; }
    kept.push(line);
  }
  return { text: kept.join('\n'), hit };
}
function stripToolParas(s) {
  TOOL_PARA.lastIndex = 0;
  let out = '';
  let last = 0;
  let hit = false;
  let m;
  while ((m = TOOL_PARA.exec(s)) !== null) {
    hit = true;
    const start = m.index;
    let end = s.length;
    const sep = /\n[ \t]*\n/.exec(s.slice(start));
    if (sep) end = start + sep.index + sep[0].length;
    out += s.slice(last, start);
    last = end;
    TOOL_PARA.lastIndex = end > m.index ? end : m.index + 1;
  }
  out += s.slice(last);
  return { text: hit ? out : s, hit };
}
/** 精确剥除脚手架：循环剥到稳定（DSML 块、工具汇报口吻、括号旁白）；保护段不动；永不抛。 */
export function scrubScaffold(text) {
  try {
    if (typeof text !== 'string') return { action: 'block', text: '', removed: [] };
    const removed = [];
    const add = (name) => { if (!removed.includes(name)) removed.push(name); };
    const m = mask(text);
    let s = normalize(m.s);
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const before = s;
      let next = s.replace(DSML_FENCE, '').replace(DSML_PIPE, '');
      if (next !== s) add('dsml');
      s = next;
      const lines = stripToolLines(s);
      if (lines.hit) add('tool-report');
      s = lines.text;
      const paras = stripToolParas(s);
      if (paras.hit) add('tool-report');
      s = paras.text.trim();
      if (BRACKET_ONLY.test(s)) { add('bracket-only'); return { action: 'block', text: '', removed }; }
      if (s === '') return { action: 'block', text: '', removed };
      next = s.replace(BRACKET_MIXED, '').trim();
      if (next !== s) add('bracket');
      s = next;
      if (s === '') return { action: 'block', text: '', removed };
      if (s === before) break;
    }
    return { action: removed.length > 0 ? 'strip' : 'pass', text: m.unmask(s), removed };
  } catch {
    return { action: 'block', text: '', removed: [] };
  }
}
function readRng(options) {
  try {
    if (options === null || options === undefined) return Math.random;
    return options.rng;
  } catch { return Math.random; }
}
function firstReason(reasons) {
  try {
    if (!Array.isArray(reasons)) return null;
    for (let i = 0, n = reasons.length; i < n; i += 1) {
      try { const r = reasons[i]; if (typeof r === 'string') return r; } catch { /* 跳过坏项 */ }
    }
  } catch { return null; }
  return null;
}
/** intake 结果 → 对外形状 { verdict:'pass'|'drop', publicText, reasonCode }；失败关闭 drop；永不抛。 */
export function toPublicIntake(result, options = {}) {
  const rng = readRng(options);
  const fail = () => ({ verdict: 'drop', publicText: pickFailureText(rng), reasonCode: null });
  try {
    if (result === null || (typeof result !== 'object' && typeof result !== 'function')) return fail();
    const decision = result.decision;
    const reason = result.reason;
    const reasonCode = typeof reason === 'string' ? reason : null;
    if (decision === 'pass') {
      const t = result.text;
      return { verdict: 'pass', publicText: typeof t === 'string' ? t : '', reasonCode };
    }
    return { verdict: 'drop', publicText: pickFailureText(rng), reasonCode };
  } catch {
    return { verdict: 'drop', publicText: pickFailureText(rng), reasonCode: null };
  }
}
/** outgate 结果 → 对外形状 { verdict:'pass'|'downgrade'|'block', publicText, reasonCode }；失败关闭 block；永不抛。 */
export function toPublicOutgate(result, options = {}) {
  const rng = readRng(options);
  const fail = () => ({ verdict: 'block', publicText: pickFailureText(rng), reasonCode: null });
  try {
    if (result === null || (typeof result !== 'object' && typeof result !== 'function')) return fail();
    const action = result.action;
    let reasonCode = null;
    try { reasonCode = firstReason(result.reasons); } catch { reasonCode = null; }
    if (action === 'pass' || action === 'downgrade') {
      const t = result.text;
      return { verdict: action, publicText: typeof t === 'string' ? t : '', reasonCode };
    }
    return { verdict: 'block', publicText: pickFailureText(rng), reasonCode };
  } catch {
    return { verdict: 'block', publicText: pickFailureText(rng), reasonCode: null };
  }
}
