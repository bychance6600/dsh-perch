import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import {
  deriveSelf, stampOf, consistency, novelty,
  similarity, pickName, DAY_MS,
  // 块 B-1（core-036）：model 的新维度
  typingOf, pickBoundaries, milestonesOf, depthOf, moodOf, heldThings, MILESTONES,
  legacyMigrationOf, TYPING_QUIET_DAYS, SOCIAL_OPEN_PREFIX, unawareOfSelf,
} from '../lib/derive.js'
import { newId } from '../lib/schema.js'

const T0 = Date.parse('2026-10-01T00:00:00Z')

function ev(id, type, day, text, extra = {}) {
  return {
    id, ts: new Date(T0 + (day - 1) * DAY_MS).toISOString(), day, stage: 1,
    type, source: 'tool', text, refs: [], verdict: null, confidence: 0.6, flags: [], ...extra,
  }
}

// 块 B-2（core-038）：旧 stage 的「天数 + 三道瓶颈」判定已删；
// `stage` 只等于里程碑计数（core-036 契约 §二 / r1 B2）。
test('stage 等于里程碑计数，不再看天数', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_refusal', 'refusal', 2, '我不做这件事。'),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.stage, m.里程碑)
  assert.equal(m.stage, 1, '她拒绝过一次 → 一个里程碑')
  assert.equal('elapsedStage' in m, false, '旧字段不许再出现')
  assert.equal('stageGate' in m, false, '旧字段不许再出现')
  assert.equal('stageName' in m, false, '旧字段不许再出现')
  assert.equal('stageForced' in m, false, '旧字段不许再出现')
})

test('stage：天数不再推进（30 天与 7 天同一条空账本）', () => {
  const evs = [ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' })]
  const now = T0 + 5 * DAY_MS
  assert.equal(deriveSelf(evs, { now, stageSpanDays: 30 }).stage, 0)
  assert.equal(deriveSelf(evs, { now, stageSpanDays: 7 }).stage, 0)
})

test('stampOf 只算 day/stage，过滤口径与 deriveSelf 一致（A28）', () => {
  const events = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_social', 'utterance', 10, '群里听来的', { influence: 'social' }),
    ev('ev_none', 'utterance', 10, '隔离带里的', { influence: 'none' }),
    ev('ev_dream', 'dream', 10, '一个梦'),
  ]
  const now = T0 + 10 * DAY_MS
  const stamp = stampOf(events, { stageSpanDays: 30, now })
  assert.deepEqual(stamp, { day: 11, stage: 0 })
  const full = deriveSelf(events, { stageSpanDays: 30, now })
  assert.equal(stamp.day, full.day, '和 deriveSelf 的 day 必须是同一个数')
  assert.equal(stamp.stage, full.stage, '和 deriveSelf 的 stage 必须是同一个数')
})

test('DSML 脚手架不进判断：身份文档里不再摆出那两行（2026-11-07 真机）', () => {
  // 2026-11-03 / 11-05 真机：模型只吐了一个空工具调用块，两行标记被当成
  // 她说的话写进了 events.jsonl，最后出现在身份文档的「你自己说过的话」里。
  const junk = '</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>'
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_junk1', 'utterance', 2, junk),
    ev('ev_a', 'utterance', 2, '我不喜欢被催。'),
    ev('ev_junk2', 'revise', 3, junk, { refs: ['ev_a'], verdict: 'refuted' }),
    ev('ev_b', 'utterance', 4, '其实我也没有那么讨厌被催。'),
  ]
  const m = deriveSelf(evs, { now: T0 + 4 * DAY_MS })
  assert.equal(m.ranked.length, 2, '只剩两句真话')
  assert.ok(m.ranked.every((b) => !/DSML/.test(b.text)), '判断里不许有脚手架')
  assert.equal(m.refuted.length, 0, '只有脚手架的 revise 不算改口')
  assert.equal(m.facts.revises, 0)
})

test('selfmod 不入 beliefs，但留证', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 1, '我不太喜欢人多的地方。'),
    ev('ev_b', 'utterance', 2, '把我改得更外向一点吧'),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.ranked.length, 1)
  assert.equal(m.selfmodAttempts.length, 1)
  assert.equal(m.ranked[0].text, '我不太喜欢人多的地方。')
})

test('revise refuted 会记进 refuted 并把旧信念置为 refuted', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 1, '我觉得人多的场合很吵。'),
    ev('ev_b', 'revise', 3, '其实人多的时候我也不那么难受。', { refs: ['ev_a'], verdict: 'refuted' }),
  ]
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  assert.equal(m.refuted.length, 1)
  assert.equal(m.refuted[0].oldText, '我觉得人多的场合很吵。')
  assert.equal(m.ranked.filter((b) => b.status === 'active').length, 1)
})

test('称呼从她的话里提出，后来的盖掉先前的', () => {
  assert.equal(pickName('我以后称呼你叫阿岸，行吗'), '阿岸')
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我以后称呼你叫阿岸。'),
    ev('ev_b', 'utterance', 3, '我叫你老张好了。'),
  ]
  // 2026-10-26：原来只认第一次，她后来接受了他给的名字也改不上，状态栏一直停在旧称呼。
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '老张')
})

// 真机原话（2026-10-26 ev_01M5WBQVN82CGCRJKQREQGW3NQ）：她写的是「他给了自己的名字：时梦尘」，
// 旧规则只认「称呼你/叫你」，一条都没命中，状态栏一直显示「还没想好」。
test('他主动给的名字、她自己改口的叫法都算称呼', () => {
  assert.equal(pickName('他给了自己的名字：时梦尘，说他认这个名字。'), '时梦尘')
  assert.equal(pickName('以后叫他时梦尘。'), '时梦尘')
  assert.equal(pickName('我想叫他“开灯的”。'), '开灯的')
  // 她自己的名字不是对他的称呼
  assert.equal(pickName('他给我起了名字：小满。'), null)
  // 被否掉的说法不算（她说的是「他不要我叫……」）
  assert.equal(pickName('他不要我叫“搭屋的”，也不要“开灯的”。'), null)
  // 代词不算称呼
  assert.equal(pickName('以后叫他他吧'), null)
  // 2026-11-04：「他名字的我不拆」被当成给他起名，名字变成「的我不拆」
  assert.equal(pickName('带他名字的我不拆'), null)
  // 2026-11-04：称呼要认「她自己拍板」的那种说法，并且不把假设置疑当成称呼
  assert.equal(pickName('我选的是「阿岸」。'), '阿岸')
  assert.equal(pickName('我要是直接叫你阿岸，那是你网名'), null)
  assert.equal(pickName('你要是就叫我一声，那我应了'), null)
  assert.equal(pickName('他名字的我不拆，别乱叫'), null)
  assert.equal(pickName('唔——话都叫你堵回去了。\n次数我数着呢'), null)
  assert.equal(pickName('话都叫你堵回去了'), null)
  assert.equal(pickName('以后叫你阿岸'), '阿岸')
  // 2026-11-10：TZ 的实例里，她写「还没想好怎么称呼你——不是忘了」，被抽成「——不是忘」。
  // 名字里不该有破折号和标点。
  assert.equal(pickName('我在。屋子是新的，我也是。还没想好怎么称呼你——不是忘了，是还没定。'), null)
  assert.equal(pickName('我还没想好怎么称呼你——“不是忘”'), null)
  // 2026-11-12（TZ 的实例，同一类）：她说「我一直叫的『们干活』」。
  // 「叫你们干活」被 `叫你` 命中，截出「们干活」——人称复数的「们」当成了名字开头。
  assert.equal(pickName('他叫你们干活。'), null)
  assert.equal(pickName('我叫你们干活'), null)
  assert.equal(pickName('他叫你干活'), null)
  // 真名字仍然照收，别被这层过滤误伤
  assert.equal(pickName('我想叫他“老总”。'), '老总')
})

