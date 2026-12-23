/** 第 5 层 · perch_look 工具执行器（core-190）：策略前置 → deps.look → 归一/过滤/去重/限额；永不 reject/throw；不暴露配额/黑名单；失败不扣。 */
import { SOURCE_NAMES, ROAM_ACTIONS, DAILY_ROAM_QUOTA_MAX, ROAM_MAX_ITEMS, isRoamList, filterRoamItems, settleRoam, markRisk, windowAllowed, windowAllowsAt, dedupeSeen, normalizeItem, normalizeState } from './sourcepolicy.js';
export const LOOK_WHY = Object.freeze(['bad-args', 'quota', 'window', 'risk-cooldown', 'collect-failed', 'internal']);
const MSG = Object.freeze({ 'bad-args': '参数不对', quota: '今天先不看这些了', window: '现在先不逛了', 'risk-cooldown': '今天看不到', 'collect-failed': '这次没取到', internal: '刚才没处理好' });
const fail = (why) => ({ ok: false, why, message: MSG[why] });
function readArgs(args) {
  try {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) return { ok: false };
    const { source, what, query, id, limit } = args;
    if (!SOURCE_NAMES.includes(source)) return { ok: false };
    const actions = ROAM_ACTIONS[source];
    if (!Array.isArray(actions) || !actions.includes(what)) return { ok: false };
    if (what === 'search' && !(typeof query === 'string' && query.trim() !== '')) return { ok: false };
    if ((what === 'video' || what === 'comments') && !(typeof id === 'string' && id.trim() !== '')) return { ok: false };
    let lim = ROAM_MAX_ITEMS;
    if (limit !== undefined) { if (!Number.isInteger(limit) || limit < 1 || limit > ROAM_MAX_ITEMS) return { ok: false }; lim = limit; }
    return { ok: true, source, what, query: typeof query === 'string' ? query : undefined, id: typeof id === 'string' ? id : undefined, limit: lim };
  } catch { return { ok: false }; }
}
/** 她的主动看世界：perch_look(args={source,what,query?,id?,limit?}, deps)；永不 reject。 */
export async function perchLook(args, deps) {
  try {
    const a = readArgs(args);
    if (!a.ok) return fail('bad-args');
    if (deps === null || typeof deps !== 'object') return fail('internal');
    let lookFn, nowFn, state, win, blacklist, seen, shortSec;
    try { lookFn = deps.look; nowFn = deps.now; state = deps.lookState; win = deps.lookWindow; blacklist = deps.lookBlacklist; seen = deps.lookSeen; shortSec = deps.lookShortVideoSeconds; }
    catch { return fail('internal'); }
    if (typeof lookFn !== 'function' || typeof nowFn !== 'function') return fail('internal');
    // 世界总闸（world settings）：关闭（或设置读坏 fail-closed）→ 一律拒绝：不采集、不扣配额、不记 see。
    let worldOff = false;
    try { worldOff = deps.worldEnabled === false; } catch { worldOff = true; }
    if (worldOff) return { ok: false, why: 'world-off', message: '现在不上网' };
    let now;
    try {
      const t = nowFn();
      now = typeof t === 'number' && Number.isFinite(t) ? t : (t instanceof Date ? t.getTime() : Date.now());
      if (!Number.isFinite(now)) now = Date.now();
    } catch { return fail('internal'); }
    const day = typeof deps.lookDay === 'string' ? deps.lookDay : '';
    const quota = Number.isInteger(deps.lookQuota) && deps.lookQuota >= 0 ? deps.lookQuota : DAILY_ROAM_QUOTA_MAX;
    const roam = isRoamList(a.what);
    // 前置顺序：risk 冷却 → quota → window（settleRoam 内先 risk 后 quota；只看逛列表）
    if (roam) {
      const check = settleRoam(state, { what: a.what, ok: true, day, dailyQuota: quota, now });
      if (!check.allowed) return fail(check.why === 'risk-cooldown' ? 'risk-cooldown' : 'quota');
      const nd = new Date(now);
      const minuteWin = win !== null && typeof win === 'object' && Number.isInteger(win.startMin) && Number.isInteger(win.endMin);
      if (!(minuteWin ? windowAllowsAt(a.what, nd.getHours() * 60 + nd.getMinutes(), win) : windowAllowed(a.what, nd.getHours(), win))) return fail('window');
    }
    let res;
    try { res = await lookFn({ source: a.source, what: a.what, query: a.query, id: a.id, limit: a.limit }); } catch { return fail('collect-failed'); }
    let itemsRaw;
    try {
      if (!res || res.ok !== true) {
        if (res && res.ok === false && res.why === 'risk') {
          return { ok: false, why: 'risk-cooldown', message: MSG['risk-cooldown'], state: markRisk(normalizeState(state, day), { now }) };
        }
        return fail('collect-failed');
      }
      itemsRaw = Array.isArray(res.items) ? res.items.slice() : (res.item !== undefined && res.item !== null ? [res.item] : []);
    } catch { return fail('collect-failed'); }
    const nextState = settleRoam(state, { what: a.what, ok: true, day, dailyQuota: quota, now }).state;
    const filt = roam ? filterRoamItems(itemsRaw, { blacklist, source: a.source, what: a.what, shortVideoSeconds: shortSec }) : { ok: true, items: itemsRaw };
    const keptRaw = Array.isArray(filt.items) ? filt.items : itemsRaw;
    const normalized = [];
    for (const raw of keptRaw) { const n = normalizeItem(raw, a.source); if (n !== null) normalized.push(n); }
    const dd = dedupeSeen(normalized, seen);
    const out = dedupeSeen(dd.items.slice(0, a.limit), seen);
    return { ok: true, source: a.source, what: a.what, items: out.items, state: nextState, seenIds: out.seenIds };
  } catch { return fail('internal'); }
}
