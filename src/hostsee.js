/**
 * 宿主感知入账（core-182）：宿主工具的观察结果 → see 事件（source=world）。
 * 只认 HOST_PERCEIVE_TOOLS 六名单；只写 observe；永不抛。
 */
import { observe } from './capture.js';

export const HOST_PERCEIVE_TOOLS = Object.freeze(['read', 'glob', 'grep', 'web_search', 'web_fetch', 'read_image']);
export const HOST_SEE_MAX_CHARS = 2000;

const skipped = () => ({ ok: false, why: 'skipped', message: '这次调用没成，不记' });
const badArgs = () => ({ ok: false, why: 'bad-args', message: '这次调用读不出来' });
const internal = () => ({ ok: false, why: 'internal', message: '这次没记下来' });

/** 键排序的稳定 JSON（循环引用抛，外层兜住）。 */
function stableJson(value) {
  const seen = new Set();
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v)) throw new Error('cycle');
    seen.add(v);
    let out;
    if (Array.isArray(v)) out = v.map(walk);
    else {
      out = {};
      for (const k of Object.keys(v).sort()) out[k] = walk(v[k]);
    }
    seen.delete(v);
    return out;
  };
  const text = JSON.stringify(walk(value));
  return text === undefined ? '' : text;
}

export function hostSeeRecord(exec, result, deps = {}) {
  let name, isErr;
  try {
    name = exec?.name;
    isErr = result?.isError === true;
  } catch { return badArgs(); }
  if (!HOST_PERCEIVE_TOOLS.includes(name) || isErr) return skipped();

  let file, toolUseId, now, recallTaintRefs;
  try {
    if (deps === null || typeof deps !== 'object') return internal();
    file = deps.file;
    toolUseId = deps.toolUseId;
    now = typeof deps.now === 'function' ? deps.now : () => new Date();
    recallTaintRefs = deps.recallTaintRefs;
  } catch { return internal(); }
  if (typeof file !== 'string' || file === '') return internal();
  if (typeof toolUseId !== 'string' || toolUseId === '') return internal();

  let body, taint, taintRefs, truncated;
  try {
    const args = exec.arguments;
    const isObj = args !== null && typeof args === 'object' && !Array.isArray(args);
    let argStr = '{}';
    if (isObj) {
      try { argStr = String(JSON.stringify(args) ?? ''); } catch { argStr = ''; }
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
        try { summary = stableJson(value); } catch { summary = ''; }
      }
    }

    taint = null; taintRefs = [];
    if (name === 'web_search' || name === 'web_fetch') {
      taint = 'untrusted'; taintRefs = [`${toolUseId}:host-source`];
    } else if (name === 'read_image') {
      const url = isObj ? args.url : undefined;
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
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
      audience: { kind: 'owner', id: null }, taint, taint_refs: taintRefs, now, recallTaintRefs,
    });
    return { ok: true, seenId: seen?.id, truncated };
  } catch { return internal(); }
}
