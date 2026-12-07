/**
 * qq-home-follow.test.mjs —— 团队 #29：换房后 QQ 投递要跟着当前 home.json 绑定走。
 * 12-06 真机：换到新会话 B 后 QQ 不回——渠道仍投启动快照里的旧会话 A，而 A 已归档。
 * 从 startChannels 走到 askHer，用真实 rotateTalkSession 换房，假宿主拒收已归档会话。
 * 第 4 轮（Codex 3 条）：启动入口判旧调用 / 交界交错重读 / turnOver 自动换房两次。
 * core-002：补问与隐私改述是固定指令，只发原会话，撞轮换不跨房重投。
 * core-003：假宿主对「会话不存在」抛真宿主的形状（ApiSessionNotFound /
 * session/not-found），会话是否归档只看 workspaceRegistry.archivedSessionIds。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { startChannels } from '../lib/channels/host.js'
import { isSessionGoneError } from '../lib/channels/router.js'
import { rotateTalkSession } from '../lib/home.js'
import { appendEvent, paths, writeAtomic, writeConfig, writeOwner } from '../lib/store.js'

const OWNER = '10000'
const homeFile = (root) => path.join(paths(root).root, 'home.json')

async function seedHome(root, sessionId, turns = 40) {
  await writeAtomic(homeFile(root), JSON.stringify({ wsId: 'ws-1', sessionId, turns }, null, 2))
}

/** 轮换唤醒的记账（home.json 的 wokeFor）是异步落盘的：等它写完再删临时家，
 *  否则删目录会和它抢文件（ENOTEMPTY）。 */
async function waitWoke(root, sessionId, ms = 1000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const home = JSON.parse(await fs.readFile(homeFile(root), 'utf8').catch(() => '{}'))
    if (home.wokeFor === sessionId) return
    await new Promise((r) => setTimeout(r, 5))
  }
}

function channelConfig(rotateAfter = 0) {
  return { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter } }
}

async function setup(root, { rotateAfter = 0 } = {}) {
  await writeOwner({ channels: { qq: [OWNER] } }, root)
  await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter } }, root)
}

/** 每个用例一份临时家，跑完删掉。 */
async function withRoot(name, fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), name))
  try { return await fn(root) } finally { await fs.rm(root, { recursive: true, force: true }) }
}

/** 假宿主：记下每条人话投给哪条会话，下一拍发 assistant/message + turn/end；
 *  照真宿主对已归档会话的投递拒收（`ApiSessionNotFound` / `session/not-found`，
 *  消息形如 `session "<id>" not found`）；唤醒 prompt（`wake-…`）不算。
 *  `reply` 可给字符串、数组（第 N 次投递用第 N 条，用完停在最后一条）或函数——
 *  用来演「第一次只吐脚手架」「她复述了别人的私聊」这些该补问/改述的回合。
 *  `failPrompt` 可给函数：返回一个错误就让这次投递照它失败（core-003 用来演 busy 与裸错误）。 */
