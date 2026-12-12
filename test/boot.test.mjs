import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply, name, inject } from '../lib/index.js'
import { readEvents, paths, writeConfig, appendEvent } from '../lib/store.js'
import { normalizeConfig } from '../lib/settings.js'
import { deriveSelf } from '../lib/derive.js'
import { startScheduler, wakeNow, wakeTimeLine, shouldLogSkip } from '../lib/scheduler.js'
import { rememberKnownTools } from '../lib/restrict.js'
import { dateKey } from '../lib/settings.js'
import { writeSelfDoc } from '../lib/selfdoc.js'
import { clearWakeSection, getWakeSection } from '../lib/identity.js'
import { WAKE_TRIGGER } from '../lib/wakeconst.js'
import { logFile, logLine } from '../lib/log.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-boot-'))
  // 2026-10-29：不隔离的话 apply() 里的 noteRoot 会往**真实**的家谱
  // （~/.dsh-perch-homes.json）写临时家。那天全量测试灌进去 20 个
  // Temp\fish-boot-*，之后每次真启动都把最后一条临时家当成「上次的家」，
  // 于是每次启动都记一条假「家换了」，还往她的事件流里写假 meta。
  // 用例自己带一本账，finally 一定还回去（并发跑别的用例时也不串）。
  const oldHomes = process.env.DSH_ROOST_HOMES
  process.env.DSH_ROOST_HOMES = join(root, 'homes.json')
  try {
    return await fn(root)
  } finally {
    if (oldHomes === undefined) delete process.env.DSH_ROOST_HOMES
    else process.env.DSH_ROOST_HOMES = oldHomes
    // Windows 上插件里的定时器/写盘可能在用例结束的瞬间还没收尾，直接 rm 会
    // 撞 ENOTEMPTY（CI 的 windows-latest 就是这么红的）。maxRetries 让 Node 在
    // EBUSY / ENOTEMPTY / EPERM 上线性退避重试，断言本身一条没放松。
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

/** 假宿主：tools / webServer / connection / sessionController / logger 全套 */
function fakeCtx({ allow = true, promptImpl } = {}) {
  const tools = new Map()
  const routes = []
  const prompts = []
  const sessions = new Set()
  const creates = []
  const ctx = {
    tools: { register: (spec) => { tools.set(spec.name, spec); return () => tools.delete(spec.name) } },
    webServer: { register: (r) => { routes.push(r); return () => {} } },
    connection: { requestRejection: () => (allow ? null : { status: 403, message: 'blocked' }) },
    sessionController: {
      async create({ sessionId, cwd }) { creates.push({ sessionId, cwd }); if (sessions.has(sessionId)) throw new Error('exists'); sessions.add(sessionId) },
      async prompt(payload) { prompts.push(payload); if (promptImpl) await promptImpl(payload) },
    },
    logger: { info() {}, warn() {}, error() {} },
    on() {},
    get(key) { return ctx[key] },
  }
  return { ctx, tools, routes, prompts, sessions, creates }
}

/** 等注册生效：apply() 的工具/路由登记不是同步可见的，固定 sleep 在慢机上会偶发不够
 *  （CI 的 ubuntu Node 20 就是这样红的：`Cannot read properties of undefined (reading 'handler')`）。 */
async function waitFor(fn, ms = 5000) {
  const t0 = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - t0 > ms) return v
    await new Promise((r) => setTimeout(r, 10))
  }
}

test('插件元信息：名字与 inject', () => {
  assert.equal(name, 'dsh-perch')
  assert.ok(Array.isArray(inject), 'inject 必须是数组（写成对象会让 sessionController 静默丢失）')
  for (const k of ['sessionController', 'tools', 'webServer', 'connection']) assert.ok(inject.includes(k), `缺 ${k}`)
  // 2026-10-30（m02961）：可选服务不能写进 inject。cordis 的规则是「少一个就整个插件不启动」，
  // 而且不报错——一个只影响一条功能的服务，不该有让插件整个消失的权力。
  assert.ok(!inject.includes('userQuestions'), 'userQuestions 必须运行时探测，不能进 inject')
})

test('首次启动会播种，且只播一次', async () => {
  await withRoot(async (root) => {
    const { ctx } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    let { events } = await readEvents(root)
    const seeds = events.filter((e) => e.type === 'seed')
    assert.equal(seeds.length, 1)
    assert.ok(seeds[0].text.length > 20, '种子文本不能是空壳')
    assert.equal(seeds[0].source, 'system')

    // 再来一次（模拟重启）
    const h2 = apply(fakeCtx().ctx, { root })
    await new Promise((r) => setTimeout(r, 120))
    ;({ events } = await readEvents(root))
    assert.equal(events.filter((e) => e.type === 'seed').length, 1, '重启不能重复播种')

    h.dispose?.(); h2.dispose?.()
  })
})

test('注册了 growth_commit 与观测台路由', async () => {
  await withRoot(async (root) => {
    const { ctx, tools, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    assert.ok(await waitFor(() => tools.has('growth_commit')))
    const paths_ = routes.map((r) => r.path)
    assert.ok(paths_.includes('/dsh-perch'), '首页要注册')
    assert.ok(paths_.includes('/dsh-perch/state'))
    assert.ok(paths_.includes('/dsh-perch/config'))
    h.dispose?.()
  })
})

test('信任栅栏 fail-closed：connection 拒绝时 403', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx({ allow: false })
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/state'))
    const res = fakeRes()
    await route.handler({ url: '/dsh-perch/state', method: 'GET' }, res)
    assert.equal(res.code, 403)

    h.dispose?.()
  })
})

