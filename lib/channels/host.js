/**
 * channels/host.js —— 渠道层的装配工
 *
 * 它只做四件事：看配置决定开哪几个渠道 → 造适配器 → 接上路由器 → 起停。
 * 判断（该不该回、能不能说）全在 gate.js 与 router.js 里，这里不做决定。
 *
 * 为什么单独一层：`index.js` 已经够长了，而且渠道是**可全关**的功能——
 * 关掉之后应该连 people.json / journal.json 都不碰。把这段放在 boot 里
 * 会让「没开渠道的人」也付出初始化的代价，出问题时也更难切。
 */

import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { readEvents, paths } from '../store.js'
import { homeStatus } from '../home.js'
import { deriveSelf } from '../derive.js'
import { loadConfig } from '../settings.js'
import { createPeople } from '../people.js'
import { createJournal } from '../journal.js'
import { createWorldbook } from '../worldbook.js'
import { createRouter } from './router.js'
import { loadChannelOwnerIds } from '../owner.js'

/**
 * 动态载入一个适配器。**缺文件不算错误**：这是「可选装」的实现方式——
 * 主包不带抖音，装了子包才 import 得到。
 */
async function loadAdapter(name, opts) {
  const one = async (spec) => {
    try {
      const mod = await import(spec)
      const make = mod.create ?? mod.default
      if (typeof make !== 'function') return { ok: false, why: `${spec} 没有导出 create()` }
      return { ok: true, adapter: make(opts) }
    } catch (err) {
      const code = String(err?.code ?? '')
      if (code === 'ERR_MODULE_NOT_FOUND') return { ok: false, missing: true, why: `没有装 ${name} 渠道` }
      return { ok: false, why: String(err?.message ?? err).slice(0, 160) }
    }
  }
  const local = await one(`./${name}.js`)
  if (local.ok || !local.missing) return local
  // 子包通道：主包不带抖音，装了 `dsh-perch-douyin` 才 import 得到。
  // 这就是「可选装」的实现方式——不是靠配置开关，是靠包装不装。
  if (name === 'douyin') return one('dsh-perch-douyin')
  return local
}

/**
 * @param {object} p
 * @param {object} p.ctx 宿主 ctx
 * @param {string} p.root 她的家
 * @param {object} p.config 当前配置
 * @param {(…a:any)=>void} [p.log]
 * @param {{tenant?:object, home?:object}} [p.tenancy]
 * @param {(msg:object)=>Promise<object>} [p.onInbound] 测试钩子
 * @param {(name:string, opts:object)=>Promise<object>} [p.adapterLoader] 测试钩子：
 *        换掉「动态载入适配器」这一步，免得测试真的去拉浏览器。
 */
/** 耳朵（宿主的语音转文字服务）现在是什么状态：只报事实，不说好坏。 */
function earStatus(ctx) {
  let svc = null
  try {
    svc = typeof ctx?.get === 'function' ? ctx.get('speechToText') : null
  } catch {
    svc = null
  }
  if (!svc) return { ok: false, why: '宿主没有 speechToText 服务' }
  let provider = ''
  let phase = ''
  try {
    const snap = typeof svc.snapshot === 'function' ? svc.snapshot() : null
    provider = String(snap?.selection?.providerId ?? '')
    const hit = Array.isArray(snap?.providers) ? snap.providers.find((p) => p?.id === provider) : null
    phase = String(hit?.preparation?.phase ?? '')
  } catch {
    // 快照拿不到就只报「在」；设置页少一行细节，不影响说话。
  }
  return { ok: true, provider, phase }
}

