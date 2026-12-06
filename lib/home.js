/**
 * home.js —— 她的屋子：自动建工作区 + 一个专属会话（P3 的核心改造）
 *
 * 为什么改成这样（2026-10-23 用户定案）：
 *   原方案是「观测台里加一个输入框」。用户否掉了，理由是——这是个要发布到 GitHub 的插件，
 *   别人装完不该看到一个黑窗口 + 一个 http://127.0.0.1:xxxx/?token=... 的地址，
 *   也不该被要求「自己建一个 profile」。
 *   正确的形态：插件加载时**自己**在侧栏建一个工作区和一个会话，她住在那里面，
 *   你跟她的所有对话就在那个会话里说。参考 @a9i5k4/dsh-auto-memory 的「记忆中枢」。
 *
 * 三个 API（全部来自宿主，已从 app.asar 核实签名）：
 *   ctx.workspaceRegistry.list() / .create(path, title) / .get(id)
 *     - create 语义：同一个规范路径重复调用返回**已存在**的那条，不新建、不改标题。
 *   ctx.sessionController.create({ workspaceId }) 或 ({ cwd })，二者只能给一个
 *     - 返回 { sessionId }；传 workspaceId 时才会把会话挂进工作区（侧栏才看得见）。
 *   ctx.sessionController.rename({ sessionId, title })
 *     - 需要宿主的 sessionTitle 服务；没有就跳过（不是致命错误）。
 *
 * 幂等（关键，否则每次重启都多一个会话）：
 *   把 {wsId, sessionId} 记在 `~/.dsh-perch/home.json`。
 *   下次加载先验：「这个 sessionId 还在这个工作区的 sessionIds 里吗」——
 *   用户可能把会话归档/删了，那就重建一个，而不是永远指向一个空壳。
 */

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { rootDir, paths, readJson, readEvents, writeAtomic } from './store.js'
import { withFileLock } from './tenant.js'
import { recentExchanges, renderCarry } from './talkmem.js'
import { freshWakeText } from './wakeconst.js'
import { digestLine } from './recentdigest.js'
import { holdWake } from './wakewin.js'
import { herName, workspaceTitle, sessionTitle } from './hername.js'

// 屋子与会话的标题跟着名字走（2026-11-07，用户 m02288）：名字从事件里认，认不出就用「她」。
// 这两个默认标题的写法在 lib/hername.js，别在这里写死。

/** 本地日：换房留档的日期按她所在的时区算，不按 UTC（A20）。 */
function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 留档名里的时刻：2026-12-03 14:20:31（本地、带秒）。只到天/分都会撞名（#23）。
function localStamp(d = new Date()) {
  const p2 = (n) => String(n).padStart(2, '0')
  return `${localDay(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`
}

/**
 * 建会话时遇到 Windows 的文件占用错误（EPERM/EACCES/EBUSY/ENOTEMPTY）重试（A20）。
 *
 * 不是权限问题：宿主刚写完索引、杀软还在扫目录时，create 会短暂失败。
 * 只在 win32 重试；别的平台真失败就是真失败，别拖三倍时间。
 */
const CREATE_WAIT = [0, 120, 400]
const CREATE_RETRY = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])
export async function createSessionWithRetry(sc, opts = {}, log, { platform = process.platform } = {}) {
  for (let i = 0; i < CREATE_WAIT.length; i++) {
    if (CREATE_WAIT[i]) await new Promise((r) => setTimeout(r, CREATE_WAIT[i]))
    try {
      return await sc.create(opts)
    } catch (err) {
      const last = i === CREATE_WAIT.length - 1
      if (platform !== 'win32' || !CREATE_RETRY.has(err?.code) || last) throw err
      log?.(`建会话碰到 ${err.code}，${CREATE_WAIT[i + 1]}ms 后重试`)
    }
  }
}

// home.json 的读-改-写必须串行（issue #14 第二报排查所得，2026-10-31）。
// 轮换、结账、旁听记账、唤醒记账都会「读整份 → 改一项 → 写回去」，
// 两处并发时后写的那份带着自己读到的旧快照，会把对方刚写进去的字段抹掉——
// 表现就是字段莫名消失（turns 停住、wokeFor 不见），且完全是时序相关、偶发。
// 这里用一条模块级 promise 链把临界区排队：跨进程另有 withFileLock 管，这里是进程内。
let homeQueue = Promise.resolve()
function mutateHome(fn) {
  const run = homeQueue.then(fn, fn)
  homeQueue = run.then(() => {}, () => {})
  return run
}

function homeFile(root) {
  return join(paths(root).root, 'home.json')
}

/** 她的屋子目录：工作区指向这里（不是 ~/.dsh-perch 根，那里面有 events.jsonl）。 */
export async function ensureHomeDir(root = rootDir()) {
  const dir = join(paths(root).root, 'home')
  await fs.mkdir(dir, { recursive: true })
  return dir
}

function readRegistry(ctx) {
  try { return ctx.get?.('workspaceRegistry') ?? null } catch { return null }
}

function pathKey(p) {
  // Windows 大小写不敏感；其余平台保持原样。只用于比对，不用于文件访问。
  const s = String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? s.toLowerCase() : s
}

/**
 * 找到或创建工作区。**先查后建**：宿主 create 本身是幂等的，但明查一遍能拿到
 * 已存在的 title / id，避免依赖实现细节。
 */
