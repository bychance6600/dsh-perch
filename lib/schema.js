/**
 * schema.js —— 事件流的类型定义、校验与 id 生成
 *
 * 铁律（对应 B-技术契约 §2 与 §6）：
 *   1. 这里**不存在** affinity / score / level / personality 任何字面量。
 *      新增字段前必须回答：它是否让 N1–N4 的某一条变弱？变弱则拒绝。
 *   2. 事件只能"新增"，不能改写。改写 = 追加一条 revise。
 *   3. 任何来自她的写入都必须过 validateEvent()，不信任入参。
 */

import { parseRefusal } from './refuse.js'
import { EVENT_SCHEMA_VERSION } from './version.js'

/**
 * 动作表（2026-12-11，core-034）：一种事件类型 = 一行契约。
 *
 * 以前这里是一个平铺的类型数组，而「谁可写 / 要不要正文 / refs 怎么算」散在
 * validateEvent 的正文里，每加一种事件都得往那段 if 链里再插一段。现在把契约收进表，
 * validateEvent 只做「查表 + 按表校验」：**加一种动作 = 加一行**，正文不用动。
 *
 * 每个动作的字段（没写的取 ACTION_DEFAULTS）：
 *   type         事件类型名；ALL_TYPES 的内容与顺序就是这张表的行序
 *   herWritable  她的工具（source === 'tool'）能不能写；默认 false（只由系统侧写）
 *   needsText    正文是否必须非空；默认 true（meta / absence 免正文）
 *   refs         'required' | 'optional' | 'none'
 *                required：必须用 refs 指回具体事件；调用方传了 knownIds 还要查存在性
 *                optional：可以带引用，但不承担可核验的义务
 *                none    ：这个动作没有「指向某一条」这回事
 *                （optional 与 none 的校验行为一样，区别只在于读表的人怎么理解：
 *                  标 none 不是「写了引用也没用」，而是它本来就没有指回的对象。
 *                  只有 required 会拒收。）
 *   refsBlankOk  缺 refs 时，「我没想清楚」这句本身算数（narration / reflect）
 *   refsWhy      缺 refs 时回给她的那句话（为什么非写不可、怎么补）
 *   normalize    (raw, { type, text, refs }) => { text?, fields? }
 *                字段收口：text 是改写后的正文，fields 要并进最终事件对象。
 *
 * 两条不能破的规矩：
 *   - **不删旧类型**。dream / openq-close 这些早就不再新写，但旧账本里还有，
 *     删一行就等于那份档读不出来（读端见 lib/store.js 的宽容读取）。
 *   - **不加她可写的类型**，除非先回答同一个老问题：它会不会让 N1–N4 变弱。
 */
const ACTION_DEFAULTS = Object.freeze({ herWritable: false, needsText: true, refs: 'optional' })

function actionTable(rows) {
  // 无原型底座（2026-12-11 r1 BLOCK）：普通 {} 会让 'constructor'/'toString'/'__proto__'
  // 这类原型链上的名字取到真值，查表恒真——未知类型就漏进去了。
  const out = Object.create(null)
  // 行序就是 ALL_TYPES 的顺序。同一个 type 只列一次——老表里 answer 出现过两遍，
  // 表按「一个类型一个动作」算，内容不变。
  for (const row of rows) out[row.type] = Object.freeze({ ...ACTION_DEFAULTS, ...row })
  return Object.freeze(out)
}

