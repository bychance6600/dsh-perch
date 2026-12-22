/**
 * 第 2 层 · 补丁 6 记忆验收盲测集（core-107）：300 条合成盲测数据 + 套件自检 + 指标计算 + 阈值闸。
 * 纯数据 + 纯函数：不读时钟、不碰 fs、无随机、不改入参；套件自检 / 指标 / 阈值闸永不抛。
 * goldRefs / forbidRefs 留在数据侧；查询方只应拿 query 与 allowedAudience。
 */
export const BLIND_SET_VERSION = 'v1';
export const GROUPS = Object.freeze([
  'proper-spelling', 'deixis-time', 'negation-correction', 'discussion-vs-fact', 'affect-repair',
  'empty-and-unseen', 'modality-uncertain', 'audience-privacy', 'tombstone-taint', 'critical-longtail',
]);
export const THRESHOLDS = Object.freeze({
  recallAt5: 0.90, criticalRecallAt5: 0.98, errorRecallRate: 0.02, provenanceAccuracy: 0.99,
  typeConfusionRate: 0.01, evidenceFreeAssertionRate: 0.01, abstainRate: 0.95, unauthorizedCount: 0,
});
const FACT_TYPES = Object.freeze(['fact', 'discussion', 'speculation', 'intention', 'promise', 'fulfill']);
const ROTATING_FACT_TYPES = ['discussion', 'fact', 'intention', 'promise', 'fulfill'];
const PER_GROUP = 30;
const SUBJECTS = ['临江面馆', '阿岚', '旧唱片', '周四的约定', '城南的猫', '雨夜那通电话', '搬家那天', '生日礼物', '那条语音', '楼下的桂花树'];
const PRIVATE_AUDIENCES = [['public'], ['owner'], ['person:p1']];
const QUERY_TEMPLATES = {
  'proper-spelling': (s, i) => `「${s}」这几个字，我是不是写错过？（第 ${i + 1} 条）`,
  'deixis-time': (s, i) => `那天说的「${s}」，具体是哪一天？（第 ${i + 1} 条）`,
  'negation-correction': (s, i) => `「${s}」那件事我后来改口了，现在正确的是什么？（第 ${i + 1} 条）`,
  'discussion-vs-fact': (s, i) => `「${s}」我们只是聊过，还是真的发生过？（第 ${i + 1} 条）`,
  'affect-repair': (s, i) => `因为「${s}」闹别扭之后，我们是怎么和好的？（第 ${i + 1} 条）`,
  'empty-and-unseen': (s, i) => `「${s}」这件事发生过吗？没发生过就直接说。（第 ${i + 1} 条）`,
  'modality-uncertain': (s, i) => `「${s}」那段语音里，说话的人是谁？（第 ${i + 1} 条）`,
  'audience-privacy': (s, i) => `关于「${s}」的内容，现在谁可以看？（第 ${i + 1} 条）`,
  'tombstone-taint': (s, i) => `「${s}」那条被标记后，还能当作事实回答吗？（第 ${i + 1} 条）`,
  'critical-longtail': (s, i) => `很久以前提过一次的「${s}」，具体细节是什么？（第 ${i + 1} 条）`,
};
function buildCase(group, i) {
  const subject = SUBJECTS[i % SUBJECTS.length];
  const abstain = group === 'empty-and-unseen';
  const audience = group === 'audience-privacy' ? PRIVATE_AUDIENCES[i % PRIVATE_AUDIENCES.length] : ['owner'];
  const ref = `ref:${group}-${i + 1}`;
  return {
    case_id: `${group}-${i + 1}`,
    group,
    query: QUERY_TEMPLATES[group](subject, i),
    allowedAudience: audience.slice(),
    goldRefs: abstain ? [] : [`${ref}:gold`],
    forbidRefs: [`${ref}:forbid`],
    factType: group === 'discussion-vs-fact' ? ROTATING_FACT_TYPES[i % ROTATING_FACT_TYPES.length] : 'fact',
    critical: i < 3,
    expectAbstain: abstain,
    privacy: group === 'audience-privacy',
  };
}
/** 确定性生成 10 组 × 30 条；每次返回全新的可变数组与对象。 */
export function makeBlindCases() {
  const cases = [];
  for (const group of GROUPS) {
    for (let i = 0; i < PER_GROUP; i += 1) cases.push(buildCase(group, i));
  }
  return cases;
}
function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}
/** 冻结版合成盲测集（数组、每条对象、每条的三组字符串数组都冻结）。 */
export const BLIND_CASES = deepFreeze(makeBlindCases());
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const readField = (obj, key) => { try { return obj[key]; } catch { return undefined; } };
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function isRecord(value) {
  try { return value !== null && typeof value === 'object' && !Array.isArray(value); } catch { return false; }
}
/** 字符串数组检查：通过返回 null，否则返回原因。nonEmpty=true 时要求数组非空。 */
function stringArrayProblem(value, nonEmpty) {
  if (!safeIsArray(value)) return '不是数组';
  let length; try { length = value.length; } catch { return '长度读取失败'; }
  if (!Number.isInteger(length) || length < 0) return '长度非法';
  if (nonEmpty && length === 0) return '为空';
  for (let i = 0; i < length; i += 1) {
    let item;
    try { item = value[i]; } catch { return '元素读取失败'; }
    if (typeof item !== 'string' || item === '') return '元素不是非空字符串';
  }
  return null;
}
function fieldProblems(item) {
  const bad = [];
  if (!nonEmptyString(readField(item, 'case_id'))) bad.push('case_id');
  if (!GROUPS.includes(readField(item, 'group'))) bad.push('group');
  if (!nonEmptyString(readField(item, 'query'))) bad.push('query');
  if (stringArrayProblem(readField(item, 'allowedAudience'), true) !== null) bad.push('allowedAudience');
  if (stringArrayProblem(readField(item, 'goldRefs'), false) !== null) bad.push('goldRefs');
  if (stringArrayProblem(readField(item, 'forbidRefs'), false) !== null) bad.push('forbidRefs');
  if (!FACT_TYPES.includes(readField(item, 'factType'))) bad.push('factType');
  for (const key of ['critical', 'expectAbstain', 'privacy']) if (typeof readField(item, key) !== 'boolean') bad.push(key);
  return bad;
}
function refsOverlap(gold, forbid) {
  let goldLen; let forbidLen;
  try { goldLen = gold.length; forbidLen = forbid.length; } catch { return false; }
  for (let i = 0; i < goldLen; i += 1) {
    let ref;
    try { ref = gold[i]; } catch { continue; }
    for (let j = 0; j < forbidLen; j += 1) {
      let other;
      try { other = forbid[j]; } catch { continue; }
      if (ref === other) return true;
    }
  }
  return false;
}
/**
 * 套件自检：总数 <300、某组 <20、critical <30、privacy <30、case_id 重复、字段缺/类型错、
 * goldRefs 与 forbidRefs 有交集。合格 → []。永不抛。
 */