test('观测台 /state 不泄露 needs 数值', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/state'))
    const res = fakeRes()
    await route.handler({ url: '/dsh-perch/state', method: 'GET' }, res)
    assert.equal(res.code, 200)
    const dumped = res.body.toLowerCase()
    for (const leak of ['autonomy', 'competence', 'relatedness', 'needs', 'affinity']) {
      assert.ok(!dumped.includes(leak), `观测台不应返回 ${leak}`)
    }
    // 块 B-2：旧 stageName 不再出接口；新字段只读给出。
    assert.equal('stageName' in res.json, false)
    assert.ok(Array.isArray(res.json.边界))
    assert.equal(typeof res.json.她对自己的说法, 'string')

    h.dispose?.()
  })
})

test('/state 与 /memory 报出四个新字段（块 B-2，判断表不再出接口）', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    await appendEvent({ type: 'utterance', source: 'tool', text: '它是在看我。' }, {}, root)

    const stateRoute = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/state'))
    const sres = fakeRes()
    await stateRoute.handler({ url: '/dsh-perch/state', method: 'GET' }, sres)
    assert.equal(sres.code, 200)
    assert.equal(typeof sres.json.她对自己的说法, 'string')
    assert.ok(Array.isArray(sres.json.边界))
    assert.equal(typeof sres.json.情绪状态, 'string')
    assert.ok(Array.isArray(sres.json.手上的东西))
    // 旧判断表字段不再出接口
    assert.equal('tension' in sres.json, false)
    assert.equal('solidCount' in sres.json, false)
    assert.equal('beliefCount' in sres.json, false)

    const memRoute = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/memory'))
    const mres = fakeRes()
    await memRoute.handler({ url: '/dsh-perch/memory', method: 'GET' }, mres)
    assert.equal(mres.code, 200)
    assert.equal(typeof mres.json.sections.selfStatement, 'number')
    assert.equal(typeof mres.json.sections.boundaries, 'number')
    assert.equal(typeof mres.json.sections.mood, 'string')
    assert.equal(typeof mres.json.sections.held, 'number')
    assert.equal('tensions' in mres.json.sections, false)
    assert.equal('beliefsShown' in mres.json.sections, false)

    h.dispose?.()
  })
})

test('记忆面板：页面认 text/html，数据分页只读，不带 Accept 仍走栅栏', async () => {
  await withRoot(async (root) => {
    // allow=false 模拟没登录的浏览器：除了明确放行的，所有 /dsh-perch/* 都该 403。
    const { ctx, routes } = fakeCtx({ allow: false })
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const pageRoute = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/memory'))
    const page = fakeRes()
    await pageRoute.handler({ url: '/dsh-perch/memory', method: 'GET', headers: { accept: 'text/html,application/xhtml+xml' } }, page)
    assert.equal(page.code, 200, '地址栏直接打开要给整页，不能 403')
    assert.match(page.body, /<title>记忆 · dsh-perch<\/title>/)
    assert.match(page.body, /\/dsh-perch\/memory-panel/, '页面要自己取分页数据')
    assert.doesNotMatch(page.body, /<canvas|buildModel/, '只读面板不画 3D')
    assert.match(page.body, /读不到记忆/, '断网/空数据要有空态，不能白屏')
    assert.ok(!/(?:src|href)\s*=\s*["']https?:/i.test(page.body), '页面不引外部脚本/样式，断网也要能开')

    // 面板数据接口：同源只读 JSON，分页给摘要；只认 GET。
    const panelRoute = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/memory-panel'))
    const panel = fakeRes()
    await panelRoute.handler({ url: '/dsh-perch/memory-panel?page=0&size=10', method: 'GET' }, panel)
    assert.equal(panel.code, 200, '同源只读数据不设栅栏')
    assert.equal(panel.json.ok, true)
    assert.equal(panel.json.page, 0)
    assert.equal(panel.json.size, 10)
    assert.ok(Array.isArray(panel.json.items))
    assert.equal(panel.json.total, 0, '空账本分页 total 是 0')
    const denied = fakeRes()
    await panelRoute.handler({ url: '/dsh-perch/memory-panel', method: 'POST' }, denied)
    assert.equal(denied.code, 405, '面板接口没有写入口')

    const json = fakeRes()
    await pageRoute.handler({ url: '/dsh-perch/memory', method: 'GET' }, json)
    assert.equal(json.code, 403, '页面里的 JSON 老路径仍要过信任栅栏')

    const apiRoute = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/api/memory'))
    const api = fakeRes()
    await apiRoute.handler({ url: '/dsh-perch/api/memory', method: 'GET' }, api)
    assert.equal(api.code, 200, '同源只读数据不设栅栏')
    assert.equal(api.json.ok, true)
    assert.ok(Array.isArray(api.json.nodes))
    assert.ok(Array.isArray(api.json.edges))

    h.dispose?.()
  })
})

test('图谱 v2：旧句带 status/mentions，被推翻单独成边，计数一致', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const oldEv = await appendEvent({
      type: 'utterance', source: 'tool', text: '我喜欢热闹，屋里多一点声音。',
    }, {}, root)
    const newEv = await appendEvent({
      type: 'revise', source: 'tool', text: '其实我更喜欢安静。',
      refs: [oldEv.id], verdict: 'refuted', confidence: 0.8,
    }, {}, root)

    const apiRoute = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/api/memory'))
    const api = fakeRes()
    await apiRoute.handler({ url: '/dsh-perch/api/memory', method: 'GET' }, api)
    assert.equal(api.code, 200)
    assert.equal(api.json.ok, true)
    assert.equal(api.json.stats.refuted, 1)
    assert.equal(api.json.stats.refined, 0)

    const oldNode = api.json.nodes.find((n) => n.id === oldEv.id)
    assert.ok(oldNode, '被推翻的旧句也要在图里，不能只留还在生效的')
    assert.equal(oldNode.status, 'refuted')
    assert.equal(oldNode.supersededBy, newEv.id, '旧句要带上去哪一句的指针')
    assert.equal(oldNode.mentions, 0)

    const newNode = api.json.nodes.find((n) => n.id === newEv.id)
    assert.ok(newNode, '改口后的新句要还在')
    assert.equal(newNode.status, 'active')
    assert.ok(newNode.mentions >= 1)

    const refuted = api.json.edges.filter((e) => e.kind === 'refuted')
    assert.equal(refuted.length, 1, '被推翻要单独一类边，不能再混进 hard')
    assert.equal(refuted[0].s, oldEv.id)
    assert.equal(refuted[0].t, newEv.id)
    assert.ok(!api.json.edges.some((e) => e.kind === 'hard'), '旧 hard 边已经退役')
    assert.ok(api.json.nodes.every((n) => ['active', 'refined', 'refuted'].includes(n.status)))
    assert.ok(api.json.nodes.every((n) => Number.isInteger(n.mentions) && n.mentions >= 0))

    h.dispose?.()
  })
})

