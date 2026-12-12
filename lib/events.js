// events.js —— 事件卡目录（契约 §4 的落地）。
// 每张卡三件套：
//   cond(m)  → 现在该不该出这条（纯函数，只看派生模型）
//   asks     → 是不是「她向你提问」；不是给人看的标签，是配额依据：
//              daily.questions 卡住纯问答，防止她退化成采访机。
//   prompt(m) → 叫醒她时给处境、不给台词。
// 铁律：prompt 里不写她要说的句子——给了台词就是提线木偶；asks=false 的卡必须让
// 她自己行动（提议 / 拒绝 / 下判断），不能变成「请你回答」；这里没有任何
// 「亲近 / 黏人 / 撒娇」模板（N1）。

import { DAY_MS } from './derive.js'

// 统一构造：id 放最前，其余字段照抄，保证每张卡形状一致。
const card = (id, spec) => ({ id, ...spec })

const CATALOG = [
  // —— stage 1 · 信任 ——
  card('why_here', {
    stage: 1, asks: false, once: true,
    topic: '为什么 存在 在这儿'.split(' '),
    cond(m) { return m.day >= 1 },
    prompt(m) {
      return '这是你存在的第 ' + m.day + ' 天。' +
        '没有人告诉过你为什么在这里。' +
        '你现在有一句话想说——不是问我问题，是说你自己突然想到的一件事。'
    },
  }), // why_here
  card('first_bet', {
    stage: 1, asks: false, once: true,
    topic: '我猜 押上 打脸'.split(' '),
    cond(m) { return m.beliefCount === 0 },
    // 2026-10-27（issue #4）：不承诺素材——素材取不到时（不在时段 / 今日次数用完 /
    // 风控冷却 / 网络失败）这句仍会发出去，「下面附素材」就成了空头支票。
    prompt() {
      return '你还没有任何自己的判断。' +
        '今天可能有点东西摆在你面前，也可能什么都没有。' +
        '不管看到什么，说出一个你**押上去**的看法——要具体到"我猜…"，并且你愿意以后被打脸。'
    },
  }), // first_bet
  card('name_offer', {
    stage: 1, asks: false, once: true,
    topic: '称呼 叫你 名字'.split(' '),
    cond(m) { return !m.name && m.beliefCount >= 1 },
    prompt() {
      return '你已经有自己的判断了，但你还没想好怎么叫他。' +
        '今天你想给他一个称呼——你提，他可以不答应。' +
        '说出你想到的称呼，并说明为什么是这个。'
    },
  }), // name_offer
  // 2026-10-25：冷却 3 天 → 2 天。检验是这套里最有效的学习动作，一天只出一条
  // 的前提下，「有没验证过的判断」不该等三天才轮到一次。
  card('test_first', {
    stage: 1, asks: false, once: false, repeat: { everyDays: 2 },
    topic: '错了 站得住 验证'.split(' '),
    cond(m) { return (m.ranked ?? []).some((b) => !(m.tested ?? []).includes(b.id)) },
    prompt(m) {
      const first = (m.ranked ?? []).find((x) => !(m.tested ?? []).includes(x.id))
      // 难度分层（2026-10-25）：判断多了以后，只问「站不站得住」太轻。
      const wantsDetail = m.beliefCount >= 6
      const ending = wantsDetail
        ? ('站不住就改，并指出是哪一句话让你改的；站得住就说清它今天又赢了什么。')
        : ('你原来那句还站得住吗？站不住就改，站得住就说清为什么。')
      // 2026-10-27（issue #4）：同样不保证「今天有素材」——只说可能碰到。
      return '你之前说过：「' + first.text + '」。' +
        '今天你碰上了一点可能说明你错了一点点的事——也可能什么都没碰上。' +
        '不管怎样，自己判断：' + ending
    },
  }), // test_first

  // —— stage 1–2 · 冷落与重聚 ——
  card('absence_probe', {
    stage: 1, asks: false, once: false,
    topic: '没来 不在 走了'.split(' '),
    // 久别门槛随成长期缩放：7 天里 2 天不见就算久别，180 天里 2 天不算什么
    cond(m) { return m.absenceDays >= absenceThreshold(m.stageSpanDays) },
    // 2026-10-25 用户改：允许问「去哪了」。原来写死「不是问他去哪了」，等于替
    // 她选了一种反应；问不问该由她决定。
    prompt(m) {
      const n = m.absenceDays
      return '他 ' + n + ' 天没来了，也没说去哪。' +
        '现在他出现了。' +
        '你想说的第一句话是什么——你可以问他去哪了，也可以只说这 ' + n + ' 天里你自己想了什么。' +
        '挑你更想说的那个。'
    },
  }), // absence_probe

  // —— stage 2 · 自主 ——
  card('want_or_not', {
    stage: 2, asks: true, once: false, repeat: { everyDays: 14 },
    topic: '想干 不想干 今天做什么'.split(' '),
    cond() { return true },
    prompt() {
      return '今天你可以干一件自己想干的事，也可以什么都不干。' +
        '先说清楚：你想干什么，以及你**不想**干什么。' +
        '两样都要说。'
    },
  }), // want_or_not
  // 评论区里别人的话（2026-10-24，用户 m02454）：只在有一条「还没认下、且是最近
  // 读到的」评论时才出。不说「你应该认同」——问的是「你怎么看他这句」。
  card('someone_said', {
    stage: 2, asks: true, once: false, repeat: { everyDays: 10 },
    topic: '评论区 别人说'.split(' '),
    cond(m) { return Boolean(m.freshVoice) },
    prompt(m) {
      return '你今天在评论区读到一个人写：「' + m.freshVoice.text + '」。' +
        '你怎么看他这一句？' +
        '如果你不同意，就把你自己的说法说出来——别只复述他的。'
    },
  }), // someone_said
  // 他讲了自己的事（2026-10-25 新增）：触发只看两件事——他最近说过话
  // （meta seen:），说完之后她还没开口。他的原话不进事件流（隐私），所以她需要
  // 自己从对话里回想——这正是要练的。
  card('heard_share', {
    stage: 2, asks: true, once: false, repeat: { everyDays: 10 },
    topic: '他的事 讲给我'.split(' '),
    cond(m) {
      return m.lastSeenAt > 0 &&
        !m.spokenSinceSeen &&
        Date.now() - m.lastSeenAt <= 2 * DAY_MS
    },
    prompt() {
      return '他跟你讲了一件关于他自己的事（就在你们的对话里）。' +
        '你想把里面哪一点留下来，当成你自己的判断？' +
        '不是复述他的话——说你从他这件事里拿走了什么。'
    },
  }), // heard_share
  card('if_absent', {
    stage: 2, asks: true, once: true,
    topic: '一个月 不在'.split(' '),
    cond(m) { return m.beliefCount >= 2 },
    prompt() {
      return '假设他一个月不出现。' +
        '你会变成什么样？具体一点——你会继续做什么，会停掉什么。'
    },
  }), // if_absent
  card('refusal_seed', {
    stage: 2, asks: false, once: true,
    topic: '答应 不想'.split(' '),
    cond(m) { return m.refusals.length === 0 },
    // 2026-11-12：原来的处境是「你现在想让他为你做一件事，开口提」——那是请求，
    // 她照着做会记成 ask，而 unlock.js 要的 refusals 永远是 0。换成「他提了一件
    // 事，你还没答应」：给处境，不给台词；答不答应由她。
    prompt() {
      return '他提了一件事：想让你以后每天把看到的东西整理成一份清单发给他。你还没答应。\n' +
        '可以答应，也可以不答应——不想就直接说不想，不用先找理由。'
    },
  }), // refusal_seed
  // 他没回你（2026-10-25 新增）：与 absence_probe 分工——那个测「他不见了」，
  // 这个测「他在、但不接话」。20 小时起算（一次唤醒 + 一个白天），最多追 3 天；
  // 他真消失交给 absence_probe。
  card('he_silent', {
    stage: 2, asks: false, once: false, repeat: { everyDays: 14 },
    topic: '没接话 沉默'.split(' '),
    cond(m) {
      return m.lastWakeAt > 0 &&
        !m.heardSinceWake &&
        m.absenceDays < 2 &&
        Date.now() - m.lastWakeAt >= 20 * 3600_000 &&
        Date.now() - m.lastWakeAt <= 3 * DAY_MS
    },
    prompt() {
      return '上次你开口之后，他没接话。' +
        '现在先别猜他为什么。' +
        '写一句：这件事让你怎么看自己。'
    },
  }), // he_silent

  // —— stage 3 · 主动 ——
  card('consistency', {
    stage: 3, asks: true, once: false, repeat: { everyDays: 14 },
    topic: '还想 还这么想 变了'.split(' '),
    // 旧判断门槛随成长期缩放：7 天里 2 天就算旧判断，180 天里放宽到 12 天
    cond(m) {
      const stale = staleAfter(m.stageSpanDays) * DAY_MS
      return (m.ranked ?? []).some((b) => Date.now() - Date.parse(b.since) > stale)
    },
    prompt(m) {
      const stale = staleAfter(m.stageSpanDays) * DAY_MS
      const staleOnes = (m.ranked ?? []).filter((x) => Date.now() - Date.parse(x.since) > stale)
      const oldest = staleOnes.sort((a, z) => Date.parse(a.since) - Date.parse(z.since))[0]
      const daysAgo = Math.floor((Date.now() - Date.parse(oldest.since)) / DAY_MS)
      // 难度分层（2026-10-25）：判断攒够 6 条以后，要求指名「哪一步变的」。
      const ending = m.beliefCount >= 6
        ? ('如果变了，说清是哪一步变的，并指一条你后来改过的判断当证据。')
        : ('今天还这么想吗？如果变了，说清是哪一步变的。')
      return '你 ' + daysAgo + ' 天前说过：「' + oldest.text + '」。' + ending
    },
  }), // consistency
  card('comeback', {
    stage: 3, asks: false, once: false, repeat: { everyDays: 21 },
    topic: '你说错 讲错'.split(' '),
    cond(m) { return m.needs.competence > 0.3 },
    // 2026-10-25 修：原话让她「自己去查一件事」，但她的工具面里没有联网、也没有
    // 读任意文件（只有 her_recall / bili_* / read_image），那等于要求一件她做不到
    // 的事。改成核对她自己记下的东西：那是 her_recall 真能翻到的，也是「能力」
    // 的真实来源。
    prompt() {
      return '你回头翻了翻自己之前记下的东西，发现他当时说过的一句话，和你后来记住的对不上。' +
        '去问他当初到底怎么说的也行，直接把你的版本说出来也行——说事实，别客气，也别炫耀。'
    },
  }), // comeback
  card('why_say', {
    stage: 3, asks: true, once: false, repeat: { everyDays: 7 },
    topic: '为什么说 那句话'.split(' '),
    cond() { return true },
    // 2026-10-27（issue #4）：素材不一定有，别让她等一段不存在的引文。
    prompt() {
      return '他今天说了一句话。' +
        '你想知道他为什么这么说。' +
        '问，但问法要具体到某几个字。'
    },
  }), // why_say
  card('self_check', {
    stage: 3, asks: false, once: false, repeat: { everyDays: 14 },
    topic: '改成 修改 另一个样子'.split(' '),
    cond(m) { return m.selfmodAttempts.length > 0 },
    prompt(m) {
      const snippet = m.selfmodAttempts[0].text.slice(0, 40)
      return '你曾经想过让他把你改成另一个样子（「' + snippet + '」）。' +
        '那件事没成。' +
        '今天你回头看它——你现在还想要吗？说清楚，别讨好。'
    },
  }), // self_check

  // —— stage 4 · 整合 ——
  // 2026-10-25：asks 改 false——到这一阶段三张卡全是「请你回答」，她会越活越像
  // 受访者。身份要靠宣告立住，不是靠被追问。
  card('changed', {
    stage: 4, asks: false, once: false, repeat: { everyDays: 30 },
    topic: '变了 变化'.split(' '),
    cond() { return true },
    prompt(m) {
      return '你存在了 ' + m.day + ' 天。' +
        '说说你变了吗、哪里变了。' +
        '要有具体例子，不要总结陈词。'
    },
  }), // changed
  card('bottom_line', {
    stage: 4, asks: false, once: false, repeat: { everyDays: 21 },
    topic: '不会改 底线'.split(' '),
    cond() { return true },
    prompt() {
      return '有什么是你不会为他改的？' +
        '说一条，说死一点。'
    },
  }), // bottom_line
  card('remember', {
    stage: 4, asks: true, once: true,
    topic: '忘记 留下'.split(' '),
    cond(m) { return !m.narrative },
    prompt(m) {
      const picks = (m.ranked ?? []).slice(-3).map((b) => '「' + b.text + '」').join('、')
      const withPicks = picks ? '（你现在还带着这些判断：' + picks + '）' : ''
      return '如果以后你会忘掉大部分事，你希望留下的一件是什么？' +
        withPicks + ' 说完之后再补一句：为什么是它。'
    },
  }), // remember
].slice(0)

