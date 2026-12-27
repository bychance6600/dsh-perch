/**
 * 第 1 层 · 事件模型：一条事件长什么样（账本格式 v2）。只钉形状——字段/类型/枚举/必填可空/时区/墓碑，
 * 外加格式版本（只认 ≤v2）、结构指纹（字段/kind/必填/非 type 枚举变了没升版 → 测试红）与类型表指纹
 * （开放动作表：加类型不升版，但类型表自己有守护）这几件守护。本卡不写盘：不算 body_hash /
 * self_hash、不分配 seq、不碰 fs，只给 core-058 提供 `canonicalize()`。`required` = makeEvent 不代填、
 * 调用方必须给的字段；validateEvent 要求每个字段都在场（可空 = 允许 null，不允许缺席），未知/派生字段一律拒。
 */
import { createHash } from 'node:crypto';
import { fail } from './errors.js';
/** 账本格式版本。改字段语义 / 删字段 / 可空变必填都必须升它。 */
export const LEDGER_FORMAT_VERSION = 2;
/**
 * 事件种类：前 14 个是原 B1 §1 的 13 个 + `deleted`（§3 要求写删除审计事件，卡 §〇.4），顺序不动；
 * 后 62 个是 18 补丁登记的新类型（按图纸分组顺序，只登记不加实现，语义归各层；
 * `plan-step-observed` / `continuity-issue` 按主人 2026-12-14 拍板的写法）。
 */
export const EVENT_TYPES = Object.freeze([
  'utterance', 'judgment', 'revise', 'correction', 'refusal', 'reunion', 'see',
  'do', 'think', 'taint-cleared', 'rotation', 'derived', 'derived-invalidated', 'deleted',
  'judgment-revised', 'judgment-withdrawn', 'action-observed', 'outcome-observed', 'revision',
  'intention-created', 'intention-updated', 'intention-suspended', 'intention-resumed', 'intention-withdrawn',
  'interest-noted', 'interest-revisited', 'interest-paused', 'interest-ended',
  'plan-proposed', 'plan-step-observed', 'plan-revised', 'plan-abandoned',
  'affect-report', 'affect-revisited', 'regulation-action', 'affect-revised',
  'interaction-observed', 'boundary-set', 'boundary-acknowledged', 'rupture-noted', 'repair-proposed',
  'repair-accepted', 'repair-declined', 'contact-paused', 'contact-resumed',
  'entity-alias-proposed', 'entity-alias-confirmed', 'entity-alias-rejected', 'episode-link', 'episode-split', 'index-correction',
  'identity-configured', 'identity-corrected', 'reset-started', 'reset-completed', 'deletion-requested', 'deletion-completed',
  'speech-intent', 'speech-suppressed', 'delivery-attempt', 'delivery-result',
  'contact-consent', 'contact-stop-requested', 'delivery-corrected', 'interaction-repair-proposed', 'interaction-repair-response',
  'perception-result', 'speaker-match',
  'wake-opportunity', 'wake-context-selected', 'wake-outcome',
  'rotation-proposed', 'rotation-started', 'rotation-completed', 'rotation-failed', 'continuity-issue',
  'growth-review-offer',
]);
/** 她做了什么，与 `type`（事件种类）分开记（B1 §关键定义）。 */
export const ACTION_TYPES = Object.freeze(['say', 'do', 'see', 'think']);
const SOURCE_KINDS = Object.freeze(['her', 'owner', 'other', 'world', 'system']);
const AUDIENCE_KINDS = Object.freeze(['owner', 'person', 'group', 'public']);
/** 造一条字段规格 `{ name, required, kind, values? }`，逐条冻结。 */
function spec(name, required, kind, values) {
  const entry = { name, required, kind };
  if (values !== undefined) entry.values = Object.freeze([...values]);
  return Object.freeze(entry);
}
/** 冻结的字段规格表——账本格式 v2 的唯一定义。「算出来的不存」：不许夹带派生字段。 */
export const EVENT_FIELDS = Object.freeze([
  spec('seq', false, 'number'), spec('id', true, 'string'), spec('turn_id', true, 'string'),
  spec('type', true, 'enum', EVENT_TYPES), spec('ts', true, 'string'), spec('recorded_at', false, 'string'),
  spec('body', true, 'string'), spec('body_hash', false, 'nullable'), spec('refs', false, 'array'),
  spec('tags', false, 'array'), spec('fidelity', false, 'enum', ['original', 'transcript', 'summary']),
  spec('source', true, 'object'), spec('audience', true, 'object'),
  spec('inferred', false, 'boolean'), spec('taint', false, 'nullable', ['untrusted']),
  spec('taint_refs', false, 'array'), spec('evidence_refs', false, 'array'), spec('counterevidence_refs', false, 'array'),
  spec('prev_hash', false, 'nullable'),
  spec('self_hash', false, 'nullable'), spec('action', false, 'nullable', ACTION_TYPES),
]);
const KNOWN_FIELDS = new Set(EVENT_FIELDS.map((field) => field.name));
/** v2 新增的可缺席字段：旧账没有这两个字段也合法（缺省不写），读侧按空数组处理；新写经由 makeEvent 缺省补 []。 */
const ABSENTABLE_FIELDS = new Set(['evidence_refs', 'counterevidence_refs']);
function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      out[key] = sortValue(value[key]);
    }
    return out;
  }
  return value;
}
/** 只收 JSON 值：Date / bigint / 函数 / symbol / NaN / Infinity / 顶层 undefined 一律拒——它们会被序列化悄悄改样，哈希就错了。 */
function rejectNonJson(value, path) {
  const type = typeof value;
  if (value === null || type === 'string' || type === 'boolean') return;
  if (type === 'number') {
    if (!Number.isFinite(value)) fail('E_BAD_ARGUMENT', `canonicalize：${path} 不是 JSON 值（NaN / Infinity）`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => { if (item !== undefined) rejectNonJson(item, `${path}[${index}]`); });
    return;
  }
  const proto = type === 'object' ? Object.getPrototypeOf(value) : undefined;
  if (proto === Object.prototype || proto === null) {
    for (const key of Object.keys(value)) if (value[key] !== undefined) rejectNonJson(value[key], `${path}.${key}`);
    return;
  }
  fail('E_BAD_ARGUMENT', `canonicalize：${path} 不是 JSON 值（${type === 'object' ? '只收普通对象，Date / Map 之类不行' : type}）`);
}
/** 稳定序 JSON：递归、键名排序、丢 `undefined`；数组保序，非对象直接交给 JSON.stringify。只收 JSON 值。 */
export function canonicalize(value) {
  rejectNonJson(value, '$');
  return JSON.stringify(sortValue(value));
}
/**
 * 结构指纹的输入视图：字段规格照抄，只把 `type` 项的枚举值摘掉
 * （开放动作表：加类型不改结构指纹、不升账本版本；类型表另有 TYPES_FINGERPRINT 守护）。不改 EVENT_FIELDS 本身。
 */
