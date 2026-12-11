/**
 * move.js —— 把一个家整体搬到另一块盘
 *
 * 用户要的只是「别把我的数据留在 C 盘」，所以这里做的是复制搬家，不是移动硬盘式剪切。
 * 四条不变式，任何一条不成立都按「没搬过」处理：
 *   1. **不删**。搬完旧目录整体改名到备份区的 `moved-<时间戳>/`，和重置一样只封存。
 *   2. **复制要验**。逐文件比对相对路径与字节数；对不上就中止，并且**不写指针**。
 *   3. **指针在数据目录之外**（`~/.dsh-perch-location.json`），否则搬家时会被一起搬走。
 *   4. **失败不写指针**。指针没写就等于没迁过，下次启动还在老地方，数据完好。
 *
 * 宿主侧两件事（收掉旧工作区、归档旧会话）是 best-effort：宿主没这些接口时只记一行
 * 日志，不影响搬文件本身；文件搬对了，重启后按新路径重建工作区。
 *
 * 2026-12-11（块A-3）：搬家的安全逻辑没变，代码与注释重写；不再依赖已删除的 retire.js。
 */

import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path'
import { paths, rootDir, writeAtomic } from './store.js'
import { locationFile, invalidateLocation, defaultRoot } from './locate.js'
import { backupArea, stamp } from './backup.js'
import { retireHomeSessions } from './reset.js'

/** 这些子目录不搬：日志只对这台机器有用；备份里不该再套备份。 */
const SKIP_DIRS = new Set(['logs', 'backups', 'dsh-perch-backups', 'node_modules'])

/** 统一成小写、去掉尾分隔符的绝对路径，用于包含关系判断。 */
function norm(p) {
  let s = resolve(String(p ?? ''))
  while (s.length > 1 && (s.endsWith(sep) || s.endsWith('/'))) s = s.slice(0, -1)
  return s.toLowerCase()
}

/** a 是不是 b 的子路径（含相等）。 */
function inside(a, b) {
  const x = norm(a)
  const y = norm(b)
  if (x === y) return true
  return x.startsWith(y.endsWith(sep) ? y : y + sep)
}

/**
 * 检查目标能不能当新的数据目录。**不建目录、不动文件**，纯判断。
 * 返回 `{ok, why, from, target}`。
 */
export async function planMove(root = rootDir(), target = '') {
  const from = resolve(String(root ?? ''))
  const raw = String(target ?? '').trim()
  const out = { ok: false, why: '', from, target: '' }

  if (!raw) {
    out.why = '没有选目标文件夹'
    return out
  }
  if (!isAbsolute(raw)) {
    out.why = '目标必须是绝对路径（形如 D:\\她的家）'
    return out
  }

  // 用户点选的是「一个文件夹」，我们在里面建 `dsh-perch` 子目录——
  // 不把整个数据目录直接铺在他选的文件夹里，免得和他自己的东西混在一起。
  let dir = resolve(raw)
  let st = null
  try {
    st = await fs.stat(dir)
  } catch {
    out.why = '这个文件夹不存在'
    return out
  }
  if (!st.isDirectory()) {
    out.why = '这个路径不是文件夹'
    return out
  }

  // 已经是数据目录本身（里面有 events.jsonl）就原地搬进去，不再套一层。
  let asRoot = dir
  let isAlreadyRoot = false
  try {
    isAlreadyRoot = (await fs.stat(join(dir, 'events.jsonl'))).isFile()
  } catch {
    isAlreadyRoot = false
  }
  if (!isAlreadyRoot) {
    const sub = join(dir, 'dsh-perch')
    try {
      const s = await fs.stat(sub)
      if (!s.isDirectory()) {
        out.why = '目标里有个同名的 dsh-perch，但不是文件夹'
        return out
      }
      // 已有 dsh-perch 目录：空就用，非空就拒绝（绝不覆盖别人的东西）。
      if ((await fs.readdir(sub)).length) {
        out.why = '这个文件夹里已经有一个 dsh-perch 且不是空的，换一个吧'
        return out
      }
      asRoot = sub
    } catch {
      asRoot = sub
    }
  }

  if (inside(asRoot, from)) {
    out.why = '不能搬到她现在住的地方里面'
    return out
  }
  if (inside(from, asRoot)) {
    out.why = '不能搬到她现在住的地方的上级——那样会连她自己一起套进去'
    return out
  }
  if (norm(asRoot) === norm(defaultRoot()) && norm(from) === norm(defaultRoot())) {
    out.why = '她本来就在这个位置'
    return out
  }

  try {
    if (!(await fs.stat(from)).isDirectory()) {
      out.why = '现在的数据目录不是一个文件夹'
      return out
    }
  } catch {
    out.why = '找不到现在的数据目录'
    return out
  }

  out.ok = true
  out.target = asRoot
  return out
}

/** 递归收集要搬的文件（相对路径 + 字节数），跳过 SKIP_DIRS。 */
async function collect(base) {
  const out = []
  async function walk(dir, rel) {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const e of entries) {
      const abs = join(dir, e.name)
      const r = rel ? join(rel, e.name) : e.name
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue
        await walk(abs, r)
        continue
      }
      if (!e.isFile()) continue
      out.push({ rel: r, size: (await fs.stat(abs)).size })
    }
  }
  await walk(base, '')
  return out
}