test('图谱 v2：refined 旧句连出改口边，节点带 supersededBy', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const oldEv = await appendEvent({
      type: 'utterance', source: 'tool', text: '我不喜欢猫。',
    }, {}, root)
    const newEv = await appendEvent({
      type: 'revise', source: 'tool', text: '猫挺可爱的。',
      refs: [oldEv.id], verdict: 'refined', confidence: 0.8,
    }, {}, root)

    const apiRoute = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/api/memory'))
    const api = fakeRes()
    await apiRoute.handler({ url: '/dsh-perch/api/memory', method: 'GET' }, api)
    assert.equal(api.code, 200)
    assert.equal(api.json.ok, true)

    const oldNode = api.json.nodes.find((n) => n.id === oldEv.id)
    const newNode = api.json.nodes.find((n) => n.id === newEv.id)
    assert.equal(oldNode.status, 'refined')
    assert.equal(oldNode.supersededBy, newEv.id)
    assert.equal(newNode.status, 'active')
    assert.equal(api.json.stats.refined, 1, '改口数读 derive 的 facts.revises')

    const revise = api.json.edges.filter((e) => e.kind === 'revise')
    assert.equal(revise.length, 1, '改口要单独一类边')
    assert.equal(revise[0].s, oldEv.id, '边从旧句指向新句')
    assert.equal(revise[0].t, newEv.id)

    h.dispose?.()
  })
})

test('config POST 白名单挡住指向她本人的键', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/config'))
    const bad = fakeRes()
    await route.handler(reqWithBody('POST', JSON.stringify({ personality: { clingy: 0.9 } })), bad)
    assert.equal(bad.code, 400, '改人格的键必须被拒')

    const good = fakeRes()
    await route.handler(reqWithBody('POST', JSON.stringify({ daily: { questions: 3 } })), good)
    assert.equal(good.code, 200)
    assert.equal(good.json.config.daily.questions, 3)

    // 客户端（settings.section）会提交的两项环境配置，必须都能过
    const env = fakeRes()
    await route.handler(reqWithBody('POST', JSON.stringify({
      absenceAfterDays: 4,
      wakesPerDay: 2,
      diary: { visible: true, enabled: true },
      avoid: { keywords: ['恐怖', '血腥', '新的一个'] },
    })), env)
    assert.equal(env.code, 200, `环境配置必须能保存：${env.body}`)
    assert.equal(env.json.config.absenceAfterDays, 4)
    assert.equal(env.json.config.wakesPerDay, 2)
    assert.equal(env.json.config.diary.visible, true)
    assert.deepEqual(env.json.config.avoid.keywords, ['恐怖', '血腥', '新的一个'])

    h.dispose?.()
  })
})

test('请求体里的中文即使被 TCP 切断也要完整还原（跨 chunk 的多字节）', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/config'))

    // 真机病史（2026-10-23）：她回「传过来的字是碎的，我认不出」。
    // 根因是 readBody 用 `data += chunk`，Buffer 隐式 toString 按 latin1 逐字节拆中文
    // → 送进去的是 \ufffd 一串替换符。这条测试就是钉死它：切点故意落在汉字中间。
    const payload = JSON.stringify({ avoid: { keywords: ['恐怖片', '血腥'] } })
    const bytes = Buffer.from(payload, 'utf8')
    const parts = []
    for (let i = 0; i < bytes.length; i += 4) parts.push(bytes.subarray(i, i + 4))

    const res = fakeRes()
    await route.handler({
      method: 'POST',
      url: '/dsh-perch/config',
      on(ev, cb) {
        if (ev === 'data') for (const p of parts) cb(p)
        if (ev === 'end') cb()
        return this
      },
      destroy() {},
    }, res)

    assert.equal(res.code, 200, `中文配置必须能存：${res.body}`)
    assert.deepEqual(res.json.config.avoid.keywords, ['恐怖片', '血腥'])
    assert.ok(!res.body.includes('\uFFFD'), '响应里不该出现替换符（说明解码坏了）')

    h.dispose?.()
  })
})