export async function ensureWorkspace(ctx, { root = rootDir(), title = '' } = {}) {
  const dir = await ensureHomeDir(root)
  const wantTitle = title || workspaceTitle(await herName(root).catch(() => ''))
  const reg = readRegistry(ctx)
  if (!reg?.create) return { ok: false, why: '宿主没有 workspaceRegistry 服务', dir }

  let ws = null
  try {
    const list = typeof reg.list === 'function' ? reg.list() : []
    ws = list.find((w) => w && w.path && pathKey(w.path) === pathKey(dir)) ?? null
  } catch { /* list 不可用就直接 create */ }

  const existed = Boolean(ws)

  // 老档改名：早期版本把工作区叫「鱼」，现在统一叫「她的家」。
  // 宿主真正的改名入口在**实体**上：registry.list()/get() 返回的 Workspace 有 setTitle(title)；
  // registry 自己**没有** update/rename（2026-10-25 从 app.asar 核实）。
  // 早先那版调 reg.update/reg.rename，两个都不存在、又被 catch 吞掉，所以标题一直是「鱼」。
  // 改不动的仍然保持原名——她那间屋子还能住，只是侧栏名不对。
  let renamed = false
  if (ws && wantTitle && String(ws.title ?? '') !== wantTitle) {
    try {
      if (typeof ws.setTitle === 'function') {
        await ws.setTitle(wantTitle)
        renamed = true
      } else if (typeof reg.rename === 'function') {
        await reg.rename(ws.id ?? ws.workspaceId, wantTitle)
        renamed = true
      }
    } catch { renamed = false }
  }

  if (!ws) {
    try {
      ws = await reg.create(dir, wantTitle)
    } catch (err) {
      return { ok: false, why: `建工作区失败：${String(err?.message ?? err).slice(0, 120)}`, dir }
    }
  }

  const wsId = String(ws?.id ?? ws?.workspaceId ?? '')
  if (!wsId) return { ok: false, why: '宿主返回的工作区没有 id', dir }
  return { ok: true, wsId, dir, created: !existed, renamed }
}

/**
 * 刚建出来的会话，就算宿主还没把它列进 ws.sessionIds，也先当它还活着。
 *
 * 为什么（2026-10-28 房客日志，m01863）：宿主的 workspaceRegistry 是**异步索引**的，
 * 会话建好之后有一小段时间 `ws.sessionIds` 里查不到它。老判据只认那个数组，
 * 于是「刚建好 → 下次重启查不到 → 当成没了 → 再建一条」，几轮下来同一间屋堆出
 * 一串空壳会话（日志里 20:30 与 20:31 各一条就是这个形状）。
 */
export const HOME_GRACE_MS = 10 * 60_000

// 同一个 root 只允许有一条「建会话」在飞。
// 为什么必须（同一份日志）：启动链路的 bootstrapHome 与「她第一次说话」触发的
// talkSessionId 是两条独立路径，都可能发现会话没了、各自 sc.create 一次，
// 结果同一个家同时长出两条会话。进程内共享同一个 promise 就够了——
// 跨进程/跨家由 0.6.7 的 instance.json 占用权兜住。
const inflight = new Map()

/**
 * 跨进程那把锁的文件位置。
 *
 * 为什么单独一个文件而不是复用 instance.json：占用权是「谁是房主」的长效声明
 * （心跳续期），锁是「我正在写 home.json」的瞬时标记，生命周期和归属都不一样，
 * 混在一起会让心跳把锁续活、锁又把占用权读成过期。
 */
function sessionLockFile(root) {
  return join(paths(root).root, '.talk-session.lock')
}

/**
 * 找到或创建那个对话会话。
 *
 * 判定「还活着」的口径（0.6.8 改）：
 *   1. home.json 记着 `status:'archived'` → **不自动重建**，返回 archived:true。
 *      这是用户自己收起来的那一局，插件替他重开等于把「我收起来了」这句话当没听见。
 *      要重开只有一条路：带 `force:true`（观测台「重新搭一间」/ 重置流程）。
 *      例外（2026-10-30，用户 m02853）：同一间屋子里还有**别的没归档的会话**时，
 *      认那一条继续用——归档的是那一条，不是整个家。
 *   2. sessionId 在 `archivedSessionIds` 里 → 记成 archived，同上（同样先看同屋有没有别的活会话）。
 *   3. 在 ws.sessionIds 里，或者 `createdAt` 距今不到 HOME_GRACE_MS → 复用。
 *   4. 其余才重建。
 */
