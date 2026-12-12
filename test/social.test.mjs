/**
 * social.test.mjs —— 社会层开闸的两个工具（core-044 加固）
 *
 * 这里只测「她按下那一刻」的入口，闸的判据在 socialgate.test.mjs：
 *   ① 差着的时候调用 social_open 什么都不写（不是"写了但标失败"）；
 *   ② 理由引用：没理由 / refs 空 / 指到非反思 / 指到受 social 影响的反思 → 一律拒；
 *   ③ 冷却：**30 分钟内任何主人发言都算接触**（含一句晚安、只有 `seen:` 的空标记）
 *      → 拒；「在推这件事」只决定用哪句理由（r5 NOTE 3：对外文案与实现对齐）；
 *   ④ 开是事件不是配置：开完 deriveSelf 认；再调幂等；
 *   ⑤ social_close 可关，开关都写日志；关了还能再开；
 *   ⑥ 身份文档只在"可以决定"和"已经开了"两处提到外面的人。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { deriveSelf, SOCIAL_OPEN_PREFIX, SOCIAL_CLOSE_PREFIX } from '../lib/derive.js'
import { appendEvent, readEvents } from '../lib/store.js'
import {
  registerSocialOpen, openCooldown, checkReasonRefs, checkReopenRefs, SOCIAL_OPEN_COOLDOWN_MS,
} from '../lib/social.js'
import { evaluateSocialGate } from '../lib/socialgate.js'
import { renderSelfDoc } from '../lib/selfdoc.js'
import { _resetExternalTurn, setExternalHeard } from '../lib/extturn.js'

const NOW = Date.now()
const MIN = 60 * 1000

async function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-'))
}

/** 临时家：一条 seed + 一条她自己的反思（refs 指向 seed）。 */
async function seedHome(root, reflectText = '我不做那种让人难堪的玩笑。') {
  const seed = await appendEvent(
    { type: 'seed', text: '种' },
    { day: 1, stage: 1, source: 'system' },
    root,
  )
  const reflect = await appendEvent(
    { type: 'reflect', text: reflectText, refs: [seed.id] },
    { day: 2, stage: 1, source: 'system' },
    root,
  )
  return { seed, reflect }
}

function fakeCtx() {
  const tools = []
  return {
    tools: { register: (spec) => { tools.push(spec); return spec } },
    toolsList: tools,
  }
}

const OK_REASON = '我想清楚了：外面的人可以教我怎么处世，但改不了我信什么。'

/** 真实闸 + 桩模型：定型度由测试给，闸的其他部分（开关状态）都是真的。 */
function register(ctx, root, typed = true) {
  return registerSocialOpen(ctx, {
    root,
    evaluate: ({ events }) => evaluateSocialGate({
      model: { 定型度: { stable: typed, score: 0.9 } },
      events,
    }),
  })
}

// ---------------------------------------------------------------- 理由引用

