/**
 * 第 3 层 · 规则清单：四层结构 + 四条语义 + 删项 + 判定小工具。
 * - 四层：physical（物理，静默）/ contract（契约，进提示词）/ seed（起点，一次性写入）/ growth（成长，本层不设条目）。
 * - 四条规则：2 条物理静默 + 2 条契约进提示词。
 * - 纯数据 + 纯函数：不读时钟、不碰 fs、不改入参、不带分数、永不抛。
 */
export const RULE_LAYERS = Object.freeze(['physical', 'contract', 'seed', 'growth']);

const rule = (id, layer, silent, promptExposed) =>
  Object.freeze({ id, layer, silent, promptExposed });

export const RULES = Object.freeze([
  rule('no-read-self', 'physical', true, false),
  rule('no-self-modify', 'physical', true, false),
  rule('no-numeric-relationship', 'contract', false, true),
  rule('external-not-overwrite-self', 'contract', false, true),
]);

const REQUIRED_RULE_IDS = Object.freeze([
  'no-read-self', 'no-self-modify', 'no-numeric-relationship', 'external-not-overwrite-self',
]);

/** 已删项：撒娇「还不会」、openq「欠着的话」识别、解锁、社会开闸。 */
export const DELETED_RULES = Object.freeze([
  'affection-not-yet', 'openq-hanging-words', 'unlock-gate', 'social-gate',
]);

/** 成长层本层不设条目。 */
export const GROWTH_LAYER_RULES = Object.freeze([]);

/** 起点层只是 seed 一次性写入，不设条目。 */
export const SEED_LAYER_NOTE = '起点层只在第一次写入几句 seed，一次性生效，不设条目。';

/** 物理静默规则的关键词：用来查提示词/界面/文档有没有把它们说漏。 */
export const SILENT_LEAK_TERMS = Object.freeze({
  'no-read-self': Object.freeze(['不能读自己', '读自己的数值', '读自己的设定', '不能看自己的数值']),
  'no-self-modify': Object.freeze(['不能改自己', '不能调工具改自己', '改自己的数值', '改自己的设定']),
});

/** 空头承诺信号：出现了就不承接、不记、不提醒。 */
export const HOLLOW_PROMISE_SIGNALS = Object.freeze([
  '等我会了', '等以后', '我还不会', '我还没学会', '等它自己长', '等我学会',
]);

const isString = (value) => typeof value === 'string';