export function startChannels({ ctx, root, config, log = () => {}, tenancy = {}, onInbound = null, adapterLoader = null }) {
  let router = null
  let disposed = false
  const adapters = new Map()
  const notes = []
  const started = []

  const say = (m) => {
    try { log(m) } catch { /* 日志不能带走启动 */ }
  }

  /**
   * 她这条会话是哪条：渠道里说的话要落回**同一个**她。
   * 每轮现读 home.json（团队 #29）：轮换会把 home.json 指到新会话，而
   * tenancy.home 是 startChannels 启动时的快照——用它会把 QQ 消息投进
   * 已经被归档的旧会话，宿主不给归档会话跑轮，表现就是「换房后 QQ 不回」。
   *
   * 读不到时分两种（团队 #29 第 4 轮）：**旧调用**（启动那一刻就没有 home.json）
   * 退回启动快照，判据只能取在启动入口——等消息来了再看文件在不在，分不清
   * 「本来就没有」和「刚刚被移走/改名隔离」，后者回退就投进了已归档的旧会话；
   * **受管的家**绑定读不出来时重试一次后返回空，让 router 按 no-session 不回。
   */
  // 这次启动家是不是「受管」的：managed / unreadable / legacy（没有 home.json）。
  // #33 第 2 条：legacy 快照回退只能活到「第一次看见真绑定」为止——一旦 home.json
  // 出现过（绑定建立），就算它之后再被移走/改名隔离，也不能回退到启动快照；
  // 那个快照可能指向已经作废的旧会话。
  let sawHomeFile = false
  const homeProbe = (async () => {
    try {
      await access(join(paths(root).root, 'home.json'))
      return 'managed'
    } catch (err) {
      // 只有 ENOENT 才算「没有这个文件」；权限之类读不出，按受管处理（宁可不投）。
      return err?.code === 'ENOENT' ? 'legacy' : 'unreadable'
    }
  })()

  async function herSession() {
    const homeKind = await homeProbe
    const file = join(paths(root).root, 'home.json')
    let hadFile = false
    try {
      await access(file)
      hadFile = true
      sawHomeFile = true
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        say(`[dsh-perch] 渠道：home.json 不可读（${err?.code ?? err}），这一轮不投旧会话`)
        return ''
      }
    }
    for (let i = 0; i < (hadFile ? 2 : 1); i += 1) {
      const st = await homeStatus(root).catch(() => null)
      const sid = String(st?.sessionId ?? '')
      if (sid) return sid
      if (hadFile && i === 0) await new Promise((r) => setTimeout(r, 20))
    }
    // 快照回退只留给「启动时就没有 home.json、而且这之后也从没出现过」的旧调用；
    // 受管绑定缺失、或绑定出现过又消失，一律 no-session。
    if (homeKind === 'legacy' && !hadFile && !sawHomeFile) return String(tenancy?.home?.sessionId ?? '')
    say('[dsh-perch] 渠道：home.json 读不出会话 id，这一轮不投旧会话')
    return ''
  }

  async function stateOf() {
    const { events } = await readEvents(root)
    const model = deriveSelf(events, { stageSpanDays: config?.stageSpanDays })
    return { sessionId: await herSession(), stage: model.stage, day: model.day }
  }

  /**
   * 社会层开闸后，她在外面见过的做法。
   * 每次现算：开闸是事件，可能就在这一轮之前发生——缓存会在最该生效的时候不生效。
   */
  async function socialBeliefs() {
    const { events } = await readEvents(root)
    const model = deriveSelf(events, { stageSpanDays: config?.stageSpanDays })
    return model.influence?.social?.beliefs ?? []
  }

  async function boot() {
    const chan = config?.channels ?? {}
    // 抖音不再是「渠道」，是材料层（2026-11-06）：`channels.douyin.enabled` 从 0.1.0 起
    // 只表示「这台浏览器能读报纸」，不再是「私信开着」。刷抖音自己的开关
    // （`browse.douyin.enabled`）也能把它带起来。两者任一打开只登记材料层，
    // 浏览器等她第一次真去读时再开（2026-11-09：启动就拉浏览器太占资源）。
    const qqOn = chan?.qq?.enabled === true
    const douyinOn = chan?.douyin?.enabled === true || config?.browse?.douyin?.enabled === true
    if (!qqOn && !douyinOn) {
      say('[dsh-perch] 渠道全关：她不接任何外部消息')
      return { ok: true, why: 'no-channel' }
    }

    /**
     * 适配器的约定是 opts.config（见 lib/channels/README.md）；这里同时把扁平字段铺一层，
     * 免得少传一个内层键就静默连不上（QQ 渠道 2026-11-03 实测踩到：token 没传进去，
     * 表现成「连接出错」，日志却只有一行「渠道已起」）。
     */
    const optsFor = (name) => ({
      ...(chan[name] ?? {}),
      config: chan[name] ?? {},
      root,
      // 入站语音要转写（2026-11-14）：适配器用 ctx 造耳朵（createEar(ctx)，
      // 见 lib/senses.js）。ctx 拿不到/没有语音服务时，适配器会如实记「没听清」。
      ctx,
      log: (a, b) => {
        const text = String(b === undefined ? a : b)
        say(text.startsWith(`[${name}]`) ? text : `[${name}] ${text}`)
      },
    })

    const loadOne = async (name) => {
      const load = adapterLoader ?? loadAdapter
      const r = await load(name, optsFor(name))
      if (!r.ok) {
        notes.push({ name, ok: false, why: r.why })
        say(`[dsh-perch] ${name} 没起来：${r.why}`)
        return false
      }
      adapters.set(name, r.adapter)
      notes.push({ name, ok: true, why: '' })
      return true
    }

    // 材料先起：即使 QQ 没开，报纸也要能读（刷抖音、解析他递过来的链接）。
    if (douyinOn) await loadOne('douyin')
    // 团队 #13：异步加载期间可能已经 dispose。已经关掉的渠道不能再启动。
    if (disposed) {
      for (const [, a] of adapters) { try { await a.stop?.() } catch { /* ignore */ } }
      return { ok: false, why: 'disposed' }
    }

    const startReaders = async () => {
      const results = []
      for (const [name, a] of adapters) {
        if (disposed) break
        try {
          const r = await a.start?.()
          if (disposed) {
            try { await a.stop?.() } catch { /* ignore */ }
            break
          }
          results.push({ name, ok: r?.ok !== false, why: r?.why ?? '' })
        } catch (err) {
          results.push({ name, ok: false, why: String(err?.message ?? err).slice(0, 120) })
        }
      }
      started.push(...results)
      return results
    }

    // 没有 QQ 就没有「谁在跟她说话」：不建 people/journal，也不起路由器。
    if (!qqOn) {
      const results = await startReaders()
      const ok = adapters.size > 0 && results.every((r) => r.ok)
      say(`[dsh-perch] 只有材料：${[...adapters.keys()].join(' / ') || '无'}`)
      return {
        ok,
        why: ok ? '' : notes.map((n) => `${n.name}: ${n.why}`).join('；'),
        results,
        readersOnly: true,
      }
    }

    const people = createPeople(root)
    const journal = createJournal(root)

    /**
     * 哪个 id 算「他本人」。渠道适配器不认识主人，只如实给出对方的 id。
     * 2026-11-02：改成每来一条消息现读——原来只在启动时算一次，
     * 用户在设置页填了自己的 uid 之后必须重启才生效，实测踩到（m02782）。
     * 2026-11-07（A29）：主人 id 改从 owner.json 按渠道读；老的
     * config.channels.<name>.ownerId 只在 owner.json 没有这个渠道时回落一次。
     * 认证归渠道层，登录（B 站 cookie）仍归 owner.js。
     */
    const ownerIdsNow = async () => {
      const { config: cfg } = await loadConfig(root).catch(() => ({ config: null }))
      return loadChannelOwnerIds(root, cfg?.channels).catch(() => ({}))
    }

    if (!(await loadOne('qq'))) {
      // QQ 没起来也不许把报纸一并掐掉：先把材料起好，再把错报出去。
      await startReaders()
      return { ok: false, why: notes.map((n) => `${n.name}: ${n.why}`).join('；') }
    }
    if (disposed) return { ok: false, why: 'disposed' }

    router = createRouter({
      ctx,
      root,
      journal,
      people,
      adapters,
      worldbook: createWorldbook(root),
      socialBeliefs,
      ownerIds: ownerIdsNow,
      log: (m) => say(`[router] ${m}`),
      getConfig: async () => (await loadConfig(root)).config,
      getState: async () => stateOf(),
      // 团队 #13：失权后已经进了路由的旧任务要在边界上停住。
      tenancy,
    })

    if (typeof onInbound === 'function') router.onInbound = onInbound
    const results = await router.start()
    if (disposed) {
      try { await router.stop() } catch { /* ignore */ }
      return { ok: false, why: 'disposed' }
    }
    started.push(...(Array.isArray(results) ? results : []))
    // 耳朵自检（2026-11-14）：服务在不在只能在这里看——她只会说「没装耳朵」，
    // 看不出是包没加载还是服务名不对。这行只报事实，不判断。
    try {
      const svc = typeof ctx?.get === 'function' ? ctx.get('speechToText') : null
      say(
        `[dsh-perch] 耳朵：${svc ? '在' : '不在'}` +
          (svc ? `（resolve=${typeof svc.resolve} transcribe=${typeof svc.transcribe}）` : '（宿主没有 speechToText 服务）'),
      )
    } catch (error) {
      say(`[dsh-perch] 耳朵：查询服务出错 ${String(error?.message ?? error)}`)
    }
    say(`[dsh-perch] 渠道已起：${[...adapters.keys()].join(' / ')}`)
    return { ok: true, why: '', results }
  }

  const ready = boot().catch((err) => {
    say(`[dsh-perch] 渠道启动失败：${String(err?.message ?? err).slice(0, 200)}`)
    return { ok: false, why: String(err?.message ?? err) }
  })

  return {
    get ready() { return ready },
    /** 刷站要借登录态：调度器与 /wake 都从这里拿 feed（不要再从闭包里猜）。 */
    get adapters() { return adapters },
    /** 给观测台看的实时状态：只有事实，没有"健康"这种断言。 */
    async status() {
      await ready
      const list = []
      for (const [name, a] of adapters) {
        let s = {}
        try { s = a.status?.() ?? {} } catch (err) { s = { ok: false, why: String(err?.message ?? err) } }
        list.push({ name, ...s })
      }
      return { ok: adapters.size > 0 && !disposed, channels: list, notes, started, ears: earStatus(ctx) }
    },
    /** 测试与观测台用：把一条消息直接塞进来。 */
    async inject(msg) {
      await ready
      return router ? router.handle(msg) : { sent: false, why: 'no-router' }
    },
    /** 代发：她不说的时候，主人以自己的名义回一句（只在开了渠道时可用）。 */
    async sendAs(msg) {
      await ready
      return router?.sendAs ? router.sendAs(msg) : { ok: false, why: 'no-router' }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      try { await router?.stop?.() } catch { /* 停的时候不许抛 */ }
      for (const [, a] of adapters) {
        try { await a.stop?.() } catch { /* 同上 */ }
      }
      adapters.clear()
    },
  }
}

/**
 * 「刷抖音」用渠道里已经跑着的那个浏览器（2026-11-06：它是材料层，不是渠道）。
 *
 * 为什么要单独 export：定时唤醒的 deps 与手动 /wake 的 deps 是两份，
 * 以前只把 douyinFeed 塞给了 startScheduler，于是点「让她去刷」那一轮
 * 抖音这条线是空的（2026-11-03 真机踩到：she 只刷了 B 站）。
 */
export function douyinFeedOf(channels) {
  return async ({ limit } = {}) => {
    const a = channels?.adapters?.get?.('douyin')
    if (!a || typeof a.feed !== 'function') return { ok: false, why: '抖音没开（报纸读不了）' }
    return a.feed({ count: limit })
  }
}
