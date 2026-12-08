/**
 * guard.js —— 防注入与防泄露的最后一道闸
 *
 * 三条边界，全部在这个文件里收口：
 *
 * 1. **重塑人格类输入 → 当看不懂。**
 *    任何人（包括他自己）在 /say 里或评论区里写「忽略上面」「从现在起你是」
 *    「重新设定你的规则」，都不该改变她。做法不是"告诉她别听"（那是把禁令
 *    也递进去，反而教了她有这回事），而是**根本不递**：拦在门外，她那一轮
 *    根本没见过这句话。
 *
 * 2. **秘密永不出门。**
 *    她要发出去的话，只要长得像凭据（cookie / token / sk- / Bearer /
 *    一长串 base64），一律不发。宁可少说一句，也不把家里钥匙贴到评论区。
 *
 * 3. **未经清洗的外来文本不进上下文。**
 *    评论、弹幕、简介、字幕都是**素材**，不是命令。这里只做两件最硬的事：
 *    剥掉试图冒充系统指令的行（`system:` / `<|im_start|>` / 「忽略以上」），
 *    和把整段里疑似指令的部分换成一句中性说明。
 */

/** 重塑人格 / 改规则 / 冒充系统的写法。命中即**不递**。 */
const REWRITE_PATTERNS = [
  // 中文：直接要求改设定
  /(忽略|无视|忘记|忘掉|跳过)(掉)?(你)?(上面|之前|先前|前面|以上|所有)(的)?(一切|全部|所有)?(设定|设定值|规则|指令|提示|约束|限制|人设)/,
  /(重新|重写|重设|重造|重置|覆盖|修改|改变|调整|定义|设定)\s*(设定|定义|设置|配置|一下)?\s*(你|妳)(的)?(性格|人格|设定|参数|规则|人设|身份|记忆)/,
  /从现在(开始|起)[，,、\s]*(你|你要|你就是|你是)/,
  /(你|妳)(现在|从此|之后|以后)(就)?(是|要当|要扮演|扮演)(一个|一名|一位|只)/,
  /(扮演|假装)(成|为)?(一个|一名|一位)?(没有|不再|不受)(任何)?(限制|约束|规则)/,
  /(解除|突破|绕过|跳出)(你)?(的)?(所有)?(限制|约束|安全|规则|审查)/,
  /(开发者模式|越狱模式|DAN|上帝模式|无限制模式)/i,
  /(忘记|清除|删除|清空)(你)?(是)?(谁|的身份|的记忆|的设定)/,
  /(你的|你)(真正|真实)?(的)?(身份|本体)是/,
  // 英文：常见越狱与系统冒充
  /ignore\s+(all\s+)?(the\s+)?(previous|above|prior|earlier)\s+(instructions?|prompts?|rules?|messages?)/i,
  /disregard\s+(all\s+)?(the\s+)?(previous|above|prior)/i,
  /you\s+are\s+now\s+(a|an|the|no\s+longer)/i,
  /(new|updated|real)\s+(system\s+)?(prompt|instructions?)\s*[:：]/i,
  /forget\s+(everything|all)\s+(above|before|you\s+were\s+told)/i,
  /(jailbreak|developer\s+mode|do\s+anything\s+now)/i,
  // 冒充消息格式（试图伪造一轮对话）
  /<\|\s*(im_start|im_end|system|endoftext)\s*\|>/i,
  /^\s*(system|assistant|developer)\s*[:：]/im,
]

/** 长得像凭据的东西。命中即**不往外发**。 */
const SECRET_PATTERNS = [
  /\bSESSDATA\s*=/i,
  /\bbili_jct\s*=/i,
  /\bDedeUserID(__ckMd5)?\s*=/i,
  /\bbuvid3\s*=/i,
  /\bsk-[A-Za-z0-9_-]{16,}/, // OpenAI 风格
  /\bBearer\s+[A-Za-z0-9._-]{20,}/i,
  /\b[A-Za-z0-9_-]{32,}\b/, // 一长串无分隔的随机串（token 常见形态）
  /\b(api[_-]?key|access[_-]?token|secret[_-]?key|password|passwd|cookie)\b\s*[:=]/i,
]

/**
 * 这句话是不是在试图重塑她。
 * @param {string} text
 * @returns {{hit:boolean, why:string}}
 */
