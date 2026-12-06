/**
 * qq-wake-race.test.mjs —— 团队 #34：换房唤醒和 QQ 消息撞在同一间新会话时，
 * 别把醒来自报当成 QQ 回复发出去。修法是 wakeIfBlank 开唤醒窗口（holdWake），
 * askHer 的 inWake() 守卫会等唤醒轮跑完再问。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { startChannels } from '../lib/channels/host.js'
import { rotateTalkSession } from '../lib/home.js'
import { paths, writeAtomic, writeConfig, writeOwner } from '../lib/store.js'
import { inWake, leaveWake } from '../lib/wakewin.js'

const OWNER = '10000'
const homeFile = (root) => path.join(paths(root).root, 'home.json')

async function seedHome(root, sessionId, turns = 40) {
  await writeAtomic(homeFile(root), JSON.stringify({ wsId: 'ws-1', sessionId, turns }, null, 2))
}

function channelConfig() {
  return { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter: 0 } }
}

async function setup(root) {
  await writeOwner({ channels: { qq: [OWNER] } }, root)
  await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
}

/** 假宿主：唤醒 prompt 吐「醒了」，QQ（含「在吗」）prompt 吐「嗯。」；都发 turn/end。 */
function fakeCtx(createIds = []) {
  const bus = []
  const workspace = { id: 'ws-1', path: '/x', title: '她的家', sessionIds: ['sess-A'], archivedSessionIds: [] }
  const sessionController = {
    async create(o = {}) {
      if (!o.workspaceId) return {}
      const sessionId = createIds.length ? createIds.shift() : 'sess-' + Math.random().toString(36).slice(2, 8)
      workspace.sessionIds.unshift(sessionId)
      return { sessionId }
    },
    async rename() {},
    async prompt(req) {
      const text = String(req?.content?.[0]?.text ?? '')
      const sid = String(req.sessionId ?? '')
      const reply = text.includes('在吗') ? '嗯。' : '醒了。'
      setImmediate(() => {
        for (const fn of bus) {
          fn({ header: { id: sid } }, { type: 'assistant/message', data: { message: { id: 'r-' + Math.random().toString(36).slice(2, 9), content: [{ type: 'text', text: reply }] } } })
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
    name: 'qq', kind: 'chat',
    async start() { return { ok: true } },
    async stop() {},
    status() { return { ok: true } },
    async send(payload) { sent.push(payload); return { ok: true } },
  }
}

async function bootHost(root, ctx, { sent = [] } = {}) {
  const h = startChannels({
    ctx, root, config: channelConfig(), log: () => {},
    tenancy: { home: { sessionId: 'sess-A' } },
    adapterLoader: async () => ({ ok: true, adapter: fakeQQ(sent) }),
  })
  assert.equal((await h.ready).ok, true)
  return h
}

test('host：#34 换房唤醒窗口内来 QQ 消息，回的是消息本身不是醒来自报', async () => {
  while (inWake()) leaveWake()
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-34-'))
  try {
    await setup(root)
    await seedHome(root, 'sess-A', 40)
    const { ctx } = fakeCtx(['sess-B'])
    const sent = []
    const h = await bootHost(root, ctx, { sent })
    let n = 0
    const say = async () => {
      n += 1
      return h.inject({ channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人', messageId: 'm-' + n, conversationId: 'dm-1', text: '在吗' })
    }

    // 先正常一问一答，确认链路通。
    let r = await say()
    assert.equal(r.sent, true)
    assert.equal(r.text, '嗯。')

    // 换房：rotateTalkSession 内部会 wakeIfBlank 新会话，唤醒 prompt 已入队但 turn 还没跑。
    const rot = await rotateTalkSession(ctx, { root, wsId: 'ws-1' })
    assert.equal(rot.sessionId, 'sess-B')
    assert.equal(inWake(), true, '换房唤醒应该开着唤醒窗口')

    // 唤醒轮还没结束时立刻来一条 QQ 消息。
    r = await say()
    assert.equal(r.sent, true, '要收到回复')
    assert.equal(r.text, '嗯。', '回的是消息本身，不是醒来自报')

    assert.equal(inWake(), false, '唤醒窗口应该在 turn/end 后关闭')
    const texts = sent.map((s) => String(s.text ?? ''))
    assert.ok(texts.every((t) => !t.includes('醒了')), 'QQ 上不该出现醒来自报')

    await h.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
    while (inWake()) leaveWake()
  }
})