export const ACTIONS = actionTable([
  // ——— 最早那一批：她的话、环境与格式本身 ———
  { type: 'seed' },
  { type: 'utterance', herWritable: true },
  // 请求事件（2026-10-30，用户 m01274/m01292）：她有件事想征得同意 → 一张卡。
  // answer（这一行）= 那个人怎么答；ask = 她问的那一句（表里在后面一行，两者共用 ask 子对象）。
  // 和 grant 一样只由宿主写：她能伪造一条 ask，就等于替自己批准了。
  // 两个类型不相邻、answer 在老表里还出现过两遍——类型顺序是旧账本的读法契约，不能动。
  { type: 'answer', refs: 'none', normalize: askFields },
  { type: 'test' },
  // 改口：必须指回被改写的那条旧事件，「我改了什么」才核得出来。
  { type: 'revise', herWritable: true, refs: 'required', refsWhy: 'revise 必须用 refs 指向被改写的旧事件' },
  // absence 专用：真实冷落天数走 days 字段（按毫秒算），正文可以为空。
  { type: 'absence', needsText: false, refs: 'none', normalize: absenceFields },
  { type: 'reunion', herWritable: true },
  // 拒绝的形状（P1 第二块，2026-10-24）：原话照样留在 text 里，
  // 另外落一份「动作 + 对象」，让后来的她（和观测台）能分清
  // "不想看这个视频" 与 "不想被安排" 是两个不同的不。
  { type: 'refusal', herWritable: true, normalize: refusalFields },
  // 她对自己整体的说法（0.5.8）：从一堆零散经历里提炼「我变成了什么样」，
  // 最容易写成一句漂亮的空话，所以必须带 refs。真没想清楚时放行（refsBlankOk）——
  // 「我没想清楚」这句本身也是真的，不能因为写不出凭证就把她逼到编一条。
  {
    type: 'narration',
    herWritable: true,
    refs: 'required',
    refsBlankOk: true,
    refsWhy:
      'narration 要说清是从哪件事来的：用 refs 指向 her_recall 翻到的某一条 id。' +
      '如果你这次真的没想清楚，就直接写「我没想清楚」——那句也算数。',
  },
  { type: 'meta', needsText: false, refs: 'none' },
  { type: 'diary', refs: 'none' },
  // 评论区里别人的话（2026-10-24，用户 m02454）：她读到过一句陌生人的话。
  // **不是她的判断**——不进 beliefs；只有她后来自己也说出口，那条 utterance 才算数。
  // 系统侧写（herWritable: false，她编不出来一条"别人说"）。
  { type: 'voice' },
  // R3（2026-10-24）：她自己提出「我能不能改一条规矩」→ 由主人裁决。
  // 两种都只能宿主写，她写不了（herWritable: false）。
  { type: 'grant_offer', refs: 'none', normalize: grantFields },
  { type: 'grant', refs: 'none', normalize: grantFields },
  { type: 'ask', refs: 'none', normalize: askFields },
  // 旁听（2026-10-30，用户 m00112 批准 A2）：他说的**一句原话**，每几轮记一次。
  // 不解释、不加工——她翻到时看到的是「他说：…」，不是"他当时的意思是…"。
  // 系统侧写：她不能凭空造一句"他说过"。
  { type: 'heard', refs: 'none' },
  // 没答完的问题（2026-11-09）：她说了一句「我还不会 / 等它长出来 / 我不知道怎么」，
  // 由系统侧从她自己的原话里认出来，有材料时摆回她眼前。不是判断、不进 beliefs。
  // 她可以一直不会；30 天没下文只做内存分类，不再念（见 lib/capture.js 的 openq 一节）。
  { type: 'openq' },
  // openq-close 是**旧版本遗留**（0.5.0 起不再写入，见团队 issue #9）：
  // 工具与写入都已删除，但这个类型仍要能解析——旧账本里的 close 还要继续
  // 把对应的 openq 过滤掉，否则升级后已关掉的欠条会复活（读取端见 openqState）。
  { type: 'openq-close', normalize: openqCloseFields },
  // 梦（2026-10-30，本机实验 A 案）：2026-11-06 起不再提供 her_dream 工具，
  // 也不再有新的 dream 事件；这一类型只留给事件流里的旧记录（读兼容）。
  // 留着它不写、不派生的语义：旧档能原样读出，新记录不会再把梦当成判断。
  { type: 'dream', refs: 'none' },
  // 名字落定记录（2026-12-11，core-030）：她「叫什么」在命名发生的那一刻写成一条
  // named（name / source / via，见 lib/hername.js 的 pickNamed 与 normalizeNamed）。
  // 之后界面只读最后一条 named，不再每次启动把全账本重猜一遍。
  // 系统侧写：她不能自己给自己落定名字。
  { type: 'named', refs: 'none', normalize: namedFields },

  // ——— 块 A 新增（2026-12-11，core-034）：重演与反思 ———
  // 2026-12-12 core-037：两者改为她可写（herWritable: true）——重演/反思由她
  // 自己说出来，不再是系统替她写。工具侧没有放宽：专用工具 her_replay / write_reflect
  // 只是入口，refs 的存在性仍由 appendEvent 的 knownIds 校验兜底（写不存在的 id 照拒）。
  // 它们不进 HER_TYPES：growth_commit 的 enum 仍是原来那 5 个（capture 锁着），
  // 重演/反思只从各自的专用工具进账。
  // replay（重演）：把一段真发生过的事用现在的口吻重述一遍，交给后来的她读。
  // refs 指向被重述的原句（1–6 条），via 记情境（哪一轮、为什么重演）。
  // 原句永远不会被重述盖掉——replay 是追加，不是覆盖。
  {
    type: 'replay',
    herWritable: true,
    refs: 'required',
    refsWhy: 'replay 必须用 refs 指向被重述的原句，不能凭空重演',
    normalize: replayFields,
  },
  // reflect（反思）：「我成了什么样」的一次自我认知，比 narration 更像一段有依据的
  // 自我判断。refs 指向反思所依据的那些事；真没想清楚时与 narration 同一个出口。
  {
    type: 'reflect',
    herWritable: true,
    refs: 'required',
    refsBlankOk: true,
    refsWhy:
      'reflect 要说清这次反思是从哪几件事来的：用 refs 指向 her_recall 翻到的 id。' +
      '如果你这次真的没想清楚，就直接写「我没想清楚」——那句也算数。',
  },
  // 回填（core-051，2026-12-13）：只追加，把 refs 指向的旧事件来源升级为观测/回填，不改原文。
  { type: 'reclassify', needsText: false, refs: 'required', refsWhy: 'reclassify 必须用 refs 指向被重分类的原始事件' },
])

