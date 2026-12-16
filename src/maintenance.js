/**
 * 第 7 层后批 · 维护与自检 core（core-204）：readHealth / sanitizeHealthMessage / restartChannel /
 * readRestartStatus / readHelpSteps。零依赖、不写盘、不碰账本/设置、不联网；永不抛、永不 reject。
 */
export const HEALTH_COMPONENTS = Object.freeze(['panel', 'qq', 'bilibili', 'douyin', 'ffmpeg', 'asr', 'voiceprint']);
export const HEALTH_LABELS = Object.freeze({ panel: '面板', qq: 'QQ 渠道', bilibili: 'B 站', douyin: '抖音', ffmpeg: 'ffmpeg', asr: '语音转写', voiceprint: '声纹' });
export const HEALTH_STATUSES = Object.freeze(['ok', 'warn', 'fail', 'unknown']);
export const RESTART_CHANNELS = Object.freeze(['qq', 'bilibili', 'douyin']);
export const RESTART_STATUSES = Object.freeze(['running', 'done', 'failed']);
export const HEALTH_DEFAULT_MESSAGE = '暂时没有更多信息';
const HEALTH_GENERIC_MESSAGE = '暂时出了点状况，请稍后再试';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const CRED = String.raw`(?:^|[^A-Za-z0-9_])["']?[A-Za-z0-9_-]*(?:token|secret|password|passwd|pwd|authorization|api[_-]?key|apikey|cookie|session|key)["']?\s*[:=：]`;
const SENSITIVE = new RegExp(String.raw`\bsk-[A-Za-z0-9_-]+|\b(?:Bearer|Basic)\s+\S|[A-Za-z0-9+/]{40,}={0,2}|\b[A-Za-z]*Error\s*[:：]|[A-Za-z]:[\\/]|\\\\[A-Za-z0-9._-]+\\|\/(?:[A-Za-z0-9._-]+\/)+|${CRED}`, 'i');
const STACK = /(?:^|\r?\n)\s*at\s/;
/** 错误文案脱敏：非串/空 → 默认文案；命中凭据/绝对路径/堆栈 → 通用文案；其余压空白截 200 字。永不抛。 */
export function sanitizeHealthMessage(msg) {
  try {
    if (typeof msg !== 'string') return HEALTH_DEFAULT_MESSAGE;
    if (SENSITIVE.test(msg) || STACK.test(msg)) return HEALTH_GENERIC_MESSAGE;
    const s = msg.replace(/\s+/g, ' ').trim();
    return s === '' ? HEALTH_DEFAULT_MESSAGE : s.length > 200 ? s.slice(0, 200) : s;
  } catch { return HEALTH_DEFAULT_MESSAGE; }
}
const unknownItems = (now) => HEALTH_COMPONENTS.map((key) => ({ key, label: HEALTH_LABELS[key], status: 'unknown', message: '还没检查', checkedAt: now === undefined ? null : now, retryable: false }));
/** 自检结果：7 组件按 HEALTH_COMPONENTS 顺序；缺/坏 → unknown；可重启渠道 fail/warn → retryable（checks[key].retryable===true 可置 true）；不评价她。永不抛。 */
export function readHealth(args = {}) {
  let now;
  try { now = isObj(args) ? args.now : undefined; } catch { now = undefined; }
  try {
    if (!isObj(args)) return { ok: true, checkedAt: null, items: unknownItems(undefined) };
    let checks; try { checks = args.checks; } catch { checks = undefined; }
    const items = HEALTH_COMPONENTS.map((key) => {
      let c; try { c = isObj(checks) ? checks[key] : undefined; } catch { c = undefined; }
      const o = isObj(c) ? c : null;
      let status = 'unknown', message = '还没检查', checkedAt = now, retryable = false;
      if (o) {
        try { status = HEALTH_STATUSES.includes(o.status) ? o.status : 'unknown'; } catch { status = 'unknown'; }
        try { message = sanitizeHealthMessage(o.message); } catch { message = HEALTH_DEFAULT_MESSAGE; }
        try { if (o.checkedAt !== undefined) checkedAt = o.checkedAt; } catch { /* 用 now */ }
        try { retryable = (status === 'fail' || status === 'warn') && RESTART_CHANNELS.includes(key); if (o.retryable === true) retryable = true; } catch { retryable = false; }
      }
      return { key, label: HEALTH_LABELS[key], status, message, checkedAt: checkedAt === undefined ? null : checkedAt, retryable };
    });
    return { ok: true, checkedAt: now === undefined ? null : now, items };
  } catch { return { ok: true, checkedAt: now === undefined ? null : now, items: unknownItems(now) }; }
}
const msOf = (v) => {
  try {
    if (typeof v === 'function') return msOf(v());
    if (v === undefined || v === null) return Date.now();
    if (typeof v === 'number') return Number.isFinite(v) ? v : Date.now();
    if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : Date.now();
    if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : Date.now(); }
  } catch { /* 坏 now 回落 */ }
  return Date.now();
};
const isOwner = (r) => { try { return isObj(r) && r.viewer === 'owner' && nonEmpty(r.instanceId); } catch { return false; } };
/**
 * 主人受控重启渠道：仅 owner（viewer==='owner' 且 instanceId 非空），channelId ∈ qq/bilibili/douyin。
 * host.restart(channelId) 同步/async，{ok:true} → running 任务；可选 host.status(channelId) running → already-running。
 * 只编排渠道运行态，不写盘、不碰账本/设置；失败只回安全文案；永不 reject。
 */