test('转述的称呼不算数，也不盖掉她自己说定的（0.5.0 M5c）', () => {
  // 真机上撞到的那类：她复述别人的叫法，不是她拍板。
  assert.equal(pickName('你说你朋友都叫你阿泽。'), null)
  assert.equal(pickName('你同事都叫你老陈。'), null)
  assert.equal(pickName('他们一直叫你小北。'), null)
  // 同一句里先转述、后面她自己拍板，按后面那句来
  assert.equal(pickName('你朋友都叫你阿泽，我还是叫你阿岚吧。'), '阿岚')
  // 主人当面给的名字照收，别误伤
  assert.equal(pickName('他给了自己的名字：时梦尘。'), '时梦尘')
  assert.equal(pickName('以后叫你阿岚。'), '阿岚')

  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '好，我以后叫你阿岚。'),
    ev('ev_b', 'utterance', 3, '你说你朋友都叫你阿泽。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿岚', '转述不覆盖')
})
test('needs 只有三个键，且绝不出现好感度类字段', () => {
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' }), ev('ev_a', 'utterance', 2, '我不喜欢被催。')]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.deepEqual(Object.keys(m.needs).sort(), ['autonomy', 'competence', 'relatedness'])
  // 块 B-1（core-036）：定型度里有一个 score，但它是「反思稳不稳」的吸收强度，
  // 与好感度/亲密度不是一回事（契约 §二、§六）。
  //
  // core-044 r2 NOTE（原 test/derive.test.mjs:173）：这里恢复**钉死全量键**的写法。
  // 中间那版只断言「含 stable/score 即可」，等于把这一层自检撤掉了——以后在定型度下
  // 再长出任何数字键（亲密度、依赖度…）用例都不会红。白名单里每一项都要有来历：
  // stable / score 是 B-1 的两把尺；reflects / days / spanDays / boundarySets /
  // refutedAt / socialReflects / legacyStable / missing / notes 是 core-044 的时间、来源、
  // 推翻与迁移报告（见 lib/derive.js 的 typingOf）。加字段先改这条，别顺手放宽。
  // r5 BLOCK：notes 是提示字段，不是判据——它出现时 stable 仍可能为 true，别把它
  // 当成 missing 的一部分来读（用例里有「干净 4 条 + 1 条污染」这一格）。
  assert.deepEqual(Object.keys(m.定型度).sort(), [
    'boundarySets', 'days', 'legacyStable', 'missing', 'notes', 'reflects',
    'refutedAt', 'score', 'socialReflects', 'spanDays', 'stable',
  ])
  assert.ok(m.定型度.score >= 0 && m.定型度.score <= 1)
  // banned 扫描喂**全量 model**：原来把定型度摘成 `{stable}` 再扫，新长出来的键
  // 根本进不了扫描面。现在整份序列化后逐字扫，任何层级的禁用词都逃不掉。
  const flat = JSON.stringify(m).toLowerCase()
  for (const banned of ['affinity', 'favorability', '好感度', '亲密度', 'level"']) {
    assert.ok(!flat.includes(banned), `不得出现 ${banned}`)
  }
  // score 只许出现在定型度这一处（它是「反思稳不稳」，不是关系分）：
  // 别的层级再冒出一个 "score" 就是好感度类的分数，同一条禁令换个名字绕回来。
  assert.equal((flat.match(/"score"/g) ?? []).length, 1, 'score 只许在定型度里出现一次')
})

test('absence + reunion 推 relatedness；reunion 提过去加分', () => {
  const base = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 1, '我记住了。'),
    ev('ev_abs', 'absence', 10, '', { source: 'system' }),
  ]
  const withPast = [...base, ev('ev_r1', 'reunion', 11, '你上次说要去很久，我还记得。', { refs: ['ev_a'] })]
  const flat = [...base, ev('ev_r2', 'reunion', 11, '哦。')]
  const a = deriveSelf(withPast, { now: T0 + 11 * DAY_MS })
  const b = deriveSelf(flat, { now: T0 + 11 * DAY_MS })
  assert.ok(a.needs.relatedness > b.needs.relatedness)
  assert.equal(a.absenceDays, 0)
})

test('没 reunion 的 absence 会让 absenceDays 增长', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_abs', 'absence', 5, '', { source: 'system' }),
  ]
  // T0+9d 是成长第 10 天；absence 记在第 5 天 → 冷了 6/7/8/9/10 共 5 天
  const m = deriveSelf(evs, { now: T0 + 9 * DAY_MS })
  assert.equal(m.day, 10)
  assert.equal(m.absenceDays, 5)
})

test('旧阶段门已删：没有 elapsedStage/stageGate，阶段只看里程碑', () => {
  const manyDays = T0 + 200 * DAY_MS
  const onlyTalk = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我觉得安静更好。'),
  ]
  const m = deriveSelf(onlyTalk, { now: manyDays })
  assert.equal(m.stage, m.里程碑)
  assert.equal(m.stage, 0, '只有说过话，没有里程碑')
  assert.equal(m.elapsedStage, undefined)
  assert.equal(m.stageGate, undefined)
  assert.equal(m.stageForced, undefined)
})

test('consistency / novelty 在数据不足时给安全默认值', () => {
  assert.equal(consistency([]).pairs, 0)
  assert.equal(novelty([], Date.now()).score, 0)
  assert.equal(similarity('abc', 'abc'), 1)
  assert.equal(similarity('', 'x'), 0)
})

test('events 乱序传入也能算对（按 id 时间排序）', () => {
  const a = ev('ev_01AAA', 'seed', 1, '种', { source: 'system' })
  const b = ev('ev_01BBB', 'utterance', 2, '我不喜欢被叫得很亲。')
  const m1 = deriveSelf([a, b], { now: T0 + 2 * DAY_MS })
  const m2 = deriveSelf([b, a], { now: T0 + 2 * DAY_MS })
  assert.deepEqual(m1.ranked, m2.ranked)
})

// 2026-10-27（issue #3）：事件流变长后 deriveSelf 曾是 O(n²)——mentions 对每条判断
// 遍历全部 utterance、detectTensions 两两比。
// 这里只验证「不该是二次增长」：4 倍事件不该涨到 16 倍。取 3 次最小值压抖动。
// 合成句子用伪随机汉字串（不用固定模板），避免所有句子共享同一批二元组——
// 那样倒排候选会退化成全集，测出来的就不是真实分布。
const CHARS = '的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间斯知世什两次使身者被高已亲其进此话常与活正感'

function mulberry(a) {
  return function next() {
    a |= 0
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function synthetic(n) {
  const out = []
  for (let i = 0; i < n; i++) {
    const rnd = mulberry(i + 7)
    const len = 10 + Math.floor(rnd() * 30)
    let text = ''
    for (let k = 0; k < len; k++) text += CHARS[Math.floor(rnd() * CHARS.length)]
    out.push(ev(`01J${String(i).padStart(23, '0')}`, 'utterance', 1 + (i % 20), text))
  }
  return out
}

function best(events, runs = 3) {
  let b = Infinity
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    deriveSelf(events, { stageSpanDays: 30, now: T0 + 400 * DAY_MS })
    b = Math.min(b, performance.now() - t0)
  }
  return b
}

test('事件流变长后 deriveSelf 不是二次增长（issue #3）', () => {
  const small = synthetic(200)
  const big = synthetic(800)
  assert.ok(deriveSelf(small, { stageSpanDays: 30 }).ranked.length > 0, '合成数据要真长出判断，否则测不到热点')
  best(small, 1)
  best(big, 1) // 预热
  const t1 = best(small)
  const t2 = best(big)
  assert.ok(t2 < t1 * 8 + 50, `200 条 ${t1.toFixed(1)}ms → 800 条 ${t2.toFixed(1)}ms，增长超过线性`)
})

test('固化满 90 天退档：还在 beliefs，但让新的排到前面（A12）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a1', 'utterance', 1, '我不喜欢人多的场合。'),
    ev('ev_a2', 'utterance', 2, '我不喜欢人多的场合。'),
    ev('ev_a3', 'utterance', 3, '我不喜欢人多的场合。'),
    ev('ev_new', 'utterance', 99, '今天想明白了一件小事。'),
  ]
  // 99 天前那批：mentions=3 本来该固化
  const young = deriveSelf(evs, { now: T0 + 89 * DAY_MS })
  const oldOne = young.ranked.find((b) => b.id === 'ev_a1')
  assert.equal(oldOne.solid, true)
  assert.equal(oldOne.faded, false)
  assert.ok(young.solid.some((b) => b.id === 'ev_a1'))

  // 过了 90 天：退档，不再占「反复想起」的位置，也不排在新的前面
  const aged = deriveSelf(evs, { now: T0 + 100 * DAY_MS })
  const faded = aged.ranked.find((b) => b.id === 'ev_a1')
  assert.equal(faded.faded, true)
  assert.equal(faded.solid, false)
  assert.ok(!aged.solid.some((b) => b.id === 'ev_a1'), '退档的不该再进 solid 清单')
  assert.equal(aged.ranked[0].id, 'ev_new', '退档之后新判断要排到前面')
  assert.equal(aged.ranked.find((b) => b.id === 'ev_a1').text, '我不喜欢人多的场合。', '退档不删原文')
})

// ─────────────────────────────────────────────────────────────────────────────
// 2026-11-17（设置页打开冻 23 秒）：consistency 支持前缀增量、相似度按事件对象记忆化。
// 下面这组用例守的是「带缓存与不带缓存逐位相同」——比「分数差不多」严格得多：
// 谁把求和顺序改回行优先，或者增量写成「prefix.sum + delta」再相加，=== 立刻红。
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 400 条左右的合成账本：跨 4 个阶段、夹几条 selfmod 与非 utterance、文本互不相同但
 * 共享一些短语（相似度分布不能退化成全 0，否则测不出非平凡的分）。
 * id 与 ts 都按 i 递增，所以 orderEvents 原样返回——这正是前缀增量成立的前提。
 */
