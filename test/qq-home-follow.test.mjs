/**
 * qq-home-follow.test.mjs —— 团队 #29：换房后 QQ 投递要跟着当前 home.json 绑定走。
 *
 * 12-06 真机：聊满 40 轮换到新会话 B 后，QQ 消息不再有回复——渠道仍投启动时
 * tenancy.home 快照里的旧会话 A，而 A 已经被归档，宿主不给它跑轮。
 * 这条从 startChannels 入口一路走到 askHer，连续换两次房，每次两条消息。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { startChannels } from '../lib/channels/host.js'
import { paths, writeAtomic, writeConfig, writeOwner } from '../lib/store.js'

const OWNER = '10000'

function homeFile(root) {
  return path.join(paths(root).root, 'home.json')
}

async function seedHome(root, sessionId) {
  await writeAtomic(homeFile(root), JSON.stringify({ wsId: 'ws-1', sessionId, turns: 0 }, null, 2))
}

/** 假宿主：记下每次 prompt 投给了哪条会话，并在下一拍发 assistant/message + turn/end。 */
function fakeCtx() {
  const bus = []
  const prompts = []
  const sessionController = {
    async create() {},
    async prompt(req) {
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
  return {
    prompts,
    ctx: {
      on(evt, fn) {
        if (evt === 'session/event') bus.push(fn)
        return () => { const i = bus.indexOf(fn); if (i >= 0) bus.splice(i, 1) }
      },
      get(name) { return name === 'sessionController' ? sessionController : null },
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

test('host：#29 连续两次换房后，每条 QQ 消息都进当前 home.json 指向的会话', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    await seedHome(root, 'sess-A')

    const { ctx, prompts } = fakeCtx()
    const sent = []
    const h = startChannels({
      ctx,
      root,
      config: { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter: 0 } },
      log: () => {},
      // 启动快照故意停在 A：修复后每轮都应现读 home.json。
      tenancy: { home: { sessionId: 'sess-A' } },
      adapterLoader: async () => ({ ok: true, adapter: fakeQQ(sent) }),
    })
    const boot = await h.ready
    assert.equal(boot.ok, true, JSON.stringify(boot))

    let n = 0
    const say = async () => {
      n += 1
      await h.inject({
        channel: 'qq',
        kind: 'dm',
        personId: OWNER,
        personName: '主人',
        messageId: `m-${n}`,
        conversationId: 'dm-1',
        text: '在吗',
      })
    }

    for (const sid of ['sess-A', 'sess-B', 'sess-C']) {
      await seedHome(root, sid)
      await say()
      await say()
      assert.deepEqual(prompts.slice(-2), [sid, sid], `换到 ${sid} 后，连续两条 QQ 消息都要进新会话`)
    }
    assert.equal(sent.length, 6, '六条都要有回复发回去')
    await h.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('host：没有 home.json 时退回启动快照，不炸', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-29-fallback-'))
  try {
    await writeOwner({ channels: { qq: [OWNER] } }, root)
    await writeConfig({ channels: { qq: { enabled: true, ownerId: OWNER } }, chat: { rotateAfter: 0 } }, root)
    const { ctx, prompts } = fakeCtx()
    const h = startChannels({
      ctx,
      root,
      config: { channels: { qq: { enabled: true, wsUrl: 'ws://127.0.0.1:1', ownerId: OWNER } }, chat: { rotateAfter: 0 } },
      log: () => {},
      tenancy: { home: { sessionId: 'sess-legacy' } },
      adapterLoader: async () => ({ ok: true, adapter: fakeQQ([]) }),
    })
    await h.ready
    await h.inject({ channel: 'qq', kind: 'dm', personId: OWNER, personName: '主人', messageId: 'm-1', conversationId: 'dm-1', text: '在吗' })
    assert.deepEqual(prompts, ['sess-legacy'])
    await h.dispose()
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
