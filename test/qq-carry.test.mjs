/**
 * qq-carry.test.mjs —— 团队 #31：主人 QQ 私聊的问答记进「带会话归属」的 carry。
 * 换房后共享 carry 只有 DSH 旧话，QQ 一条没有。守三件事：写只记主人私聊成功问答；
 * 读只在同一条私聊（群聊/别人私聊/共享身份/唤醒轮都读不到）；4 轮×160 字、8 轮/3 天。 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createRouter } from '../lib/channels/router.js'
import { createJournal } from '../lib/journal.js'
import { createPeople } from '../lib/people.js'
import { paths, writeAtomic } from '../lib/store.js'
import { addExchange, recentExchanges, recentExchangesFor, renderCarry } from '../lib/talkmem.js'
import { activeCarry } from '../lib/home.js'

const OWNER = '10086'
const CARRY_HEAD = '换房前这个会话里最近说的'

async function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'fish-carry-'))
}
const homeFile = (root) => path.join(paths(root).root, 'home.json')

/** 刚换过房的窗口：rotatedAt 是现在，turns 从头数。 */
async function seedRotated(root, { turns = 0, rotatedAt = new Date().toISOString() } = {}) {
  await writeAtomic(homeFile(root), JSON.stringify({ wsId: 'ws-1', sessionId: 's1', turns, rotatedAt }, null, 2))
}

function fakeHost(reply = '嗯。') {
  const handlers = []
  const calls = []
  const sc = {
    async prompt(req) {
      calls.push(req)
      setImmediate(() => {
        for (const h of handlers) {
          if (h.name !== 'session/event') continue
          const session = { header: { id: req.sessionId } }
          h.fn(session, {
            type: 'assistant/message',
            data: { message: { id: `r${calls.length}`, content: [{ type: 'text', text: reply }] } },
          })
          h.fn(session, { type: 'turn/end', data: {} })
        }
      })
    },
  }
  const ctx = {
    on: (name, fn) => {
      handlers.push({ name, fn })
      return () => {
        const i = handlers.findIndex((h) => h.fn === fn)
        if (i >= 0) handlers.splice(i, 1)
      }
    },
    get: () => sc,
  }
  return { ctx, calls }
}

function fakeAdapter({ sendOk = true } = {}) {
  const sent = []
  return {
    name: 'qq',
    sent,
    onMessage() { return () => {} },
    async start() { return { ok: true } },
    async stop() {},
    async send(m) {
      if (!sendOk) return { ok: false, why: 'boom' }
      sent.push(m)
      return { ok: true, id: 'x1' }
    },
    status() { return { ok: true, connected: true } },
  }
}

async function harness({ root, reply = '嗯。', sendOk = true, ownerIds = { qq: OWNER } } = {}) {
  const r = root ?? (await tmpRoot())
  const journal = createJournal(r)
  const people = createPeople(r)
  const adapter = fakeAdapter({ sendOk })
  const { ctx, calls } = fakeHost(reply)
  const router = createRouter({
    ctx,
    root: r,
    journal,
    people,
    ownerIds,
    adapters: new Map([['qq', adapter]]),
    getConfig: async () => ({ channels: { qq: { enabled: true, replyInGroup: true, groups: ['111'] } } }),
    getState: async () => ({ sessionId: 's1', stage: 3 }),
  })
  await router.start()
  return { router, adapter, journal, calls, root: r }
}

const dmMsg = (over = {}) => ({
  channel: 'qq',
  kind: 'dm',
  conversationId: OWNER,
  personId: `u_${OWNER}`,
  personName: '主人',
  text: '在吗',
  images: [],
  at: Date.now(),
  ...over,
})

const groupMsg = (over = {}) => ({
  channel: 'qq',
  kind: 'group',
  conversationId: '111',
  conversationName: '产品群',
  personId: 'u_5',
  personName: 'Lily',
  text: '在吗',
  images: [],
  mentionedSelf: true,
  at: Date.now(),
  ...over,
})

async function savedList(root) {
  const saved = JSON.parse(await fs.readFile(path.join(paths(root).root, 'talk-recent.json'), 'utf8'))
  return Array.isArray(saved?.list) ? saved.list : []
}

function promptOf(calls, i = 0) {
  return String(calls[i]?.content?.[0]?.text ?? '')
}

test('#31 talkmem：带会话归属的原话只给同一条会话读，不进共享桶', async () => {
  const root = await tmpRoot()
  await addExchange(root, { me: '共享那一问', her: '共享那一答' })
  await addExchange(root, { me: '私聊 42 的问', her: '私聊 42 的答', where: { channel: 'qq', kind: 'dm', conversationId: '42' } })
  await addExchange(root, { me: '私聊 77 的问', her: '私聊 77 的答', where: { channel: 'qq', kind: 'dm', conversationId: '77' } })
  const shared = await recentExchanges(root)
  assert.deepEqual(shared.map((r) => r.me), ['共享那一问'], '共享桶只留不带归属的')
  const sharedText = renderCarry(shared)
  assert.ok(sharedText.includes('共享那一问'))
  assert.ok(!sharedText.includes('私聊 42 的问'), 'QQ 私聊原话不进共享 carry')
  const only42 = await recentExchangesFor(root, { channel: 'qq', kind: 'dm', conversationId: '42' })
  assert.deepEqual(only42.map((r) => r.me), ['私聊 42 的问'])
  assert.deepEqual(await recentExchangesFor(root, { channel: 'qq', kind: 'dm', conversationId: '43' }), [])
  assert.deepEqual(await recentExchangesFor(root, { channel: 'qq', kind: 'group', conversationId: '42' }), [])
  assert.equal(await activeCarry(root), '', '共享身份与唤醒段拿不到 QQ carry')
  await fs.rm(root, { recursive: true, force: true })
})