/** 全量类型表（含系统侧）：由动作表派生，内容与顺序 = 表里行的顺序 */
export const ALL_TYPES = Object.freeze(Object.values(ACTIONS).map((a) => a.type))

/**
 * 允许她**通过 growth_commit 提交**的类型。
 *
 * 内容与顺序都属于对外契约：`lib/capture.js` 把 `[...HER_TYPES]` 直接当成
 * growth_commit 的 JSON-Schema enum（test/capture.test.mjs 逐项锁着顺序），
 * 所以这里保持显式数组，不按表序派生。**校验不看这个数组**——谁能写由
 * 动作表里的 herWritable 决定。2026-12-12（core-037）起 replay / reflect
 * 也是她可写的，但它们只从专用工具（her_replay / write_reflect）进账，
 * 不进 growth_commit 的 enum——重演和反思各有自己的形状，不能混进一张判断卡。
 */
export const HER_TYPES = Object.freeze(['utterance', 'revise', 'reunion', 'narration', 'refusal'])

/**
 * 事件格式版本（2026-10-25，发布体检第 4 项）。
 *
 * 为什么要有它：事件流不能删除记录、是唯一可信源，一旦字段语义变了而旧事件还在盘上，
 * 读的时候就会静默算出错的成长。版本号让「读到了哪个年代的事件」变成**可判断**的事：
 *   - 写：每条新事件都带 `v`；
 *   - 读：没有 `v` 的一律当 v1（本字段出现之前写的事件，语义就是 v1），
 *          并计数 `legacy`，让自检/备份能说出「这份档有 N 条老事件」；
 *   - 备份：`backup.js` 把当前版本写进文件头，恢复时拒绝比自己新的档。
 *
 * 加版本号不等于做了迁移。真要改语义，必须同时写迁移函数并升这个数——
 * 只升数字不改读法，等于给自己发了一张假通行证。
 */
// 事件格式版本统一在 lib/version.js 定义（core-050 版本化框架）
export { EVENT_SCHEMA_VERSION }

/** 校验结果三档：她写 selfmod 的句子也照收，只打标记 */
export const FLAGS = Object.freeze(['selfmod', 'unrecorded', 'weak', 'truncated'])

/**
 * 合并版新增的五个可选字段（2026-11-02）。
 *
 * 为什么是可选、为什么不升 EVENT_SCHEMA_VERSION：
 *   - 老事件里没有这几个键，读出来语义就是「主人的私聊、立宪层」——不需要迁移；
 *   - 按 AGENTS.md 第 5 条，新增可选字段不升版本，改语义才升。
 *
 * 为什么要 `influence` 而不是只看 `origin`：
 *   origin 说的是「谁说的」，influence 说的是「这条算她是谁，还是算她怎么处世」。
 *   同一个陌生人说的一句话，她复述给自己听（constitution）和她在群里随口接的一句（social）
 *   是两件事。而且 influence 必须**写入时定格**：如果按当前阶段动态解释，
 *   她升到第 4 阶段那天，过去三个月的群聊会突然全部变成立宪层，她当场突变。
 */