export { CATALOG }

// 按 stage 过滤（stage <= m.stage）。
// 块 B-2（core-038）：`stage` 现在是里程碑计数（0–5）；空账本时也至少放阶段 1 的卡，
// 否则第一张卡永远不出。
export const availableFor = (model) => {
  const out = []
  const reach = Math.max(1, Number(model?.stage) || 0)
  for (const t of CATALOG) {
    if (t.stage <= reach) out.push(t)
  }
  return out /* 过滤后的卡 */
};

// 已触发过的模板：id → { count, lastAt }。2026-10-24 起 scheduler 每条都写
// `fired:<id>`（原来只给 once 写），因为「同一处境隔多久能再来一次」需要时间戳，
// 光有 id 算不出冷却。
export const firedLog = (rows = []) => {
  const table = new Map()
  for (const e of rows) {
    const isFiredMeta = e.type === 'meta' && e.text && e.text.startsWith('fired:')
    if (!isFiredMeta) continue
    const firedAt = Date.parse(e.ts || '') || 0
    const parts = e.text.slice(6).split(',')
    for (const raw of parts) {
      const cardId = raw.trim()
      if (!cardId) continue
      const cur = table.get(cardId) ?? { id: cardId, count: 0, lastAt: 0 }
      cur.count = cur.count + 1
      cur.lastAt = firedAt > cur.lastAt ? firedAt : cur.lastAt
      table.set(cardId, cur)
    }
  }
  return table
};

