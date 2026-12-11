/**
 * reset.js —— 「重开一局」的唯一入口：封存旧的 + 收好宿主那边的旧会话 + 空出新的
 *
 * 三件事按顺序做，任何一步失败都不留半成品：
 *   1. 整个数据目录**改名**到备份区的 `reset-<时间戳>/`（同盘 rename，原子、瞬时不占双份空间）。
 *      改名失败就中止——绝不「复制一半再删旧的」。
 *   2. 把「钥匙」抄回新目录：`owner.json`（登录凭据）、`config.json`（这台机器怎么待她）、
 *      `.dev`。她是换了一辈子，不是换了台机器，钥匙还是同一把。
 *   3. 归档宿主侧栏里登记过的旧会话。宿主的记录在 `~/.dsh/storages/workspace.json`，
 *      不在数据目录里，所以必须单独处理：先读 `home.json`，改名之后再按 wsId / 路径找。
 *      宿主没有归档接口时如实说，不假装清空；归档失败也不影响「重开」本身。
 *
 * 事件流、日记、她说过的话都随第 1 步整体躺在备份区里，只改名、不删除。
 * 新目录里没有事件流，下次启动由 seed 重新落下「你刚开始存在」。
 *
 * 2026-12-11（块A-3）：原来单独的 retire.js 并进本文件；旧版 fish 目录迁移逻辑
 * 在本文件与 store.js 里已无残留（改名前缀只剩这里的 reset- / pre-restore-）。
 */