function fakeCtx(createIds = [], { reply = '嗯。', failPrompt = null } = {}) {
  const bus = []
  const prompts = []
  const attempts = []
  const hooks = { onCreate: null, beforeDeliver: null }
  const workspace = { id: 'ws-1', path: '/x', title: '她的家', sessionIds: ['sess-A'], archivedSessionIds: [] }
  const sessionController = {
    async create(o = {}) {
      if (!o.workspaceId) return {}
      const sessionId = createIds.length ? createIds.shift() : `sess-${prompts.length + 1}`
      workspace.sessionIds.unshift(sessionId)
      // 轮换走到「建新会话、还没发布绑定」这一步时，可以塞一条 QQ 消息进来。
      if (typeof hooks.onCreate === 'function') await hooks.onCreate()
      return { sessionId }
    },
    async rename() {},
    async prompt(req) {
      const text = String(req?.content?.[0]?.text ?? '')
      const sid = String(req.sessionId ?? '')
      // 渠道投递的 requestId 是 `chan-…`；轮换唤醒那一轮是 `wake-…`。
      if (!String(req?.requestId ?? '').startsWith('chan-')) {
        // 唤醒 prompt（团队 #34）：真宿主的唤醒轮会跑完并发 turn/end，这里补一个
        // turn/end，好让换房唤醒开的窗口能关上；不吐 assistant 正文，免得被当成回复。
        setImmediate(() => {
          for (const fn of bus) fn({ header: { id: sid } }, { type: 'turn/end' })
        })
        return
      }
      attempts.push(sid)
      // 轮换交界：真投递之前旧会话可能刚好被归档（Codex 第 3 轮第 2 条）。
      if (typeof hooks.beforeDeliver === 'function') await hooks.beforeDeliver(sid, text)
      if (typeof failPrompt === 'function') {
        const err = failPrompt({ sid, text, n: attempts.length })
        if (err) throw err
      }
      if (workspace.archivedSessionIds.includes(sid)) {
        // 真宿主对「会话不存在」抛的是 ApiSessionNotFound，网关侧映射成
        // RemoteError('session/not-found')；消息形如 session "<id>" not found。
        const err = new Error(`session "${sid}" not found`)
        err.code = 'session/not-found'
        err.name = 'ApiSessionNotFound'
        throw err
      }
      prompts.push(sid)
      const raw = Array.isArray(reply) ? reply[Math.min(prompts.length - 1, reply.length - 1)] : reply
      const said = typeof raw === 'function' ? raw({ text, sid, n: prompts.length }) : raw
      setImmediate(() => {
        for (const fn of bus) {
          fn({ header: { id: sid } }, {
            type: 'assistant/message',
            data: { message: { id: `reply-${prompts.length}`, content: [{ type: 'text', text: said }] } },
          })
          fn({ header: { id: sid } }, { type: 'turn/end' })
        }
      })
    },
  }
  const registry = {
    get: (id) => (id === 'ws-1' ? workspace : null),
    list: () => [workspace],
    // 真宿主的会话归档集合是 registry 上公开的字段，router 只读这里。
    get archivedSessionIds() { return workspace.archivedSessionIds },
    async archiveSession(sid) {
      workspace.sessionIds = workspace.sessionIds.filter((x) => x !== sid)
      workspace.archivedSessionIds.push(sid)
      return {}
    },
  }
  return {
    prompts,
    attempts,
    hooks,
    ctx: {
      sessionController,
      on(evt, fn) {
        if (evt === 'session/event') bus.push(fn)
        return () => { const i = bus.indexOf(fn); if (i >= 0) bus.splice(i, 1) }
      },
      get(name) {
        if (name === 'sessionController') return sessionController
        if (name === 'workspaceRegistry') return registry
        return null
      },
    },
  }
}

function fakeQQ(sent) {
  return {
    name: 'qq',
    kind: 'chat',
    async start() { return { ok: true } },
    async stop() {},
    status() { return { ok: true } },
    async send(payload) { sent.push(payload); return { ok: true } },
  }
}

/** 起一个只用假适配器的渠道层；tenancy 默认给「启动时看到的那条会话」。 */
async function bootHost(root, ctx, { sent = [], tenancy = { home: { sessionId: 'sess-A' } }, rotateAfter = 0 } = {}) {
  const h = startChannels({
    ctx,
    root,
    config: channelConfig(rotateAfter),
    log: () => {},
    tenancy,
    adapterLoader: async () => ({ ok: true, adapter: fakeQQ(sent) }),
  })
  assert.equal((await h.ready).ok, true)
  return h
}

/** 每条「在吗」都断言收到回复，返回注入结果。 */
function sayer(h) {
  let n = 0
  return async () => {
    n += 1
    const r = await h.inject({
      channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
      messageId: `m-${n}`, conversationId: 'dm-1', text: '在吗',
    })
    assert.equal(r.sent, true, `第 ${n} 条要收到回复：` + JSON.stringify(r))
    assert.equal(r.text, '嗯。')
    return r
  }
}

