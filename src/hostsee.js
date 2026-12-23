/**
 * 宿主感知入账（core-182）：宿主工具的观察结果 → see 事件（source=world）。
 * 只认 HOST_PERCEIVE_TOOLS 六名单；只写 observe；永不抛。
 */
import { observe } from './capture.js';

export const HOST_PERCEIVE_TOOLS = Object.freeze(['read', 'glob', 'grep', 'web_search', 'web_fetch', 'read_image']);
export const HOST_SEE_MAX_CHARS = 2000;

const skipped = () => ({ ok: false, why: 'skipped', message: '这次调用没成，不记' });
function cleanAudience(a) {
  try {
    if (!a || typeof a !== 'object') return null;
    if (a.kind === 'owner') return { kind: 'owner', id: null };
    if (a.kind === 'public') return { kind: 'public', id: null };
    if ((a.kind === 'group' || a.kind === 'person') && typeof a.id === 'string' && a.id.trim() !== '') return { kind: a.kind, id: a.id.trim() };
  } catch { /* 坏受众回落 owner */ }
  return null;
}
const badArgs = () => ({ ok: false, why: 'bad-args', message: '这次调用读不出来' });
const internal = () => ({ ok: false, why: 'internal', message: '这次没记下来' });

const READ_FAIL = Symbol('hostsee-read-fail');
const readFail = () => Object.assign(new Error('hostsee: field read failed'), { [READ_FAIL]: true });
const readField = (target, key) => { try { return target[key]; } catch { throw readFail(); } };
/** 键排序的稳定 JSON：读字段异常 → 抛 READ_FAIL；循环引用 / 不可序列化由调用方降级为空串。 */
function stableJson(value) {
  const seen = new Set();
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v)) throw new Error('cycle');
    seen.add(v);
    let out;
    if (Array.isArray(v)) {
      const n = readField(v, 'length');
      out = [];
      for (let i = 0; i < n; i += 1) out.push(walk(readField(v, i)));
    } else {
      let keys;
      try { keys = Object.keys(v); } catch { throw readFail(); }
      out = {};
      for (const k of keys.sort()) out[k] = walk(readField(v, k));
    }
    seen.delete(v);
    return out;
  };
  const text = JSON.stringify(walk(value));
  return text === undefined ? '' : text;
}
const degrade = (error, fallback) => { if (error && error[READ_FAIL]) throw error; return fallback; };

export function hostSeeRecord(exec, result, deps = {}) {
  let name, isErr;
  try {
    name = exec?.name;
    isErr = result?.isError === true;
  } catch { return badArgs(); }
  if (!HOST_PERCEIVE_TOOLS.includes(name) || isErr) return skipped();

  let file, toolUseId, now, recallTaintRefs, audience;
  try {
    if (deps === null || typeof deps !== 'object') return internal();
    file = deps.file;
    toolUseId = deps.toolUseId;
    now = typeof deps.now === 'function' ? deps.now : () => new Date();
    recallTaintRefs = deps.recallTaintRefs;
    audience = cleanAudience(deps.audience) || { kind: 'owner', id: null };
  } catch { return internal(); }
  if (typeof file !== 'string' || file === '') return internal();
  if (typeof toolUseId !== 'string' || toolUseId === '') return internal();

  let body, taint, taintRefs, truncated;
  try {
    const args = exec.arguments;
    const isObj = args !== null && typeof args === 'object' && !Array.isArray(args);
    let argStr = '{}';
    if (isObj) {
      try { argStr = String(stableJson(args)); } catch (error) { argStr = degrade(error, ''); }
    }
    argStr = argStr.slice(0, 200);

    const value = result.value;
    let summary = '';
    if (typeof value === 'string') summary = value;
    else {
      let got = false;
      const content = result.content;
      if (Array.isArray(content)) {
        const parts = [];
        for (const block of content) {
          if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
        }
        if (parts.length > 0) { summary = parts.join('\n'); got = true; }
      }
      if (!got && value !== undefined) {
        try { summary = stableJson(value); } catch (error) { summary = degrade(error, ''); }
      }
    }

    taint = null; taintRefs = [];
    if (name === 'web_search' || name === 'web_fetch') {
      taint = 'untrusted'; taintRefs = [`${toolUseId}:host-source`];
    } else if (name === 'read_image') {
      const url = isObj ? args.url : undefined;
      if (url !== undefined && url !== null && /^https?:\/\//i.test(String(url).trim())) {
        taint = 'untrusted'; taintRefs = [`${toolUseId}:host-source`];
      }
    }

    const raw = `[${name}] ${argStr}\n${summary}`;
    truncated = raw.length > HOST_SEE_MAX_CHARS;
    body = truncated ? raw.slice(0, HOST_SEE_MAX_CHARS) : raw;
  } catch { return badArgs(); }

  try {
    const seen = observe({
      file, from: { kind: 'world', person_id: null }, body, refs: [], tags: ['host-see'],
      audience, taint, taint_refs: taintRefs, now, recallTaintRefs,
    });
    return { ok: true, seenId: seen?.id, truncated };
  } catch { return internal(); }
}
