/**
 * qq-home-follow.test.mjs —— 团队 #29：换房后 QQ 投递要跟着当前 home.json 绑定走。
 *
 * 12-06 真机：聊满 40 轮换到新会话 B 后，QQ 消息不再有回复——渠道仍投启动时
 * tenancy.home 快照里的旧会话 A，而 A 已经被归档，宿主不给它跑轮。
 * 这条从 startChannels 入口走到 askHer，用**真实 rotateTalkSession** 换两次房，
 * 假宿主拒绝向已归档会话投递，逐条断言目的地与回复。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { startChannels } from '../lib/channels/host.js'
import { rotateTalkSession } from '../lib/home.js'
import { paths, writeAtomic, writeConfig, writeOwner } from '../lib/store.js'

const OWNER = '10000'

function homeFile(root) {
  return path.join(paths(root).root, 'home.json')
}

async function seedHome(root, sessionId, turns = 40) {
  await writeAtomic(homeFile(root), JSON.stringify({ wsId: 'ws-1', sessionId, turns }, null, 2))
}

/**
 * 假宿主：记下每一条**人话**投给了哪条会话，并在下一拍发 assistant/message + turn/end。
 * 照真宿主：向已归档会话 prompt 会抛 WorkspaceActiveSessionError。
 * wakeIfBlank 的唤醒 prompt 不算（里面没有「在吗」）。
 */
function fakeCtx(createIds = []) {
  const bus = []
  const prompts = []
  const attempts = []
  const hooks = { onCreate: null }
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
      if (!text.includes('在吗')) return
      const sid = String(req.sessionId ?? '')
      attempts.push(sid)
      if (workspace.archivedSessionIds.includes(sid)) throw new Error('WorkspaceActiveSessionError: 已归档')
      prompts.push(sid)
      setImmediate(() => {
        for (const fn of bus) {
          fn({ header: { id: sid } }, {
            type: 'assistant/message',
            data: { message: { id: `reply-${prompts.length}`, content: [{ type: 'text', text: '嗯。' }] } },
          })
          fn({ header: { id: sid } }, { type: 'turn/end' })
        }
      })
    },
  }
  const registry = {
    get: (id) => (id === 'ws-1' ? workspace : null),
    list: () => [workspace],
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

async function bootHost(root, ctx, tenancy, sent = []) {
  return startChannels({
    ctx,
    root,
    config: { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter: 0 } },
    log: () => {},
    tenancy,
    adapterLoader: async () => ({ ok: true, adapter: fakeQQ(sent) }),
  })
}

test('host：#29 两次真实轮换后，换房后的前两条 QQ 消息都进新会话并逐条收到回复', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    await seedHome(root, 'sess-A', 40)

    const { ctx, prompts, hooks } = fakeCtx(['sess-B', 'sess-C'])
    const sent = []
    const h = startChannels({
      ctx,
      root,
      config: { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter: 0 } },
      log: () => {},
      tenancy: { home: { sessionId: 'sess-A' } },
      adapterLoader: async () => ({ ok: true, adapter: fakeQQ(sent) }),
    })
    assert.equal((await h.ready).ok, true)

    let n = 0
    const say = async () => {
      n += 1
      const r = await h.inject({
        channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
        messageId: `m-${n}`, conversationId: 'dm-1', text: '在吗',
      })
      assert.equal(r.sent, true, `第 ${n} 条要收到回复：` + JSON.stringify(r))
      assert.equal(r.text, '嗯。')
      return r
    }

    await say()
    await say()
    assert.deepEqual(prompts.slice(-2), ['sess-A', 'sess-A'])

    const rot1 = await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    assert.equal(rot1.sessionId, 'sess-B')
    assert.equal(JSON.parse(await fs.readFile(homeFile(root), 'utf8')).sessionId, 'sess-B')
    await say()
    await say()
    assert.deepEqual(prompts.slice(-2), ['sess-B', 'sess-B'], '换到 B 后的前两条都进 B')

    // 轮换交界：建新会话（还没发布绑定）时来一条 QQ 消息——仍在 B 上，也要有回复。
    let mid = null
    hooks.onCreate = async () => { mid = await say() }
    const rot2 = await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    hooks.onCreate = null
    assert.equal(rot2.sessionId, 'sess-C')
    assert.ok(mid, '轮换期间的消息也要走完')
    assert.equal(mid.text, '嗯。')
    assert.equal(prompts.at(-1), 'sess-B', '发布绑定前到达的消息仍投当前（B）会话')

    await say()
    await say()
    assert.deepEqual(prompts.slice(-2), ['sess-C', 'sess-C'], '换到 C 后的前两条都进 C')
    assert.equal(sent.length, prompts.length, '每条投递都有一条回复')
    assert.deepEqual(prompts, ['sess-A', 'sess-A', 'sess-B', 'sess-B', 'sess-B', 'sess-C', 'sess-C'])
    await h.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('host：#29 坏档隔离后连续两条消息都不投旧快照', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-bad-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts, attempts } = fakeCtx()
    const h = await bootHost(root, ctx, { home: { sessionId: 'sess-A' } })
    assert.equal((await h.ready).ok, true)

    // 坏档：文件在，但读不出会话 id（模拟轮换写坏）。readJson 会把它改名隔离。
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
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('host：#29 home.json 读不出来（I/O 错误）也不回退旧快照', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-io-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts } = fakeCtx()
    const h = await bootHost(root, ctx, { home: { sessionId: 'sess-A' } })
    await h.ready
    // 把 home.json 换成目录：读会报 EISDIR（非 ENOENT 的 I/O 错误）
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
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('host：#29 根本没有 home.json（旧调用）时才退回启动快照', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-legacy-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    const { ctx, prompts } = fakeCtx()
    const h = await bootHost(root, ctx, { home: { sessionId: 'sess-legacy' } })
    await h.ready
    const r = await h.inject({ channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人', messageId: 'm-1', conversationId: 'dm-1', text: '在吗' })
    assert.equal(r.sent, true)
    assert.deepEqual(prompts, ['sess-legacy'])
    await h.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