test('/dsh-perch 根路径只给一句「搬走了」，不再吐单页观测台', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch'))
    const res = fakeRes()
    await route.handler({ url: '/dsh-perch', method: 'GET' }, res)
    assert.equal(res.code, 200)
    assert.ok(res.body.includes('设置'), '要告诉人去设置里看')
    assert.ok(!res.body.includes('现在叫醒她'), '旧页面不该还在（它打不开，留着就是死代码）')

    h.dispose?.()
  })
})

test('日记默认不可见：只给日期，不给正文', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({}), root)
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    // 手工放一篇日记
    const { writeDaily } = await import('../lib/store.js')
    await writeDaily('diaryDir', '2026-10-20', '今天没人来。', root)

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/diary'))
    const res = fakeRes()
    await route.handler({ url: '/dsh-perch/diary', method: 'GET' }, res)
    assert.equal(res.json.visible, false)
    assert.deepEqual(res.json.lockedDates, ['2026-10-20'])
    assert.ok(!JSON.stringify(res.json).includes('今天没人来'), '不可见时正文绝不能出现在响应里')

    h.dispose?.()
  })
})

test('日记可见时一天一页：默认只给最新一天，?day= 取指定那天', async () => {
  // 2026-10-26（用户 m01201）：日记攒到几十天之后，一次全发给前端既慢又没法看。
  // 现在 /diary 只给「日期目录 + 最新一天」，翻页按 day 单独取。
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ diary: { enabled: true, visible: true } }), root)
    const { ctx, routes } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const { writeDaily } = await import('../lib/store.js')
    await writeDaily('diaryDir', '2026-10-19', '前一天写的。', root)
    await writeDaily('diaryDir', '2026-10-20', '今天没人来。', root)

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/diary'))

    // 默认：日期全给（新在前），正文只给最新一天
    const r1 = fakeRes()
    await route.handler({ url: '/dsh-perch/diary', method: 'GET' }, r1)
    assert.deepEqual(r1.json.dates, ['2026-10-20', '2026-10-19'])
    assert.equal(r1.json.items.length, 1, '默认只带一天正文')
    assert.equal(r1.json.items[0].date, '2026-10-20')
    assert.ok(String(r1.json.items[0].text).includes('今天没人来'))

    // 指定更早一天：只回那一天，页里不能混进别的日子
    const r2 = fakeRes()
    await route.handler({ url: '/dsh-perch/diary?day=2026-10-19', method: 'GET' }, r2)
    assert.equal(r2.code, 200)
    assert.equal(r2.json.date, '2026-10-19')
    assert.ok(String(r2.json.text).includes('前一天写的'))
    assert.ok(!String(r2.json.text).includes('今天没人来'), '一页只放一天')

    // 那天没有（或日期不是 YYYY-MM-DD）：404 带说明
    const r3 = fakeRes()
    await route.handler({ url: '/dsh-perch/diary?day=2026-01-01', method: 'GET' }, r3)
    assert.equal(r3.code, 404)

    h.dispose?.()
  })
})

test('dispose 之后不再有后台活动（定时器真的停了）', async () => {
  await withRoot(async (root) => {
    const { ctx } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))
    h.dispose?.()

    const before = (await readEvents(root)).events.length
    await new Promise((r) => setTimeout(r, 200))
    const after = (await readEvents(root)).events.length
    assert.equal(after, before)
  })
})

test('scheduler.tick 在时间窗外不唤醒', async () => {
  await withRoot(async (root) => {
    // 窗口设成一个必然不含"现在"的区间（当前分钟往后推 3 小时开，1 分钟后关）
    const now = new Date()
    const h1 = (now.getHours() + 3) % 24
    await writeConfig(normalizeConfig({ window: [`${String(h1).padStart(2, '0')}:00`, `${String((h1 + 1) % 24).padStart(2, '0')}:00`] }), root)

    const { ctx, prompts } = fakeCtx()
    const s = startScheduler(ctx, { root, log: () => {} })
    await s.tick()
    assert.equal(prompts.length, 0, '时间窗外不该唤醒')
    s.dispose()
  })
})