test('#31 写：只有主人 QQ 私聊成功发出去的完整问答才记', async () => {
  const root = await tmpRoot()
  const h = await harness({ root })
  assert.equal((await h.router.handle(dmMsg({ text: '第一问' }))).sent, true)
  let list = await savedList(root)
  assert.equal(list.length, 1)
  assert.deepEqual(list[0].where, { channel: 'qq', kind: 'dm', conversationId: OWNER })
  assert.equal(list[0].me, '第一问')
  assert.equal(list[0].her, '嗯。')
  // 群聊、别人的私聊、代发、发送失败都不记。
  await h.router.handle(groupMsg({ text: '群里的问' }))
  await h.router.handle(dmMsg({ conversationId: 'u_9', personId: 'u_9', personName: '阿九', text: '别人的问' }))
  await h.router.sendAs({ channel: 'qq', kind: 'dm', conversationId: OWNER, text: '代发一句' })
  list = await savedList(root)
  assert.equal(list.length, 1, '群聊/别人私聊/代发都不进 carry')
  const bad = await harness({ root: await tmpRoot(), sendOk: false })
  assert.equal((await bad.router.handle(dmMsg({ text: '发不出去的一问' }))).sent, false)
  assert.deepEqual(await savedList(bad.root).catch(() => []), [], '发送失败不记')
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(bad.root, { recursive: true, force: true })
})

test('#31 读：换房后同一私聊能读到最后一轮完整问答，且只出现一次', async () => {
  const root = await tmpRoot()
  await seedRotated(root)
  await addExchange(root, { me: '换房前的问', her: '换房前的答', where: { channel: 'qq', kind: 'dm', conversationId: OWNER } })
  await addExchange(root, { me: '别的会话的问', her: '别的会话的答', where: { channel: 'qq', kind: 'dm', conversationId: '42' } })
  await addExchange(root, { me: '群里的问', her: '群里的答', where: { channel: 'qq', kind: 'group', conversationId: '111' } })
  const h = await harness({ root })
  const r = await h.router.handle(dmMsg({ text: '我回来了' }))
  assert.equal(r.sent, true)
  const prompt = promptOf(h.calls)
  assert.ok(prompt.includes(CARRY_HEAD), '同一个私聊要看到换房前的原话')
  assert.equal(prompt.split('换房前的问').length - 1, 1, '原话只出现一次')
  assert.equal(prompt.split('换房前的答').length - 1, 1, '她的回答也只出现一次')
  assert.ok(!prompt.includes('别的会话的问'), '别的私聊的原话不串过来')
  assert.ok(!prompt.includes('群里的问'), '群里的原话不串过来')
  await fs.rm(root, { recursive: true, force: true })
})

test('#31 读：已经出现在「前面几句」里的原话不再出现第二次', async () => {
  const root = await tmpRoot()
  await seedRotated(root)
  const h = await harness({ root, reply: '第一句回答' })
  await h.router.handle(dmMsg({ text: '第一句问话' }))
  // 第二轮：上一轮已经进了 journal（「前面几句」），carry 里是同一份，不该再说一遍。
  await h.router.handle(dmMsg({ text: '第二句问话' }))
  const prompt = promptOf(h.calls, 1)
  assert.ok(prompt.includes('第一句问话'), '前面几句里还在')
  assert.ok(!prompt.includes(CARRY_HEAD), '没有重复的 carry 段')
  assert.equal(prompt.split('第一句问话').length - 1, 1)
  assert.equal(prompt.split('第一句回答').length - 1, 1)
  await fs.rm(root, { recursive: true, force: true })
})

test('#31 读：群聊、别人的私聊、没有换房窗口都不注入', async () => {
  // 群聊与别人的私聊：即便 carry 里有原话，也不给它们读。
  const root = await tmpRoot()
  await seedRotated(root)
  await addExchange(root, { me: '私聊的问', her: '私聊的答', where: { channel: 'qq', kind: 'dm', conversationId: OWNER } })
  const h = await harness({ root })
  await h.router.handle(groupMsg({ text: '群里说话' }))
  assert.ok(!promptOf(h.calls, 0).includes(CARRY_HEAD), '群聊不注入')
  await h.router.handle(dmMsg({ conversationId: 'u_9', personId: 'u_9', personName: '阿九', text: '别人的问' }))
  assert.ok(!promptOf(h.calls, 1).includes(CARRY_HEAD), '别人的私聊不注入')
  // 没有换过房（root 里没有 rotatedAt）：第一次建房子，不给 carry。
  const fresh = await tmpRoot()
  const h2 = await harness({ root: fresh })
  await addExchange(fresh, { me: '私聊的问', her: '私聊的答', where: { channel: 'qq', kind: 'dm', conversationId: OWNER } })
  await h2.router.handle(dmMsg({ text: '在吗' }))
  assert.ok(!promptOf(h2.calls, 0).includes(CARRY_HEAD), '没换过房不注入')
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(fresh, { recursive: true, force: true })
})

test('#31 读：换房窗口过了（8 轮）就不再注入', async () => {
  const root = await tmpRoot()
  await seedRotated(root, { turns: 8 })
  await addExchange(root, { me: '换房前的问', her: '换房前的答', where: { channel: 'qq', kind: 'dm', conversationId: OWNER } })
  const h = await harness({ root })
  await h.router.handle(dmMsg({ text: '在吗' }))
  assert.ok(!promptOf(h.calls, 0).includes(CARRY_HEAD))
  await fs.rm(root, { recursive: true, force: true })
})