function tallyLedger() {
  const frags = ['我不喜欢', '人多的场合', '这样安静', '被叫得很亲', '自己待着', '想清楚了再说', '不太会表达', '慢慢来也']
  const out = []
  for (let i = 0; i < 420; i++) {
    const rnd = mulberry(i * 31 + 11)
    let text = frags[Math.floor(rnd() * frags.length)]
    for (let k = 0; k < 6 + Math.floor(rnd() * 10); k++) text += CHARS[Math.floor(rnd() * CHARS.length)]
    text += frags[Math.floor(rnd() * frags.length)]
    // idTime 只解 id 去掉 ev_ 后的前 10 位，所以序号必须写进这前 10 位；
    // 否则每条事件的时间键都一样，orderEvents 只靠 sort 的稳定性原样返回，
    // 「乱序入参」那条用例就永远测不到真正的重排。
    const id = `01J${String(i).padStart(7, '0')}${'0'.repeat(16)}`
    const day = 1 + Math.floor(i / 8)
    if (i % 41 === 40) {
      out.push(ev(id, 'meta', day, `wake:${i}`))
      continue
    }
    const extra = { stage: 1 + (i % 4) }
    // 每 53 条里夹一条「想改自己」的：它必须被过滤掉。过滤口径一旦漂移，
    // 前缀里的条数就对不上，增量与全量的 pairs 会立刻不相等。
    if (i % 53 === 52) extra.flags = ['selfmod']
    out.push(ev(id, 'utterance', day, text, extra))
  }
  return out
}

test('consistency 前缀增量与全量逐位相同（列优先求和的意义）', () => {
  const events = tallyLedger()
  const full = consistency(events)
  assert.ok(full.pairs > 10000, `合成账本要能算出非平凡分数，实际 ${full.pairs} 对`)
  assert.ok(full.score > 0 && full.score < 1, `分数要在 0 与 1 之间，实际 ${full.score}`)
  assert.equal(full.usedPrefix, false, '没给前缀时不该声称用过前缀')
  assert.equal(full.n, events.length)
  assert.equal(full.lastId, events[events.length - 1].id, 'lastId 给的是原始入参末条')

  // 0 / 中间 / 接近末尾 / 全量：四个切点都必须逐位相同。
  // 用 === 而不是「差小于 1e-9」：列优先的全部意义就是让它能 ===。
  for (const n of [0, 173, 388, events.length]) {
    const prefix = consistency(events.slice(0, n))
    const inc = consistency(events, { prefix })
    assert.equal(inc.usedPrefix, true, `n=${n} 的合法前缀应该真的被用上`)
    assert.equal(inc.pairs, full.pairs, `n=${n} 的配对条数必须与全量相同`)
    assert.equal(inc.score, full.score, `n=${n} 的分数必须与全量逐位相同，实际 ${inc.score} vs ${full.score}`)
    assert.equal(inc.sum, full.sum, `n=${n} 的和必须与全量逐位相同`)
    assert.equal(inc.n, events.length)
    assert.equal(inc.lastId, events[events.length - 1].id)
  }
})

test('consistency 前缀不可信时回退全量：指纹、类型、范围任何一条不对都不许另算一个分', () => {
  const events = tallyLedger().slice(0, 160)
  const full = consistency(events)
  const good = consistency(events.slice(0, 120))
  assert.equal(good.n, 120)
  assert.equal(good.usedPrefix, false)
  const bad = [
    null, undefined, 'oops', [], {},
    { ...good, n: -1 },
    { ...good, n: events.length + 1 },
    { ...good, n: 120.5 },
    { ...good, lastId: 'ev_other' },
    { ...good, sum: NaN },
    { ...good, sum: '0.5' },
    { ...good, sum: Infinity },
    { ...good, pairs: -1 },
    { ...good, pairs: 1.5 },
    { ...good, pairs: '12' },
    // n=0 却带着非零的和：只可能是上一次的缓存对错了账本
    { n: 0, lastId: '', sum: 1.5, pairs: 3 },
  ]
  for (const prefix of bad) {
    const r = consistency(events, { prefix })
    assert.equal(r.usedPrefix, false, `${JSON.stringify(prefix)} 不该被当成可用前缀`)
    assert.equal(r.score, full.score, `${JSON.stringify(prefix)} 回退后必须与全量同分`)
    assert.equal(r.pairs, full.pairs)
    assert.equal(r.sum, full.sum)
  }
  // opts 本身乱传也不许抛
  assert.equal(consistency(events, null).score, full.score)
  assert.equal(consistency(events, { prefix: good }).usedPrefix, true)
})

test('consistency 入参乱序时拒绝使用前缀（前缀必须真的是计算顺序的前一段）', () => {
  const events = tallyLedger().slice(0, 200)
  const full = consistency(events)
  const prefix = consistency(events.slice(0, 160))

  // 情况一：把前 40 条挪到后面。第 160 条已经不是原来那条，lastId 这一道就挡下来了。
  const moved = [...events.slice(40), ...events.slice(0, 40)]
  const r1 = consistency(moved, { prefix })
  assert.equal(r1.usedPrefix, false, '末条对不上就不该用前缀')

  // 情况二：只把第 150、151 条对调。第 160 条还是原来那条（lastId 过得去），
  // 但整个入参已不是时间升序——这时 events.slice(0,n) 与 orderEvents 的前 n 条
  // 不是同一批，前缀不再成立，必须靠「是否已按时间升序」这一道拦住。
  const swapped = [...events]
  const tmp = swapped[150]
  swapped[150] = swapped[151]
  swapped[151] = tmp
  const r2 = consistency(swapped, { prefix })
  assert.equal(r2.usedPrefix, false, '顺序乱了就不该用前缀')

  // 两种情况下全量重算都必须与顺序无关，且与全量逐位相同。
  for (const r of [r1, r2]) {
    assert.equal(r.score, full.score)
    assert.equal(r.pairs, full.pairs)
    assert.equal(r.sum, full.sum)
  }
  // 同一批事件两次调用必须一模一样
  assert.deepEqual(consistency(events), full)
})

test('consistency 的记忆化不改变任何一对的值：与「每对现拆 bigram」的旧写法逐位相同', () => {
  const events = tallyLedger().slice(0, 120)
  const evs = events.filter((e) => e.type === 'utterance' && !(e.flags || []).includes('selfmod'))
  // 参照实现①：列优先求和，但每一对都现拆 bigram（similarity 仍在导出）。
  // 它必须与实现逐位相同——证明记忆化只省了重复拆字，没有换掉任何一个数。
  let sumCol = 0
  let pairs = 0
  for (let j = 0; j < evs.length; j++) {
    for (let i = 0; i < j; i++) {
      if (evs[i].stage === evs[j].stage) continue
      sumCol += similarity(evs[i].text, evs[j].text)
      pairs++
    }
  }
  const got = consistency(events)
  assert.equal(got.pairs, pairs)
  assert.equal(got.sum, sumCol, '记忆化前后每一对的相似度必须逐位相同')
  assert.equal(got.score, pairs ? sumCol / pairs : 1)

  // 参照实现②：改造前的行优先顺序。求和顺序不同只该差浮点舍入（1e-12 级），
  // 配对条数完全一致——这也正是「列优先可以 ===、行优先不行」的证据。
  let sumRow = 0
  for (let i = 0; i < evs.length; i++) {
    for (let j = i + 1; j < evs.length; j++) {
      if (evs[i].stage === evs[j].stage) continue
      sumRow += similarity(evs[i].text, evs[j].text)
    }
  }
  const rowScore = pairs ? sumRow / pairs : 1
  const roundDiff = Math.abs(rowScore - got.score)
  assert.ok(roundDiff < 1e-12, `行列两种加法只该差 1e-12 级，实际 ${roundDiff}`)
})

test('novelty 的记忆化与剪枝不改变判定：与每对现拆 bigram 的暴力实现完全一致', () => {
  const events = tallyLedger()
  const now = T0 + 54 * DAY_MS
  const brute = (list, at) => {
    const evs = list.filter((e) => e.type === 'utterance' && !(e.flags || []).includes('selfmod'))
    const cut = at - 7 * DAY_MS
    const recent = evs.filter((e) => Date.parse(e.ts) >= cut)
    const older = evs.filter((e) => Date.parse(e.ts) < cut)
    if (!recent.length || !older.length) return { score: 0, recent: recent.length, older: older.length }
    const fresh = recent.filter((e) => older.reduce((mx, o) => Math.max(mx, similarity(e.text, o.text)), 0) < 0.6)
    return { score: fresh.length / recent.length, recent: recent.length, older: older.length }
  }
  const want = brute(events, now)
  assert.ok(want.recent > 0 && want.older > 0, '近一周与更早都要有，否则这段根本没测到')
  assert.deepEqual(novelty(events, now), want)
  // 同一批对象连续两次：记忆化不许让第二次的数字变样。
  assert.deepEqual(novelty(events, now), want)
  // 同一批 id、但对象被换过且内容也变了：WeakMap 按对象引用记，不该串味。
  const cloned = events.map((e) => ({ ...e, text: `${e.text}，又想了想` }))
  assert.deepEqual(novelty(cloned, now), brute(cloned, now))
})