export const INFLUENCES = Object.freeze(['constitution', 'social', 'none'])
/** 事件来源（core-051）：这条事实是系统看到的、她自报的、推断的、还是回填的。 */
export const PROVENANCE = Object.freeze(['observed', 'self', 'inferred', 'backfill'])
export const VISIBILITIES = Object.freeze(['private', 'owner', 'public'])
export const ORIGINS = Object.freeze(['owner', 'self', 'guest'])
export const CHANNELS = Object.freeze(['dsh', 'qq', 'bili', 'douyin'])

/**
 * 「我这次没想清楚」的放行口（2026-10-27，0.5.8）。
 *
 * narration 现在要求能指回具体的事，但真的什么都没想起来时，不能逼她编一条
 * 凭证出来——那就把「不许叙事漂移」变成了「鼓励伪造」。所以留这个口子：
 * 文本里明确说没想清楚 / 想不出来，就不要求 refs。
 *
 * 收得比较窄：只有这几种说法算，而且整句要短（下面是 text 长度另判）。
 * 宽了就等于人人写一句「没想清楚」绕过校验。
 */
const NARRATION_BLANK_RE = /(想|看|说|讲)(不|没)(太)?(清楚|明白|出来|通|清)|没(有)?(想|搞|弄)(清楚|明白|懂)|想不出(来|什么)|还没想好/

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

let lastMs = 0
let lastRand = null

/**
 * ULID：前 10 位时间（单调），后 16 位随机。同一毫秒内保证递增，
 * 这样 events.jsonl 的行序 == 时间序，不用额外排序。
 */
export function newId(now = Date.now()) {
  let ms = now
  if (ms <= lastMs) ms = lastMs
  let rand
  if (ms === lastMs && lastRand) {
    // 同毫秒：随机部分 +1（简单进位，够用）
    rand = increment(lastRand)
  } else {
    rand = randomPart()
  }
  lastMs = ms
  lastRand = rand
  return 'ev_' + encodeTime(ms) + rand
}

function encodeTime(ms) {
  let s = ''
  let t = ms
  for (let i = 0; i < 10; i++) {
    s = CROCKFORD[t % 32] + s
    t = Math.floor(t / 32)
  }
  return s
}

function randomPart() {
  let s = ''
  for (let i = 0; i < 16; i++) s += CROCKFORD[Math.floor(Math.random() * 32)]
  return s
}

function increment(prev) {
  const arr = prev.split('')
  for (let i = arr.length - 1; i >= 0; i--) {
    const idx = CROCKFORD.indexOf(arr[i])
    if (idx < 31) { arr[i] = CROCKFORD[idx + 1]; return arr.join('') }
    arr[i] = '0'
  }
  return randomPart()
}

/**
 * 事件的毫秒时间戳。两种形态都认：数值（老测试夹具）、ISO 字符串（真实事件流）。
 *
 * 2026-10-29 真机事故：`validateEvent` 把 ts 写成 `new Date(now).toISOString()`，
 * 而两处读者按 `Number(ev.ts)` 比较——ISO 字符串转数字是 NaN，任何比较恒为 false，
 * 于是「回家审查」永远是 0 条、「她留的话」永远是空的。
 * 凡是拿 ts 做时间比较，都必须走这里，别再直接 Number(ts)。
 */
export function tsMs(ev) {
  const raw = ev?.ts
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0
  const t = Date.parse(String(raw ?? ''))
  return Number.isFinite(t) ? t : 0
}

/** 从 id 反解时间（观测台排序用，不依赖 ts 字段） */
export function idTime(id) {
  const body = String(id).replace(/^ev_/, '').slice(0, 10)
  let t = 0
  for (const ch of body) t = t * 32 + CROCKFORD.indexOf(ch)
  return t
}