// 回归（2026-10-23 用户报「她会话里有一大块隐藏提示词」→ 2026-10-25 晚再次报
// 「自动刷 B 站把她推醒了，对话框里又出现提示词」）：
// 唤醒会作为一条 user message 留在她的会话里，用户点开就看得见。
// 宿主没有「模型看得见、用户看不见」的通道（asar 已核实），所以正文不再进对话——
// 它走 system prompt 的 `perch:wake` 动态段；对话里只留一句极短的触发语。
test('唤醒消息只剩一句触发语，处境走 system prompt 段不进对话', async () => {
  await withRoot(async (root) => {
    // 关掉刷站，这两条测试才不会去打真接口（慢且不确定）。
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    const { ctx, prompts } = fakeCtx()
    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(prompts.length, 1)
    const text = prompts[0].content[0].text

    // 对话里只剩一句：不许再出现处境、身份、禁令、工具手册
    assert.equal(text, WAKE_TRIGGER, `对话里只该剩触发语，现在是：${text.slice(0, 80)}`)
    // 2026-10-26（用户 m00507）：原来是「……」，她当成用户发来的一句话去猜，
    // 侧栏标题还被生成成「Error」。现在触发语是括号旁白，且必须**不是**省略号。
    assert.ok(!text.includes('……'), '不能再拿省略号当触发语')
    assert.ok(!text.includes('## 你是谁'), '身份段不该出现在会话消息里')
    assert.ok(!text.includes('## 不能做的'), '禁令段不该出现在会话消息里')
    assert.ok(!text.includes('撒娇'), '禁令正文不该出现在会话消息里')
    assert.ok(!text.includes('autonomy'), '不能泄露字段名')
    assert.ok(!text.includes('第 1 天'), '处境正文不该再进对话')

    // 处境必须还在——只是换了通道（system prompt 段，见 attachIdentity）
    const wake = getWakeSection()
    assert.ok(wake.length > 0, '这次唤醒的处境不能为空')
    assert.ok(wake.includes('第 1 天') || wake.includes('醒'), '处境正文要在 wake 段里')
    assert.ok(wake.length < 1200, `处境段过长：${wake.length} 字`)
    // 2026-10-27 用户反馈：她第一次醒来时自己猜「大概不是我的时段」，还以为是权限问题。
    // 手动叫醒必须把「现在几点、是谁让醒的」说清楚，不让她猜。
    // #11（2026-12-02）：从只有 HH:MM 改成完整日期时刻，隔夜醒来也分得清哪天。
    assert.match(
      wake,
      /现在是 \d{4}年\d{1,2}月\d{1,2}日，周[日一二三四五六]，\d{2}:\d{2}/,
      '唤醒段要给出当前日期时刻',
    )
    assert.match(wake, /有人刚按了叫醒/, '手动唤醒要说清是谁让醒的')

    // 身份必须还在落盘副本里（真通道是 systemPrompt 段，见 test/identity.test.mjs）
    await writeSelfDoc(root)
    const doc = await readFile(join(paths(root).root, 'home', '她的身份.md'), 'utf8')
    assert.ok(doc.includes('## 你是谁'))
    assert.ok(doc.includes('撒娇'), 'N1 禁令要在身份文档里')
    assert.ok(doc.includes('好感度'), 'N2 禁令要在身份文档里')
    assert.ok(doc.includes('growth_commit'), '工具说明要在身份文档里')
  })
})

// 回归：手动唤醒的 dateKey 必须是纯日期。
// 以前写成 `${dk}-manual`，这个后缀会一路跟着进 browse 记账、日记文件名、
// 报告文件名和会话 id；报告按 `2026-10-23` 去查，记账却写在
// `2026-10-23-manual` 里 → 报告"看了什么"永远显示"今天没看"。
// 区分手动只允许体现在 sessionId 上。
test('回归：手动唤醒的 dateKey 是纯日期，不污染 browse/日记/报告', async () => {
  await withRoot(async (root) => {
    // 关掉 browse：这条测的是 dateKey 与 session id，不该真去打 B 站接口
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    const { ctx, sessions } = fakeCtx()
    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, true, JSON.stringify(r))
    const dk = dateKey()

    // 会话 id 允许带 -manual（那正是"这是一次手动唤醒"的标记，也是避开
    // 「同一天复用 id → create 抛已存在 → cwd 不更新」的办法），但它必须以
    // 纯日期开头，不能把后缀混进日期本身。
    for (const id of sessions) {
      assert.ok(id.startsWith(`fish-wake-${dk}`), `会话 id 应以纯日期开头：${id}`)
    }

    // 真正的防线在落盘产物上：记账的日期键必须是纯日期。
    const { events } = await readEvents(root)
    const browse = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('browse:'))
    for (const e of browse) {
      const key = String(e.text).slice('browse:'.length).split(' ')[0]
      assert.equal(key, dk, `browse 记账键必须等于纯日期，实际是 ${key}`)
    }
    const wakeMeta = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('wake:'))
    for (const e of wakeMeta) {
      const key = String(e.text).slice('wake:'.length).split(' ')[0]
      assert.equal(key, dk, `wake 记账键必须等于纯日期，实际是 ${key}`)
    }
  })
})

// 2026-10-31（用户 m02943 / m03076）：手动点叫醒，卡池空了也得醒。
// 原来手动这条路只把当天 counts 清零，模板冷却和 cond 一样要过；stage 1 五张卡
// 一旦都出不来，点多少次都回「没有满足条件的事件模板（今天不打扰）」——
// 人按了铃，里面说「今天没什么事」。
test('手动唤醒：卡池空也照醒，给一句「今天没有待办」而不是拒绝', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    // 把 stage 1 五张卡全部按「出过 / 冷却中」处理，absence_probe 的 cond 在空历史下不成立，
    // 于是 pick() 的候选池确实为空（这就是线上遇到的「今天不打扰」）。
    await appendEvent(
      { type: 'meta', text: 'fired:why_here,first_bet,name_offer,test_first,absence_probe' },
      { day: 1, stage: 1, source: 'system' },
      root,
    )
    const { ctx, prompts } = fakeCtx()
    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, true, `卡池空时手动唤醒不该再被挡：${JSON.stringify(r)}`)
    assert.equal(r.template, 'manual-idle')
    assert.equal(prompts.length, 1, '照醒就得真的叫一次')
    // 不派活：她拿到的处境里要说清「今天没有待办」，不是一张要做事的卡
    const wake = getWakeSection()
    assert.match(wake, /现在没有待办/, '卡池空时要明说今天没有待办')
    assert.match(wake, /想做什么就做什么/, '要说清这一轮归她自己，不派活')

    // 记账：wake: 记的是 manual-idle，绝不能顶着某张真卡的 id 去占它的冷却
    const { events } = await readEvents(root)
    const dk = dateKey()
    const wakeMeta = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('wake:'))
    assert.equal(wakeMeta.length, 1)
    assert.equal(String(wakeMeta[0].text), `wake:${dk} manual-idle`)
    const firedAfter = events
      .filter((e) => e.type === 'meta' && String(e.text).startsWith('fired:'))
      .flatMap((e) => String(e.text).slice(6).split(',').map((s) => s.trim()))
      .filter(Boolean)
    assert.ok(firedAfter.includes('manual-idle'))
    for (const id of ['why_here', 'first_bet', 'name_offer', 'test_first', 'absence_probe']) {
      assert.equal(firedAfter.filter((x) => x === id).length, 1, `${id} 只该有原来那一次，不能被手动唤醒再记一遍`)
    }
    assert.ok(!wakeMeta.some((e) => /^wake:\S+ (why_here|first_bet|name_offer|test_first|absence_probe)$/.test(String(e.text))), '不能冒充某张真卡')
  })
})