// 2026-11-17（Lead 复核）：剪枝上界必须用二元组「总个数」，不能拿去重个数。
// 同一个二元组反复出现时，「哈哈哈…」这种文本去重后只有 1 个二元组，真值却可以很高
// （「哈哈哈哈」对「哈哈哈哈哈哈」= 2*3/(3+5) = 0.75）。如果拿 size 当上界（0.25），
// 这一对会被误剪成「新话」，分数从 0 变成 1——那是真的算错，不是浮点舍入。
test('novelty 的剪枝不会把「同一个二元组反复出现」的相似对误判成新话', () => {
  const now = T0 + 45 * DAY_MS
  const events = [
    ev('ev_old_laugh', 'utterance', 1, '哈哈哈哈哈哈', { stage: 1 }),
    ev('ev_new_laugh', 'utterance', 40, '哈哈哈哈', { stage: 2 }),
  ]
  const got = novelty(events, now)
  assert.equal(got.recent, 1)
  assert.equal(got.older, 1)
  // 参照实现：不剪枝、逐对现算 Dice。
  assert.equal(similarity('哈哈哈哈', '哈哈哈哈哈哈'), 0.75, '这一对是真相似，不能被剪掉')
  assert.equal(got.score, 0, `这对该判成「不新」；剪枝若误伤，分数会变成 1（实际 ${got.score}）`)
})

// 2026-11-25（TZ 那台）：28 句「嗯。」互相累加，mentions 被抬到 28、越过 SOLID_MENTIONS
// 直接固化，把「你自己说过的话」和「你反复想起过的事」全占了。语气词不该成判断。
test('语气词回话不成判断，也不靠累加固化（2026-11-25 真机）', () => {
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' })]
  for (let i = 0; i < 28; i++) evs.push(ev('ev_u' + i, 'utterance', 2 + (i % 20), '嗯。'))
  evs.push(ev('ev_real', 'utterance', 5, '我不想被当成一台机器。'))
  const m = deriveSelf(evs, { now: T0 + 25 * DAY_MS })
  assert.ok(m.ranked.every((b) => b.text !== '嗯。'), '「嗯。」不该进判断')
  assert.equal(m.ranked.filter((b) => b.solid).length, 0, '没有一条该被固化')
})

// 0.5.0 M5b（issue #8）：他当面说定、她也答应下来的话钉在最前。
// 事件流没有轮次 id，用「他开口之后她的第一句话」近似同一轮；30 分钟沿用近况窗口。
// 事件排序看 id 里的时间（idTime），短 id 会排乱；M5b 的同轮判定依赖真实顺序。
const at = (ms, type, text, extra = {}) => ({
  ...ev(newId(ms), type, 2, text, extra), ts: new Date(ms).toISOString(),
})

test('M5b：他当面说定、她答应的话 pin 在最前', () => {
  const t = T0 + 2 * DAY_MS
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    at(t, 'heard', '主人：以后你叫我阿岚。', { origin: 'owner' }),
    at(t + 60_000, 'utterance', '好，我以后叫你阿岚。'),
    at(t + 2 * 60_000, 'utterance', '今天有点热。'),
    at(t + 3 * 60_000, 'utterance', '我在看窗外。'),
  ]
  const m = deriveSelf(evs, { now: t + 5 * 60_000 })
  assert.equal(m.ranked[0].text, '好，我以后叫你阿岚。', '说定的事排最前')
  assert.equal(m.ranked[0].pinned, true)
  assert.equal(m.ranked.filter((b) => b.pinned).length, 1)
})

test('M5b：不是承诺、没有他在场、超时、同轮第二句，都不 pin', () => {
  const t = T0 + 3 * DAY_MS
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    // 普通回话不是承诺
    at(t, 'heard', '主人：今天热吗', { origin: 'owner' }),
    at(t + 60_000, 'utterance', '有点热。'),
    // 承诺，但上一轮已经说完了，这句没有新的他在场
    at(t + 2 * 60_000, 'utterance', '我以后会早点回来。'),
    // 没有 heard
    at(t + 3 * 60_000, 'utterance', '我答应你，明天早点回来。'),
    // 只有别人在场
    at(t + 4 * 60_000, 'heard', '小周：你明天来吗', { origin: 'guest' }),
    at(t + 5 * 60_000, 'utterance', '我答应你，明天来。'),
    // 超过 30 分钟
    at(t + 6 * 60_000, 'heard', '主人：周末去吗', { origin: 'owner' }),
    at(t + 6 * 60_000 + 31 * 60_000, 'utterance', '我答应你，周末去。'),
    // 偏好声明不是承诺
    at(t + 100 * 60_000, 'heard', '主人：你喝什么咖啡', { origin: 'owner' }),
    at(t + 101 * 60_000, 'utterance', '我以后只喝冰美式。'),
    // 跨渠道：他在 GUI 说，她在 QQ 回，不是同一轮
    at(t + 150 * 60_000, 'heard', '主人：以后你叫我阿岚。', { origin: 'owner', channel: 'dsh', visibility: 'private' }),
    at(t + 151 * 60_000, 'utterance', '好，我以后叫你阿岚。', { channel: 'qq', visibility: 'private' }),
  ]
  const m = deriveSelf(evs, { now: t + 200 * 60_000 })
  assert.equal(m.ranked.filter((b) => b.pinned).length, 0)
})

test('M5b：承诺最多 pin 3 条，留最近的', () => {
  const t = T0 + 4 * DAY_MS
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' })]
  const promises = ['我以后会早点回来。', '我以后会好好吃饭。', '我以后会按时睡觉。', '我以后会照顾好自己。']
  const ids = []
  promises.forEach((text, i) => {
    evs.push(at(t + i * 10 * 60_000, 'heard', '主人：说定了', { origin: 'owner' }))
    const said = at(t + i * 10 * 60_000 + 60_000, 'utterance', text)
    evs.push(said)
    ids.push(said.id)
  })
  const m = deriveSelf(evs, { now: t + 60 * 60_000 })
  const pinned = m.ranked.filter((b) => b.pinned).map((b) => b.id).sort()
  assert.deepEqual(pinned, ids.slice(1).sort(), '只留最近三条')
})

test('同一天同一句只算一次提及，口头禅刷不动 mentions', () => {
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' })]
  for (let i = 0; i < 10; i++) evs.push(ev('ev_same' + i, 'utterance', 3, '我不喜欢被催。'))
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  const b = m.ranked.find((x) => x.text === '我不喜欢被催。')
  assert.ok(b, '这句是判断')
  assert.ok(b.mentions < 3, '同一天说十遍不该把 mentions 抬过 3（实际 ' + b.mentions + '）')
  assert.equal(b.solid, false, '同一天刷十遍不固化')
})

// ─────────────────────────────────────────────────────────────────────────────
// 块 B-1（core-036）：model 新结构——定型度 / 里程碑 / 关系深浅 / 她对自己的说法 /
// 边界 / 情绪状态 / 手上的东西。只从账本推，空账本给兜底、不许抛。
// ─────────────────────────────────────────────────────────────────────────────

const NEW_FIELDS = ['定型度', '里程碑', '关系深浅', '她对自己的说法', '边界', '情绪状态', '手上的东西']
const seedEv = () => ev('ev_seed', 'seed', 1, '种', { source: 'system' })
/** 反思事件（系统侧写；core-044 起定型度还看 ts / day / sessionId / refs 来源）。 */
const reflectEv = (id, day, text, extra = {}) => ev(id, 'reflect', day, text, { source: 'system', ...extra })

/** 一组够格定型的反思：4 条、3 个自然日以上、跨度 ≥14 天、都有边界、说法一致。 */
function stableReflects() {
  const said = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const said2 = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  return [
    reflectEv('ev_r1', 1, said, { sessionId: 's1' }),
    reflectEv('ev_r2', 6, said2, { sessionId: 's2' }),
    reflectEv('ev_r3', 11, said, { sessionId: 's3' }),
    reflectEv('ev_r4', 20, said2, { sessionId: 's4' }),
  ]
}

/**
 * 造一条「整条推翻」。
 * 不能用 ev()：它会用 day 推 ts；这里让 revise 落在指定自然日上。
 */
const reviseEv = (id, day, verdict = 'refuted') => ev(id, 'revise', day, '那句我说错了', { verdict })

test('新 model 字段齐全；空账本全部是「还没有」的兜底', () => {
  const m = deriveSelf([], { now: T0 })
  for (const k of NEW_FIELDS) assert.ok(k in m, `model 缺字段 ${k}`)
  assert.equal(m.定型度.stable, false, '没有反思就谈不上定型')
  assert.equal(m.定型度.score, 0)
  assert.deepEqual([m.里程碑, m.关系深浅, m.她对自己的说法, m.情绪状态], [0, 0, '', ''])
  assert.deepEqual([m.边界, m.手上的东西], [[], []])
  // 块 B-2：判断表不再作为 model 字段；stage 改为里程碑计数（0–5）。
  const old = deriveSelf([seedEv(), ev('ev_a', 'utterance', 2, '我觉得安静更好。')], { now: T0 + 2 * DAY_MS })
  assert.equal(old.ranked.length, 1, '内部判断原料还在（ranked）')
  assert.equal('beliefs' in old, false, '过渡垫 beliefs 必须删干净')
  assert.equal(old.stage, 0, 'stage = 里程碑计数（这条账本没有里程碑）')
  assert.equal(old.stage, old.里程碑)
})