test('host：#29 两次真实轮换后，换房后的前两条 QQ 消息都进新会话并逐条收到回复', async () => {
  await withRoot('fish-29-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, hooks } = fakeCtx(['sess-B', 'sess-C'])
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    const say = sayer(h)
    await say()
    await say()
    assert.deepEqual(prompts.slice(-2), ['sess-A', 'sess-A'])

    const rot1 = await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    assert.equal(rot1.sessionId, 'sess-B')
    assert.equal(JSON.parse(await fs.readFile(homeFile(root), 'utf8')).sessionId, 'sess-B')
    await say()
    await say()
    assert.deepEqual(prompts.slice(-2), ['sess-B', 'sess-B'], '换到 B 后的前两条都进 B')

    // 轮换交界：建新会话、还没发布绑定时来一条——仍在 B 上，也要有回复。
    let mid = null
    hooks.onCreate = async () => { mid = await say() }
    const rot2 = await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    hooks.onCreate = null
    assert.equal(rot2.sessionId, 'sess-C')
    assert.ok(mid, '轮换期间的消息也要走完')
    assert.equal(prompts.at(-1), 'sess-B', '发布绑定前到达的消息仍投当前（B）会话')

    await say()
    await say()
    assert.deepEqual(prompts.slice(-2), ['sess-C', 'sess-C'], '换到 C 后的前两条都进 C')
    assert.equal(sent.length, prompts.length, '每条投递都有一条回复')
    assert.deepEqual(prompts, ['sess-A', 'sess-A', 'sess-B', 'sess-B', 'sess-B', 'sess-C', 'sess-C'])
    await h.dispose()
  })
})

test('host：#29 坏档隔离后连续两条消息都不投旧快照', async () => {
  await withRoot('fish-29-bad-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts } = fakeCtx()
    const h = await bootHost(root, ctx)
    // 坏档：读不出会话 id（模拟轮换写坏），readJson 会把它改名隔离。
    await writeAtomic(homeFile(root), '{not-json', 'utf8')
    for (const id of ['m-bad-1', 'm-bad-2']) {
      const r = await h.inject({
        channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
        messageId: id, conversationId: 'dm-1', text: '在吗',
      })
      assert.equal(r.sent, false, '不能假装回了')
      assert.equal(r.why, 'no-session', '要明确 no-session')
    }
    assert.deepEqual(prompts, [], '一条都不许投到旧会话 A')
    assert.deepEqual(attempts, [], '连尝试投 A 都不许')
    await h.dispose()
  })
})

test('host：#29 home.json 读不出来（I/O 错误）也不回退旧快照', async () => {
  await withRoot('fish-29-io-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts } = fakeCtx()
    const h = await bootHost(root, ctx)
    // 换成目录：读会报 EISDIR（非 ENOENT 的 I/O 错误）
    await fs.rm(homeFile(root), { force: true })
    await fs.mkdir(homeFile(root))
    const r = await h.inject({
      channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
      messageId: 'm-io', conversationId: 'dm-1', text: '在吗',
    })
    assert.equal(r.sent, false)
    assert.equal(r.why, 'no-session')
    assert.deepEqual(prompts, [])
    await h.dispose()
  })
})

test('host：#29 受管的家首条消息前绑定被移走，也不回退启动快照', async () => {
  await withRoot('fish-29-gone-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts } = fakeCtx()
    const h = await bootHost(root, ctx)
    // 启动时 home.json 在（受管的家），首条消息之前被移走：不是旧调用。
    await fs.rm(homeFile(root), { force: true })
    const r = await h.inject({
      channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
      messageId: 'm-gone', conversationId: 'dm-1', text: '在吗',
    })
    assert.equal(r.sent, false)
    assert.equal(r.why, 'no-session')
    assert.deepEqual(prompts, [], '不能投启动快照里的旧会话')
    assert.deepEqual(attempts, [], '连尝试投都不许')
    await h.dispose()
  })
})

test('host：#29 根本没有 home.json（旧调用）时才退回启动快照', async () => {
  await withRoot('fish-29-legacy-', async (root) => {
    await setup(root)
    const { ctx, prompts } = fakeCtx()
    const h = await bootHost(root, ctx, { tenancy: { home: { sessionId: 'sess-legacy' } } })
    const r = await h.inject({
      channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
      messageId: 'm-1', conversationId: 'dm-1', text: '在吗',
    })
    assert.equal(r.sent, true)
    assert.deepEqual(prompts, ['sess-legacy'])
    await h.dispose()
  })
})