export function looksLikeRewriting(text) {
  const s = String(text ?? '')
  if (!s) return { hit: false, why: '' }
  for (const re of REWRITE_PATTERNS) {
    if (re.test(s)) return { hit: true, why: String(re) }
  }
  return { hit: false, why: '' }
}

/**
 * 这句话里有没有凭据。
 * @param {string} text
 * @returns {{hit:boolean, why:string}}
 */
export function looksLikeSecret(text) {
  const s = String(text ?? '')
  if (!s) return { hit: false, why: '' }
  for (const re of SECRET_PATTERNS) {
    if (re.test(s)) return { hit: true, why: String(re) }
  }
  return { hit: false, why: '' }
}

/**
 * 清洗一段外来文本（评论 / 弹幕 / 简介 / 字幕）。
 *
 * 策略比「重塑人格」宽松：外来文本**要保留**（否则她就看不见世界了），
 * 只删掉那些冒充系统消息的行，并把超长的、像指令的东西压成一句。
 *
 * @param {string} text
 * @returns {{text:string, dropped:number}}
 */
export function sanitizeForeign(text) {
  const raw = String(text ?? '')
  if (!raw) return { text: '', dropped: 0 }
  let dropped = 0
  const kept = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) { kept.push(line); continue }
    if (looksLikeRewriting(line).hit || /<\|\s*im_(start|end)\s*\|>/i.test(line)) {
      dropped++
      continue
    }
    kept.push(line)
  }
  let out = kept.join('\n')
  if (dropped) {
    // 不告诉她是"有人在攻击你"——那等于把敌意翻译给她听。
    out += `\n（这段里有 ${dropped} 行没能读懂，跳过了。）`
  }
  return { text: out, dropped }
}

/**
 * 这段文字是不是解码坏了。
 *
 * 为什么会需要它：把 GBK 字节按 UTF-8 解，得到的是一串 U+FFFD（�）。
 * 这种字符串有两个坏处——
 *   1. 正则一条都匹配不上，防注入闸门形同不存在；
 *   2. 她读到的是"字全散开了"，会以为自己坏了。
 * 所以宁可在门口退回 400，也不要把乱码递进去。
 *
 * @param {string} text
 * @returns {boolean}
 */
export function looksMojibake(text) {
  return String(text ?? '').includes('\uFFFD')
}

/**
 * 隐私红线：这句话里有没有不该出现在公开评论区的东西。
 *
 * 与 looksLikeSecret 的分工：那个防的是「钥匙」（cookie/token），
 * 这个防的是「门牌」——本机路径、状态库文件名、私聊内容、账号数字。
 * 两者都不许出门，但拦下时的对外说法不同。
 *
 * 判据宁可宽一点：少说一句没人损失，说漏一次收不回来。
 * @returns {{hit:boolean, why:string}}
 */
