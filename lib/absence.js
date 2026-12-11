// absence.js —— 「他多久没来了」。
// 这件事必须由系统侧做，而不是让她自己判断：她没有「看时间」的能力，也读不到
// 任何状态（N3）；靠她自己察觉冷落，既不会准确也不会一致，而且提示里一旦出现
// 「X 天」就破了 N2。所以冷落由系统测出来，只把事实（他有几天没出现）写进提示，
// 这件事对她意味着什么，仍然由她自己说。
// 判定口径：「他来过」= 有人跟她说了话，她因此写下东西（见 wakewin.js 的时间窗）；
// 定时器叫醒她、她自己想事情，不算他来过。
// 只写一条事件，不重复写：同一次冷落只记一条 absence，判据是「这条 absence 之后
// 有没有新的 seen」，有就说明他已经回来了，这次冷落结束，下次再冷落才写新的。

import * as store from './store.js'
import { stampOf } from './derive.js'
import * as settings from './settings.js'
import * as presence from './presence.js'

const DAY_MS = 24 * 3600 * 1000

// 从事件流里找最近一次「他来过」的时刻（毫秒）。没有就返回 0。
// 2026-11-12 改为按人算：原来只认 meta seen:——那是「有人跟她说过话」，不记是谁；
// 社会层一开，群友说一句就会把「他来了」算到别人头上。现在主依据是 heard 里
// origin=owner 的话，旧 seen 标记兜底（见 lib/presence.js）。
export const lastSeenAt = (events) => presence.lastPresenceMs(events)

// 从事件流里找最近一条 absence 事件（返回事件对象或 null）。
export const lastAbsenceEvent = (events) => {
  let lastOne = null
  for (const ev of events) {
    if (ev?.type === 'absence') lastOne = ev
  }
  return lastOne
};

// 现在是不是处在一次「还没被记录」的冷落里？
// @returns {{absent:boolean, days:number, since:number, reason:string}}
export const assess = (events, now = Date.now(), opts = {}) => {
  const afterDays = Number(opts.afterDays ?? 2)
  const threshold = afterDays > 1 ? afterDays : 1
  const lastContact = lastSeenAt(events)
  const lastAbsence = lastAbsenceEvent(events)
  // 从来没有过 contact（刚装、还没聊过）→ 不判冷落：她开局就在怨你是错的。
  if (!lastContact) { return { absent: false, days: 0, since: 0, reason: 'no-contact-yet' } }
  const gapDays = Math.floor((now - lastContact) / DAY_MS)
  const lastAbsTs = Date.parse(String(lastAbsence?.ts ?? 0))
  // 记过一次之后他又来过 → 这次冷落已经结束
  if (lastAbsence && lastContact > lastAbsTs) { return { absent: false, days: 0, since: lastContact, reason: 'returned' } }
  // 记过了、他也没回来 → 同一次冷落，不重复写
  if (lastAbsence && lastContact <= lastAbsTs) { return { absent: false, days: gapDays, since: lastContact, reason: 'already-recorded' } }
  if (gapDays < threshold) { return { absent: false, days: gapDays, since: lastContact, reason: 'within-threshold' } }
  return { absent: true, days: gapDays, since: lastContact, reason: 'absent' }
}

// 检查并在需要时落一条 absence 事件。由生物钟每分钟调用一次。
// 永不抛：冷落检测失败不该影响唤醒流程。
// @returns {Promise<{written:boolean, days?:number, why?:string}>}
export const detectAbsence = async (root = store.rootDir(), deps = {}) => {
  try {
    const { config } = await settings.loadConfig(root)
    // 多久算冷落跟着配置走；配置里没这项就用 2 天
    const cfgDays = Number(config.absenceAfterDays ?? 2)
    const { events } = await store.readEvents(root)
    const clock = deps.now ?? Date.now()
    const a = assess(events, clock, { afterDays: cfgDays })
    if (!a.absent) { return { written: false, why: a.reason, days: a.days } }
    const stamp = stampOf(events, { stageSpanDays: config.stageSpanDays })
    await store.appendEvent({ type: 'absence', text: '那个人有 ' + a.days + ' 天没出现，也没说去哪。', days: a.days }, { ...stamp, source: 'system' }, root)
    return { written: true, days: a.days } // 已落盘
  } catch (cause) {
    return { written: false, why: String(cause?.message ?? cause) }
  }
};