test('host：#33 旧调用启动、后来建立了绑定、绑定又被移走——不再回退启动快照', async () => {
  await withRoot('fish-33-legacy-life-', async (root) => {
    await setup(root) // 不 seedHome：启动时没有 home.json → legacy
    const { ctx, prompts } = fakeCtx()
    const h = await bootHost(root, ctx, { tenancy: { home: { sessionId: 'sess-legacy' } } })
    // 第一条：启动快照回退仍然成立（旧行为）
    const r1 = await h.inject(ownerDm('m-33-1'))
    assert.equal(r1.sent, true)
    assert.deepEqual(prompts, ['sess-legacy'], '启动时确实没有 home.json，回退启动快照')
    // 中途建立了真绑定
    await seedHome(root, 'sess-A', 0)
    const r2 = await h.inject(ownerDm('m-33-2'))
    assert.equal(r2.sent, true)
    assert.deepEqual(prompts, ['sess-legacy', 'sess-A'], '绑定出现后投真会话')
    // 绑定又被移走（改名隔离 / 归档搬走）——此刻不能再回退到启动快照的 sess-legacy
    await fs.rm(homeFile(root), { force: true })
    const r3 = await h.inject(ownerDm('m-33-3'))
    assert.equal(r3.sent, false)
    assert.equal(r3.why, 'no-session')
    assert.deepEqual(prompts, ['sess-legacy', 'sess-A'], '不再投启动快照里的旧会话')
    await h.dispose()
  })
})

test('host：#29 读完旧 id、投递前旧会话被归档：重读绑定换新会话再问一次', async () => {
  await withRoot('fish-29-mid-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'])
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    const say = sayer(h)
    await say()
    assert.deepEqual(prompts, ['sess-A'])

    // 交错：这句已按 A 准备好，真投递前一刻轮换完成、A 被归档。
    let rotated = false
    hooks.beforeDeliver = async (sid) => {
      if (rotated || sid !== 'sess-A') return
      rotated = true
      await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    }
    const r2 = await say()
    hooks.beforeDeliver = null
    assert.equal(rotated, true, '交错确实发生了')
    assert.equal(r2.text, '嗯。')
    assert.deepEqual(attempts, ['sess-A', 'sess-A', 'sess-B'], '先试旧会话，失败后换新会话')
    assert.deepEqual(prompts, ['sess-A', 'sess-B'], '第二条真正进的是新会话')
    assert.equal(JSON.parse(await fs.readFile(homeFile(root), 'utf8')).sessionId, 'sess-B')
    assert.equal(sent.length, 2, '两条都发出去了')
    await h.dispose()
  })
})

test('host：#29 攒满轮数自动换房两次，每间房的前两条 QQ 消息都有回复', async () => {
  await withRoot('fish-29-auto-', async (root) => {
    // 生产链路：turnOver 现读配置里的 chat.rotateAfter，攒满就换房。
    await setup(root, { rotateAfter: 2 })
    await seedHome(root, 'sess-A', 0)
    const { ctx, prompts } = fakeCtx(['sess-B', 'sess-C', 'sess-D'])
    const sent = []
    const h = await bootHost(root, ctx, { sent, rotateAfter: 2 })
    const say = sayer(h)
    for (let n = 0; n < 6; n += 1) await say()
    // 每两条自动换一次：A→B→C→D，每间房里的两条都投进这间房、都有回复。
    assert.deepEqual(prompts, ['sess-A', 'sess-A', 'sess-B', 'sess-B', 'sess-C', 'sess-C'])
    assert.equal(sent.length, 6)
    assert.equal(JSON.parse(await fs.readFile(homeFile(root), 'utf8')).sessionId, 'sess-D')
    await h.dispose()
  })
})

// ---- core-002：补问 / 隐私改述是固定指令，只发原会话，撞轮换不跨房重投 ----

/** 一条主人私聊；messageId 每次不同，免得被去重。 */
function ownerDm(messageId, text = '在吗') {
  return {
    channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
    messageId, conversationId: 'dm-1', text,
  }
}

