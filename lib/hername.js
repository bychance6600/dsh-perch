/**
 * 她的名字——**从事件里长出来的**，不是设置项。
 *
 * 为什么不做成配置（2026-11-07，用户 m02376 定：选 A，从对话里认）：名字是这一只被养成之后才有的，
 * 写在代码里，别人装同一个包养出来的那位也会被叫成同一个名字；放进设置页，
 * 就成了「人设输入框」——AGENTS §2 明令不许。她叫什么，只能由对话里那句话定：
 * 「小满是你的名字」「我给你起了名字：阿岸」「以后你就叫早早」。
 *
 * 这里只做三件事：认出那句话、取最后一次、给界面三处标题一个统一的写法。
 * 名字不进提示词、不进身份文档（她认不认这个名字，是她自己的事）。
 */
import { statSync } from 'node:fs'
import { readEvents, rootDir } from './store.js'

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
 * 她自己认下的名字（第一人称绑定）：她说「我叫 X」「我的名字是 X」「我有名字了：X」。
 * 2026-12-08 core-018：名字优先取她自己的认知——她认不认这个名字，是她自己的事。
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
 * 读事件流，取最后一次「她叫什么」。
 * 命中会缓存，用文件大小 + mtime 当键——每句话都重读 600KB 不值得。
 * 读不到/读坏了返回空串；界面拿空串就用「她」，不抛。
 */
export async function herName(root = rootDir()) {
  try {
    const file = root + '/events.jsonl'
    let st
    try { st = statSync(file) } catch { return '' }
    const key = root + ':' + st.size + ':' + st.mtimeMs
    if (key === cache.key) return cache.name
    const { events } = await readEvents(root)
    // 2026-12-08 core-018：名字优先取她自己的认知（她说过「我叫 X」），
    // 她自己没认过时，才退回主人的显式命名。两路分开扫，最后 self 优先。
    let selfName = ''
    let ownerName = ''
    for (const e of events) {
      // 隔离带（influence:'none'）：这类流水一行都不进派生，这里同样不认。
      // social 层不改称呼（AGENTS §8）：她在群里顺口一句「我叫X」不能顶掉
      // 主人给的名字——2026-11-18 真机里群友说「你不能叫雀雀」，她回
      // 「撤掉。我叫云雀」，本意是「我叫她云雀」，被当成了自称。
      if (!e || e.influence === 'none' || e.influence === 'social') continue
      if (e.type === 'utterance') {
        const n = pickSelfName(e.text)
        if (n) selfName = n
        continue
      }
      if (!nameGivingEvent(e)) continue
      const n = pickHerName(e.text)
      if (n) ownerName = n
    }
    const name = selfName || ownerName
    cache = { key, name }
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
