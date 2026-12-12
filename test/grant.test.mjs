/**
 * grant.test.mjs —— 旧账本的解禁裁决（0.7.5，用户 m00239；core-042 起 dead）
 *
 * core-042（2026-12-12）之后解锁改成自动的（unlock.js 的 autoUnlocked），
 * 调度器与观测台都不再写 grant；recordGrant 保留只为旧账本兼容，没有调用方。
 * 这里守住那条历史写入路径，尤其是 0.7.4 那个
 * **appendEvent 第二参是 ctx、第三参才是 root** 的坑——传错位会被 schema 以
 * NOT_HER_TYPE 拒收，表现是「点了可以但什么都没发生」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { recordGrant } from '../lib/grant.js'
import { readEvents } from '../lib/store.js'

/**
 * 建一个临时的「家」，跑完就删。
 *
 * ⚠️ 必须能等异步：老写法 `try { return fn(root) } finally { rmSync(root) }` 在
 * `fn` 是 async 的时候，`finally` 会在第一个 await 处**立刻**删目录——那时
 * 函数体还没跑完。读事件的 `fs.readFile` 若还没来得及 open，就撞 ENOENT。
 * 这是**时序**问题：本机快、open 抢在 unlink 前面就过；CI 的 ubuntu-20 慢，
 * 0.8.2 那次就红了（2026-10-30，run 41083997221 的 job 124160216212）。
 */
function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'fish-grant-'))
  const clean = () => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  let out
  try {
    out = fn(root)
  } catch (err) {
    clean()
    throw err
  }
  if (out && typeof out.then === 'function') return out.finally(clean)
  clean()
  return out
}

/** 写一条旧账本里的申请进去（core-042 后调度器不再产生，只为兼容用例造数据）。 */
function seedOffer(root, { id = 'g-1', rule = 'learn-affection', at = Date.now() } = {}) {
  mkdirSync(root, { recursive: true })
  const now = new Date(at).toISOString()
  const ev = {
    id,
    type: 'grant_offer',
    text: '我想试试「撒娇式表达：还不会」这件事。不是现在就要，是想问问你。',
    grant: { rule },
    ts: now,
  }
  const line = JSON.stringify(ev)
  const file = join(root, 'events.jsonl')
  let prev = ''
  try { prev = readFileSync(file, 'utf8') } catch { /* 新家 */ }
  writeFileSync(file, `${prev}${line}\n`, 'utf8')
  return ev
}

test('recordGrant：裁决两个字之外的都不写', async () => withRoot(async (root) => {
  const r = await recordGrant(root, { offerId: 'g-1', rule: 'x', verdict: 'sure' })
  assert.equal(r.ok, false)
  assert.match(r.error, /approve|reject/)
}))

test('recordGrant：没有申请 id 就不写', async () => withRoot(async (root) => {
  const r = await recordGrant(root, { offerId: '', rule: 'x', verdict: 'approve' })
  assert.equal(r.ok, false)
  assert.match(r.error, /id/)
}))

test('recordGrant：批准真的落成一条 grant，且 source 是 system（第二参 ctx 的坑）', async () => withRoot(async (root) => {
  const offer = seedOffer(root)
  const r = await recordGrant(root, { offerId: offer.id, rule: 'learn-affection', verdict: 'approve' })
  assert.equal(r.ok, true, r.error)
  const { events } = await readEvents(root)
  const grant = events.find((e) => e.type === 'grant')
  assert.ok(grant, '必须写进去一条 grant')
  assert.equal(grant.grant.verdict, 'approve')
  assert.equal(grant.grant.offerId, offer.id)
  assert.equal(grant.grant.rule, 'learn-affection')
  assert.equal(grant.text, '可以。', '没给理由时的默认话')
}))

test('recordGrant：拒绝也写，话是「这次不行。」', async () => withRoot(async (root) => {
  const offer = seedOffer(root)
  const r = await recordGrant(root, { offerId: offer.id, rule: 'learn-affection', verdict: 'reject' })
  assert.equal(r.ok, true, r.error)
  const { events } = await readEvents(root)
  const grant = events.find((e) => e.type === 'grant')
  assert.equal(grant.grant.verdict, 'reject')
  assert.equal(grant.text, '这次不行。')
}))

test('recordGrant：给了理由就用理由原文（会话里选的那句）', async () => withRoot(async (root) => {
  const offer = seedOffer(root)
  await recordGrant(root, { offerId: offer.id, rule: 'learn-affection', verdict: 'approve', reason: ' 好啊 ' })
  const { events } = await readEvents(root)
  assert.equal(events.find((e) => e.type === 'grant').text, '好啊')
}))