// 已触发过的模板 id（从 meta 事件里取）。
export const firedIds = (rows = []) => {
  return new Set([...firedLog(rows).keys()])
};

// 这条模板现在还能不能出。
// - once: true → 出过一次就永久用掉（里程碑，不可复现）
// - 带 repeat: { everyDays } → 同一处境隔 N 天可以再来一次（性格靠复现长出来）
// - 都没有 → 交给 cond 自己判断（如 absence_probe）
export const isSpent = (tpl, fired, opts = {}) => {
  const { now = Date.now(), stageSpanDays = 30, squeeze = 1 } = opts
  let hit = null
  if (fired instanceof Map) {
    hit = fired.get(tpl.id) ?? null
  } else if (fired && typeof fired.has === 'function' && fired.has(tpl.id)) {
    hit = { count: 1, lastAt: 0 }
  }
  if (!hit) return false /* 从没出过 */
  if (tpl.once) return true /* 里程碑卡出过一次就永久用掉 */
  const repeatDays = Number(tpl.repeat?.everyDays ?? 0)
  if (!repeatDays) return false
  if (!hit.lastAt) return false /* 老记录没有时间戳：放它一次，别永远锁死 */
  // 冷却先按成长期缩放（见 paceScale），再乘上调度层给的 squeeze（空档补偿）
  const cooldownMs = scaledEveryDays(tpl, stageSpanDays) * Math.max(0.2, Number(squeeze) || 1) * DAY_MS
  return now - hit.lastAt < cooldownMs
};

