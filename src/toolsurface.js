/**
 * 第 3 层 · 工具面（能力开关 + 收窄机制），纯函数。
 * 按能力类开关（web/files/draw/meme/present/stickers）算可见宿主工具，只减不加；
 * 自有工具（PERCH_TOOLS）恒可见，能力关在运行时由 ownToolVerdict 拒（capability-off）；
 * 收窄：unknown-name / denied / capability-off 报错不静默，registry 没登记齐就整批延后；
 * 上网总闸：web 不为 true → web_search/web_fetch 不可见；永不抛、不改入参、不算分、不碰 fs。
 */
export const ALLOWED_HOST_TOOLS = Object.freeze([
  'read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch',
  'comfy_draw', 'comfy_edit', 'comfy_refs', 'comfy_status', 'search_meme_wiki', 'present', 'read_image',
]);
export const DENIED_HOST_TOOLS = Object.freeze([
  'pwsh', 'subagent', 'subagent_fork', 'workflow', 'send_message', 'list_agents', 'skill', 'skill_search',
  'plugin_manager', 'create_goal', 'enter_worktree', 'ask_user_question', 'load_workspace_dependencies',
]);
export const DEFAULT_CAPABILITIES = Object.freeze({
  web: true, files: true, draw: true, meme: true, present: true, stickers: true,
});
export const TOOL_CAPABILITY = Object.freeze({
  read: 'files', write: 'files', edit: 'files', glob: 'files', grep: 'files', read_image: 'files',
  web_search: 'web', web_fetch: 'web',
  comfy_draw: 'draw', comfy_edit: 'draw', comfy_refs: 'draw', comfy_status: 'draw', search_meme_wiki: 'meme',
  present: 'present',
});
export const KNOWN_TOOL_NAMES = Object.freeze([...ALLOWED_HOST_TOOLS]);
export const PERCH_TOOLS = Object.freeze([
  'perch_remember', 'perch_reflect', 'perch_replay', 'perch_recall', 'perch_diary',
  'perch_say', 'perch_read', 'perch_watch', 'perch_sticker', 'perch_hear', 'perch_look',
]);
export const OWN_TOOLS_ALWAYS_VISIBLE = true;
const PERCH_SET = new Set(PERCH_TOOLS);

const KNOWN_SET = new Set(KNOWN_TOOL_NAMES);
const DENIED_SET = new Set(DENIED_HOST_TOOLS);
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isString = (value) => typeof value === 'string';
const isArraySafe = (value) => { try { return Array.isArray(value); } catch { return false; } };

/** 读 options 的一个键；读不动（getter 抛错 / 撤销 Proxy）→ ok:false。 */
function readOption(options, key) {
  if (options === null || (typeof options !== 'object' && typeof options !== 'function')) return { ok: true, value: undefined };
  try { return { ok: true, value: options[key] }; } catch { return { ok: false, value: undefined }; }
}

/** 逐项取数组里的字符串（非字符串、稀疏洞、索引 getter 抛错跳过）；读不动当空。永不抛。 */
function stringEntries(value) {
  const out = [];
  try {
    if (!Array.isArray(value)) return out;
    const { length } = value;
    for (let i = 0; i < length; i += 1) {
      let item;
      try { item = value[i]; } catch { continue; }
      if (isString(item)) out.push(item);
    }
  } catch { /* 读不动当空 */ }
  return out;
}

/** 严格字符串数组：不是数组、含非字符串、稀疏洞或读不动 → ok:false。永不抛。 */
function readStringArray(value) {
  try {
    if (!Array.isArray(value)) return { ok: false, items: [] };
    const { length } = value;
    const items = [];
    for (let i = 0; i < length; i += 1) {
      const item = value[i];
      if (!isString(item)) return { ok: false, items: [] };
      items.push(item);
    }
    return { ok: true, items };
  } catch { return { ok: false, items: [] }; }
}

/** 能力是否打开：只有 === true 算开；读不到 / 抛错一律算关（只减不加）。 */
function capabilityOn(capabilities, cap) {
  try { return capabilities !== null && capabilities !== undefined && capabilities[cap] === true; } catch { return false; }
}