export async function ensureTalkSession(ctx, opts = {}) {
  const root = opts.root ?? rootDir()
  const key = String(root).toLowerCase()
  if (inflight.has(key)) return inflight.get(key)
  const p = (async () => {
    try {
      const res = await withFileLock(
        sessionLockFile(root),
        () => ensureTalkSessionOnce(ctx, { ...opts, root }),
        opts.lockOpts,
      )
      if (res && res.locked === false) {
        // 另一个进程正在建/写这个家：不硬建。它建完会把 sessionId 写进 home.json，
        // 这里读一眼就复用；读不到才算这次失败（下次启动再来）。
        const saved = await readJson(homeFile(root), null).catch(() => null)
        if (saved?.sessionId && String(saved.status ?? '') !== 'archived') {
          return { ok: true, sessionId: String(saved.sessionId), reused: true, waited: true }
        }
        return { ok: false, why: res.why }
      }
      return res
    } catch (err) {
      return { ok: false, why: `建会话的锁没拿到：${String(err?.message ?? err).slice(0, 120)}` }
    }
  })().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/**
 * 同一间屋子里，除了 `avoid` 之外**还活着**的那条会话（没有就返回空串）。
 *
 * 为什么要这一条（2026-10-30，用户 m02853）：home.json 只记得一条会话。用户把那条
 * 归档之后，同一个工作区里可能还有另一条开着——以前插件只认 home.json 那一条，
 * 一看见它归档就宣布「这个家的会话被收起来了」，把明明还在的那条当成不存在。
 * 现在先把「归档的那条」和「这个工作区里另外的活会话」分开判断：只要还有一条
 * 没归档的，就认它，而不是让整个家停摆。
 *
 * 取第一条（宿主把新会话插在 sessionIds 前面；上游 0.9.1 修的就是取末尾=取到最旧那条），
 * 但不做别的假设：拿不到 registry、sessionIds 不是数组、全是归档的，都退回空串。
 */
function pickLiveSession(reg, wsId, avoid = '') {
  try {
    const ws = reg?.get?.(wsId)
    const ids = Array.isArray(ws?.sessionIds) ? ws.sessionIds : []
    const archived = Array.isArray(reg?.archivedSessionIds) ? reg.archivedSessionIds : []
    const live = ids
      .map((id) => String(id ?? ''))
      .filter((id) => id && id !== avoid && !archived.includes(id))
    return live.length ? live[0] : ''
  } catch { return '' }
}

/**
 * 把 home.json 从「已归档的那条」改指到同屋另一条活会话上。
 * 失败不抛：改不动就这次不认，下次启动再判一次。
 */
async function adoptLiveSession(root, saved, { wsId, sessionId, title }) {
  const next = {
    ...saved,
    wsId,
    sessionId,
    title: saved?.title || title,
    // 不复用旧会话的 createdAt：宽限期是「刚建出来的那条」用的，
    // 认来的这条按 sessionIds 判活就够了，不能因为借了别人的时间戳而享受宽限。
    createdAt: '',
    adoptedAt: new Date().toISOString(),
  }
  delete next.status
  delete next.archivedAt
  try {
    await writeAtomic(homeFile(root), JSON.stringify(next, null, 2))
    return { ...next, ok: true }
  } catch { return null }
}

async function ensureTalkSessionOnce(ctx, { root = rootDir(), wsId, title = '', preset = '', log, force = false } = {}) {
  const sc = ctx.sessionController
  const wantTitle = title || sessionTitle(await herName(root).catch(() => ''))
  if (!sc?.create) return { ok: false, why: '宿主没有 sessionController 服务' }
  if (!wsId) return { ok: false, why: '没有工作区 id' }

  const reg = readRegistry(ctx)
  const saved = await readJson(homeFile(root), null)

  // ---- 用户自己收起来的那一局：不重开，除非明说要 ----
  if (saved?.sessionId && String(saved.status ?? '') === 'archived' && force !== true) {
    // 2026-10-29（用户 m03508）：他把那条会话从「已归档」里放回来了，插件却还拿着
    // home.json 里的 archived 标记，一直当她「收起来了」。宿主那边已经把她放回正常
    // 列表（在 ws.sessionIds 里、且不在 archivedSessionIds 里）时当场认回来：
    // 清掉标记、走下面的正常复用，数据一条不动。
    // 反过来，只要宿主还说她在归档里，就继续等用户点「重新搭一间」——
    // 不然「我收起来了」这句话又会被插件自己推翻。
    let restored = false
    try {
      const ws = reg?.get?.(wsId)
      const archived = Array.isArray(reg?.archivedSessionIds) ? reg.archivedSessionIds : []
      restored = Array.isArray(ws?.sessionIds)
        && ws.sessionIds.includes(saved.sessionId)
        && !archived.includes(saved.sessionId)
    } catch { restored = false }

    if (restored) {
      try {
        const next = { ...saved }
        delete next.status
        delete next.archivedAt
        await writeAtomic(homeFile(root), JSON.stringify(next, null, 2))
        saved.status = ''
        saved.archivedAt = null
      } catch { /* 写不下来就只这一次认回来，下次再判一次 */ }
    } else {
      // 同屋还有别的活会话就认它（见 pickLiveSession 的注释）；一条都没有才算收起来。
      const other = pickLiveSession(reg, wsId, String(saved.sessionId))
      if (other) {
        const adopted = await adoptLiveSession(root, saved, { wsId, sessionId: other, title: wantTitle })
        if (adopted) {
          log?.(`同一间屋子里另有一条活会话（${other}），这次认它，不再报「被收起来了」`)
          return { ok: true, sessionId: other, reused: true, adopted: true }
        }
      }
      return {
        ok: false,
        archived: true,
        sessionId: String(saved.sessionId),
        why: '这个家的会话被收起来了（已归档）；要重新搭一间，用「重新搭一间」',
      }
    }
  }

  // ---- 她这条会话该用哪套组合（2026-11-07 真机）----
  // 宿主的默认 preset 现在是 `ptc`：那种模式下**只有 run_code 能直接叫**，她自己的
  // her_note / her_recall 全得包在 run_code 里。守卫把 run_code 挡掉，她就只剩一句
  // 「这件事我做不到」，于是以为所有工具都坏了（00:52 私聊实录）。
  // 所以 preset 必须显式落在原生执行器的组合上；这里记下想要的那套，
  // 既给下面的建会话用，也给「旧会话是不是另一种模式」做判断。
  const wantPreset = String(preset ?? '').trim()

  // 上次那条会话用的组合跟现在要求的不一样时，**不能复用**：
  // 会话的 preset 是建的时候定死的，复用一条 ptc 会话等于让她永远隔着 run_code。
  // 另建一条（旧的原样留在侧栏），home.json 指到新的这条。
  const presetChanged = Boolean(
    saved?.sessionId
    && wantPreset
    && String(saved.preset ?? '') !== wantPreset
  )
  if (presetChanged) {
    log?.(`会话的组合变了（旧「${String(saved.preset ?? '') || '默认'}」→ 新「${wantPreset}」），这次另建一条`)
  }

  // ---- 先看上次那个会话还在不在 ----
  if (saved?.sessionId) {
    let alive = false
    let isArchived = false
    try {
      const ws = reg?.get?.(wsId)
      const archived = Array.isArray(reg?.archivedSessionIds) ? reg.archivedSessionIds : []
      isArchived = archived.includes(saved.sessionId)
      alive = Boolean(ws && Array.isArray(ws.sessionIds) && ws.sessionIds.includes(saved.sessionId))
        && !isArchived
    } catch { alive = false }

    if (isArchived && force !== true) {
      // 宿主那边确认归档了：把这件事记进 home.json，重启之后也认。
      try {
        await writeAtomic(homeFile(root), JSON.stringify({
          ...saved, status: 'archived', archivedAt: new Date().toISOString(),
        }, null, 2))
      } catch { /* 记不下来就下次再判一次，不抛 */ }
      // 但「这条归档了」不等于「这个家没人了」：同屋还有活的就认它。
      const other = pickLiveSession(reg, wsId, String(saved.sessionId))
      if (other) {
        const adopted = await adoptLiveSession(root, saved, { wsId, sessionId: other, title: wantTitle })
        if (adopted) {
          log?.(`${saved.sessionId} 已归档，同屋另有一条活会话（${other}），这次认它`)
          return { ok: true, sessionId: other, reused: true, adopted: true }
        }
      }
      return {
        ok: false,
        archived: true,
        sessionId: String(saved.sessionId),
        why: '这个家的会话被收起来了（已归档）；要重新搭一间，用「重新搭一间」',
      }
    }

    // 宽限期：刚建出来的那条，宿主索引还没跟上也算活着。
    // 归档过的（含 force 重建时）不算——那种情况要的是新的一条。
    let recent = false
    if (!isArchived) {
      try {
        const t = Date.parse(String(saved.createdAt ?? ''))
        recent = Number.isFinite(t) && Date.now() - t < HOME_GRACE_MS
      } catch { recent = false }
    }

    if ((alive || recent) && !presetChanged) {
      // 老档改名：早期版本用的是旧标题，现在统一叫「跟她说话」。
      // 改名失败不影响使用（侧栏照旧显示旧标题），所以只试一次、不抛。
      if (wantTitle && wantTitle !== sessionTitle('') && saved.title !== wantTitle) {
        try {
          if (typeof sc.rename === 'function') await sc.rename({ sessionId: saved.sessionId, title: wantTitle })
          await writeAtomic(homeFile(root), JSON.stringify({ ...saved, title: wantTitle }, null, 2))
        } catch { /* 改不了就保持原名 */ }
      }
      const out = { ok: true, sessionId: saved.sessionId, reused: true }
      if (saved.status === 'archived') out.wasArchived = true
      return out
    }
  }

  // ---- 建一个新的 ----
  // 指定受限 preset：`perch-home` 只挂她的工具 + 看图 + 身份文件，
  // 没有 shell、没有 write/edit、没有联网、没有技能。见 profile 的
  // cordis.patch.yml 里 preset-perch-home 那一行。
  // preset 不被接受（老宿主 / 没装）时回落默认组合，但**必须让调用方知道**，
  // 否则她会在「全套工具」下悄悄长大 —— 这是自检里「她的工具面」要报的。
  let created
  let presetUsed = ''
  if (wantPreset) {
    try {
      created = await createSessionWithRetry(sc, { workspaceId: wsId, agentPreset: wantPreset }, log)
      presetUsed = wantPreset
    } catch (err) {
      const why = String(err?.message ?? err).slice(0, 160)
      log?.(`受限 preset「${wantPreset}」没被接受（${why}），这次用默认组合建会话`)
      created = null
    }
  }
  try {
    if (!created) created = await createSessionWithRetry(sc, { workspaceId: wsId }, log)
    const sessionId = String(created?.sessionId ?? created?.id ?? '')
    if (!sessionId) return { ok: false, why: '宿主建了会话但没给 id' }
    if (typeof sc.rename === 'function') {
      // 命名失败不影响功能：侧栏会显示默认标题，但会话本身是好的
      await sc.rename({ sessionId, title: wantTitle }).catch(() => {})
    }
    // 2026-11-07 真机：从 river 搬过来时房间是新建的（river 的 home.json 里没有 wsId），
    // 这一行把旧档整个盖掉，「上次我们说到这」于是整段不见了——她醒来像第一次见。
    // 新房间第一次写档时，把旧档里还能用的续接字段带过来；旧档没有就现从最近四轮原话拼。
    let carry = String(saved?.carry ?? '').trim()
    if (!carry) {
      try { carry = String(renderCarry(await recentExchanges(root)) ?? '').trim() } catch { carry = '' }
    }
    const next = {
      wsId,
      sessionId,
      title: wantTitle,
      preset: presetUsed,
      createdAt: new Date().toISOString(),
      ...(carry ? { carry, rotatedAt: String(saved?.rotatedAt ?? new Date().toISOString()) } : {}),
      ...(saved?.adoptedAt ? { adoptedAt: saved.adoptedAt } : {}),
      ...(saved?.hearAt != null ? { hearAt: saved.hearAt } : {}),
    }
    await writeAtomic(homeFile(root), JSON.stringify(next, null, 2))
    return { ok: true, sessionId, reused: false, preset: presetUsed }
  } catch (err) {
    return { ok: false, why: `建会话失败：${String(err?.message ?? err).slice(0, 160)}` }
  }
}

/**
 * 一次做完全部：屋子目录 → 工作区 → 会话。
 * 任何一步失败都返回 ok:false + 人话原因，**不抛**——启动链路上抛异常会带走插件树。
 */
/**
 * 叫醒一间空白屋子。
 *
 * 为什么需要：宿主的侧栏可见性规则是
 *   `if (session.blank && session.id !== current) return false`
 * ——空白会话只在它是「当前主视图会话」时才显示。插件用 API 建出来的会话
 * 不会被设成当前会话，于是它一直藏在列表外面：用户点完重置看到的是「没有新会话」，
 * 重启也一样。让它跑一轮（blank 在开跑/成功后清掉）才是唯一能落地显示的办法。
 *
 * 代价：每一条会话只叫一次。这件事记在 `home.json` 的 `wokeFor` 里，不靠猜
 * （issue #1 报的第二个问题）：插件建的会话永远不是 current，宿主也不把它放进
 * 可见列表，所以「查不到这一行 → 按空白处理」这条分支会在它身上一直命中，
 * 每次重启都再叫一次。靠 `list()` 的 blank 判不准，就自己记账。
 *
 * 只记**成功送达**的那一次：宿主的 prompt 是「这一轮被收下了」就 resolve，
 * 收下就一定会跑出内容；抛错（比如漏传 signal）则不写，下次启动还会再试。
 */
export async function wakeIfBlank(ctx, { sessionId, root = '', log, freshOnly = false, moved = false } = {}) {
  if (!sessionId) return { woke: false, why: '没有会话 id' }
  const sc = ctx?.get?.('sessionController') ?? ctx?.sessionController
  if (!sc) return { woke: false, why: '宿主没有 sessionController 服务' }

  // ---- 已经叫过这一条了？----
  // 有标记就直接收手：同一条会话第二次被叫醒，只会在她的对话里多出一句
  // 没头没尾的「（醒一醒）」，还会白烧一轮。
  // root 为空就不记账（测试与只读调用不为难）：那等于回到「每次都问宿主」的老行为。
  const saved = root ? await readJson(homeFile(root), null).catch(() => null) : null
  if (String(saved?.wokeFor ?? '') === String(sessionId)) {
    return { woke: false, why: '这一局已经叫过了' }
  }

  let blank = false
  try {
    const l = typeof sc.list === 'function' ? await sc.list({}) : null
    const items = l?.items ?? l?.value?.items ?? []
    const row = items.find((x) => String(x?.sessionId ?? x?.id ?? '') === String(sessionId))
    if (row === undefined) {
      // 查不到这一行：新建的会话按空白处理，复用的按有内容处理——
      // 宁可漏唤醒，也不要每次启动都让她说话。
      blank = freshOnly === true
    } else if (typeof row.blank === 'boolean') {
      blank = row.blank
    } else {
      // 宿主没给 blank 字段：只有刚建出来的一定是空的，复用的不碰
      blank = freshOnly === true
    }
  } catch (err) {
    log?.(`查会话状态失败（${String(err?.message ?? err).slice(0, 100)}），这次不唤醒`)
    return { woke: false, why: '查不到会话状态' }
  }
  if (!blank) return { woke: false, why: '' }
  if (typeof sc.prompt !== 'function') return { woke: false, why: '宿主没有 sessionController.prompt' }

  // 不能 await：这一轮要等模型跑完，屋子建好不该被它拖住。
  // 第二个参数 signal 是宿主必填的：`prompt(request, signal)` 第一句就 signal.throwIfAborted()，
  // 漏传会抛 `Cannot read properties of undefined (reading 'throwIfAborted')`，这一声叫不醒（issue #1）。
  // 给一个永不 abort 的 signal——唤醒要等她跑完，不能加超时。
  // 0.5.0 M4：搬进新屋子那一屏，补一句「最近三天」的事实摘要（≤120 字）。
  // 只在 moved 时算；账本读不到就不加——摘要不能耽误叫她。
  let recent = ''
  if (moved && root) {
    try {
      const { events } = await readEvents(root)
      recent = digestLine(events, { now: Date.now() })
    } catch { /* 没有摘要也能醒 */ }
  }
  // 换房唤醒也开唤醒窗口（团队 #34）：router 的 askHer 靠 inWake() 判断「她正在醒」，
  // 唤醒没说完时不把人话塞进去，免得把醒来自报当成 QQ 回复发出去。定时唤醒一直这么
  // 开窗，这里之前漏了，换房后 QQ 首条消息会撞上唤醒轮。关窗靠 turn/end，没有
  // session/event 总线（测试里的最小 fake host）就开不了也关不了——宁可不开。
  const canWatch = typeof ctx?.on === 'function'
  let releaseWake = null
  let wakeTimer = null
  let offTurnEnd = null
  if (canWatch) {
    releaseWake = holdWake()
    wakeTimer = setTimeout(releaseWake, 5 * 60_000)
    wakeTimer.unref?.()
    offTurnEnd = ctx.on('session/event', (session, event) => {
      const id = session?.header?.id ?? session?.id
      if (id !== sessionId || event?.type !== 'turn/end') return
      releaseWake()
      clearTimeout(wakeTimer)
      offTurnEnd?.()
    })
  }
  void sc
    .prompt({
      requestId: `wake-fresh-${Date.now()}`,
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: freshWakeText(new Date(), { moved, recent }) }],
    }, new AbortController().signal)
    .then(() => markWoke(root, sessionId))
    .catch((err) => {
      if (canWatch) {
        releaseWake()
        clearTimeout(wakeTimer)
        offTurnEnd?.()
      }
      log?.(`新屋子唤醒失败：${String(err?.message ?? err).slice(0, 140)}`)
    })
  log?.('新屋子还是空的，叫了她一声（要等她这一轮动起来，侧栏才会显示）')
  return { woke: true, why: '' }
}

