/**
 * growth-switch.test.mjs —— 成长层能力撤销口（core-046）
 * 守：开关按时间取最后一条（后写覆盖先写；同刻 / 读不出 ts 按账本顺序）；autoUnlocked
 * 关掉不返回、再开回来（旧 grant approve 也挡得住）；ruleStatus 与 `/rules` 分得清
 * 「还没长出来」和「长出来了、她自己先放下」，且没有替她关 / 开的写入口；身份文档
 * 「你已经可以了」关掉不写；两个工具只写开关 meta，并确实进得了她的收窄白名单。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { deriveSelf } from '../lib/derive.js'
import { appendEvent, readEvents } from '../lib/store.js'
import { autoUnlocked, disabledUnlocks, ruleStatus, GROWTH_DISABLE_PREFIX, GROWTH_ENABLE_PREFIX } from '../lib/unlock.js'
import { registerGrowthSwitches } from '../lib/social.js'
import { renderSelfDoc, writeSelfDoc, selfDocPath } from '../lib/selfdoc.js'
import { registerObserve } from '../lib/observe.js'
import { PERCH_TOOLS, HER_TOOLS } from '../lib/restrict.js'

const RULE = 'learn-affection'
const ev = (type, day, extra = {}) => ({ id: `ev_${String(day).padStart(26, '0')}`, type, day, ts: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`, text: extra.text ?? `${type}@${day}`, refs: [], flags: [], ...extra })
const offMeta = (day) => ev('meta', day, { text: `${GROWTH_DISABLE_PREFIX}${RULE}` })
const onMeta = (day) => ev('meta', day, { text: `${GROWTH_ENABLE_PREFIX}${RULE}` })
/** 证据够了：corrected 1 · revises 2 · refusals 2 · narration 1 · 跨 5 天（口径同 rules.test）。 */
const evidence = (from = 1) => [
  ev('utterance', from, { text: '我错了，那个说法不对' }),
  ev('revise', from + 1, { verdict: 'refined' }),
  ev('revise', from + 2, { verdict: 'refined' }),
  ev('refusal', from + 3, { text: '不要' }),
  ev('refusal', from + 4, { text: '我不想' }),
  ev('narration', from + 5),
]
const modelOf = (events) => deriveSelf(events, { stageSpanDays: 30 })
function fakeCtx() {
  const tools = []
  return { tools: { register: (spec) => { tools.push(spec); return spec } }, toolsList: tools }
}
async function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'fish-growth-'))
  try {
    writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
    return await fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
/** 真账本：evidence 落盘，revise / narration 的 refs 指回第一条。 */
async function seedEvidence(root) {
  const seed = await appendEvent({ type: 'utterance', text: '我错了，那个说法不对' }, { day: 1, stage: 1, source: 'system' }, root)
  await appendEvent({ type: 'revise', text: '换个说法', refs: [seed.id], verdict: 'refined' }, { day: 2, stage: 1, source: 'system' }, root)
  await appendEvent({ type: 'revise', text: '再换个说法', refs: [seed.id], verdict: 'refined' }, { day: 3, stage: 1, source: 'system' }, root)
  await appendEvent({ type: 'refusal', text: '不要' }, { day: 4, stage: 1, source: 'system' }, root)
  await appendEvent({ type: 'refusal', text: '我不想' }, { day: 5, stage: 1, source: 'system' }, root)
  await appendEvent({ type: 'narration', text: '我是会改口的', refs: [seed.id] }, { day: 6, stage: 1, source: 'system' }, root)
}

test('disabledUnlocks：最后一条生效（时间优先；同刻与坏 ts 按账本顺序；非成长层不算）', () => {
  const base = evidence()
  const same = '2026-12-10T10:00:00.000Z'
  assert.deepEqual(disabledUnlocks(base), [])
  assert.deepEqual(disabledUnlocks([...base, offMeta(9)]), [RULE])
  assert.deepEqual(disabledUnlocks([...base, offMeta(9), onMeta(10)]), [])
  assert.deepEqual(disabledUnlocks([...base, offMeta(9), onMeta(10), offMeta(11)]), [RULE])
  // 账本乱序看时间：更晚的那条说了算
  assert.deepEqual(disabledUnlocks([...base, onMeta(10), offMeta(9)]), [])
  assert.deepEqual(disabledUnlocks([...base, offMeta(10), onMeta(9)]), [RULE])
  // 同一毫秒：账本里靠后的算后写
  assert.deepEqual(disabledUnlocks([...base, { ...onMeta(10), ts: same }, { ...offMeta(10), ts: same }]), [RULE])
  // ts 读不出来也不能当没关过
  assert.deepEqual(disabledUnlocks([...base, { ...offMeta(9), ts: '' }]), [RULE])
  // 不认识的规则 / 契约层 / 非 meta 一律不算
  assert.deepEqual(disabledUnlocks([...base, ev('meta', 9, { text: 'growth-disable:no-such-rule' })]), [])
  assert.deepEqual(disabledUnlocks([...base, ev('meta', 9, { text: 'growth-disable:no-relational-score' })]), [])
  assert.deepEqual(disabledUnlocks([...base, ev('utterance', 9, { text: `${GROWTH_DISABLE_PREFIX}${RULE}` })]), [])
})

test('autoUnlocked / ruleStatus：关掉就不返回、再开回来；她「够条件」这件事不变', () => {
  const base = evidence()
  const m = modelOf(base)
  assert.deepEqual(autoUnlocked(m, base, Date.now()), [RULE])
  assert.equal(ruleStatus(base, m, Date.now())[0].disabled, false)
  const closed = [...base, offMeta(9)]
  assert.deepEqual(autoUnlocked(m, closed, Date.now()), [])
  const [after] = ruleStatus(closed, m, Date.now())
  assert.deepEqual([after.id, after.disabled, after.active, after.ready], [RULE, true, false, true], '放下 ≠ 退回起点')
  assert.deepEqual(autoUnlocked(m, [...closed, onMeta(10)], Date.now()), [RULE])
})

test('autoUnlocked：旧账本的 grant approve 也挡得住，再开照旧认', () => {
  const approve = { ...ev('grant', 10), id: 'ev_GRANT00000000000000000000A', grant: { rule: RULE, offerId: 'ev_OLD', verdict: 'approve', reason: '可以。' } }
  const m = modelOf([approve])
  assert.deepEqual(autoUnlocked(m, [approve], Date.now()), [RULE])
  const closed = [approve, offMeta(11)]
  assert.deepEqual(autoUnlocked(m, closed, Date.now()), [])
  assert.deepEqual(autoUnlocked(m, [...closed, onMeta(12)], Date.now()), [RULE])
})

test('growth_disable：只写一条开关 meta（source system），不写判断 / 成长', () => withRoot(async (root) => {
  await seedEvidence(root)
  const ctx = fakeCtx()
  registerGrowthSwitches(ctx, { root })
  const [disable] = ctx.toolsList
  assert.equal(disable.name, 'growth_disable')
  const before = (await readEvents(root)).events
  assert.deepEqual(autoUnlocked(deriveSelf(before), before, Date.now()), [RULE])
  const out = await disable.execute({ rule: RULE })
  assert.deepEqual([out.ok, out.rule], [true, RULE])
  const after = (await readEvents(root)).events
  assert.equal(after.length, before.length + 1, '只加一条')
  const added = after[after.length - 1]
  assert.deepEqual([added.type, added.text, added.source], ['meta', `${GROWTH_DISABLE_PREFIX}${RULE}`, 'system'])
  assert.deepEqual(disabledUnlocks(after), [RULE])
  assert.deepEqual(autoUnlocked(deriveSelf(after), after, Date.now()), [])
}))

test('growth_enable：再开写一条 meta、能力回来；重复开关不写第二条', () => withRoot(async (root) => {
  await seedEvidence(root)
  const ctx = fakeCtx()
  registerGrowthSwitches(ctx, { root })
  const [disable, enable] = ctx.toolsList
  await disable.execute({ rule: RULE })
  const n = (await readEvents(root)).events.length
  const again = await disable.execute({ rule: RULE })
  assert.match(again.note, /已经放下/)
  assert.equal((await readEvents(root)).events.length, n)
  assert.equal((await enable.execute({ rule: RULE })).ok, true)
  const reopened = (await readEvents(root)).events
  assert.equal(reopened.length, n + 1)
  assert.equal(reopened[reopened.length - 1].text, `${GROWTH_ENABLE_PREFIX}${RULE}`)
  assert.deepEqual(autoUnlocked(deriveSelf(reopened), reopened, Date.now()), [RULE])
  const noop = await enable.execute({ rule: RULE })
  assert.match(noop.note, /本来就还在/)
  assert.equal((await readEvents(root)).events.length, reopened.length)
}))

test('工具拒绝：没这条 / 非成长层 / 没写名字 / 本来还不会——一个事件都不写', () => withRoot(async (root) => {
  const ctx = fakeCtx()
  registerGrowthSwitches(ctx, { root })
  const [disable, enable] = ctx.toolsList
  for (const args of [{ rule: 'no-such-rule' }, { rule: 'no-relational-score' }, {}, { rule: '  ' }]) {
    const r = await disable.execute(args)
    assert.equal(r.ok, false, JSON.stringify(args))
    assert.match(r.note, /没有这一件/)
  }
  // 空账本：这条本来就还不会
  const r = await disable.execute({ rule: RULE })
  assert.equal(r.ok, false)
  assert.match(r.note, /本来还不会/)
  // 没关过就谈不上「再开」
  assert.match((await enable.execute({ rule: RULE })).note, /本来就还在/)
  assert.equal((await readEvents(root)).events.length, 0)
}))

test('工具说明像人话；两个名字进了收窄白名单；index.js 仍挂载注册', () => withRoot(async (root) => {
  const ctx = fakeCtx()
  registerGrowthSwitches(ctx, { root })
  for (const t of ctx.toolsList) {
    assert.ok(t.description.length > 10)
    assert.equal(t.description.includes(RULE), false, `${t.name} 的说明里不该列规则名`)
    assert.equal(/禁止|不允许|清单|规则\d/.test(t.description), false, `${t.name} 的说明不该写成禁令清单`)
  }
  // core-023 / core-037 同一条：插件工具不进 PERCH_TOOLS 就会被 allow 从她的工具面摘掉
  for (const name of ['growth_disable', 'growth_enable']) {
    assert.ok(PERCH_TOOLS.includes(name), `${name} 不在 PERCH_TOOLS 里`)
    assert.ok(HER_TOOLS.includes(name), `${name} 不在 HER_TOOLS 里`)
  }
  // 挂载守卫：删掉 index.js 那一行工具就永远不注册（没有整机启动用例会红）
  const src = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  assert.match(src, /\(\) => registerGrowthSwitches\(ctx, \{ root, tenant: tenancy \}\)/)
}))

test('身份文档：关掉之后「你已经可以了」整段不出现，再开又出现（渲染 + 落盘两条路）', () => withRoot(async (root) => {
  const base = evidence()
  const m = modelOf(base)
  const grants = autoUnlocked(m, base, Date.now())
  assert.match(renderSelfDoc(m, { grants, disabled: [] }), /## 你已经可以了/)
  const hidden = renderSelfDoc(m, { grants, disabled: [RULE] })
  assert.equal(hidden.includes('你已经可以了'), false)
  assert.match(hidden, /## 你还不会的/, '先放下之后文档回到「还不会」那一节')

  await seedEvidence(root)
  assert.equal((await writeSelfDoc(root)).ok, true)
  assert.match(readFileSync(selfDocPath(root), 'utf8'), /## 你已经可以了/)
  await appendEvent({ type: 'meta', text: `${GROWTH_DISABLE_PREFIX}${RULE}` }, { day: 7, stage: 1, source: 'system' }, root)
  await writeSelfDoc(root)
  assert.equal(readFileSync(selfDocPath(root), 'utf8').includes('你已经可以了'), false)
  await appendEvent({ type: 'meta', text: `${GROWTH_ENABLE_PREFIX}${RULE}` }, { day: 8, stage: 1, source: 'system' }, root)
  await writeSelfDoc(root)
  assert.match(readFileSync(selfDocPath(root), 'utf8'), /## 你已经可以了/)
}))

function fakeObserveCtx(routes) {
  return {
    get(name) {
      if (name === 'connection') return { requestRejection: () => null }
      if (name === 'webServer') return { register(ex) { routes.set(ex.path, ex.handler); return () => {} } }
      if (name === 'agents') return { get: () => null, list: () => [] }
      if (name === 'workspaceRegistry') return { list: () => [] }
      return undefined
    },
  }
}
async function callRoute(root, path, method = 'GET') {
  const routes = new Map()
  registerObserve(fakeObserveCtx(routes), { root })
  const handler = routes.get('/dsh-perch' + path)
  assert.ok(handler, `${path} 路由要注册上`)
  const req = Object.assign(Readable.from([]), { method, url: '/dsh-perch' + path, headers: {} })
  let status = 0
  let text = ''
  const res = { writableEnded: false, writeHead(code) { status = code }, end(chunk) { text = String(chunk ?? ''); res.writableEnded = true } }
  await handler(req, res)
  return { status, json: text ? JSON.parse(text) : null }
}

test('/rules：status 带 disabled，且没有替她关 / 开的写入口', () => withRoot(async (root) => {
  await seedEvidence(root)
  const before = (await callRoute(root, '/rules')).json.status.find((s) => s.id === RULE)
  assert.deepEqual([before.disabled, before.active], [false, true])
  await appendEvent({ type: 'meta', text: `${GROWTH_DISABLE_PREFIX}${RULE}` }, { day: 7, stage: 1, source: 'system' }, root)
  const closed = (await callRoute(root, '/rules')).json
  const after = closed.status.find((s) => s.id === RULE)
  assert.deepEqual([after.disabled, after.active, after.ready], [true, false, true])
  assert.deepEqual(closed.grants, [], '关掉的不算「会了」')
  // 主人没有入口：同一个路由 POST 一律 405（关 / 开只能她自己按）
  assert.equal((await callRoute(root, '/rules', 'POST')).status, 405)
}))