// 配额是「今天该不该自己醒」，手动不该突破——卡池空照醒，但当天次数用满仍然拦。
test('手动唤醒：当天次数已经用满，仍然拒绝（配额不因手动而放开）', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ browse: { enabled: false }, daily: { events: 0 } }), root)
    const { ctx, prompts } = fakeCtx()
    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, false, JSON.stringify(r))
    assert.match(String(r.why), /今日事件已满/, `拒绝理由要说配额，不是说没卡：${r.why}`)
    assert.equal(prompts.length, 0)
  })
})

test('她的会话 cwd 是她自己的空房间，不是状态库根目录', async () => {
  await withRoot(async (root) => {
    // 同上：测 cwd，不需要联网
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    const { ctx, creates } = fakeCtx()
    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(creates.length, 1)
    const { cwd } = creates[0]
    assert.equal(cwd, paths(root).herDir, 'cwd 必须指向 herDir')
    assert.notEqual(cwd, root, 'cwd 不能就是状态库根——否则她 cat 一下就读到全部历史')
    // 真建出来了，不是个虚假路径
    const st = await stat(cwd)
    assert.ok(st.isDirectory())
    // 房间里没有事件流与配置
    const inRoom = await readdir(cwd)
    assert.ok(!inRoom.includes('events.jsonl'))
    assert.ok(!inRoom.includes('config.json'))
  })
})

// 回归（2026-10-26 用户 m00507「叫醒之后，对话到了未分组」）：
// 手动唤醒原来每次都伪造一个 `fish-wake-<日期>-manual-<ts>` 当会话 id，
// 宿主不认识它 → 按 cwd 新建一条 → 那条会话不在任何工作区的 sessionIds 里，
// 侧栏只能把它丢进「未分组」，用户在「她的家」里根本看不见。
// 现在只要有屋子，就落在屋子那条会话里，会话自然还在工作区名下。
test('手动唤醒落在屋子会话里，不再另造一条（否则会掉进「未分组」）', async () => {
  await withRoot(async (root) => {
    // 关掉刷站：这条测的是会话归属，不该去打真接口
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    const { ctx, prompts, creates } = fakeCtx()
    const WS = 'ws-home'
    const SID = 'session-home-1'
    const ws = { sessionIds: [SID] }
    ctx.workspaceRegistry = {
      get: (id) => (id === WS ? ws : undefined),
      list: () => [ws],
      archivedSessionIds: [],
    }
    await writeFile(
      join(paths(root).root, 'home.json'),
      // 2026-11-07 真机：home.json 的 preset 现在跟配置里那套（standard）一致才算
      // 「同一条屋子会话」；空字符串会被当成旧档、另建一条（见 home.test.mjs 的
      // 「组合变了就另建一条会话」），所以这里的 fixture 要写明实际用的组合。
      JSON.stringify({ wsId: WS, sessionId: SID, title: '跟她说话', preset: 'standard' }),
      'utf8',
    )

    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(r.sessionId, SID, '手动唤醒没有走屋子会话')
    assert.equal(prompts.length, 1)
    assert.equal(prompts[0].sessionId, SID, '唤醒消息发进了别的会话')
    // 不许再顺手造一条新会话（那条就是会掉进未分组的东西）
    for (const c of creates) {
      assert.notEqual(c.sessionId, undefined)
      assert.ok(!String(c.sessionId).startsWith('fish-wake-'), `不该再伪造 wake 会话：${c.sessionId}`)
    }
  })
})

// 反向：屋里那条会话被删/被归档了，就当没屋子，退回独立会话 —— 但要想办法
// 让人知道（log 里有话），不能默默再制造一条未分组垃圾。
test('屋子会话没了：退回独立会话，并且把原因说出来', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    const { ctx, prompts } = fakeCtx()
    const WS = 'ws-home'
    const logs = []
    ctx.workspaceRegistry = {
      get: (id) => (id === WS ? { sessionIds: ['session-gone'] } : undefined),
      list: () => [{ sessionIds: ['session-gone'] }],
      archivedSessionIds: [],
    }
    // home.json 指向一条早已不在工作区里的会话
    await writeFile(
      join(paths(root).root, 'home.json'),
      JSON.stringify({ wsId: WS, sessionId: 'session-old', title: '跟她说话', preset: '' }),
      'utf8',
    )

    const r = await wakeNow(ctx, { root, log: (m) => logs.push(String(m)) })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.ok(String(r.sessionId).startsWith('fish-wake-'), '没有屋子时才该用独立会话 id')
    assert.equal(prompts.length, 1)
    assert.ok(logs.some((m) => m.includes('未分组')), `退回独立会话必须写明后果，实际日志：${JSON.stringify(logs)}`)
  })
})