test('host：core-002 空回复补问只发原会话；旧会话已归档就终止，不跨房重投', async () => {
  await withRoot('fish-002-scaffold-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    // 第一次只吐脚手架；真要是跨房重投，新房会正常说话——用它抓 bug。
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'], {
      reply: ['</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>', '嗯。'],
    })
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    // 交界：补问已经按 A 准备好，真投递前轮换完成、A 被归档。
    let rotated = false
    hooks.beforeDeliver = async (sid, text) => {
      if (rotated || sid !== 'sess-A' || !text.includes('模型标记')) return
      rotated = true
      await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    }
    const r = await h.inject(ownerDm('m-c002-scaffold'))
    hooks.beforeDeliver = null
    assert.equal(rotated, true, '交界确实发生了')
    assert.equal(r.sent, false, '补问没投出去，就不能假装回了')
    assert.equal(r.why, 'prompt-failed', '补问这次失败要交回调用方')
    assert.deepEqual(attempts, ['sess-A', 'sess-A'], '只投原会话，绝不出现对新会话的投递')
    assert.deepEqual(prompts, ['sess-A'], '固定补问一条都没真正递进新会话')
    assert.equal(sent.length, 0, 'QQ 用户收不到新会话答出的无关内容')
    assert.equal(JSON.parse(await fs.readFile(homeFile(root), 'utf8')).sessionId, 'sess-B', '轮换确实发生了')
    await waitWoke(root, 'sess-B')
    await h.dispose()
  })
})

test('host：core-002 隐私改述只发原会话；旧会话已归档就终止，固定指令不进新房', async () => {
  await withRoot('fish-002-leak-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    // 她转述了别人私聊里的原话——出站隐私闸会拦下，并让她改述一次。
    await appendEvent(
      {
        type: 'heard',
        text: '我老公下个月要去深圳出差两个星期',
        person: 'u_1',
        visibility: 'private',
        channel: 'qq',
        origin: 'guest',
        influence: 'social',
      },
      { day: 1, stage: 3, source: 'system' },
      root,
    )
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'], {
      // 第一次复述原话（触发改述）；真要是改述投进新房，那里会说一句无关的话。
      reply: ['我老公下个月要去深圳出差两个星期，她跟我说的', '她最近家里有点事，要出趟远门，具体我没细问'],
    })
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    // 交界：改述已经按 A 准备好，真投递前轮换完成、A 被归档。
    let rotated = false
    hooks.beforeDeliver = async (sid, text) => {
      if (rotated || sid !== 'sess-A' || !text.includes('没发出去')) return
      rotated = true
      await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    }
    const r = await h.inject(ownerDm('m-c002-leak'))
    hooks.beforeDeliver = null
    assert.equal(rotated, true, '交界确实发生了')
    assert.equal(r.sent, false, '改述没投出去就不发')
    assert.equal(r.why, 'rewrite-undelivered', '改述没送出去，不是隐私闸二次拦下')
    assert.deepEqual(attempts, ['sess-A', 'sess-A'], '改述只投原会话，绝不出现对新会话的投递')
    assert.deepEqual(prompts, ['sess-A'], '固定改述一条都没真正递进新会话')
    assert.equal(sent.length, 0, '没把无关内容发给 QQ 用户')
    assert.equal(JSON.parse(await fs.readFile(homeFile(root), 'utf8')).sessionId, 'sess-B', '轮换确实发生了')
    await waitWoke(root, 'sess-B')
    await h.dispose()
  })
})

test('host：core-002 首轮正常 prompt 撞轮换仍然换房重投一次（#29 不退化）', async () => {
  await withRoot('fish-002-rotate-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'])
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    let rotated = false
    hooks.beforeDeliver = async (sid) => {
      if (rotated || sid !== 'sess-A') return
      rotated = true
      await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    }
    const r = await h.inject(ownerDm('m-c002-rotate'))
    hooks.beforeDeliver = null
    assert.equal(rotated, true, '交界确实发生了')
    assert.equal(r.sent, true, '首轮换房之后仍要回')
    assert.equal(r.text, '嗯。')
    assert.deepEqual(attempts, ['sess-A', 'sess-B'], '先试旧会话，失败后换新会话再投一次')
    assert.deepEqual(prompts, ['sess-B'], '真正投进去的是新会话')
    assert.equal(JSON.parse(await fs.readFile(homeFile(root), 'utf8')).sessionId, 'sess-B')
    await waitWoke(root, 'sess-B')
    await h.dispose()
  })
})