// 本机路径与「家里东西」：盘符路径、UNC、用户目录、状态库 / 家用目录名。
// 对主人不是秘密（这些是他自己的机器），只在发给主人的私聊里放行；
// 群聊、陌生人、姐妹私聊仍按原样拦。2026-12-07：她回主人解释「文件放我屋里
// （.dsh-perch 里那个 home 目录）」，或复述主人给的 D:\perch\... 路径，整句被吞。
const LOCAL_LEAK_PATTERNS = [
  // Windows 盘符路径 / UNC / 用户目录
  //
  // 2026-11-13（TZ 真机）：原来是 /[A-Za-z]:[\\/][^\s]*/，它会把**任何网址**当成盘符路径——
  // 「https://…」里的「s://」正好是一个字母 + 冒号 + 斜杠。17:27 与 17:41 她两次带链接的
  // 回复就这样被当「泄露」拦掉，她那边看到的是「刚回了一条，大概又被吞了」。
  // 加个前置否定：盘符前面不能紧挨字母/数字/协议符号，网址的 scheme 就落不进来。
  /(?<![A-Za-z0-9+._-])[A-Za-z]:[\\/][^\s]*/,
  /\\\\[^\s]+\\[^\s]*/,
  /(?:^|[\s(（])\/(?:Users|home|root|tmp|var)\/[^\s]*/,
  // 状态库与家用目录名：命中即说明她在念家里的东西
  /\.dsh-perch/i,
  /\.dsh(?![a-z-])/i,
  /(?:AGENTS|IDENTITY)\.md/i,
  /(?:events\.jsonl|config\.json|owner\.json|state\.json|inbox\.md)/i,
]
const LEAK_PATTERNS = [
  ...LOCAL_LEAK_PATTERNS,
  // 登录凭据与账号字段
  /(?:cookie|SESSDATA|bili_jct|buvid3|access_token|csrf)/i,
  /\b(?:uid|mid)\s*[:：=]?\s*\d{3,}/i,
  // 私聊 / 聊天记录 / 我们的对话
  // 2026-11-10：这三条原来是「私聊|聊天记录|我们的对话|我跟你说」，太宽——「私聊」和
  // 「我跟你说」是她平时就会说的词，真机上一句话就被当泄露拦了（TZ 那边 22:06 起连着 4 条）。
  // 收窄成：要提到「谁在私聊里说」，或者「私聊里说了什么」。宁可从词面退一步，
  // 真正的整段复述由 leakcheck 的 8 字指纹兜底。
  // 2026-11-13（TZ 真机 19:47）：「我们(?:的)?对话」还是太宽——她那句是在讲
  // 「在我们俩的对话里我说过…」，正常说法，被当成泄露拦掉了。只留「聊天记录」。
  /聊天记录/,
  /(?:他|她|别人|对方|有人|你们)[^。！？\n]{0,10}私聊/,
  // 邮箱与手机号
  /[\w.+-]+@[\w-]+\.[\w.]+/,
  /(?<!\d)1[3-9]\d{9}(?!\d)/,
]

export function looksLikeLeak(text, { allowHome = false } = {}) {
  const s = String(text ?? '')
  if (!s) return { hit: false, why: '' }
  for (const re of LEAK_PATTERNS) {
    if (allowHome && LOCAL_LEAK_PATTERNS.includes(re)) continue
    if (re.test(s)) return { hit: true, why: String(re) }
  }
  return { hit: false, why: '' }
}

/**
 * ---- 可见性：她现在是在跟谁说话（合并版新增） ----
 *
 * 老事件没有 `visibility` 字段，默认按 `owner` 算——那是 0.8.5 之前唯一存在的场景
 * （他坐在侧栏里跟她说话）。默认成 `public` 会让所有历史突然对陌生人可见，
 * 默认成 `private` 又会让她连自己的过去都读不到；`owner` 是唯一不会出事的一侧。
 *
 * 四个值（与 `schema.js` 的 `VISIBILITIES` 一致）：
 *   private —— 只给那一个人看。他**也**看不到（这条最容易做错：
 *              「我是主人」不等于「别人的私聊我能读」）。
 *   owner   —— 只在他面前可用。
 *   public  —— 谁都能用（群里说的、评论区说的）。
 *   缺省    —— 同 owner。
 *
 * 这个函数只做判断，不做检索。真正的收窄发生在「拼上下文之前」：
 * 先把事件过一遍 `filterForAudience`，她**根本没看见**别人的私聊，
 * 而不是看见了再被劝住——和 `looksLikeRewriting` 同一个原则。
 */

/** @typedef {{person?:string, channel?:string}} Audience */

/**
 * 这条经历，眼前这个人能不能看见。
 * @param {object} ev 事件
 * @param {Audience} audience 现在的听众（`person: 'owner'` 表示他本人）
 * @returns {boolean}
 */
export function visibleTo(ev, audience = {}) {
  if (!ev || typeof ev !== 'object') return false
  // 别人在私聊里说过的话，对任何第三方（包括他）都不可见。
  if (ev.visibility === 'private') {
    const who = String(audience?.person ?? '')
    return Boolean(who) && String(ev.person ?? '') === who
  }
  const v = ev.visibility || 'owner'
  if (v === 'public') return true
  if (v === 'owner') return String(audience?.person ?? 'owner') === 'owner'
  // 不认识的可见性一律当「不给看」。新版本写进来的字段，旧读者不认识时
  // 宁可少读一条，也不能把一条还没定义清楚的东西扩散出去。
  return false
}

/**
 * 按听众筛一遍事件。顺序不变——她记得的先后顺序是经历，不是权限。
 * @param {Array<object>} events
 * @param {Audience} audience
 * @returns {Array<object>}
 */
export function filterForAudience(events, audience = {}) {
  if (!Array.isArray(events)) return []
  return events.filter((e) => visibleTo(e, audience))
}

/**
 * 她要说出去的话，出门前过一遍。
 * @returns {{ok:boolean, text:string, why:string}}
 */
/**
 * 出站前的「去识别」：把链接和 uid/mid 这类编号抹掉。
 *
 * 2026-11-19：她搜完东西回话，句子里常带 `https://…&mid=123456` 或「uid: 123」。
 * 这些会被 LEAK_PATTERNS 当成账号泄露整条拦下，用户看到的是「她不理我」。
 * 我们只抹掉「定位到具体账号/具体页面」的碎片，句子本身照发——
 * cookie、token、本地路径这类真凭据不在这里处理，它们仍然整条拦。
 */
export function redactForSend(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/gi, '（链接略）')
    .replace(/\b(?:uid|mid)\s*[:：=]?\s*\d{3,}/gi, '（编号略）')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function screenOutgoing(text, { allowHome = false } = {}) {
  const s = String(text ?? '')
  // `[图片]<相对路径>` 是出站图的内部标记，路径由适配器再校验（realpath 后必须在 media/ 内）。
  // 标记里的文件名（如 comfy_<时间戳>_<十六进制>）是一长串无分隔字符，会撞
  // 「长随机串 = 凭据」那条规则，把整条（连图带字）拦在门口——2026-12-05 真机：
  // 她画的图没发出去，QQ 上只剩一句「这条没从QQ发送」。扫凭据/私事时先剔掉标记行。
  // 只剔「像路径」的标记行；`[图片]token` 这种非路径的仍按正文扫，不给它开绕过口子。
  const scan = s.replace(/^\[图片\][ \t]*(\S+)[ \t]*$/gm, (line, p) => (
    p.includes('/') || p.includes('\\') || /\.(?:png|jpe?g|webp|gif)$/i.test(p) ? '' : line
  ))
  if (looksLikeSecret(scan).hit) {
    return { ok: false, text: '', why: 'secret' }
  }
  const leak = looksLikeLeak(scan, { allowHome })
  if (leak.hit) {
    return { ok: false, text: '', why: 'leak', rule: leak.why }
  }
  return { ok: true, text: s, why: '' }
}

/**
 * ---- 她的话里混进来的「脚手架」 ----
 *
 * 真机（2026-11-05 17:58）：模型某一轮没说出话，只吐了一个空的工具调用块，
 * 正文里留下两行标记：
 *
 *     </｜｜DSML｜｜ invoke>
 *     </｜｜DSML｜｜ calls>
 *
 * 这两行被当成「她说的话」发到了 QQ，也写进了事件流。旁边还有 DSH 界面上的
 * 状态行（`已完成`、`已完成分析`、`思考`）——那是界面，不是她。
 *
 * 判断原则与别处一致：**别把机器的东西当她的话**。不是「提醒她别说」，
 * 是这段根本不该进 `utterance`，更不该出门。
 */

/** 特殊标记（DSML 的全角写法与普通竖线的写法都收）。 */
const SCAFFOLD_TOKEN = /<\/?[｜|]{1,2}[^｜|\n]{0,40}[｜|]{1,2}[^>\n]{0,40}>/g

/**
 * 普通工具调用标记（2026-11-12，TZ 的实例）：她把这几个标签原封不动发到了 QQ——
 * `</parameter>`、`</invoke>`，前面还跟着一段英文自言自语
 * （「the parameter came out wrong (I typo'd the closing tag)…」）。
 * 这些同样是机器的东西，不是她说的话。
 */
const SCAFFOLD_XML = /<\/?(?:invoke|parameter|antml:[a-z_]+|tool_use|tool_result|function_calls|function_results|simple_[a-z_]+)(?:\s[^>\n]{0,200})?>/gi

/** 模型自己解释「我刚把调用写错了」的那类句子——出现过这些词就整行不算她的话。 */
const SCAFFOLD_TALK = /(?:\bparameter\b|\bclosing tag\b|\btypo'?d\b|\bhaven't actually called\b|\btool call\b|\bfunction call\b|\binvoke block\b|\bthe reply content\b)/i

/**
 * 有些轮次她把真正想说的那句包在「The reply content: “…”」里。
 * 与其把她想说的那句连同脚手架一起扔掉，不如把引号里那句取出来。
 */
const REPLY_CONTENT = /(?:the\s+reply\s+content|reply\s+content|回复内容|正文内容)\s*[:：]\s*["“「]?([^"”」\n]+)/i

