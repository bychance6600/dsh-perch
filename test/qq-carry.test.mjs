/**
 * qq-carry.test.mjs —— 团队 #31：主人 QQ 私聊的问答记进「带会话归属 + 房间戳」的 carry。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createRouter, CARRY_LINES, CARRY_CHARS, shareCarryBudget } from '../lib/channels/router.js'
import { createJournal } from '../lib/journal.js'
import { createPeople } from '../lib/people.js'
import { paths, writeAtomic } from '../lib/store.js'
import { addExchange, recentExchanges, recentExchangesFor, renderCarry } from '../lib/talkmem.js'
import { activeCarry, rotateTalkSession } from '../lib/home.js'
const OWNER = '10086'
const HEAD = '换房前这个会话里最近说的'
const homeFile = (root) => path.join(paths(root).root, 'home.json')
const dmWhere = (id = OWNER) => ({ channel: 'qq', kind: 'dm', conversationId: id })
const tmpRoot = () => fs.mkdtemp(path.join(os.tmpdir(), 'fish-carry-'))
const seedHome = (root, extra = {}) => writeAtomic(homeFile(root),
  JSON.stringify({ wsId: 'ws-1', sessionId: 'sess-A', turns: 0, ...extra }, null, 2))
const savedList = async (root) => JSON.parse(await fs.readFile(path.join(paths(root).root, 'talk-recent.json'), 'utf8')).list ?? []
function fakeHost(reply = '嗯。') {
  const handlers = []
  const calls = []
  const ids = ['sess-B', 'sess-C']
  const ws = { id: 'ws-1', path: '/x', sessionIds: ['sess-A'], archivedSessionIds: [] }
  const sc = {
    async create(o = {}) {
      if (!o.workspaceId) return {}
      const id = ids.shift() ?? 'sess-extra'
      ws.sessionIds.unshift(id)
      return { sessionId: id }
    },
    async rename() {},
    async prompt(req) {
      const text = String(req?.content?.[0]?.text ?? '')
      calls.push({ prompt: text, channel: text.includes('回不回、说几句') })
      setImmediate(() => {
        for (const h of handlers) {
          if (h.name !== 'session/event') continue
          const s = { header: { id: req.sessionId } }
          h.fn(s, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: reply }] } } })
          h.fn(s, { type: 'turn/end', data: {} })
        }
      })
    },
  }
  const registry = {
    get: (id) => (id === 'ws-1' ? ws : null),
    list: () => [ws],
    async archiveSession(sid) {
      ws.sessionIds = ws.sessionIds.filter((x) => x !== sid)
      ws.archivedSessionIds.push(sid)
      return {}
    },
  }
  const ctx = {
    sessionController: sc,
    on: (n, fn) => { handlers.push({ name: n, fn }); return () => {} },
    get: (n) => (n === 'workspaceRegistry' ? registry : n === 'sessionController' ? sc : null),
  }
  return { ctx, calls }
}
async function harness({ root, reply = '嗯。', sendOk = true, rotateAfter = 0 } = {}) {
  const r = root ?? (await tmpRoot())
  const { ctx, calls } = fakeHost(reply)
  const journal = createJournal(r)
  const router = createRouter({
    ctx,
    root: r,
    journal,
    people: createPeople(r),
    ownerIds: { qq: OWNER },
    adapters: new Map([['qq', {
      name: 'qq',
      async start() { return { ok: true } },
      async stop() {},
      status() { return { ok: true } },
      async send() { return sendOk ? { ok: true } : { ok: false, why: 'boom' } },
    }]]),
    getConfig: async () => ({ channels: { qq: { enabled: true, replyInGroup: true, groups: ['111'] } }, chat: { rotateAfter } }),
    getState: async () => ({
      sessionId: JSON.parse(await fs.readFile(homeFile(r), 'utf8').catch(() => '{}')).sessionId ?? '',
      stage: 3,
    }),
  })
  await router.start()
  const dm = (text, over = {}) => ({
    channel: 'qq', kind: 'dm', conversationId: OWNER, personId: `u_${OWNER}`, personName: '主人',
    text, images: [], at: Date.now(), ...over,
  })
  const group = (text) => ({
    channel: 'qq', kind: 'group', conversationId: '111', personId: 'u_5', personName: 'Lily',
    text, images: [], mentionedSelf: true, at: Date.now(),
  })
  const lastPrompt = () => calls.filter((c) => c.channel).at(-1)?.prompt ?? ''
  const say = async (text, over) => { await router.handle(dm(text, over)); return lastPrompt() }
  return { router, ctx, journal, calls, say, lastPrompt, dm, group, root: r }
}
test('#31 talkmem：按会话+房间分桶；显式无效归属拒写', async () => {
  const root = await tmpRoot()
  await addExchange(root, { me: '共享问', her: '共享答' })
  await addExchange(root, { me: 'A房问', her: 'A房答', where: dmWhere('42'), room: 'sess-A' })
  await addExchange(root, { me: 'B房问', her: 'B房答', where: dmWhere('42'), room: 'sess-B' })
  assert.equal((await addExchange(root, { me: '坏归属', where: { channel: 'qq', kind: 'dm' } })).ok, false)
  assert.equal((await addExchange(root, { me: '坏归属2', where: { channel: '', kind: 'dm', conversationId: '42' } })).ok, false)
  assert.equal((await savedList(root)).length, 3, '无效归属不落盘')
  assert.deepEqual((await recentExchanges(root)).map((r) => r.me), ['共享问'])
  assert.ok(!renderCarry(await recentExchanges(root)).includes('A房问'), '私聊原话不进共享桶')
  assert.equal(await activeCarry(root), '', '共享身份/唤醒段拿不到 QQ carry')
  assert.deepEqual((await recentExchangesFor(root, dmWhere('42'), 4, { room: 'sess-A' })).map((r) => r.me), ['A房问'])
  assert.deepEqual(await recentExchangesFor(root, dmWhere('42'), 4, { room: 'sess-C' }), [])
  await fs.rm(root, { recursive: true, force: true })
})
test('#31 预算：与「前面几句」合并去重，8 行 / 1280 字 / 每行 160', () => {
  const long = '长'.repeat(400)
  const lines = [{ role: 'me', text: '你好' }, { role: 'her', text: '嗯。' }, { role: 'me', text: long }, { role: 'her', text: '第一行\n第二行' }]
  const exchanges = [
    { me: '你好', her: '嗯。' },
    { me: long, her: '多行 回答' },
    { me: '新问题', her: '新回答' },
    { me: '新问题2', her: '新回答2' },
  ]
  const out = shareCarryBudget(lines, exchanges)
  const all = [...out.lines, ...out.carry]
  assert.ok(all.length <= CARRY_LINES, '合计不超过 8 条')
  assert.ok(all.reduce((n, r) => n + r.text.length, 0) <= CARRY_CHARS, '正文不超过 1280 字')
  for (const r of all) assert.ok(r.text.length <= 160, '每行不超过 160 字')
  const keys = all.map((r) => `${r.role}:${r.text}`)
  assert.equal(new Set(keys).size, keys.length, '同一句只出现一次')
  assert.deepEqual(out.carry.map((r) => r.text), ['多行 回答', '新问题', '新回答', '新问题2'])
  assert.ok(!out.carry.some((r) => r.text.startsWith('长')), '超长的同一句不重复')
  assert.ok(out.lines[2].text.endsWith('…'), '超长原话截断')
})
test('#31 写：只有主人 QQ 私聊成功发出去的完整问答才记，且带房间', async () => {
  const root = await tmpRoot()
  await seedHome(root)
  const h = await harness({ root })
  await h.say('第一问')
  const list = await savedList(root)
  assert.equal(list.length, 1)
  assert.deepEqual(list[0].where, dmWhere())
  assert.equal(list[0].room, 'sess-A')
  assert.equal(list[0].me, '第一问')
  await h.router.handle(h.group('群里的问'))
  await h.router.handle(h.dm('别人的问', { conversationId: 'u_9', personId: 'u_9', personName: '阿九' }))
  await h.router.sendAs({ channel: 'qq', kind: 'dm', conversationId: OWNER, text: '代发一句' })
  assert.equal((await savedList(root)).length, 1, '群聊/别人私聊/代发都不进 carry')
  const bad = await harness({ root: await tmpRoot(), sendOk: false })
  await bad.say('发不出去的一问')
  assert.deepEqual(await savedList(bad.root).catch(() => []), [], '发送失败不记')
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(bad.root, { recursive: true, force: true })
})
test('#31 真换房：A→B→C（B 无 QQ）时 C 看不到 A 的旧问答', async () => {
  const root = await tmpRoot()
  await seedHome(root)
  const h = await harness({ root, rotateAfter: 1 })
  await h.say('A房问话')
  const home1 = JSON.parse(await fs.readFile(homeFile(root), 'utf8'))
  assert.equal(home1.sessionId, 'sess-B', '第一条回完就自动换到 B')
  assert.equal(home1.rotatedFrom, 'sess-A')
  await rotateTalkSession(h.ctx, { root, wsId: 'ws-1' })
  const home2 = JSON.parse(await fs.readFile(homeFile(root), 'utf8'))
  assert.equal(home2.sessionId, 'sess-C')
  assert.equal(home2.rotatedFrom, 'sess-B')
  await h.journal.clear({ channel: 'qq', kind: 'dm', conversationId: OWNER })
  const pC = await h.say('C房说话')
  assert.ok(!pC.includes('A房问话'), '中间那房没有 QQ 对话，A 的原话不跨房复活')
  assert.ok(!pC.includes(HEAD))
  await fs.rm(root, { recursive: true, force: true })
})
test('#31 真换房：同私聊读到上一轮；群聊/他人私聊/共享身份都读不到', async () => {
  const root = await tmpRoot()
  await seedHome(root)
  const h = await harness({ root, rotateAfter: 1 })
  await h.say('换房前的问题')
  await h.journal.clear({ channel: 'qq', kind: 'dm', conversationId: OWNER })
  const p = await h.say('回来后')
  assert.ok(p.includes(HEAD))
  assert.equal(p.split('换房前的问题').length - 1, 1)
  assert.equal(p.split('嗯。').length - 1, 1)
  await h.router.handle(h.group('群里有人说话'))
  assert.ok(!h.lastPrompt().includes(HEAD), '群聊不注入')
  await h.router.handle(h.dm('别人的问', { conversationId: 'u_9', personId: 'u_9', personName: '阿九' }))
  assert.ok(!h.lastPrompt().includes(HEAD), '别人的私聊不注入')
  assert.equal(await activeCarry(root), '')
  assert.ok(!renderCarry(await recentExchanges(root)).includes('换房前的问题'))
  await fs.rm(root, { recursive: true, force: true })
})
test('#31 activeCarry 同一份快照 + 窗口到期', async () => {
  const root = await tmpRoot()
  const fresh = new Date().toISOString()
  let calls = 0
  const read = async () => {
    calls += 1
    return calls === 1
      ? { carry: '旧正文', rotatedAt: new Date(0).toISOString(), turns: 0 }
      : { carry: '旧正文', rotatedAt: fresh, turns: 0 }
  }
  assert.equal(await activeCarry(root, Date.now(), read), '')
  assert.equal(calls, 1, '正文与窗口只读一次')
  let calls2 = 0
  assert.equal(await activeCarry(root, Date.now(), async () => { calls2 += 1; return { carry: '旧正文', rotatedAt: fresh, turns: 0 } }), '旧正文')
  assert.equal(calls2, 1)
  await seedHome(root, { turns: 8, rotatedAt: fresh, rotatedFrom: 'sess-A' })
  await addExchange(root, { me: '换房前的问题', her: '换房前的答', where: dmWhere(), room: 'sess-A' })
  const h = await harness({ root })
  assert.ok(!(await h.say('在吗')).includes(HEAD), '8 轮后不再注入')
  await fs.rm(root, { recursive: true, force: true })
})
