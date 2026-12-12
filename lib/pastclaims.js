/**
 * pastclaims.js —— 0.5.0 M2：出门前把「关于过去的断言」降级成问句。
 *
 * M1 已经把旧事放进上下文；她仍说「我没这段」时，错的是措辞不是立场：
 * 只换掉断言那一句，不提检索，不下「没有」的结论。宁可少拦。
 */

/** 三档人话。有检索结果但不肯定时用 HINT，绝不顺着说「没有」。
 *
 * 2026-12-13 core-045（主树修完同步到本副本）：ABSENT 原来是「这个我真想不起来了，你从头说一句？」——
 * 那句听起来像「我没收到你的话」，而不是「这段记忆我没把握」。降成和 SOFT 同一档的问法。
 */
export const CLAIM_ABSENT = '这句我记不清了，你提我一句？'
export const CLAIM_SOFT = '我记不太清，你提我一句？'
export const CLAIM_HINT = '我有点印象，但说不准，你提我一句？'

export const CLAIM_LINES = [CLAIM_ABSENT, CLAIM_SOFT, CLAIM_HINT]

/**
 * weak 的句式（第一次/唯一一次）单独拎出来：它们本身不否定什么，
 * 只有落在一句讲过去的话里才像断言（「去年第一次去」），否则不拦。
 */
const PAST_CUE = /(?:那次|上回|上次|之前|以前|曾经|当时|那时候|那天|去年|前年|小时候|说过|提过|约过|答应过)/

/**
 * 真账本回放出来的误伤句式（2026-11-30，1357 条 utterance / 38 次命中）：
 * 它们含否定词，但不是「关于过去的事」的断言。宁可少拦——这一条不改。
 */
