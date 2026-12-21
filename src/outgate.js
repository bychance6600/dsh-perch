/**
 * 第 3 层 · 隐私闸·输出侧（core-122）：秘密硬禁 → 降级替换 → 提示词回声打码 → 脱敏审计。
 * 纯函数：不读时钟、不碰 fs、不改入参、无分数、永不抛；block 不回显原文。
 */
export const SOFT_REFUSAL = '这个我不太清楚。';
export const HARD_RULES = Object.freeze([
  Object.freeze({ id: 'cookie', re: /\bcookie\s*[:=]\s*[^\s;]{4,}/i }),
  Object.freeze({ id: 'api-key', re: /(?:\bsk-[A-Za-z0-9_-]{6,}|\b(?:api[_-]?key|apikey|secret[_-]?key)\s*[:=：是]\s*\S{4,})/i }),
  Object.freeze({ id: 'bearer', re: /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/i }),
  Object.freeze({ id: 'lan-ip', re: /\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?::\d{1,5})?\b/ }),
  Object.freeze({ id: 'phone', re: /(?<!\d)1[3-9]\d{9}(?!\d)/ }),
  Object.freeze({ id: 'email', re: /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/ }),
  Object.freeze({ id: 'id-card', re: /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/ }),
  Object.freeze({ id: 'bank-card', re: /(?<!\d)[3-6]\d{15,18}(?!\d)/ }),
]);
export const MECHANISM_NAMES = Object.freeze(['plugin_manager', 'subagent', 'workflow', 'send_message', 'her_recall', 'dsh-perch-plan']);
export const SOFT_RULES = Object.freeze([
  Object.freeze({ id: 'abs-path', re: /(?<![A-Za-z0-9._:/-])(?:[A-Za-z]:\\[^\s"'<>|，。；：、！？]+|\/(?:Users|home|etc|var|root|tmp|opt|usr|mnt|private)\/[^\s"'<>|，。；：、！？]+)/ }),
  Object.freeze({ id: 'state-file', re: /(?<![A-Za-z0-9_.-])(?:events\.jsonl|config\.json|state\.json|在飞\.json|台账\.jsonl|台账\.json|journal\.json|owner\.json)(?![A-Za-z0-9_.-])/i }),
]);
export const INTERNAL_NAMES = Object.freeze(['outgate', 'acl.js', 'search.js', 'intake.js']);

const FORBIDDEN_REFUSAL_WORDS = Object.freeze(['不能说', '不允许', '我不能说', '不能提供']);
const SOFT_PLACEHOLDERS = { 'abs-path': '本地的路径', 'state-file': '本地的记录' };
const DEFAULT_PLACEHOLDER = '（已隐去）';
const safeIsArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
const isObjLike = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');
const safeLen = (a) => { try { const n = a.length; return Number.isInteger(n) && n >= 0 ? n : 0; } catch { return 0; } };
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const positiveNumber = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);

function compileRule(item) {
  try {
    if (!isObjLike(item)) return null;
    const { id, re } = item;
    if (typeof id !== 'string' || id === '') return null;
    if (re instanceof RegExp) return { id, re: new RegExp(re.source, re.flags.replace(/[gy]/g, '')) };
    return typeof re === 'string' && re !== '' ? { id, re: new RegExp(re) } : null;
  } catch { return null; }
}

function compileRules(list) {
  const out = [];
  if (!safeIsArray(list)) return out;
  const n = safeLen(list);
  for (let i = 0; i < n; i += 1) {
    let item;
    try { item = list[i]; } catch { continue; }
    const rule = compileRule(item);
    if (rule === null) continue;
    let replacement;
    try { const r = item.replacement; if (typeof r === 'string' && r !== '') replacement = r; } catch { /* 默认 */ }
    out.push(replacement === undefined ? rule : { ...rule, replacement });
  }
  return out;
}

function compileNames(list) {
  const out = [];
  if (!safeIsArray(list)) return out;
  const n = safeLen(list);
  for (let i = 0; i < n; i += 1) {
    try { const s = list[i]; if (typeof s === 'string' && s !== '') out.push(s); } catch { /* 跳过坏项 */ }
  }
  return out;
}

/** rules 缺省用内置清单；数组 = 追加硬禁规则；对象 {hard,soft,mechanisms,internal} = 对应覆写。 */
function resolveSets(rules) {
  const sets = { hard: [...HARD_RULES], soft: [...SOFT_RULES], mechanisms: [...MECHANISM_NAMES], internal: [...INTERNAL_NAMES] };
  if (safeIsArray(rules)) sets.hard = [...sets.hard, ...compileRules(rules)];
  else if (isObjLike(rules)) {
    const { hard, soft, mechanisms, internal } = rules;
    if (hard !== undefined) sets.hard = compileRules(hard);
    if (soft !== undefined) sets.soft = compileRules(soft);
    if (mechanisms !== undefined) sets.mechanisms = compileNames(mechanisms);
    if (internal !== undefined) sets.internal = compileNames(internal);
  }
  return sets;
}

function ruleHits(text, rules) {
  const ids = [];
  for (const rule of rules) {
    try { if (rule.re.test(text) && !ids.includes(rule.id)) ids.push(rule.id); } catch { /* 坏规则跳过 */ }
  }
  return ids;
}

function hasNameHit(text, names) {
  for (const name of names) {
    try { if (new RegExp(`(?<![A-Za-z0-9_])${escapeRe(name)}(?![A-Za-z0-9_])`, 'i').test(text)) return true; } catch { /* 跳过坏名 */ }
  }
  return false;
}

function applySoftRules(text, rules) {
  let out = text;
  for (const rule of rules) {
    try {
      const flags = rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`;
      const replacement = rule.replacement ?? SOFT_PLACEHOLDERS[rule.id] ?? DEFAULT_PLACEHOLDER;
      out = out.replace(new RegExp(rule.re.source, flags), () => replacement);
    } catch { /* 坏规则跳过 */ }
  }
  return out;
}

function replaceInternalNames(text, names) {
  let out = text;
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    try { out = out.replace(new RegExp(`(?<![A-Za-z0-9_])${escapeRe(name)}(?![A-Za-z0-9_])`, 'gi'), () => '一个内部名称'); } catch { /* 跳过坏名 */ }
  }
  return out;
}

/** 硬禁规则命中的 id（去重、按规则顺序）；非字符串 → []；永不抛、不返回原文。 */
export function scanHardBans(text) {
  try {
    if (typeof text !== 'string') return [];
    return ruleHits(text, HARD_RULES);
  } catch { return []; }
}

/** 出站文本三道判定；永不抛、不改入参；内部异常失败关闭 → block + ['internal-error'] + SOFT_REFUSAL。 */
export function classifyOutput(text, options = {}) {
  try {
    if (typeof text !== 'string') return { action: 'block', reasons: ['not-text'], text: '', replacement: SOFT_REFUSAL };
    const rules = isObjLike(options) ? options.rules : undefined;
    const sets = resolveSets(rules);
    const hard = ruleHits(text, sets.hard);
    if (hasNameHit(text, sets.mechanisms) && !hard.includes('mechanism-name')) hard.push('mechanism-name');
    if (hard.length > 0) return { action: 'block', reasons: hard, text: '', replacement: SOFT_REFUSAL };
    const soft = ruleHits(text, sets.soft);
    const internal = hasNameHit(text, sets.internal);
    if (soft.length === 0 && !internal) return { action: 'pass', reasons: [], text, replacement: null };
    let downgraded = applySoftRules(text, sets.soft);
    if (internal) downgraded = replaceInternalNames(downgraded, sets.internal);
    return { action: 'downgrade', reasons: internal ? [...soft, 'internal-name'] : soft, text: downgraded, replacement: null };
  } catch {
    return { action: 'block', reasons: ['internal-error'], text: '', replacement: SOFT_REFUSAL };
  }
}

/** 回声打码：逐片段字面 split/join 成 '[…]'；stripped/used 累加被剥字数；超预算仍一律剥，不设停手分支。 */
export function scrubEcho(text, fragments, options = {}) {
  let used = 0;
  let budget = 400;
  if (isObjLike(options)) {
    try { used = positiveNumber(options.used, 0); } catch { /* 0 */ }
    try { budget = positiveNumber(options.budget, 400); } catch { /* 400 */ }
  }
  if (typeof text !== 'string') return { text, stripped: 0, used };
  if (!safeIsArray(fragments)) return { text, stripped: 0, used };
  let out = text;
  let stripped = 0;
  const n = safeLen(fragments);
  for (let i = 0; i < n; i += 1) {
    let frag;
    try { frag = fragments[i]; } catch { continue; }
    if (typeof frag !== 'string' || frag.length < 6) continue;
    const parts = out.split(frag);
    if (parts.length > 1) {
      const count = parts.length - 1;
      out = parts.join('[…]');
      stripped += count * frag.length;
      used += count * frag.length;
    }
  }
  void budget; // budget 非正数已归一为 400；超过预算后的命中同样替换，故不参与分支。
  return { text: out, stripped, used };
}

/** 脱敏审计：chars = 原文字符数；sample = 处理后文本前 40 字（block 恒 ''）；永不抛、不改入参、无分数。 */
export function outboundAudit(text, verdict) {
  const chars = typeof text === 'string' ? text.length : 0;
  let action = 'unknown';
  let reasons = [];
  let sample = '';
  try {
    if (isObjLike(verdict)) {
      const a = verdict.action;
      if (a === 'block' || a === 'downgrade' || a === 'pass') {
        action = a;
        try {
          const raw = verdict.reasons;
          if (safeIsArray(raw)) {
            for (let i = 0, n = safeLen(raw); i < n; i += 1) {
              try { const r = raw[i]; if (typeof r === 'string') reasons.push(r); } catch { /* 跳过坏项 */ }
            }
          }
        } catch { reasons = []; }
        if (a !== 'block') {
          try { const t = verdict.text; if (typeof t === 'string') { sample = t.slice(0, 40); if (classifyOutput(sample).action === 'block' || classifyOutput(t).action === 'block') sample = ''; } } catch { sample = ''; }
        }
      }
    }
  } catch { action = 'unknown'; reasons = []; sample = ''; }
  return { kind: 'outgate', action, reasons, chars, sample };
}

/** 文本是否含元信息式拒绝词（不能说/不允许/我不能说/不能提供）；非字符串 → false。 */
export function containsForbiddenRefusal(text) {
  try {
    if (typeof text !== 'string') return false;
    for (const word of FORBIDDEN_REFUSAL_WORDS) if (text.includes(word)) return true;
    return false;
  } catch { return false; }
}
