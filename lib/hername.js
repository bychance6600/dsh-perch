/**
 * 她的名字——**从事件里长出来的**，不是设置项。
 *
 * 为什么不做成配置（2026-11-07，用户 m02376 定：选 A，从对话里认）：名字是这一只被养成之后才有的，
 * 写在代码里，别人装同一个包养出来的那位也会被叫成同一个名字；放进设置页，
 * 就成了「人设输入框」——AGENTS §2 明令不许。她叫什么，只能由对话里那句话定：
 * 「小满是你的名字」「我给你起了名字：阿岸」「以后你就叫早早」。
 *
 * 这里做四件事：严格认出那句命名、把名字**落定**成一条 named（只追加）、
 * 读最后一条 named、给界面三处标题一个统一的写法。
 * 名字不进提示词、不进身份文档（她认不认这个名字，是她自己的事）。
 *
 * 2026-12-11 core-030：名字机制 v2。以前每次启动都把全账本重猜一遍、谁最后像名字谁赢，
 * 一句闲话就能改称呼（修了 8 次都是在补黑名单）；现在命名发生的那一刻写一条 named，
 * 之后只读最后一条。旧账本第一次读时懒回填一条，不回写旧行（AGENTS §5：只能追加）。
 */
import { statSync } from 'node:fs'
import { appendEvent, readEvents, rootDir } from './store.js'

/** 不可能是名字的词：「你/我/他」「名字」「什么」这类代词与虚词。 */
const NAME_STOP = new Set([
  '你', '妳', '我', '他', '她', '它', '我们', '你们', '他们', '名字', '什么', '谁', '哪个',
  '这个', '那个', '一个', '一个人', '自己', '这样', '那样', '怎么', '如何', '啥', '吧', '啊',
  '这', '那', '哪', '这名字', '那名字',
  // 亲属称谓不是名字（2026-11-24：主人说「我不是一定要让你叫姐姐」，被认成了她的名字，
  // 会话标题跟着变成「跟姐姐说话」。称呼是关系，名字是名字，两件事。）
  '姐姐', '妹妹', '哥哥', '弟弟', '姐姐妹妹', '亲人', '妈妈', '爸爸', '孩子', '女生', '女孩',
])

/** 名字尾巴上常见的语气词/助词，剪掉再判。 */
const NAME_TAIL = /[吧啊呀哈呢嘛哦呗啦]+$/

/** 动词/副词开头、量词/趋向结尾的候选不是名字。
 *  2026-12-09 core-022（云湄账本真实误抽）：「还要我叫几遍？」抽出「几遍」，
 *  同批还有「不出口」「得出口」「成雀雀」「进去」。 */
const NAME_VERB_HEAD = /^[不没别要还想会能把让给对和跟就才都又再得的成进出起来去往从向]/
const NAME_COUNT_TAIL = /(?:遍|次|回|声|句|下)$/

/** 名字不会以「过来/回去/一下」这类动词或趋向补语收尾——那是「叫你+动作」，不是名字。
 *  2026-12-05 云雀实例：「我把湄湄给你叫过来？」被抽成「过来」，
 *  工作区跟着变成「过来的家」、会话变成「跟过来说话」（同 derive.js 的 NAME_VERB_TAIL）。 */
const NAME_VERB_TAIL = /(?:回去|出去|过来|起来|下来|下去|一下|一顿|一声|一句|一遍|闭嘴|住手|说完|听见|看着|干活)$/

/** 说话人在自我介绍／转述别人（「我叫……」）：这种句子后面的「你叫/你就叫」不是命名。
 *  2026-12-08 core-018：云湄 2026-12-05 一条私聊「我叫云湄，你叫老大」把她的名字带成「老大」。 */
