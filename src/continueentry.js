/**
 * 第 8 层 · 首页「继续聊天」入口契约（core-165）
 * 纯函数、只读、零依赖、不读时钟、不读全局状态、不改入参、永不抛。
 * 每次调用只依据本次 input 现查；不缓存会话 ID、不取全局最近、不代发消息、不自动建房。
 */
import { epochFence } from './roomstate.js';

export const ENTRY_MODES = Object.freeze(['continue', 'first', 'stop']);
export const STOP_REASONS = Object.freeze([
  'no-binding', 'swap-incomplete', 'stale-epoch', 'forbidden', 'no-host-support', 'bad-input',
]);
export const HOST_OPEN_SESSION = 'UiWorkspace.openSession';
export const NO_SESSION_CACHE = true;
export const NO_GLOBAL_RECENT = true;
export const NO_AUTO_SEND = true;
export const NO_AUTO_PROVISION = true;
export const FIRST_USE_NEVER_CONTINUE = true;
export const RETURN_PATH = 'home';

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
function isPlain(v) {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
const badInput = () => ({
  ok: false, mode: 'stop', show: false, reason: 'bad-input', target: null, openSession: null,
  stop: { returnPath: RETURN_PATH, safeStop: true },
});
const safeStop = (reason) => ({
  ok: true, mode: 'stop', show: false, reason, target: null, openSession: null,
  stop: { returnPath: RETURN_PATH, safeStop: true },
});
const firstEntry = () => ({
  ok: true, mode: 'first', show: true, reason: 'no-binding', target: null, openSession: null, stop: null,
});

export function continueEntry(input) {
  try {
    if (!isPlain(input)) return badInput();
    const scope = input.scope;
    if (!isStr(scope)) return badInput();
    if (!Object.prototype.hasOwnProperty.call(input, 'binding')) return badInput();
    const binding = input.binding;
    if (binding === null) return firstEntry();
    if (!isPlain(binding)) return badInput();
    const sessionId = binding.sessionId;
    if (!isStr(sessionId)) return firstEntry();
    if (binding.state !== 'active') return safeStop('swap-incomplete');
    const bindingEpoch = binding.epoch;
    const requestEpoch = input.requestEpoch === undefined ? bindingEpoch : input.requestEpoch;
    const fence = epochFence({ currentEpoch: bindingEpoch, requestEpoch, sessionState: 'active' });
    if (fence.accept !== true) return safeStop('stale-epoch');
    if (input.authorized !== true) return safeStop('forbidden');
    if (input.hostSupportsOpenSession !== true) return safeStop('no-host-support');
    return {
      ok: true,
      mode: 'continue',
      show: true,
      reason: null,
      target: { scope, sessionId },
      openSession: { method: HOST_OPEN_SESSION, target: { scope, sessionId } },
      stop: null,
    };
  } catch {
    return badInput();
  }
}
