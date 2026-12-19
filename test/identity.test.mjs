/**
 * identity.test.mjs —— 身份走 system prompt，不走对话（2026-10-25 改）
 *
 * 背景（用户 m04984）：他在面板里看见她每轮都带着「规则约束 / 人格设定」，要求
 * 除开发环境外，用户绝对看不到提示词。
 *
 * 根因（内核 0.2.1-rc.3 已核实）：`home/AGENTS.md` 走的是宿主的「工作区指令」，
 * 注入的是**普通 user 消息**、带 `<system-reminder>` 外壳、留在对话历史里。
 * 现在改成 `agent.ctx.systemPrompt.section(...)`：system 角色消息、不进历史。
 *
 * 这个文件守三件事：
 *   1. 落盘副本换了名字（不叫 AGENTS.md，否则又会被注入）；
 *   2. 旧的 AGENTS.md 会被删掉（迁移），不然它继续注入，等于没改；
 *   3. 身份段只在**她那个 agent** 上注册，且拿不到 systemPrompt 时降级不崩。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import {
  HOST_PERSONA_SECTION,
  IDENTITY_ORDER,
  IDENTITY_SECTION,
  TIME_CONTEXT_NAME,
  TIME_CONTEXT_ORDER,
  TOOLS_ORDER,
  TOOLS_SECTION,
  WAKE_ORDER,
  WAKE_SECTION,
  attachAssembleFix,
  attachIdentity,
  clearWakeSection,
  detachOutside,
  identityText,
  mountedCount,
  registerIdentity,
  reorderForHer,
  resetIdentityCache,
  setWakeSection,
} from '../lib/identity.js'
import { legacySelfDocPath, renderSelfDoc, selfDocPath } from '../lib/selfdoc.js'
import { DEFAULTS } from '../lib/settings.js'
import { BELIEF_SHOWN, SELF_DOC_BUDGET, buildSections, nowLine, personaLine, recencyLine } from '../lib/persona.js'
import { deriveSelf } from '../lib/derive.js'

const INDEX = fs.readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
const CLIENT = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const SAY = fs.readFileSync(new URL('../lib/say.js', import.meta.url), 'utf8')

const tmp = () => fs.mkdtempSync(join(os.tmpdir(), 'fish-identity-'))

test('落盘副本叫「她的身份.md」，不再叫 AGENTS.md', () => {
  const root = tmp()
  assert.ok(selfDocPath(root).endsWith('她的身份.md'))
  assert.ok(!selfDocPath(root).endsWith('AGENTS.md'), 'AGENTS.md 会被宿主当指令注入，不能用这个名')
  assert.ok(legacySelfDocPath(root).endsWith('AGENTS.md'))
})

test('identityText：文件不存在返回空串，不抛', () => {
  resetIdentityCache()
  const root = tmp()
  assert.equal(identityText(root), '')
})

test('identityText：读到文件内容，改文件后（mtime 变）能拿到新内容', async () => {
  resetIdentityCache()
  const root = tmp()
  const file = selfDocPath(root)
  fs.mkdirSync(join(root, 'home'), { recursive: true })
  fs.writeFileSync(file, '第一版身份', 'utf8')
  assert.equal(identityText(root), '第一版身份')

  // 改内容并把 mtime 推开（同毫秒写入在部分文件系统上 mtime 不变）
  fs.writeFileSync(file, '第二版身份', 'utf8')
  const later = new Date(Date.now() + 5000)
  fs.utimesSync(file, later, later)
  assert.equal(identityText(root), '第二版身份')
})

test('attachIdentity：挂三段——身份 + 这一次的处境（平时空）+ 手边有什么', () => {
  resetIdentityCache()
  clearWakeSection()
  const root = tmp()
  fs.mkdirSync(join(root, 'home'), { recursive: true })
  fs.writeFileSync(selfDocPath(root), '我是她', 'utf8')

  const calls = []
  const agent = { ctx: { systemPrompt: { section: (o) => calls.push(o) } } }
  const r = attachIdentity(agent, root)
  assert.equal(r.ok, true)
  assert.equal(calls.length, 3, '身份一段 + 处境一段 + 手边一段')
  const sec = calls[0]
  assert.equal(sec.name, IDENTITY_SECTION)
  assert.equal(sec.order, IDENTITY_ORDER)
  assert.equal(typeof sec.text, 'function', 'text 必须是函数：每轮组装时现读，文件变了立即生效')
  assert.equal(sec.text(), '我是她')

  // 第二段：这一次的处境。平时空串（等于不存在），唤醒前才填。
  const wake = calls[1]
  assert.equal(wake.name, WAKE_SECTION)
  assert.equal(wake.order, WAKE_ORDER)
  assert.equal(typeof wake.text, 'function')
  assert.equal(wake.text(), '', '没唤醒时这段必须是空，否则他聊天时她还带着上一次的处境')
  setWakeSection('第 1 天，你醒了。')
  assert.equal(wake.text(), '第 1 天，你醒了。')
  clearWakeSection()
  assert.equal(wake.text(), '')

  // 第三段：手边有什么（2026-10-29，用户 m01276）。收不窄的工具靠这段说清。
  const tools = calls[2]
  assert.equal(tools.name, TOOLS_SECTION)
  assert.equal(tools.order, TOOLS_ORDER)
  assert.equal(typeof tools.text, 'function', '白名单变了下一轮就要生效')
  const txt = tools.text()
  assert.match(txt, /growth_commit/, '要把真放行的工具念出来')
  assert.match(txt, /不是我的/, '要说明工具表里可能有不是她的')
  assert.match(txt, /这件事我做不到/, '和兜底守卫同一句话术')
})

test('attachIdentity：没有 systemPrompt 时返回 ok:false，不抛', () => {
  const r = attachIdentity({ ctx: {} }, tmp())
  assert.equal(r.ok, false)
  assert.match(r.why, /systemPrompt/)
  const r2 = attachIdentity(undefined, tmp())
  assert.equal(r2.ok, false)
})

test('registerIdentity：只给她那个 agent 挂（按 cwd 判），别人不受影响', () => {
  resetIdentityCache()
  const root = tmp()
  const herDir = join(root, 'home')
  fs.mkdirSync(herDir, { recursive: true })
  fs.writeFileSync(selfDocPath(root), '我是她', 'utf8')

  let handler = null
  const ctx = { on: (evt, fn) => { assert.equal(evt, 'agent/created'); handler = fn; return () => {} } }
  const off = registerIdentity(ctx, { root, herDir, log: () => {} })
  assert.equal(typeof off, 'function')
  assert.equal(typeof handler, 'function')

  const mine = []
  const mineCtx = []
  handler({
    agent: {
      session: { header: { cwd: herDir } },
      ctx: { systemPrompt: { section: (o) => mine.push(o), context: (o) => mineCtx.push(o) } },
    },
  })
  const others = []
  const othersCtx = []
  handler({
    agent: {
      session: { header: { cwd: join(root, 'other') } },
      ctx: { systemPrompt: { section: (o) => others.push(o), context: (o) => othersCtx.push(o) } },
    },
  })
  handler({
    agent: {
      session: { header: { cwd: '' } },
      ctx: { systemPrompt: { section: (o) => others.push(o), context: (o) => othersCtx.push(o) } },
    },
  })

  assert.equal(mine.length, 3, '她那条会话必须挂上（身份 + 处境 + 手边三段）')
  assert.equal(others.length, 0, '用户自己的会话不许挂')
  // core-229：动态上下文时间也只给她那一条会话挂。
  assert.equal(mineCtx.length, 1, '她那条会话要挂上 perch:time 动态上下文')
  assert.equal(mineCtx[0].name, TIME_CONTEXT_NAME)
  assert.equal(othersCtx.length, 0, '用户自己的会话不许收到 perch:time')
})

test('registerIdentity：ctx.on 不可用时返回空函数，不抛', () => {
  const off = registerIdentity({}, { root: tmp(), herDir: tmp(), log: () => {} })
  assert.equal(typeof off, 'function')
  off()
})

test('index.js：先写身份文本、再注册身份段、最后才建屋子', () => {
  const iPre = INDEX.indexOf('await writeSelfDoc(root')
  const iReg = INDEX.indexOf('registerIdentity(ctx')
  const iHome = INDEX.indexOf('await bootstrapHome(')
  assert.ok(iPre > 0 && iReg > 0 && iHome > 0)
  assert.ok(iPre < iReg, '文本要先生成，否则她第一轮拿到空串')
  assert.ok(iReg < iHome, '必须早于 bootstrapHome：她那条会话就是在里面创建的')
  assert.ok(!/身份文件：宿主每轮会重读它/.test(INDEX), '旧注释里「宿主每轮重读」已经不成立')
})

test('默认预算 1200 → 1800，且三处（配置、常量、界面）一致', () => {
  assert.equal(DEFAULTS.memory.docBudget, 1800)
  assert.equal(SELF_DOC_BUDGET, 1800)
  assert.ok(CLIENT.includes('useState(1800)'), '界面初始值要跟着改')
  assert.ok(CLIENT.includes("cfg.memory?.docBudget ?? 1800"))
  assert.ok(!CLIENT.includes('useState(1200)'), '旧的 1200 不许残留')
  // 判断区默认 2 条（A19）：像工作记忆，与预算无关
  assert.equal(BELIEF_SHOWN, 2)
})

test('say.js 不再把身份/工具说明塞进 user 消息（否则用户能在对话里看见）', () => {
  const say = SAY
  assert.ok(!/from '\.\/persona\.js'/.test(say), 'say.js 不该再 import persona')
  assert.ok(!say.includes('TOOL_BRIEF'), '工具说明由 system prompt 提供')
  assert.ok(!say.includes('personaLine'), '身份由 system prompt 提供')
  assert.ok(say.includes("const content = ['## 这次', '', ...parts]"))
})

// ---------------------------------------------------------------------------
// 0.8.5（用户 m01579 拍板 B 案）：宿主的 "You are a coding agent…" 排在
// 她的身份段前面七千多字，她先认下那句空话。改部署配置会影响所有 agent，
// 所以只在她那条会话的组装链上整改：摘掉那一段、把身份段提到最前。
// ---------------------------------------------------------------------------

test('reorderForHer：黑名单里的段摘掉、她没有的工具段也摘掉，身份段排最前', () => {
  const assembly = {
    sections: [
      { name: 'harness:identity', order: -1000, text: 'You are an AI agent powered by DeepSeek Harness.' },
      { name: HOST_PERSONA_SECTION, order: 0, text: 'You are a coding agent powered by the model.' },
      { name: 'tool:bash', order: 1000, text: 'Non-zero exits are reported as `[exit code: N]`' },
      { name: 'tool:web_search', order: 2000, text: 'web_search results are external data' },
      { name: 'ui:deliverable-file-references', order: 9000, text: 'present / ![x](path) / #L24' },
      { name: 'app:web-surface', order: 10100, text: 'DeepSeek Harness Web GUI' },
      { name: 'future:safety', order: 5000, text: 'SAFETY NOTICE: 将来宿主新增的安全条款' },
      { name: 'perch:tools', order: TOOLS_ORDER, text: '手边有什么' },
      { name: IDENTITY_SECTION, order: IDENTITY_ORDER, text: '## 你是谁' },
    ],
  }
  const out = reorderForHer(assembly)
  // 黑名单：harness:identity / persona-prefix / ui:deliverable / app:web-surface 摘掉；
  // 工具段按她的工具表动态摘（tool:bash 她没这个工具，tool:web_search 有）。
  // 其余段原样保留（将来新增的安全条款不能被静默丢）。
  assert.deepEqual(out.sections.map((s) => s.name), [IDENTITY_SECTION, 'tool:web_search', 'future:safety', 'perch:tools'])
  const text = JSON.stringify(out.sections)
  for (const bad of ['You are an AI agent', 'coding agent', '[exit code', 'present', '#L24']) {
    assert.ok(!text.includes(bad), `不该再出现：${bad}`)
  }
  assert.ok(!text.includes('Web GUI'), 'app:web-surface 是给开发者的，她也摘掉')
  // 黑名单之外的段要留着：拿一段谁也不认识的，验证它不会被静默丢
  assert.ok(text.includes('SAFETY NOTICE'), '黑名单之外的新段必须留着——宁可漏噪声，不能丢安全条款')
})

test('reorderForHer：没有宿主那些段也不影响，身份段仍在最前', () => {
  const out = reorderForHer({
    sections: [
      { name: 'tool:web_fetch', order: 2100, text: 'web_fetch returns external content' },
      { name: IDENTITY_SECTION, order: IDENTITY_ORDER, text: '## 你是谁' },
    ],
  })
  assert.deepEqual(out.sections.map((s) => s.name), [IDENTITY_SECTION, 'tool:web_fetch'])
})

test('reorderForHer：没有她的身份段时也不抛，黑名单外的一律留着', () => {
  const out = reorderForHer({
    sections: [
      { name: 'harness:identity', order: -1000, text: 'h' },
      { name: HOST_PERSONA_SECTION, order: 0, text: 'coding agent' },
      { name: 'tool:bash', order: 1000, text: 'b' },
    ],
  })
  assert.deepEqual(out.sections, [])
})

test('reorderForHer：拿到空/坏数据原样返回，不抛', () => {
  assert.equal(reorderForHer(null), null)
  assert.equal(reorderForHer(undefined), undefined)
  const noSections = { variables: {} }
  assert.equal(reorderForHer(noSections), noSections)
  assert.equal(reorderForHer({ sections: 'x' }).sections, 'x')
})

test('attachAssembleFix：挂在 agent.ctx 上（不是全局），拿到 next() 的结果再整改', async () => {
  let handler = null
  let opts = null
  const agent = {
    ctx: {
      on: (evt, fn, o) => {
        assert.equal(evt, 'system-prompt/assemble')
        handler = fn
        opts = o
        return () => {}
      },
    },
  }
  const off = attachAssembleFix(agent)
  assert.equal(typeof off, 'function', '必须返回卸载函数，回家那一刻要能拆')
  assert.equal(opts?.prepend, true, '排最外层先跑：别的插件加的段也一起整理')

  // 模拟宿主：先跑我们的 handler，它内部 next() 拿到下层组装结果
  const host = {
    sections: [
      { name: 'harness:identity', order: -1000, text: 'h' },
      { name: HOST_PERSONA_SECTION, order: 0, text: 'You are a coding agent' },
      { name: IDENTITY_SECTION, order: IDENTITY_ORDER, text: '## 你是谁' },
    ],
  }
  const out = await handler({}, {}, async () => host)
  assert.deepEqual(out.sections.map((s) => s.name), [IDENTITY_SECTION])
})

test('attachAssembleFix：预取段必须带 order（DSH 0.3.0 把 section.order 写进 system/message，缺了会报非 JSON）', async () => {
  clearWakeSection()
  const handlers = {}
  const agent = {
    ctx: { on: (evt, fn) => { handlers[evt] = fn; return () => {} } },
    session: {
      id: 's1',
      snapshotEvents: () => [
        { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] } },
      ],
    },
  }
  attachAssembleFix(agent, { root: '/tmp/fake-root', prefetch: async () => ({ text: '想起一件事', count: 1 }) })
  const host = { sections: [{ name: IDENTITY_SECTION, order: IDENTITY_ORDER, text: '## 你是谁' }] }
  const out = await handlers['system-prompt/assemble']({}, {}, async () => host)
  const sec = out.sections.find((s) => s.name === 'perch:prefetch')
  assert.ok(sec, '预取命中时要插入预取段')
  assert.equal(typeof sec.order, 'number', '预取段必须有 order（0.3.0 写 system/message 会带 section.order）')
  assert.ok(Number.isFinite(sec.order))
})

test('attachAssembleFix：老宿主没有 ctx.on 时返回 undefined，不抛', () => {
  assert.equal(attachAssembleFix({ ctx: {} }), undefined)
  assert.equal(attachAssembleFix({}), undefined)
  assert.equal(attachAssembleFix(undefined), undefined)
  // ctx.on 自己抛也不能把挂身份这件事带塌
  assert.equal(attachAssembleFix({ ctx: { on: () => { throw new Error('unsupported') } } }), undefined)
})

test('attachIdentity 顺手挂上组装钩子，且拆卸时一起拆', () => {
  resetIdentityCache()
  clearWakeSection()
  const root = tmp()
  fs.mkdirSync(join(root, 'home'), { recursive: true })
  fs.writeFileSync(selfDocPath(root), '我是她', 'utf8')

  const calls = []
  const hooks = []
  const agent = {
    ctx: {
      systemPrompt: { section: (o) => { calls.push(o); return () => {} } },
      on: (evt, fn, o) => { hooks.push({ evt, fn, o }); return () => {} },
    },
  }
  const r = attachIdentity(agent, root)
  assert.equal(r.ok, true)
  assert.equal(calls.length, 3, 'assemble 钩子不是 system prompt 的段，不许占段位')
  // 团队卡 #7：组装钩子之外还要监听本轮 inbox 消息（预取要用本轮那句话），共两条。
  assert.equal(hooks.length, 2)
  assert.equal(hooks[0].evt, 'system-prompt/assemble')
  assert.equal(hooks[0].o?.prepend, true)
  assert.equal(hooks[1].evt, 'agent/inbox/claimed')
  // mountedCount 只数段与守卫；钩子单独记，但回家时必须一起拆
  assert.equal(mountedCount(agent), 3)
})

test('attachAssembleFix：整改过程炸了也必须原样放行（不能让她一整轮没有系统提示词）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { handler = fn; return () => {} } } }
  attachAssembleFix(agent)
  const frozen = Object.freeze({
    sections: Object.freeze([
      { name: 'harness:identity', order: -1000, text: 'h' },
      { name: IDENTITY_SECTION, order: IDENTITY_ORDER, text: '## 你是谁' },
    ]),
  })
  // sections 是冻结的，reorderForHer 里赋值会抛（严格模式）——钩子必须吞掉并原样返回
  const out = await handler({}, {}, async () => frozen)
  assert.equal(out, frozen, '抛了就把宿主原来那份原样交回去')
})

// ---------------------------------------------------------------------------
// core-229（2026-12-19）：时间注入移出缓存前缀。
// nowLine 不再进身份文档 / system prompt section；改由宿主的 `agent.ctx.systemPrompt.context`
// 挂成动态上下文（名字 perch:time，order 9000，落在消息侧尾部的 runtime context 快照），
// 每轮现算，分钟精度不变。本文件只改代码与测试，数据目录全是临时目录。
// ---------------------------------------------------------------------------

const MIN_MS = 60_000
const localTime = (y, mo, d, h, mi, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime()
/** 当前时刻整句（nowLine 的口径）；不带锚点，用来扫任意段落里有没有混进时刻。 */
const CLOCK_ANY = /现在是 \d{4}年\d{1,2}月\d{1,2}日，周[日一二三四五六]，\d{2}:\d{2}。/
const hhmm = (t) => {
  const d = new Date(t)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 在固定时钟下跑一段同步断言，结束必恢复 Date.now。 */
function withNow(t, fn) {
  const real = Date.now
  Date.now = () => t
  try { return fn() } finally { Date.now = real }
}

/** 她的 agent：section 与 context 两个接口都在（宿主真实形状）。 */
function herAgentWithContext({ on = false } = {}) {
  const sections = []
  const contexts = []
  const disposed = []
  const agent = {
    ctx: {
      systemPrompt: {
        section(o) { sections.push(o); return () => { disposed.push(`section:${o.name}`) } },
        context(o) { contexts.push(o); return () => { disposed.push(`context:${o.name}`) } },
      },
      ...(on
        ? { on: (evt) => { const off = () => { disposed.push(`hook:${evt}`) }; return off } }
        : {}),
    },
  }
  return { agent, sections, contexts, disposed }
}

/** 临时屋子 + 一份身份文档落盘副本。 */
function withHomeDoc(text = '## 你是谁\n我是她。') {
  resetIdentityCache()
  clearWakeSection()
  const root = tmp()
  fs.mkdirSync(join(root, 'home'), { recursive: true })
  fs.writeFileSync(selfDocPath(root), text, 'utf8')
  return root
}

test('core-229：身份文档 / system 前缀跨分钟逐字一致，nowLine 不再写进身份', () => {
  const T = localTime(2026, 12, 19, 9, 30, 5)
  const model = deriveSelf([], { now: T })
  const at = (t) => withNow(t, () => ({
    sections: buildSections(model, { now: t }),
    line: personaLine(model, { now: t }),
    doc: renderSelfDoc(model),
  }))
  const a = at(T)
  const b = at(T + 5 * MIN_MS + 37_000) // 时刻与 opts.now 都跨了分钟（也跨了小时）
  assert.equal(a.line, b.line, 'personaLine 跨分钟逐字一致')
  assert.equal(a.doc, b.doc, 'renderSelfDoc 落盘身份文档跨分钟逐字一致')
  assert.deepEqual(b.sections.map((s) => s.text), a.sections.map((s) => s.text), 'buildSections 段表跨分钟逐字一致')
  assert.deepEqual(b.sections.map((s) => s.keep), a.sections.map((s) => s.keep), '核心/可选段归属不变')
  for (const [label, text] of [['personaLine', a.line], ['renderSelfDoc', a.doc]]) {
    assert.ok(text.includes('## 现在'), `${label} 仍保留「## 现在」段`)
    assert.ok(text.includes(`你存在了 ${model.day} 天。`), `${label} 仍保留存在天数`)
    assert.ok(!text.includes(nowLine(T)), `${label} 不许含 nowLine(T)`)
    assert.ok(!text.includes(nowLine(T + 5 * MIN_MS + 37_000)), `${label} 不许含另一个时刻的 nowLine`)
    assert.ok(!CLOCK_ANY.test(text), `${label} 里不该再出现当前时刻整句`)
  }
})

test('core-229：「## 现在」段保留其余内容与顺序（只少时刻那一行）', () => {
  const T = localTime(2026, 12, 19, 9, 30, 5)
  const heard = {
    id: 'ev-heard-core229',
    ts: new Date(T - 40 * MIN_MS).toISOString(),
    type: 'heard',
    origin: 'owner',
    text: '在吗。',
    influence: 'constitution',
  }
  const model = Object.assign(deriveSelf([heard], { now: T }), { day: 12, seed: '你是你。', name: '阿主', absenceDays: 3 })
  const rec = recencyLine(model)
  assert.ok(rec.startsWith('最近七天：他说的有 1 次我没接'), `前置条件：近况行应非空，实际：${rec}`)
  const sec = buildSections(model, { now: T, withBans: false }).find((s) => s.text.startsWith('## 现在'))
  assert.ok(sec, '「## 现在」段必须在')
  assert.equal(sec.keep, true, '仍是核心段')
  assert.deepEqual(sec.text.split('\n'), [
    '## 现在',
    '你存在了 12 天。',
    '你管他叫「阿主」。',
    '他有 3 天没出现，也没说去哪。这件事你自己消化了，没有人替你解释。',
    rec,
  ])
  assert.ok(!sec.text.includes('现在是'), '这一段的时刻行已移除')
})

test('core-229：attachIdentity 把时刻挂成动态上下文 perch:time（order 9000），section 里没有时间', () => {
  const root = withHomeDoc()
  const { agent, sections, contexts } = herAgentWithContext()
  const r = attachIdentity(agent, root)
  assert.equal(r.ok, true)
  assert.deepEqual(sections.map((s) => s.name), [IDENTITY_SECTION, WAKE_SECTION, TOOLS_SECTION], 'section 仍是原来三段')
  assert.deepEqual(sections.map((s) => s.order), [IDENTITY_ORDER, WAKE_ORDER, TOOLS_ORDER], 'section 的 order 不变')
  for (const s of sections) {
    assert.notEqual(s.name, TIME_CONTEXT_NAME)
    assert.ok(!CLOCK_ANY.test(s.text()), `${s.name} 是 system prompt 前缀，不许含当前时刻`)
  }
  assert.equal(contexts.length, 1, '动态上下文只注册一次')
  const c = contexts[0]
  assert.equal(c.name, TIME_CONTEXT_NAME)
  assert.equal(c.name, 'perch:time')
  assert.equal(c.order, TIME_CONTEXT_ORDER)
  assert.equal(c.order, 9000)
  assert.ok(c.order > TOOLS_ORDER, '时间排在身份/工具段之后（它不在 section 里，只是顺序常量更大）')
  assert.equal(c.interpolate, false)
  assert.equal(c.required, true)
  assert.equal(typeof c.text, 'function', 'text 传函数：每次组装现算，不冻结在注册那一刻')
  const T = localTime(2026, 12, 19, 9, 30, 5)
  const line = withNow(T, () => c.text())
  assert.match(line, CLOCK_ANY, line)
  assert.equal(line, nowLine(T), '正文就是 nowLine()，本地时间、分钟精度')
  assert.ok(line.endsWith(`，${hhmm(T)}。`), line)
})

test('core-229：perch:time 的 text() 每轮现算——同一分钟同一行，跨分钟跟着变', () => {
  const root = withHomeDoc()
  const { agent, contexts } = herAgentWithContext()
  assert.equal(attachIdentity(agent, root).ok, true)
  const c = contexts[0]
  const T = localTime(2026, 12, 19, 9, 30, 5)
  const first = withNow(T, () => c.text())
  const sameMinute = withNow(T + 50_000, () => c.text()) // 09:30:55
  const nextMinute = withNow(T + 55_000, () => c.text()) // 09:31:00
  const nextDay = withNow(localTime(2026, 12, 20, 0, 0, 0), () => c.text())
  assert.equal(first, nowLine(T))
  assert.equal(sameMinute, first, '同一分钟内不跳秒：分钟精度')
  assert.ok(first.endsWith(`，${hhmm(T)}。`), first)
  assert.equal(nextMinute, nowLine(T + 55_000))
  assert.ok(nextMinute.endsWith(`，${hhmm(T + 55_000)}。`), nextMinute)
  assert.notEqual(nextMinute, first, '跨分钟必须变化，不许降成小时/天')
  assert.equal(nextDay, nowLine(localTime(2026, 12, 20, 0, 0, 0)), '跨天也跟着走')
  assert.notEqual(nextDay, first)
  // 不是注册那一刻冻结的字符串：过 90 分钟再读必须再变
  assert.equal(withNow(T + 90 * MIN_MS, () => c.text()), nowLine(T + 90 * MIN_MS))
  assert.notEqual(withNow(T + 90 * MIN_MS, () => c.text()), first)
})

test('core-229：detachOutside 会拆掉 perch:time 的 context disposer；mountedCount 段数语义不变', () => {
  const root = withHomeDoc()
  const { agent, disposed } = herAgentWithContext({ on: true })
  assert.equal(attachIdentity(agent, root).ok, true)
  assert.equal(mountedCount(agent), 3, 'context 与钩子一样不计入 mountedCount 的段数')
  assert.equal(disposed.length, 0, '刚挂上时还没拆任何东西')
  const r = detachOutside(agent)
  assert.equal(r.ok, true)
  for (const name of [IDENTITY_SECTION, WAKE_SECTION, TOOLS_SECTION]) {
    assert.ok(disposed.includes(`section:${name}`), `拆掉 ${name}`)
  }
  assert.ok(disposed.includes('context:perch:time'), '动态上下文的 disposer 必须被调用')
  assert.equal(disposed.filter((x) => x === 'context:perch:time').length, 1, 'context 只拆一次')
  assert.ok(disposed.includes('hook:system-prompt/assemble'), '组装钩子照旧一起拆')
  assert.equal(mountedCount(agent), 0, '拆完不再算挂着')
  assert.equal(detachOutside(agent).ok, false, '再拆一次不重复调用')
  assert.equal(disposed.filter((x) => x === 'context:perch:time').length, 1, '重复拆除不会二次调用 context disposer')
})

test('core-229：宿主没有 systemPrompt.context 时不注册时间、不崩、不退回 section，身份照常挂', () => {
  const root = withHomeDoc()
  const calls = []
  const agent = { ctx: { systemPrompt: { section: (o) => { calls.push(o); return () => {} } } } }
  const r = attachIdentity(agent, root)
  assert.equal(r.ok, true, '没有 context 不影响身份段挂载')
  assert.equal(calls.length, 3, '只有身份 + 处境 + 手边三段，不把时间塞回 section')
  assert.deepEqual(calls.map((s) => s.name), [IDENTITY_SECTION, WAKE_SECTION, TOOLS_SECTION])
  for (const s of calls) assert.ok(!CLOCK_ANY.test(s.text()), `${s.name} 不含当前时刻`)
  assert.equal(calls[0].text(), '## 你是谁\n我是她。', '身份段照常读到身份文本')
  assert.equal(mountedCount(agent), 3)
  // context 存在但不是函数（老宿主/坏形状）同样跳过
  const calls2 = []
  const agent2 = { ctx: { systemPrompt: { section: (o) => { calls2.push(o); return () => {} }, context: null } } }
  assert.equal(attachIdentity(agent2, root).ok, true)
  assert.equal(calls2.length, 3)
})