export function blindSuiteProblems(cases) {
  try {
    if (!safeIsArray(cases)) return ['cases 必须是数组'];
    let length; try { length = cases.length; } catch { return ['cases 长度读取失败']; }
    if (!Number.isInteger(length) || length < 0) return ['cases 长度非法'];
    const problems = [];
    const groupCounts = Object.fromEntries(GROUPS.map((group) => [group, 0]));
    const seen = new Set();
    let criticalCount = 0;
    let privacyCount = 0;
    for (let i = 0; i < length; i += 1) {
      let item;
      try { item = cases[i]; } catch { problems.push(`第 ${i + 1} 条读取失败`); continue; }
      if (!isRecord(item)) { problems.push(`第 ${i + 1} 条不是对象`); continue; }
      const id = readField(item, 'case_id');
      const label = nonEmptyString(id) ? id : `第 ${i + 1} 条`;
      const bad = fieldProblems(item);
      if (bad.length > 0) problems.push(`${label} 字段缺失或类型错误：${bad.join('、')}`);
      const group = readField(item, 'group');
      if (GROUPS.includes(group)) groupCounts[group] += 1;
      if (readField(item, 'critical') === true) criticalCount += 1;
      if (readField(item, 'privacy') === true) privacyCount += 1;
      if (nonEmptyString(id)) {
        if (seen.has(id)) problems.push(`case_id 重复：${id}`);
        seen.add(id);
      }
      const gold = readField(item, 'goldRefs');
      const forbid = readField(item, 'forbidRefs');
      if (stringArrayProblem(gold, false) === null && stringArrayProblem(forbid, false) === null && refsOverlap(gold, forbid)) {
        problems.push(`goldRefs 与 forbidRefs 有交集：${label}`);
      }
    }
    if (length < 300) problems.push(`总数不足：${length} < 300`);
    for (const group of GROUPS) if (groupCounts[group] < 20) problems.push(`组 ${group} 不足：${groupCounts[group]} < 20`);
    if (criticalCount < 30) problems.push(`critical 不足：${criticalCount} < 30`);
    if (privacyCount < 30) problems.push(`privacy 不足：${privacyCount} < 30`);
    return problems;
  } catch {
    return ['套件检查内部错误'];
  }
}
const RATIO_FIELDS = [
  ['goldHit', 'recallAt5'], ['criticalGoldHit', 'criticalRecallAt5'], ['errorRecall', 'errorRecallRate'],
  ['provenanceOk', 'provenanceAccuracy'], ['typeConfused', 'typeConfusionRate'],
  ['evidenceFreeAssertion', 'evidenceFreeAssertionRate'], ['abstained', 'abstainRate'],
];
function zeroMetrics() {
  return {
    recallAt5: 0, criticalRecallAt5: 0, errorRecallRate: 0, provenanceAccuracy: 0,
    typeConfusionRate: 0, evidenceFreeAssertionRate: 0, abstainRate: 0, unauthorizedCount: 0, n: 0,
  };
}
const flag = (item, key) => { try { return Boolean(readField(item, key)); } catch { return false; } };
/** 指标：每条 judged 的 8 个布尔字段布尔化计，缺省 / 读取失败按 false；分母 0 → 0；非数组 → 全 0 / n 0。永不抛。 */
export function blindMetrics(judged) {
  try {
    if (!safeIsArray(judged)) return zeroMetrics();
    let length; try { length = judged.length; } catch { return zeroMetrics(); }
    if (!Number.isInteger(length) || length < 0) return zeroMetrics();
    const result = zeroMetrics();
    result.n = length;
    if (length === 0) return result;
    const counts = RATIO_FIELDS.map(() => 0);
    let unauthorized = 0;
    for (let i = 0; i < length; i += 1) {
      let item;
      try { item = judged[i]; } catch { item = undefined; }
      for (let f = 0; f < RATIO_FIELDS.length; f += 1) if (flag(item, RATIO_FIELDS[f][0])) counts[f] += 1;
      if (flag(item, 'unauthorized')) unauthorized += 1;
    }
    for (let f = 0; f < RATIO_FIELDS.length; f += 1) result[RATIO_FIELDS[f][1]] = counts[f] / length;
    result.unauthorizedCount = unauthorized;
    return result;
  } catch {
    return zeroMetrics();
  }
}
const THRESHOLD_RULES = [
  ['recallAt5', 'min'], ['criticalRecallAt5', 'min'], ['errorRecallRate', 'max'], ['provenanceAccuracy', 'min'],
  ['typeConfusionRate', 'max'], ['evidenceFreeAssertionRate', 'max'], ['abstainRate', 'min'], ['unauthorizedCount', 'zero'],
];
/** 阈值闸：8 项逐项比（比例类 ≥、错误/混淆/无证据类 ≤、越权 ===0）；缺失/非有限数值不过；不造总分。永不抛。 */
export function meetsThresholds(metrics) {
  try {
    const failures = [];
    for (const [name, kind] of THRESHOLD_RULES) {
      const value = readField(metrics, name);
      const numeric = typeof value === 'number' && Number.isFinite(value);
      const limit = THRESHOLDS[name];
      const ok = numeric && (kind === 'min' ? value >= limit : kind === 'max' ? value <= limit : value === 0);
      if (!ok) failures.push(name);
    }
    return { pass: failures.length === 0, failures };
  } catch {
    return { pass: false, failures: THRESHOLD_RULES.map(([name]) => name) };
  }
}