/** 集成层 · 背景自主看世界 collectWorld（wire/world-runtime·E）：给 wakeruntime 的 collectWorld 最小实现。
 * 每次现读世界设置（worldSettingsOf）；只有来自真实设置（file / memory）才启用（嵌入/单测无设置 → null，不联网）。
 * 规则：
 *   - 总闸关 / 时段外 / 配额已满 / 风控冷却中 → null（不采、不扣）。
 *   - B 站和抖音按日期与排期槽轮换，优先源不可用时尝试另一源；风控则立即停止。同一轮只记一屏。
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
        lookSeen: Array.isArray(lookMemo.seen) ? lookMemo.seen : [], look, lookQuota: w.lookQuota, lookWindow: w.lookWindow, lookBlacklist: w.lookBlacklist, lookShortVideoSeconds: w.shortVideoSeconds, worldEnabled: true,
      };
      const fail = { screenOk: false, partial: false, allOk: false, dailyQuota: w.lookQuota };
      const slot = Number.isInteger(c.slotIndex) ? c.slotIndex : 0;
      const dayIndex = Math.floor(Date.parse(date) / 86400000);
      const sources = (dayIndex + slot) % 2 ? ['douyin', 'bilibili'] : ['bilibili', 'douyin'];
      let r;
      for (const source of sources) {
        const result = await perchLook({ source, what: 'home', limit: 10 }, deps);
        if (result.state?.riskUntil > t) { lookMemo.state = result.state; return fail; }
        if (result.ok === true && result.items.length > 0) { r = result; break; }
      }
      if (!r) return fail;
      const file = typeof config.ledgerFile === 'string' && config.ledgerFile !== '' ? config.ledgerFile : '';
      if (file === '') return fail;
      const ing = ingestLookSeen({
        items: r.items, source: r.source, what: r.what,
        deps: { file, now: () => new Date(t), audience: { kind: 'owner', id: null }, taintRefs: [`world-auto:${claimId}`], toolUseId: `world-auto:${claimId}` },
      });
      if (!ing || ing.ok !== true) return fail; // 入账失败：不当作成功、不扣配额、不推进已见
      lookMemo.seen = Array.isArray(r.seenIds) ? r.seenIds : lookMemo.seen;
      try { if (typeof o.saveSeen === 'function') o.saveSeen(lookMemo.seen); } catch { /* 已见落盘失败不当作采集失败 */ }
      return { screenOk: true, partial: false, allOk: true, dailyQuota: w.lookQuota, items: r.items.length, source: r.source, what: r.what, eventId: ing.event.id };
    } catch { return { screenOk: false, partial: false, allOk: false, dailyQuota: 0 }; }
  };
}