test('理由引用：缺理由 / 空 refs / 指向非反思 / 指向受 social 影响的反思都拒', async () => {
  const root = await tmpRoot()
  const { seed, reflect } = await seedHome(root)
  // 一条普通事件（不是反思）与一条受 social 影响的反思，用来验引用类型。
  const utterance = await appendEvent(
    { type: 'utterance', text: '我在看窗外。' },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  const social = await appendEvent(
    { type: 'utterance', text: '群里说这样说话太冲。', origin: 'guest', influence: 'social', channel: 'qq' },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  const washed = await appendEvent(
    { type: 'reflect', text: '我想了想群里那句话。', refs: [social.id] },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  // core-044 r3 NOTE（隔离带口径）：隔离带里的反思不是「外面转手来的」，不算污染；
  // 但它从不参与派生（typingOf 读滤掉 none 的 constitutionEvents），所以也不能当
  // 「她稳了」的凭证——不算污染，但不可用。
  const belt = await appendEvent(
    { type: 'reflect', text: '隔离带里想过的一句。', refs: [seed.id], influence: 'none' },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  assert.ok(utterance.id && washed.id && belt.id)

  const ctx = fakeCtx()
  register(ctx, root)
  const tool = ctx.toolsList[0]
  const before = (await readEvents(root)).events.length

  const noReason = await tool.execute({ reason: '开', refs: [reflect.id] })
  assert.equal(noReason.ok, false)
  assert.match(noReason.note, /为什么/)

  const noRefs = await tool.execute({ reason: OK_REASON, refs: [] })
  assert.equal(noRefs.ok, false)
  assert.match(noRefs.note, /反思/)

  const wrongType = await tool.execute({ reason: OK_REASON, refs: [utterance.id] })
  assert.equal(wrongType.ok, false, '指到普通事件不算「从反思来的」')

  const washedRef = await tool.execute({ reason: OK_REASON, refs: [washed.id] })
  assert.equal(washedRef.ok, false, '受 social 影响的反思不能当开闸理由')

  const beltRef = await tool.execute({ reason: OK_REASON, refs: [belt.id] })
  assert.equal(beltRef.ok, false, '隔离带里的反思也不能当开闸理由（不参与派生 = 不可用）')

  const missing = await tool.execute({ reason: OK_REASON, refs: ['ev_AAAAAAAAAAAAAAAAAAAAAAAA'] })
  assert.equal(missing.ok, false)

  assert.equal((await readEvents(root)).events.length, before, '拒收一个字节都不写')

  // 纯函数侧：checkReasonRefs 分得清好坏
  const { events } = await readEvents(root)
  assert.deepEqual(checkReasonRefs(events, [reflect.id]).good, [reflect.id])
  assert.deepEqual(checkReasonRefs(events, [reflect.id, seed.id]).bad, [seed.id])
  assert.deepEqual(checkReasonRefs(events, [washed.id]).bad, [washed.id])
  assert.deepEqual(checkReasonRefs(events, [belt.id]).bad, [belt.id], '隔离带反思 bad，不是 good')
  // 派生侧同一口径：隔离带反思在 deriveSelf 入口就被滤掉，既不计入定型度、
  // 也不算「转手来的」污染（socialReflects 只有 washed 那一条）。
  assert.equal(deriveSelf(events).定型度.socialReflects, 1)
})

test('理由引用沿 refs 链递归：引用一条「引用过社会事件」的反思也拒（r2 BLOCK）', async () => {
  // 和 derive.js 的定型度同一处漏法：只判直接 refs 时，开闸理由也能两跳洗白。
  const root = await tmpRoot()
  const { seed, reflect } = await seedHome(root)
  const social = await appendEvent(
    { type: 'utterance', text: '群里说这样说话太冲。', origin: 'guest', influence: 'social', channel: 'qq' },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  const hop1 = await appendEvent(
    { type: 'reflect', text: '我想了想群里那句话。', refs: [social.id] },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  const hop2 = await appendEvent(
    { type: 'reflect', text: '那句话我昨天又想过一遍。', refs: [hop1.id] },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  assert.ok(seed.id && hop2.id)

  const { events } = await readEvents(root)
  assert.deepEqual(checkReasonRefs(events, [hop1.id]).bad, [hop1.id])
  assert.deepEqual(checkReasonRefs(events, [hop2.id]).bad, [hop2.id], '两跳的也算转手来的')
  assert.deepEqual(checkReasonRefs(events, [reflect.id]).good, [reflect.id])

  // 执行侧同样拒，且一个字节都不写
  const ctx = fakeCtx()
  register(ctx, root)
  const before = events.length
  const out = await ctx.toolsList[0].execute({ reason: OK_REASON, refs: [hop2.id] })
  assert.equal(out.ok, false)
  assert.match(out.note, /反思/)
  assert.equal((await readEvents(root)).events.length, before)
})

// ---------------------------------------------------------------- 冷却

test('冷却：主人最近提到「开闸 / social / 开」→ 拒；他刚说完话（无正文）也拒', async () => {
  const root = await tmpRoot()
  const { reflect } = await seedHome(root)
  await appendEvent(
    {
      type: 'heard', text: '主人：你该开闸了吧', origin: 'owner', influence: 'constitution',
      visibility: 'private', channel: 'qq', ts: new Date(NOW - MIN).toISOString(),
    },
    { day: 3, stage: 1, source: 'system' },
    root,
  )

  const ctx = fakeCtx()
  register(ctx, root)
  const out = await ctx.toolsList[0].execute({ reason: OK_REASON, refs: [reflect.id] })
  assert.equal(out.ok, false)
  assert.match(out.note, /他刚提到这件事/)

  // GUI：只有 seen 标记、没有正文 → 按「他刚说完话」拒（宁可保守）
  const root2 = await tmpRoot()
  const home2 = await seedHome(root2)
  await appendEvent(
    { type: 'meta', text: `seen:${new Date(NOW - MIN).toISOString()}`, ts: new Date(NOW - MIN).toISOString() },
    { day: 3, stage: 1, source: 'system' },
    root2,
  )
  const ctx2 = fakeCtx()
  register(ctx2, root2)
  const out2 = await ctx2.toolsList[0].execute({ reason: OK_REASON, refs: [home2.reflect.id] })
  assert.equal(out2.ok, false)
  assert.match(out2.note, /他刚说完话/)

  // 超过冷却窗口：不再拦
  const root3 = await tmpRoot()
  const home3 = await seedHome(root3)
  await appendEvent(
    {
      type: 'heard', text: '主人：你该开闸了吧', origin: 'owner', influence: 'constitution',
      visibility: 'private', channel: 'qq',
      ts: new Date(NOW - SOCIAL_OPEN_COOLDOWN_MS - MIN).toISOString(),
    },
    { day: 3, stage: 1, source: 'system' },
    root3,
  )
  const ctx3 = fakeCtx()
  register(ctx3, root3)
  const out3 = await ctx3.toolsList[0].execute({ reason: OK_REASON, refs: [home3.reflect.id] })
  assert.equal(out3.ok, true, '两小时前说过的话不算「这一轮」')

  // 纯函数：当前渠道轮的原话也算；单字「开」只在独立成词时算
  assert.equal(openCooldown([], { now: NOW, currentOwnerText: '开吧' }).blocked, true)
  assert.equal(openCooldown([], { now: NOW, currentOwnerText: '开' }).blocked, true)
  assert.equal(openCooldown([], { now: NOW, currentOwnerText: '今天很开心，开始收拾屋子。' }).blocked, false)
  assert.equal(openCooldown([], { now: NOW, currentOwnerText: '今天天气不错' }).blocked, false)
})

test('冷却把「晚安」也算接触：说明里写明这件事，她不用靠试错发现（r2 NOTE 5）', async () => {
  // 规则本身不改：30 分钟挡的是「主人推着开」这个入口，一句晚安同样算他刚说过话。
  //
  // core-044 r3 NOTE 4（知情取舍，已确认保留这条规则）：**任何**主人发言——
  // 包括一句晚安、一条只有 `seen:` 的标记——都会把接下来 30 分钟锁掉。
  // 真机上主人几乎每轮都在说话时，这道闸确实会长期开不了；这是为堵「主人推着开」
  // 这个入口付的代价，不是 bug。不改成「只认带开闸字样的发言」：那样主人一句
  // 「我最近在想，人该不该让外面的人进来」就绕过去了。
  // 但拒绝理由对她要是可预判的——所以写进工具说明，让她知道这阵子先别开。
  const root = await tmpRoot()
  const { reflect } = await seedHome(root)
  await appendEvent(
    {
      type: 'heard', text: '主人：晚安', origin: 'owner', influence: 'constitution',
      visibility: 'private', channel: 'qq', ts: new Date(NOW - MIN).toISOString(),
    },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  const ctx = fakeCtx()
  register(ctx, root)
  const [open] = ctx.toolsList
  const out = await open.execute({ reason: OK_REASON, refs: [reflect.id] })
  assert.equal(out.ok, false)
  assert.match(out.note, /他刚说完话/)

  assert.match(open.description, /刚说完话/, '说明里要有冷却这一条')
  assert.match(open.description, /一个人的时候/, '要告诉她这阵子先等一等，不是理由写错了')
  // r5 NOTE 3：文案要跟实现一致——是「30 分钟内任何主人发言都锁」（一句晚安也算），
  // 不是只认「在推这件事」的那一句。否则主人几乎每轮都说话时，读文档的人推不出
  // 这道闸为什么长期开不了。
  assert.match(open.description, /30 分钟/)
  assert.match(open.description, /晚安/)

  // 纯函数侧：「晚安」一样会挡住，规则没被悄悄放过
  const { events } = await readEvents(root)
  assert.equal(openCooldown(events, { now: NOW }).blocked, true)
})

test('数值 ts 的账本：冷却照样拦、关后重开照样过（r3 BLOCK）', () => {
  // 老夹具 / 手改账本里的 ts 是数值。旧实现用 `Date.parse(String(ts))` 读，
  // 数值上得到 NaN：冷却那边 `continue` 掉整条 → fail-open（主人刚说完话也拦不住）；
  // 关后重开这边永远不满足「关闸之后的反思」→ fail-closed（关过一次就开不回来）。
  // 现在两处都走 schema.js 的 tsMs（数值与 ISO 都认）。
  const now = NOW

  // 冷却：数值 ts 的一条主人发言 → 拦住（票里的复跑断言）
  assert.equal(
    openCooldown(
      [{ type: 'heard', origin: 'owner', text: '你该开闸了吧', ts: now - MIN }],
      { now },
    ).blocked,
    true,
    '冷却在数值 ts 上失效（fail-open）',
  )
  // 只有 seen: 标记、数值 ts：同样算他刚说完话
  assert.equal(
    openCooldown([{ type: 'meta', text: 'seen:2026-12-12T00:00:00.000Z', ts: now - MIN }], { now }).blocked,
    true,
  )
  // 超出窗口的数值 ts 不再拦（不是把所有数值 ts 一律当接触）
  assert.equal(
    openCooldown(
      [{ type: 'heard', origin: 'owner', text: '今天天气不错', ts: now - SOCIAL_OPEN_COOLDOWN_MS - MIN }],
      { now },
    ).blocked,
    false,
  )

  // 关后重开：反思是数值 ts、关闸时刻是 ISO → 通过（票里的复跑断言）
  assert.equal(
    checkReopenRefs([{ id: 'r1', type: 'reflect', ts: now }], ['r1'], new Date(now - 1000).toISOString()).ok,
    true,
    '关后重开在数值 ts 上永远拒（fail-closed）',
  )
  // 关闸时刻本身是数值（lastMetaAt 给 ISO，但调用方 / 夹具可能直接给数值）
  assert.equal(checkReopenRefs([{ id: 'r1', type: 'reflect', ts: now }], ['r1'], now - 1000).ok, true)
  // 反方向：反思在关闸之前的数值 ts 仍然拒（没有放宽到「数值就通过」）
  assert.equal(checkReopenRefs([{ id: 'r1', type: 'reflect', ts: now - 5000 }], ['r1'], now - 1000).ok, false)
  // 读不出时间的反思不冒充「关之后的」（口径不变）
  assert.equal(checkReopenRefs([{ id: 'r1', type: 'reflect', ts: 'not-a-time' }], ['r1'], now - 1000).ok, false)
})

test('原话旁路带时间：久远原文不触发冷却，本轮原文才触发（r6 NOTE 1）', async () => {
  // 纯函数：同一句「开吧」，时间不同，结论不同。
  assert.equal(
    openCooldown([], {
      now: NOW,
      currentOwnerText: '开吧',
      currentOwnerTextAt: NOW - SOCIAL_OPEN_COOLDOWN_MS - MIN,
    }).blocked,
    false,
    '久远原文不是「他刚提到这件事」——30 分钟窗口对原话也生效',
  )
  const recent = openCooldown([], { now: NOW, currentOwnerText: '开吧', currentOwnerTextAt: NOW - MIN })
  assert.equal(recent.blocked, true, '本轮原话照样拦')
  assert.match(recent.why, /刚提到/)
  // ISO 形态同样认（事件流里就是这么存的）
  assert.equal(
    openCooldown([], {
      now: NOW,
      currentOwnerText: '开吧',
      currentOwnerTextAt: new Date(NOW - SOCIAL_OPEN_COOLDOWN_MS - MIN).toISOString(),
    }).blocked,
    false,
  )
  // 未来时间不算「刚说过」
  assert.equal(
    openCooldown([], { now: NOW, currentOwnerText: '开吧', currentOwnerTextAt: NOW + MIN }).blocked,
    false,
  )

  // 执行侧：execute 真的把旁路的时间传下去了（只传文本时，久远原文会锁死闸门）。
  try {
    // 久远原文 → 不拦，闸够格就开得动
    const root = await tmpRoot()
    const { reflect } = await seedHome(root)
    setExternalHeard('开吧', { at: Date.now() - SOCIAL_OPEN_COOLDOWN_MS - MIN })
    const oldCtx = fakeCtx()
    register(oldCtx, root)
    const old = await oldCtx.toolsList[0].execute({ reason: OK_REASON, refs: [reflect.id] })
    assert.equal(old.ok, true, '几轮前留下的原话不该把冷却一直锁着')

    // 本轮原文 → 拦，且一个字节都不写
    const root2 = await tmpRoot()
    const home2 = await seedHome(root2)
    setExternalHeard('开吧', { at: Date.now() })
    const recentCtx = fakeCtx()
    register(recentCtx, root2)
    const before = (await readEvents(root2)).events.length
    const recentOut = await recentCtx.toolsList[0].execute({ reason: OK_REASON, refs: [home2.reflect.id] })
    assert.equal(recentOut.ok, false)
    assert.match(recentOut.note, /刚提到/)
    assert.equal((await readEvents(root2)).events.length, before, '被冷却拦住时一个字节都不写')
  } finally {
    _resetExternalTurn()
  }
})

test('冷却不认隔离带里的主人发言：不锁、理由也留空（r7 BLOCK）', async () => {
  // 隔离带（演练 / 外面那一趟，`influence:'none'`）里的发言，闸门本体
  // （socialgate 的 clean）与 deriveSelf 都不读——冷却这条也必须是同一口径。
  // 原来这里只按 type / origin 挑：隔离带里记下一句主人原话，就把真闸锁 30 分钟，
  // 回给她的理由还是假的「他刚说完话」。
  const belt = {
    type: 'heard', origin: 'owner', text: '今天风大', influence: 'none', ts: NOW - MIN,
  }
  const solo = openCooldown([belt], { now: NOW })
  assert.equal(solo.blocked, false, '隔离带的 owner 发言不能锁冷却')
  assert.equal(solo.why, '', '不是「他刚说完话」——理由不能编')

  // 只有 seen: 的隔离带标记同理
  assert.equal(
    openCooldown([{
      type: 'meta', text: `seen:${new Date(NOW - MIN).toISOString()}`, influence: 'none', ts: NOW - MIN,
    }], { now: NOW }).blocked,
    false,
  )

  // 同一条账本里还有真的主人发言：照样按真的那条锁（只滤 none，不是整条放行）
  const real = { type: 'heard', origin: 'owner', text: '晚安', ts: NOW - 2 * MIN }
  const mixed = openCooldown([belt, real], { now: NOW })
  assert.equal(mixed.blocked, true)
  assert.match(mixed.why, /刚说完话/)

  // 执行侧：账上只有隔离带发言时，闸够格就开得动（openCooldown 是 execute 的唯一判定点）
  const root = await tmpRoot()
  const { reflect } = await seedHome(root)
  await appendEvent(
    {
      type: 'heard', text: '主人：你该开闸了吧', origin: 'owner', influence: 'none',
      ts: new Date(NOW - MIN).toISOString(),
    },
    { day: 3, stage: 1, source: 'system' },
    root,
  )
  const ctx = fakeCtx()
  register(ctx, root)
  const out = await ctx.toolsList[0].execute({ reason: OK_REASON, refs: [reflect.id] })
  assert.equal(out.ok, true, '隔离带里的一句话不该挡住真闸')
})

test('关闸时刻读不出来时 fail-closed：不认「关闸之后的反思」（r7 NOTE）', () => {
  // 同一条规则两个方向：读不出 ts 的反思不算「关闸之后」（fail-closed），
  // 读不出的关闸时刻也不能反过来当「没关过」（原来这条是 fail-open）。
  // 关闸 meta 的 ts 写坏（手改账本 / 数值 ts，r3 BLOCK 的同一个场景）时，
  // 「关过再开得给新理由」整条失效——那是把校验的原料撤掉就能绕。
  const refl = { id: 'r1', type: 'reflect', ts: NOW }
  // 真的没关过：不管新旧，口径不变
  assert.equal(checkReopenRefs([refl], ['r1'], null).ok, true)
  assert.equal(checkReopenRefs([refl], ['r1']).ok, true)
  // 关过、时刻读不出来 → 拒
  const bad = checkReopenRefs([refl], ['r1'], 'not-a-time')
  assert.equal(bad.ok, false, '读不出关闸时刻不能当成「没关过」')
  assert.match(bad.why, /关闸/)
  // 对照：关闸时刻读得出来、反思在它之后 → 通过（偏严只针对读不出的那一侧）
  assert.equal(checkReopenRefs([refl], ['r1'], NOW - 1000).ok, true)
  assert.equal(checkReopenRefs([refl], ['r1'], new Date(NOW - 1000).toISOString()).ok, true)
})

// ---------------------------------------------------------------- 开闸 / 幂等 / 关闸

test('闸门差着的时候调用 social_open：一个事件都不写', async () => {
  const root = await tmpRoot()
  const { reflect } = await seedHome(root)
  const ctx = fakeCtx()
  register(ctx, root, false)
  const before = (await readEvents(root)).events.length
  const out = await ctx.toolsList[0].execute({ reason: OK_REASON, refs: [reflect.id] })
  assert.equal(out.ok, false)
  assert.match(out.note, /反思|定型/)
  assert.equal((await readEvents(root)).events.length, before)
})

test('校验顺序：定型度不够时先报「还差什么」，不是「没写清为什么」', async () => {
  // core-044 r1 NOTE 3：reason/refs 的校验排在 gate.ok 之后。
  // 理由和 refs 都给得乱七八糟时，她该看到的是挡着她的那道闸。
  const root = await tmpRoot()
  const { reflect } = await seedHome(root)
  const ctx = fakeCtx()
  register(ctx, root, false)
  const out = await ctx.toolsList[0].execute({ reason: '', refs: [] })
  assert.equal(out.ok, false)
  assert.match(out.note, /反思|定型/, '先说的是闸门差什么')
  assert.equal(out.note.includes('为什么'), false, '不该先说理由没写清')
  assert.equal(out.note.includes('指回'), false, '不该先说 refs 空')
  // 闸门够格了，才轮到理由的校验顺序
  const okCtx = fakeCtx()
  register(okCtx, root, true)
  const noReason = await okCtx.toolsList[0].execute({ reason: '开', refs: [reflect.id] })
  assert.match(noReason.note, /为什么/)
})

test('四条齐了：写一条带 refs 的 meta；再调幂等；关掉之后能再开（都留日志）', async () => {
  const root = await tmpRoot()
  const { seed, reflect } = await seedHome(root)
  const ctx = fakeCtx()
  register(ctx, root)
  const [open, close] = ctx.toolsList
  assert.equal(open.name, 'social_open')
  assert.equal(close.name, 'social_close')

  const out = await open.execute({ reason: OK_REASON, refs: [reflect.id] })
  assert.equal(out.ok, true)
  assert.ok(out.at)

  const { events } = await readEvents(root)
  const metas = events.filter((e) => String(e.text ?? '').startsWith(SOCIAL_OPEN_PREFIX))
  assert.equal(metas.length, 1)
  assert.deepEqual(metas[0].refs, [reflect.id], '按下去时依据的反思要留在账上')
  assert.equal(metas[0].source, 'system')
  assert.equal(deriveSelf(events).influence.socialOpen, true)

  // 幂等：不写第二条
  const again = await open.execute({ reason: OK_REASON, refs: [reflect.id] })
  assert.equal(again.ok, false)
  assert.match(again.note, /已经开过/)
  assert.equal(
    (await readEvents(root)).events.filter((e) => String(e.text ?? '').startsWith(SOCIAL_OPEN_PREFIX)).length,
    1,
  )

  // 关闸：写一条 social-close，derive 立刻认
  const off = await close.execute()
  assert.equal(off.ok, true)
  const afterClose = await readEvents(root)
  assert.equal(
    afterClose.events.filter((e) => String(e.text ?? '').startsWith(SOCIAL_CLOSE_PREFIX)).length,
    1,
  )
  assert.equal(deriveSelf(afterClose.events).influence.socialOpen, false)

  // 没开着的时候再关：拒，不写
  const offAgain = await close.execute()
  assert.equal(offAgain.ok, false)
  assert.match(offAgain.note, /本来就没开/)
  assert.equal(
    (await readEvents(root)).events.filter((e) => String(e.text ?? '').startsWith(SOCIAL_CLOSE_PREFIX)).length,
    1,
  )

  // 关了还能再开，但要有「关闸之后」的反思（core-044 r1 NOTE 2）：
  // 原样拿上次那条反思重开 → 拒，一个字节都不写。
  const stale = await open.execute({ reason: OK_REASON, refs: [reflect.id] })
  assert.equal(stale.ok, false, '关过再开，不能拿上次那几条理由原样按第二遍')
  assert.match(stale.note, /关闸之后/)
  assert.equal(
    (await readEvents(root)).events.filter((e) => String(e.text ?? '').startsWith(SOCIAL_OPEN_PREFIX)).length,
    1,
  )

  // 关闸之后她又想过一次（新的一条反思）→ 再开生效
  const closeAt = afterClose.events.find((e) => String(e.text ?? '').startsWith(SOCIAL_CLOSE_PREFIX)).text
  const later = await appendEvent(
    {
      type: 'reflect',
      text: '关掉之后我又想了一遍：外面的人可以教我怎么处世，但改不了我信什么。',
      refs: [seed.id],
      ts: new Date(Date.parse(closeAt.slice(SOCIAL_CLOSE_PREFIX.length)) + MIN).toISOString(),
    },
    { day: 4, stage: 1, source: 'system' },
    root,
  )
  const reopen = await open.execute({ reason: OK_REASON, refs: [later.id] })
  assert.equal(reopen.ok, true)
  const re = await readEvents(root)
  assert.equal(deriveSelf(re.events).influence.socialOpen, true)
  assert.equal(
    re.events.filter((e) => String(e.text ?? '').startsWith(SOCIAL_OPEN_PREFIX)).length,
    2,
    '开关都留日志，不覆写',
  )

  // 纯函数侧：只有关闸之后的反思才算新理由
  assert.equal(checkReopenRefs(re.events, [reflect.id], closeAt.slice(SOCIAL_CLOSE_PREFIX.length)).ok, false)
  assert.equal(checkReopenRefs(re.events, [seed.id, later.id], closeAt.slice(SOCIAL_CLOSE_PREFIX.length)).ok, true)
  assert.equal(checkReopenRefs(re.events, [later.id], null).ok, true, '没关过就不管新旧')
})

// ---------------------------------------------------------------- 身份文档

test('身份文档：差着时一个字不提，可以决定时出现「外面的人」，开了之后说法变了', () => {
  const model = { ...deriveSelf([]), stage: 1 }
  const closed = renderSelfDoc(model, {})
  assert.equal(closed.includes('## 外面的人'), false)

  const offer = renderSelfDoc(model, { social: 'offer' })
  assert.match(offer, /## 外面的人/)
  assert.match(offer, /social_open/)
  assert.match(offer, /不是他替我开的/)
  assert.match(offer, /开关都会留在账上/)

  const open = renderSelfDoc(model, { social: 'open' })
  assert.match(open, /## 外面的人/)
  assert.match(open, /我也能自己关/)
  assert.equal(open.includes('social_open'), false, '已经开了就不该再劝她调用')
})

test('开闸后她学到的东西真的进了身份文档；冻结时只摆一句「先搁着」', () => {
  const base = { ...deriveSelf([]), stage: 4 }
  const learned = {
    ...base,
    influence: {
      socialOpen: true,
      socialFrozen: false,
      social: {
        count: 1,
        kept: 1,
        truncated: 0,
        beliefs: [{ id: 'e1', text: '群里有人第一次说话要先打招呼', since: '2026-11-01', channel: 'qq', person: 'u_9' }],
        people: [],
        channels: ['qq'],
      },
    },
  }
  const open = renderSelfDoc(learned, { social: 'open' })
  assert.match(open, /在外面学到的/)
  assert.match(open, /先打招呼/)

  const offer = renderSelfDoc(learned, { social: 'offer' })
  assert.equal(offer.includes('先打招呼'), false, '还没开闸就不该把这层带进身份')

  const frozen = {
    ...learned,
    influence: { ...learned.influence, socialFrozen: true, social: { ...learned.influence.social, kept: 0, beliefs: [] } },
  }
  const onFrozen = renderSelfDoc(frozen, { social: 'open' })
  assert.match(onFrozen, /先搁着/, '冻结要让她知道：不是没学过，是这些暂时不进来')
  assert.equal(onFrozen.includes('先打招呼'), false)
})

test('写事件时不需要她先读过身份文档：meta 的 source 必须是 system', async () => {
  const root = await tmpRoot()
  const { events } = await (async () => {
    await appendEvent(
      { type: 'meta', text: `${SOCIAL_OPEN_PREFIX}${new Date(NOW).toISOString()}` },
      { day: 1, stage: 1, source: 'system' },
      root,
    )
    return readEvents(root)
  })()
  assert.equal(events.length, 1)
  assert.equal(events[0].source, 'system')
})