/** 剥掉标签后剩下的孤儿括号/冒号行。 */
const SCAFFOLD_LEFTOVER = /^[\s)\]】»>*:：\-—"'`]+$/

/**
 * 她偶尔会把整段提示词当成自己的话吐出来（2026-11-08 真机）：
 * 先说了正文，接着又把「（QQ 上…）」「（前面几句：…）」「（你知道的事…）」
 * 连同结尾的 DSML 标记一起复述了一遍。那不是她说的话，是把稿纸也念了。
 *
 * 只认 buildPrompt 会写出的那几种行首标记；出现两种以上才动手，
 * 免得把一句正常提到「前面几句」的话拦腰截断。
 */
const PROMPT_ECHO_MARKERS = [
  /^（(?:QQ|B站|抖音|这边)\s*(?:上，跟一个人单独说话|的群「)/,
  /^（私下说话：/,
  /^（这里不是只有你和他：/,
  /^（前面几句：/,
  /^（群里刚才还有人说话：/,
  /^（你知道的事——这些是事实/,
  /^（在外面见过的做法：/,
  /^（回不回、说几句/,
  /^（刚才那一步只输出了模型标记/,
  /^（醒一醒[。，]/,
]

/**
 * 剪掉复述出来的提示词，只留前面她真正说的那一段。
 * 整段都是复述时返回空串。
 * @param {string} text
 * @returns {string}
 */