/**
 * 搬。顺序：校验目标 → 复制 → 验字节 → 写指针 → 收宿主旧账 → 旧目录改名封存。
 * 任何一步在「写指针」之前失败，都等于没迁过（原来的数据一个字节没动）。
 */
export async function moveRoot(ctx, { root = rootDir(), target = '', log } = {}) {
  const plan = await planMove(root, target)
  if (!plan.ok) return { ok: false, why: plan.why, from: plan.from, to: '' }

  const from = plan.from
  const to = plan.target
  if (norm(from) === norm(to)) return { ok: false, why: '她本来就在这个位置', from, to: '' }

  let files = []
  try {
    files = await collect(from)
  } catch (err) {
    return { ok: false, why: `读不到现在的数据目录：${String(err?.message ?? err).slice(0, 120)}`, from, to: '' }
  }
  if (!files.length) return { ok: false, why: '现在的数据目录里没有东西可搬', from, to: '' }

  // ---- 1. 复制 ----
  try {
    await fs.mkdir(to, { recursive: true })
    for (const f of files) {
      const dst = join(to, f.rel)
      await fs.mkdir(dirname(dst), { recursive: true })
      await fs.copyFile(join(from, f.rel), dst)
    }
  } catch (err) {
    // 复制中途失败：把半成品目录改名挪开，绝不留一个「半个她」在目标位置。
    const half = `${to}.partial-${Date.now()}`
    await fs.rename(to, half).catch(() => {})
    return {
      ok: false,
      why: `复制到一半失败：${String(err?.message ?? err).slice(0, 160)}。目标里留下的是半成品，已改名为 ${half}，现在的数据一个字节没动。`,
      from,
      to: '',
    }
  }

  // ---- 2. 验字节 ----
  const bad = []
  for (const f of files) {
    try {
      const s = await fs.stat(join(to, f.rel))
      if (!s.isFile() || s.size !== f.size) bad.push(f.rel)
    } catch {
      bad.push(f.rel)
    }
  }
  if (bad.length) {
    return {
      ok: false,
      why: `${bad.length} 个文件复制后对不上（例如 ${bad[0]}）。指针没有改，她现在还在老地方。`,
      from,
      to: '',
    }
  }

  // ---- 3. 写指针（这一刻起才算迁了）----
  try {
    await fs.mkdir(dirname(locationFile()), { recursive: true })
    await writeAtomic(locationFile(), JSON.stringify({ root: to, movedAt: new Date().toISOString(), from }, null, 2))
  } catch (err) {
    return {
      ok: false,
      why: `文件都复制好了，但记不下新位置：${String(err?.message ?? err).slice(0, 120)}。把 ${to} 删了重试。`,
      from,
      to: '',
    }
  }
  invalidateLocation()

  // ---- 4. 宿主侧：旧工作区注册与旧会话（best-effort）----
  let stranded = ''
  try {
    // 旧的工作区注册指向老路径，留着会在侧栏里变成一个空壳。
    const reg = ctx?.get?.('workspaceRegistry') ?? ctx?.workspaceRegistry
    if (typeof reg?.list === 'function') {
      const list = reg.list()
      const oldHome = join(from, 'home')
      const hit = list.find((w) => w?.path && norm(w.path) === norm(oldHome))
      const ctrl = ctx?.get?.('workspaceController') ?? ctx?.workspaceController
      if (hit && typeof ctrl?.delete === 'function') {
        const id = String(hit.id ?? hit.workspaceId ?? '')
        if (id) await ctrl.delete({ workspaceId: id })
      }
    }
  } catch (err) {
    log?.(`旧工作区没收掉：${String(err?.message ?? err).slice(0, 120)}`)
  }
  try {
    const r = await retireHomeSessions(ctx, { root: from, log })
    if (!r.ok) stranded = r.why
  } catch (err) {
    stranded = String(err?.message ?? err).slice(0, 120)
  }

  // ---- 5. 旧目录改名封存（不删）----
  const old = join(backupArea(from), `moved-${stamp(new Date())}`)
  let movedTo = ''
  try {
    await fs.mkdir(dirname(old), { recursive: true })
    await fs.rename(from, old)
    movedTo = old
  } catch (err) {
    // 改名失败不算迁移失败：新位置已生效，老目录留着只是多占一份空间。
    log?.(`旧目录没能改名封存（位置 ${from}）：${String(err?.message ?? err).slice(0, 120)}`)
  }

  return {
    ok: true,
    why: '',
    from,
    to,
    files: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0),
    oldDir: movedTo || from,
    oldDirMoved: Boolean(movedTo),
    stranded,
    note: '重启 DSH 之后她才会在新位置醒过来。老目录没删，改名收在旁边的 dsh-perch-backups 里。',
  }
}

/** 现在住在哪、能不能立刻搬（给 GET /move 用）。 */
export async function moveStatus(root = rootDir()) {
  const p = paths(root)
  let files = 0
  let bytes = 0
  try {
    const list = await collect(p.root)
    files = list.length
    bytes = list.reduce((n, f) => n + f.size, 0)
  } catch {
    /* 目录还不存在就等于 0 */
  }
  return {
    root: p.root,
    locationFile: locationFile(),
    defaultRoot: defaultRoot(),
    moved: norm(p.root) !== norm(defaultRoot()),
    files,
    bytes,
    relative: relative(homedir(), p.root) || '',
  }
}