/**
 * 记下「这一条会话已经叫过了」。
 *
 * 为什么不写文件就活在内存里：进程一重启就忘了，那正是要防的事。
 * 为什么不用 home.json 里的 sessionId 比对：新建会话和「重置后重建」都会换 id，
 * 拿 id 比是最直接的语义——同一个 sessionId 只叫一次。
 * 失败只影响「下次可能多叫一次」，不影响这一次，所以永不抛。
 */
async function markWoke(root, sessionId) {
  if (!root) return
  try {
    await mutateHome(async () => {
      const saved = (await readJson(homeFile(root), null)) ?? {}
      await writeAtomic(homeFile(root), JSON.stringify({ ...saved, wokeFor: String(sessionId) }, null, 2))
    })
  } catch { /* 见上：只影响下次可能多叫一次 */ }
}

export async function bootstrapHome(ctx, { root = rootDir(), log, preset = '', force = false, tenant } = {}) {
  // 这个家已经被别的实例住着：**不建会话**，只把已知的那条报上去。
  // 为什么放在最前面（2026-10-29 m02162）：占用权只在工具写入口挡着（guardWrite），
  // 启动链路照样会走到这里建一条 —— 两个实例同时启动时，两边都判「没有会话」，
  // 于是各建一条，房客日志里 `home.json.*.tmp` 成对残留就是这么来的。
  // 房主那边已经建好的那条，home.json 里就记着；这边只读不建，重启/双开都不再多长。
  if (tenant && tenant.ok === false) {
    const saved = await readJson(homeFile(root), null).catch(() => null)
    const sid = String(saved?.sessionId ?? '')
    const archived = String(saved?.status ?? '') === 'archived'
    log?.('这个家在别处也开着（另一个实例占用中），这边不建会话')
    return {
      ok: false,
      blocked: true,
      why: '这个家在别处也开着（另一个实例占用中）；这边只读，不建新会话',
      wsId: String(saved?.wsId ?? ''),
      sessionId: archived ? '' : sid,
      archived,
    }
  }
  const ws = await ensureWorkspace(ctx, { root })
  if (!ws.ok) return { ok: false, why: ws.why, wsId: '', sessionId: '' }

  const ses = await ensureTalkSession(ctx, { root, wsId: ws.wsId, preset, log, force })
  if (!ses.ok) {
    return {
      ok: false,
      why: ses.why,
      wsId: ws.wsId,
      sessionId: '',
      archived: ses.archived === true,
    }
  }

  // 唤醒**不放在这里**：talkSessionId 在屋子缺失时也会调 bootstrapHome，
  // 那样每次「第一次说话」都会多叫一次，她一轮被点两次火。只在明确的两个入口叫：
  // index.js 的启动、observe.js 的 POST /reset。
  log?.(`屋子就绪 · 工作区 ${ws.wsId} · 会话 ${ses.sessionId}${ses.reused ? '（复用）' : '（新建）'}${ses.preset ? ` · preset ${ses.preset}` : ''}`)
  return { ok: true, why: '', wsId: ws.wsId, sessionId: ses.sessionId, dir: ws.dir, reused: ses.reused, preset: ses.preset ?? '' }
}