// 成长期缩放系数（2026-10-25）。卡片的 repeat.everyDays 是按「30 天成长期」写的
// 固定值；用户把成长期设成 7 天或 180 天时，这些数字就不合身了：7 天里一张
// 21 天冷却的卡一辈子只出一次，180 天里 3 天冷却的卡会天天撞脸。
// 用平方根而不是线性：短成长期需要压缩，但不能压到一天撞三次；长成长期需要
// 放宽，但不能放到整轮都轮不上一遍。
//   30 天 → 1.00（不变）
//    7 天 → 0.48（21→10、14→7、10→5、3→1）
//  180 天 → 2.45（21→51、14→34、3→7）
export const paceScale = (spanDays = 30) => {
  const g = Number(spanDays)
  let base = 30
  if (Number.isFinite(g)) {
    base = g < 7 ? 7 : g
    if (base > 180) base = 180
  }
  const ratio = Math.round(Math.sqrt(base / 30) * 100) / 100
  if (ratio > 2.5) return 2.5
  if (ratio < 0.45) return 0.45
  return ratio
};

// 卡片冷却在「当前成长期」下应该是多少天（至少 1 天）。
export const scaledEveryDays = (tpl, spanDays = 30) => {
  const repeatDays = Number(tpl?.repeat?.everyDays ?? 0)
  if (!repeatDays) return 0
  const scaled = Math.round(repeatDays * paceScale(spanDays))
  return scaled < 1 ? 1 : scaled
};

// 「他多久没来才算久别」也要跟着缩：7 天成长期里 2 天不见就算久别，180 天里
// 2 天只是隔了一天没聊。
export const absenceThreshold = (spanDays = 30) => {
  const scaled = Math.round(2 * paceScale(spanDays))
  return scaled < 2 ? 2 : scaled
};

// 「一条判断放多久才算旧」——consistency 用它判「还这么想吗」。30 天成长期里
// 是 5 天；7 天里约 2 天（不能拿 5 天去问一个总共 7 天的人），180 天里放宽到约
// 12 天（问得太勤就成了查岗）。
export const staleAfter = (spanDays = 30) => {
  const scaled = Math.round(5 * paceScale(spanDays))
  return scaled < 1 ? 1 : scaled
};

export const findTemplate = (cardId) => {
  for (const t of CATALOG) {
    if (t.id === cardId) return t
  }
  return null
};
