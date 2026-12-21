/** 集成层 · 背景自主看世界 collectWorld（wire/world-runtime·E）：给 wakeruntime 的 collectWorld 最小实现。
 * 每次现读世界设置（worldSettingsOf）；只有来自真实设置（file / memory）才启用（嵌入/单测无设置 → null，不联网）。
 * 规则：
 *   - 总闸关 / 时段外 / 配额已满 / 风控冷却中 → null（不采、不扣）。
 *   - perchLook(bilibili home) 走与工具同一套：已见去重、黑名单、太短(<60s) 过滤、配额前置校验。
 *   - 失败 / 没有新条目 → {screenOk:false, allOk:false, dailyQuota}（不写 see、不扣配额、不动已见）。
 *   - 有新条目 → ingestLookSeen 写一条 see（source=world，taint=untrusted，tags host-see/look/untrusted，summary 正文）→ 成功才更新 lookMemo.seen；
 *     配额不在这里加：交给 wakeruntime 的 settleWorldScreen 统一 +1 并 saveWorldState 落回 lookMemo.state（全成功才扣 1）。
 * 永不抛（collectWorld 抛错会被 runtime 当 world=null，同样不扣不写）。 */
import { worldSettingsOf } from './worldsettings.js';
import { windowAllowsAt, normalizeState } from './sourcepolicy.js';
import { perchLook } from './toollook.js';
import { ingestLookSeen } from './lookintake.js';

export function createWorldAutoCollector(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const config = o.config && typeof o.config === 'object' ? o.config : {};
  const lookMemo = o.lookMemo && typeof o.lookMemo === 'object' ? o.lookMemo : { state: undefined, seen: [] };
  const look = o.look;
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  return async function collectWorld(claim) {
    try {
      const c = claim && typeof claim === 'object' ? claim : {};
      const w = worldSettingsOf(config);
      if (!(w.source === 'file' || w.source === 'memory')) return null;
      if (w.worldEnabled !== true) return null;
      const minute = Number.isInteger(c.minute) ? c.minute : -1;
      if (!windowAllowsAt('home', minute, w.lookWindow)) return null;
      const date = typeof c.date === 'string' ? c.date : '';
      const pre = normalizeState(lookMemo.state ?? config.lookState, date);
      if (!(Number.isInteger(w.lookQuota) && pre.used < w.lookQuota)) return null;
      const t = typeof c.nowMs === 'number' && Number.isFinite(c.nowMs) ? c.nowMs : now();
      if (t < pre.riskUntil) return null;
      if (typeof look !== 'function') return null;
      const claimId = typeof c.claimId === 'string' && c.claimId !== '' ? c.claimId : 'auto';
      const deps = {
        now: () => t, lookDay: date, lookState: { day: date, used: pre.used, riskUntil: pre.riskUntil, riskHalved: pre.riskHalved },
        lookSeen: Array.isArray(lookMemo.seen) ? lookMemo.seen : [], look, lookQuota: w.lookQuota, lookWindow: w.lookWindow, lookBlacklist: w.lookBlacklist, worldEnabled: true,
      };
      let r = null;
      try { r = await perchLook({ source: 'bilibili', what: 'home', limit: 10 }, deps); } catch { r = null; }
      const fail = { screenOk: false, partial: false, allOk: false, dailyQuota: w.lookQuota };
      if (!r || r.ok !== true) {
        // 风控冷却态（markRisk）可以记下：used 不变，只标冷却，避免下一轮又去撞。
        if (r && r.state && typeof r.state === 'object' && r.state.riskUntil > t) lookMemo.state = r.state;
        return fail;
      }
      if (!Array.isArray(r.items) || r.items.length === 0) return fail; // 没新东西：不写 see、不扣配额
      const file = typeof config.ledgerFile === 'string' && config.ledgerFile !== '' ? config.ledgerFile : '';
      if (file === '') return fail;
      const ing = ingestLookSeen({
        items: r.items, source: r.source, what: r.what,
        deps: { file, now: () => new Date(t), audience: { kind: 'owner', id: null }, taintRefs: [`world-auto:${claimId}`], toolUseId: `world-auto:${claimId}` },
      });
      if (!ing || ing.ok !== true) return fail; // 入账失败：不当作成功、不扣配额、不推进已见
      lookMemo.seen = Array.isArray(r.seenIds) ? r.seenIds : lookMemo.seen;
      return { screenOk: true, partial: false, allOk: true, dailyQuota: w.lookQuota, items: r.items.length, source: r.source, what: r.what };
    } catch { return { screenOk: false, partial: false, allOk: false, dailyQuota: 0 }; }
  };
}