/** 供观测台显示「她住在哪」 */
export async function homeStatus(root = rootDir()) {
  const saved = await readJson(homeFile(root), null)
  return {
    dir: join(paths(root).root, 'home'),
    wsId: saved?.wsId ?? '',
    sessionId: saved?.sessionId ?? '',
    createdAt: saved?.createdAt ?? null,
    turns: Number(saved?.turns ?? 0),
    rotatedAt: saved?.rotatedAt ?? null,
    // 换会话时被换下来的那条（issue #14 第二报）。给排查用：
    // 他要是还在旧会话里说话，日志与观测台得能说出「是换下来那条」。
    rotatedFrom: String(saved?.rotatedFrom ?? ''),
    preset: String(saved?.preset ?? ''),
    status: String(saved?.status ?? ''),
    archivedAt: saved?.archivedAt ?? null,
    // 会话健康（2026-11-06）：连续没送进去几次、上一次是什么时候、为什么。
    failStreak: Number(saved?.failStreak ?? 0),
    lastFailAt: saved?.lastFailAt ?? null,
    lastFailWhy: String(saved?.lastFailWhy ?? ''),
  }
}

/**
 * 拿一个**挂在屋子里**的会话 id。拿不到就返回空串。
 *
 * 为什么不退而求其次用 `sc.create({ sessionId, cwd })` 现建一个：
 * 那种会话没有工作区归属，宿主侧栏会把它塞进「未分组」。2026-10-24 用户
 * 在 GUI 里看到一串 20 小时前的陌生对话，全是开发期用测试 home 跑出来的残留
 * ——她可以少醒一次，但不能在用户侧栏里堆别人的（她的）垃圾。
 *
 * 顺序：先按记下来的 wsId 复用；失效了就重建一次屋子再复用；还不行就交白卷，
 * 由调用方决定怎么说。**永不抛。**
 */