test('整条链路：她说一句 → 判断原料 +1 → stage 仍按里程碑计数（不跳级）', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ stageSpanDays: 30 }), root)
    const { ctx, tools } = fakeCtx()
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const tool = await waitFor(() => tools.get('growth_commit'))
    await tool.execute({ type: 'utterance', text: '我不太确定自己喜不喜欢安静。', confidence: 0.3 })

    const { events } = await readEvents(root)
    const m = deriveSelf(events, { stageSpanDays: 30 })
    assert.equal(m.ranked.length, 1)
    assert.equal(m.stage, 0, '只有一句普通的话，没有里程碑')
    assert.equal(m.stage, m.里程碑)
    assert.equal(m.stageGate, undefined, '旧阶段门字段已删')

    h.dispose?.()
  })
})

function fakeRes() {
  const res = {
    code: 200,
    body: '',
    headers: {},
    writableEnded: false,
    writeHead(code, headers) { res.code = code; Object.assign(res.headers, headers || {}); return res },
    end(chunk) { if (chunk) res.body += String(chunk); res.writableEnded = true; return res },
    get json() { try { return JSON.parse(res.body) } catch { return null } },
  }
  return res
}

function reqWithBody(method, body) {
  const chunks = [Buffer.from(body, 'utf8')]
  return {
    method,
    url: '/dsh-perch/config',
    on(ev, cb) {
      if (ev === 'data') for (const c of chunks) cb(c)
      if (ev === 'end') cb()
      return this
    },
    destroy() {},
  }
}

test('工具面白名单：拼错的名字不许保存，合法名字按全角逗号/空格存成数组', async () => {
  await withRoot(async (root) => {
    const { ctx, routes } = fakeCtx()
    // 真机上这份快照在 agent/created 时从她的全局视角取到；测试里直接塞
    rememberKnownTools(['web_search', 'read_image', 'skill'])
    const h = apply(ctx, { root })
    await new Promise((r) => setTimeout(r, 120))

    const route = await waitFor(() => routes.find((r) => r.path === '/dsh-perch/config'))

    // 拼错一个字母：形状合法、名单里没有 —— 存进去就会让整条收窄失效，必须 400。
    // 带 strictTools：这条路是「用户刚敲完字点的保存」，坏名字要当场拦。
    // 不带它的（页面自动保存整表回传旧名单）走另一条：丢掉坏名字照存，见 p5.test.mjs。
    const typo = fakeRes()
    await route.handler(reqWithBody('POST', JSON.stringify({ tools: { restrict: true, allow: ['web_serch'] }, strictTools: true })), typo)
    assert.equal(typo.code, 400, '拼错的名字必须被拒')
    assert.ok(typo.body.includes('web_serch'), '要说出是哪个名字不对')

    // 合法名字：全角逗号也认，落盘是干净的数组
    const okRes = fakeRes()
    await route.handler(reqWithBody('POST', JSON.stringify({ tools: { restrict: true, allow: ['skill，read_image'] } })), okRes)
    assert.equal(okRes.code, 200, okRes.body)
    assert.deepEqual(okRes.json.config.tools.allow, ['skill', 'read_image'])

    // /tools 把名字给界面（只给名字，不给定义）
    const toolsRoute = routes.find((r) => r.path === '/dsh-perch/tools')
    const listRes = fakeRes()
    await toolsRoute.handler({ url: '/dsh-perch/tools', method: 'GET' }, listRes)
    assert.equal(listRes.code, 200)
    assert.equal(listRes.json.ok, true)
    assert.deepEqual(listRes.json.known, ['read_image', 'skill', 'web_search'])

    h.dispose?.()
  })
})

// 2026-10-27 用户反馈（m00974）：她第一次醒来时自己猜「大概不是我的时段」，
// 用户还以为是自己没给权限。叫醒先把「几点、谁让醒」说清楚，别留给她猜。
test('叫醒的时间行：手动的说清谁按的，定时的说清是她自己醒的', () => {
  const at = (h, m) => new Date(2026, 9, 27, h, m)
  assert.equal(
    wakeTimeLine(at(16, 6), { manual: true, insideWindow: false }),
    '现在是 16:06。有人刚按了叫醒——这个点不在你平时的时段，是有人要你现在醒。',
  )
  assert.equal(
    wakeTimeLine(at(20, 43), { manual: true, insideWindow: true }),
    '现在是 20:43。有人刚按了叫醒，要你现在醒。',
  )
  assert.equal(
    wakeTimeLine(at(20, 43), { manual: false }),
    '现在是 20:43，这一次是你自己醒的。',
  )
})

// #11（2026-12-02）：wake 段已经把完整日期时刻放在最前面，缘由行不该再报一次钟。
test('wakeTimeLine 可以只留缘由，不重复时钟', () => {
  const at = new Date(2026, 11, 2, 21, 5)
  assert.equal(
    wakeTimeLine(at, { manual: true, insideWindow: true, withTime: false }),
    '有人刚按了叫醒，要你现在醒。',
  )
  assert.equal(wakeTimeLine(at, { manual: false, withTime: false }), '这一次是你自己醒的。')
  assert.equal(
    wakeTimeLine(at, { manual: true, insideWindow: false, withTime: false }),
    '有人刚按了叫醒——这个点不在你平时的时段，是有人要你现在醒。',
  )
  // 默认行为不变：其余调用点仍拿得到带钟的那句。
  assert.match(wakeTimeLine(at, { manual: false }), /^现在是 21:05，/)
})