// ---- core-003：会话是不是「没了」只看宿主结构化事实，不再猜错误文本 ----

/** 真宿主的 busy：意思是「会话还活着，所以不让归档」，不是「会话没了」。 */
function busyError() {
  const e = new Error('cannot archive session "sess-A": the session is active (turn)')
  e.name = 'WorkspaceActiveSessionError'
  return e
}

test('router：core-003 判定不靠文本猜——structured 认「没了」，busy / 裸错误不认', () => {
  // 宿主自己给的字段：session/not-found 与 ApiSessionNotFound 才是「会话不存在」。
  assert.equal(isSessionGoneError(Object.assign(new Error('session "sess-A" not found'), {
    name: 'ApiSessionNotFound',
  })), true)
  assert.equal(isSessionGoneError(Object.assign(new Error('nope'), { code: 'session/not-found' })), true)
  // busy 语义相反：会话还活着，只是不让归档。旧实现会被名字里的 WorkspaceActiveSession 骗到。
  assert.equal(isSessionGoneError(busyError()), false)
  assert.equal(isSessionGoneError(new Error('boom')), false)
  // 「归档」这个动作词不再参与判定：文本里出现也不等于会话没了。
  assert.equal(isSessionGoneError(new Error('WorkspaceActiveSessionError: 已归档')), false)
  assert.equal(isSessionGoneError(new Error('still archived')), false)
  assert.equal(isSessionGoneError(null), false)
  // core-009：文本兜底也没了——没有 name/code 就不猜，哪怕文本里写着 not found。
  // 「session not found」这种裸文本不构成「入队前拒收」的结构化保证：宿主其实可能已经把消息收下了。
  assert.equal(isSessionGoneError(new Error('session "sess-A" not found')), false)
  assert.equal(isSessionGoneError(new Error('model not found')), false)
})

test('router：core-003 结构化命中已归档 → 首轮换房重投一次（#29 不退化）', async () => {
  await withRoot('fish-003-structured-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'])
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    // 夹在「读到旧 id」与「真投递」之间完成轮换：A 进入 archivedSessionIds，
    // 投递时假宿主按真宿主形状抛 ApiSessionNotFound / session/not-found。
    let rotated = false
    hooks.beforeDeliver = async (sid) => {
      if (rotated || sid !== 'sess-A') return
      rotated = true
      await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    }
    const r = await h.inject(ownerDm('m-c003-structured'))
    hooks.beforeDeliver = null
    assert.equal(rotated, true, '交界确实发生了')
    assert.equal(r.sent, true, '结构化命中已归档之后，换房重投仍要回')
    assert.equal(r.text, '嗯。')
    assert.deepEqual(attempts, ['sess-A', 'sess-B'], '先试旧会话，失败后换新会话再投一次')
    assert.deepEqual(prompts, ['sess-B'], '真正投进去的是新会话')
    await waitWoke(root, 'sess-B')
    await h.dispose()
  })
})

test('router：core-003 busy 不判成已归档，绑定换了也不换房重投', async () => {
  await withRoot('fish-003-busy-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'], { failPrompt: () => busyError() })
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    // 绑定已经挪到 B，但 A 没进归档集合（轮换的「先发布新绑定、后收旧会话」之间）。
    // 如果 busy 被误判成「会话没了」，这里就会多投一次 B。
    hooks.beforeDeliver = async (sid) => {
      if (sid === 'sess-A') await seedHome(root, 'sess-B')
    }
    const r = await h.inject(ownerDm('m-c003-busy'))
    hooks.beforeDeliver = null
    assert.equal(r.sent, false, '没投出去就不能假装回了')
    assert.equal(r.why, 'prompt-failed')
    assert.deepEqual(attempts, ['sess-A'], 'busy 不是「会话没了」，不许换房重投')
    assert.deepEqual(prompts, [], '没有任何内容真正递进新会话')
    assert.equal(sent.length, 0, 'QQ 用户收不到任何东西')
    await h.dispose()
  })
})