function schemaSpecView() {
  return EVENT_FIELDS.map((field) => (field.name === 'type'
    ? { name: field.name, required: field.required, kind: field.kind }
    : field));
}
/** 现算结构指纹：字段 / kind / 必填 / 非 type 字段的枚举值任改一处，值就变；`type` 的枚举值不参与。 */
export function specFingerprint() {
  return sha256Hex(canonicalize(schemaSpecView()));
}
/** 结构指纹常量 = `sha256(canonicalize(EVENT_FIELDS 去掉 type 枚举值的视图))`（裸 64 位十六进制）。 */
export const SCHEMA_FINGERPRINT = 'f7691004eff4b1b402204f1c625cf18893db7f7db22a63e4348da1f1857f77de';
/** 现算类型表指纹：`sha256(canonicalize(EVENT_TYPES))`。 */
export function typesFingerprint() {
  return sha256Hex(canonicalize(EVENT_TYPES));
}
/** 类型表指纹常量 = `sha256(canonicalize(EVENT_TYPES))`（裸 64 位十六进制）；加类型要同步改它，不升账本版本。 */
export const TYPES_FINGERPRINT = 'adbe2faa35887df63fb89650118526c06a4cf42a1a38898b83fe7d8dd788d5d5';
const TIME_ZONE_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function timeProblem(value) {
  if (typeof value !== 'string') return '必须是字符串';
  if (!TIME_ZONE_SUFFIX.test(value)) return '必须带时区（Z 或 ±HH:MM）：没有时区不能当账本时间';
  return Number.isNaN(Date.parse(value)) ? '不是能被 Date.parse 读出来的时间' : null;
}
function partyProblem(value, kinds, idName) {
  if (!isPlainObject(value)) return `必须是对象 { kind, ${idName} }`;
  if (!kinds.includes(value.kind)) return `kind 必须是 ${kinds.join(' | ')} 之一`;
  const id = value[idName];
  return typeof id === 'string' || id === null ? null : `${idName} 只能是字符串或 null`;
}
function stringArrayProblem(value) {
  if (!Array.isArray(value)) return '必须是字符串数组';
  return value.every((item) => typeof item === 'string') ? null : '必须是字符串数组（里面有非字符串）';
}
/** 单字段类型/枚举检查：回 why 表示不合法，回 null 表示这关过了。 */
function fieldProblem(field, value) {
  switch (field.kind) {
    case 'string':
      return typeof value === 'string' ? null : '必须是字符串';
    case 'number': // 目前只有 seq：null 交给追加器分配，非 null 必须 ≥1 的整数
      if (value === null) return null;
      return Number.isInteger(value) && value >= 1 ? null : '必须是 ≥1 的整数，或者 null';
    case 'boolean':
      return typeof value === 'boolean' ? null : '必须是 boolean';
    case 'object':
      if (field.name === 'source') {
        const party = partyProblem(value, SOURCE_KINDS, 'person_id');
        if (party !== null) return party;
        // core-233（B8）：source 可带 sender 的显示名 nickname / card（都可选；出现时必须是字符串）。
        for (const name of ['nickname', 'card']) {
          if (Object.prototype.hasOwnProperty.call(value, name) && typeof value[name] !== 'string') return `${name} 只能是字符串`;
        }
        return null;
      }
      if (field.name === 'audience') return partyProblem(value, AUDIENCE_KINDS, 'id');
      return isPlainObject(value) ? null : '必须是对象';
    case 'array':
      return stringArrayProblem(value);
    case 'enum':
      return field.values.includes(value) ? null : `必须是 ${field.values.join(' | ')} 之一`;
    case 'nullable':
      if (value === null) return null;
      if (field.values !== undefined) return field.values.includes(value) ? null : `必须是 null 或 ${field.values.join(' | ')} 之一`;
      return typeof value === 'string' ? null : '必须是字符串或 null';
    default:
      return `规格里没有这种 kind：${String(field.kind)}`;
  }
}
/** 校验一条事件，**永不抛**。→ `{ ok, problems: [{ field, why }] }`。 */
export function validateEvent(input) {
  if (!isPlainObject(input)) return { ok: false, problems: [{ field: '(event)', why: '事件必须是一个对象' }] };
  const problems = [];
  try {
    for (const key of Object.keys(input)) {
      if (!KNOWN_FIELDS.has(key)) problems.push({ field: key, why: '不是账本格式 v2 的字段（派生/未知字段不许进账本）' });
    }
    for (const field of EVENT_FIELDS) {
      const value = input[field.name];
      if (value === undefined) {
        if (ABSENTABLE_FIELDS.has(field.name)) continue; // 可缺席字段：缺席合法，读侧按空处理
        problems.push({ field: field.name, why: field.required ? '缺少必填字段' : '缺少字段（可写 null，但不能缺席）' });
        continue;
      }
      const why = fieldProblem(field, value);
      if (why !== null) problems.push({ field: field.name, why });
    }
    for (const name of ['ts', 'recorded_at']) {
      if (typeof input[name] !== 'string') continue; // 类型不对上面已经报过
      const why = timeProblem(input[name]);
      if (why !== null) problems.push({ field: name, why });
    }
    // 墓碑：正文清空可以，但 body_hash 得留着，否则链和「这条曾是什么」都断了。
    if (input.body === '' && (input.body_hash === null || input.body_hash === '')) {
      problems.push({ field: 'body_hash', why: 'body 为空时必须保留 body_hash（墓碑不能把两个都清空）' });
    }
  } catch (cause) {
    // 校验自己不该炸；真炸了也只报事实，不把异常甩给调用方。
    problems.push({ field: '(validator)', why: `校验过程出了岔子：${String(cause?.message ?? cause)}` });
  }
  return { ok: problems.length === 0, problems };
}
function recordedAt(now) {
  let raw;
  try { raw = now(); } catch (cause) { return fail('E_BAD_ARGUMENT', 'now() 没给出时间，账本时间补不出来', { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', 'now() 给出的不是能用的时间，账本时间补不出来');
  return time.toISOString();
}
/** 按模型造事件：补默认值（见 defaults / recordedAt），再校验；不合法抛 `PerchError(E_BAD_ARGUMENT)`，message 带第一条 problem 的 field + why。 */
export function makeEvent(input, { now = () => new Date() } = {}) {
  const event = { ...(isPlainObject(input) ? input : {}) };
  // 只补「缺席」的：显式给的 null / false / [] 原样留下。recorded_at 要现算，单独一条。
  const defaults = [
    ['seq', null], ['body_hash', null], ['refs', []], ['tags', []], ['fidelity', 'original'],
    ['inferred', false], ['taint', null], ['taint_refs', []], ['evidence_refs', []], ['counterevidence_refs', []],
    ['prev_hash', null], ['self_hash', null], ['action', null],
  ];
  for (const [name, value] of defaults) if (event[name] === undefined) event[name] = value;
  if (event.recorded_at === undefined) event.recorded_at = recordedAt(now);
  const { ok, problems } = validateEvent(event);
  if (!ok) {
    const [first] = problems;
    fail('E_BAD_ARGUMENT', `事件不合法：${first.field} — ${first.why}`, {
      context: { field: first.field, why: first.why, problems },
    });
  }
  return event;
}
/** 格式版本必须是正整数，且不得比本程序认识的版本新（免得静默丢字段）；旧版本照常读取（不因版本拒绝旧账）。→ 回传版本号。 */
export function checkFormatVersion(version) {
  if (!Number.isInteger(version) || version < 1) {
    fail('E_BAD_ARGUMENT', `账本格式版本必须是正整数，收到 ${String(version)}`);
  }
  if (version > LEDGER_FORMAT_VERSION) {
    fail('E_BAD_ARGUMENT', `账本格式版本 ${version} 比本程序认识的 v${LEDGER_FORMAT_VERSION} 新，拒绝读取（免得静默丢字段）`);
  }
  return version;
}