// #11：唤醒正文最前面是完整日期时刻（nowLine 口径），且整段只报一次时间。
test('唤醒正文先给日期时刻再给缘由，时间只出现一次', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    const { ctx } = fakeCtx()
    clearWakeSection()
    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, true, JSON.stringify(r))
    const wake = getWakeSection()
    // wake 段最前还有一句「括号里那句不是用户说的」的例行说明；时刻在它之后、缘由之前。
    const clockAt = wake.search(/现在是 \d{4}年\d{1,2}月\d{1,2}日，周[日一二三四五六]，\d{2}:\d{2}。/)
    assert.ok(clockAt >= 0, '唤醒段要给出完整日期时刻')
    assert.ok(wake.indexOf('有人刚按了叫醒') > clockAt, '先给时刻，再给这一次为什么醒')
    assert.match(wake, /有人刚按了叫醒/)
    assert.equal((wake.match(/现在是 /g) || []).length, 1, '同一时刻只说一遍，不刷屏')
  })
})

// 回归（2026-10-28 用户发来的运行日志）：22:15→23:00 每分钟一条
// `skip 今日主动唤醒已满(1/1)`，几十行同样的字把日志刷满，
// 真正的报错（工具有没有注册上）反而被埋掉。配额当天固定，原因没变就别重述。
test('调度器 skip 日志：同一小时同一原因只记一条，换小时或换原因才再记', () => {
  const at = (h, m = 0) => new Date(2026, 9, 28, h, m).getTime()
  const why = '今日主动唤醒已满(1/1)'

  // 第一次：要记
  const first = shouldLogSkip('', '2026-10-28', at(22, 15), why)
  assert.match(first, /^2026-10-28T22\|/)
  assert.ok(first.includes(why))

  // 同一小时、同一原因：返回空字符串 = 不该写
  assert.equal(shouldLogSkip(first, '2026-10-28', at(22, 16), why), '')
  assert.equal(shouldLogSkip(first, '2026-10-28', at(22, 59), why), '')

  // 换成下一个小时：再记一条
  const nextHour = shouldLogSkip(first, '2026-10-28', at(23, 0), why)
  assert.match(nextHour, /^2026-10-28T23\|/)

  // 同一小时但原因变了（配额类型不同）：也要记
  const otherWhy = shouldLogSkip(first, '2026-10-28', at(22, 30), '今日事件已满(1/1)')
  assert.match(otherWhy, /今日事件已满/)

  // 跨到第二天同一钟点：日期变了，照样记
  const nextDay = shouldLogSkip('2026-10-28T22|' + why, '2026-10-29', at(22, 5), why)
  assert.match(nextDay, /^2026-10-29T22\|/)
})

// 0.7.4（用户 m00659 C）：手动叫醒也要认「她不在家」。
// tick() 早就有这道闸门，理由写在调度器里：两条会话并行会互相踩 events.jsonl，
// 还会在侧栏里凭空多出一条「家里醒了」的对话。手动 /wake 以前绕过去了。
test('解禁申请真的会落盘（不再被 source 误判成她写的）', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ browse: { enabled: false } }), root)
    // seed 往前放 20 天，growthDay 才会越过「证据最后一天 + 1~3 天」的到期日
    const seedTs = new Date(Date.now() - 20 * 86400000).toISOString()
    await appendEvent({ type: 'seed', ts: seedTs, text: '开局' }, { day: 1, stage: 1, source: 'system' }, root)
    const ev = (body, day) => appendEvent(body, { day, stage: 1, source: 'tool' }, root)
    // revise 必须带 refs（0.5.8 起还会校验 id 真在事件流里），所以先拿原话的 id
    const said = await ev({ type: 'utterance', text: '我错了，那个说法不对' }, 3)
    await ev({ type: 'revise', text: '改成这样说', verdict: 'refined', refs: [said.id] }, 4)
    await ev({ type: 'revise', text: '再改一次', verdict: 'refined', refs: [said.id] }, 5)
    await ev({ type: 'refusal', text: '不要' }, 6)
    await ev({ type: 'refusal', text: '我不想' }, 7)
    await ev({ type: 'narration', text: '我没想清楚' }, 8)

    const { ctx } = fakeCtx()
    const r = await wakeNow(ctx, { root })
    assert.equal(r.ok, true, JSON.stringify(r))

    const { events } = await readEvents(root)
    const offers = events.filter((e) => e.type === 'grant_offer')
    assert.equal(offers.length, 1, '证据够了就必须真的写下一条申请，而不是只在日志里报错')
    const o = offers[0]
    assert.equal(o.source, 'system', '这条是系统替她出的卡，source 必须是 system')
    assert.equal(o.grant?.rule, 'learn-affection')
    assert.ok(String(o.text).includes('我想试试'), `申请正文不对：${o.text}`)
    // 落了盘才可能被 pendingOffer 看见——否则第二天又出一张，还会盖住用户没处理的卡
    assert.ok(await readFile(paths(root).events, 'utf8').then((s) => s.includes('grant_offer')))
  })
})

// 2026-10-29（用户 m02241）：出门期间 tick 每 60 秒跑一次，原来每次都写一条
// 「away 现在在外面：X · 已 N 分钟」。出门一整晚就是几百行同样的字，
// 真正的异常（装备没挂上、台账冲突）被淹在里面看不见。
// 现在只在这一趟第一次看到时记一行；台账冲突才是每次都要说的异常。