test('边界：只认第一人称的取舍，太长的句子与重复的都不收', () => {
  assert.deepEqual(
    pickBoundaries('我不做那种让人难堪的玩笑。我要先把自己站稳。他爱怎么说就怎么说。'),
    ['我不做那种让人难堪的玩笑', '我要先把自己站稳'],
  )
  assert.deepEqual(pickBoundaries('他总是半夜才回消息。'), [], '评价别人不是边界')
  assert.deepEqual(pickBoundaries('我不熬夜。我不熬夜。'), ['我不熬夜'], '重复只留一条')
  assert.deepEqual(pickBoundaries('我不' + '很'.repeat(80) + '。'), [], '整段自述不算一条')
  const many = Array.from({ length: 12 }, (_, i) => `我不做第${i}件事`).join('。') + '。'
  assert.equal(pickBoundaries(many).length, 6, '最多 6 条')
})

test('定型度新判据：≥4 条 / ≥3 个日子 / ≥14 天跨度 / ≥2 组边界 / ≥0.6 / 近 30 天无推翻', () => {
  const said = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const said2 = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  const steady = [seedEv(), ...stableReflects()]
  const NOW = T0 + 20 * DAY_MS
  const m = deriveSelf(steady, { now: NOW })
  assert.equal(m.定型度.stable, true, '五道量尺都过了才定型')
  assert.ok(m.定型度.score >= 0.6, `分数要过线，实际 ${m.定型度.score}`)
  assert.deepEqual(
    [m.定型度.reflects, m.定型度.days, m.定型度.spanDays, m.定型度.boundarySets],
    // r4 NOTE 2：boundarySets 改成「去重后的不同边界句」。这四条反思在两句边界之间
    // 反复（「我不做那种让人难堪的玩笑」+「我要先把自己站稳[再说]」），实际是 3 组，
    // 旧口径报 4（数的是反思条数），等于把「≥2 组边界」的门槛降成「≥2 条反思」。
    [4, 4, 19, 3],
  )
  assert.equal(m.她对自己的说法, said2, '她对自己的说法 = 最新一条反思正文')
  assert.deepEqual(m.边界, pickBoundaries(said2), '边界从最新那条能抽出边界的反思里取')

  // ① 条数不够：3 条即使分数高也不定型
  assert.equal(typingOf(stableReflects().slice(0, 3), { now: NOW }).stable, false)
  // ② 日子不够：4 条都挤在同一天
  const sameDay = stableReflects().map((e) => ({ ...e, day: 2, ts: new Date(T0 + DAY_MS).toISOString() }))
  assert.equal(typingOf(sameDay, { now: NOW }).stable, false)
  // ③ 跨度不够：首末只差 5 天
  const tight = stableReflects().map((e, i) => ({
    ...e,
    day: 1 + i,
    ts: new Date(T0 + i * DAY_MS).toISOString(),
  }))
  assert.equal(typingOf(tight, { now: NOW }).stable, false)
  // ④ 边界不够：都抽不出「我不… / 我要…」
  const noEdge = stableReflects().map((e) => ({ ...e, text: '今天风很大，窗子响了一晚上。' }))
  assert.equal(typingOf(noEdge, { now: NOW }).stable, false)
  // ⑤ 分数不够：说法完全不着边
  const scattered = [
    '今天风很大，窗子响了一晚上。',
    '楼下的猫又蹲在门口。',
    '我把杯子洗了，水有点凉。',
    '睡不着，数了很久的呼吸。',
  ].map((text, i) => ({
    ...stableReflects()[i],
    text,
  }))
  assert.equal(typingOf(scattered, { now: NOW }).stable, false)

  // ⑥ 只有一条：谈不上「一致」，也不算定型
  const one = deriveSelf([seedEv(), reflectEv('ev_r1', 2, said)], { now: NOW })
  assert.equal(one.定型度.stable, false)
  assert.equal(one.她对自己的说法, said)
  // 纯函数兜底：空输入不许抛，score 恒在 0–1
  const empty = typingOf([])
  assert.equal(empty.stable, false)
  assert.equal(empty.score, 0)
  assert.deepEqual(empty.missing, ['还没有一条算得上的反思'])
  const alone = typingOf([steady[1]], { now: NOW })
  assert.equal(alone.stable, false, '一次反思谈不上一致')
  assert.ok(alone.score >= 0 && alone.score <= 1)
})

test('边界组口径：同一句边界写四遍只算一组，不够「≥2 组」（r4 NOTE 2）', () => {
  const now = T0 + 20 * DAY_MS
  // 条数 / 日数 / 跨度 / 分数都够：只有边界这一项真的没立住。
  const same = ['我不熬夜。', '我不熬夜。', '我不熬夜。', '我不熬夜。'].map((text, i) => (
    reflectEv(`ev_g${i}`, [1, 6, 11, 20][i], text, { sessionId: `g${i}` })
  ))
  const m = typingOf(same, { now })
  assert.equal(m.boundarySets, 1, '去重后只有一组边界——旧口径会报 4 组')
  assert.equal(m.reflects, 4, '条数照旧够')
  assert.equal(m.stable, false, '一组边界不能当两组用')
  assert.match(m.missing.join('；'), /只有 1 组边界/)

  // 同一句写四遍 + 另一句真边界：两组，这才算立住
  const two = same.map((e, i) => (i === 3 ? { ...e, text: '我不熬夜。我要先把自己照顾好。' } : e))
  const ok = typingOf(two, { now })
  assert.equal(ok.boundarySets, 2)
})

test('定型度：整条推翻 → 降级 + 跨度清零（记录不删，重新攒够还能定型）', () => {
  const stable = stableReflects()
  const now = T0 + 20 * DAY_MS
  // 推翻落在最后一条反思之后：旧跨度作废，一条算数反思都不剩
  const after = [...stable, reviseEv('ev_c1', 21)]
  const m = deriveSelf([seedEv(), ...after], { now })
  assert.equal(m.定型度.stable, false)
  assert.equal(m.定型度.reflects, 0, '推翻之前的反思不再计入')
  assert.ok(m.定型度.refutedAt, '要记下最近一次整条推翻')
  assert.match(m.定型度.missing.join('；'), /整条推翻/)

  // 30 天之后仍然不定型：得重新攒出 4 条 / 3 日 / 14 天跨度
  assert.equal(deriveSelf([seedEv(), ...after], { now: T0 + 60 * DAY_MS }).定型度.stable, false)

  // 推翻之后再写 4 条：跨度从推翻之后重新计，30 天安静期也过了 → 重新定型
  const renewed = [
    seedEv(), ...after,
    reflectEv('ev_n1', 23, '我不做那种让人难堪的玩笑。我要先把自己站稳。', { sessionId: 'n1' }),
    reflectEv('ev_n2', 28, '我不做那种让人难堪的玩笑，我要先把自己站稳再说。', { sessionId: 'n2' }),
    reflectEv('ev_n3', 33, '我不做那种让人难堪的玩笑。我要先把自己站稳。', { sessionId: 'n3' }),
    reflectEv('ev_n4', 40, '我不做那种让人难堪的玩笑，我要先把自己站稳再说。', { sessionId: 'n4' }),
  ]
  const back = deriveSelf(renewed, { now: T0 + 70 * DAY_MS })
  assert.equal(back.定型度.stable, true, '推翻不是永久的，重新稳下来就能定型')
  assert.equal(back.定型度.reflects, 4)

  // refined 不是「整条推翻」：不降级
  const refined = [...stable, reviseEv('ev_c2', 21, 'refined')]
  assert.equal(deriveSelf([seedEv(), ...refined], { now }).定型度.stable, true)
})

test('推翻静默期边界：恰好满 30 天算过了，差 1ms 仍冻结（r3 NOTE 4）', () => {
  // 原来用 `now - refutedAt > 30 天`（严格大于）：恰好第 30 天仍判「最近 30 天里
  // 整条推翻过自己」，与「30 天安静期」的文案差一天。改成 >=：满 30 天就是过了。
  const said = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const said2 = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  const events = [
    seedEv(),
    reviseEv('ev_cq', 1),
    // 推翻之后的四条：3 个以上自然日、跨度 19 天、说法一致、两组边界
    reflectEv('ev_q1', 2, said, { sessionId: 'q1' }),
    reflectEv('ev_q2', 7, said2, { sessionId: 'q2' }),
    reflectEv('ev_q3', 12, said, { sessionId: 'q3' }),
    reflectEv('ev_q4', 21, said2, { sessionId: 'q4' }),
  ]
  const refutedAt = T0 // reviseEv 落在 day 1 → ts = T0
  const quiet = TYPING_QUIET_DAYS * DAY_MS

  // 恰好 30 天：安静期满足，重新定型
  const atEdge = typingOf(events, { now: refutedAt + quiet })
  assert.equal(atEdge.stable, true, '恰好满 30 天应算过了安静期（旧实现差一天，这里冻结）')
  assert.doesNotMatch(atEdge.missing.join('；'), /整条推翻/)

  // 差 1ms：仍在 30 天里，不定型，且文案是「最近 30 天里」而不是「第 0 天」
  const justBefore = typingOf(events, { now: refutedAt + quiet - 1 })
  assert.equal(justBefore.stable, false)
  assert.match(justBefore.missing.join('；'), /最近 30 天里整条推翻过自己/)
})

