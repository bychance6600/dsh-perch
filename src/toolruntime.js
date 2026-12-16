/** 集成层 · 工具依赖适配器（core-196）：pull/hear/readFile/readBytes 只走注入宿主能力，永不抛/reject。 */
import fs from 'node:fs';
import path from 'node:path';
import { isInsideWorkspace } from './home.js';
import { hearVerdict } from './executor.js';
import { VOICEPRINT_STATES } from './audioperceive.js';
const MAX_BYTES = 256 * 1024, MAX_CHARS = 256 * 1024, TIMEOUT_MS = 15000;
const isObj = (v) => v !== null && typeof v === 'object';
const fail = (why, message) => (message === undefined ? { ok: false, why } : { ok: false, why, message });
const pos = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
/** 注入式真实适配器；全部失败 resolve 成形状结果，不抛。 */
export function createToolRuntime({ host } = {}) {
  const h = isObj(host) ? host : null;
  if (!h) { const stub = async () => fail('not-configured'); return Object.freeze({ pull: stub, hear: stub, readFile: stub, readBytes: stub }); }
  const fsOf = () => (isObj(h.fsImpl) ? h.fsImpl : fs);
  const checkPath = (p) => {
    if (typeof p !== 'string' || p === '') return { err: fail('bad-args') };
    const root = h.workspaceRoot;
    if (typeof root !== 'string' || root === '') return { err: fail('not-configured') };
    const target = path.isAbsolute(p) ? p : path.join(root, 'workspace', p);
    try { if (!isInsideWorkspace(root, target)) return { err: fail('denied', '这个文件不在 workspace 里，读不了') }; }
    catch { return { err: fail('denied', '这个文件不在 workspace 里，读不了') }; }
    return { target };
  };
  const statTooLarge = (target, max) => { try { const st = fsOf().statSync(target); return st && typeof st.size === 'number' && st.size > max; } catch { return false; } };
  async function readFile(p) {
    try {
      const c = checkPath(p); if (c.err) return c.err;
      const max = pos(h.maxBytes) ?? MAX_BYTES;
      if (typeof h.readFile !== 'function' && statTooLarge(c.target, max)) return fail('too-large', '文件太大了，读不了');
      let out = typeof h.readFile === 'function' ? await h.readFile(c.target) : fsOf().readFileSync(c.target, 'utf8');
      if (Buffer.isBuffer(out)) out = out.toString('utf8');
      if (typeof out !== 'string') return fail('unreadable', '这个文件读不出来');
      return Buffer.byteLength(out, 'utf8') > max ? fail('too-large', '文件太大了，读不了') : out;
    } catch { return fail('unreadable', '这个文件读不出来'); }
  }
  async function readBytes(p, maxBytes) {
    try {
      const c = checkPath(p); if (c.err) return c.err;
      const cap = pos(h.maxBytes) ?? MAX_BYTES, max = Math.min(cap, pos(maxBytes) ?? cap);
      if (typeof h.readBytes !== 'function' && statTooLarge(c.target, max)) return fail('too-large', '文件太大了，读不了');
      let out = typeof h.readBytes === 'function' ? await h.readBytes(c.target) : fsOf().readFileSync(c.target);
      if (typeof out === 'string') out = Buffer.from(out, 'utf8');
      if (out instanceof Uint8Array && !Buffer.isBuffer(out)) out = Buffer.from(out);
      if (!Buffer.isBuffer(out)) return fail('unreadable', '这个文件读不出来');
      return out.byteLength > max ? fail('too-large', '文件太大了，读不了') : out;
    } catch { return fail('unreadable', '这个文件读不出来'); }
  }
  async function pull(url, opts) {
    let timer;
    try {
      if (typeof url !== 'string') return fail('bad-url', '这个地址读不了');
      let u; try { u = new URL(url); } catch { return fail('bad-url', '这个地址读不了'); }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return fail('bad-url', '这个地址读不了');
      const fetchImpl = h.fetchImpl; if (typeof fetchImpl !== 'function') return fail('pull-failed', '现在拉不了');
      const timeout = pos(opts && opts.timeoutMs) ?? pos(h.timeoutMs) ?? TIMEOUT_MS, maxChars = pos(opts && opts.maxChars) ?? pos(h.maxChars) ?? MAX_CHARS;
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const run = (async () => {
        const res = await fetchImpl(url, { signal: ctrl ? ctrl.signal : undefined });
        if (!res || typeof res !== 'object' || res.ok === false) return fail('pull-failed', '现在拉不了');
        const text = typeof res.text === 'function' ? await res.text() : typeof res.text === 'string' ? res.text : typeof res.body === 'string' ? res.body : undefined;
        if (typeof text !== 'string') return fail('pull-failed', '现在拉不了');
        const truncated = text.length > maxChars;
        return { ok: true, text: truncated ? text.slice(0, maxChars) : text, truncated };
      })().catch(() => fail('pull-failed', '现在拉不了'));
      const timeoutP = new Promise((resolve) => { timer = setTimeout(() => { try { ctrl && ctrl.abort(); } catch { /* ignore */ } resolve(fail('pull-failed', '现在拉不了')); }, timeout); });
      return await Promise.race([run, timeoutP]);
    } catch { return fail('pull-failed', '现在拉不了'); } finally { if (timer) clearTimeout(timer); }
  }
  async function hear(ref) {
    try {
      const stt = h.speechToText;
      if (typeof stt !== 'function') return { ok: false, why: 'no-asr', message: '现在听不了语音' };
      let baseVp = 'unknown';
      try { const hv = hearVerdict({ hasAudio: true, host: h, voiceprintState: h.voiceprintState }); if (typeof hv.voiceprint === 'string') baseVp = hv.voiceprint; } catch { /* default */ }
      let r; try { r = await stt(ref); } catch { return fail('hear-failed', '没听成'); }
      let text, rawVp;
      if (typeof r === 'string') text = r;
      else if (isObj(r)) { if (r.ok === false) return r.why === 'no-asr' ? { ok: false, why: 'no-asr', message: '现在听不了语音' } : fail('hear-failed', '没听成'); text = r.text; rawVp = r.voiceprint; }
      else return fail('hear-failed', '没听成');
      if (typeof text !== 'string' || text.trim() === '') return fail('hear-failed', '没听成');
      const vp = typeof rawVp === 'string' && (rawVp === 'unknown' || VOICEPRINT_STATES.includes(rawVp)) ? rawVp : baseVp;
      const out = { ok: true, text, voiceprint: vp, transcript: isObj(r) && typeof r.transcript === 'string' ? r.transcript : text };
      if (VOICEPRINT_STATES.includes(vp)) out.voiceprint_state = vp;
      return out;
    } catch { return fail('hear-failed', '没听成'); }
  }
  return Object.freeze({ pull, hear, readFile, readBytes });
}