export async function talkSessionId(ctx, { root = rootDir(), log } = {}) {
  try {
    // 惰性 import，避免 home ↔ settings 的静态循环
    let preset = 'standard'
    try {
      const { loadConfig, presetOf } = await import('./settings.js')
      preset = presetOf((await loadConfig(root))?.config ?? {})
    } catch { preset = 'standard' }
    const { wsId } = await homeStatus(root)
    const first = await ensureTalkSession(ctx, { root, wsId, preset, log })
    if (first.ok) return first.sessionId

    const again = await bootstrapHome(ctx, { root, preset, log })
    if (again.ok) return again.sessionId
    log?.(`屋子没接上：${again.why}`)
    return ''
  } catch (err) {
    log?.(`屋子没接上：${String(err?.message ?? err).slice(0, 120)}`)
    return ''
  }
}

// ---------------------------------------------------------------------------
// 会话轮换（2026-10-23 加）
//
// 为什么必须换：一个侧栏会话聊到几百轮，上下文迟早撑爆——那时候不是"变慢"，
// 是每一轮都在为几十万字的历史付费，最后直接失败。换会话是唯一的解法。
//
// 换会话的两个代价，这个文件负责兜住：
//   1. 上一段的「我们说到哪」没了 → 用 talkmem 的原话搬运续上（不是摘要）。
//   2. 旧会话不能凭空消失 → 改名留档，它还在侧栏里，翻得回去。
// ---------------------------------------------------------------------------

/** 记一轮对话。任何失败都不影响对话本身，所以永不抛。 */
export async function bumpTurns(root = rootDir(), delta = 1) {
  try {
    return await mutateHome(async () => {
      const saved = (await readJson(homeFile(root), null)) ?? {}
      const turns = Math.max(0, Number(saved.turns ?? 0) + Number(delta || 0))
      await writeAtomic(homeFile(root), JSON.stringify({ ...saved, turns }, null, 2))
      return turns
    })
  } catch {
    return 0
  }
}

/**
 * 记一次「这一轮没送进去」。
 *
 * 为什么按连续次数记、不按总次数：偶发的模型抖动不该换会话；只有连续两次
 * 都失败，才像是这条会话本身出了问题（上下文撑爆、宿主那边卡死），那时
 * 换一条新的通常就好了。成功一次就清零。
 * @returns {Promise<number>} 连续失败了几次
 */
export async function noteTalkFailure(root = rootDir(), why = '') {
  try {
    return await mutateHome(async () => {
      const saved = (await readJson(homeFile(root), null)) ?? {}
      const streak = Math.max(0, Number(saved.failStreak ?? 0)) + 1
      await writeAtomic(homeFile(root), JSON.stringify({
        ...saved,
        failStreak: streak,
        lastFailAt: new Date().toISOString(),
        lastFailWhy: String(why ?? '').slice(0, 120),
      }, null, 2))
      return streak
    })
  } catch {
    return 0
  }
}

/** 成功送进去一次就清零（只有连续失败才算病）。 */
export async function noteTalkOk(root = rootDir()) {
  try {
    return await mutateHome(async () => {
      const saved = (await readJson(homeFile(root), null)) ?? {}
      if (!Number(saved.failStreak ?? 0) && !saved.lastFailAt) return 0
      await writeAtomic(homeFile(root), JSON.stringify({
        ...saved,
        failStreak: 0,
        lastFailAt: null,
        lastFailWhy: '',
      }, null, 2))
      return 1
    })
  } catch {
    return 0
  }
}

/**
 * 连续两次没送进去就换一条会话（2026-11-06，设计 §四「会话健康」）。
 * 换失败不抛，也不清零——下一次失败还会再试。
 */
export async function rotateAfterFailures(ctx, { root = rootDir(), log } = {}) {
  try {
    const saved = (await readJson(homeFile(root), null)) ?? {}
    if (Number(saved.failStreak ?? 0) < 2) return { ok: false, sessionId: '', why: 'streak' }
    const rot = await rotateTalkSession(ctx, { root, log })
    if (rot.ok) {
      await noteTalkOk(root)
      log?.('会话连续两次没送进去，换了一条新的')
    }
    return rot
  } catch (err) {
    log?.(`换会话失败：${String(err?.message ?? err).slice(0, 120)}`)
    return { ok: false, sessionId: '', why: String(err?.message ?? err).slice(0, 120) }
  }
}

// 收一条旧会话（#23）：缺接口、宿主拒绝都只回 false，不挡这次轮换。
async function tryArchiveSession(ctx, sid, opts, log) {
  try {
    const reg = ctx?.get?.('workspaceRegistry') ?? ctx?.workspaceRegistry
    if (typeof reg?.archiveSession !== 'function') {
      log?.('archive: 宿主没有 archiveSession，旧会话没归档')
      return false
    }
    await reg.archiveSession(sid, opts)
    return true
  } catch (err) {
    log?.(`archive: 旧会话没归档成 ${String(err?.message ?? err).slice(0, 140)}`)
    return false
  }
}