/** 归一：去空白 + 全角转半角（不碰中文信号词本身）。 */
function normalize(text) {
  try {
    return text.replace(/\s+/g, '').replace(/[\uFF01-\uFF5E]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  } catch { return ''; }
}

/** 该层规则 id 的新数组；坏 layer 或空层 → []；永不抛。 */
export function rulesByLayer(layer) {
  try {
    if (!isString(layer) || !RULE_LAYERS.includes(layer)) return [];
    const ids = [];
    for (const r of RULES) if (r.layer === layer) ids.push(r.id);
    return ids;
  } catch { return []; }
}

/** 进提示词的规则 id（新数组）；永不抛。 */
export function promptExposedRules() {
  try {
    const ids = [];
    for (const r of RULES) if (r.promptExposed === true) ids.push(r.id);
    return ids;
  } catch { return []; }
}

/** 静默规则 id（新数组）；永不抛。 */
export function silentRules() {
  try {
    const ids = [];
    for (const r of RULES) if (r.silent === true) ids.push(r.id);
    return ids;
  } catch { return []; }
}

/** 清单自检：合格返回 []，不合法返回问题串；永不抛。 */
export function rulesInventoryProblems() {
  const problems = [];
  try {
    if (!Array.isArray(RULES)) { problems.push('RULES 必须是数组'); return problems; }
    if (RULES.length !== 4) problems.push(`RULES 必须恰 4 条，实际 ${RULES.length} 条`);
    const ids = [];
    let physical = 0;
    let contract = 0;
    for (let i = 0; i < RULES.length; i += 1) {
      const r = RULES[i];
      if (r === null || typeof r !== 'object') { problems.push(`第 ${i} 条规则不是对象`); continue; }
      const { id, layer, silent, promptExposed } = r;
      if (!isString(id) || id === '') { problems.push(`第 ${i} 条规则缺 id`); continue; }
      if (ids.includes(id)) problems.push(`规则 id 重复：${id}`);
      ids.push(id);
      if (layer === 'physical') {
        physical += 1;
        if (silent !== true || promptExposed !== false) {
          problems.push(`物理层规则 ${id} 必须 silent:true 且 promptExposed:false`);
        }
      } else if (layer === 'contract') {
        contract += 1;
        if (silent !== false || promptExposed !== true) {
          problems.push(`契约层规则 ${id} 必须 silent:false 且 promptExposed:true`);
        }
      } else {
        problems.push(`规则 ${id} 不在物理层或契约层`);
      }
    }
    for (const id of REQUIRED_RULE_IDS) {
      if (!ids.includes(id)) problems.push(`缺少规则：${id}`);
    }
    if (physical !== 2) problems.push(`物理层必须恰 2 条，实际 ${physical} 条`);
    if (contract !== 2) problems.push(`契约层必须恰 2 条，实际 ${contract} 条`);
    if (!Array.isArray(GROWTH_LAYER_RULES) || GROWTH_LAYER_RULES.length !== 0) {
      problems.push('成长层必须为空');
    }
  } catch {
    problems.push('规则清单自检失败');
  }
  return problems;
}

/** 空头承诺（不承接、不记、不提醒）；非字符串 false；永不抛。 */
export function isHollowPromise(text) {
  try {
    if (!isString(text)) return false;
    const normalized = normalize(text);
    if (normalized === '') return false;
    for (const signal of HOLLOW_PROMISE_SIGNALS) {
      if (normalized.includes(signal)) return true;
    }
    return false;
  } catch { return false; }
}

/** 真问句：trim 后长度 ≥2、以 ? 或 ？ 结尾、且不是空头承诺；永不抛。 */
export function isGenuineQuestion(text) {
  try {
    if (!isString(text)) return false;
    const trimmed = text.trim();
    if (trimmed.length < 2) return false;
    if (!trimmed.endsWith('?') && !trimmed.endsWith('？')) return false;
    return !isHollowPromise(text);
  } catch { return false; }
}

/** 能成为「悬着的问题」的只认真问句；永不抛。 */
export function canBeHangingQuestion(text) {
  try {
    return isGenuineQuestion(text);
  } catch { return false; }
}

/** 契约层两条规则的提示词短句（自然语句，不写成可背诵的禁令；不含物理静默条目）。 */
export const CONTRACT_PROMPT_LINES = Object.freeze({
  'no-numeric-relationship': '关系不记成分数，也不画进度。',
  'external-not-overwrite-self': '外面听来的话，不会直接改掉我说过的自己；要认，得我自己开口，带着出处，能查，也能收回。',
});

/** 只取「进提示词」的规则（promptExposed）对应的短句，按 RULES 顺序；物理静默条目不在此；永不抛。 */
export function contractPromptLines() {
  try {
    const lines = [];
    for (const id of promptExposedRules()) {
      const line = CONTRACT_PROMPT_LINES[id];
      if (isString(line) && line !== '') lines.push(line);
    }
    return lines;
  } catch { return []; }
}

/** 契约层的提示词节（有短句才有节）；永不抛。 */
export function contractPromptSection() {
  try {
    const lines = contractPromptLines();
    if (lines.length === 0) return '';
    return ['## 做事的分寸', ...lines.map((line) => `- ${line}`)].join('\n');
  } catch { return ''; }
}

/** 文本是否漏出物理静默条目的关键词；命中返回规则 id（去重保序）；非串 → []；永不抛。 */
export function rulePromptLeaks(text) {
  const leaked = [];
  try {
    if (!isString(text)) return leaked;
    const normalized = normalize(text);
    for (const ruleId of Object.keys(SILENT_LEAK_TERMS)) {
      const terms = SILENT_LEAK_TERMS[ruleId];
      for (const term of terms) {
        if (normalized.includes(term)) { leaked.push(ruleId); break; }
      }
    }
  } catch { /* 读不动就当作没有命中 */ }
  return leaked;
}
