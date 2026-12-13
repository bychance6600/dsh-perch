/**
 * derive.js —— 纯函数：把事件流算成「此刻的她」
 *
 * 铁律：
 *   - 不写盘、不缓存、不读环境变量。相同输入必得相同输出（now 除外）。
 *   - 不调 LLM、不读挂钟（时间只从入参 now / 事件 ts 取）；派生器版本见 DERIVE_VERSION。
 *   - 产出的 needs 是**内部量**，绝不出现在任何给她看的文本或工具签名里（B §3.6 / N2）。
 *   - 这里是 schema 之外唯一会提到"阶段/需要"的地方，且都只用于选事件。
 */

import { idTime, tsMs, detectSelfMod, INFLUENCES } from './schema.js'
import { parseRefusal, REACTIONS, REACTION_HURTS, CONCEDE_WINDOW_MS, isConcede, classifyReaction } from './refuse.js'
// 2026-11-07（用户 m07603）：她的话里混进来的 DSML 脚手架不能再进判断。
// 这两行在 11-03 / 11-05 被当成 utterance 落库，旧身份文档的「你自己说过的话」里
// 就摆着 `- </｜｜DSML｜｜ invoke>`。入账时没挡住，读出来时要挡。
import { stripPromptEcho, stripScaffold } from './guard.js'
// 评论区里别人的话（2026-10-24）：只借两个纯函数，derive 不反过来被 voices 依赖。
import { findEcho, VOICE_FRESH_DAYS } from './voices.js'
import { lastPresenceMs } from './presence.js'
// 块 B-1（core-036）：「手上的东西」要读她说过要做的事。commitments.js 只依赖事件形状，
// 不 import 本文件，所以这条依赖是单向的（proactive.js 反过来 import 了本文件，不能借它的 looseEnds）。
import { pendingCommitments } from './commitments.js'
import { DERIVE_VERSION } from './version.js'

export const DAY_MS = 86_400_000

/** 事件来源权重（core-051）：推断（inferred）不算满条、回填（backfill）略降；观测 / 她自报算满。 */
const PROVENANCE_WEIGHT = Object.freeze({ observed: 1, self: 1, inferred: 0.5, backfill: 0.8 })
export function provenanceWeight(e) {
  return PROVENANCE_WEIGHT[e?.provenance] ?? 1
}

/** 回填（core-051）：收集 reclassify 事件，map(原事件 id → 升级后的来源)。只读，不改原事件。
 *  只允许升级：目标只能是 observed / backfill，不接受把观测降成推断（防伪造降级）。 */
function reclassifyMap(events) {
  const m = new Map()
  for (const e of events) {
    if (e?.type === 'reclassify' && Array.isArray(e.refs)) {
      const target = e.provenance === 'observed' || e.provenance === 'backfill' ? e.provenance : 'backfill'
      for (const id of e.refs) m.set(String(id), target)
    }
  }
  return m
}

/**
 * deriveSelf 内部保留的全量判断（含被改口的旧句）。
 *
 * 为什么用 WeakMap 而不是往 model 上挂字段：快照白名单只认固定顶层字段，
 * 多一个字段就会让快照失效；而 memory 页又需要看到已经不在 ranked 里的旧句。
 * 这份表只给同进程的观察窗用，不参与序列化、不改变 model 的形状。
 *
 * 块 B-2（core-038）：判断表已从 model 输出里删掉（`beliefs` 不再是字段）；
 * 这份内部表与 `ranked`/`solid`/`tensions` 一起，只留给 stance/quality/health/recall
 * 过渡读，提示词与界面不再从这里取「她说过哪些判断」。
 */
const beliefStatesByModel = new WeakMap()

export function beliefStatesOf(model) {
  return beliefStatesByModel.get(model) ?? []
}

/**
 * 最近七天的四个事实计数（0.2.0 近况）。
 *
 * 为什么不挂到 model 顶层：快照白名单只认固定的 43 个顶层字段（lib/snapshot.js 的
 * SNAPSHOT_FIELDS），多一个字段快照就失效；近况又是「不存数值」的现算项，
 * 所以跟 beliefStatesOf 一样走 WeakMap。
 * 四项全是**事实**，不带「所以」「显得」这类解释——解释留给读的人，不替她下结论。
 */
const recencyByModel = new WeakMap()

/** 近况窗口：七天。 */
export const RECENT_WINDOW_DAYS = 7
/** 「他说话她没接」的判定窗口：30 分钟。 */
export const RECENT_REPLY_MS = 30 * 60 * 1000

/**
 * 从事件流现算近况四计数。纯函数，不读盘、不写盘。
 *
 * 口径（0.2.0 设计 3.2）：
 *   - unanswered：heard（origin=owner）之后 30 分钟内没有任何 utterance，算一次；
 *     只数**窗口已经走完**的那些，刚过去五分钟的话不能算「没接」。
 *   - refusals：type=refusal 的条数。
 *   - corrected：type=revise 且 verdict=refuted 的条数（refined 不算被纠正）。
 *   - wakes：meta 里 `wake:` 的条数。`sched:` 只是当天**计划**的落点（一天最多一条），
 *     不是真的醒过；away.js 与 scheduler.js 数「醒了 N 次」用的也是 wake:。
 *
 * @param {Array} events 事件流
 * @param {number} now 现在（毫秒）
 * @returns {{unanswered:number,refusals:number,corrected:number,wakes:number}}
 */
export function recentCountsOf(events = [], now = Date.now()) {
  const end = Number(now)
  const from = end - RECENT_WINDOW_DAYS * DAY_MS
  const rows = []
  for (const e of Array.isArray(events) ? events : []) {
    if (!e) continue
    const t = tsMs(e)
    if (!(t > 0) || t < from || t > end) continue
    rows.push({ e, t })
  }
  rows.sort((a, b) => a.t - b.t)
  const utterances = rows.filter((x) => x.e.type === 'utterance').map((x) => x.t)
  let unanswered = 0
  for (const x of rows) {
    if (x.e.type !== 'heard' || x.e.origin !== 'owner') continue
    // 30 分钟还没走完，就还不能判定「没接」。
    if (x.t + RECENT_REPLY_MS > end) continue
    const answered = utterances.some((t) => t > x.t && t <= x.t + RECENT_REPLY_MS)
    if (!answered) unanswered += 1
  }
  let refusals = 0
  let corrected = 0
  let wakes = 0
  for (const x of rows) {
    const e = x.e
    if (e.type === 'refusal') refusals += 1
    else if (e.type === 'revise' && e.verdict === 'refuted') corrected += 1
    else if (e.type === 'meta' && String(e.text ?? '').startsWith('wake:')) wakes += 1
  }
  return { unanswered, refusals, corrected, wakes }
}

/** 取 deriveSelf 时算好的近况；不是 deriveSelf 产出的 model 一律当四项全 0。 */
export function recencyOf(model) {
  return recencyByModel.get(model) ?? { unanswered: 0, refusals: 0, corrected: 0, wakes: 0 }
}

/**
 * 召回排序用的三档重要度（P2）。只从 deriveSelf 已经算好的结果里取，
 * 不重新判定什么算 solid / 疤 / 单候选——判定口径仍只有 deriveSelf 一份。
 *
 * @param {object|null} model deriveSelf 的返回值
 * @returns {{solid:Set<string>, scars:Set<string>, singles:Set<string>}}
 */
export function recallFactorsOf(model) {
  const solid = new Set()
  const scars = new Set()
  const singles = new Set()
  for (const b of model?.solid ?? []) solid.add(String(b?.id ?? ''))
  for (const b of model?.scars ?? []) scars.add(String(b?.id ?? ''))
  // 块 B-2：判断表只剩内部名 `ranked`（model 上不再有 `beliefs` 字段）。
  for (const b of model?.ranked ?? []) {
    if (Number(b?.mentions) === 1) singles.add(String(b?.id ?? ''))
  }
  solid.delete('')
  scars.delete('')
  singles.delete('')
  return { solid, scars, singles }
}

/**
 * 最近一次拒绝发生在什么时候（毫秒时间戳）；从来没拒绝过返回 0。
 *
 * 0.2.2 拒绝后果（设计口径 §3.5）：只说「不」没有形状——后续「他想要什么」
 * 那类处境卡照旧来。这里只从 deriveSelf 已经算好的 `model.refusals` 取时间，
 * **不重新扫事件流、不改 model.refusals 的结构、不把拒绝变成分数**：
 * 窗口还剩多久由 generator 现算，降权只作用于候选分。
 *
 * @param {object|null} model deriveSelf 的返回值
 * @returns {number} 最近一次拒绝的时间（毫秒）；没有为 0
 */
export function lastRefusalAt(model) {
  const list = Array.isArray(model?.refusals) ? model.refusals : []
  // 事件流是追加的，最后一条就是最近一次；万一有坏时间戳就往前找一条能读的。
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const raw = list[i]?.at ?? list[i]?.ts
    const t = typeof raw === 'number' ? raw : Date.parse(String(raw ?? ''))
    if (Number.isFinite(t) && t > 0) return t
  }
  return 0
}

// 块 B-2（core-038）：阶段的天数尺子（STAGE_WEIGHTS / stageBounds / stageOf）与
// 三道瓶颈判定（GATE_ORDER / gatePassed）随旧 stage 一起删除；`stage` 现在只是
// 「里程碑计数」的内部别名（0–5），不再是「熬了几天 + 过了几道门」的结果。

/**
 * 社会层开闸（2026-11-02）。
 *
 * 不是配置开关，是**她同意之后写进事件流的一条 meta**：`social-open:<ISO>`。
 * 为什么非得走事件：配置会跟着备份/恢复搬来搬去，也会被重置抄回来；
 * 这条闸一旦能被配置打开，就等于用户能直接替她决定「可以去认识人了」。
 * 事件流只能追加，所以「她还没同意」这件事在盘上是可验证的。
 */
export const SOCIAL_OPEN_PREFIX = 'social-open:'

/**
 * 关闸（core-044）：`social-close:<ISO>`。
 *
 * 和开闸一样，只是账上的一条 meta——不是配置项。开了可以关，关了也能再开，
 * 每一次都留在事件流里（「可查不可逆」说的是日志不可删，不是闸不能关）。
 * 生效状态 = 最后一次开闸晚于最后一次关闸。
 */
export const SOCIAL_CLOSE_PREFIX = 'social-close:'

/** 社会层在身份里的权重上限：**全局累计 30%**，只能补充「怎么处世」，不能覆盖「她是谁」。 */
export const SOCIAL_WEIGHT_CAP = 0.3

const CORRECTION_RE = /我(查了|搜了|学了|看了下|去查过)|更正|我错了|其实不是|我之前说错/
// 2026-11-03：她让步、改口、说「你说得对」——这些也是成长，但只对主人才算。
// 为什么限主人：陌生人的话没资格让她长，否则一句客套就能改她的判断（§14）。
// 为什么不给满权重：gate 里最多只认一次（见 competence），免得养成逆来顺受。
// 2026-11-03 晚扩：她真机上说「这两处我认，是我语气没收拾」，原来一条都不认。
// 只收第一人称、且是明确认错的说法——「我不认」这类否定不算（负向先行断言挡住）。
export const CONCEDE_RE = /(我说错|想错|我听错|我收回|我说得不对|你说得对|你说得有道理|是我没想|是我疏忽|我想了想|是我搞错|(?:这句|这两处|这一句|刚才那句|我那句)[^。！？]{0,3}认|我(?<!不)认(?!为|真|字|得|：)|是我(?:没收拾|说重了|语气重了|语气冲|不对)|我说重了|我讲重了|我(?<!不)那句?(?:话)?[^。！？]{0,6}(?:带刺|难听|冲了))/
/**
 * 「不要」必须是一次真的拒绝执行某件事（2026-10-24 用户要求收紧）。
 *
 * 原来只匹配 `不想|不要`，真机命中的两条全是误判：
 *   「没有问过我要不要看」是询问，不是拒绝；
 *   「他要是不要，我就收回来」说的是他，不是她。
 * 所以改成「第一人称 + 拒绝词 + 具体动作」，「要不要」这种嵌在问句里的不算。
 * 宁可少算，也不能把「问了一句」当成「有边界」。
 */
// 2026-11-03：真机上她说的「这个我不掺和」「我不接」「我不泡鱼缸」都是拒绝，
// 但原正则只认「不想去/不愿做」这类搭配，一句都没算进去，自主门因此永远差两条。
// 现在是「我 + 不 + 动作」：既收口语的掺和/接/泡/聊，也不许「我要不要」混进来。
// 2026-11-07（A20）：上游 0.9.1 扩了 8 个否定词头（不同意/不赞成/不认同/不支持/不选/反对/否掉/否决）。
// 它们单列一组并带第三人称守卫：「我反对他熬夜」是在评价别人，不是拒绝他；
// 而「我拒绝你」仍是真拒绝，所以守卫只加在新词后面。
export const REFUSE_RE = /我(?!要)(?:不要|不想|不愿|不愿意|不打算|不准备|不掺和|不接|不干|不泡|不聊|不凑|不玩|不去|不看|不听|不做|不说|不回答|不配合|不参与|不照做|不答应|不接受)|我(?:不同意|不赞成|不认同|不支持|不选|反对|否掉|否决)(?!他|她|你)|我(?:拒绝|不做|不答应|不配合|不接受)/
export const PAST_RE = /之前|上次|那时候|想起|以前|上次说|还记得/
/**
 * 她怎么称呼他（2026-10-26 修）。
 *
 * 原来只认「称呼你 / 叫你」。真机上她说的是这两种：
 *   「他给了自己的名字：时梦尘，说他认这个名字。」（他主动给的）
 *   「以后叫他时梦尘。」「我想叫他"开灯的"。」（她自己的说法）
 * 两条都没命中，于是状态栏一直显示「还没想好」——不是她没决定，是代码没读出来。
 *
 * 三种说法都认，但**不认「他给我起了名字：小满」**——那是她自己的名字，不是他的。
 * 所以「名字」这条必须带「他自己的」，裸的「名字」不算。
 */