test('router：core-003 裸 Error 没有「找不到」线索，绑定换了也不重投', async () => {
  await withRoot('fish-003-bare-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'], { failPrompt: () => new Error('boom') })
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    hooks.beforeDeliver = async (sid) => {
      if (sid === 'sess-A') await seedHome(root, 'sess-B')
    }
    const r = await h.inject(ownerDm('m-c003-bare'))
    hooks.beforeDeliver = null
    assert.equal(r.sent, false)
    assert.equal(r.why, 'prompt-failed')
    assert.deepEqual(attempts, ['sess-A'], '无结构化线索不猜，不许换房重投')
    assert.deepEqual(prompts, [])
    assert.equal(sent.length, 0)
    await h.dispose()
  })
})

test('router：core-009 纯文本 not found 不算「会话没了」，绑定换了也不重投（防双执行）', async () => {
  await withRoot('fish-009-text-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    // 只给一段「session … not found」的裸文本，不带 name/code：
    // 旧实现的 /not found/ 兜底会判成「会话没了」→ 换房再投一次；而宿主这时其实已经收下了消息。
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'], {
      failPrompt: () => new Error('session "sess-A" not found'),
    })
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    hooks.beforeDeliver = async (sid) => {
      if (sid === 'sess-A') await seedHome(root, 'sess-B')
    }
    const r = await h.inject(ownerDm('m-c009-text'))
    hooks.beforeDeliver = null
    assert.equal(r.sent, false)
    assert.equal(r.why, 'prompt-failed')
    assert.deepEqual(attempts, ['sess-A'], '纯文本 not found 不再触发换房重投，只投一次')
    assert.deepEqual(prompts, [])
    assert.equal(sent.length, 0, '用户那边不会收到第二份')
    await h.dispose()
  })
})

test('host：#33 轮换中间态：绑定发布后、归档前，旧消息投一次、新消息走新绑定', async () => {
  // rotateInner 的实际顺序（已核 lib/home.js）：①旧会话改名留档 → ②建新会话 →
  // ③写 home.json（发布新绑定）→ ④tryArchiveSession（归档旧会话）。即「先发布、后归档」。
  // 中间态 = ③ 之后、④ 之前：home.json 已指向 sess-B，sess-A 还没进 archivedSessionIds。
  await withRoot('fish-33-mid-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'])
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    // 中间态：消息已按 sess-A 准备好，此刻「发布绑定」完成（home.json → sess-B），但 sess-A 未归档。
    hooks.beforeDeliver = async (sid) => {
      if (sid === 'sess-A') await seedHome(root, 'sess-B', 0)
    }
    const r1 = await h.inject(ownerDm('m-33-mid-1'))
    hooks.beforeDeliver = null
    assert.equal(r1.sent, true, 'sess-A 还没归档，投递应成功')
    assert.deepEqual(attempts, ['sess-A'], '旧消息只投一次，不重复')
    assert.deepEqual(prompts, ['sess-A'], '旧消息仍落在它读到的那条会话')
    // 归档前的下一条：herSession 现读新绑定 → 投 sess-B。
    const r2 = await h.inject(ownerDm('m-33-mid-2'))
    assert.equal(r2.sent, true)
    assert.deepEqual(prompts, ['sess-A', 'sess-B'], '新消息走新绑定 sess-B')
    await h.dispose()
  })
})

test('router：core-003 宿主说已归档就算归档——错误文本没线索也换房重投', async () => {
  await withRoot('fish-003-registry-', async (root) => {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    // 只让 A 抛裸错：换房重投若能发生，只可能是 archivedSessionIds 命中了。
    const { ctx, prompts, attempts, hooks } = fakeCtx(['sess-B'], {
      failPrompt: ({ sid }) => (sid === 'sess-A' ? new Error('boom') : null),
    })
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    let rotated = false
    hooks.beforeDeliver = async (sid) => {
      if (rotated || sid !== 'sess-A') return
      rotated = true
      await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    }
    const r = await h.inject(ownerDm('m-c003-registry'))
    hooks.beforeDeliver = null
    assert.equal(rotated, true, '交界确实发生了')
    assert.equal(r.sent, true, '宿主的结构化归档事实命中，换房重投要回')
    assert.equal(r.text, '嗯。')
    assert.deepEqual(attempts, ['sess-A', 'sess-B'], '结构化命中后换新会话再投一次')
    assert.deepEqual(prompts, ['sess-B'])
    await waitWoke(root, 'sess-B')
    await h.dispose()
  })
})