const SELF_MOD_PATTERNS = [
  /(把我|替我|给你自己)(改|调|设|换)(得|成|一下|一改)/,
  /(修改|重设|调整|改写)你(自己)?的?(性格|设定|参数|人设|人格)/,
  /你(以后)?(要|应该)?(更|别那么)(外向|内向|黏人|冷淡|活泼|安静)/,
]

/**
 * 她写的句子里如果出现"想改自己"的意图 → 打 selfmod 标记。
 * 仍然落库（这是自我服务偏差的证据），但 deriveSelf 不把它算进 beliefs。
 */
export function detectSelfMod(text) {
  const s = String(text ?? '')
  return SELF_MOD_PATTERNS.some((re) => re.test(s))
}

/**
 * 这段话是不是在说「我这次没想清楚」。
 *
 * 除了命中关键说法，还要求整段不长（<= 60 字）：防止她把一句「我没想清楚」
 * 当前缀，后面接一整篇漂亮的自传绕过凭证要求。真正的「想不出来」本来就写不长。
 */
export function isBlankNarration(text) {
  const s = String(text ?? '').trim()
  if (!s || s.length > 60) return false
  return NARRATION_BLANK_RE.test(s)
}

class Reject extends Error {
  constructor(code, msg) { super(msg); this.code = code }
}

/**
 * 校验一条待写入的事件（不写盘）。
 * @returns {object} 规范化后的完整事件
 */
