/**
 * backup.js —— 备份是「把整个家抄一份」，不是导出一个文件
 *
 * 备份 = 目录快照：整个数据目录复制到数据目录之外的
 * `<root 父级>/dsh-perch-backups/backup-<时间戳>/`，每份带 `manifest.json`
 * （文件数、总字节、事件条数、跳过项）。不搬 logs/、backups/、node_modules/；
 * 符号链接不搬，但会记进 skipped。放在数据目录外是因为：reset 改名封存时不能把
 * 备份一起带走，用户误删数据目录时备份也得还在。
 *
 * 恢复 = 先封存当前（`pre-restore-<时间戳>/`，一个字节不删）→ 复制快照回来 →
 * 按 manifest 校验（文件集合、逐文件字节、事件条数）→ 不过就自动回退。
 * 旧的单文件 .json 备份不再生成，列表里只标「旧格式备份，不支持恢复」。
 */

import { promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { rootDir } from './store.js'
import { EVENT_SCHEMA_VERSION } from './schema.js'
/** 快照清单里写的格式标记。字段结构变了就换它。 */
export const SNAPSHOT_FORMAT = 'dsh-perch-snapshot/1'
export const BACKUP_DIR_NAME = 'dsh-perch-backups'
export const MANIFEST_NAME = 'manifest.json'

/** 不搬的目录（相对数据目录根）。 */
const SKIP_DIRS = new Set(['logs', 'backups', BACKUP_DIR_NAME, 'node_modules'])

function p2(n) {
  return String(n).padStart(2, '0')
}

/** 快照目录名的时间戳：`YYYYMMDD-HHMMSS`（人一眼能读）。 */
export function stamp(now = new Date()) {
  return (
    `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}` +
    `-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`
  )
}

/** 备份区：数据目录的同级，不跟着数据目录被搬走/删掉。 */
export function backupArea(root = rootDir()) {
  return join(dirname(resolve(String(root ?? '.'))), BACKUP_DIR_NAME)
}

/** 快照目录名：`backup-<时间戳>`。 */
export function snapshotName(now = new Date()) {
  return `backup-${stamp(now)}`
}

/** 目录已存在就加序号，直到空位（同一秒内备份两次会撞名）。 */
async function uniqueDir(base, name) {
  let target = join(base, name)
  for (let i = 2; i <= 99; i += 1) {
    try {
      await fs.stat(target)
      target = join(base, `${name}-${i}`)
    } catch {
      return target
    }
  }
  return join(base, `${name}-${Date.now()}`)
}

/** 统一成小写、去尾分隔符的绝对路径，用于包含关系判断。 */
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

/** 一条相对路径能不能安全地当文件路径用（备份可能被人改过）。 */
function safeRel(rel) {
  if (typeof rel !== 'string' || !rel) return false
  if (rel.includes('\u0000') || rel.includes('\\')) return false
  if (isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return false
  const segs = rel.split('/')
  return !segs.some((s) => s === '' || s === '.' || s === '..')
}

/** 数事件条数：一行一条，空行不算。 */
async function countEventLines(file) {
  try {
    const text = await fs.readFile(file, 'utf8')
    return text.split('\n').filter((l) => l.trim()).length
  } catch {
    return 0
  }
}

/**
 * 把 src 整棵树复制到 dst，同时记清单。
 * 失败就抛：调用方负责把这次建了一半的快照清掉（那是我们自己写的东西，不是用户的档）。
 */
async function copyTree(src, dst, manifest) {
  async function walk(dir, relDir) {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const e of entries) {
      const from = join(dir, e.name)
      const rel = relDir ? `${relDir}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) {
          manifest.skipped.push({ path: `${rel}/`, why: `不搬这个目录（${e.name}）` })
          continue
        }
        await walk(from, rel)
        continue
      }
      if (e.isSymbolicLink()) {
        manifest.skipped.push({ path: rel, why: '符号链接不搬' })
        continue
      }
      if (!e.isFile()) {
        manifest.skipped.push({ path: rel, why: '不是普通文件' })
        continue
      }
      // 清单文件会占用快照里的 manifest.json 这个名字，数据目录根上若真有同名文件就跳过。
      if (!relDir && e.name === MANIFEST_NAME) {
        manifest.skipped.push({ path: rel, why: '快照清单要用这个名字' })
        continue
      }
      const st = await fs.stat(from)
      const dest = join(dst, ...rel.split('/'))
      await fs.mkdir(dirname(dest), { recursive: true })
      await fs.copyFile(from, dest)
      const copied = await fs.stat(dest)
      if (copied.size !== st.size) {
        throw new Error(`${rel} 复制后字节数对不上（源 ${st.size}，目标 ${copied.size}）`)
      }
      manifest.files.push({ path: rel, size: st.size })
    }
  }
  await walk(src, '')
}

/**
 * 备份一次：在备份区建一个目录快照并写清单。
 * @returns {Promise<{ok:boolean, why?:string, dir?:string, name?:string, manifest?:object}>}
 */
export async function createSnapshot(root = rootDir(), { now = new Date() } = {}) {
  const src = resolve(String(root ?? ''))
  let st = null
  try {
    st = await fs.stat(src)
  } catch {
    return { ok: false, why: '找不到现在的数据目录，没法备份' }
  }
  if (!st.isDirectory()) return { ok: false, why: '现在的数据目录不是一个文件夹' }

  const area = backupArea(src)
  const name = snapshotName(now)
  const dir = await uniqueDir(area, name)
  await fs.mkdir(dir, { recursive: true })

  const manifest = {
    format: SNAPSHOT_FORMAT,
    schema: EVENT_SCHEMA_VERSION,
    createdAt: new Date(now).toISOString(),
    // 只记目录名，不记完整路径：清单会出现在列表与排障材料里。
    source: basename(src),
    files: [],
    skipped: [],
    bytes: 0,
    events: 0,
    fileCount: 0,
  }

  try {
    await copyTree(src, dir, manifest)
    manifest.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    manifest.fileCount = manifest.files.length
    manifest.bytes = manifest.files.reduce((n, f) => n + f.size, 0)
    manifest.events = await countEventLines(join(src, 'events.jsonl'))
    await fs.writeFile(join(dir, MANIFEST_NAME), JSON.stringify(manifest, null, 2), 'utf8')
  } catch (err) {
    // 只清掉这次新建的半成品快照；原数据目录一个字节没动。
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    return { ok: false, why: `备份到一半失败：${String(err?.message ?? err).slice(0, 200)}` }
  }

  return { ok: true, dir, name: basename(dir), manifest }
}

/** 读一份快照的清单；读不到、不是对象就返回 null。 */
export async function readManifest(dir) {
  try {
    const obj = JSON.parse(await fs.readFile(join(dir, MANIFEST_NAME), 'utf8'))
    return obj && typeof obj === 'object' ? obj : null
  } catch {
    return null
  }
}

/**
 * 列备份：读备份区里每份快照的清单，按时间倒序。
 * 旧的单文件 json 备份单独列在 legacy 里，并明确「不支持恢复」。
 */
export async function listSnapshots(root = rootDir()) {
  const area = backupArea(root)
  const snapshots = []
  const legacy = []

  let entries = []
  try {
    entries = await fs.readdir(area, { withFileTypes: true })
  } catch {
    return { area, snapshots, legacy }
  }

  for (const e of entries) {
    if (!e.isDirectory() || !e.name.startsWith('backup-')) continue
    const dir = join(area, e.name)
    const m = await readManifest(dir)
    if (!m || m.format !== SNAPSHOT_FORMAT) {
      snapshots.push({ name: e.name, ok: false, why: '清单读不出来，这份快照不完整' })
      continue
    }
    snapshots.push({
      name: e.name,
      ok: true,
      createdAt: String(m.createdAt ?? ''),
      schema: Number(m.schema ?? 0),
      files: Number(m.fileCount ?? (Array.isArray(m.files) ? m.files.length : 0)),
      bytes: Number(m.bytes ?? 0),
      events: Number(m.events ?? 0),
      skipped: Array.isArray(m.skipped) ? m.skipped.length : 0,
    })
  }
  snapshots.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || b.name.localeCompare(a.name))

  const oldDirs = new Set([area, join(resolve(String(root ?? '')), 'backups')])
  for (const dir of oldDirs) {
    let files = []
    try {
      files = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of files) {
      if (!e.isFile() || !/\.json$/i.test(e.name)) continue
      if (dir === area && e.name === MANIFEST_NAME) continue
      legacy.push({ name: e.name, legacy: true, note: '旧格式备份，不支持恢复' })
    }
  }

  return { area, snapshots, legacy }
}

/**
 * 校验一份快照：清单格式、路径安全、逐文件存在与字节数、事件条数、关键文件。
 * 只读快照，不碰当前数据目录。返回 `{ok, why, manifest, bytes, events}`。
 */
export async function checkSnapshot(dir) {
  const m = await readManifest(dir)
  if (!m) return { ok: false, why: '这份快照没有可读的清单（manifest.json）' }
  if (m.format !== SNAPSHOT_FORMAT) {
    return { ok: false, why: `快照格式是「${String(m.format ?? '（空）')}」，这个版本只认「${SNAPSHOT_FORMAT}」` }
  }
  const schema = Number(m.schema ?? 0)
  if (schema > EVENT_SCHEMA_VERSION) {
    return {
      ok: false,
      why: `这份备份来自更新的版本（事件格式 v${schema}，本程序认 v${EVENT_SCHEMA_VERSION}），装回去会丢字段`,
    }
  }
  if (!Array.isArray(m.files) || m.files.length === 0) {
    return { ok: false, why: '这份快照里一个文件都没有' }
  }

  let total = 0
  const seen = new Set()
  for (const f of m.files) {
    if (!f || !safeRel(f.path)) return { ok: false, why: `快照里的文件路径可疑：${String(f?.path ?? '（空）')}` }
    if (seen.has(f.path)) return { ok: false, why: `快照清单里重复了同一个路径：${f.path}` }
    seen.add(f.path)
    const full = join(dir, ...f.path.split('/'))
    let st
    try {
      st = await fs.stat(full)
    } catch {
      return { ok: false, why: `快照缺文件：${f.path}` }
    }
    if (!st.isFile()) return { ok: false, why: `快照里的 ${f.path} 不是文件` }
    if (st.size !== Number(f.size)) {
      return { ok: false, why: `${f.path} 的字节数对不上（清单 ${Number(f.size)}，实际 ${st.size}）` }
    }
    total += st.size
  }
  if (total !== Number(m.bytes)) {
    return { ok: false, why: `快照总字节对不上（清单 ${Number(m.bytes)}，实际 ${total}）` }
  }
  if (!seen.has('events.jsonl')) return { ok: false, why: '快照里没有 events.jsonl' }
  const events = await countEventLines(join(dir, 'events.jsonl'))
  if (events !== Number(m.events)) {
    return { ok: false, why: `事件条数对不上（清单 ${Number(m.events)}，实际 ${events}）` }
  }
  return { ok: true, why: '', manifest: m, bytes: total, events, schemaFrom: schema }
}

/** 把一次恢复复制出来的内容清掉；这些是复制品，不是用户的档。 */
async function clearRestored(root) {
  try {
    await fs.rm(root, { recursive: true, force: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, why: String(err?.message ?? err) }
  }
}

/** 恢复失败时：删半恢复内容 → 把 pre-restore 放回原位。 */
async function rollback(root, quarantine) {
  const cleared = await clearRestored(root)
  if (!cleared.ok) return { ok: false, why: `半恢复内容清不掉：${cleared.why}` }
  if (!quarantine) return { ok: true }
  try {
    await fs.rename(quarantine, root)
    return { ok: true }
  } catch (err) {
    return { ok: false, why: `旧档放不回去：${String(err?.message ?? err)}` }
  }
}

/** 把 ref（快照目录 / 快照名 / 清单对象）解析成备份区里的一个目录。 */
async function resolveSnapshotDir(ref, root) {
  const area = backupArea(root)
  let raw = ''
  if (typeof ref === 'string') raw = ref
  else if (ref && typeof ref === 'object') raw = String(ref.dir ?? ref.name ?? '')
  raw = raw.trim()
  if (!raw) return { ok: false, why: '没有指定要恢复哪一份备份' }

  const bare = !isAbsolute(raw) && !raw.includes('/') && !raw.includes('\\')
  const dir = resolve(bare ? join(area, raw) : raw)
  if (!inside(dir, area)) return { ok: false, why: '这个路径不在备份区里，拒绝恢复' }
  try {
    if (!(await fs.stat(dir)).isDirectory()) return { ok: false, why: '这份备份不是文件夹' }
  } catch {
    return { ok: false, why: '这份备份不在了' }
  }
  return { ok: true, dir }
}

/**
 * 恢复。顺序：找快照 → 先校验快照 → 当前档整体改名封存 → 复制回来 → 再校验 → 失败自动回退。
 *
 * `opts.beforeVerify(root)` 是给测试留的缝（复制完、校验前动一下盘），生产调用不传。
 * @returns {Promise<{ok:boolean, why?:string, restored?:number, bytes?:number, events?:number,
 *   quarantined?:string, rolledBack?:boolean, rollbackWhy?:string}>}
 */
export async function restoreSnapshot(ref, root = rootDir(), { now = new Date(), beforeVerify } = {}) {
  const target = resolve(String(root ?? ''))
  const found = await resolveSnapshotDir(ref, target)
  if (!found.ok) return { ok: false, why: found.why }

  // 先校验快照：不完整的备份根本不该碰当前档。
  const chk = await checkSnapshot(found.dir)
  if (!chk.ok) return { ok: false, why: `这份备份不完整，没法恢复：${chk.why}` }

  let hadOld = false
  try {
    hadOld = (await fs.stat(target)).isDirectory()
  } catch {
    hadOld = false
  }

  const quarantined = await quarantineDirFor(target, now)
  if (hadOld) {
    await fs.mkdir(dirname(quarantined), { recursive: true })
    try {
      await fs.rename(target, quarantined)
    } catch (err) {
      // 跨盘 / 被占用：不部分搬走，当前档原样还在。
      return { ok: false, why: `旧档搬不动（${String(err?.code ?? err)}），这次恢复什么都没改` }
    }
  }

  try {
    await fs.mkdir(target, { recursive: true })
    for (const f of chk.manifest.files) {
      const dest = join(target, ...f.path.split('/'))
      await fs.mkdir(dirname(dest), { recursive: true })
      await fs.copyFile(join(found.dir, ...f.path.split('/')), dest)
    }
    if (typeof beforeVerify === 'function') await beforeVerify(target)

    // 复制回来后再按同一份清单验一遍：恢复出来的必须是清单描述的那份档。
    const after = await checkSnapshotInPlace(target, chk.manifest)
    if (!after.ok) throw new Error(after.why)
  } catch (err) {
    const back = await rollback(target, hadOld ? quarantined : null)
    return {
      ok: false,
      why: `恢复没通过校验：${String(err?.message ?? err).slice(0, 200)}。${back.ok ? '已退回恢复前的档，一个字节没少。' : `回退也失败了：${back.why}`}`,
      rolledBack: back.ok,
      rollbackWhy: back.ok ? '' : back.why,
      quarantined: hadOld ? quarantined : '',
    }
  }

  return {
    ok: true,
    restored: chk.manifest.files.length,
    bytes: chk.bytes,
    events: chk.events,
    quarantined: hadOld ? quarantined : '',
    schemaFrom: chk.schemaFrom ?? 0,
    schemaTo: EVENT_SCHEMA_VERSION,
  }
}

/** 按已记下的清单校验刚恢复出来的目录（不再读快照里的清单，防止中途被换）。 */
async function checkSnapshotInPlace(root, manifest) {
  let total = 0
  for (const f of manifest.files) {
    const full = join(root, ...f.path.split('/'))
    let st
    try {
      st = await fs.stat(full)
    } catch {
      return { ok: false, why: `恢复后缺文件：${f.path}` }
    }
    if (!st.isFile()) return { ok: false, why: `恢复后的 ${f.path} 不是文件` }
    if (st.size !== Number(f.size)) return { ok: false, why: `恢复后的 ${f.path} 字节数对不上` }
    total += st.size
  }
  const events = await countEventLines(join(root, 'events.jsonl'))
  if (events !== Number(manifest.events)) {
    return { ok: false, why: `恢复后事件条数对不上（清单 ${Number(manifest.events)}，实际 ${events}）` }
  }
  return { ok: true, total, events }
}

/** 恢复时旧档搬去哪：备份区里的 `pre-restore-<时间戳>`，同一秒两次自动加序号。 */
export async function quarantineDirFor(root = rootDir(), now = new Date()) {
  const area = backupArea(root)
  const name = `pre-restore-${stamp(now)}`
  let target = join(area, name)
  for (let i = 2; i <= 99; i += 1) {
    try {
      await fs.stat(target)
      target = join(area, `${name}-${i}`)
    } catch {
      return target
    }
  }
  return join(area, `${name}-${Date.now()}`)
}
