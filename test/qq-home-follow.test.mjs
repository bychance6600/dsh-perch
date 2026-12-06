/**
 * qq-home-follow.test.mjs —— 团队 #29：换房后 QQ 投递要跟着当前 home.json 绑定走。
 *
 * 12-06 真机：聊满 40 轮换到新会话 B 后，QQ 消息不再有回复——渠道仍投启动时
 * tenancy.home 快照里的旧会话 A，而 A 已经被归档，宿主不给它跑轮。
 * 这条从 startChannels 入口走到 askHer，用**真实 rotateTalkSession** 换两次房，
 * 每次换房后都发两条 QQ 消息并逐条断言投递与回复。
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
 * 假宿主：sessionController 记下每一条**人话**投给了哪条会话，并在下一拍发
 * assistant/message + turn/end；workspaceRegistry 给 rotateTalkSession 归档用。
 * wakeIfBlank 的唤醒 prompt 不算（里面没有「在吗」）。
 */
function fakeCtx(createIds = []) {
  const bus = []
  const prompts = []
  const workspace = { id: 'ws-1', path: '/x', title: '她的家', sessionIds: ['sess-A'], archivedSessionIds: [] }
  const sessionController = {
    async create(o = {}) {
      if (!o.workspaceId) return {}
      const sessionId = createIds.length ? createIds.shift() : `sess-${prompts.length + 1}`
      workspace.sessionIds.unshift(sessionId)
      return { sessionId }
    },
    async rename() {},
    async prompt(req) {
      const text = String(req?.content?.[0]?.text ?? '')
      if (!text.includes('在吗')) return
      const sid = String(req.sessionId ?? '')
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
    ctx: {
      on(evt, fn) {
        if (evt === 'session/event') bus.push(fn)
        return () => { const i = bus.indexOf(fn); if (i >= 0) bus.splice(i, 1) }
      },
      sessionController,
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

async function bootHost(root, ctx, tenancy) {
  return startChannels({
    ctx,
    root,
    config: { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter: 0 } },
    log: () => {},
    tenancy,
    adapterLoader: async () => ({ ok: true, adapter: fakeQQ([]) }),
  })
}

test('host：#29 连续两次真实轮换后，换房后的前两条 QQ 消息都进新会话并收到回复', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    await seedHome(root, 'sess-A', 40)

    const { ctx, prompts } = fakeCtx(['sess-B', 'sess-C'])
    const sent = []
    const h = startChannels({
      ctx,
      root,
      config: { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter: 0 } },
      log: () => {},
      tenancy: { home: { sessionId: 'sess-A' } },
      adapterLoader: async () => ({ ok: true, adapter: fakeQQ(sent) }),
    })
    const boot = await h.ready
    assert.equal(boot.ok, true, JSON.stringify(boot))

    let n = 0
    const say = async () => {
      n += 1
      return h.inject({
        channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
        messageId: `m-${n}`, conversationId: 'dm-1', text: '在吗',
      })
    }

    // 换房前：两条都进 A
    await say()
    await say()
    assert.deepEqual(prompts.slice(-2), ['sess-A', 'sess-A'])

    for (const sid of ['sess-B', 'sess-C']) {
      // 真实轮换：改名旧会话 → 建新 → 归档旧 → home.json 指向新
      const rot = await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
      assert.equal(rot.ok, true, JSON.stringify(rot))
      assert.equal(rot.sessionId, sid)
      assert.deepEqual(await fs.readFile(homeFile(root), 'utf8').then((s) => JSON.parse(s).sessionId), sid)
      await say()
      await say()
      assert.deepEqual(prompts.slice(-2), [sid, sid], `换到 ${sid} 后，前两条 QQ 消息都要进新会话`)
    }

    assert.deepEqual(prompts, ['sess-A', 'sess-A', 'sess-B', 'sess-B', 'sess-C', 'sess-C'])
    assert.equal(sent.length, 6, '六条都要有回复发回去')
    await h.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('host：#29 换房后 home.json 读不出来时，不投旧快照', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-bad-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    await seedHome(root, 'sess-A', 40)
    const { ctx, prompts } = fakeCtx()
    const h = await bootHost(root, ctx, { home: { sessionId: 'sess-A' } })
    assert.equal((await h.ready).ok, true)

    // 坏档：文件在，但读不出会话 id（模拟轮换写坏/读到一半）
    await writeAtomic(homeFile(root), '{not-json', 'utf8')
    const r = await h.inject({
      channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人',
      messageId: 'm-bad', conversationId: 'dm-1', text: '在吗',
    })
    assert.equal(r.sent, false, '这一轮不能假装回了')
    assert.equal(r.why, 'no-session', '要明确报 no-session，而不是投旧快照')
    assert.deepEqual(prompts, [], '一条都不许投到旧会话 A')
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
    await h.inject({ channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人', messageId: 'm-1', conversationId: 'dm-1', text: '在吗' })
    assert.deepEqual(prompts, ['sess-legacy'])
    await h.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