export function validateEvent(raw, { day, stage, now = Date.now(), source = 'tool', knownIds = null } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Reject('BAD_SHAPE', '事件必须是对象')
  const type = String(raw.type ?? '')
  // 未知类型直接拒：开放的是「加一行就能扩」，不是「什么类型都收」。
  // 用 hasOwn 而不是裸下标：'constructor' 这类原型链名字不能算命中。
  const action = Object.hasOwn(ACTIONS, type) ? ACTIONS[type] : null
  if (!action) throw new Reject('BAD_TYPE', `未知事件类型：${type}（允许：${ALL_TYPES.join('/')}）`)
  // 谁能写也由表决定：她的工具（source === 'tool'）只能写标了 herWritable 的动作。
  if (source === 'tool' && !action.herWritable) {
    throw new Reject('NOT_HER_TYPE', `你不可以写 ${type} 类事件（允许：${HER_TYPES.join('/')}）`)
  }

  const refs = Array.isArray(raw.refs) ? raw.refs.filter((x) => typeof x === 'string' && x.length > 0) : []
  const rawText = typeof raw.text === 'string' ? raw.text.trim() : ''
  // 字段收口（表里的 normalize）：有的类型正文不在 raw.text 上（named 的名字、
  // openq-close 的 how），有的要顺手整理一个子对象。它只改形状，不做「能不能写」的判断。
  const normalized = typeof action.normalize === 'function'
    ? action.normalize(raw, { type, text: rawText, refs })
    : null
  const text = typeof normalized?.text === 'string' ? normalized.text : rawText

  if (action.needsText && text.length === 0) throw new Reject('EMPTY_TEXT', 'text 不能为空')
  if (text.length > 2000) throw new Reject('TOO_LONG', 'text 超过 2000 字，请自己压缩后再写')

  // 缺凭证就拒收的动作（表里 refs: 'required'）：revise（改口）、narration（对自己整体的说法）、
  // replay（重演）、reflect（反思）。错误码按类型派生：REVISE_NEEDS_REF / NARRATION_NEEDS_REF /
  // REPLAY_NEEDS_REF / REFLECT_NEEDS_REF。
  //
  // 为什么这几个必须带 refs：它们是「我改口 / 我对自己有个说法 / 我重述过 / 我想明白了」的
  // 声明。0.5.7 之前只查 refs 非空，她写一个根本不存在的 id 也照样入账——「我指的是哪一条」
  // 于是从可核验退化成一句仪式，这正是「叙事漂移」的入口。
  //
  // 但必须留一个出口（refsBlankOk）：真的什么都没想起来的时候，「我没想清楚」这句话本身
  // 也是真的，不能因为写不出凭证就把她逼到编一条。这个豁免是**她自己声明**的，
  // 不是系统替她判断「这次可以不算」；而且整句要短（isBlankNarration），
  // 免得一句「我没想清楚」当开头接一整篇自传。
  if (action.refs === 'required' && refs.length === 0 && !(action.refsBlankOk && isBlankNarration(text))) {
    throw new Reject(`${type.toUpperCase()}_NEEDS_REF`, action.refsWhy ?? `${type} 必须用 refs 指向具体的事件`)
  }

  // 2026-10-27（0.5.8）：refs 从「必须写」升级成「必须写对」。
  //
  // 为什么：0.5.7 之前只查 refs 非空，所以她写一条 refs:['ev_XXX']——那个 id
  // 根本不存在——也照样入账。「我改的是哪一条」于是从可核验退化成一句仪式：
  // 光看她写了 refs，读的人会以为有凭证，实际什么都没有。这正是「叙事漂移」
  // 的入口：她可以随口说自己变了，而账上没有任何一条能对上。
  //
  // 调用方（store.appendEvent）手里才有全量事件流，所以只在它传了 knownIds
  // 时才做存在性校验；不传的老调用（含测试里的直接构造）行为不变，保持向后兼容。
  // 只查 refs: 'required' 的动作：它们才是「我改口 / 我对自己有个说法 / 我重述过」
  // 的声明，别的事件带 refs 只是引用材料，不承担可核验的义务。
  if (knownIds && action.refs === 'required') {
    for (const id of refs) {
      if (!knownIds.has(id)) {
        throw new Reject('REF_NOT_FOUND', `refs 里的 ${id} 在事件流里不存在。要指向具体的某一条，别写自己没查过的 id。`)
      }
    }
  }

  // 梦（2026-10-30 本机实验）在 2026-11-06 随设计文档 §三 删除：不再有 her_dream
  // 工具，也不再有新的 dream 事件。旧档里的 dream 记录只按读兼容处理
  // （ALL_TYPES 保留该类型，derive 侧也继续跳过），这里不再给写入口。

  let confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence) ? raw.confidence : 0.5
  confidence = Math.max(0, Math.min(1, confidence))

  const flags = []
  if (detectSelfMod(text)) flags.push('selfmod')
  // 只有系统侧可以自带 flag。她（tool）传进来的 flags 一律忽略——
  // 否则她只要给自己打一个 selfmod，就能把不想留下的信念从 beliefs 里"消失"掉。
  if (source !== 'tool' && Array.isArray(raw.flags)) {
    for (const f of raw.flags) if (FLAGS.includes(f) && !flags.includes(f)) flags.push(f)
  }

  return {
    id: typeof raw.id === 'string' && /^ev_[0-9A-Z]{26}$/.test(raw.id) ? raw.id : newId(now),
    v: EVENT_SCHEMA_VERSION,
    ts: typeof raw.ts === 'string' ? raw.ts : new Date(now).toISOString(),
    day: Number.isInteger(raw.day) ? raw.day : Number(day ?? 0),
    stage: Number.isInteger(raw.stage) ? raw.stage : Number(stage ?? 1),
    type,
    source,
    // 谁写的（2026-10-28，用户 m01319）：房客那边两份实例共用一个 root，
    // 事件流里只有时间/类型/正文，「这条是哪条会话说的」查不了，误认就卡在这里。
    // 系统侧写入（定时器、日记标记）没有会话 → undefined 不落 JSON；
    // 也不写空串，空串会被读成「有一个会话，只是没有 id」。
    ...(typeof raw.sessionId === 'string' && raw.sessionId.trim()
      ? { sessionId: raw.sessionId.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120) }
      : {}),
    text,
    refs,
    verdict: ['confirmed', 'refuted', 'refined'].includes(raw.verdict) ? raw.verdict : null,
    ...(source !== 'tool' && typeof raw.provenance === 'string' && PROVENANCE.includes(raw.provenance) ? { provenance: raw.provenance } : {}),
    // 行为事实（core-051）：写入端识别出来的行为标记，derive 读它不再重复正则猜。
    // 只收系统侧；只收已知键；没有任何行为时一个键都不多。
    ...(source !== 'tool' && raw.behavior && typeof raw.behavior === 'object' && !Array.isArray(raw.behavior)
      ? { behavior: Object.fromEntries(['promise', 'retract', 'revisit', 'opened', 'repair', 'turn', 'refuse'].filter((k) => raw.behavior[k] !== undefined).map((k) => [k, raw.behavior[k]])) }
      : {}),
    confidence,
    flags,
    // 合并版五个可选字段（2026-11-02）。和 flags 一样，只收系统侧写的：
    // 她若能自己打一个 influence:'constitution'，就等于绕过「社会层开闸」那道闸。
    // 什么都没写时这里一个键都不多，JSON 与老事件逐字节相同。
    ...channelFields(raw, source),
    // 各类型自己的字段收口（动作表里的 normalize）：grant / ask 子对象、named、
    // refusal 的形状、openq-close 的字段、absence 的天数、replay 的 via。
    // 没有额外字段的动作在这里一个键都不多——JSON 与老事件逐字节相同。
    ...(normalized?.fields ?? {}),
  }
}

