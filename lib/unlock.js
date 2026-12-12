/**
 * unlock.js —— 「她能不能长出新规矩」这一件事的全部逻辑（R3，2026-10-24）
 * ================================================================
 * 三条硬原则，写在最前面免得后来的人改错：
 *
 * 1. **不是随机抽卡**。
 *    随机 = 运气决定人格，和"教育引导成长"是两件事。内容由她走过的路决定。
 *
 * 2. **证据是行为计数，不是分数**。
 *    每个开锁条件都必须能写成"发生过几次 X"。凡是写成"达到多少分"的，都是把关系数值化，
 *    撞契约层。所以这里没有 0–1 的阈值。
 *
 * 3. **条件到了就自己会（2026-12-12，core-042）**。
 *    主人拍板：人批 = 变相设置，必须去掉。以前是「她申请 → 你点头」，
 *    现在 `autoUnlocked` 每次从账本现算 `assess`：够条件就是会了，不写事件、
 *    不问她、也不问你。旧账本里 `grant` verdict=approve 的照旧认（云湄那一条），
 *    但不再产生新的 `grant_offer` / `grant`；两个事件类型保留，旧账本宽容读。
 *
 * 4. **她自己可以关掉，也可以再开（2026-12-13，core-046）**。
 *    「会了」是证据算出来的，「还用不用」是她的决定——所以撤销口是她的工具，不是
 *    主人能按的开关，也不是配置项。关掉只写一条 meta；`assess` 的判据不变，下次读账
 *    时那一条就不算「会了」。关过再开，后写覆盖先写。
 */

import { RULES } from './rules.js'
import { tsMs } from './schema.js'

/** 可以"自己长出来"的规则：只有成长层 */
export function grantableRules() {
  return RULES.filter((r) => r.layer === 'growth')
}

/**
 * 撤销口（core-046）：她可以把一条已经会了的东西先放下，也可以再拿起来。
 *
 * 为什么是 meta 而不是配置：和 social-open 同一条道理——「她还用不用这个东西」
 * 只能是她自己的决定；配置会跟着备份/恢复搬来搬去，也等于给了主人一个变相设置。
 */
export const GROWTH_DISABLE_PREFIX = 'growth-disable:'
export const GROWTH_ENABLE_PREFIX = 'growth-enable:'

/**
 * 每条规则的开锁证据。
 *
 * 字段含义（全部是"次数"，不是分数）：
 *   revises      她自己把说过的话改对了几次
 *   corrected    被"我记错了"纠正过几次
 *   refusals     她说过"不要"几次
 *   narrations   她写过几段"关于自己"的叙事
 *   spanDays     这些事至少要跨几天（防一天之内刷满）
 *
 * 缺失的字段按 0 算；spanDays 缺省 1（即不需要跨天）。
 */
export const EVIDENCE = Object.freeze({
  'learn-affection': { revises: 2, corrected: 1, refusals: 2, narrations: 1, spanDays: 3 },
})

/** 把事件流里所有 grant 相关的东西摘出来（只读；core-042 起只用于兼容旧账本） */
function grantEvents(events) {
  return (events || []).filter((e) => e && (e.type === 'grant_offer' || e.type === 'grant'))
}

/**
 * 现在被她先放下的规则（core-046）。
 *
 * 只读账本里的两条 meta：`growth-disable:<rule>` / `growth-enable:<rule>`，每条规则取
 * **最后一条**生效。两边时间都读得出来时按 ts 比（同刻再按账本顺序）；ts 读不出来时
 * 退回账本顺序——账本只追加，靠后的那行就是后写的，不能因为时间写坏就当没关过。
 *
 * @param {Array} [events] 事件流
 * @returns {string[]} 现在处于「已关掉」状态的规则 id
 */
export function disabledUnlocks(events = []) {
  const growthIds = new Set(grantableRules().map((r) => r.id))
  const last = new Map() // rule -> { off, at, idx }
  let idx = -1
  for (const e of events || []) {
    idx += 1
    if (!e || e.type !== 'meta') continue
    const text = String(e.text ?? '')
    let rule = ''
    let off = false
    if (text.startsWith(GROWTH_DISABLE_PREFIX)) {
      rule = text.slice(GROWTH_DISABLE_PREFIX.length).trim()
      off = true
    } else if (text.startsWith(GROWTH_ENABLE_PREFIX)) {
      rule = text.slice(GROWTH_ENABLE_PREFIX.length).trim()
      off = false
    } else {
      continue
    }
    // 只认成长层：契约层/起点层不靠「自己关」改变（它们本来就不是「长出来的」）。
    if (!growthIds.has(rule)) continue
    const at = tsMs(e)
    const prev = last.get(rule)
    let later
    if (!prev) later = true
    else if (at > 0 && prev.at > 0) later = at > prev.at || (at === prev.at && idx > prev.idx)
    else later = idx > prev.idx
    if (later) last.set(rule, { off, at, idx })
  }
  return [...last.entries()].filter(([, v]) => v.off).map(([rule]) => rule)
}