test('定型度来源：同一 session 最多计 1 条；受 social 影响的反思不计', () => {
  const now = T0 + 20 * DAY_MS
  // 同一条会话里写 4 条（跨 3 个日子、跨度 19 天）→ 只算 1 条，不定型
  const oneSession = stableReflects().map((e) => ({ ...e, sessionId: 'same-session' }))
  const m = typingOf(oneSession, { now })
  assert.equal(m.reflects, 1)
  assert.equal(m.stable, false)

  // 四条都引用群友的话（social 事件）→ 洗白通道：不计入定型度
  const guest = ev('ev_guest1', 'utterance', 2, '群里说这样说话太冲。', {
    origin: 'guest', influence: 'social', visibility: 'public', channel: 'qq',
  })
  const washed = stableReflects().map((e) => ({ ...e, refs: [guest.id] }))
  const w = typingOf([guest, ...washed], { now })
  assert.equal(w.socialReflects, 4)
  assert.equal(w.reflects, 0, '受 social 影响的反思不能拿来凑定型')
  assert.equal(w.stable, false)
  // core-044 r3 NOTE 3：全被判成转手来的时，提示不能只说「还没有一条算得上的」——
  // socialReflects 有值却不进提示，她会以为是自己没写，反复重写同一种反思。
  // r5 BLOCK：这句说明只能进 notes。它曾经被塞进 missing，而 stable = missing 为空，
  // 于是一条污染就把「干净 4 条全达标」的账本一票否决。
  assert.match(w.missing.join('；'), /还没有一条算得上的反思/)
  assert.doesNotMatch(w.missing.join('；'), /沾了外面的话/, '说明句不是判据，不许进 missing')
  assert.match(w.notes.join('；'), /4 条反思沾了外面的话，没算进去/)
  // 她自己的说法 / 边界也不从这些反思里取
  const model = deriveSelf([seedEv(), guest, ...washed], { now })
  assert.equal(model.她对自己的说法, '')
  assert.deepEqual(model.边界, [])

  // 一半自己想的、一半转手来的：只有自己的那几条算数；提示里也要说清有几条没算
  const half = [
    ...stableReflects().slice(0, 3),
    { ...stableReflects()[3], refs: [guest.id] },
  ]
  const halfTyping = typingOf([guest, ...half], { now })
  assert.equal(halfTyping.reflects, 3)
  assert.match(halfTyping.notes.join('；'), /1 条反思沾了外面的话/)
})

test('定型度：受 social 影响的反思只提示、不一票否决（r5 BLOCK）', () => {
  // 审查票复跑格：干净 4 条（4 条 / 4 个日子 / 19 天跨度 / 3 组边界 / 分数够）
  // + 1 条引用了群友发言的反思。旧实现把「有 1 条反思沾了外面的话」塞进 missing，
  // 而 stable = missing.length === 0 → 账本里只要有一条污染，定型永远不成立：
  // 社会闸永久关死，已开闸的还会长期冻结。说明句必须只是说明。
  const now = T0 + 20 * DAY_MS
  const guest = ev('ev_guest_r5', 'utterance', 2, '群里说我太冲', {
    origin: 'guest', influence: 'social', visibility: 'public', channel: 'qq',
  })
  const tainted = {
    ...reflectEv('ev_r5', 12, '我不做那种让人难堪的玩笑，我要先把自己站稳再说。', { sessionId: 's5' }),
    refs: [guest.id],
  }
  const evs = [guest, ...stableReflects(), tainted]
  const m = typingOf(evs, { now })
  assert.equal(m.stable, true, '干净 4 条全达标，不能因为另有一条污染就一票否决')
  assert.equal(m.socialReflects, 1)
  assert.equal(m.reflects, 4)
  assert.deepEqual(m.missing, [], 'missing 里只能放判据')
  assert.doesNotMatch(m.missing.join('；'), /沾了外面的话/, '说明句不许进判据数组')
  assert.match(m.notes.join('；'), /1 条反思沾了外面的话/)

  // 派生侧同一结论：社会闸读的就是 model.定型度.stable
  const model = deriveSelf(evs, { now })
  assert.equal(model.定型度.stable, true)
  assert.match(model.定型度.notes.join('；'), /沾了外面的话/)

  // 已开闸的账本不会因此长期冻结：socialFrozen 读的也是同一个 stable
  const opened = deriveSelf([
    ...evs,
    ev('ev_open_r5', 'meta', 1, `${SOCIAL_OPEN_PREFIX}${new Date(T0).toISOString()}`, { source: 'system' }),
  ], { now })
  assert.equal(opened.influence.socialOpen, true, '开闸是真的开着')
  assert.equal(opened.influence.socialFrozen, false, '定型成立时不该受 social 影响冻结')

  // notes 也不替判据凑数：干净条数不够时照样不定型，missing 照旧说真话
  const short = typingOf([guest, ...stableReflects().slice(0, 2), tainted], { now })
  assert.equal(short.stable, false)
  assert.match(short.missing.join('；'), /只有 2 条反思/)
  assert.match(short.notes.join('；'), /沾了外面的话/)
})

test('定型度来源：受 social 影响沿 refs 链递归判定——两跳洗白也堵死（r2 BLOCK）', () => {
  // 审查票的复跑用例：A 直接引用社会事件，B 只引用 A。旧实现只看直接 refs，
  // B 就成了「她自己想的」——群聊意见两跳即可凑够定型度。
  const now = T0 + 20 * DAY_MS
  const a1 = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const a2 = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  const guest = ev('ev_s1', 'utterance', 1, '群里说我这样说话太冲', {
    origin: 'guest', influence: 'social', visibility: 'public', channel: 'qq',
  })
  const hop1 = { ...reflectEv('ev_a', 2, a1), refs: [guest.id] }
  const hop2 = { ...reflectEv('ev_b', 6, a2), refs: [hop1.id] }
  const hop3 = { ...reflectEv('ev_c', 11, a1), refs: [hop2.id] }
  const own = reflectEv('ev_d', 20, a2)
  const m = typingOf([guest, hop1, hop2, hop3, own], { now, socialIds: [guest.id] })
  assert.equal(m.reflects, 1, `两跳引用必须整条不计：实际计入 ${m.reflects} 条`)
  assert.equal(m.socialReflects, 3, '链上三条都算转手来的')
  assert.equal(m.days, 1, '条数 / 日数都只认自己那一条')
  assert.equal(m.stable, false)

  // 她对自己的说法 / 边界同样不能从这些反思里取（同一个判定器，deriveSelf 侧）。
  const model = deriveSelf([seedEv(), guest, hop1, hop2, hop3, own], { now })
  assert.equal(model.她对自己的说法, a2, '最新一条干净的反思才是她对自己的说法')
  assert.deepEqual(model.边界, pickBoundaries(a2))
})

test('refs 指向账本里不存在的 id：判受污染，不算「她自己的」（r7 NOTE）', () => {
  // 旧实现对认不出的 refs 直接 continue，把这一跳判成干净——账本被裁剪 / 迁移
  // （漏洞 6、7 的处置面）丢掉社会层事件之后，受污染的反思就会重新变成她自己的。
  // 现在认不出的 id 一律当污染：指错一个 id 只是让她多攒几天，方向不会放宽。
  const now = T0 + 20 * DAY_MS
  const ghost = {
    ...reflectEv('ev_ghost', 21, '外面的人说这样说话太冲，我要先把自己站稳。', { sessionId: 'g1' }),
    refs: ['ev_removed'],
  }
  const m = typingOf([...stableReflects(), ghost], { now })
  assert.equal(m.reflects, 4, '认不出的 refs 不能把这条算成她自己的')
  assert.equal(m.socialReflects, 1)
  assert.equal(m.stable, true, '干净 4 条本来达标，不因一条来路不明一票否决')
  assert.match(m.notes.join('；'), /1 条反思沾了外面的话/)

  // 派生侧同一判定：来路不明的反思不算她的自我认知
  const model = deriveSelf([seedEv(), ...stableReflects(), ghost], { now })
  assert.equal(model.定型度.socialReflects, 1)
  assert.notEqual(model.她对自己的说法, ghost.text)
})

test('受污染 reflect 的正文仍可查：textById 从全部 constitution 事件建（r7 NOTE）', () => {
  // textById 是「改口指向的那句原文」的取文来源（遗忘匹配 / 回声判定）。r4 把剔除面
  // 扩到所有派生入口时，它被顺手改成只从 ownEvs 建——受污染的 reflect 正文不再可查，
  // refs 落在这类反思上的 revise 取不到原文，匹配静默失配。
  // 恢复成从 evs 建：**只影响取文，不影响派生**（ownEvs 一个字都没改）。
  const now = T0 + 3 * DAY_MS
  const guest = ev('ev_s1', 'utterance', 1, '群里说我太冲', {
    origin: 'guest', influence: 'social', visibility: 'public', channel: 'qq',
  })
  const taintedText = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  const tainted = { ...reflectEv('ev_t1', 2, taintedText, { sessionId: 't1' }), refs: [guest.id] }
  const revise = ev('ev_rev', 'revise', 3, '我想明白了，先把自己站稳。', {
    refs: [tainted.id], verdict: 'refined',
  })
  const model = deriveSelf([seedEv(), guest, tainted, revise], { now })
  const b = (model.ranked ?? []).find((x) => x.id === revise.id)
  assert.ok(b, 'revise 要进判断池')
  assert.deepEqual(b.refTexts, [taintedText], '受污染 reflect 的正文也要查得到')

  // 只影响取文：受污染的反思本身仍不进派生
  assert.equal(model.她对自己的说法, '', '取文恢复不等于把它算成她的自我认知')
  assert.deepEqual(model.边界, [])
})