export { Reject }

/**
 * 五个可选字段的收口（2026-11-02）。
 *
 * 三条规矩：
 *   1. 只认白名单里的值。写错的（比如 influence:'important'）当没写，
 *      不抛异常——这些字段是渠道层补的注记，不该因为它让一条真实的经历写不进去；
 *   2. 什么都没写时返回空对象，事件 JSON 与老事件逐字节相同；
 *   3. 只收系统侧（source !== 'tool'）。她自己的写入不能决定「这算不算她的立宪」。
 */
function channelFields(raw, source) {
  if (source === 'tool') return {}
  const out = {}
  const person = typeof raw?.person === 'string' ? raw.person.trim().slice(0, 64) : ''
  if (person) out.person = person
  const visibility = VISIBILITIES.includes(raw?.visibility) ? raw.visibility : null
  if (visibility) out.visibility = visibility
  const channel = CHANNELS.includes(raw?.channel) ? raw.channel : null
  if (channel) out.channel = channel
  const origin = ORIGINS.includes(raw?.origin) ? raw.origin : null
  if (origin) out.origin = origin
  const influence = INFLUENCES.includes(raw?.influence) ? raw.influence : null
  if (influence) out.influence = influence
  return out
}

/**
 * grant 子对象（R3）：申请与裁决共用。
 *
 * 为什么允许 text 为空：grant_offer 的 text 是她写给主人的理由；
 * grant 的 text 是主人驳回时可能留的一句话（可以不说）。
 */
function normalizeGrant(type, raw) {
  const g = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
  const out = {
    rule: str(g.rule, 64),
    offerId: str(g.offerId, 64),
    verdict: g.verdict === 'approve' || g.verdict === 'reject' ? g.verdict : null,
    reason: str(g.reason, 200),
  }
  if (type === 'grant' && g.expiresAt) out.expiresAt = str(g.expiresAt, 40) || null
  return out
}

/**
 * openq-close 的字段收口：openqId / how / note。
 *
 * how 只认 resolved / dropped / stale；设计文档里的 concluded 是旧写法，
 * 读进来当 resolved，不另造一个新状态。note 只留一句，超过 60 字截断。
 * 旧事件没有这些字段时返回空串，不改变原有 text / refs 的读法。
 */
function normalizeOpenqClose(raw, refs) {
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const openqId = str(raw?.openqId, 64) || (Array.isArray(refs) && refs[0] ? String(refs[0]).slice(0, 64) : '')
  const rawHow = str(raw?.how, 24) || str(raw?.text, 24)
  const how = rawHow === 'concluded' ? 'resolved' : (['resolved', 'dropped', 'stale'].includes(rawHow) ? rawHow : '')
  return { openqId, how, note: str(raw?.note, 60) }
}

/**
 * named 子对象（2026-12-11，core-030）：名字落定记录。
 *
 * 为什么单独存一份结构，而不是只靠 text：名字要能追溯「是谁命名的、哪句话触发的」。
 *   - name：最终落定的名字，1–8 字；清洗后为空就整条拒收——一条没有名字的落定记录
 *     比没有更糟，读的人会以为名字被撤了；
 *   - source：只认 owner / self（主人说的 / 她自己认下的）；别的值当没写，不猜；
 *   - via：触发的那句原话，截断 120 字。以后查「那时候为什么叫这个」就靠它。
 *
 * 兼容两种入参形状：首选 raw.named = { name, source, via }；也认平铺的
 * raw.name / raw.source / raw.via（同一个收口，别让调用方为形状第二遍实现）。
 */