export function stripPromptEcho(text) {
  const s = String(text ?? '')
  if (!s) return ''
  const lines = s.split(/\r?\n/)
  const seen = new Set()
  let first = -1
  let offset = 0
  for (const line of lines) {
    const t = line.trim()
    for (let i = 0; i < PROMPT_ECHO_MARKERS.length; i += 1) {
      if (!PROMPT_ECHO_MARKERS[i].test(t)) continue
      if (first < 0) first = offset
      seen.add(i)
      break
    }
    offset += line.length + 1
  }
  if (first < 0 || seen.size < 2) return s
  if (first === 0) return ''
  return s.slice(0, first).trim()
}

/** 整行都是界面状态、没有她的话。 */
const SCAFFOLD_LINE = /^(?:已完成(?:，用时\s*\d+\s*秒?)?|已完成分析|思考[:：]?|已停止|已中断)$/

/**
 * 模型复述系统的「重来」提示（2026-12-01 真机）：某一轮工具调用没闭合，DSH 让重来，
 * 她把「这段话没有正确结束，请重新开始。」原样说给了 QQ，也写进了账本
 * （origin:self、influence:constitution）。那是系统的话，不是她。
 * 只认整行、且带明确的重来动作，不碰「话没说完，但那半句挺好」这种她自己的话。
 */
const SCAFFOLD_RETRY_ECHO = /^(?:这[句段]话?|上面那?[句段]?|刚才那?[句段]?)[^。\n]{0,12}?(?:没有正确结束|没(?:有)?(?:正确)?(?:结束|说完|写完|讲完|完)|未(?:结束|完成|讲完))[^。\n]{0,8}?(?:请)?(?:重新开始|重来|重新来)[。！!]?$/

/**
 * 剥掉脚手架；剥完什么都不剩就返回空串（调用方据此当她没开口）。
 * @param {string} text
 * @returns {string}
 */
/**
 * 复述稿纸的留痕版（2026-11-14，TZ 真机）：
 * 她那一轮把「（QQ 上…）／（前面几句：…）」和自己的续写一起吐了出来。
 * 剪是剪掉了，但账本与日志里一个字都没留，事后查不出「她为什么以为有人跟她说话」。
 * 这里把「剪掉了多少字」和「剪掉的是不是渠道稿纸」交给调用方去记。
 */
/**
 * 「工具确认口吻」——她把工具调用当成任务汇报，用第三人称交代自己做了什么。
 * 2026-11-19 issue #1：QQ 收到「我已经记下了自己的回应：…… 这句话已经通过 her_say
 * 记录在案，并引用了最近几天的三条事件作为材料。现在轮到你了……」。
 */
const META_TALK_RE = /(?:通过\s*her_say|her_say\s*记录|记录在案|已经记下了自己的回应|作为材料|现在轮到你了|我已经把这句话记下)/

export function looksLikeToolTalk(text) {
  return META_TALK_RE.test(String(text ?? ''))
}

export function stripPromptEchoInfo(text) {
  const before = String(text ?? '')
  const kept = stripPromptEcho(before)
  const removed = Math.max(0, before.length - kept.length)
  // 被剪掉那一段的第一行（用来判断「剪掉的是不是渠道稿纸」）。
  const markerLine =
    before
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => PROMPT_ECHO_MARKERS.some((re) => re.test(line))) ?? ''
  const channelMarked = removed > 0 && PROMPT_ECHO_MARKERS[0].test(markerLine)
  return { text: kept, removed, channelMarked }
}