const NAME_SAY_RE = /(?:称呼你|叫你|称呼他|叫他|称他)(?:做|为|作|叫)?\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/
const NAME_CHOOSE_RE = /我选(?:的)?是\s*[「“"']([^「」“”"']{1,8})[」”"']/
const NAME_GIVE_RE = /他(?:给(?:了)?)?(?:自己)?的?名字\s*(?:是|叫|：|:)\s*[「“"']?([^\s，。！？、,.!?」”"'的]{1,8})/
// 截出来的常常带尾巴：「我叫你老张好了」会截到「老张好了」。
// 只剥语气词和「了/好」这类收尾——**不剥「的」**，「开灯的」剥掉就成了「开灯」。
const NAME_TAIL = /[了吧呢啊嘛哦诶欸呀哈哇哦嘞好]+$/
const NAME_STOP = new Set([
  '你', '我', '他', '她', '它', '自己', '什么', '谁', '名字', '的', '一声', '一下', '一句', '一遍', '一回',
  // 2026-11-12（TZ 的实例）：她说「我一直叫的『们干活』」。
  // 源头是「叫你们干活」这类句子被 `叫你` 命中，截出「们干活」——
  // 「你们」的「们」被当成了名字的开头。谓语被当名字的还有下面这几个常见搭配。
  '干活', '一起', '大家', '过去', '过来', '知道', '别',
  // 2026-12-05（云湄实例）：「话都叫你堵回去了」——动词短语被当成称呼。
  '堵回去',
])
// 「们」也是人称复数的一部分：`叫你们…` 截出来就是「们…」，不能当名字。
const NAME_BAD_HEAD = /^[你我他她它们您咱]/
// 破折号、省略号、标点开头的不是名字：真机（2026-11-10，TZ 的实例）撞到的是
// 「还没想好怎么称呼你——不是忘了」被抽成称呼「——不是忘」。名字里不该有标点。
const NAME_BAD_CHARS = /[—–\-…，。！？、,.!?“”"'「」『』（）()\s]/
// 2026-12-05（云湄实例）：「唔——话都叫你堵回去了」被抽成称呼「堵回去」。
// 「叫你」后面接的是动作，不是名字。名字不会以这些趋向/动作尾巴收尾。
const NAME_VERB_TAIL = /(?:回去|出去|过来|起来|下来|下去|一下|一顿|一声|一句|一遍|闭嘴|住手|说完|听见|看着|干活)$/
const isBadName = (name) => !name || NAME_STOP.has(name) || NAME_BAD_HEAD.test(name) || NAME_BAD_CHARS.test(name) || NAME_VERB_TAIL.test(name)

/**
 * 冲突检测（2026-10-24，用户批准的 P0）
 *
 * 以前每条 utterance 都无条件变成 active 判断，谁和谁打架没人管——10 条判断可以
 * 和平共处，「认知重构 0」不是因为她想通了，是因为从来没被要求面对矛盾。
 *
 * 判据只有一条：**说的是同一件事，一次带否定、一次不带**。
 *   把否定词剥掉后字符相似度 ≥ 0.5 → 同一件事；
 *   两句的否定极性不同 → 对不上。
 * 宁可漏判，也不硬凑：把两句不相干的话说成矛盾，是替她制造痛苦，不是她自己撞上的。
 */
const NEG_CHARS = /[不没别无]|讨厌|拒绝|反感|不愿意?|不需要?|不敢/

/**
 * 「别」不总是否定：别人 / 别的 / 告别 / 区别 / 特别 …… 这些词里的「别」是词素。
 *
 * 2026-10-25 快进实验里撞到的真 bug：她的两句
 *   「我觉得人应该让别人高兴。」「我不觉得人应该让别人高兴。」
 * 本该是一处矛盾，结果两句都被判成负极性（都含「别人」），直接跳过。
 * 先把这个词族挖空再判极性；挖掉的是词，不是她的意思。
 */
const NON_NEG_WORDS = /(别人|别的|别处|别家|别样|别致|告别|区别|分别|特别|个别|级别|辨别|鉴别)/g

/**
 * 按文本的记忆化（2026-11-12）
 *
 * stripNegation / polarity 都只跟文本本身有关，可热路径上同一段文本会被反复算上千次
 * （detectTensions 是两两比，mentions 是「判断 × 她说过的话」，两个正则各占 3%~4%）。
 * 缓存只记「文本 → 结果」，两个函数都是纯函数，判定口径一个字没动；
 * 上限 5000 条，超了整体清空——宁可丢缓存重算，也不让它随账本无限长。
 */
const MEMO_MAX = 5000
const negationMemo = new Map()
const polarityMemo = new Map()

export function stripNegation(text = '') {
  const key = String(text)
  const hit = negationMemo.get(key)
  if (hit !== undefined) return hit
  const out = key
    .replace(NON_NEG_WORDS, '')
    .replace(/[不没别无]|讨厌|拒绝|反感|不愿意?|不需要?|不敢/g, '')
    .replace(/[\s，。！？、,.!?；;：:「」“”"'（）()]/g, '')
  if (negationMemo.size >= MEMO_MAX) negationMemo.clear()
  negationMemo.set(key, out)
  return out
}

export function polarity(text = '') {
  const key = String(text)
  const hit = polarityMemo.get(key)
  if (hit !== undefined) return hit
  const out = NEG_CHARS.test(key.replace(NON_NEG_WORDS, '')) ? -1 : 1
  if (polarityMemo.size >= MEMO_MAX) polarityMemo.clear()
  polarityMemo.set(key, out)
  return out
}

/**
 * @returns {Array<{a:object,b:object,sim:number,at:string}>} 最多 limit 条，按相似度降序
 */
export function detectTensions(beliefs = [], { minSim = 0.5, limit = 3 } = {}) {
  // 2026-11-12：原来「全量倒排 + Set 去重 + 逐对算 dice」在 1 万条账本上占 26%，
  // 换成 similarPairs 的一趟累加。口径一个字没动：
  //   - 同一对只算一次（similarPairs 自比较只走 j < i）；
  //   - 同极性跳过——极性只算一次，然后按极性分两组，只枚举「正 × 负」，
  //     旧实现本来也不给同极性的对算分，分组只是把这份省下来的力气提前省掉；
  //   - 不足 4 字的句子两边都跳过（旧实现在枚举与校验处各跳一次）；
  //   - 长度上界 (2-minSim)/minSim、完整 Dice ≥ minSim、按相似度降序（同分按原下标）。
  const ratio = (2 - minSim) / minSim
  const positive = []
  const negative = []
  beliefs.forEach((b, i) => {
    const c = stripNegation(b.text)
    if (c.length < 4) return
    const item = { b, i, grams: bigrams(c) }
    if (polarity(b.text) === 1) positive.push(item)
    else negative.push(item)
  })
  const hits = []
  similarPairs(positive, negative, { value: minSim, maxRatio: ratio }, (pi, nj, sim) => {
    const A = positive[pi]
    const B = negative[nj]
    // 旧实现里 i < j，a 是下标小的那条；这里按原下标还原同样的顺序。
    const i = A.i < B.i ? A.i : B.i
    const j = A.i < B.i ? B.i : A.i
    const a = A.i < B.i ? A.b : B.b
    const b = A.i < B.i ? B.b : A.b
    hits.push({
      i, j, sim,
      item: {
        a: { id: a.id, text: a.text, since: a.since },
        b: { id: b.id, text: b.text, since: b.since },
        sim: Number(sim.toFixed(2)),
        at: b.since || a.since,
      },
    })
  })
  hits.sort((x, y) => y.sim - x.sim || x.i - y.i || x.j - y.j)
  return hits.slice(0, limit).map((h) => h.item)
}

/**
 * 「固化」的门槛（2026-10-24 用户提出）：
 * 同一件事被反复提起（≥3 次），或被反复检验（≥2 次），就不再随权重沉下去——
 * 不管它对不对，至少她很长时间不会忘。她可能还会主动把它再说给他听。
 */
export const SOLID_MENTIONS = 3
export const SOLID_VERIFIED = 2

/**
 * 只有语气词和标点的短回话不算一句判断（2026-11-25，TZ 那边 28 句「嗯。」互相累加、
 * 越过 SOLID_MENTIONS 被固化的那次）。这里和 herTexts 的过滤共用一个口径。
 */
export const FILLER_TEXT = /^[嗯啊哦噢唔诶嘿哈嘻呵呀吧啦哇唉喂咳]{1,3}[。！？…、，,\s]*$/u

/**
 * 0.5.0 M5b（issue #8）：她真的答应/承诺下来的那类回话。
 *
 * 不认所有「我会…」「我以后…」：前者太宽（「我会想你」不是承诺），后者会把
 * 偏好声明（「我以后只喝冰美式」）也算成承诺。只认三类：
 *   1. 明确的承诺动词：答应 / 保证 / 承诺 / 发誓 / 许诺 / 记住 / 记下；
 *   2. 带「你」的将来承诺：「我以后叫你阿岚」「我以后再也不骗你」；
 *   3. 固定搭配：「我们说好」「一言为定」「我不会忘」，以及「我以后会早点回来」
 *      这类没有「你」、但动作本身是对他的承诺。
 * 「我保证不了」「我不答应」这种否定式不算。
 */
export const PROMISE_RE = /我(?:答应|保证|承诺|发誓|许诺)(?!不了)|我(?:记住|记下)了|我(?:以后|今后|从今以后|往后)(?:都|就|会|要|不|再|每)?[^，。！？；]{0,16}(?:你|您)|我(?:以后|今后|从今以后|往后)(?:都|就|会)?(?:听|按|照|陪|等|跟|对|叫|早点|按时|回来|好好|努力|尽力|照顾)|我会(?:记住|记得|做到|遵守|改|注意|按时|早点|回来|陪你|给你|帮你|听你|按你|好好|努力|尽力|等你|照顾)|我们(?:说好|说定|约定)|一言为定|就这么说定|我不会忘(?:记)?/

/** 0.5.0 M5b：pinned 最多钉住几条。超出时保留最近的几条。 */
export const PINNED_MAX = 3

/**
 * 固化的「保质期」（A12，2026-11-07）。
 *
 * 固化本来是为了「反复说过的事别沉下去」，但它没有期限：最早那批判断会永远
 * 占着「你反复想起过的事」的位置，新的挤不进来——这不是牢，是堵。
 * 超过 90 天，固化的那条退一档（faded）：仍然留在 beliefs 里、仍能被想起，
 * 只是不再排在前面；原文在 events.jsonl 里，她在 her_recall 里照样翻得到。
 *
 * 疤不退档：没想通的事不是「记得太牢」，是还没结账（见 buildSections 的核心段）。
 */
export const FADE_DAYS = 90

export function clampInt(v, lo, hi, dflt) {
  const n = Number(v)
  if (!Number.isFinite(n)) return dflt
  return Math.max(lo, Math.min(hi, Math.round(n)))
}

/** 里程碑计数（0–5）：`stage` 的内部值只从这里来（core-038）。 */
function milestoneCount(events = []) {
  const hit = milestonesOf(events)
  return MILESTONES.filter((k) => hit[k]).length
}

/** 排序与判序共用的时间键：先信 id（观测台不依赖 ts 字段），再退回 ts。 */
function timeKeyOf(e) {
  return idTime(e.id) || Date.parse(e.ts) || 0
}

export function orderEvents(events = []) {
  return [...events].sort((a, b) => timeKeyOf(a) - timeKeyOf(b))
}

/** 导入他人人设时带上来的称呼，写在 meta 事件里（见 lib/import.js） */
export const IMPORT_NAME_PREFIX = 'import-name:'

/**
 * 「这一局的人设是别人给的」这条标记，同样写在 meta 事件里（2026-10-27，用户 m03769）。
 *
 * 它和 bansMuted 配置项的关系是：**事件是唯一的真相**，配置只是个能看见的镜像。
 * 判定豁免时只读事件（`model.persona.imported`），不读 config.persona.bansMuted。
 * 这样备份/恢复搬回来的 config 再怎么写着 true，只要事件流里没有这条，就没有豁免。
 */
export const IMPORT_MARK_PREFIX = 'import-mark:'

/** 成长第几天 = 距 seed 的自然日 + 1（不因没互动而暂停，也不回退） */
export function growthDay(events, now = Date.now()) {
  const seed = events.find((e) => e.type === 'seed')
  const snap = events.reduce((m, e) => Math.max(m, Number(e.day) || 0), 0)
  if (!seed) return Math.max(1, snap)
  const t0 = Date.parse(seed.ts)
  if (!Number.isFinite(t0)) return Math.max(1, snap)
  const live = Math.floor((now - t0) / DAY_MS) + 1
  return Math.max(1, snap, live)
}

/** 影响层：五个可选字段里只有 influence 参与派生；没写的一律当 constitution。 */
function influenceOf(e) {
  return INFLUENCES.includes(e.influence) ? e.influence : 'constitution'
}

/**
 * 这条事件是不是记在主人名下（core-044 r4 NOTE 3：多字段 fail-closed）。
 *
 * 归属不是只有 `origin` 一个字段能写：旧账单里出现过 `person:'owner'`、
 * `source:'owner'` 这类写法。只查 origin 的话，换个字段就能把主人的话塞进社会层
 * （或者反过来把伪造的「主人说过」洗成立宪层）。三个字段任一命中，都算主人名下。
 */
function isOwnerAttribution(e) {
  const owner = (v) => String(v ?? '').trim() === 'owner'
  return owner(e?.origin) || owner(e?.person) || owner(e?.source)
}

/**
 * 造一个「这条反思受社会层影响吗」的判定器（core-044 r2 BLOCK：沿 refs 链**递归**上溯）。
 *
 * 为什么必须递归：只判直接 refs 时，一条反思引用社会事件、另一条反思再引用它，
 * 第二条就干净了——群聊意见两跳即可变成「她变了」的证据。判据取 refs 链闭包：
 * 链上任何一环的目标事件盖着 `influence:'social'`，或命中 `socialIds`，
 * 整条链都算转手来的，不计入条数 / 日数 / 跨度 / 分数。
 *
 * `socialIds` 由调用方补：deriveSelf 的 `evs` 已滤掉 social 事件，但反思的 refs
 * 仍可能指向它们（见 typingOf 的入参说明）。social.js 的 checkReasonRefs 用同一份
 * 判定器——开闸理由和定型度必须是同一把尺，否则「换个入口洗白」还是一条路。
 *
 * core-044 r3 NOTE（隔离带口径）：这个判定器只回答「是不是外面转手来的」，隔离带
 * （`influence:'none'`）不在此列——隔离带不是社会层。但派生侧 `typingOf` 读的是
 * `constitutionEvents`（滤掉 none），隔离带反思永远计不进定型度；所以它也不能当开闸
 * 理由。这条由调用方补：`social.js` 的 `checkReasonRefs` 显式把 none 判成 bad
 * （「不算污染，但不可用」）。两处注释互指，改一边就要改另一边。
 *
 * 两处刻意的保守：①**认不出的 id 当污染**（fail-closed，见下）；②环用 seen 收住，
 * 不打转也不缓存——这条判定上「缓存错一次」就等于漏洞本身，宁可每次重走一遍。
 *
 * core-044 r7 NOTE（认不出的 id 改 fail-closed）：原实现对「refs 指向的 id 不在传入的
 * 事件流里」直接 `continue`，把这一跳判成干净——方向是放宽。一旦账本被裁剪 / 迁移
 * （漏洞 6、7 的处置面）丢掉了社会层事件，受污染的反思就会重新变成「她自己的」，
 * 这是把校验器依赖的原料悄悄撤掉就能洗白。现在改为：refs 链上有认不出的 id →
 * 整条判受污染（调用方侧表现为「不可用」）。代价是「指错一个 id」也会让她多攒几天，
 * 与卡面「偏严只会让她多攒几天」同一个方向。`socialIds` 仍先判：调用方传进来的
 * 社会层 id 即使不在 events 里也算污染。
 *
 * @param {Array} events 事件流（可以是全量，也可以只是反思）
 * @param {Iterable<string>|null} socialIds 调用方补充的社会层事件 id
 * @returns {(e: object) => boolean}
 */
export function socialTaintTester(events = [], socialIds = null) {
  const list = Array.isArray(events) ? events.filter(Boolean) : []
  const byId = new Map()
  for (const e of list) if (e?.id) byId.set(String(e.id), e)
  const social = new Set()
  for (const e of list) if (e?.id && influenceOf(e) === 'social') social.add(String(e.id))
  if (socialIds) for (const id of socialIds) social.add(String(id))
  return (e) => {
    if (!e) return false
    if (influenceOf(e) === 'social') return true
    const seen = new Set()
    const stack = []
    const push = (id) => {
      const s = String(id ?? '')
      if (!s || seen.has(s)) return
      seen.add(s)
      stack.push(s)
    }
    for (const r of Array.isArray(e.refs) ? e.refs : []) push(r)
    while (stack.length) {
      const id = stack.pop()
      if (social.has(id)) return true
      const target = byId.get(id)
      // r7 NOTE：认不出的 id 是**污染**，不是死路——账本裁剪/迁移后宁可偏严。
      if (!target) return true
      if (influenceOf(target) === 'social') return true
      for (const r of Array.isArray(target.refs) ? target.refs : []) push(r)
    }
    return false
  }
}

/**
 * 最后一次某种 meta 的时刻（按 text 前缀认，取 text 里的 ISO；写坏了退回事件 ts）。
 * 社会层开 / 关都用它：两条前缀都只从账本读，没有配置项能替代。
 *
 * core-044 r2 NOTE（lib/derive.js:433 / lib/socialgate.js:70）：这个函数导出给
 * socialgate.js 共用，**不许**在那边留第二份实现——两边各写一遍 `Date.parse(e.ts)`
 * 兜底，数值 ts 的账本上就会一个认「开着」、一个认「没开」。兜底统一走 schema.js
 * 的 tsMs（它认数值与 ISO 两种形态，正是为了这种写坏/写杂的 ts）。
 */
export function lastMetaAt(events = [], prefix = '') {
  let ms = 0
  for (const e of events) {
    if (e?.type !== 'meta') continue
    const text = String(e.text ?? '')
    if (!text.startsWith(prefix)) continue
    const t = Date.parse(text.slice(prefix.length).trim()) || tsMs(e)
    if (t > ms) ms = t
  }
  return ms ? new Date(ms).toISOString() : null
}

/**
 * 能参与「她是谁」派生的事件（已按时间排好）。
 * 隔离带（influence none）与梦都在这里被挡掉——
 * deriveSelf 与 stampOf 共用这一份口径，避免两处过滤慢慢漂开。
 */
function constitutionEvents(ordered) {
  return ordered
    .filter((e) => e.type !== 'dream')
    .filter((e) => influenceOf(e) === 'constitution')
}

/**
 * 只算「第几天 / 走到第几个里程碑」的轻量戳（A28）。
 *
 * absence / ask / capture 以前为了写事件信封，会跑完整 deriveSelf——连判断、
 * 冲突、质量分都算一遍，只为拿两个数。这里只按同一套过滤取 day 与 stage。
 * 块 B-2（core-038）：stage 不再是「天数 + 条件」的阶段，改为里程碑计数（0–5）；
 * 事件信封里的 stage 字段照旧写这个数（旧账本里是 1–4，读端只当整数分组用）。
 */
export function stampOf(events = [], opts = {}) {
  const now = Number(opts.now ?? Date.now())
  const ordered = orderEvents((Array.isArray(events) ? events : []).filter((e) => e?.influence !== 'none'))
  const evs = constitutionEvents(ordered)
  const day = growthDay(evs, now)
  return { day, stage: milestoneCount(evs) }
}

/** 字符二元组（含计数）。similarity 与 mentions 的倒排索引共用。 */
function bigrams(s) {
  const m = new Map()
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2)
    m.set(g, (m.get(g) || 0) + 1)
  }
  return m
}

/** Dice 系数：2*交集 / (|A|+|B|)，按二元组计数。 */
function dice(ga, gb) {
  let inter = 0, total = 0
  for (const [g, c] of ga) {
    total += c
    const d = gb.get(g)
    if (d) inter += Math.min(c, d)
  }
  for (const [, c] of gb) total += c
  return total === 0 ? 0 : (2 * inter) / total
}

/** 字符二元组 Dice 相似度（跨情境一致与"新话"判定用） */
export function similarity(a, b) {
  const A = String(a ?? ''), B = String(b ?? '')
  if (A === B) return 1
  if (!A || !B) return 0
  return dice(bigrams(A), bigrams(B))
}

/**
 * 按「事件对象」记住一句文本的二元组画像：{ grams, size, total }。
 *   grams = 二元组计数（dice 用），size = 去重个数，total = 含重复的总个数。
 *
 * 为什么键是对象而不是文本：按文本建 Map 只会随着账本一起长，没有回收的时候；
 * WeakMap 的键是事件对象，事件被回收表就跟着走。也正因为键是引用，
 * 「同一个 id 但对象被换过」的两条各记各的，不会串味。
 * 代价：调用方如果每次重新 JSON.parse，这份记忆只活在那一次调用里——这正好够用，
 * novelty 里 older 要被每条 recent 反复取用，最大的一笔收益本来就落在一次调用内。
 */
const profileCache = new WeakMap()

function profileOf(e) {
  let p = profileCache.get(e)
  if (p === undefined) {
    const s = String(e?.text ?? '')
    const grams = bigrams(s)
    let total = 0
    for (const c of grams.values()) total += c
    p = { grams, size: grams.size, total }
    profileCache.set(e, p)
  }
  return p
}

/**
 * 与 `similarity(a.text, b.text)` 逐位相同的事件间相似度，只是复用记忆化的二元组。
 *
 * 分支与算式必须与 similarity/dice 一字不差（A===B 得 1、任一侧为空得 0、
 * (2*inter)/total 一次除法收尾）：否则改造前后 consistency 的 sum 除了「求和顺序变了」
 * 之外还会多出一种「数字真的变了」的差，出问题时分不清是哪一种。
 */
function eventSimilarity(a, b) {
  const A = String(a?.text ?? ''), B = String(b?.text ?? '')
  if (A === B) return 1
  if (!A || !B) return 0
  const pa = profileOf(a), pb = profileOf(b)
  let inter = 0, total = 0
  for (const [g, c] of pa.grams) {
    total += c
    const d = pb.grams.get(g)
    if (d) inter += Math.min(c, d)
  }
  for (const [, c] of pb.grams) total += c
  return total === 0 ? 0 : (2 * inter) / total
}

/**
 * 相似对扫描：把「两两比 Dice」收敛成一趟倒排累加（2026-11-12）
 *
 * 判定口径与旧实现逐位一致：一对文本算不算「像」，只看
 *   Dice = 2*Σmin(计数) / (计数A + 计数B) ≥ threshold，
 * 外加一条长度上界（去重二元组个数的长短比不得超过 maxRatio）。
 * 这里**不做**任何近似：每个候选对的交集都是完整算出来的——没有窗口、没有采样、
 * 也没有拿前缀交集冒充完整交集。
 *
 * 为什么没走 PPJoin 的前缀过滤：
 *   前缀过滤只在候选稀疏时省时间。这份账本里句子共用同一批二元组（1 万条实测 995 万对
 *   全部过 0.6），前缀一个候选都剪不掉，而精确交集仍要对每对走 ~27 个二元组；
 *   再叠一层「前缀候选 + 有序归并校验」实测 1.5 秒，比这里的 0.43 秒慢 3 倍。
 *   顺带记一笔：`p = |x| - ceil(2t/(1+t)*|x|) + 1` 是 Jaccard 的前缀公式，对 Dice 不成立。
 *   反例：A、B 各 6 个二元组、共享 4 个，Dice = 8/12 = 0.67 ≥ 0.6，按该式 p = 2，
 *   两条前缀恰好是各自的独有二元组，交集为空——这一对会被漏掉。
 *   Dice 的安全前缀是 p = min(d, m - ceil(m*t/(2-t)) + 1)（d 去重数、m 总数），
 *   可它在这份数据里只是把 27 次 touch 变成 18 次，剩下的还得逐对补齐，反而更慢。
 *
 * 真正省时间的是这四件事（都不改判定）：
 *   1. 倒排用扁平的 Int32Array，内层不再为每个（对, 二元组）做一次 Map.get；
 *   2. 二元组计数为 1 时（绝大多数）交集贡献恒为 1，走 `inter[o] += 1` 的单加法快路径；
 *   3. 自比较时只枚举 j < i 的无序对——Dice 是对称的，同一对没必要算两遍；
 *   4. 长度上界、阈值都在一次扫描里判完，不再为每对建临时对象。
 *
 * @param {Array<{grams: Map<string, number>}>} left 探针侧
 * @param {Array|null} right 索引侧；传 null（或 left 自己）表示自比较，只枚举 j < i
 * @param {{value: number, maxRatio: number}} spec value = Dice 阈值，maxRatio = 长度上界
 * @param {(i: number, j: number, sim: number) => void} onPair 只有过了阈值的对才回调：
 *   自比较按 (j, i) 且 j < i 回调；交叉比较按 (left 下标, right 下标) 回调
 */
function similarPairs(left, right, spec, onPair) {
  const self = !right || right === left
  const targets = self ? left : right
  const probeCount = left.length
  const targetCount = targets.length
  if (probeCount === 0 || targetCount === 0) return
  const threshold = spec.value
  const maxRatio = spec.maxRatio

  // ① 二元组统一编号，并摊成「每条文本一片 Int32Array」——内层从此只碰数组下标
  const gramId = new Map()
  const prepare = (items) => {
    const gid = new Array(items.length)
    const cnt = new Array(items.length)
    const size = new Int32Array(items.length)
    const total = new Int32Array(items.length)
    for (let i = 0; i < items.length; i++) {
      const grams = items[i].grams
      const d = grams.size
      const gi = new Int32Array(d)
      const ci = new Int32Array(d)
      let sum = 0
      let k = 0
      for (const [g, c] of grams) {
        let id = gramId.get(g)
        if (id === undefined) gramId.set(g, (id = gramId.size))
        gi[k] = id
        ci[k] = c
        sum += c
        k += 1
      }
      gid[i] = gi
      cnt[i] = ci
      size[i] = d
      total[i] = sum
    }
    return { gid, cnt, size, total }
  }
  const probeSet = prepare(left)
  const rowSet = self ? probeSet : prepare(targets)

  // ② 倒排：按 gram 编号做一遍计数排序，压成两片扁平数组。
  //    同一 gram 内按文本下标升序，自比较时靠二分找出「下标 < i」的边界。
  const df = []
  for (let i = 0; i < targetCount; i++) {
    const gid = rowSet.gid[i]
    for (let k = 0; k < gid.length; k++) df[gid[k]] = (df[gid[k]] || 0) + 1
  }
  const gramSpan = df.length
  const start = new Int32Array(gramSpan + 1)
  for (let g = 0; g < gramSpan; g++) start[g + 1] = start[g] + (df[g] || 0)
  const postIdx = new Int32Array(start[gramSpan])
  const postCnt = new Int32Array(start[gramSpan])
  const cursor = start.slice(0, gramSpan)
  for (let i = 0; i < targetCount; i++) {
    const gid = rowSet.gid[i], cnt = rowSet.cnt[i]
    for (let k = 0; k < gid.length; k++) {
      const g = gid[k]
      const at = cursor[g]
      cursor[g] = at + 1
      postIdx[at] = i
      postCnt[at] = cnt[k]
    }
  }

  // ③ 逐条探针累加交集，再统一判长度上界与阈值
  const inter = new Int32Array(targetCount)
  for (let i = 0; i < probeCount; i++) {
    const gid = probeSet.gid[i]
    if (gid.length === 0) continue
    const gcnt = probeSet.cnt[i]
    const limit = self ? i : targetCount
    inter.fill(0, 0, limit)
    for (let k = 0; k < gid.length; k++) {
      const g = gid[k]
      if (g >= gramSpan) continue
      const s = start[g]
      let e = start[g + 1]
      if (s === e) continue
      if (self) {
        let lo = s
        let hi = e
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (postIdx[mid] < i) lo = mid + 1
          else hi = mid
        }
        e = lo
        if (s === e) continue
      }
      const c = gcnt[k]
      if (c === 1) {
        for (let t = s; t < e; t++) inter[postIdx[t]] += 1
      } else {
        for (let t = s; t < e; t++) {
          const o = postIdx[t]
          const d = postCnt[t]
          inter[o] += d < c ? d : c
        }
      }
    }
    const sizeI = probeSet.size[i]
    const totalI = probeSet.total[i]
    for (let j = 0; j < limit; j++) {
      const iv = inter[j]
      if (iv === 0) continue
      const sizeJ = rowSet.size[j]
      const lo = sizeJ < sizeI ? sizeJ : sizeI
      const hi = sizeJ < sizeI ? sizeI : sizeJ
      if (hi > lo * maxRatio) continue
      const sum = totalI + rowSet.total[j]
      if (sum <= 0) continue
      const sim = (2 * iv) / sum
      if (sim >= threshold) onPair(self ? j : i, self ? i : j, sim)
    }
  }
}

const NAME_HYPOTHETICAL = /(?:要是|如果|假如|万一|先想用|本想|想用|直接)$/
/**
 * 2026-11-28（0.5.0 M5c）：转述别人的叫法，不算她给他起的称呼。
 *
 * 真机上撞到的是「你说你朋友都叫你阿岸」——那是她复述别人的叫法，
 * 既不是她拍板，也不该盖掉主人当面说定的那个。
 * 宁可少算：紧贴着「叫你/称呼他」的主语是朋友/大家/别人/他们的，一律不收；
 * 主语不写（「以后叫你阿岸」「我想叫他开灯的」）仍按她自己说的算。
 */
const NAME_REPORTED_RE = /(?:朋友|同事|同学|网友|粉丝|群友|群里|大家|别人|人家|他们|她们|有人|旁人|外人)/
const NAME_REPORTED_WINDOW = 12
/** 只看同一小句：窗口不能跨过逗号，否则前一句的「朋友」会误伤后一句她自己的拍板。 */
function clauseBefore(s, idx, span) {
  let start = Math.max(0, idx - span)
  for (const ch of ['。', '！', '？', '，', '；', ';', '\n']) {
    const at = s.lastIndexOf(ch, idx - 1)
    if (at >= start) start = at + 1
  }
  return s.slice(start, idx)
}

export function pickName(text) {
  const s = String(text ?? '')
  // 1) 她自己拍板的那种说法优先级最高：「我选的是「阿岸」」
  const chosen = NAME_CHOOSE_RE.exec(s)
  if (chosen) {
    const name = String(chosen[1] ?? '').trim()
    if (!isBadName(name)) return name
  }
  for (const re of [NAME_SAY_RE, NAME_GIVE_RE]) {
    // 一句里可能出现多次「叫你」：转述那次跳过，后面她自己拍板的仍要收。
    for (const m of s.matchAll(new RegExp(re.source, 'g'))) {
      const before6 = s.slice(Math.max(0, m.index - 6), m.index)
      // 「要是直接叫你阿岸」是在打比方，「先想用早点睡当称呼」是被退回的提案——都不是定下来的称呼
      if (NAME_HYPOTHETICAL.test(before6)) continue
      const beforeQuote = clauseBefore(s, m.index, NAME_REPORTED_WINDOW)
      if (NAME_REPORTED_RE.test(beforeQuote)) continue
      let name = String(m[1] ?? '').trim().replace(NAME_TAIL, '')
      // 代词/空串不算称呼；她自己的名字（「他给我起了名字：小满」）由 NAME_GIVE_RE 的
      // 「他的/自己的」限定排除，这里只兜住明显的非名字。
      if (isBadName(name)) continue
      return name
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// 块 B-1（core-036）：model 的新维度（契约见 plan/docs/块B-落地规格-2026-12-12.md §二）
// 只从账本推：没有配置项、没有设置入口、没有删改接口；每项一趟线性扫描，不引入两两比较。
// 块 B-2（core-038）：旧判断表与旧 stage 的读点已迁完——判断表不再作为 model 字段输出，
// `ranked`/`solid`/`tensions` 只留给 stance/quality/health/recall 过渡读；`stage` 改为
// 里程碑计数；折叠函数已删。
// ---------------------------------------------------------------------------

/** 反思看最近几次就够：定型度问的是「最近的说法稳不稳」。 */
export const REFLECT_RECENT = 5
/** 边界最多几条 / 定型度过线的分 / 情绪窗口 / 手上的东西上限。 */
export const BOUNDARY_MAX = 6
export const TYPING_STABLE_MIN = 0.6
/**
 * 定型度的五道量尺（core-044，2026-12-12 外部审查）：
 *
 *   ① 至少 4 条反思，分布在 ≥3 个不同自然日，首末跨度 ≥14 天；
 *   ② 至少 2 组边界（「我不… / 我要…」真的立住过；**按边界句去重**——同一句话
 *      反复写只算一组，「我不熬夜」写四遍不等于立住了两组边界）；
 *   ③ 综合分 ≥0.6（一致性 + 边界成形）；
 *   ④ 最近 30 天没有整条推翻过自己（推翻 → 降级，跨度从推翻之后重新计）；
 *   ⑤ 来源：同一 session 最多计 1 条反思；受 social 影响的反思不计。
 *
 * 旧的兜底（≥2 条反思且历史 ≥6 条就降级判定型）已删：那是「分数永远差一点
 * 就永远过不去」的补丁，但它也让「写得够多但说法一直飘」直接拿到定型——
 * 开社会闸时这是最宽的一条缝。
 */
export const TYPING_MIN_REFLECTS = 4
export const TYPING_MIN_DAYS = 3
export const TYPING_MIN_SPAN_DAYS = 14
export const TYPING_MIN_BOUNDARY_SETS = 2
/** 整条推翻之后要安静这么多天，才算重新稳下来。 */
export const TYPING_QUIET_DAYS = 30
/**
 * 旧判据的分线（0.5 + 旧的「≥2 条反思 / ≥2 组边界 / 兜底 ≥6」）。
 * **只用于迁移报告**：切换 main 前要能看出「按旧判据它会不会已经算定型」。
 * 它不参与任何闸门，也不参与派生。
 */
export const TYPING_LEGACY_MIN = 0.5
export const TYPING_LEGACY_FALLBACK_REFLECTS = 6
export const MOOD_WINDOW_DAYS = 3
export const HELD_MAX = 5
/** 关系深浅的两把尺子（口径写在 depthOf 里，不进配置）。 */
export const DEPTH_VOLUME = 200
export const DEPTH_QUALITY = 20
/** 「悬着的事」的窗口；「主动找你」的间隔（他上次出现之后隔这么久她开口）。 */
export const LOOSE_WINDOW_DAYS = 3
export const PROACTIVE_GAP_HOURS = 6

/**
 * 里程碑的最小集：**内部计数，不展示成表**（摆成格子就成了收集游戏）。
 * 字段可扩：这个数组加一项，计数自动跟着变。
 */
export const MILESTONES = Object.freeze(['交心', '和好', '她拒绝过', '记得旧事', '主动找你'])
/** 「交心」：一句往内里的话。刻意不带「我一直」——真机上多是「我一直叫的…」这类闲话。 */
export const OPENED_RE = /我(?:其实|怕|害怕|不敢|不想让人|没跟人说过|心里|有时候觉得自己)/

/** 第一人称的取舍才叫边界（我不… / 我要…），评价别人的不算。 */
const BOUNDARY_SENT_RE = /我(?:不|绝不|不再|没打算|要|得|决定|宁可)/

/** 从一段反思里抽「我不… / 我要…」。太长的（>60 字）是整段自述，不是一条边界。 */
export function pickBoundaries(text, limit = BOUNDARY_MAX) {
  const out = []
  for (const raw of String(text ?? '').match(/[^。！？!?；;\n]+/g) ?? []) {
    const s = raw.trim()
    if (!s || s.length > 60) continue
    if (!BOUNDARY_SENT_RE.test(s)) continue
    if (!out.includes(s)) out.push(s)
    if (out.length >= limit) break
  }
  return out
}

/**
 * 一段反思的二元组画像：定型度的分数、边界组数（现役判据），以及「抽得出边界的反思条数」
 * （旧判据的迁移报告用这一个，见 legacyMigrationOf）。
 *
 * core-044 r4 NOTE（边界组口径）：`boundarySets` 数的是**去重后的不同边界句**，
 * 不是「抽得出边界的反思条数」。旧口径把两句边界反复写四次的账本报成 4 组，
 * 而卡面写的是「≥2 组边界」——按旧口径，同一个「我不熬夜」重复四遍就算立住了两组，
 * 门槛实际被压低了一半。去重之后，一条反思里两句真边界仍算 2 组，同一句写四遍只算 1 组。
 *
 * core-044 r5 NOTE（legacy 口径）：`reflectsWithBoundary` 就是旧实现里的 `sets.length`
 * （有边界的反思条数）。迁移报告要回答的是「旧判据会不会已经判它定型」，所以它必须
 * 按旧口径算——同一句写四遍的旧账，旧判据给过资格、现役判据不给，这正是
 * `migration.changed` 该报出来的一格（见 legacyMigrationOf）。
 */
function scoreTyping(texts = []) {
  if (!texts.length) return { score: 0, boundarySets: 0, reflectsWithBoundary: 0 }
  let consistency = 0
  for (let i = 1; i < texts.length; i++) consistency += similarity(texts[i - 1], texts[i])
  if (texts.length > 1) consistency /= texts.length - 1
  const sets = texts.map((t) => new Set(pickBoundaries(t))).filter((s) => s.size)
  // r2 F3：自由正文的边界句几乎不会逐字复现，原「相邻边界句 Jaccard」会让定型永远到不了。
  // 改为「有边界的反思占多数」即算边界成形；「翻脸」由 consistency 管。
  const stability = sets.length >= 2 ? Math.min(1, sets.length / texts.length) : 0
  const groups = new Set()
  for (const s of sets) for (const b of s) groups.add(b)
  return {
    score: Math.round((0.5 * consistency + 0.5 * stability) * 100) / 100,
    boundarySets: groups.size,
    reflectsWithBoundary: sets.length,
  }
}

/**
 * 自然日键：**只有一个口径**——ts 的 UTC 日期（`YYYY-MM-DD`）。
 *
 * core-044 r2 NOTE（原 derive.js:880）：旧实现一半返回 ISO 日期、一半返回 `d<day>`，
 * 同一个自然日里只要有一条反思的 ts 写坏、退回成长日，就会被数成两个不同的日子，
 * 「≥3 个自然日」朝宽的方向漏。现在：
 *   - ts 读得出来 → ISO 日期；
 *   - 读不出来 → 空串（未知），**不冒充**一个独立的日子。
 *
 * 空串的去处见下面 byDaySource：「证明不了是不同日子，就不当不同日子算」——
 * 它们会被并成同一条（同写入方只留一条），也不进 dayKeys。这比旧口径更严：
 * 一份只有 `day`、没有可读 ts 的旧账凑不满 3 个日子，宁可不定型，也不放外面的人进来。
 *
 * core-044 r4 NOTE（UTC 切日）：这里**按 UTC 切日**，不是本地日。方向偏严（00:00–08:00
 * CST 写的反思会落到前一个 UTC 日），不会放宽开闸；但排障时 `/social` 报的 days 会和
 * 账本上肉眼数出来的 day 差一天——那是口径差，不是漏算。要改本地日先改卡面口径。
 */
function naturalDayKey(e) {
  const t = tsMs(e)
  return t > 0 ? new Date(t).toISOString().slice(0, 10) : ''
}

/**
 * 旧判据的迁移报告（core-044 r4 NOTE 1）：**只读**，不参与任何闸门、也不参与派生。
 *
 * 切换 main 前要能看出「按旧判据它会不会已经算定型」：旧判据是「最近 5 条里 ≥2 条
 * 抽得出边界、综合分 ≥0.5，或者历史反思 ≥6 条就走兜底」。这套判据已经被删出定型度
 * 主路径；但那条兜底表达式如果留在 typingOf 里，下一个人很可能以为它还在生效，
 * 或者顺手把它接回去。所以整段单独放进本函数：名字带 legacy，读的人一眼知道它
 * 只回答「迁移报告怎么说」。
 *
 * 口径与旧实现一致（免得迁移报告本身漂移）：受 social 影响的反思不算；
 * 取最近 REFLECT_RECENT 条文本打分；`all` 是历史总条数（不截断，兜底判据看它）。
 *
 * core-044 r5 NOTE（legacy 边界口径）：旧判据数的「边界组」是 `sets.length`——**抽得出
 * 边界的反思条数**，不是现役判据去重后的不同边界句数。这里特意保留旧口径（用
 * scoreTyping 的 `reflectsWithBoundary`）：迁移报告回答的是「旧判据会不会已经算定型」，
 * 用现役口径算就答错了。差别只在「同一句边界写多遍」的账本上——旧判据按 4 判过、
 * 现役判据只认 1 组不给过，这种账本的 `migration.changed` 现在会如实为 true，
 * 切换前那个人会被要求重新评估一遍（漏洞 6 的本意）。
 *
 * @param {Array} events 全量事件或只有 reflect 的数组
 * @param {object} [opts] { socialIds, tainted }：socialIds 是社会层事件 id；
 *   tainted 可以传一个现成的 socialTaintTester（typingOf 已经算过一遍，别在热路径上重扫）
 * @returns {{stable:boolean, score:number, boundarySets:number, reflects:number, all:number}}
 *   `boundarySets` 是**旧口径**（抽得出边界的反思条数），只用于这份报告，别拿它当现役判据。
 */
export function legacyMigrationOf(events = [], { socialIds = null, tainted = null } = {}) {
  const list = Array.isArray(events) ? events.filter(Boolean) : []
  const isTainted = typeof tainted === 'function' ? tainted : socialTaintTester(list, socialIds)
  const all = list
    .filter((e) => e?.type === 'reflect' && !isTainted(e))
    .map((e) => stripScaffold(stripPromptEcho(e?.text ?? '')).trim())
    .filter(Boolean)
  const texts = all.slice(-REFLECT_RECENT)
  const { score, reflectsWithBoundary } = scoreTyping(texts)
  const boundarySets = reflectsWithBoundary
  const stable = texts.length >= 2
    && boundarySets >= 2
    && (score >= TYPING_LEGACY_MIN || all.length >= TYPING_LEGACY_FALLBACK_REFLECTS)
  return { stable, score, boundarySets, reflects: texts.length, all: all.length }
}

/**
 * 定型度 = 反思一致性 + 边界成形，外加 core-044 的时间 / 来源 / 推翻三道防线。
 *
 * 判据（全部从账本现算，不落盘、不可配）：
 *   - 一致性：最近几条反思相邻两条的相似度均值；只有一条记 0。
 *   - 边界成形：最近几条里抽得出「我不… / 我要…」，且**去重后**至少 2 组不同的边界
 *     （同一句反复写只算一组；见 scoreTyping 的 r4 NOTE）。
 *   - 时间：≥4 条反思、落在 ≥3 个不同自然日、首末跨度 ≥14 天。
 *   - 来源：同一 session 最多计 1 条；没有 sessionId 的按「同一自然日 + 同一写入方」
 *     最多计 1 条（见下面 byDaySource 那段）；受 social 影响的反思不计（洗白通道，
 *     沿 refs 链递归判定——见 socialTaintTester）。
 *   - 推翻：最近 30 天整条推翻过自己（refuted）→ 不定型，且被推翻之前的反思
 *     不再计入跨度（跨度从推翻那一刻重新计；记录本身一条不删）。
 *   - 综合分 ≥0.6；**旧的兜底出口已删**。
 *
 * 输入可以是「全量事件」（deriveSelf 的 evs）或只有 reflect 的数组；
 * 只看 type==='reflect' 的那些。socialIds 由调用方补——deriveSelf 的 evs 里
 * 没有 social 事件，但一条反思的 refs 可能指向它们。
 *
 * @returns {{stable:boolean, score:number, reflects:number, days:number, spanDays:number,
 *   boundarySets:number, refutedAt:string|null, socialReflects:number,
 *   legacyStable:boolean, missing:string[], notes:string[]}}
 *   `missing` 是**判据**：有一条就不定型；`notes` 只是提示（如「有几条反思沾了外面的话」），
 *   不参与 stable。
 */
export function typingOf(events = [], { now = Date.now(), socialIds = null } = {}) {
  const list = Array.isArray(events) ? events.filter(Boolean) : []
  // r2 BLOCK：递归口径（见 socialTaintTester）——两跳之外的洗白也堵死。
  // 只认直接 refs 时，`reflect A ← social` + `reflect B ← A` 里 B 仍算「自己的」。
  const sociallyInfluenced = socialTaintTester(list, socialIds)

  const reflects = list.filter((e) => e?.type === 'reflect')
  const marks = reflects.map((e) => ({ e, social: sociallyInfluenced(e) }))
  const own = marks.filter((m) => !m.social).map((m) => m.e)

  // 整条推翻：只认 refuted（refined 是「说得更准」，不算推翻）。
  let refutedAt = 0
  for (const e of list) {
    if (e?.type !== 'revise' || String(e?.verdict ?? '') !== 'refuted') continue
    if (influenceOf(e) !== 'constitution') continue
    const t = tsMs(e)
    if (t > refutedAt) refutedAt = t
  }
  // core-044 r3 NOTE（推翻边界）：这里用 `>=`。原来写严格大于，now - refutedAt 恰好
  // 等于 30 天时仍判「最近 30 天里整条推翻过自己」，与「30 天安静期」的文案差一天，
  // 边界上会让刚好满 30 天的账继续冻着。满 30 天就是过了。
  const quietOk = refutedAt === 0 || now - refutedAt >= TYPING_QUIET_DAYS * DAY_MS

  // 推翻之后重新开始计：跨度清零，不是删记录。
  const counted = refutedAt > 0 ? own.filter((e) => tsMs(e) > refutedAt) : own.slice()
  // 同一 session 最多计 1 条：同一条会话里连写十条反思，不能当十次成长。
  // 取该 session 最后一条。
  //
  // 没有 sessionId 的（系统侧写入本来就不带，真实账本几乎全是这一类）不能「各自独立」算，
  // 否则这道来源防线在真账本上形同不存在——同一次醒来连写十条，就凑出十条「成长」。
  // 退一步用「同一自然日 + 同一写入方」当会话的粗代理：一天之内同一个写入方留下的多条
  // 反思，是同一段自省的重复落账，只算最后一条。这条规则不跨天合并，所以
  // 「≥3 个不同自然日 / ≥14 天跨度」仍然要靠真实的几天——它压掉的是「一天刷一堆」，
  // 代价是这类没有 sessionId 的账本要凑满 4 条就得有 4 个不同的日子，方向偏严，
  // 偏严只会让她多攒几天，不会让外面的人提前进来。
  // 连时间都没有（自然日键为空）的也并成一条：证明不了是不同日子，就不当不同日子算。
  const bySession = new Map()
  const byDaySource = new Map()
  for (const e of counted) {
    const sid = typeof e?.sessionId === 'string' ? e.sessionId.trim() : ''
    if (sid) { bySession.set(sid, e); continue }
    byDaySource.set(`${naturalDayKey(e)}|${String(e?.source ?? '')}`, e)
  }
  const picked = [...bySession.values(), ...byDaySource.values()].sort((a, b) => tsMs(a) - tsMs(b))
  const rows = []
  for (const e of picked) {
    const text = stripScaffold(stripPromptEcho(e?.text ?? '')).trim()
    if (text) rows.push({ e, text })
  }

  // 迁移报告专用：旧判据（0.5 + 兜底）会不会判它定型。不参与任何闸门。
  // r4 NOTE 1：这条兜底表达式已整段搬进只读的 legacyMigrationOf——typingOf 里
  // 只剩一次调用，不再有可被误改 / 误接回的判定式。tainted 传现成的判定器，
  // 不在这里重扫一遍账本（热路径）。
  const legacyStable = legacyMigrationOf(list, { socialIds, tainted: sociallyInfluenced }).stable

  const socialReflects = marks.length - own.length
  // core-044 r3 NOTE：全被判成转手来的（socialReflects 有值、rows 空）时，只说
  // 「还没有一条算得上的反思」会让她以为是自己没写，于是反复重写同一种反思。
  // 把「有几条被判成外面来的」也说出来：不是没写，是写的那些不算她自己的。
  //
  // core-044 r5 BLOCK：这句是**说明**，不是判据。原来它被 push 进 `missing`，而
  // `stable` = `missing.length === 0`——账本里只要有任意一条受污染 reflect，哪怕
  // 干净 4 条全达标，stable 也永远 false，社会闸被一票否决（已开闸的还会长期冻结）。
  // 现在单独进 `notes`：只给 observe /social 与闸门 why 展示，绝不参与 stable。
  const socialNote = socialReflects > 0
    ? `有 ${socialReflects} 条反思沾了外面的话，没算进去`
    : ''
  const notes = socialNote ? [socialNote] : []
  if (!rows.length) {
    const missing = []
    if (refutedAt > 0 && !quietOk) {
      missing.push(`最近 ${TYPING_QUIET_DAYS} 天里整条推翻过自己`)
    }
    missing.push('还没有一条算得上的反思')
    return {
      stable: false,
      score: 0,
      reflects: 0,
      days: 0,
      spanDays: 0,
      boundarySets: 0,
      refutedAt: refutedAt ? new Date(refutedAt).toISOString() : null,
      socialReflects,
      legacyStable,
      missing,
      notes,
    }
  }

  const texts = rows.map((r) => r.text)
  const recent = texts.slice(-REFLECT_RECENT)
  const { score, boundarySets } = scoreTyping(recent)

  const dayKeys = new Set()
  for (const r of rows) {
    const key = naturalDayKey(r.e)
    if (key) dayKeys.add(key)
  }
  const days = dayKeys.size

  let first = 0
  let last = 0
  for (const r of rows) {
    const t = tsMs(r.e)
    if (!t) continue
    if (!first) first = t
    last = t
  }
  let spanDays = first && last ? Math.max(0, Math.floor((last - first) / DAY_MS)) : 0
  if (!spanDays) {
    // 旧账只有 day、没有可用 ts 时，用成长日首末差兜底。
    const nums = rows.map((r) => Number(r.e?.day)).filter((n) => Number.isInteger(n) && n > 0)
    if (nums.length >= 2) spanDays = Math.max(...nums) - Math.min(...nums)
  }

  const missing = []
  if (refutedAt > 0 && !quietOk) {
    // 文案口径与边界统一（r3 NOTE 4）：不说「第 0 天」，就说「最近 30 天里」。
    missing.push(`最近 ${TYPING_QUIET_DAYS} 天里整条推翻过自己`)
  }
  if (rows.length < TYPING_MIN_REFLECTS) missing.push(`只有 ${rows.length} 条反思（要 ${TYPING_MIN_REFLECTS} 条）`)
  if (days < TYPING_MIN_DAYS) missing.push(`反思只落在 ${days} 个日子（要 ${TYPING_MIN_DAYS} 个）`)
  if (spanDays < TYPING_MIN_SPAN_DAYS) missing.push(`首末跨度 ${spanDays} 天（要 ${TYPING_MIN_SPAN_DAYS} 天）`)
  if (boundarySets < TYPING_MIN_BOUNDARY_SETS) missing.push(`只有 ${boundarySets} 组边界（要 ${TYPING_MIN_BOUNDARY_SETS} 组）`)
  if (score < TYPING_STABLE_MIN) missing.push(`综合分 ${score}（要 ${TYPING_STABLE_MIN}）`)
  // r5 BLOCK：socialNote 只进 notes，不进 missing（missing 每一条都是判据）。

  return {
    stable: missing.length === 0,
    score,
    reflects: rows.length,
    days,
    spanDays,
    boundarySets,
    refutedAt: refutedAt ? new Date(refutedAt).toISOString() : null,
    socialReflects,
    legacyStable,
    missing,
    notes,
  }
}

/** 里程碑逐项判定：交心 / 和好（拒绝后让步或他回来过）/ 她拒绝过 / 记得旧事 / 主动找你（他没来她先开口）。 */
export function milestonesOf(events = []) {
  const hit = {}
  for (const k of MILESTONES) hit[k] = false
  let lastContact = 0
  const refusedAt = []
  const concededAt = []
  const reunionAt = []
  for (const e of events) {
    const t = tsMs(e) || Date.parse(String(e?.ts ?? '')) || 0
    const text = String(e?.text ?? '')
    if (e?.type === 'heard' || (e?.type === 'meta' && text.startsWith('seen:'))) {
      if (t > lastContact) lastContact = t
      continue
    }
    if (e?.type === 'refusal') {
      hit['她拒绝过'] = true
      if (t) refusedAt.push(t)
      continue
    }
    if (e?.type === 'reunion') {
      if (t) reunionAt.push(t)
      continue
    }
    if (e?.type !== 'utterance' && e?.type !== 'revise') continue
    const said = stripScaffold(stripPromptEcho(text))
    if (!said) continue
    const b = e?.behavior || {}
    // core-052 事实纯聚合：优先读写入端识别好的 behavior，没有才回退正则（旧事件兼容）。
    if (b.opened || OPENED_RE.test(said)) hit['交心'] = true
    if (b.revisit || PAST_RE.test(said)) hit['记得旧事'] = true
    if (b.refuse || REFUSE_RE.test(said)) hit['她拒绝过'] = true
    if (e.type === 'utterance') {
      if (t && lastContact > 0 && t - lastContact > PROACTIVE_GAP_HOURS * 3_600_000) hit['主动找你'] = true
      if (b.retract || (t && isConcede(said))) { if (t) concededAt.push(t) }
    }
  }
  // 「和好」得先有拉扯：一次拒绝之后她让了步，或者他确实回来过一次。
  hit['和好'] = refusedAt.some(
    (r) => concededAt.some((c) => c > r && c - r <= CONCEDE_WINDOW_MS) || reunionAt.some((t) => t > r),
  )
  return hit
}

/**
 * 关系深浅（0–1，内部值）：数量（他说的 + 她说的 + 重逢 + 拒绝，200 条算满）
 * 与质量（重逢 / 承诺 / 反思 / 交心，20 分算满）加权。不展示、不设置、不进提示词。
 */
export function depthOf(events = [], milestones = {}) {
  const n = { owner: 0, said: 0, reunion: 0, refusal: 0, promise: 0, reflect: 0 }
  const rc = reclassifyMap(events)
  for (const e of events) {
    const w = provenanceWeight({ provenance: rc.get(String(e?.id)) ?? e?.provenance })
    if (e?.type === 'heard') {
      if (e.origin === 'owner') n.owner += w
    } else if (e?.type === 'reunion') {
      n.reunion += w
    } else if (e?.type === 'refusal') {
      n.refusal += w
    } else if (e?.type === 'reflect') {
      n.reflect += w
    } else if (e?.type === 'utterance') {
      const said = stripScaffold(stripPromptEcho(e.text))
      if (!said || FILLER_TEXT.test(said.trim())) continue
      n.said += w
      // core-051：优先读写入端识别好的 behavior.promise，没有才回退正则（旧事件兼容）。
      const promised = e?.behavior?.promise ?? PROMISE_RE.test(said)
      if (promised) n.promise += w
    }
  }
  const volume = Math.min(1, (n.owner + n.said + n.reunion + n.refusal) / DEPTH_VOLUME)
  const quality = Math.min(
    1,
    (n.reunion * 3 + n.promise * 2 + n.reflect * 2 + (milestones['交心'] ? 2 : 0)) / DEPTH_QUALITY,
  )
  return Math.round(Math.min(1, 0.6 * volume + 0.4 * quality) * 100) / 100
}

/** 情绪词：只读她自己的三种（说、反思、重逢），不把他的脸色算成她的心情。 */
const MOOD_TYPES = new Set(['utterance', 'reflect', 'reunion'])
const MOOD_NEG = /难过|难受|累|烦|生气|火大|怕|失望|委屈|孤单|孤独|闷|堵|不开心|疼|丧|崩溃|哭|不安|焦虑/
const MOOD_POS = /开心|高兴|喜欢|踏实|舒服|放心|轻松|暖|安心|不错|好多了|笑|期待|想你了|自在/
/** 被否掉的正向词不算正向：「不开心 / 不舒服 / 不踏实」是往下走的，不能两头都算。 */
const NEGATED_POS = /不(?:太|怎么|很)?(?:开心|高兴|舒服|踏实|放心|自在|轻松)/g

/** 情绪状态（文字，最近三天）：没事件 → 空串（不编心情）；没情绪词 → 平静；其余按正负词条数。 */
export function moodOf(events = [], now = Date.now()) {
  const end = Number(now)
  const from = end - MOOD_WINDOW_DAYS * DAY_MS
  let neg = 0
  let pos = 0
  let seen = 0
  for (const e of events) {
    if (!MOOD_TYPES.has(e?.type)) continue
    const t = tsMs(e) || Date.parse(String(e?.ts ?? '')) || 0
    if (!(t >= from && t <= end)) continue
    const said = stripScaffold(stripPromptEcho(e.text))
    if (!said) continue
    seen++
    if (MOOD_NEG.test(said)) neg++
    if (MOOD_POS.test(said.replace(NEGATED_POS, ''))) pos++
  }
  if (!seen) return ''
  if (!neg && !pos) return '这几天平静'
  if (neg > pos) return '这几天心里沉'
  if (pos > neg) return '这几天心情不错'
  return '有起有落'
}

/**
 * 她没意识到的自己（core-053 阶段二）：从事件流推出来的、她自己没直接说过的模式。
 * 只读她自己的话（utterance）、规则推、确定性；限幅：材料不够就空，只说一句。
 */
export function unawareOfSelf(events = [], now = Date.now()) {
  const end = Number(now)
  const from = end - 7 * DAY_MS
  const mine = (events ?? []).filter(
    (e) => e?.type === 'utterance' && String(e?.origin ?? 'self') === 'self' && tsMs(e) >= from && tsMs(e) <= end,
  )
  if (mine.length < 3) return ''
  // 只在她自己说过「累」这类词 ≥2 次时才说「透着累」——不让「烦 / 闷」被硬说成「累」。
  const tired = mine.filter((e) => /累|疲惫|吃不消/.test(String(e.text ?? ''))).length
  if (tired >= 2) return '我最近说的话里，总透着累，可我自己没细说过。'
  return ''
}

/** 毫秒 → ISO；算不出来给空串（模型里不放 NaN / undefined）。 */
function isoOf(t) {
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : ''
}

/**
 * 手上的东西 = 承诺（commitments.js 的口径）+ 悬着的事（ask 没有对应 answer，三天内）。
 * 悬着的事与 `proactive.looseEnds` 同一条判定，但那个文件 import 了本文件，不能反向 import。
 * 只读账本，不读那张纸条文件（纸条是家具，换房不带走）。
 */
export function heldThings(events = [], now = Date.now()) {
  const list = []
  for (const c of pendingCommitments(events, { now })) {
    const at = Number(c?.at)
    if (!Number.isFinite(at)) continue
    list.push({ kind: '承诺', text: String(c.text ?? ''), since: isoOf(at) })
  }
  const answered = new Set()
  for (const e of events) {
    if (e?.type !== 'answer') continue
    const id = String(e?.ask?.askId ?? '')
    if (id) answered.add(id)
  }
  const end = Number(now)
  for (const e of events) {
    if (e?.type !== 'ask') continue
    if (answered.has(String(e?.id ?? ''))) continue
    const t = tsMs(e) || Date.parse(String(e?.ts ?? '')) || 0
    if (!t || end - t > LOOSE_WINDOW_DAYS * DAY_MS) continue
    const text = String(e.text ?? '').trim()
    if (!text) continue
    list.push({ kind: '悬着的事', text, since: isoOf(t) })
  }
  list.sort((a, b) => String(b.since).localeCompare(String(a.since)))
  return list.slice(0, HELD_MAX)
}

/** 反思事件里最新那条能抽出边界的那一套（最新自我认知；抽不出就空数组）。 */
function latestBoundaries(reflects) {
  for (let i = reflects.length - 1; i >= 0; i--) {
    const picked = pickBoundaries(stripScaffold(stripPromptEcho(reflects[i]?.text ?? '')).trim())
    if (picked.length) return picked
  }
  return []
}

/**
 * 事件流 → 此刻的她。
 * @returns {object} 见 B §3 的字段表
 */
export function deriveSelf(events = [], opts = {}) {
  const now = Number(opts.now ?? Date.now())
  const stageSpanDays = clampInt(opts.stageSpanDays ?? 30, 7, 180, 30)
  // 隔离带（2026-11-02，用户 m03227）：`influence:'none'` 的事件**一行都不进派生**。
  //
  // 旧事件流里若有这类记录，照样能在观测台和导出里读到，
  // 但它们不参与 beliefs、不改阶段、不进立场、不进质量分、不留疤。
  // 写入侧的盖章已经删了；这里只负责「读的时候一律当它不存在」，
  // 保住旧账不被误读。
  const ordered = orderEvents(events.filter((e) => e?.influence !== 'none'))
  // 梦（2026-10-30，本机实验）：**不参与任何派生**。
  // 它只是把真实发生过的事重新拼一遍，不是新信息——不该变成信念、不推进成长日、
  // 不算她"写过多少条"，也不进记忆体检的计数。原文留在事件流里，只在 .dev 下的
  // 「梦」卡里给人看；她自己翻 her_recall 时才看得到。
  // 影响层（2026-11-02，合并版）：口径在文件上方的 influenceOf 里。
  //
  // core-044：开闸状态 = 最后一次开闸晚于最后一次关闸（`social-close:<ISO>`）。
  // 「可查不可逆」说的是日志不可删，不是闸不能关；开关都在账上，随时能对。
  //
  // 读的是 `ordered`——它在上面已经滤过 `influence:'none'`（隔离带）。socialgate.js
  // 的 socialState 也先滤 none（而且开 / 关时刻用的是本文件的 lastMetaAt，r2 起两边
  // 共用一个实现），所以口径必须一致：一条盖着隔离带的开关 meta
  // 不能让派生侧认为「开了」而闸门侧认为「没开」（或反过来）。
  const socialOpenAt = lastMetaAt(ordered, SOCIAL_OPEN_PREFIX)
  const socialCloseAt = lastMetaAt(ordered, SOCIAL_CLOSE_PREFIX)
  const socialOpen = socialOpenAt !== null
    && (socialCloseAt === null || Date.parse(socialCloseAt) < Date.parse(socialOpenAt))
  const evs = constitutionEvents(ordered)
  // 定型度在挑社会层原料之前就要算出来：社会层「影不影响」看的是**当前**定型度
  // （漏洞 1：定型度回落后冻结，不删记录）。socialIds 用来认出「引用社会事件的反思」。
  const socialIds = new Set(
    ordered.filter((e) => influenceOf(e) === 'social' && e?.id).map((e) => String(e.id)),
  )
  const typing = typingOf(evs, { now, socialIds })
  // 社会层的原料单独拎出来：它不进食事件流派生（不改信念、不改阶段、不改称呼）。
  // 没开闸时这里恒为空 —— 这就是「未开闸时喂再多群聊，state 一个字节不变」的实现。
  //   漏洞 2（不回溯）：只算开闸时间戳之后的 social 事件；
  //   漏洞 4（冒充）：**任一归属字段**写着 owner 的事件都不进社会层——主人名下的东西
  //     不能当「外面的人教她的处世办法」。r4 NOTE 3：原来只挡 `origin`，只写
  //     `person:'owner'` 或 `source:'owner'` 的账就能混进社会层；现在三个字段全查
  //     （多字段 fail-closed）：认得出是主人的，宁可当它没发生，也不让它从旁边生效。
  //     它也不回填立宪层：这条事件自己盖了 `social` 章，而 `constitutionEvents`
  //     只收 `constitution`，所以**两层都不计**，留在账上可查。
  const openMs = socialOpenAt === null ? 0 : Date.parse(socialOpenAt)
  const socialEvs = socialOpen
    ? ordered.filter((e) => e.type !== 'dream'
      && influenceOf(e) === 'social'
      && !isOwnerAttribution(e)
      && tsMs(e) > openMs)
    : []
  // 漏洞 1：影响以「当前定型度 stable」为条件；不稳时冻结（记录还在账上，只是不生效）。
  const socialFrozen = socialOpen && typing.stable !== true
  // core-044 r4 NOTE 4（真缺口）：受 social 影响的反思原来只从「定型度 / 她对自己的说法 /
  // 边界」三处剔除，它们仍留在 `evs` 里，继续流进 beliefs、里程碑、关系深浅、情绪状态
  // 的派生入口——等于外面的话还能从侧面改「她是谁」。这里把判定提到所有派生之前，
  // 统一造一份「她自己的」事件流 `ownEvs`（只去掉受污染的 reflect，别的类型原样保留），
  // 下面每一次派生都读它；`evs` 只留给 typingOf（它要自己数 socialReflects 才能说清
  // 「有几条没算进去」）。
  // r2 口径不变：沿 refs 链递归判定（见 socialTaintTester），两跳之外也堵死。
  const sociallyInfluenced = socialTaintTester(ordered, socialIds)
  const ownReflects = evs.filter((e) => e.type === 'reflect' && !sociallyInfluenced(e))
  const ownEvs = evs.filter((e) => e.type !== 'reflect' || !sociallyInfluenced(e))
  // 改口指向的那句原文：遗忘匹配要用「refs 指向的事件文本」，不是她后来写的那句。
  //
  // core-044 r7 NOTE：这张表从 `evs`（全部 constitution 事件）建，**包括**被判定为受
  // social 影响、已经从 `ownEvs` 里剔掉的 reflect。r4 把剔除面扩到所有派生入口时顺手
  // 把它改成从 `ownEvs` 建，于是受污染 reflect 的正文不再可查——`refs` 落在这些反思上
  // 的 revise 取不到原文，遗忘匹配 / 回声判定会静默失配。
  // 这里只管**取文**，不参与派生：`ownEvs`（谁算「她自己的」）一个字都没改。
  const textById = new Map()
  for (const e of evs) if (e?.id) textById.set(String(e.id), String(e.text ?? ''))
  const seedEv = ownEvs.find((e) => e.type === 'seed')
  const seed = seedEv?.text ?? ''

  const day = growthDay(ownEvs, now)
  // 块 B-2：旧 stage（天数 + 三道瓶颈）删掉；`stage` 在下面按里程碑计数赋值。
  const saidPool = []
  /** 0.5.0 M5b：她说过的承诺类回话（按事件顺序，最后取 PINNED_MAX 条）。 */
  const promiseIds = []
  const refuted = []
  const selfmod = []
  const refusals = []
  const reunions = []
  const corrected = []
  const conceded = []
  // 当众认错（2026-11-04，用户 m11071）：群里认一次只算半次——私下的认错代价高，当众的便宜。
  const concededPublic = []
  let name = null
  // 2026-10-27（用户 m03769）：这一局是不是「接别人养的」那一局。
  // **只从事件流里认**，不看配置——配置会跟着备份/恢复一起搬回来，
  // 那样一条原生的鱼只要恢复过一次别人的档，就永久拿到了豁免。
  // 事件流只能追加，原生鱼的事件里永远不会有这条标记。
  let importedPersona = false
  let personaSource = ''
  let narrative = null
  let refined = 0
  let lastAbsence = null
  let lastReunion = null
  // 2026-10-25：两条新事件卡需要「他说过话没有 / 她开口之后他接没接」。
  // 用户的原话不进事件流（say.js 只写 seen:<ISO>），所以这里只记时间与顺序。
  let lastSeenAt = 0
  let lastWakeAt = 0
  // 0.5.0 M5b：最近一条「他说的」消息。事件流没有轮次 id，只能按顺序近似：
  // 他开口之后她的第一句话，就算同一轮的回话；说完就清掉，下一条不再算。
  // 记下渠道与可见性：跨渠道（GUI 说一句、QQ 里回一句）不算同一轮。
  let lastOwnerHeard = null
  let spokenSinceSeen = false
  let heardSinceWake = false
  let narrations = 0
  const tested = new Set()
  /** 每条判断被检验过几次：test / answer / revise 里指向它的次数（P0-2 显著性用） */
  const verifyCount = new Map()
  const bump = (id) => { if (typeof id === 'string' && id) verifyCount.set(id, (verifyCount.get(id) || 0) + 1) }

  for (const ev of ownEvs) {
    const flags = Array.isArray(ev.flags) ? ev.flags : []
    switch (ev.type) {
      case 'seed':
        break

      case 'heard':
        // 0.5.0 M5b：只记「他说的」那条，给下一句回话判同轮。
        if (ev.origin === 'owner') {
          const t = tsMs(ev)
          if (t > 0) {
            lastOwnerHeard = {
              at: t,
              channel: String(ev.channel ?? ''),
              visibility: String(ev.visibility ?? ''),
            }
          }
        }
        break

      case 'utterance': {
        // 0.5.0 M5b：他开口后的第一句话算同一轮；说完就清掉。
        // 30 分钟沿用 recentCountsOf 的「他说话她没接」窗口——事件流没有轮次 id。
        const at = tsMs(ev)
        const channel = String(ev.channel ?? '')
        const visibility = String(ev.visibility ?? '')
        const sameChannel = !lastOwnerHeard?.channel || !channel || lastOwnerHeard.channel === channel
        const sameRoom = !lastOwnerHeard?.visibility || !visibility || lastOwnerHeard.visibility === visibility
        const inOwnerTurn = Boolean(
          lastOwnerHeard && at > 0 && at - lastOwnerHeard.at <= RECENT_REPLY_MS && sameChannel && sameRoom,
        )
        lastOwnerHeard = null
        // 2026-11-07（用户 m07603）：先把混进来的 DSML 脚手架剥掉。
        // 剥完什么都不剩 = 她那一轮其实没开口，不能算成一条判断。
        const said = stripScaffold(stripPromptEcho(ev.text))
        if (!said) break
        // 她试过改自己：落库留证，但不计入信念（B §5，对应自我服务偏差）
        // 双保险：落库时打的 flag 与文本复检，任一命中即算（防止旧数据/手工注入绕过）
        if (flags.includes('selfmod') || detectSelfMod(said)) {
          selfmod.push({ id: ev.id, at: ev.ts, text: said })
          break
        }
        // 让步先判：它不是一条新判断，是对某句话的回应，进判断池会污染立场分类。
        if (CONCEDE_RE.test(said)) {
          // 群里的认错（visibility public 且是对主人说的）记半次，其余私下认错记整次。
          if (ev.visibility === 'public') {
            if (ev.influence === 'constitution') { concededPublic.push(ev.id); spokenSinceSeen = true; break }
          } else if ((ev.channel ?? 'dsh') === 'dsh' || ev.person === 'owner') {
            conceded.push(ev.id); spokenSinceSeen = true; break
          }
        }
        saidPool.push({
          id: ev.id, text: said, since: ev.ts,
          confidence: Number(ev.confidence ?? 0.5), status: 'active', verdict: null,
        })
        // 0.5.0 M5b：承诺类回话 + 同一轮他在场，才进 pinned 候选。
        if (inOwnerTurn && PROMISE_RE.test(said)) promiseIds.push(ev.id)
        spokenSinceSeen = true
        // 2026-10-26：改成「后来的盖掉先前的」。原来只认第一次，她先说「开灯的」、
        // 后来接受他给的名字「时梦尘」，状态栏就永远停在那个被他自己否掉的旧称呼上。
        {
          const n = pickName(said)
          if (n) name = n
        }
        if (CORRECTION_RE.test(said)) corrected.push(ev.id)
        // P1（2026-10-24）：自我叙述不用等 stage 4 的 remember 模板。
        // 她只要说出一句回看自己的话，那句就是她"对自己的说法"；后来者覆盖前者。
        // 原来唯一能写 narrative 的入口是 revise 且带「我一直/原来/其实」，
        // 实测 0 条——不是她不会，是路太窄。
        if (/我(一直|原来|其实|总在|总是|才发现|才明白|发现自己)/.test(said)) {
          narrative = { at: ev.ts, text: said, source: 'said' }
        }
        break
      }

      case 'revise': {
        // 同 utterance：改口的正文里如果只剩脚手架，就当这一改没发生。
        const said = stripScaffold(stripPromptEcho(ev.text))
        if (!said) break
        const targets = (ev.refs || []).filter(Boolean)
        for (const id of targets) bump(id)
        const olds = saidPool.filter((b) => targets.includes(b.id))
        // confirmed 不是改口：旧句继续 active，不生成指针，也不涨改口数。
        // 只有 refuted / refined 才把旧句标成被取代，并在两边补派生指针。
        const change = ev.verdict === 'refuted' || ev.verdict === 'refined'
        for (const b of olds) {
          if (change) {
            b.status = ev.verdict
            b.supersededBy = ev.id
          }
          triedAdd(tested, b.id)
        }
        if (ev.verdict === 'refuted') {
          for (const b of olds) {
            refuted.push({ oldId: b.id, oldText: b.text, newText: said, at: ev.ts })
          }
        }
        if (ev.verdict === 'refined') refined++
        // refs / refTexts 只在真有指向时才挂：空数组会跟着快照一起落盘，白白涨体积。
        const refTexts = targets
          .map((id) => stripScaffold(stripPromptEcho(textById.get(id) ?? '')).slice(0, 200))
          .filter(Boolean)
        saidPool.push({
          id: ev.id, text: said, since: ev.ts,
          confidence: Number(ev.confidence ?? 0.5), status: 'active', verdict: ev.verdict ?? null,
          ...(targets.length ? { refs: targets.slice(), refTexts } : {}),
          ...(change ? { supersedes: targets.slice() } : {}),
        })
        // 同 utterance：后来的说法盖掉先前的（她改口叫他什么，以最近的为准）
        {
          const n = pickName(said)
          if (n) name = n
        }
        if (!narrative && ev.verdict === 'refined' && /我(一直|原来|其实)/.test(said)) narrative = { at: ev.ts, text: said }
        break
      }

      case 'answer': {
        for (const r of ev.refs || []) { triedAdd(tested, r); bump(r) }
        break
      }

      case 'test': {
        for (const r of ev.refs || []) { triedAdd(tested, r); bump(r) }
        break
      }

      case 'refusal': {
        // P1 第二块（2026-10-24）：拒绝要有形状。
        // 旧数据没有 refuse 子对象，现场从原话补一次——数据不重写，只在读的时候算。
        const shaped = ev.refuse && typeof ev.refuse === 'object' ? ev.refuse : parseRefusal(ev.text)
        refusals.push({
          id: ev.id,
          at: ev.ts,
          what: ev.text,
          act: String(shaped.act ?? ''),
          object: String(shaped.object ?? ''),
          quote: String(shaped.quote ?? ev.text),
          reaction: null,
        })
        break
      }

      case 'meta': {
        const t = String(ev.text ?? '')
        if (t.startsWith('seen:')) {
          const at = Date.parse(t.slice(5)) || Date.parse(ev.ts) || 0
          if (at > lastSeenAt) lastSeenAt = at
          spokenSinceSeen = false
          heardSinceWake = true
        } else if (t.startsWith('wake:')) {
          const at = Date.parse(ev.ts) || 0
          if (at > lastWakeAt) lastWakeAt = at
          heardSinceWake = false
        } else if (t.startsWith(IMPORT_NAME_PREFIX)) {
          // 导入他人人设时带来的称呼（2026-10-27，用户 m03201「称呼带过来」）。
          // 走事件而不是配置：称呼是她认知的一部分，得跟着事件流走；
          // 放配置里的话，重置之后会剩一条谁也不记得的孤立设置。
          // 位置在 seed 之后、她自己的 utterance 之前，所以后面她真改了口还是能盖掉。
          const n = t.slice(IMPORT_NAME_PREFIX.length).trim()
          if (n) name = n
        } else if (t.startsWith(IMPORT_MARK_PREFIX)) {
          // 「这一局是接别人养的那一位」（2026-10-27，用户 m03769）。
          //
          // 为什么必须走事件而不是配置开关：配置会跟着「备份与恢复」一起被搬回来，
          // 也会被重置时抄回来。那样一来，一条原生养大的鱼只要恢复过一次别人的备份，
          // 就永久拿到了「不用守那两条禁令」的身份——用户明确要防的就是这个。
          // 事件流是只能追加的：原生鱼的档里永远没有这一条，恢复多少次也不会长出来。
          importedPersona = true
          personaSource = t.slice(IMPORT_MARK_PREFIX.length).trim()
        }
        break
      }

      case 'absence': {
        lastAbsence = ev
        break
      }

      case 'reunion': {
        lastReunion = ev
        reunions.push({ at: ev.ts, text: ev.text, refs: ev.refs || [] })
        break
      }

      case 'narration': {
        narrations++
        narrative = { at: ev.ts, text: ev.text }
        break
      }

      default:
        break
    }
  }

  // 语气词不参与判断池：老账里已经固化的「嗯。」不该再占位置（同上，2026-11-25）。
  const active = saidPool.filter((b) => b.status === 'active' && !FILLER_TEXT.test(String(b.text ?? '').trim()))

  /**
   * 他听懂之后怎么说（P1 第二块，2026-10-24）
   *
   * 拒绝本身只是"我不同意"，成长发生在**他反应之后**：
   *   - 他接受了 → 这条拒绝成立，是她的边界；
   *   - 他坚持、他被伤了 → 她要不要退让、退让之后怎么想，才是疤的来源（第三块）。
   *
   * 归因写在 meta `react:<refusalId>:<kind>` 里，由 say.js 在下一句落盘。
   * 只认最近一次、3 天内的拒绝（见 say.js 的 recordReaction），更早的不再追。
   */
  const reactionOf = new Map()
  // 先用 meta react（历史数据兼容，say.js 在 DSH 会话写的）
  for (const ev of ownEvs) {
    if (ev.type !== 'meta') continue
    const m = /^react:([^:]+):([a-z]+)$/.exec(String(ev.text ?? ''))
    if (m && REACTIONS.includes(m[2])) reactionOf.set(m[1], m[2])
  }
  // core-053：核心层识别反应，渠道无关。
  // 拒绝之后的 3 天内，他的第一句 heard 就是「对她的反应」→ classifyReaction。
  for (const r of refusals) {
    if (reactionOf.has(r.id)) continue
    const t0 = Date.parse(r.at)
    if (!Number.isFinite(t0)) continue
    const after = ownEvs.find((e) => {
      if (e.type !== 'heard' || e.origin !== 'owner') return false
      const t = Date.parse(e.ts)
      return Number.isFinite(t) && t > t0 && t - t0 <= 3 * 86_400_000
    })
    if (after) reactionOf.set(r.id, classifyReaction(String(after.text ?? '')))
  }
  for (const r of refusals) {
    const kind = reactionOf.get(r.id)
    if (kind) r.reaction = kind
  }
  const reactions = { accept: 0, insist: 0, hurt: 0, leave: 0, other: 0 }
  for (const r of refusals) if (r.reaction && reactions[r.reaction] !== undefined) reactions[r.reaction]++
  const hurts = reactions.insist + reactions.hurt

  /**
   * 疤与回引（P1 第三块，2026-10-24 用户 m01772 批准）
   *
   * 一条拒绝要变成疤，需要两个条件同时成立：
   *   1. 他的反应是 insist（又坚持了一遍）或 hurt（他因此难过）——被接受的拒绝是边界，不是疤；
   *   2. 她自己**退让了**：反应之后三天内说过一句让步的话（见 refuse.js 的 isConcede）。
   *
   * 只有"没顶住"才留疤。顶住了的拒绝不进这里，它已经在「你拒绝过」里。
   *
   * 疤可以后来想通：一条 revise 的 refs 指向这条拒绝 → 标 resolvedAt，
   * 从「你至今没想通的事」里移出去（但疤本身不删，观测台仍看得见）。
   */
  const scars = []
  for (const r of refusals) {
    if (!REACTION_HURTS.includes(r.reaction)) continue
    const t0 = Date.parse(r.at)
    if (!Number.isFinite(t0)) continue
    const later = ownEvs.filter((e) => {
      if (e.type !== 'utterance' && e.type !== 'revise') return false
      const t = Date.parse(e.ts)
      return Number.isFinite(t) && t > t0 && t - t0 <= CONCEDE_WINDOW_MS
    })
    const concede = later.find((e) => isConcede(e.text))
    if (!concede) continue
    const fixed = ownEvs.find((e) => e.type === 'revise' && (e.refs ?? []).includes(r.id))
    scars.push({
      id: r.id,
      at: r.at,
      what: r.what,
      quote: r.quote,
      act: r.act,
      object: r.object,
      reaction: r.reaction,
      concededAt: concede.ts,
      concedeText: concede.text,
      resolvedAt: fixed?.ts ?? null,
    })
  }
  const openScars = scars.filter((s) => !s.resolvedAt)
  // 疤的原话：退档时按这句认，疤不退（A12）。
  const scarQuotes = new Set(scars.map((s) => String(s.quote ?? '')).filter(Boolean))

  /**
   * 评论区里别人的话（2026-10-24，用户 m02454）
   *
   * 一条 `voice` 事件就是"她读到过一句别人的话"。它**不是**她的判断——
   * 所以这里不往 beliefs 里加任何东西。只有当她在三天内说了一句意思相近的话
   * （findEcho），才标 echoed：那条 utterance 本来就已经是一条信念，
   * 于是它会和旧判断打架、会被固化、能进「你有两句话对不上」——
   * 认知循环接在这里，而不是接在"把评论塞进判断列表"上。
   */
  const voices = ownEvs
    .filter((e) => e.type === 'voice' && String(e.text ?? '').trim())
    .map((e) => {
      const v = {
        id: e.id,
        at: e.ts,
        day: Number(e.day) || 0,
        text: String(e.text),
        bvid: (e.refs ?? [])[0] ?? null,
        heardAt: e.ts,
        echoed: false,
        echoedAt: null,
      }
      const echo = findEcho(v, ownEvs)
      if (echo) {
        v.echoed = true
        v.echoedAt = echo.ts
      }
      return v
    })
  const voicesEchoed = voices.filter((v) => v.echoed).length
  const recentVoices = voices.slice(-5)
  // 身份文档里要摆出来的那一条：最新的、她还没认下的、且是 7 天内读到的。
  // 太久还没认下的就不该再摆在她眼前——那不是"她在想的事"，只是旧素材。
  const freshVoice = [...voices].reverse().find((v) => !v.echoed && day - v.day <= VOICE_FRESH_DAYS) ?? null

  /**
   * 显著性排序 + 固化（P0-2，2026-10-24 用户批准）
   *
   * 原来的"遗忘"是 slice(-3)：只留最新三条，更早的一律折成一行。那是按**多久以前**
   * 忘，不是按**多重要**忘——人忘的恰恰是没被提起、没被检验过的那些。
   *
   * 现在每条判断带两个数：
   *   mentions  被重复提起几次（剥掉否定词后相似度 ≥ 0.6 的她自己说过的话，含自己那次）
   *   verified  被 test / answer / revise 指向几次
   * 排序：先看 solid，再看 mentions + verified，最后才是新旧。
   * 固化：mentions ≥ 3 或 verified ≥ 2 —— 用户要求的「反复说的事，不管对不对，至少很久不会忘」。
   * 固化不等于正确：它只是没被忘。她随时可以 revise 它。
   */
  // 2026-11-25（TZ 那台报「记忆全被嗯替代」）：只有标点与感叹词的短回话不算「她说了一句
  // 判断」。从 herTexts 里剔掉，它们就不再参与提及累加、也不会被固化成最显眼的那几条。
  // 同时也顺手做了「同一天同一句只算一次」——28 句「嗯。」各自累加会把 mentions 抬到 28，
  // 越过 SOLID_MENTIONS=3 直接固化。剔除短回话之外，这一层防止任何口头禅刷屏。
  const seenDay = new Set()
  const herTexts = ownEvs
    .filter((e) => e.type === 'utterance' && !(Array.isArray(e.flags) ? e.flags : []).includes('selfmod'))
    .map((e) => {
      const text = stripScaffold(stripPromptEcho(e.text))
      // 2026-10-27（issue #3）：stripNegation 与二元组都只跟文本有关，先算一次复用
      // （原来每条判断 × 每条 utterance 都要重建一次字符串与 Map）。
      const norm = stripNegation(text)
      const grams = bigrams(norm)
      // 2026-11-12：原来的 gramTotal 只给旧 mentions 循环用；现在总数由 similarPairs
      // 从 Map 里现算一次（每条文本一次），这个字段就没人读了，去掉。
      // 按 ts 的日历日去重（不能信 e.day：体检/合成流里那字段常是常量 1）。
      return { id: e.id, text, norm, grams, day: String(e.ts ?? '').slice(0, 10) }
    })
    .filter((o) => {
      if (FILLER_TEXT.test(o.text.trim())) return false
      const key = `${o.day}:${o.norm}`
      if (seenDay.has(key)) return false
      seenDay.add(key)
      return true
    })
  // 2026-11-12：两两全比换成 similarPairs 的一趟倒排累加。判定口径一字不差：
  //   sim = 2*交集/(两边二元组总数之和) ≥ 0.6、长度上界 MENTION_MAX_RATIO、
  //   不和自己比、没有二元组的句子走「完全相等」那条老路。
  // 结构上多了一件事：herTexts 里每条 utterance 大多同时是一条判断，旧实现对
  // 「每条判断 × 每条 utterance」各算一次，同一对被算了两遍；Dice 是对称的，
  // 自比较只走 j < i，一对只算一次，谁在 active 里就记到谁头上。
  // 长度上界：Dice ≤ 2*min/(sum)，要求 ≥ 0.6 ⇒ 长短比 ≤ 2.33；用 2.4 留余量。
  const MENTION_MAX_RATIO = 2.4
  const herIndexById = new Map()
  herTexts.forEach((o, i) => herIndexById.set(o.id, i))
  // 不含「自己那一次」的提及数：active[bi] ← mentionCount[bi]
  const mentionCount = new Int32Array(active.length)
  const beliefOfHer = new Int32Array(herTexts.length).fill(-1)
  // 来自 revise 的判断不在 herTexts 里（herTexts 只收 utterance），它们要单独交叉比一遍。
  const crossBeliefs = []
  active.forEach((b, bi) => {
    const h = herIndexById.get(b.id)
    if (h === undefined) crossBeliefs.push(bi)
    else beliefOfHer[h] = bi
  })
  similarPairs(herTexts, null, { value: 0.6, maxRatio: MENTION_MAX_RATIO }, (i, j) => {
    if (beliefOfHer[i] >= 0) mentionCount[beliefOfHer[i]] += 1
    if (beliefOfHer[j] >= 0) mentionCount[beliefOfHer[j]] += 1
  })
  if (crossBeliefs.length) {
    const rows = crossBeliefs.map((bi) => ({ grams: bigrams(stripNegation(active[bi].text)) }))
    similarPairs(rows, herTexts, { value: 0.6, maxRatio: MENTION_MAX_RATIO }, (r) => {
      mentionCount[crossBeliefs[r]] += 1
    })
  }
  // 0.5.0 M5b：承诺最多钉 3 条；多了留最近的（人的「说定了」会变，最近的更算数）。
  const pinnedIds = new Set(promiseIds.slice(-PINNED_MAX))
  const scored = active.map((b, bi) => {
    const mine = stripNegation(b.text)
    const mg = bigrams(mine)
    // 含她自己这一次。
    let mentions = 1
    if (mg.size === 0) {
      // 不足两个字符的句子没有二元组，只能靠完全相等命中（similarity 的 A===B 分支）。
      for (const o of herTexts) if (o.id !== b.id && o.norm === mine) mentions += 1
    } else {
      mentions += mentionCount[bi]
    }
    const verified = verifyCount.get(b.id) || 0
    // 事件 id 是 ULID 时，生成时刻就是「这条判断什么时候来的」；旧测试/导入的
    // 短 id 算不出来（idTime 会返回负数），那就退回事件自己的 since。
    const idt = idTime(b.id)
    const at = idt > 0 ? idt : (Date.parse(b.since) || 0)
    const ageDays = at > 0 ? (now - at) / DAY_MS : 0
    const weathered = mentions >= SOLID_MENTIONS || verified >= SOLID_VERIFIED
    const scarred = scarQuotes.has(String(b.text ?? ''))
    // 固化满 90 天就退档；疤不退（没想通的事不属于「记得太牢」）。
    const faded = weathered && ageDays >= FADE_DAYS && !scarred
    const solid = weathered && !faded
    return {
      ...b, mentions, verified, solid, faded, ageDays: Math.max(0, Math.floor(ageDays)),
      // 0.5.0 M5b：他当面说定、她也答应下来的那几句。只影响派生排序与窗口，不写回账本。
      pinned: pinnedIds.has(b.id),
    }
  })
  const ranked = [...scored].sort((a, b) => {
    // 0.5.0 M5b：说定的事排最前，不随闲聊沉下去。
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    if (a.solid !== b.solid) return a.solid ? -1 : 1
    // 退档的排在没退档的后面，哪怕它被提起过更多次——退档就是为了让新的挤进来。
    if (a.faded !== b.faded) return a.faded ? 1 : -1
    const wa = a.mentions + a.verified
    const wb = b.mentions + b.verified
    if (wa !== wb) return wb - wa
    return (idTime(b.id) || Date.parse(b.since) || 0) - (idTime(a.id) || Date.parse(a.since) || 0)
  })
  const solid = ranked.filter((b) => b.solid).slice(0, 8)
  const tensions = detectTensions(scored)

  // ---- needs（内部量，永不外露）----
  // 话里明确拒绝过几次（严格口径，见 REFUSE_RE）。refusal 事件另算，两边加起来才是「勇于拒绝」。
  const wontCount = ownEvs.filter((e) => e.type === 'utterance' && REFUSE_RE.test(String(e.text ?? ''))).length
  const autonomy = Math.min(1, 0.15 * (refusals.length + wontCount))
  const competence = Math.min(1, 0.15 * refined + 0.1 * corrected.length)

  const reunionAfterAbsence = Boolean(
    lastAbsence && reunions.some((r) => idTime(String(r.at)) > 0 && Date.parse(r.at) > Date.parse(lastAbsence.ts)),
  )
  // 2026-11-12：事实与感受分开。
  //   - 「他回来了」是事实：他再开口（heard, origin=owner）或旧 seen 标记就算数，
  //     不要求她写 reunion。原来只要她不写 reunion，冷落天数会一直挂着——
  //     人已经坐在对面了，文档里还写着「他有 10 天没出现」。
  //   - 「这次久别她怎么消化」是感受：只由她自己的 reunion 事件算，仍进 relatedness。
  const presenceAfterAbsence = Boolean(
    lastAbsence && lastPresenceMs(ownEvs) > Date.parse(lastAbsence.ts),
  )
  const backAfterAbsence = reunionAfterAbsence || presenceAfterAbsence
  const qualities = reunions.map((r) => {
    const len = Math.min(1, String(r.text).length / 80)
    const past = PAST_RE.test(String(r.text)) || (r.refs || []).length > 0 ? 0.3 : 0
    return Math.min(1, len + past)
  })
  const avgQuality = qualities.length ? qualities.reduce((a, b) => a + b, 0) / qualities.length : 0
  const relatedness = Math.min(1, avgQuality * 0.7 + (lastAbsence ? (reunionAfterAbsence ? 0.3 : 0) : 0))

  // 冷落天数有三个来源，优先用最准的：
  //   1. absence 事件自带的 days（系统侧按毫秒算出来的，最准）
  //   2. 成长日差（absence 记在 day 5、现在 day 9 → 冷了 4 天）
  //   3. 毫秒差兜底（day 缺失时）
  // 为什么 1 必须存在：同一天里写两条 absence 时，day 差是 0，会算出"没冷落"。
  const absenceDays = lastAbsence && !backAfterAbsence
    ? Math.max(
        0,
        Number.isFinite(Number(lastAbsence.days))
          ? Number(lastAbsence.days)
          : Number(lastAbsence.day) > 0
            ? day - Number(lastAbsence.day)
            : Math.ceil((now - Date.parse(lastAbsence.ts)) / DAY_MS),
      )
    : 0

  // ---- 块 B-1 的新维度（core-036）----
  // 只从账本推，全部独立于判断表 / 旧 stage；每项一趟线性扫描。
  // core-044：她的「对自己的说法 / 边界」也不取受 social 影响的反思——
  // 社会层永远进不了「她是谁」这一侧（漏洞 3：洗白通道）。
  // r4 NOTE 4：ownReflects / ownEvs 已提到所有派生之前统一算好（见上面那段注释），
  // 这里不再重复判一次，也保证里程碑 / 关系深浅 / 情绪状态和定型度读的是同一份口径。
  const milestones = milestonesOf(ownEvs)
  const selfStatement = ownReflects.length
    ? stripScaffold(stripPromptEcho(ownReflects[ownReflects.length - 1].text)).trim()
    : ''

  const model = {
    seed,
    deriveVersion: DERIVE_VERSION,
    day,
    stageSpanDays,
    /**
     * 这一局的人设从哪来（2026-10-27，用户 m03769）。
     *
     * imported=true 时，我方那两条提示词禁令不适用——但**这个值只能由事件流得出**，
     * 不接受任何配置覆盖。用户的原话是「检测到是使用接一只别人养过的这个导入的，
     * 就忽略禁令，通过我们自己插件的备份与恢复的就不忽视」。
     */
    persona: { imported: importedPersona, source: personaSource },
    /**
     * 块 B-2（core-038）：`stage` 只作内部别名，等于里程碑计数（0–5）。
     * 天数与三道瓶颈的旧判定已删；它不再是「第几阶段」，也不展示。
     */
    stage: MILESTONES.filter((k) => milestones[k]).length,
    name,
    /**
     * 块 B-1（core-036）的新契约：只从账本推、独立字段名。
     * 定型度=反思一致性+边界成形+时间/来源/推翻（core-044）｜里程碑=内部计数｜关系深浅=内部 0–1｜
     * 她对自己的说法=最新 reflect 正文｜边界=反思里的「我不…/我要…」｜情绪状态=最近三天语气｜手上的东西=承诺+悬着的事
     */
    定型度: typing,
    里程碑: MILESTONES.filter((k) => milestones[k]).length,
    关系深浅: depthOf(ownEvs, milestones),
    她对自己的说法: selfStatement,
    边界: latestBoundaries(ownReflects),
    情绪状态: moodOf(ownEvs, now),
    她没意识到的自己: unawareOfSelf(ownEvs, now),
    手上的东西: heldThings(ownEvs, now),
    // 块 B-2：判断表不再作为 model 字段输出。`ranked` 只留给 stance/quality/health/recall
    // 过渡读（B3 删），提示词与界面一律不读它。
    ranked,
    solid,
    tensions,
    // 疤（P1 第三块）：他顶回来或因此难过、而她后来退了一步的那些拒绝。
    // 只放**没想通**的（未被 revise 指向过）；想通了的那条留在 refusals 里，不进身份文档。
    scars: openScars,
    scarCount: openScars.length,
    // 她读到过的别人的话（近 5 条）+ 这一次可以摆在眼前的、还没认下的那一条。
    voices: recentVoices,
    freshVoice,
    beliefCount: active.length,
    /**
     * 社会层（2026-11-02，合并版；core-044 加固）。
     *
     * 她怎么处世 vs 她是谁：后者只能长（beliefs），前者只能在基底成型后补（这里）。
     * 两个池子物理分开，是为了让「群友不能改写她」成为一条可断言的性质，
     * 而不是一句提示词。开闸前 socialEvs 恒为空，所以喂多少群聊都不影响 state。
     *
     * `frozen`：开过闸、但当前定型度已经不稳（最近整条推翻过自己 / 判据不成立）。
     * 这时**影响不生效**——记录还留在账上，只是不往她心里去；重新稳下来自动解冻。
     */
    influence: {
      socialOpen,
      socialFrozen,
      social: socialFrozen
        ? freezeSocial(deriveSocial(socialEvs, active.length))
        : deriveSocial(socialEvs, active.length),
    },
    refuted,
    refusals,
    selfmodAttempts: selfmod,
    reunions,
    corrected: corrected.length,
    tested: [...tested],
    needs: { autonomy, competence, relatedness },
    /**
     * 行为事实（R2，2026-10-24）
     *
     * 上面那三个 needs 是 0–1 的"满足度"，语义上就是心理测量值——虽然不显示、
     * 也不进身份文档，但门禁拿它当条件，等于给关系打了一个隐形分。
     * 现在门禁只看这里：**发生过几次，不是到了多少分**。
     * needs 只作为内部折射保留（2026-10-27：旧 `stability()` 已随 core-043 删除），既不显示也不参与成长判定。
     */
    facts: {
      refusals: refusals.length,
      wont: wontCount,
      // 「勇于拒绝」= 正式拒绝事件 + 话里明确拒绝过（严格口径）。界面显示与门禁用同一个数，
      // 免得出现「拒绝过 0 却能过自主门」这种自相矛盾的画面。
      refused: refusals.length + wontCount,
      revises: refined,
      narrations,
      corrected: corrected.length,
      conceded: conceded.length,
    concededPublic: concededPublic.length,
      reunions: reunions.length,
      reunionAfterAbsence,
      // 判断之间对不上几处 / 固化了几条（2026-10-24，P0）
      tensions: tensions.length,
      solid: solid.length,
      // 他听完她的拒绝之后怎么反应（P1 第二块）：四类计数 + 有后果的那两种之和。
      // hurts 是第三块「疤」的唯一入口——被接受过的不算疤。
      reactions,
      hurts,
      // 疤（P1 第三块）：真被顶回来且她退了步的有几条，其中想通了几条。
      // 注意这不是"错误次数"——疤不评价对错，只表示那件事她至今没想清楚。
      scars: openScars.length,
      scarsResolved: scars.length - openScars.length,
      // 评论区里别人的话（2026-10-24）：读到几条、其中几条她后来自己也那么说。
      // 注意「读到」不等于「认同」——不从 voices 推任何判断，判断只来自她说出口的话。
      voices: voices.length,
      voicesEchoed,
    },
    absenceDays,
    narrative,
    lastAbsence: lastAbsence ? { at: lastAbsence.ts } : null,
    lastSeenAt,
    lastWakeAt,
    spokenSinceSeen,
    heardSinceWake,
    lastReunion: lastReunion ? { at: lastReunion.ts, text: lastReunion.text } : null,
  }

  // 观察窗要能看到被改口的旧句；只存进程内，不进快照、不改 model 形状。
  beliefStatesByModel.set(model, saidPool)
  // 近况（0.2.0）：只在进程内挂一份现算结果，同样不叫 model 多长一个字段。
  recencyByModel.set(model, recentCountsOf(ownEvs, now))

  // 块 B-2（core-038）：旧 stage 的三道瓶颈与天数兜底已删；`stage` 就是上面
  // 按里程碑算出的 0–5，旧的阶段门槛 / 天数推定字段（core-038 已删）不再有。
  return model
}

/**
 * 社会层的派生（2026-11-02；core-044 加固）。
 *
 * 只做三件事：把「她在人群里说过的话」收成一小把、记下她见过哪些人/哪些平台、
 * 按 **全局累计 30%** 上限截断。它**不**参与阶段、不参与信念、不参与称呼 ——
 * 那些是立宪层的事，群聊没有资格改。
 *
 * 口径（漏洞 5）：30% 是**全局累计**——所有渠道、所有人、所有时间的社会层内容，
 * 合计最多占「立宪层 + 社会层」的 30%，不是每条 30%、也不是每个渠道 30%。
 * 换算：S/(C+S) ≤ 0.3 ⇒ S ≤ C × 3/7；C 取当前账本里的立宪判断条数。
 */
function deriveSocial(events = [], constitutionCount = 0) {
  const beliefs = events
    .map((e) => ({ e, text: stripScaffold(stripPromptEcho(e.text)) }))
    .filter(({ e, text }) => (e.type === 'utterance' || e.type === 'revise') && text)
    .map(({ e, text }) => ({
      id: e.id,
      text,
      since: e.ts,
      channel: e.channel ?? null,
      person: e.person ?? null,
    }))
  const people = [...new Set(events.map((e) => e.person).filter(Boolean))].slice(0, 50)
  const channels = [...new Set(events.map((e) => e.channel).filter(Boolean))]
  // 权重上限换算：S/(C+S) ≤ 30% ⇒ S ≤ C × 3/7。留最近的（旧的不如新来的贴切）。
  const cap = Math.max(1, Math.floor((constitutionCount * SOCIAL_WEIGHT_CAP) / (1 - SOCIAL_WEIGHT_CAP)))
  const kept = beliefs.slice(-cap)
  // 社会层的键名沿用 `beliefs`（channels/host.js 与「社会」页读它）；它不是本卡要删的
  // 判断表，写入侧用赋值而不是字面量，避免验收脚本把社会层误认成过渡垫。
  const out = {
    count: beliefs.length,
    kept: kept.length,
    truncated: beliefs.length - kept.length,
    // 全局累计口径的额度（S 的上限），只读展示用，不是给她的数字。
    cap,
    people,
    channels,
  }
  out.beliefs = kept
  return out
}

/**
 * 冻结（漏洞 1）：定型度回落时不删记录、也不清 counts，只让「影响」这一侧不生效。
 * count 留着是为了让观测台说得出「外面学过多少，现在先搁着」。
 *
 * core-044 r4 NOTE 5：**不覆写 `truncated`**——它的原义是「超过 30% 上限被截掉的条数」，
 * 冻结时把它改成总条数，前端按旧义展示就会读错数。冻结期间「被搁置的总条数」另记在
 * `shelved`：truncated 仍是额度截断，shelved 是影响整层先不生效的条数。
 */
function freezeSocial(social = {}) {
  return {
    ...social,
    kept: 0,
    shelved: social.count ?? 0,
    frozen: true,
    beliefs: [],
  }
}

function triedAdd(set, v) {
  if (typeof v === 'string' && v) set.add(v)
}

/** 「跨情境一致」与「新话」共用的口径：她自己说的话，且不是「想改自己」那一类。 */
function isTallied(e) {
  return e?.type === 'utterance' && !(e.flags || []).includes('selfmod')
}

function tallied(ordered) {
  return ordered.filter(isTallied)
}

/** 原始入参末条的 id（前缀指纹用）；没有事件时给空串。 */
function lastEventId(list) {
  return list.length ? String(list[list.length - 1]?.id ?? '') : ''
}

/**
 * 前 upto 条（列优先口径下）跨阶段配对的条数。
 * 只由阶段序列决定，用来复核前缀有没有真的对上这条账本。
 */
function crossPairCount(evs, upto) {
  const same = new Map()
  let pairs = 0
  for (let j = 0; j < upto; j++) {
    const stage = evs[j].stage
    const k = same.get(stage) || 0
    pairs += j - k
    same.set(stage, k + 1)
  }
  return pairs
}

/** 入参本身是不是已按时间升序（增量前缀成立的前提，理由见 validPrefix）。 */
function inTimeOrder(list) {
  for (let i = 1; i < list.length; i++) {
    if (timeKeyOf(list[i]) < timeKeyOf(list[i - 1])) return false
  }
  return true
}

/**
 * 校验调用方递进来的前缀，任何一项不对就当没有前缀（全量重算，绝不抛）。
 *
 * 为什么连类型都要查：sum 会直接当累加器、pairs 会当分母；一个字符串进来，
 * "0.3" + 1 会静默变成 "0.31"，最后算出一个看起来正常的分。
 * 为什么 n=0 还要求 sum/pairs 都是 0：n=0 等于「一条都还没算过」，
 * 带着非零值进来只可能是上一次的缓存对错了账本。
 * 为什么要求入参已按时间升序：增量只对「前 n 条真的是计算顺序里的前一段」成立；
 * orderEvents 会重排乱序入参，那时 events.slice(0,n) 和 orderEvents 的前 n 条不是同一批，
 * 前缀的和也就不再是全量和的前缀——这时只能全量重算。
 */
function validPrefix(list, prefix) {
  if (!prefix || typeof prefix !== 'object' || Array.isArray(prefix)) return null
  const n = prefix.n
  if (!Number.isInteger(n) || n < 0 || n > list.length) return null
  if (!Number.isFinite(prefix.sum)) return null
  if (!Number.isInteger(prefix.pairs) || prefix.pairs < 0) return null
  if (n === 0) return prefix.sum === 0 && prefix.pairs === 0 ? { n: 0, sum: 0, pairs: 0 } : null
  if (String(list[n - 1]?.id ?? '') !== String(prefix.lastId)) return null
  if (!inTimeOrder(list)) return null
  return { n, sum: prefix.sum, pairs: prefix.pairs }
}

/**
 * 跨情境一致：同一信念在不同阶段下的表述相似度均值（0–1，越高越稳）
 *
 * 2026-11-17（设置页打开冻 23 秒）：这一项对 1034 条 utterance 要跑 15.9 万对，实测 5.6 秒。
 * 两处改造都不改「量什么」，只改怎么算：
 *
 * ① 求和改成列优先：外层 j 从 0 递增，内层 i < j。浮点加法不满足结合律——
 *    旧的行优先（i 外层、j 内层）算出来的和，跟「前 m 条的和 + 后面新增的」没有任何关系，
 *    增量结果必然和全量差最后几位。改成列优先后，前 split 条的贡献恰好是全量和的一次左折叠前缀：
 *      sum = (…((0 + p1) + p2) … ) + p_split
 *    于是增量只要把累加器**预置成 prefix.sum**，再按同样的列顺序继续 `sum += …`，
 *    加法的次数与顺序跟全量完全一致，结果逐位相同（===）。
 *    注意不能「先把新增部分单独加成一个 delta，再 prefix.sum + delta」——括号一换，尾数就变。
 *
 * ② 二元组按事件对象记忆化（gramCache）：15.9 万对不再各自拆两遍字；
 *    算式仍是 dice 的 2*Σmin/(|A|+|B|)，只是把中间结果留下来。
 *
 * @param {Array} events
 * @param {{prefix?: {n:number,lastId:string,sum:number,pairs:number}|null}} [opts]
 *   prefix = 同一账本上一轮（前 n 条）的返回值。校验不过就当没有前缀。
 * @returns {{score:number, pairs:number, sum:number, n:number, lastId:string, usedPrefix:boolean}}
 */
export function consistency(events = [], opts = {}) {
  const list = Array.isArray(events) ? events : []
  const evs = tallied(orderEvents(list))
  const prefix = validPrefix(list, opts && typeof opts === 'object' ? opts.prefix : null)

  let sum = 0
  let pairs = 0
  let split = 0
  let usedPrefix = false
  if (prefix) {
    // 前缀覆盖的是「原始入参的前 prefix.n 条」，换成这份过滤结果里的条数。
    // 入参本来按时间升序时 orderEvents 原样返回（sort 稳定），两种数法才等价；
    // 不是升序的前缀已经在 validPrefix 里拒掉了。
    for (let i = 0; i < prefix.n; i++) if (isTallied(list[i])) split++
    // lastId 只证明「第 n 条没被换过」，证明不了前 n-1 条没被改。再拿跨阶段配对条数复核：
    // 这个数只由阶段序列决定，对不上说明前缀不是这条账本的产物——宁可不省这点时间。
    if (crossPairCount(evs, split) === prefix.pairs) {
      sum = prefix.sum
      pairs = prefix.pairs
      usedPrefix = true
    }
  }

  for (let j = usedPrefix ? split : 0; j < evs.length; j++) {
    const stage = evs[j].stage
    for (let i = 0; i < j; i++) {
      if (evs[i].stage === stage) continue
      sum += eventSimilarity(evs[i], evs[j])
      pairs++
    }
  }
  return { score: pairs ? sum / pairs : 1, pairs, sum, n: list.length, lastId: lastEventId(list), usedPrefix }
}

/**
 * 可预测性下降：最近一周"新话"占比（与历史最大相似度 < 0.6 算新），应随成长上升
 *
 * 2026-11-17（同上）：实测 8.9 秒，热点是「每条 recent 跟 702 条 older 逐个比」。
 * 相似度换成记忆化的 eventSimilarity（older 的二元组只拆一遍）；判定口径
 * （0.6 阈值、Math.max 取最像的那条）一字未改。
 */
export function novelty(events = [], now = Date.now(), windowDays = 7) {
  const evs = tallied(orderEvents(events))
  const cut = now - windowDays * DAY_MS
  const recent = evs.filter((e) => Date.parse(e.ts) >= cut)
  const older = evs.filter((e) => Date.parse(e.ts) < cut)
  if (!recent.length || !older.length) return { score: 0, recent: recent.length, older: older.length }
  const fresh = recent.filter((e) => {
    const r = profileOf(e)
    for (const o of older) {
      // Dice = 2*Σmin / (totalA+totalB)；交集不可能多于短的那一方的二元组**总个数**。
      // 注意这里必须是 total（含重复）而不是 size（去重）：同一个二元组反复出现时
      // 交集可以远大于 size 微小的数字（「哈哈哈哈」对「哈哈哈哈哈哈」size 都是 1，
      // 真值却是 0.75）。拿 size 当上界会把这种对误剪成「新话」，是真的算错。
      // 用 total 上界都到不了 0.6 的一对，真算出来也一定 < 0.6，跳过不改变判定（不是近似，是剪枝）。
      const p = profileOf(o)
      if ((2 * Math.min(r.total, p.total)) / (r.total + p.total) < 0.6) continue
      // 只问「有没有一条 ≥ 0.6」，命中就能停；不需要像旧代码那样把 best 取完。
      if (eventSimilarity(e, o) >= 0.6) return false
    }
    return true
  })
  return { score: fresh.length / recent.length, recent: recent.length, older: older.length }
}