const NAME_SELF_INTRO = /我叫\s*[^\s，。！？、,.!?」”"']{1,6}/

/** 「把我叫醒」「你叫我雀雀」里的「我叫」不是自称：前面是致使/被动/称呼标记时不算。 */
const NAME_CAUSATIVE_BEFORE = /[把被让给管叫喊使请要求催等对跟和与替为是]$/

/** 引号对话块的位置（「…」/“…”/""/''）。只用来挡「整句是台词」的匹配：名字紧跟引号开头（「小满」）仍算。 */
function insideDialogue(s, idx) {
  const q = String.fromCharCode(39) // ASCII 单引号
  const pairs = [['「', '」'], ['“', '”'], ['"', '"'], [q, q]]
  for (const [open, close] of pairs) {
    let i = 0
    while (i < s.length) {
      const a = s.indexOf(open, i)
      if (a < 0) break
      const b = s.indexOf(close, a + 1)
      if (b < 0) break
      if (idx > a && idx < b) return true
      i = b + 1
    }
  }
  return false
}

/** 候选名清洗：语气词、长度、停用词、动词尾、动词/量词短语、代词残留。通过返回名字，不通过返回 null。 */
function cleanName(raw) {
  let name = String(raw ?? '').trim().replace(NAME_TAIL, '')
  if (!name || name.length > 6) return null
  if (NAME_STOP.has(name)) return null
  if (NAME_VERB_TAIL.test(name)) return null
  if (NAME_VERB_HEAD.test(name)) return null
  if (NAME_COUNT_TAIL.test(name)) return null
  if (/[你我他她它的了是在有叫名字]/.test(name)) return null
  return name
}


/**
 * 名字机制 v2 的严格判定（2026-12-11，core-030）。
 *
 * 旧路（pickSelfName / pickHerName）是**文本搜索**：整串里任意位置像名字就算，
 * 于是「你问我叫老大」「我叫老大一声」「他问我叫老大还是老二」都能把名字带偏，
 * 每修一次只能补一个黑名单词，追不上语料。
 *
 * 新路是**整句结构**：先把话切成小段（句号/问号/感叹号/分号/逗号/顿号/换行/空白），
 * 每一段必须整段就是命名句——名字后面多一个字都不算。闲话进不来，方向安全
 * （代价是转述形如「我说我叫云湄」会漏认，不认就不改名，比认错强）。
 *
 * owner 的三种命名形（白名单，别放宽）：
 *   你就叫 X / 你以后就叫 X / 从今天起你就叫 X
 *   X 是你的名字 / X 就是你的名字
 *   我给你起了名字：X / 替你取名叫 X
 * 注意：裸「你叫 X」不认（core-018：闲聊里提一句就改名）。所以上面的「就」是必留的。
 *
 * self 的三种自述形：
 *   我叫 X / 我的名字是 X / 我有名字了：X
 */
const NAMED_SPLIT = /[。！？!?；;，,、\n\r]+/

const NAMED_OWNER_PATTERNS = [
  // 你就叫 X / 你以后就叫 X / 你从现在起叫 X（「就」或时间状语至少有一个）
  /^你(?:(?:以后|今后|从今以后|从今|从现在起|从今天起)(?:就)?|就)叫(.+)$/,
  // 以后你就叫 X / 从今天起你就叫 X（时间状语在句首）
  /^(?:以后|今后|从今以后|从今|从现在起|从今天起)(?:你|妳)(?:就)?叫(.+)$/,
  // X 是你的名字 / X 就是你的名字
  /^(.+?)(?:就是|是)(?:你|妳)(?:的)?名字$/,
  // 我给你起了名字：X / 替你取名叫 X / 给你起名 X（前面的「我」可有可无）
  /^我?(?:给|替)(?:你|妳)(?:起|取)(?:了)?(?:个|一个)?名(?:字)?(?:叫|是|：|:)?(.+)$/,
]

const NAMED_SELF_PATTERNS = [
  // 我的名字是 X / 我的名字叫 X
  /^我(?:的)?名字(?:是|叫)(.+)$/,
  // 名字定了：X（她自己在对话里把名字定下来，2026-11-14 云湄账本的真实写法）
  /^名字定了(?:[：:])?(.+)$/,
  // 我有名字了：X / 我有名字了 X
  /^我有名字了(?:[：:])?(.+)$/,
]

// 2026-12-11 core-030 返工：**不认「我叫 X」**。
// 中文里「我叫老大」天然有两种读法——自报名字，或「我叫（你）老大」（称呼）。
// 她的真实原话（2026-12-10 云湄账本）就是「在那之前，我叫老大。这不是敷衍，是没东西可叫」
// ——那是她在说怎么称呼他，不是她的名字；旧规则把它当命名，家名就成了「老大的家」。
// 任何形状规则都消不掉这个歧义，所以自述通道只认带「名字」二字的正式句。
// 代价：只说过「我叫X」的账本认不出名字 → 退回「她的家」，由主人一句显式命名补上（漏认是安全方向）。

/** 切分句：除了标点，还在空白处断开——「是的 小满是你的名字 雀雀是……」每段单独判。 */
function namedSegments(text) {
  const out = []
  for (const chunk of String(text ?? '').split(NAMED_SPLIT)) {
    for (const piece of chunk.split(/\s+/)) {
      // 句首的省略号/破折号不算内容：「……我叫云湄」是真自述。
      const seg = piece.replace(/^[….·\-—–]+/, '').trim()
      if (seg) out.push(seg)
    }
  }
  return out
}

/** 名字候选：去掉成对引号、句末残留标点；还剩别的字就按 cleanName 判（它会挡动词/量词/停用词）。 */
function namedCandidate(raw) {
  let name = String(raw ?? '').trim()
  const pairs = [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"'], [String.fromCharCode(39), String.fromCharCode(39)]]
  for (const [open, close] of pairs) {
    if (name.length > open.length + close.length && name.startsWith(open) && name.endsWith(close)) {
      name = name.slice(open.length, name.length - close.length).trim()
    }
  }
  // 还带引号说明是台词/引用，不是命名，不认。
  if (/[「」『』“”"']/.test(name)) return null
  name = name.replace(/[。！？!?；;，,、…\.\s]+$/, '')
  if (!name) return null
  return cleanName(name)
}

/**
 * 从一句话里严格认一次命名。认不出返回 null。
 *
 * @param {string} text 原话
 * @param {'owner'|'self'} kind owner=主人给她起名；self=她自己认下
 * @returns {{name: string, via: string} | null} via 是触发的那一段原话（落进 named.via）
 */
export function pickNamed(text, kind = 'owner') {
  const patterns = kind === 'self' ? NAMED_SELF_PATTERNS : NAMED_OWNER_PATTERNS
  for (const seg of namedSegments(text)) {
    for (const re of patterns) {
      const m = re.exec(seg)
      if (!m) continue
      const name = namedCandidate(m[1])
      if (name) return { name, via: seg }
    }
  }
  return null
}


/**
 * 她自己认下的名字（第一人称绑定）：她说「我叫 X」「我的名字是 X」「我有名字了：X」。
 * 2026-12-08 core-018：名字优先取她自己的认知——她认不认这个名字，是她自己的事。
 *
 * 2026-12-11 core-030：herName 不再用它做判定（改用 pickNamed 的整句结构）；
 * 这个导出留给老调用方与既有用例，行为不变。
 */
export function pickSelfName(text) {
  const s = String(text ?? '')
  if (!s) return null
  // 2026-12-09 core-022：只靠候选名黑名单收窄（动词/量词短语不是名字），
  // 不再要求「我叫」必须句首——她的语料用「……」断句，「……我叫云湄」是真自述。
  const patterns = [
    /我叫\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
    /我(?:的)?名字(?:是|叫)\s*[：:]?\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
    /我有名字了\s*[：:]?\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
  ]
  for (const re of patterns) {
    // matchAll 扫完整串：前面的「我叫几遍」被黑名单挡掉时，后面真有一句「我叫云湄」仍能认出来。
    const g = new RegExp(re.source, 'g')
    for (const m of s.matchAll(g)) {
      if (insideDialogue(s, m.index)) continue // 台词里的自称不算
      // 「或者把我叫醒」里的「我叫醒」不是自称（2026-12-10 真机）。
      if (re.source.startsWith('我叫')) {
        const before = s.slice(Math.max(0, m.index - 1), m.index)
        if (NAME_CAUSATIVE_BEFORE.test(before)) continue
      }
      const n = cleanName(m[1])
      if (n) return n
    }
  }
  return null
}

/**
 * 从一句话里认她自己的名字（主人的显式命名）。认不出返回 null。
 *
 * 与 lib/derive.js 的 pickName 不是一回事：那个认的是**他**的名字
 * （「我以后称呼你叫阿岸」里的阿岸是他）——两套正则不能混，
 * 混了就会出现「她把自己的名字当成对他的称呼」。
 *
 * 2026-12-08 core-018：裸写的「你叫 X」不再算命名（闲聊里提一句就改名），
 * 只认显式命名；且句子里有「我叫…」自我介绍/转述时，「你叫」后面的不算。
 */
export function pickHerName(text) {
  const s = String(text ?? '')
  if (!s) return null
  const patterns = [
    // 小满是你的名字 / 小满就是你的名字
    /([^\s，。！？、,.!?」”"']{1,8}?)(?:就是|是)(?:你|妳)(?:的)?名字/,
    // 我给你起了名字：小满 / 替你取名叫阿岸 / 我给你取名叫鱼欣（2026-11-12：中间没有「名字」二字）
    /(?:给|替)(?:你|妳)(?:起|取)(?:了)?(?:个|一个)?名字\s*(?:是|叫|：|:)?\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
    /(?:给|替)(?:你|妳)(?:起|取)(?:了)?(?:个|一个)?名\s*(?:叫|是|：|:)\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
    // 以后你就叫阿岸 / 你以后就叫阿岸 / 从今天起你就叫鱼欣 / 以后就叫阿岸
    /(?:你|妳)(?:以后|今后|从今以后|从今|从现在起|从今天起)(?:就)?叫\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
    // 「你」必须出现：无主语的「以后就叫外卖吧」不算命名（2026-12-08 r1 BLOCK-1）
    /(?:以后|今后|从今以后|从今|从现在起|从今天起)(?:你|妳)(?:就)?叫\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
    // 你就叫阿岸（有「就」，算显式；裸「你叫 X」不算——2026-12-08 core-018）
    /(?:你|妳)就叫\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
    // 我有名字了：小满 / 我的名字是阿岸（她自己说的；主人转述时同样按显式处理）
    /我(?:有名字了|的名字(?:是|叫))\s*[：:]?\s*[「“"']?([^\s，。！？、,.!?」”"']{1,8})/,
  ]
  for (const re of patterns) {
    const m = re.exec(s)
    if (!m) continue
    if (insideDialogue(s, m.index)) continue // 台词里的命名不算
    // 「我以后称呼你叫阿岸」是她在决定怎么叫他，不是给他自己起名。
    // 「我不是一定要让你叫姐姐」是在说关系，不是命名（2026-11-24）。
    const before = s.slice(Math.max(0, m.index - 8), m.index)
    if (/(称呼|喊|称你|管你叫|当作|当成|算作|外号|昵称|让你|要你|希望|想叫|不是|不用|别)$/.test(before)) continue
    // 句子里先说了「我叫…」（自我介绍/转述别人），后面的「你叫/你就叫」不当作命名。
    if (NAME_SELF_INTRO.test(s) && m.index > s.search(NAME_SELF_INTRO)) continue
    const n = cleanName(m[1])
    if (n) return n
  }
  return null
}

/** 最近一次被命名的结果，按 events.jsonl 的大小 + mtime 缓存。 */
let cache = { key: '', name: '' }

/**
 * 这句话有没有资格给她起名。
 *
 * 只认两种人（2026-11-07 真机复算时发现的误认）：
 *   - **他自己**说的：宿主对话（没有 channel）或私聊（visibility private）。
 *     群里别人一句「你叫小雀」不能改她的名字——那是群友的玩笑，不是命名。
 *   - **她自己**认下来的那句「我有名字了：小满」。她复述别人的话时不认。
 */
export function nameGivingEvent(e = {}) {
  const text = String(e?.text ?? '')
  if (!text) return false
  if (e.type === 'heard') {
    // 别人的私聊不能给她起名：2026-12-05 云雀实例被云湄一条私聊
    // 「我叫云湄，你叫老大」带偏成「老大」，标题变成「跟老大说话」。
    // 只认主人自己的话——guest / social 都不算。
    if (String(e.origin ?? '') === 'guest' || String(e.influence ?? '') === 'social') return false
    const ch = String(e.channel ?? '')
    if (!ch || ch === 'dsh') return true
    return String(e.visibility ?? '') === 'private'
  }
  if (e.type === 'utterance') return /我有名字了/.test(text)
  return false
}

/**
 * 读事件流，取「她现在叫什么」。
 *
 * 2026-12-11 core-030 改结构：名字**只读最后一条 named**（落定记录），不再每次
 * 启动把全账本重猜一遍。旧账本没有 named 时，按严格判定（pickNamed）扫一遍历史，
 * 把最后一次能认出的命名**补写成一条 named**（懒回填）——只追加、不改旧行。
 * 回填后账本末尾就有一条 named，再跑第二遍不会再多写（幂等：只有「比最后一条
 * named 更新」的严格命名才回填，回填完它自己就成了最后一条）。
 *
 * 闲话不改名字：`你问我叫老大` 之类既不是整句命名形，也没有 named，
 * 落定之后只在 named 里取，所以名字不会被带偏。
 *
 * 命中会缓存，用文件大小 + mtime 当键——每句话都重读 600KB 不值得。
 * 读不到/读坏了返回空串；界面拿空串就用「她」，不抛。回写失败也只影响下次再试，
 * 不影响这次读出来的名字。
 */
export async function herName(root = rootDir()) {
  try {
    const file = root + '/events.jsonl'
    let st
    try { st = statSync(file) } catch { return '' }
    const key = root + ':' + st.size + ':' + st.mtimeMs
    if (key === cache.key) return cache.name
    const { events } = await readEvents(root)

    /** 最后一条 named：{ index, name } */
    let settled = null
    /** 比最后一条 named 更新的严格命名：{ index, name, source, via } */
    let pending = null
    for (let i = 0; i < events.length; i++) {
      const e = events[i]
      if (!e || !e.type) continue
      if (e.type === 'named') {
        // 老/坏数据里 named 可能只有 text：名字以 named.name 为准，退一步用 text。
        const nm = String(e.named?.name ?? e.text ?? '').trim()
        if (nm) settled = { index: i, name: nm }
        // 落定之后、这条 named 之前的命名都不再算数。
        pending = null
        continue
      }
      // 隔离带（influence:'none'）：这类流水一行都不进派生，这里同样不认。
      // social 层不改称呼（AGENTS §8）：她在群里顺口一句「我叫X」不能顶掉
      // 主人给的名字——2026-11-18 真机里群友说「你不能叫雀雀」，她回
      // 「撤掉。我叫云雀」，本意是「我叫她云雀」，被当成了自称。
      if (e.influence === 'none' || e.influence === 'social') continue
      let hit = null
      if (e.type === 'utterance') hit = pickNamed(e.text, 'self')
      else if (nameGivingEvent(e)) hit = pickNamed(e.text, 'owner')
      if (hit) pending = { index: i, name: hit.name, via: hit.via, source: e.type === 'utterance' ? 'self' : 'owner' }
    }

    let name = settled ? settled.name : ''
    let appended = false
    if (pending) {
      name = pending.name
      const src = events[pending.index] ?? {}
      const day = Number.isInteger(src.day) ? src.day : 0
      const stage = Number.isInteger(src.stage) ? src.stage : 1
      try {
        await appendEvent(
          { type: 'named', named: { name: pending.name, source: pending.source, via: pending.via } },
          { day, stage, source: 'system' },
          root,
        )
        appended = true
      } catch {
        // 回填失败（盘满、只读、校验拒收）不影响这次读出来的名字；文件再变会重试。
      }
    }

    if (appended) {
      // 回填让文件变大：缓存键重算一次，不然下一秒又整本重读。
      try {
        const st2 = statSync(file)
        cache = { key: root + ':' + st2.size + ':' + st2.mtimeMs, name }
      } catch {
        cache = { key: '', name }
      }
    } else {
      cache = { key, name }
    }
    return name
  } catch {
    return ''
  }
}

/** 工作区名：有名字就叫「小满的家」，没有就叫「她的家」。 */
export function workspaceTitle(name = '') {
  return name ? name + '的家' : '她的家'
}

/** 会话名：有名字叫「跟小满说话」，没有叫「跟她说话」。 */
export function sessionTitle(name = '') {
  return name ? '跟' + name + '说话' : '跟她说话'
}

/** 设置页签：有名字就叫名字，没有就叫「她」。 */
export function navLabel(name = '') {
  return name || '她'
}