export async function restartChannel(args = {}) {
  try {
    if (!isObj(args)) return { ok: false, why: 'forbidden', message: '只有主人可以重启' };
    let channelId, reader, host, now;
    try { ({ channelId, reader, host, now } = args); } catch { return { ok: false, why: 'forbidden', message: '只有主人可以重启' }; }
    if (!isOwner(reader)) return { ok: false, why: 'forbidden', message: '只有主人可以重启' };
    if (!RESTART_CHANNELS.includes(channelId)) return { ok: false, why: 'bad-args', message: '不支持的渠道' };
    if (!isObj(host) || typeof host.restart !== 'function') return { ok: false, why: 'not-configured', message: '还没配置这个渠道的重启' };
    if (typeof host.status === 'function') {
      let st; try { st = host.status(channelId); if (st && typeof st.then === 'function') st = await st; } catch { st = undefined; }
      if (st === 'running' || (isObj(st) && st.status === 'running')) return { ok: false, why: 'already-running', message: '正在重启中' };
    }
    const ms = msOf(now);
    let r;
    try { r = await host.restart(channelId); } catch { r = null; }
    if (!isObj(r) || r.ok !== true) return { ok: false, why: 'restart-failed', message: '重启失败，稍后再试' };
    return { ok: true, jobId: `restart:${channelId}:${ms}`, channelId, status: 'running', startedAt: ms, message: `正在重启，短暂影响使用；只会短暂影响${HEALTH_LABELS[channelId]}，不动账本和设置` };
  } catch { return { ok: false, why: 'restart-failed', message: '重启失败，稍后再试' }; }
}
/** 查重启任务：jobs 为 {[jobId]:job} 或数组；缺/坏 jobs → not-found；坏状态 → unknown；message 脱敏；永不抛。 */
export function readRestartStatus(args = {}) {
  try {
    if (!isObj(args)) return { ok: false, why: 'bad-args' };
    const jobId = args.jobId, jobs = args.jobs, now = args.now;
    if (!nonEmpty(jobId)) return { ok: false, why: 'bad-args' };
    let found;
    if (Array.isArray(jobs)) {
      for (const j of jobs) { try { if (isObj(j) && j.jobId === jobId) { found = j; break; } } catch { /* 跳过坏项 */ } }
    } else if (isObj(jobs)) {
      try { found = Object.prototype.hasOwnProperty.call(jobs, jobId) ? jobs[jobId] : undefined; } catch { found = undefined; }
    }
    if (!isObj(found)) return { ok: false, why: 'not-found' };
    let status = 'unknown', channelId = null, startedAt = null, updatedAt = now === undefined ? null : now, message;
    try { if (RESTART_STATUSES.includes(found.status)) status = found.status; } catch { status = 'unknown'; }
    try { if (typeof found.channelId === 'string') channelId = found.channelId; } catch { /* null */ }
    try { if (found.startedAt !== undefined) startedAt = found.startedAt; } catch { /* null */ }
    try { if (found.updatedAt !== undefined) updatedAt = found.updatedAt; } catch { /* now */ }
    try { message = sanitizeHealthMessage(found.message); } catch { message = HEALTH_DEFAULT_MESSAGE; }
    return { ok: true, job: { jobId, channelId, status, startedAt, updatedAt, message } };
  } catch { return { ok: false, why: 'bad-args' }; }
}
const HELP_STEPS = Object.freeze([
  Object.freeze({ step: 1, title: '看自检红条', detail: '先看自检里哪一项是红条，记住最近检查时间。' }),
  Object.freeze({ step: 2, title: '重启对应渠道', detail: '只有主人可以重启 QQ 渠道、B 站或抖音采集器；只短暂影响对应渠道，不动账本和设置。' }),
  Object.freeze({ step: 3, title: '再试一次', detail: '重启完成后回到刚才的地方再试一次。' }),
  Object.freeze({ step: 4, title: '预览诊断包', detail: '还不行就先预览诊断包，里面不含账本、对话正文和密钥。' }),
  Object.freeze({ step: 5, title: '反馈', detail: '把脱敏后的情况反馈给维护者。' }),
]);
/** 求助步骤（纯静态、冻结）：先自检 → 重启渠道 → 再试 → 预览诊断包 → 反馈。永不抛。 */
export function readHelpSteps() { return HELP_STEPS; }