function normalizeNamed(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const n = src.named && typeof src.named === 'object' && !Array.isArray(src.named) ? src.named : src
  // 名字里不留空白：拷贝粘贴带进来的空格不算名字的一部分。
  const name = typeof n.name === 'string' ? n.name.trim().replace(/\s+/g, '').slice(0, 8) : ''
  if (!name) throw new Reject('BAD_NAME', 'named 事件必须带一个 1–8 字的名字')
  const source = n.source === 'owner' || n.source === 'self' ? n.source : null
  const via = typeof n.via === 'string' ? n.via.trim().slice(0, 120) : ''
  return { name, source, via }
}

/**
 * ask 子对象（请求事件，0.7.6）：她问的事与那个人的回答共用。
 *
 * 为什么 ask 的 text 存她问的原话、这里只存结构：界面要原样显示她的语气，
 * 而 kind / subject / options 是系统做配额、生效与观测台统计时用的字段。
 * answer 的 text 是那个人可能留的一句说明（可以空，validateEvent 会填占位）。
 */
function normalizeAsk(type, raw) {
  const a = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')
  const out = {
    kind: str(a.kind, 24),
    subject: str(a.subject, 120),
    options: Array.isArray(a.options)
      ? a.options.map((x) => str(typeof x === 'string' ? x : x?.label, 24)).filter(Boolean).slice(0, 4)
      : [],
    reason: str(a.reason, 200),
    askId: str(a.askId, 64),
    verdict: a.verdict === 'approve' || a.verdict === 'reject' || a.verdict === 'later' ? a.verdict : null,
    via: str(a.via, 16),
  }
  // 只有 time 会带 value（新时���与次数），其余 kind 不允许借这个口子改配置。
  if (type === 'ask' && a.value && typeof a.value === 'object' && !Array.isArray(a.value)) {
    const v = {}
    if (Number.isFinite(Number(a.value.wakesPerDay))) v.wakesPerDay = Math.max(0, Math.min(4, Math.round(Number(a.value.wakesPerDay))))
    if (Array.isArray(a.value.window) && a.value.window.length === 2) {
      const w = a.value.window.map((x) => str(x, 5))
      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(w[0]) && /^([01]\d|2[0-3]):[0-5]\d$/.test(w[1]) && w[0] !== w[1]) v.window = w
    }
    if (Object.keys(v).length) out.value = v
  }
  return out
}

// ——— 动作表里的 normalize（2026-12-11，core-034）———
//
// 约定：normalize(raw, { type, text, refs }) => { text?, fields? }
//   - text：改写后的正文（不写就沿用 raw.text.trim()）；
//   - fields：要并进最终事件对象的额外字段（不写就是一个键都不多）。
// 它只做「字段长什么样」，不做「能不能写」——谁能写、要不要正文、refs 必不必填
// 全在 ACTIONS 那张表里。加一种新动作时，先看能不能直接复用下面某个收口。

function refusalFields(raw, { text }) {
  return { fields: { refuse: parseRefusal(text) } }
}

function grantFields(raw, { type }) {
  return { fields: { grant: normalizeGrant(type, raw.grant) } }
}

function askFields(raw, { type }) {
  return { fields: { ask: normalizeAsk(type, raw.ask) } }
}

function namedFields(raw) {
  const named = normalizeNamed(raw)
  return { text: named.name, fields: { named } }
}

function openqCloseFields(raw, { text, refs }) {
  // 老写法把 how 放在字段里；text 缺省时用它，老读者仍能读到一句。
  return { text: text || String(raw?.how ?? '').trim(), fields: normalizeOpenqClose(raw, refs) }
}

function absenceFields(raw) {
  // 真实冷落天数（按毫秒算）。deriveSelf 优先用它——用 day 差（哪个成长日写的）
  // 会在"同一天写两次 absence"时算出 0 天，是错的。没写就一个键都不多。
  return {
    fields: Number.isFinite(Number(raw?.days)) ? { days: Math.max(0, Math.round(Number(raw.days))) } : {},
  }
}

/**
 * replay 的 via（2026-12-11，core-034）：这次重演的情境（哪一轮、为什么重演）。
 *
 * 只是给人看的一句注记，不参与判断；没写就不落这个键，事件形状与老类型一样干净。
 */
function replayFields(raw) {
  const via = typeof raw?.via === 'string' ? raw.via.trim().slice(0, 120) : ''
  return { fields: via ? { via } : {} }
}