// 还没收起来的旧会话（id 列表）；兼容早期的单条 pendingArchive 和对象写法（#23 复审）。
function readPendingArchives(saved) {
  const list = [...(Array.isArray(saved?.pendingArchives) ? saved.pendingArchives : [])]
  if (saved?.pendingArchive?.sessionId) list.push(saved.pendingArchive)
  return [...new Set(list.map((p) => String(p?.sessionId ?? p)).filter(Boolean))]
}

// 增删待补收的账（#23 复审）：在 homeQueue 锁里按最新的列表增删，不拿旧快照整表覆盖；写失败回 null。
async function updatePendingArchives(root, { add = [], remove = [] } = {}, log) {
  try {
    let out = []
    await mutateHome(async () => {
      const fresh = (await readJson(homeFile(root), null)) ?? {}
      out = readPendingArchives(fresh).filter((sid) => !remove.includes(sid))
      for (const sid of add) if (!out.includes(sid)) out.push(sid)
      if (out.length) fresh.pendingArchives = out
      else delete fresh.pendingArchives
      delete fresh.pendingArchive
      await writeAtomic(homeFile(root), JSON.stringify(fresh, null, 2))
    })
    return out
  } catch (err) {
    log?.(`archive: 待补收的账没记上 ${String(err?.message ?? err).slice(0, 120)}`)
    return null
  }
}

// 轮换一次一条：并发进来也串行跑，免得两轮读到同一个旧绑定、把彼此建的会话换掉（#23 复审）。
let rotateChain = Promise.resolve()

/**
 * 换一个新会话：旧的改名留档，新的接管，原话搬过去。归档一律 stopActivity:false（#23 复审）：turn/end 没有 requestId，硬关活动会截断她正说着的话。
 * @returns {Promise<{ok:boolean, sessionId:string, old?:string, when?:string, title?:string, archived?:boolean, pendingArchives?:string[], pendingArchive?:string, why?:string}>}
 */
export function rotateTalkSession(ctx, opts = {}) {
  const run = rotateChain.then(() => rotateInner(ctx, opts), () => rotateInner(ctx, opts))
  rotateChain = run.then(() => {}, () => {})
  return run
}

async function rotateInner(ctx, { root = rootDir(), wsId, title = '', stamp, log } = {}) {
  const sc = ctx.sessionController
  if (!sc?.create) return { ok: false, sessionId: '', why: '宿主没有会话服务' }

  const saved = (await readJson(homeFile(root), null)) ?? {}
  // 没认出名字时别把旧会话的标题抹成默认值：那个标题可能是人改过的（issue #14 第二报）。
  const nm = await herName(root).catch(() => '')
  const wantTitle = title || (nm ? sessionTitle(nm) : String(saved?.title ?? '') || sessionTitle(''))
  const wid = String(wsId ?? saved.wsId ?? '')
  if (!wid) return { ok: false, sessionId: '', why: '没有工作区 id' }

  const old = String(saved.sessionId ?? '')
  // 按天记只增不减的序号（#23 复审）：窗口外回拨也不撞名，时分仍留在标题里。
  const base = stamp ?? localStamp(new Date())
  const date = base.slice(0, 10)
  const seqByDate = { ...(saved?.archiveSeqByDate && typeof saved.archiveSeqByDate === 'object' ? saved.archiveSeqByDate : {}) }
  const seq = Number(seqByDate[date] ?? 0) || 0
  const when = seq === 0 ? base : `${base}-${seq + 1}`
  seqByDate[date] = seq + 1
  const archiveName = `${wantTitle}·${when} 之前`
  let pending = readPendingArchives(saved)

  // 1) 旧会话改名留档。失败不影响后面（改不了名也还是那条会话）。
  let oldRenamed = false
  if (old) {
    if (typeof sc.rename === 'function') oldRenamed = await sc.rename({ sessionId: old, title: archiveName }).then(() => true).catch(() => false)
    else log?.('archive: 宿主没有 rename，旧会话标题没改')
  }

  // 2) 建新的
  let sessionId = ''
  try {
    const created = await createSessionWithRetry(sc, { workspaceId: wid }, log)
    sessionId = String(created?.sessionId ?? created?.id ?? '')
  } catch (err) {
    return { ok: false, sessionId: '', why: `建会话失败：${String(err?.message ?? err).slice(0, 160)}` }
  }
  if (!sessionId) return { ok: false, sessionId: '', why: '宿主建了会话但没给 id' }
  if (typeof sc.rename === 'function') await sc.rename({ sessionId, title: wantTitle }).catch(() => {})

  // 3) 原话搬运
  // 2026-10-31（issue #14 第二报）：这里以前是**整个覆盖写**，只留七个字段，
  // 于是 `preset` / `title` / `wokeFor` / `hearAt` / `adoptedAt` 换一次会话全丢：
  //   - preset 丢了，下一次 ensureTalkSession 会以为她从没被限过权，用默认组合重建；
  //   - hearAt 丢了，「离上次旁听过去几轮」从 0 开始，换完第一轮就连记好几句；
  //   - wokeFor 丢不丢都不影响（它是按 id 比的），保留即可。
  // 现在改成「先继承旧档，再盖掉该换的那几项」。status/archivedAt 必须删掉：
  // 新会话是活的，留着旧标记会让它被当成「他收起来了」。
  const carry = renderCarry(await recentExchanges(root))
  // 写之前**重读一次**：函数开头那份 saved 可能已经被结账 / 旁听记账改过了，
  // 拿旧快照整体覆盖会把它们刚写进去的字段抹掉（同样是上面那个读-改-写问题）。
  // 旧会话在同一次原子写里记进待补收（中间挂掉也不丢账）；homeSaved 只在真写成功后才立。
  let homeSaved = false
  let stale = false
  try {
    await mutateHome(async () => {
      const fresh = (await readJson(homeFile(root), null)) ?? saved
      // 锁内再核一次绑定：中途被别处改过就别覆盖（#23 复审）。
      if (String(fresh?.sessionId ?? '') !== old) { stale = true; return }
      pending = readPendingArchives(fresh)
      if (old && old !== sessionId && !pending.includes(old)) pending.push(old)
      const next = {
        ...fresh,
        wsId: wid,
        sessionId,
        title: wantTitle || fresh?.title,
        createdAt: new Date().toISOString(),
        turns: 0,
        rotatedFrom: old,
        rotatedAt: new Date().toISOString(),
        archiveSeqByDate: seqByDate,
        carry,
      }
      delete next.status
      delete next.archivedAt
      delete next.lastArchiveWhen
      delete next.lastArchiveSeq
      delete next.usedArchiveNames
      delete next.pendingArchive
      if (pending.length) next.pendingArchives = pending
      else delete next.pendingArchives
      await writeAtomic(homeFile(root), JSON.stringify(next, null, 2))
      homeSaved = true
    })
  } catch {
    /* 记不下来也只影响下次换会话时的续接，不影响这次对话 */
  }
  if (stale) {
    // 绑的不是读到的这条：不覆盖、不归档，刚建的会话也别丢在侧栏里。
    await tryArchiveSession(ctx, sessionId, { stopActivity: false }, log)
    return { ok: false, sessionId: '', why: '会话绑定已被另一轮轮换改过' }
  }

  // 3.5) 收旧会话（#23）：放在新会话接管之后；homeSaved 为 false 时一条都不收。
  let archived = false
  if (homeSaved) {
    const gone = []
    for (const sid of pending) {
      if (await tryArchiveSession(ctx, sid, { stopActivity: false }, log)) {
        if (sid === old) archived = true
        gone.push(sid)
      }
    }
    if (gone.length) pending = (await updatePendingArchives(root, { remove: gone }, log)) ?? pending.filter((sid) => !gone.includes(sid))
  }

  // 4) 把新会话叫醒一下（issue #14 第二报，2026-10-31）
  // 宿主的侧栏规则是 `blank && id !== current → 不显示`，而插件用 API 建的会话
  // **永远不会被设成 current**。不叫这一声，新会话就是一条看不见的空白会话：
  // 人看不见它，就还在旧的那条里说话，turns 从此停在 0（rotation 之后不再结账）。
  // /reset 与「重新搭一间」早就这么做了（observe.js 里两处 wakeIfBlank），
  // 只有轮换这条路漏了，于是它俩好着、轮换坏着。
  // 放在 rotateTalkSession 里而不是两个调用方各写一遍：将来再多一条轮换入口也不会漏。
  // 唤醒失败只记一行：会话已经建好，下一次人说话照样能接上（见 adoptTalkSession）。
  try {
    const woke = await wakeIfBlank(ctx, { sessionId, root, log, freshOnly: true, moved: Boolean(carry) })
    if (!woke.woke && woke.why) log?.(`轮换后没叫醒新会话：${woke.why}`)
  } catch (err) {
    log?.(`轮换后唤醒失败：${String(err?.message ?? err).slice(0, 140)}`)
  }
  // 回执用：标题以真改出来的为准（改名没成就不回），archived 决定说「收起来了」还是「还在侧栏里」。
  return {
    ok: true, sessionId, old, when, title: oldRenamed ? wantTitle : '', archived,
    pendingArchives: pending, pendingArchive: pending[0] ?? '',
  }
}