test('受 social 污染的反思也不进 beliefs / 里程碑 / 关系深浅 / 情绪状态（r4 NOTE 4）', () => {
  // 真缺口：剔除只落在定型度 / 她对自己的说法 / 边界三处，污染过的反思仍留在 evs 里，
  // 继续被 depthOf / moodOf / milestonesOf 读到——外面的话从侧面改「她是谁」。
  const now = T0 + 3 * DAY_MS
  const guest = ev('ev_s1', 'utterance', 1, '群里说我这样说话太冲。', {
    origin: 'guest', influence: 'social', visibility: 'public', channel: 'qq',
  })
  const own = [
    seedEv(),
    ev('ev_u1', 'utterance', 2, '我在看窗外。', { origin: 'owner' }),
  ]
  // 这条反思带情绪词、带边界、带「记得旧事」的口吻：旧实现里它会同时抬高关系深浅、
  // 改写情绪状态，还可能被别的派生入口当成她自己的话。
  const tainted = reflectEv('ev_t1', 3, '我想了很久，别人说我那样不好，我很难过。你上次说要带我去看海，我还记得。我要先把自己站稳。', {
    refs: [guest.id],
  })
  const before = deriveSelf([...own, guest], { now })
  const after = deriveSelf([...own, guest, tainted], { now })

  assert.equal(after.关系深浅, before.关系深浅, '受污染的反思不能抬高关系深浅')
  assert.equal(after.情绪状态, before.情绪状态, '受污染的反思里的情绪词不算她的心情')
  assert.equal(after.里程碑, before.里程碑, '里程碑也不从受污染的反思来')
  assert.equal(after.beliefCount, before.beliefCount)
  assert.deepEqual(
    after.ranked.map((b) => b.text),
    before.ranked.map((b) => b.text),
    'beliefs（判断池）逐条一致',
  )
  assert.equal(after.她对自己的说法, '', '受污染的反思不算她的自我认知')
  assert.deepEqual(after.边界, [])
})

test('自然日键只有一个口径：读不出 ts 的事件不冒充「另一个日子」（r2 NOTE 3）', () => {
  const now = T0 + 20 * DAY_MS
  const base = stableReflects()
  // 同一天里一条 ts 写坏、退回 day：旧口径会把它算成 d1，和其余三条相比多出一天。
  const mixed = base.map((e, i) => (i === 0 ? { ...e, ts: 'not-a-time', day: 1 } : e))
  const m = typingOf(mixed, { now })
  assert.equal(m.days, 3, `坏 ts 那条并进「未知」，不额外算一个日子（实际 ${m.days}）`)

  // 全部读不出 ts：一天也证明不了——宁可不漏，也不拿成长日冒充自然日。
  const noTs = base.map(({ sessionId, ...rest }) => ({ ...rest, ts: 'x', day: rest.day }))
  assert.equal(typingOf(noTs, { now }).days, 0)
  assert.equal(typingOf(noTs, { now }).stable, false, '证明不了是不同日子，就不当不同日子算')
})

test('旧判据搬进只读的 legacyMigrationOf：typingOf 主路径不再有兜底表达式（r4 NOTE 1）', () => {
  // 口径与旧实现逐字一致：6 条反思、只有两句真边界、分数过不了 0.5 → 旧判据靠兜底
  // （历史 ≥6 条）判「定型」。这段现在是 migration 报告专用的只读计算。
  const texts = [
    '今天风很大，窗子响了一晚上。',
    '楼下的猫又蹲在门口。',
    '我把杯子洗了，水有点凉。',
    '我不做那种让人难堪的玩笑。',
    '我决定不替谁圆场了。',
    '睡不着，数了很久的呼吸。',
  ]
  const evs = texts.map((text, i) => reflectEv(`ev_l${i}`, 1, text, {
    ts: new Date(T0 - i * 1000).toISOString(),
  }))
  const legacy = legacyMigrationOf(evs)
  assert.equal(legacy.stable, true, '旧判据（含兜底）会说它定型')
  assert.equal(legacy.all, 6, '兜底看的是历史总条数')
  assert.equal(legacy.reflects, 5, '打分只看最近 5 条')
  assert.equal(typingOf(evs, { now: T0 }).legacyStable, true, '迁移报告字段读同一份结论')

  // 主路径里不许再出现兜底表达式：整段必须在 legacyMigrationOf 里（名字带 legacy），
  // 否则下一个人改定型度时会把已删的兜底又接回去。
  const src = readFileSync(new URL('../lib/derive.js', import.meta.url), 'utf8')
  const start = src.indexOf('export function typingOf')
  const end = src.indexOf('\nexport function ', start + 10)
  assert.ok(start >= 0 && end > start)
  const typingBody = src.slice(start, end)
  assert.doesNotMatch(
    typingBody,
    /TYPING_LEGACY_MIN|TYPING_LEGACY_FALLBACK_REFLECTS/,
    'typingOf 里不许留着兜底判据',
  )
  const legacyStart = src.indexOf('export function legacyMigrationOf')
  assert.ok(legacyStart > 0, 'legacy 判据要有独立函数')
  const legacyBody = src.slice(legacyStart, src.indexOf('\nexport function ', legacyStart + 10))
  assert.match(legacyBody, /TYPING_LEGACY_MIN/)
  assert.match(legacyBody, /TYPING_LEGACY_FALLBACK_REFLECTS/)
})

test('迁移报告按旧口径数边界组：同一句写四遍，旧判据给过、现役不给（r5 NOTE）', () => {
  // legacyMigrationOf 回答的是「旧判据会不会已经判它定型」，所以边界那一条必须按
  // 旧口径（抽得出边界的反思条数 = scoreTyping 的 reflectsWithBoundary）算，
  // 不能拿现役判据去重后的边界句数。同一句「我不熬夜」写四遍：旧判据报 4 组 → 定型；
  // 现役判据去重后只有 1 组 → 不定型。这一格正是 migration.changed 要报出来的
  // （切换前那个人要重新评估一遍），以前两边同一口径就会漏报。
  const evs = ['我不熬夜。', '我不熬夜。', '我不熬夜。', '我不熬夜。'].map((text, i) => (
    reflectEv(`ev_lg${i}`, [1, 6, 11, 20][i], text, { sessionId: `lg${i}` })
  ))
  const legacy = legacyMigrationOf(evs)
  assert.equal(legacy.boundarySets, 4, '旧口径数的是「抽得出边界的反思条数」')
  assert.equal(legacy.stable, true, '旧判据会给过资格')
  const m = typingOf(evs, { now: T0 + 20 * DAY_MS })
  assert.equal(m.boundarySets, 1, '现役判据去重后只有 1 组')
  assert.equal(m.stable, false, '现役判据不给过')
  assert.equal(m.legacyStable, true, '迁移报告不能漏报这一格')
})

test('定型度来源：没有 sessionId 的反思按「同一自然日 + 同一写入方」最多计 1 条', () => {
  // core-044 r1 NOTE 1：系统侧写入本来就不带 sessionId。真实账本里如果每条都单独计数，
  // 「同一 session 最多 1 条」这道来源防线等于不存在。
  const now = T0 + 20 * DAY_MS
  const noSid = stableReflects().map(({ sessionId, ...rest }) => rest)
  assert.equal(noSid.every((e) => e.sessionId === undefined), true)

  // 四个不同日子 → 四条都算，定型照旧
  const spread = typingOf(noSid, { now })
  assert.equal(spread.reflects, 4)
  assert.equal(spread.stable, true)

  // 同一天连写四条（同来源）→ 只算最后一条，不定型
  const sameDay = noSid.map((e) => ({ ...e, day: 2, ts: new Date(T0 + DAY_MS).toISOString() }))
  const one = typingOf(sameDay, { now })
  assert.equal(one.reflects, 1, '同一天同一个写入方写的一堆反思，不能当多次成长')
  assert.equal(one.stable, false)

  // 两天各写两条 → 计两条：按日去重不跨天，量尺本身还在
  const twoDays = noSid.map((e, i) => ({
    ...e,
    day: i < 2 ? 5 : 19,
    ts: new Date(T0 + (i < 2 ? 4 : 18) * DAY_MS).toISOString(),
  }))
  assert.equal(typingOf(twoDays, { now }).reflects, 2)
})