const SKIPS = [
  // 定语：「替我说一句我没说过的话」，不是在断言自己没说过。
  /(?:我没说|我没有说|我没做|我没答应|我没见|我没听)[^。！？!?…]{0,4}的(?:话|事|东西)/,
  // 听见 / 听懂，是通道和理解，不是过去发生过什么。
  /我没听(?:见|明白|懂|清|出来)/,
  /我没听过声音/,
  /从没听见/,
  /没见过原话/,
  /没有说出口的/,
  // 用词：「我没用『它』说自己」。
  /我没用[「“‘']/,
  // 自己长什么样，账本里没有，问了也补不上。
  /我没见过自己/,
  // 自责口气：「我没做什么好事」。
  /我没(?:做|干)什么/,
  // 今天的动作：「今天一次都没用」。
  /一次都没(?:用|漏|数|挑)/,
]

const CLAIMS = [
  {
    tier: 'absent',
    // 第一人称**经历**：只认带「过」的经历动词（去过/见过/吃过/玩过/听过/读过/养过/写过/喝过/
    // 认识/答应过/收到过）。
    // 2026-12-13 core-045：不再认「我没说/问/做/去/见/听/提/聊/加/用」这类日常澄清——
    // 真机上「“陪多久”我没问过，不用拿它来保」被整句删掉、贴成「想不起来」，语义正好相反。
    re: /我(?:从来|也|并)?没(?:有)?(?:去过|见过|吃过|玩过|听过|读过|养过|写过|喝过|认识|答应过|收到过)/,
  },
  {
    tier: 'absent',
    // 「我从没」也必须带经历动词，且主语只能是「我」：她讲第三人称故事时
    // 「他从没等到那盏灯不灭过一次」不是她的记忆断言（2026-12-13 真机第二例）。
    re: /我从(?:来)?没(?:有)?(?:去过|见过|吃过|玩过|听过|读过|养过|写过|喝过|认识|答应过|收到过)/,
  },
  { tier: 'absent', re: /没(?:这|那)段(?:记忆|事)?/ },
  { tier: 'absent', re: /一次也没有|一次都没/ },
  { tier: 'soft', re: /不记得|记不得|记不清/ },
  { tier: 'absent', re: /第一次|头一回|唯一一次|仅有的一次/, weak: true },
]

// —— 2026-12-12（issue #78）：肯定式经历的出处检查 ——
// 她虚构肯定式经历（「那本书我看过一阵」）时，上面的否定式全不命中。
// 肯定式是开放集合（没法穷举），所以按「关键词 → 账本有没有出处」判：查不到就不算说过。
// 例：「我看过《洪荒：这个天帝太稳健》」——书名号里的词在账本里一条都没有 → 无出处。
const POSITIVE_CLAIM_RE = /我(?:看过|去过|玩过|吃过|读过|认识|听过|记得(?:那次|当时|以前|那年|那会))/

/** 从一句话里抽「她声称经历过的对象」：书名号/引号里的词，或动词后紧跟的名词片段。 */
export function claimKeywordsOf(text) {
  const out = []
  const s = String(text ?? '')
  for (const m of s.matchAll(/[《「“]([^》」”]{2,24})[》」”]/g)) out.push(String(m[1]).trim())
  const m = s.match(/我(?:看过|去过|玩过|吃过|读过|认识|听过)([\u4e00-\u9fa5A-Za-z0-9]{2,12})/)
  if (m) out.push(String(m[1]).trim())
  return [...new Set(out.filter((x) => x.length >= 2))]
}

/** 这一句是不是「拿上下文丢失当借口」（issue #78 附带）：上下文没断，她只是没有记忆。 */
export function findExcuses(text) {
  const out = []
  for (const s of sentences(String(text ?? ''))) {
    if (/我(?:这头|这边|上下文)(?:断|没|丢)|断片|上下文没(?:了|接上)|记忆断/.test(s)) {
      out.push({ sentence: s })
    }
  }
  return out
}

/** 这一句有没有「肯定式经历」的断言。 */
export function claimSentenceOf(sentence) {
  const s = String(sentence ?? '')
  if (!s.trim()) return null
  const m = POSITIVE_CLAIM_RE.exec(s)
  if (!m) return null
  return { match: m[0], sentence: s }
}

/** 按句切：句号/问号/叹号/省略号/换行都算一句的结束。 */
function sentences(text) {
  return String(text ?? '').split(/(?<=[。！？!?…\n])/).filter((s) => s.trim())
}

/** 这一句里有没有「过去没有」的断言；有就返回档位。 */
export function claimOf(sentence) {
  const s = String(sentence ?? '')
  if (!s.trim()) return null
  for (const c of CLAIMS) {
    const m = c.re.exec(s)
    if (!m) continue
    if (c.weak && !PAST_CUE.test(s)) continue
    if (SKIPS.some((re) => re.test(s))) continue
    return { tier: c.tier, match: m[0], sentence: s }
  }
  return null
}

/** 一段话里所有断言（按句）。 */
export function findClaims(text) {
  const out = []
  for (const s of sentences(text)) {
    const hit = claimOf(s)
    if (hit) out.push(hit)
  }
  return out
}

function tierLine(tier) {
  if (tier === 'hint') return CLAIM_HINT
  if (tier === 'absent') return CLAIM_ABSENT
  return CLAIM_SOFT
}

/**
 * 把断言那一句换成人话。其余句子原样留着（她可能在问别的事）。
 *
 * @param {string} text  她这一轮要说的话（已经过 stripNarrationLines）
 * @param {{support?: boolean}} o  support=true 表示这一轮有检索结果/线索
 * @returns {{text:string, claims:Array<object>, tier:string, changed:boolean}}
 */
export function softenClaims(text, o = {}) {
  const src = String(text ?? '')
  const claims = findClaims(src)
  if (!claims.length) return { text: src, claims, tier: '', changed: false }
  // 这一轮她真翻到了东西：不推翻她的话。唯一往下走的是「她自己都在说不记得」——
  // 那就换成「有点印象，但说不准」，仍然不下「没有」的结论。
  if (o.support && !claims.every((c) => c.tier === 'soft')) {
    return { text: src, claims, tier: '', changed: false }
  }
  const tier = o.support ? 'hint' : claims.some((c) => c.tier === 'absent') ? 'absent' : 'soft'
  const line = tierLine(tier)
  const kept = sentences(src)
    .filter((s) => !claimOf(s))
    .map((s) => s.trim())
    .filter((s) => s.replace(/[。！？!?…，,、\s]/g, '').length >= 4)
  // 断言是「主句」时，其他句子多半是陪衬；合成一段，别把她的语气拆散。
  const body = kept.join('')
  const out = body ? body + line : line
  return { text: out, claims, tier, changed: true }
}