/**
 * 把屋子认回某条已有会话（issue #14 第二报，2026-10-31）。
 *
 * 用在「会话刚被换掉，人却还在换下来那条里说话」：
 * 那时候 home.json 已经指向新会话，于是 turns.js 的 sessionId 比对把所有
 * 真人消息都静默丢掉——不涨轮、不记原话、也不再轮换，面板永远停在 0 / N。
 *
 * 认回来是这里唯一说得通的做法：她住在哪条会话，应当以**人实际在哪条里说话**为准。
 * 反过来硬把新会话塞给他是做不到的（宿主不允许插件改 current）。
 *
 * 三件事要一起做：
 *   - 清掉 `rotatedFrom`：已经认回来了，它不再是「换下来那条」；
 *   - 清掉 `carry`：那段「上次说到这」本来就从这条会话里取的，再贴一遍等于重复；
 *   - 不碰 `turns`：轮数接着数，不因为他落回旧窗口就白送一段。
 * 失败只返回 false，下次说话再认一次。
 */
export async function adoptTalkSession(root = rootDir(), sessionId = '') {
  const sid = String(sessionId ?? '')
  if (!sid) return false
  try {
    return await mutateHome(async () => {
      const saved = (await readJson(homeFile(root), null)) ?? {}
      if (String(saved.sessionId ?? '') === sid) return true
      const next = { ...saved, sessionId: sid, adoptedAt: new Date().toISOString() }
      delete next.rotatedFrom
      delete next.carry
      delete next.status
      delete next.archivedAt
      await writeAtomic(homeFile(root), JSON.stringify(next, null, 2))
      return true
    })
  } catch {
    return false
  }
}

/**
 * 换会话后还要贴多久的「上次说到这」。
 * 太短：她还没来得及接上就没了；太长：那段话变成新的固定人设。
 * 三天或 8 轮，谁先到算谁。
 */
export const CARRY_DAYS = 3
export const CARRY_TURNS = 8

/** 窗口判定（纯函数）：同一份快照同时判窗口与上一房，杜绝旧正文借新窗口复活。 */
function carryWindowOf(saved, now) {
  const at = Date.parse(String(saved?.rotatedAt ?? ''))
  const active = Number.isFinite(at)
    && Number(saved?.turns ?? 0) < CARRY_TURNS
    && now - at <= CARRY_DAYS * 86_400_000
  return {
    active,
    rotatedAt: Number.isFinite(at) ? at : 0,
    rotatedFrom: String(saved?.rotatedFrom ?? ''),
  }
}

/**
 * 刚换过房的那段窗口还在不在：8 轮内、3 天内，附带上一房 id（#31）。
 */
export async function rotateWindow(root = rootDir(), now = Date.now(), read = readJson) {
  const saved = (await read(homeFile(root), null)) ?? {}
  return carryWindowOf(saved, now)
}

export async function activeCarry(root = rootDir(), now = Date.now(), read = readJson) {
  const saved = (await read(homeFile(root), null)) ?? {}
  const text = String(saved?.carry ?? '').trim()
  if (!text) return ''
  return carryWindowOf(saved, now).active ? text : ''
}