/** 在 DENIED 或以 `job_` 开头 → true；非字符串 false；永不抛。 */
export function isDeniedTool(name) {
  try { return isString(name) && (DENIED_SET.has(name) || name.startsWith('job_')); } catch { return false; }
}

const EXTRA_TOOL_RE = /^[A-Za-z_][A-Za-z0-9_.:-]{0,79}$/;
/** 额外工具授权只接受插件/宿主工具名：危险工具、job_/schedule_、自有工具与既有能力工具都不走这条旁路。永不抛。 */
export function extraHostToolAllowed(name) {
  try {
    if (!isString(name) || !EXTRA_TOOL_RE.test(name)) return false;
    if (isDeniedTool(name) || name.startsWith('schedule_')) return false;
    if (name === 'run_code') return false; // DSH 禁止在 restrict 里点名 PTC 程序入口，不把它做成可勾选工具
    if (PERCH_SET.has(name)) return false;
    if (hasOwn(TOOL_CAPABILITY, name)) return false;
    return true;
  } catch { return false; }
}
/** 清洗额外工具授权：去重、保序、只留合法名字；坏输入当空。永不抛。 */
export function sanitizeExtraHostTools(value) {
  try {
    if (!Array.isArray(value)) return [];
    const out = [];
    for (const item of value) {
      if (!extraHostToolAllowed(item) || out.includes(item)) continue;
      out.push(item);
      if (out.length >= 100) break;
    }
    return out;
  } catch { return []; }
}

/** 在 ALLOWED / SCHEDULE / DENIED 或以 `job_` 开头；非字符串 false；永不抛。 */
export function isKnownHostTool(name) {
  try { return isString(name) && (KNOWN_SET.has(name) || DENIED_SET.has(name) || name.startsWith('job_')); } catch { return false; }
}