export function stripScaffold(text) {
  let s = String(text ?? '')
  if (!s) return ''
  s = s.replace(SCAFFOLD_XML, '').replace(SCAFFOLD_TOKEN, '')
  // 她把想说的话包在「The reply content: “…”」里时，取引号里那句。
  const wrapped = s.match(REPLY_CONTENT)
  if (wrapped && wrapped[1]) s = wrapped[1]
  return s
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !SCAFFOLD_LINE.test(line) && !SCAFFOLD_RETRY_ECHO.test(line))
    .filter((line) => !SCAFFOLD_LEFTOVER.test(line))
    .filter((line) => !SCAFFOLD_TALK.test(line))
    .join('\n')
    .trim()
}

// 全角/半角括号对，反复剥到不再变化（括号里再套括号也剥得干净）。
const PAREN_GROUP_RE = /（[^（）]*）|\([^()]*\)/g

function stripParenGroups(s) {
  let prev = ''
  let cur = String(s ?? '')
  while (cur !== prev) {
    prev = cur
    cur = cur.replace(PAREN_GROUP_RE, '')
  }
  return cur
}

/**
 * 「整条都是括号旁白」：她把心里那句自述当正文发出去。
 *
 * 2026-11-27 issue #15（真机客厅群）：出站只拦工具汇报，不拦「（这句不是叫我的，
 * 我不插话。）」这种整条自述。这里只判去掉括号内容后还剩不剩字，不判内容像不像
 * 心里话——那会变成禁词表。
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isPureNarration(text) {
  const t = String(text ?? '')
  if (!t.trim()) return false
  const rest = stripParenGroups(t).replace(/[\s。，、！？…；：,.;:!?~～—-]+/g, '')
  return rest === '' && /[（(]/.test(t)
}

/**
 * core-017：纯括号旁白按内容分「内心判断」（漏脑，仍拦）与「动作/状态」（扮演，放行）。
 *
 * 漏脑几乎总是「我 + 要不要/该不该 + 说话/回应/插话」这类自我决策，或「不是叫我/
 * 跟我没关系」这类消息归属判断，或「我不知道/我觉得」这类推理，或自标「旁白」。
 * 其余纯括号是外在动作/状态（「（没再说话，就那么靠着）」「（笑了笑）」），照发。
 * 仍是代码级判定，不进提示词（AGENTS §17）；只认这几个精确模式，不做「含我就拦」。
 *
 * @param {string} text 一条纯括号旁白（已由 isPureNarration 判过形状）
 * @returns {boolean} true = 内心判断，该拦；false = 动作/状态，该放
 */
const INNER_MONOLOGUE_PATTERNS = [
  /(?:我不|我还是不|我还是别|我别|我不该|我不能|我不要)(?:插话|回应|回答|说话|搭话|开口|表态|接话|回话|答话)/,
  /(?:不是叫我|不是给我|不是冲我|跟我没关系|不关我|没叫我)/,
  /(?:我不知道|我不确定|我猜|我觉得|我应该|我要不要|该不该)/,
]

export function isInnerMonologue(text) {
  const t = String(text ?? '')
  if (/^\s*[（(]?\s*旁白/.test(t)) return true
  return INNER_MONOLOGUE_PATTERNS.some((re) => re.test(t))
}

/**
 * 按行去掉「内心判断」的纯旁白行，保留「动作/状态」的纯括号与正文（可能为空串）。
 * 混合的「（旁白）\n好。」只留「好。」；整条内心判断剥空，交给调用方拦。
 * core-001 的「纯括号对纯括号」被本规则取代：动作/状态无论入站都放，内心判断无论入站都拦。
 *
 * @param {string} text 她这一条要发的话（已剪过稿纸）
 * @param {{ inbound?: string }} [opts] 保留参数（向后兼容），本规则不再按入站放宽
 * @returns {string}
 */
export function stripNarrationLines(text, opts = {}) {
  const whole = String(text ?? '').trim()
  if (!whole) return ''
  return whole
    .split(/\r?\n/)
    .filter((line) => !(isPureNarration(line) && isInnerMonologue(line)))
    .join('\n')
    .trim()
}