import { rename, mkdir, readdir, stat, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { rootDir, paths, readJson, readEvents } from './store.js'

function p2(n) {
  return String(n).padStart(2, '0')
}

/** 封存目录名的时间戳：`YYYYMMDD-HHMMSS`。 */
export function stamp(now = new Date()) {
  return (
    `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}` +
    `-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`
  )
}

/**
 * 重置的封存目录：数据目录同级的备份区，`reset-<时间戳>`。
 * 同一秒内重置两次会撞名，自动加序号直到空位（单测里就撞过）。
 */
export async function backupDirFor(root = rootDir(), now = new Date()) {
  const base = join(dirname(resolve(String(root ?? '.'))), 'dsh-perch-backups')
  const name = `reset-${stamp(now)}`
  let target = join(base, name)
  for (let i = 2; i <= 99; i += 1) {
    try {
      await stat(target)
      target = join(base, `${name}-${i}`)
    } catch {
      return target
    }
  }
  return join(base, `${name}-${Date.now()}`)
}

/** 状态库里大概有什么（给确认框显示「你将封存这些东西」）。 */
export async function describeState(root = rootDir()) {
  const p = paths(root)
  const out = { exists: false, events: 0, diaries: 0, reports: 0, hasHome: false, bytes: 0 }
  try {
    const st = await stat(p.root)
    out.exists = st.isDirectory()
  } catch {
    return out
  }
  const count = async (dir, filter) => {
    try {
      return (await readdir(dir)).filter(filter).length
    } catch {
      return 0
    }
  }
  out.diaries = await count(p.diaryDir, (n) => n.endsWith('.md'))
  out.reports = await count(p.outDir, (n) => n.endsWith('.md'))
  try {
    out.hasHome = (await readdir(p.root)).includes('home')
  } catch {}
  try {
    const ev = await stat(p.events)
    out.bytes = ev.size
    out.events = (await readEvents(root)).events.length
  } catch {}
  return out
}

/** 「钥匙」：重开一局不跟着人生一起封存的那几样。 */
const CARRIED = ['owner.json', 'config.json', '.dev']

/** 把钥匙从封存目录抄回新数据目录；抄失败不影响重置成功。 */
async function carryKeys(from, root, log) {
  for (const name of CARRIED) {
    try {
      const buf = await readFile(join(from, name))
      await mkdir(root, { recursive: true })
      await writeFile(join(root, name), buf)
    } catch (err) {
      if (String(err?.code ?? '') !== 'ENOENT') log?.(`钥匙没抄回来（${name}）：${String(err?.message ?? err)}`)
    }
  }
}

function pathKey(p) {
  return resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase()
}

/** 读她屋子里的 home.json（记录着 wsId / sessionId）。文件不在就返回 null。 */
export async function readHomeRecord(root = rootDir()) {
  try {
    return await readJson(join(paths(root).root, 'home.json'), null)
  } catch {
    return null
  }
}

/**
 * 把「她的家」里登记过的会话全部归档（宿主侧栏的旧对话）。
 *
 * @param {object} ctx 宿主上下文（cordis）
 * @param {object} opts
 * @param {string} opts.root 状态库根目录
 * @param {object} [opts.home] 提前读好的 home.json（resetAll 之后文件已经不在，调用方要先读）
 * @param {(m:string)=>void} [opts.log]
 * @returns {Promise<{ok:boolean, archived:string[], failed:string[], why:string}>}
 */
export async function retireHomeSessions(ctx, { root = rootDir(), home = null, log } = {}) {
  const out = { ok: false, archived: [], failed: [], why: '' }
  const reg = ctx?.get?.('workspaceRegistry') ?? ctx?.workspaceRegistry

  // 宿主没这个服务（老版本 / 精简内核）时明确说不，而不是假装清空了。
  if (typeof reg?.archiveSession !== 'function') {
    out.why = '宿主没有 workspaceRegistry.archiveSession，宿主侧没动'
    return out
  }

  const record = home ?? (await readHomeRecord(root))
  const dir = join(paths(root).root, 'home')

  // 先按 home.json 记的 wsId 找；找不到再按路径找（用户可能手动改过标题/重建过工作区）。
  let ws = null
  try {
    const list = typeof reg.list === 'function' ? reg.list() : []
    const wantId = String(record?.wsId ?? '')
    ws =
      (wantId ? list.find((w) => w && String(w?.id ?? w?.workspaceId ?? '') === wantId) : null) ??
      list.find((w) => w?.path && pathKey(w.path) === pathKey(dir)) ??
      null
  } catch {
    /* list 不可用就退到下面只归档 home.json 里那一条 */
  }

  const ids = new Set()
  if (Array.isArray(ws?.sessionIds)) {
    for (const id of ws.sessionIds) if (id) ids.add(String(id))
  }
  if (record?.sessionId) ids.add(String(record.sessionId))

  if (!ids.size) {
    out.ok = true
    out.why = '宿主侧没有登记她的会话'
    return out
  }

  for (const sid of ids) {
    try {
      await reg.archiveSession(sid, { stopActivity: true })
      out.archived.push(sid)
      continue
    } catch (err) {
      // 第二种调用形状：老宿主只收 sessionId。第二种也失败才算失败。
      try {
        await reg.archiveSession(sid)
        out.archived.push(sid)
        continue
      } catch (err2) {
        out.failed.push(sid)
        log?.(`归档会话 ${sid} 没成功：${String(err2?.message ?? err2 ?? err).slice(0, 120)}`)
      }
    }
  }

  out.ok = out.failed.length === 0
  if (!out.ok) out.why = `${out.archived.length} 条已归档，${out.failed.length} 条没归档成（下次仍可能看得见）`
  return out
}

/**
 * 执行重置。返回 {ok, movedTo, why, carried, archived, failed, retireWhy}。
 *
 * 顺序：先读 home.json（改名后就没了）→ 建封存目录的父目录 → rename → 抄钥匙 → 归档宿主会话。
 */
export async function resetAll(root = rootDir(), opts = {}) {
  const target = await backupDirFor(root, opts.now ?? new Date())
  const p = paths(root)

  let exists = false
  try {
    exists = (await stat(p.root)).isDirectory()
  } catch {
    return { ok: true, movedTo: '', why: '本来就没有档，等于已经重开了', carried: [], archived: [], failed: [] }
  }
  if (!exists) {
    return { ok: true, movedTo: '', why: '本来就没有档，等于已经重开了', carried: [], archived: [], failed: [] }
  }

  const home = opts.home ?? (await readHomeRecord(root))
  await mkdir(dirname(target), { recursive: true })

  try {
    // 同盘 rename：原子、不占双份空间。失败就中止，绝不部分搬走。
    await rename(p.root, target)
  } catch (err) {
    const code = String(err?.code ?? '')
    const hint =
      code === 'EXDEV'
        ? '状态库和备份区不在同一个盘，没法整体搬走'
        : code === 'EBUSY' || code === 'EPERM'
          ? '有文件正被占用，先把这个窗口关掉再试'
          : String(err?.message ?? err)
    return { ok: false, movedTo: '', why: hint, carried: [], archived: [], failed: [] }
  }

  await carryKeys(target, p.root, opts.log)
  const retired = await retireHomeSessions(opts.ctx, { root, home, log: opts.log })

  return {
    ok: true,
    movedTo: target,
    why: '',
    carried: CARRIED,
    archived: retired.archived,
    failed: retired.failed,
    retireWhy: retired.ok ? '' : retired.why,
  }
}
