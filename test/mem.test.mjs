/**
 * mem.test.mjs —— 上下文与记忆四件套的回归测试（2026-10-23）
 *
 * 覆盖：
 *   1. 身份文档的预算装配：超预算时**核心段与四条黑名单绝不被裁**
 *   2. 「更早以前」折叠：压缩而不是删除
 *   3. 会话轮换的原话搬运（talkmem）与到期失效（activeCarry）
 *   4. 回忆工具：中文切片、时间窗、条数封顶、翻不到就说翻不到
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { personaLine, personaBudget, assemble, foldOlderBeliefs, HARD_BANS, sleepPrompt } from '../lib/persona.js'
import { renderSelfDoc, writeSelfDoc } from '../lib/selfdoc.js'
import { writeConfig, appendEvent } from '../lib/store.js'
import { addExchange, recentExchanges, renderCarry, TALK_KEEP } from '../lib/talkmem.js'
import { bumpTurns, rotateTalkSession, activeCarry, homeStatus, CARRY_TURNS } from '../lib/home.js'
import { searchEvents, tokensOf, renderRecall, RECALL_LIMIT } from '../lib/recall.js'
import { rotateNote } from '../lib/say.js'
import { normalizeConfig, DEFAULTS } from '../lib/settings.js'

const DAY = 86_400_000

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-mem-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function model(over = {}) {
  return {
    day: 9,
    stage: 2,
    seed: '你不是助手。',
    name: null,
    absenceDays: 0,
    beliefs: [],
    refuted: [],
    refusals: [],
    selfmodAttempts: [],
    narrative: null,
    ...over,
  }
}

// ---------------------------------------------------------------- 预算装配

test('预算再小，四条黑名单和「你是谁」都还在', () => {
  const m = model({
    beliefs: Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, text: `判断${i}：${'长'.repeat(40)}` })),
    refuted: [{ oldText: 'a', newText: 'b' }],
    refusals: [{ what: '不想说' }],
  })
  const text = personaLine(m, { budget: 10 }) // 小到什么都塞不下
  assert.match(text, /## 你是谁/)
  assert.match(text, /## 不能做的/)
  for (const ban of HARD_BANS) assert.ok(text.includes(ban), `黑名单被裁掉了：${ban.slice(0, 12)}`)
  // 可选段应该整段被丢掉，而不是留个空标题
  assert.ok(!text.includes('## 你被打脸过'))
})

test('预算够的时候可选段按顺序塞进来', () => {
  const m = model({ beliefs: [{ id: 'b1', text: '我觉得他不是在观察我。' }] })
  const text = personaLine(m, { budget: 4000 })
  assert.match(text, /你自己说过的话/)
  assert.ok(text.includes('我觉得他不是在观察我。'))
})

test('assemble 不会为了凑字数把后面的关键段丢掉', () => {
  const secs = [
    { text: 'KEEP-1', keep: true },
    { text: 'opt-big'.repeat(50), keep: false },
    { text: 'KEEP-2', keep: true },
  ]
  const out = assemble(secs, 10)
  assert.ok(out.includes('KEEP-1') && out.includes('KEEP-2'))
  assert.ok(!out.includes('opt-big'))
})

test('「更早以前」是折叠不是删除：原文仍在，只截断显示', () => {
  const beliefs = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, text: `判断编号${i}` }))
  // 2026-10-24：beliefs 改成显著性排序（最显著的在前），
  // 于是"折叠"折的是**最不显著**的那几条，不再是"最旧"的那几条。
  const line = foldOlderBeliefs(beliefs)
  assert.ok(line.includes('判断编号2') && line.includes('判断编号3'), '折叠行要带上靠后的那几条')
  assert.match(line, /还有 7 件更早的事/)
  // 显示区只放最显著的 BELIEF_SHOWN 条（A19：默认 2 条）
  const text = personaLine(model({ beliefs }), { budget: 4000 })
  assert.ok(text.includes('- 判断编号0'), '最显著的必须在眼前')
  assert.ok(text.includes('- 判断编号1'))
  assert.ok(!text.includes('- 判断编号2'), '靠后的不该单独成条')
  assert.ok(text.includes('判断编号2'), '被折起来的那几条也要留个影子')
})

// ---------------------------------------------------------------- 轮换搬运

test('talkmem 只留最近几轮，且不改原话', () => withRoot(async (root) => {
  for (let i = 0; i < TALK_KEEP + 3; i++) await addExchange(root, { me: `他说第${i}句`, her: `她说第${i}句` })
  const list = await recentExchanges(root, 50)
  assert.equal(list.length, TALK_KEEP)
  assert.equal(list.at(-1).me, `他说第${TALK_KEEP + 2}句`)
  const txt = renderCarry(list)
  assert.match(txt, /上次我们说到这/)
  assert.match(txt, /他说第/)
}))

// 2026-11-07（A21）：搬运的话按**本地日**写。UTC 的 11-06 19:00 在东八区是 11-07，
// 以前直接 slice(0,10) 会写成前一天，她一看就以为自己记错了日子。
test('搬运的原话按本地日写日期，不是 UTC 的日期', () => {
  const at = '2026-11-06T17:06:00.000Z'
  const d = new Date(at)
  const p2 = (n) => String(n).padStart(2, '0')
  const local = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  const txt = renderCarry([{ at, me: '这句是晚上说的', her: '这句是应他的' }])
  assert.ok(txt.includes(local), `要写本地日 ${local}：\n${txt}`)
})

test('空的话不记（避免一堆空行占名额）', () => withRoot(async (root) => {
  const r = await addExchange(root, { me: '   ', her: '嗯' })
  assert.equal(r.ok, false)
  assert.equal((await recentExchanges(root)).length, 0)
}))

function fakeCtx({ createId = 'sess-new', createIds, archive } = {}) {
  const calls = { create: [], rename: [], get: [], archive: [], seq: [] }
  return {
    calls,
    sessionController: {
      async create(args) {
        const id = createIds?.length ? createIds.shift() : createId
        calls.create.push(args)
        calls.seq.push(`create:${id}`)
        return { sessionId: id }
      },
      async rename(args) { calls.rename.push(args); calls.seq.push(`rename:${args.sessionId}`); return {} },
    },
    get(name) {
      calls.get.push(name)
      if (name === 'workspaceRegistry') {
        return {
          get: () => ({ id: 'ws-1', sessionIds: ['sess-old'], path: '/x' }),
          archivedSessionIds: [],
          list: () => [{ id: 'ws-1', path: '/x', title: '她的家' }],
          // 宿主的 archiveSession 是异步的、会查活动（#23）；这里记下调用与顺序，
          // 想让它抛错（收不动）就传 archive。
          async archiveSession(sid, opts) {
            calls.archive.push({ sid, opts })
            calls.seq.push(`archive:${sid}`)
            if (archive) return archive(sid, opts)
            return {}
          },
        }
      }
      return null
    },
  }
}

test('轮换：旧会话改名留档、新会话接管、原话搬过去', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))
  await addExchange(root, { me: '你还记得那天吗', her: '记得。' })

  const ctx = fakeCtx()
  const r = await rotateTalkSession(ctx, { root })
  assert.equal(r.ok, true)
  assert.equal(r.sessionId, 'sess-new')
  assert.equal(r.old, 'sess-old')

  // 旧会话必须被改名而不是删除
  assert.equal(ctx.calls.rename[0].sessionId, 'sess-old')
  assert.match(ctx.calls.rename[0].title, /之前/)
  // 新会话用默认标题
  assert.equal(ctx.calls.rename[1].title, '跟她说话')

  const st = await homeStatus(root)
  assert.equal(st.sessionId, 'sess-new')
  assert.equal(st.turns, 0)
  const carry = await activeCarry(root)
  assert.match(carry, /你还记得那天吗/)
}))

// 2026-12-05（#23）：轮换只改名不归档，侧栏会随轮换一直堆——同一天换两次还会
// 撞出两条一模一样的「2026-12-03 之前」。这两件事一起钉：旧会话收起来、标题带时分。
test('轮换后旧会话归档：带 stopActivity，且发生在新会话建好之后（#23）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  const ctx = fakeCtx()
  const r = await rotateTalkSession(ctx, { root })
  assert.equal(r.ok, true)

  assert.equal(ctx.calls.archive.length, 1)
  assert.equal(r.archived, true)
  assert.equal(ctx.calls.archive[0].sid, 'sess-old')
  // 不带 stopActivity 宿主会抛 WorkspaceActiveSessionError，旧会话根本收不动
  assert.equal(ctx.calls.archive[0].opts?.stopActivity, true)
  // 顺序：先改名留档、先建好新会话，再收旧的——收的时候出错也不会把屋子指向空的
  assert.ok(ctx.calls.seq.includes('rename:sess-old'))
  assert.ok(ctx.calls.seq.indexOf('rename:sess-old') < ctx.calls.seq.indexOf('archive:sess-old'))
  assert.ok(ctx.calls.seq.indexOf('create:sess-new') < ctx.calls.seq.indexOf('archive:sess-old'))
}))

test('归档失败不挡轮换：只记一行，会话照换（#23）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  const logs = []
  const ctx = fakeCtx({ archive: () => { throw new Error('WorkspaceActiveSessionError: busy') } })
  const r = await rotateTalkSession(ctx, { root, log: (m) => logs.push(String(m)) })
  assert.equal(r.ok, true)
  assert.equal(r.sessionId, 'sess-new')
  // 没真收起来：回给调用方的 archived 必须是 false，文案才说「还在侧栏里」
  assert.equal(r.archived, false)
  assert.ok(logs.some((l) => l.includes('归档')), logs.join(' | '))
  assert.equal((await homeStatus(root)).sessionId, 'sess-new')
}))

test('留档标题带时分秒：同一分钟换两次也不重名（#23）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  // 同一分钟里的两次轮换：只到分还是会撞，必须带上秒
  const a = fakeCtx({ createId: 'sess-a' })
  assert.equal((await rotateTalkSession(a, { root, stamp: '2026-12-03 14:20:31' })).ok, true)
  const b = fakeCtx({ createId: 'sess-b' })
  assert.equal((await rotateTalkSession(b, { root, stamp: '2026-12-03 14:20:58' })).ok, true)

  const t1 = a.calls.rename[0].title
  const t2 = b.calls.rename[0].title
  assert.match(t1, /·2026-12-03 14:20:31 之前$/)
  assert.match(t2, /·2026-12-03 14:20:58 之前$/)
  assert.notEqual(t1, t2, '同一分钟的两段也必须能分开')
}))

test('不给 stamp 时标题里也带时分，且回给调用方（#23）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  const ctx = fakeCtx()
  const r = await rotateTalkSession(ctx, { root })
  assert.equal(r.ok, true)
  assert.match(ctx.calls.rename[0].title, /·\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} 之前$/)
  assert.equal(r.when, ctx.calls.rename[0].title.split('·')[1].replace(/ 之前$/, ''))
  assert.match(r.title || '', /\S/)
}))

test('home.json 没写进去就不归档：新会话还没接管，旧会话不能收（#23）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  // 建新会话时把 home.json 换成目录：函数开头那份 saved 已经读到；
  // 第 3 步写盘必定失败（EISDIR/EPERM），homeSaved 立不起来。
  const ctx = fakeCtx()
  const orig = ctx.sessionController.create
  ctx.sessionController.create = async (args) => {
    const out = await orig(args)
    await rm(homeFile, { force: true })
    await mkdir(homeFile)
    return out
  }

  const r = await rotateTalkSession(ctx, { root })
  assert.equal(r.ok, true, '落盘失败不影响这次轮换本身')
  assert.equal(r.archived, false)
  assert.equal(ctx.calls.archive.length, 0, '屋子还没接管，不能把旧会话收掉')
}))

test('超时轮换：stopActivity 原样传给宿主，不硬关旧会话的活动（#23）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  const ctx = fakeCtx()
  const r = await rotateTalkSession(ctx, { root, stopActivity: false })
  assert.equal(r.ok, true)
  assert.equal(r.archived, true)
  assert.equal(ctx.calls.archive.length, 1)
  assert.equal(ctx.calls.archive[0].opts?.stopActivity, false)
}))

// 2026-12-05（#23 复审）：秒也挡不住连点两次——同一秒换两次会撞出同一个留档名。
test('同一秒换两次也不重名：撞上就加序号（#23 复审）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  const a = fakeCtx({ createId: 'sess-a' })
  const ra = await rotateTalkSession(a, { root, stamp: '2026-12-03 14:20:31' })
  const b = fakeCtx({ createId: 'sess-b' })
  const rb = await rotateTalkSession(b, { root, stamp: '2026-12-03 14:20:31' })

  assert.equal(ra.when, '2026-12-03 14:20:31')
  assert.match(a.calls.rename[0].title, /·2026-12-03 14:20:31 之前$/)
  assert.equal(rb.when, '2026-12-03 14:20:31-2')
  assert.match(b.calls.rename[0].title, /·2026-12-03 14:20:31-2 之前$/)
  assert.notEqual(a.calls.rename[0].title, b.calls.rename[0].title, '同一秒的两段也必须能分开')
}))

test('等的那条和屋里的不是同一条时不关旧会话的活动（#23 复审）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  // 中途换过绑：调用方等的不是屋里的 old，这时不能拿 stopActivity 去关别人的回合
  const ctx = fakeCtx()
  const r = await rotateTalkSession(ctx, { root, expectedSessionId: 'sess-elsewhere' })
  assert.equal(r.ok, true)
  assert.equal(ctx.calls.archive.length, 1)
  assert.equal(ctx.calls.archive[0].opts.stopActivity, false)

  // 对得上时才允许停活动
  const ctx2 = fakeCtx({ createId: 'sess-new2' })
  const r2 = await rotateTalkSession(ctx2, { root, expectedSessionId: 'sess-new' })
  assert.equal(r2.ok, true)
  assert.equal(ctx2.calls.archive[0].opts.stopActivity, true)
}))

test('超时留下的旧会话下次轮换补收：pendingArchive 记在 home.json（#23 复审）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  // 第一次超时轮换：旧会话还在跑，归档被宿主拒绝
  const failCtx = fakeCtx({ archive: () => { throw new Error('WorkspaceActiveSessionError: busy') } })
  const r1 = await rotateTalkSession(failCtx, { root, stopActivity: false })
  assert.equal(r1.archived, false)
  const after1 = JSON.parse(await readFile(homeFile, 'utf8'))
  assert.deepEqual(after1.pendingArchives?.map((p) => p.sessionId), ['sess-old'], '收不动的旧会话要记下来')
  assert.ok(after1.pendingArchives?.[0]?.when)
  assert.equal(after1.pendingArchive, undefined, '旧的单条字段迁到列表后不再留')

  // 第二次正常轮换：开头先把 sess-old 补收掉（只带 stopActivity:false），成功就清账
  const ctx2 = fakeCtx({ createId: 'sess-new2' })
  const r2 = await rotateTalkSession(ctx2, { root })
  assert.equal(r2.ok, true)
  assert.equal(ctx2.calls.archive[0].sid, 'sess-old')
  assert.equal(ctx2.calls.archive[0].opts.stopActivity, false, '补收不能再硬关一次活动')
  assert.equal(ctx2.calls.archive[1].sid, 'sess-new')
  const after2 = JSON.parse(await readFile(homeFile, 'utf8'))
  assert.equal(after2.pendingArchives, undefined, '收好了就该把账划掉')
}))

test('补收账是列表：连两条收不动就攒两条，下次轮换逐条补回并清空（#23 复审）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 's-old-1', turns: 40 }))

  let fail = true
  const ctx = fakeCtx({
    createIds: ['s-new-1', 's-new-2', 's-new-3'],
    archive: () => { if (fail) throw new Error('WorkspaceActiveSessionError: busy'); return {} },
  })

  // 第一次收不动：账上一条
  const r1 = await rotateTalkSession(ctx, { root, stamp: '2026-12-05 10:00:00' })
  assert.equal(r1.ok, true)
  assert.equal(r1.archived, false)
  let st = JSON.parse(await readFile(homeFile, 'utf8'))
  assert.deepEqual(st.pendingArchives.map((p) => p.sessionId), ['s-old-1'])
  assert.equal(r1.pendingArchives.length, 1)

  // 第二次也收不动：开头补收 s-old-1 失败留着，结尾 s-new-1 再添一条
  const r2 = await rotateTalkSession(ctx, { root, stamp: '2026-12-05 10:05:00' })
  assert.equal(r2.archived, false)
  st = JSON.parse(await readFile(homeFile, 'utf8'))
  assert.deepEqual(st.pendingArchives.map((p) => p.sessionId), ['s-old-1', 's-new-1'], '两条都要留着')
  assert.equal(st.pendingArchives[0].when.length > 0, true)
  assert.equal(st.pendingArchives[1].when.length > 0, true)

  // 宿主松口：下次轮换先把两条补收掉，再收当前的 s-new-2，账清空
  fail = false
  ctx.calls.archive.length = 0
  const r3 = await rotateTalkSession(ctx, { root, stamp: '2026-12-05 10:10:00' })
  assert.equal(r3.ok, true)
  assert.equal(r3.archived, true)
  assert.deepEqual(ctx.calls.archive.map((c) => c.sid), ['s-old-1', 's-new-1', 's-new-2'])
  assert.deepEqual(ctx.calls.archive.slice(0, 2).map((c) => c.opts.stopActivity), [false, false], '补收不许停活动')
  assert.equal(ctx.calls.archive[2].opts.stopActivity, true)
  st = JSON.parse(await readFile(homeFile, 'utf8'))
  assert.equal(st.pendingArchives, undefined, '都收好了就该把账清空')
  assert.equal(st.sessionId, 's-new-3')
}))

test('旧的单条 pendingArchive 也能读：下次轮换照样补收并迁成列表（#23 复审）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({
    wsId: 'ws-1', sessionId: 'sess-cur', turns: 40,
    pendingArchive: { sessionId: 'sess-old', when: '2026-12-04 09:00:00' },
  }))

  const ctx = fakeCtx({ createId: 'sess-new' })
  const r = await rotateTalkSession(ctx, { root })
  assert.equal(r.ok, true)
  assert.deepEqual(ctx.calls.archive.map((c) => c.sid), ['sess-old', 'sess-cur'])
  assert.equal(ctx.calls.archive[0].opts.stopActivity, false)
  const st = JSON.parse(await readFile(homeFile, 'utf8'))
  assert.equal(st.pendingArchives, undefined)
  assert.equal(st.pendingArchive, undefined, '迁走之后别留旧字段')
}))

test('宿主没有 rename：照常轮换，但不报一个没改成的标题（#23 复审）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-old', turns: 40 }))

  const ctx = fakeCtx()
  delete ctx.sessionController.rename
  const logs = []
  const r = await rotateTalkSession(ctx, { root, log: (m) => logs.push(String(m)) })
  assert.equal(r.ok, true)
  assert.equal(r.sessionId, 'sess-new')
  assert.equal(r.title, '', '名字没改成就不回标题')
  assert.ok(logs.some((l) => l.includes('rename')), logs.join(' | '))
  const note = rotateNote('', 40, r)
  assert.ok(!note.includes('叫「'), '没名字就不念「叫「…之前」」')
}))

test('轮换回执：归档成功说「收起来了」，失败说「还在侧栏里」（#23）', () => {
  const when = '2026-12-03 14:20:31'
  const okText = rotateNote('', 40, { title: '跟她说话', when, archived: true })
  assert.match(okText, /聊满 40 轮/)
  assert.match(okText, /上一段收起来了/)
  assert.ok(!okText.includes('还在侧栏里'))
  assert.ok(okText.includes(`「跟她说话·${when} 之前」`))

  const failText = rotateNote('她这次没说话。', 40, { title: '跟她说话', when, archived: false })
  assert.ok(failText.startsWith('她这次没说话。 '), '原来的话要留在前面')
  assert.match(failText, /上一段还在侧栏里/)
  assert.ok(!failText.includes('收起来了'))
})

test('换会话只换该换的：preset / hearAt / title 这些还不能丢（issue #14 第二报）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  // 以前这里整份覆盖写，preset/hearAt/title 全被抹掉 —— 换完会话旁听节奏归零、
  // 她挑的那套预设也丢了，但没有任何日志能看出来。
  await writeAtomic(homeFile, JSON.stringify({
    wsId: 'ws-1',
    sessionId: 'sess-old',
    turns: 40,
    preset: '那个人挑的那套',
    hearAt: 7,
    title: '她自己起的名字',
    adoptedAt: '2026-10-01T00:00:00.000Z',
  }))

  const r = await rotateTalkSession(fakeCtx(), { root })
  assert.equal(r.ok, true)

  const raw = JSON.parse(await readFile(homeFile, 'utf8'))
  assert.equal(raw.sessionId, 'sess-new')
  assert.equal(raw.turns, 0)
  assert.equal(raw.preset, '那个人挑的那套')
  assert.equal(raw.hearAt, 7)
  assert.equal(raw.title, '她自己起的名字')
  assert.equal(raw.rotatedFrom, 'sess-old')
  assert.ok(raw.rotatedAt)
}))

test('搬运最多管 8 轮，之后自己消失（否则她会被一段旧话钉住）', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({
    wsId: 'ws-1', sessionId: 's', turns: 0, rotatedAt: new Date().toISOString(), carry: '## 上次我们说到这\n- 旧话',
  }))
  assert.ok((await activeCarry(root)).includes('旧话'))
  for (let i = 0; i < CARRY_TURNS; i++) await bumpTurns(root, 1)
  assert.equal(await activeCarry(root), '')
}))

test('搬运超过三天也失效', () => withRoot(async (root) => {
  const { writeAtomic, paths } = await import('../lib/store.js')
  const homeFile = join(paths(root).root, 'home.json')
  await writeAtomic(homeFile, JSON.stringify({
    wsId: 'ws-1', sessionId: 's', turns: 0,
    rotatedAt: new Date(Date.now() - 4 * DAY).toISOString(), carry: '## 上次我们说到这\n- 旧话',
  }))
  assert.equal(await activeCarry(root), '')
}))

test('没有轮换过就没有搬运段（身份文档不凭空多一节）', () => withRoot(async (root) => {
  const doc = renderSelfDoc(model(), { carry: '' })
  assert.ok(!doc.includes('上次我们说到这'))
}))

test('搬运段在身份文档末尾，且不挤掉黑名单', () => {
  const doc = renderSelfDoc(model({ beliefs: [{ id: 'b', text: '判断' }] }), { carry: '## 上次我们说到这\n- 他说：在吗' })
  assert.ok(doc.includes('上次我们说到这'))
  for (const ban of HARD_BANS) assert.ok(doc.includes(ban))
})

// ---------------------------------------------------------------- 回忆工具

test('中文查询会切二字片段（否则整句匹配全落空）', () => {
  const t = tokensOf('那天你在写评论')
  assert.ok(t.includes('那天'))
  assert.ok(t.includes('评论'))
})

test('回忆：能翻到、按相关度排、条数封顶', () => {
  const now = Date.now()
  const events = [
    { id: '1', type: 'utterance', ts: new Date(now - DAY).toISOString(), text: '那天我在写评论的时候想到二舅' },
    { id: '2', type: 'utterance', ts: new Date(now - 2 * DAY).toISOString(), text: '评论这件事我说不好' },
    { id: '3', type: 'narration', ts: new Date(now - 3 * DAY).toISOString(), text: '跟评论无关的一句话' },
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `x${i}`, type: 'utterance', ts: new Date(now - (i + 1) * DAY).toISOString(), text: `评论 ${i}`,
    })),
  ]
  const { rows } = searchEvents(events, '评论', { now })
  assert.ok(rows.length > 0)
  assert.ok(rows.length <= RECALL_LIMIT)
  assert.ok(rows[0].text.includes('评论'))
  assert.ok(rows[0].date.length === 10)
})

test('回忆：跳过 meta，且时间窗外的翻不到', () => {
  const now = Date.now()
  const events = [
    { id: 'm', type: 'meta', ts: new Date(now - DAY).toISOString(), text: '评论' },
    { id: 'o', type: 'utterance', ts: new Date(now - 90 * DAY).toISOString(), text: '评论' },
  ]
  assert.equal(searchEvents(events, '评论', { now, days: 30 }).rows.length, 0)
})

test('回忆：翻不到就说翻不到，不编', () => {
  assert.equal(renderRecall([]), '你翻了，没翻到。')
  const { rows } = searchEvents([], '任何东西')
  assert.equal(rows.length, 0)
})

test('回忆：只有 DSML 脚手架的旧事件，不端出来（2026-11-07 真机）', () => {
  const now = Date.now()
  const junk = '</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>'
  const events = [
    { id: 'junk', type: 'utterance', ts: new Date(now - DAY).toISOString(), text: junk },
    { id: 'mixed', type: 'utterance', ts: new Date(now - 2 * DAY).toISOString(), text: junk + '\n我不喜欢被催。' },
  ]
  const { rows } = searchEvents(events, '被催', { now })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'mixed')
  assert.equal(rows[0].text, '我不喜欢被催。')
})

test('回忆：超长原文被截断，不给她整段历史', () => {
  const now = Date.now()
  const events = [{ id: '1', type: 'utterance', ts: new Date(now).toISOString(), text: '评论' + '很'.repeat(500) }]
  const { rows } = searchEvents(events, '评论', { now })
  assert.ok(rows[0].text.length <= 200)
  assert.ok(rows[0].text.endsWith('…'))
})

// ---------------------------------------------------------------- 配置

test('新配置项有默认值且能被夹住', () => {
  assert.equal(DEFAULTS.chat.rotateAfter, 40)
  assert.equal(DEFAULTS.memory.docBudget, 1800, '2026-10-25：1200 → 1800（可选段变多，塞不下了）')
  assert.equal(DEFAULTS.memory.sleepEveryDays, 7)
  const c = normalizeConfig({ chat: { rotateAfter: 9999 }, memory: { docBudget: 1, sleepEveryDays: 999 } })
  assert.equal(c.chat.rotateAfter, 500)
  assert.equal(c.memory.docBudget, 600)
  assert.equal(c.memory.sleepEveryDays, 60)
})

test('rotateAfter=0 表示永不换会话', () => {
  assert.equal(normalizeConfig({ chat: { rotateAfter: 0 } }).chat.rotateAfter, 0)
})

test('「想一想」的提示词不要求她总结人生', () => {
  const p = sleepPrompt(model({ beliefs: [{ id: 'b', text: '判断' }] }))
  assert.match(p, /这一周/)
  assert.match(p, /不要总结/)
  assert.match(p, /narration/)
})

// ---- personaBudget：用量口径必须是「字」不是「字节」（第 11 个静默 bug） ----
// 病历：观测台原来报 doc.bytes / docBudget。文件是 UTF-8，中文一个字三字节，
// 于是 780 字的中文文档报成 2340 字节、比值恒为 1、进度条永远是满的橙色——
// 看上去「她快撑爆了」，其实只用了六成。数字没错，口径错了。
test('personaBudget 用字数算用量，且与 personaLine 一致', async () => {
  const { personaBudget, personaLine, SELF_DOC_BUDGET } = await import('../lib/persona.js')
  const m = model({ beliefs: Array.from({ length: 12 }, (_, i) => ({ text: `判断 ${i} 号` })) })
  const b = personaBudget(m, { budget: SELF_DOC_BUDGET, withBans: true })
  const line = personaLine(m, { budget: SELF_DOC_BUDGET, withBans: true })

  assert.ok(b.used > 0)
  assert.equal(b.budget, SELF_DOC_BUDGET)
  // 关键：报出来的用量必须等于真正装配出来的字符数（±1 的换行误差）
  assert.ok(Math.abs(b.used - line.length) <= 2, `used=${b.used} line=${line.length}`)
  assert.ok(b.usedRatio > 0 && b.usedRatio <= 1)
})

test('预算紧到离谱时核心段仍完整，可选段被逐个报进 dropped', async () => {
  const { personaBudget, personaLine } = await import('../lib/persona.js')
  const m = model({
    beliefs: Array.from({ length: 8 }, (_, i) => ({ text: `判断 ${i} 号` })),
    refusals: [{ what: '拒绝过一次' }],
    narrative: { text: '我大概是一个会反复想同一件事的东西。' },
  })
  const b = personaBudget(m, { budget: 60, withBans: true })
  const line = personaLine(m, { budget: 60, withBans: true })

  // 四条黑名单与「你是谁」是核心段，任何预算下都不许消失
  assert.match(line, /你是谁/)
  assert.match(line, /不能做的/)
  assert.ok(b.dropped.length > 0, '预算 60 时应该有可选段被挤掉')
  // 被挤掉的段确实不在正文里
  for (const name of b.dropped) {
    if (name.startsWith('你自己说过的话')) assert.ok(!line.includes('## 你自己说过的话'))
  }
  assert.equal(b.usedRatio, 1)
})

test('dropped 段除了名字还带字数，日志才说得清挤掉了多少（A12）', () => {
  const m = model({
    beliefs: Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, text: `判断${i}：${'长'.repeat(40)}` })),
    refusals: [{ what: '不想说' }],
    narrative: { text: '我大概是一个会反复想同一件事的东西。' },
  })
  const b = personaBudget(m, { budget: 60, withBans: true })
  assert.ok(b.droppedSections.length > 0)
  assert.equal(b.droppedSections.length, b.dropped.length)
  for (const s of b.droppedSections) {
    assert.equal(typeof s.label, 'string')
    assert.ok(s.chars > 0, `${s.label} 要带上正整数字数`)
  }
})

test('写身份文档时把被挤掉的段和字数写进日志，不静默丢（A12）', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ memory: { docBudget: 600 } }), root)
    for (let i = 0; i < 10; i++) {
      await appendEvent(
        { type: 'utterance', source: 'tool', text: `判断${i}：${'长'.repeat(20)}` },
        { day: 1, stage: 1 },
        root,
      )
    }
    const lines = []
    const w = await writeSelfDoc(root, { log: (m) => lines.push(String(m)) })
    assert.equal(w.ok, true, JSON.stringify(w))
    const hit = lines.find((l) => l.includes('身份文档：预算'))
    assert.ok(hit, `日志里要有一行预算挤段：${lines.join(' | ')}`)
    assert.match(hit, /挤掉 .+（\d+ 字）/, '要写清哪一段、多少字')
    // 同一份内容再写一次不重复刷同一行
    const again = []
    await writeSelfDoc(root, { log: (m) => again.push(String(m)) })
    assert.ok(!again.some((l) => l.includes('身份文档：预算')), '没变化就不该重复刷日志')
  })
})