/**
 * 现在她"已经会了"的规则。
 *
 * 两个来源，只读、纯函数：
 *   1. `assess` 的 ready === true —— 条件够了就是会了，不需要任何事件或人批；
 *   2. 旧账本里已经批准过的 `grant`（verdict === 'approve'）——已经长出来的东西不能被没收。
 *      带 expiresAt 且已过期的，与旧 `activeGrants` 一样跳过。
 *
 * core-046：算完之后按撤销口过滤——她自己关掉的那一条不算「会了」。
 * 开关只在读的时候生效，`assess` 的判据一个字没改。
 *
 * @param {object} model  deriveSelf 的结果（读 facts）
 * @param {Array} [events] 事件流
 * @param {number} [now]  毫秒时间戳（只用于判旧 grant 的过期时间）
 * @returns {string[]} 规则 id
 */
export function autoUnlocked(model, events = [], now = Date.now()) {
  const out = []
  // 只遍历成长层：契约层/起点层不靠「自己长」解锁（r1 NOTE）。
  for (const rule of grantableRules()) {
    if (assess(rule.id, model, events).ready && !out.includes(rule.id)) out.push(rule.id)
  }
  // 兼容旧账本：core-042 之前留下的 approve 照旧生效（新账本不会再有）。
  // r4 NOTE：只认成长层的 approve——契约层/起点层不靠「人批」变成「会了」。
  const growthIds = new Set(grantableRules().map((r) => r.id))
  for (const e of grantEvents(events)) {
    if (e.type !== 'grant' || e.grant?.verdict !== 'approve') continue
    if (!growthIds.has(String(e.grant?.rule ?? ''))) continue
    const exp = e.grant?.expiresAt ? Date.parse(e.grant.expiresAt) : NaN
    if (Number.isFinite(exp) && exp < now) continue
    const rule = e.grant?.rule
    if (rule && !out.includes(rule)) out.push(rule)
  }
  const off = new Set(disabledUnlocks(events))
  return off.size ? out.filter((id) => !off.has(id)) : out
}

/**
 * 算某个规则离解锁还差什么。
 * 返回 {rule, ready, checks:[{key, need, have, ok}]}
 */
export function assess(ruleId, model, events = []) {
  const need = EVIDENCE[ruleId] || {}
  const f = model?.facts || {}
  const checks = []
  for (const key of ['revises', 'corrected', 'refusals', 'narrations']) {
    const want = Number(need[key] || 0)
    if (!want) continue
    const have = Number(f[key] || 0)
    checks.push({ key, need: want, have, ok: have >= want })
  }
  // 跨天：首条相关事件到最后一条相关事件之间跨了几天。
  // r2 BLOCK：口径必须统一——全部事件都带整数 day 时用 day（测试/合成账本），
  // 否则统一用 ts 相对天数（真实账本都有 ts）；不把两种天数混算。
  const span = Number(need.spanDays || 0)
  if (span > 1) {
    const related = (events || []).filter((e) => e && ['revise', 'refusal', 'narration'].includes(e.type))
    const allHaveDay = related.length > 0 && related.every((e) => Number.isInteger(e?.day))
    let have = 0
    if (related.length) {
      if (allHaveDay) {
        const ds = related.map((e) => e.day)
        have = Math.max(...ds) - Math.min(...ds) + 1
      } else {
        const tsList = related.map((e) => Date.parse(String(e?.ts ?? ''))).filter((t) => Number.isFinite(t))
        have = tsList.length ? Math.floor((Math.max(...tsList) - Math.min(...tsList)) / 86400000) + 1 : 0
      }
    }
    checks.push({ key: 'spanDays', need: span, have, ok: have >= span })
  }
  return { rule: ruleId, ready: checks.length > 0 && checks.every((c) => c.ok), checks }
}

/** 给观测台用：每条可解锁规则现在什么状态（只读） */
export function ruleStatus(events, model, now = Date.now()) {
  const active = autoUnlocked(model, events, now)
  // core-046：面板要能分清「还没长出来」和「长出来了、她自己先放下」——
  // 后者 ready 仍是 true、active 是 false，只有 disabled 说明为什么。
  const off = new Set(disabledUnlocks(events))
  return grantableRules().map((r) => {
    const a = assess(r.id, model, events)
    return {
      id: r.id,
      title: r.title,
      active: active.includes(r.id),
      ready: a.ready,
      disabled: off.has(r.id),
      checks: a.checks,
    }
  })
}