function filterVisible(candidates, capabilities) {
  const out = [];
  const seen = new Set();
  for (const name of candidates) {
    if (seen.has(name) || isDeniedTool(name) || !hasOwn(TOOL_CAPABILITY, name)) continue;
    if (!capabilityOn(capabilities, TOOL_CAPABILITY[name])) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/**
 * 可见宿主工具：baseTools 是「数组且每一项都是字符串」时从它起（实际注册的宿主工具），否则用 KNOWN_TOOL_NAMES。
 * 剔除 denied、未知（不在 TOOL_CAPABILITY）、能力不为 true 的；保序去重；结果 ⊆ base；永不抛。
 * 读失败（options 属性 getter 抛错 / 撤销 Proxy）一律 fail-closed → []：能力读不到算关，base 读不到不给工具。
 */
export function visibleHostTools(options = {}) {
  try {
    const capsOpt = readOption(options, 'capabilities');
    if (!capsOpt.ok) return [];
    const capabilities = capsOpt.value === undefined ? DEFAULT_CAPABILITIES : capsOpt.value;
    const baseOpt = readOption(options, 'baseTools');
    if (!baseOpt.ok) return [];
    const base = readStringArray(baseOpt.value);
    return filterVisible(base.ok ? base.items : KNOWN_TOOL_NAMES.slice(), capabilities);
  } catch { return []; }
}

/** 收窄工具面：只减不加，不认识的名字报错不静默；宿主登记没齐整批延后。永不抛。 */
export function narrowTools(baseTools, options = {}) {
  try {
    if (!isArraySafe(baseTools)) return { tools: [], errors: [], deferred: false };
    const capsOpt = readOption(options, 'capabilities');
    // capabilities 读不动（getter 抛错 / 撤销 Proxy）→ 全部按关处理
    const capabilities = !capsOpt.ok ? {} : (capsOpt.value === undefined ? DEFAULT_CAPABILITIES : capsOpt.value);
    const regOpt = readOption(options, 'registry');
    let deferred = !regOpt.ok;
    if (!deferred && regOpt.value !== undefined && regOpt.value !== null) {
      const reg = readStringArray(regOpt.value);
      deferred = !reg.ok || KNOWN_TOOL_NAMES.some((name) => !reg.items.includes(name));
    }
    const strings = stringEntries(baseTools);
    if (deferred) return { tools: strings.slice(), errors: [], deferred: true };
    const tools = [];
    const errors = [];
    const seenTools = new Set();
    const seenErrors = new Set();
    const addError = (tool, why) => {
      const key = `${why}\u0000${tool}`;
      if (seenErrors.has(key)) return;
      seenErrors.add(key);
      errors.push({ tool, why });
    };
    for (const name of strings) {
      if (!isKnownHostTool(name)) { addError(name, 'unknown-name'); continue; }
      if (isDeniedTool(name)) { addError(name, 'denied'); continue; }
      if (!capabilityOn(capabilities, TOOL_CAPABILITY[name])) { addError(name, 'capability-off'); continue; }
      if (seenTools.has(name)) continue;
      seenTools.add(name);
      tools.push(name);
    }
    return { tools, errors, deferred: false };
  } catch { return { tools: [], errors: [], deferred: false }; }
}

/** 上网总闸：只有 capabilities?.web === true 才开；永不抛。 */
export function webGateOpen(capabilities = DEFAULT_CAPABILITIES) {
  try { return capabilities !== null && capabilities !== undefined && capabilities.web === true; } catch { return false; }
}

/** 提示词里写的「我手上有什么」与实际可见工具面是否一致（字符串数组按集合比较）；永不抛。 */
export function promptToolsMatch(promptTools, visibleTools) {
  try {
    const prompt = readStringArray(promptTools);
    const visible = readStringArray(visibleTools);
    if (!prompt.ok || !visible.ok) return false;
    const a = new Set(prompt.items);
    const b = new Set(visible.items);
    if (a.size !== b.size) return false;
    for (const name of a) if (!b.has(name)) return false;
    return true;
  } catch { return false; }
}

/** 自有工具清单：恒可见，不受能力影响（能力关在运行时由 ownToolVerdict 拒）；每次返回新数组。 */
export function visibleOwnTools() {
  return [...PERCH_TOOLS];
}

/** 按能力判一个自有工具能不能用：{ok, why}；永不抛、不改入参。
 * 能力缺省用 DEFAULT_CAPABILITIES，只有严格 true 算开；读抛/坏一律算关。
 * perch_read 缺省 sourceType 视为 text（ok）；perch_hear 缺省/未知 sourceType fail-closed。 */
export function ownToolVerdict(name, capabilities, options = {}) {
  try {
    if (!isString(name) || !PERCH_SET.has(name)) return { ok: false, why: 'unknown-name' };
    const caps = capabilities === undefined ? DEFAULT_CAPABILITIES : capabilities;
    if (name === 'perch_sticker') return capabilityOn(caps, 'stickers') ? { ok: true, why: null } : { ok: false, why: 'capability-off' };
    if (name === 'perch_watch') return capabilityOn(caps, 'web') ? { ok: true, why: null } : { ok: false, why: 'capability-off' };
    if (name === 'perch_read') {
      const src = readOption(options, 'sourceType');
      if (!src.ok) return { ok: false, why: 'capability-off' };
      const type = src.value;
      if (type === undefined || type === 'text') return { ok: true, why: null };
      if (type === 'url') return capabilityOn(caps, 'web') ? { ok: true, why: null } : { ok: false, why: 'capability-off' };
      if (type === 'path') return capabilityOn(caps, 'files') ? { ok: true, why: null } : { ok: false, why: 'capability-off' };
      return { ok: false, why: 'capability-off' };
    }
    if (name === 'perch_hear') {
      const src = readOption(options, 'sourceType');
      if (!src.ok) return { ok: false, why: 'capability-off' };
      const type = src.value;
      if (type === 'url') return capabilityOn(caps, 'web') ? { ok: true, why: null } : { ok: false, why: 'capability-off' };
      if (type === 'path') return capabilityOn(caps, 'files') ? { ok: true, why: null } : { ok: false, why: 'capability-off' };
      return { ok: false, why: 'capability-off' };
    }
    return { ok: true, why: null };
  } catch { return { ok: false, why: 'capability-off' }; }
}

/** 提示词用的同一份工具 manifest：自有 11 项在前 + 可见宿主工具；读失败时宿主部分为空、自有仍 11 项；永不抛。 */
export function promptToolList(options = {}) {
  try {
    let host = [];
    try { host = visibleHostTools(options); } catch { host = []; }
    return [...PERCH_TOOLS, ...host];
  } catch { return [...PERCH_TOOLS]; }
}