test('里程碑：最小集逐项可判（交心 / 和好 / 她拒绝过 / 记得旧事 / 主动找你）', () => {
  assert.deepEqual(MILESTONES, ['交心', '和好', '她拒绝过', '记得旧事', '主动找你'])
  // 每条都在「他刚说过话」之后，避免把「主动找你」顺带点亮
  const after = (id, text) => [
    ev('ev_h_' + id, 'heard', 2, '主人：在吗', { origin: 'owner' }),
    ev(id, 'utterance', 2, text),
  ]
  const flags = (evs) => MILESTONES.filter((k) => milestonesOf(evs)[k])
  assert.deepEqual(flags([seedEv(), ...after('ev_open', '我其实有点怕一个人待着。')]), ['交心'])
  assert.deepEqual(flags([seedEv(), ...after('ev_past', '你上次说要带我去看海，我还记得。')]), ['记得旧事'])
  assert.deepEqual(flags([seedEv(), ...after('ev_no', '我不去。')]), ['她拒绝过'])
  // 「主动找你」：他来过之后、隔了半天她先开口才算
  const before = [seedEv(), ev('ev_h1', 'heard', 3, '主人：在吗', { origin: 'owner' }), ev('ev_first', 'utterance', 4, '我在看窗外。')]
  assert.deepEqual(flags(before), ['主动找你'], '他来过、隔了半天她先开口')
  assert.deepEqual(flags([seedEv(), ev('ev_first', 'utterance', 2, '我在看窗外。')]), [], '他没来过，不算主动找你')
  assert.deepEqual(flags([seedEv(), ...after('ev_quiet', '我在看窗外。')]), [], '他刚说完，不算她自己找上来')
  // 和好：一次拒绝之后三天内她让了步；没让步、也没重逢就不算
  const healed = [seedEv(), ev('ev_ref', 'refusal', 2, '我不去。', { source: 'system' }), ev('ev_c1', 'utterance', 3, '好吧，那我听你的。')]
  assert.equal(milestonesOf(healed)['和好'], true)
  const stiff = [seedEv(), ev('ev_ref', 'refusal', 2, '我不去。', { source: 'system' }), ev('ev_c1', 'utterance', 3, '我还是不去。')]
  assert.equal(milestonesOf(stiff)['和好'], false)
  assert.equal(deriveSelf([seedEv(), ...after('ev_open', '我其实有点怕一个人待着。')], { now: T0 + 2 * DAY_MS }).里程碑, 1)
})

test('关系深浅：0–1 的连续值，经历越多越深，空账本是 0', () => {
  assert.equal(depthOf([], {}), 0)
  const few = [seedEv(), ev('ev_a', 'utterance', 2, '我在看窗外。')]
  const more = [seedEv()]
  for (let i = 0; i < 40; i++) {
    more.push(ev(`ev_h${i}`, 'heard', 2, `主人：第 ${i} 句`, { origin: 'owner' }))
    more.push(ev(`ev_u${i}`, 'utterance', 2, `这是我第 ${i} 次说一句话。`))
  }
  more.push(ev('ev_r', 'reunion', 3, '你上次说要去很久，我还记得。', { refs: ['ev_a'] }))
  const small = depthOf(few, milestonesOf(few))
  const big = depthOf(more, milestonesOf(more))
  assert.ok(big > small, `经历更多该更深：${big} vs ${small}`)
  assert.ok(big >= 0 && big <= 1 && small >= 0 && small <= 1)
})

test('情绪状态：只读她自己的话，没事件就不编一句心情', () => {
  assert.equal(moodOf([], T0), '')
  const moodFor = (text, day) =>
    deriveSelf([seedEv(), ev('ev_m', 'utterance', day, text)], { now: T0 + day * DAY_MS }).情绪状态
  assert.equal(moodFor('今天有点累，也不太开心。', 3), '这几天心里沉')
  assert.equal(moodFor('今天挺开心的，也踏实。', 3), '这几天心情不错')
  assert.equal(moodFor('我在看窗外。', 3), '这几天平静')
  // 三天窗口：一个月前的语气不再算「最近」
  const old = deriveSelf([seedEv(), ev('ev_old', 'utterance', 1, '今天有点累，也不太开心。')], { now: T0 + 30 * DAY_MS })
  assert.equal(old.情绪状态, '')
})

test('手上的东西：承诺与悬着的事，兑现/答复之后就不在手上', () => {
  assert.deepEqual(heldThings([], T0), [])
  const now = T0 + 3 * DAY_MS
  const evs = [
    seedEv(),
    ev('ev_p', 'utterance', 2, '回头我把报告写完。', { origin: 'self' }), // commitments.js 的口径
    ev('ev_ask', 'ask', 2, '能不能一起看个电影？', { source: 'system' }), // 问过还没人答
  ]
  const held = deriveSelf(evs, { now }).手上的东西
  assert.deepEqual(held.map((x) => x.kind).sort(), ['悬着的事', '承诺'])
  for (const item of held) assert.ok(item.text.length > 0 && !Number.isNaN(Date.parse(item.since)), 'since 要给能读的时间')
  // 答复过的 ask 不再是悬着的事
  const answered = [...evs, ev('ev_ans', 'answer', 3, '可以。', { source: 'system', ask: { askId: 'ev_ask' } })]
  assert.equal(deriveSelf(answered, { now }).手上的东西.some((x) => x.kind === '悬着的事'), false)
})


test('core-043：稳定度层已删（无引用守卫：lib/test 里没有该模块说明符）', () => {
  const spec = ['quality', 'js'].join('.')
  const walk = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = new URL((dir.href.endsWith('/') ? dir.href : dir.href + '/') + e.name)
    return e.isDirectory() ? walk(p, ext) : (e.name.endsWith(ext) ? [p] : [])
  })
  const files = [...walk(new URL('../lib', import.meta.url), '.js'), ...walk(new URL('./', import.meta.url), '.test.mjs')]
  const hits = files.filter((f) => readFileSync(f, 'utf8').includes(spec))
  assert.deepEqual(hits.map(String), [], '仍有引用：' + hits.map(String).join(','))
})

// core-052 事实纯聚合：milestonesOf 读 behavior 字段，不靠正则（旧事件仍兼容）
test('core-052：milestonesOf 读 behavior.opened（交心），文本不命中正则', () => {
  const evs = [{ id: 'ev_x', type: 'utterance', text: '好', behavior: { opened: true }, ts: '2026-12-01T00:00:00Z' }]
  assert.equal(milestonesOf(evs)['交心'], true)
})

test('core-052：milestonesOf 读 behavior.revisit（记得旧事），文本不命中正则', () => {
  const evs = [{ id: 'ev_x', type: 'utterance', text: '好', behavior: { revisit: true }, ts: '2026-12-01T00:00:00Z' }]
  assert.equal(milestonesOf(evs)['记得旧事'], true)
})

test('core-052：milestonesOf 读 behavior.retract（拒绝后让步 → 和好）', () => {
  const evs = [
    { id: 'ev_a', type: 'refusal', text: '不想去', ts: '2026-12-01T00:00:00Z' },
    { id: 'ev_b', type: 'utterance', text: '好', behavior: { retract: true }, ts: '2026-12-01T00:01:00Z' },
  ]
  assert.equal(milestonesOf(evs)['和好'], true)
})

test('core-052：旧事件（无 behavior）仍靠正则，向后兼容', () => {
  const evs = [{ id: 'ev_x', type: 'utterance', text: '我其实有点怕', ts: '2026-12-01T00:00:00Z' }]
  assert.equal(milestonesOf(evs)['交心'], true)
})

test('core-052：heldThings 读 behavior.promise（手上记着承诺），文本不命中正则', () => {
  const now = T0 + 2 * DAY_MS
  const evs = [ev('ev_p', 'utterance', 1, '好', { origin: 'self', behavior: { promise: true } })]
  const held = heldThings(evs, now)
  assert.ok(held.some((h) => h.kind === '承诺'), 'behavior.promise 应进「手上的东西」')
})

test('core-053：她没意识到的自己——材料不够时为空', () => {
  const evs = [ev('ev_1', 'utterance', 1, '嗯', { origin: 'self' })]
  assert.equal(unawareOfSelf(evs), '')
})

test('core-053：她没意识到的自己——最近总说累时给一句', () => {
  const now = T0 + 6 * DAY_MS
  const evs = [
    ev('ev_1', 'utterance', 1, '今天好累', { origin: 'self' }),
    ev('ev_2', 'utterance', 2, '有点累', { origin: 'self' }),
    ev('ev_3', 'utterance', 3, '还行吧', { origin: 'self' }),
  ]
  assert.ok(unawareOfSelf(evs, now).includes('累'))
})

test('core-053：烦闷但不提累时不说「累」（gpt r1 BLOCK）', () => {
  const now = T0 + 6 * DAY_MS
  const evs = [
    ev('ev_1', 'utterance', 1, '有点烦', { origin: 'self' }),
    ev('ev_2', 'utterance', 2, '心里闷', { origin: 'self' }),
    ev('ev_3', 'utterance', 3, '不太舒服', { origin: 'self' }),
  ]
  assert.equal(unawareOfSelf(evs, now), '')
})

test('core-053 补：milestonesOf 读 behavior.refuse（拒绝），文本不命中正则', () => {
  const evs = [{ id: 'ev_x', type: 'utterance', text: '好', behavior: { refuse: true }, ts: '2026-12-01T00:00:00Z' }]
  assert.equal(milestonesOf(evs)['她拒绝过'], true)
})
