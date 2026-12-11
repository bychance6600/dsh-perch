#!/usr/bin/env node
/**
 * tools/replay-probe.mjs —— S3 冷恢复探针（真实版）
 *
 * 契约（与 dsh-perch-plan/tools/s3/README.md 对齐）：
 *   - 从 PERCH_REPLAY_DIR / --dir 指向的目录读样本：`backup.json`（旧版单文件，
 *     S3 现有样本）或 `dsh-perch-backups/<快照>/manifest.json`（新版目录快照）；
 *   - 旧形状在这里只做「摊成一份快照」的样本转换，再交给产品的 restoreSnapshot；
 *   - 从恢复后的根目录 readEvents + deriveSelf，不读 state.json / snapshot.json；
 *   - stdout 只输出一个 JSON：{ entries, lastTimestamp, identity:{owner_mid,owner_name} }。
 *
 * 只读：不写真实数据目录；restored/ 与临时快照用完整体删除。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SNAPSHOT_FORMAT, MANIFEST_NAME, restoreSnapshot } from '../lib/backup.js'
import { paths, readEvents, readJson } from '../lib/store.js'
import { deriveSelf } from '../lib/derive.js'

export class ReplayProbeError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ReplayProbeError'
  }
}

function readText(file, what) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    throw new ReplayProbeError(`${what} 读不出：${err.message}`)
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1)
  return raw
}

function readBackup(runDir) {
  const file = join(runDir, 'backup.json')
  if (!existsSync(file)) throw new ReplayProbeError('样本缺 backup.json：' + file)
  try {
    return JSON.parse(readText(file, 'backup.json'))
  } catch (err) {
    if (err instanceof ReplayProbeError) throw err
    throw new ReplayProbeError('backup.json 不是合法 JSON：' + err.message)
  }
}

/** 一条相对路径能不能安全地落盘（旧样本可能被人改过）。 */
function safeRel(rel) {
  if (typeof rel !== 'string' || !rel) return false
  if (rel.includes('\u0000') || rel.includes('\\') || rel.startsWith('/')) return false
  if (/^[A-Za-z]:/.test(rel)) return false
  return !rel.split('/').some((s) => s === '' || s === '.' || s === '..')
}

/**
 * 把旧版单文件备份摊成一份目录快照（只给探针用）。
 * 产品本身不提供「旧格式恢复」；这里做的是样本搬运，让 S3 的旧样本还能跑冷恢复。
 */
function materializeLegacyBackup(bundle, runDir) {
  const dir = join(runDir, 'dsh-perch-backups', 'probe-snapshot')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })

  const files = []
  let bytes = 0
  const list = Array.isArray(bundle?.files) ? bundle.files : []
  for (const f of list) {
    if (!f || !safeRel(f.path) || typeof f.data !== 'string') {
      throw new ReplayProbeError('备份里有文件记录缺 path / data，或者路径可疑')
    }
    const buf = f.enc === 'base64' ? Buffer.from(f.data, 'base64') : Buffer.from(f.data, 'utf8')
    const dest = join(dir, ...f.path.split('/'))
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, buf)
    files.push({ path: f.path, size: buf.length })
    bytes += buf.length
  }
  if (!files.some((f) => f.path === 'events.jsonl')) {
    throw new ReplayProbeError('备份里没有事件流（events.jsonl）')
  }
  const events = readText(join(dir, 'events.jsonl'), 'events.jsonl').split('\n').filter((l) => l.trim()).length
  const manifest = {
    format: SNAPSHOT_FORMAT,
    schema: Number(bundle?.schema ?? 1),
    createdAt: String(bundle?.createdAt ?? new Date().toISOString()),
    source: 'replay-probe',
    files,
    skipped: [],
    bytes,
    events,
    fileCount: files.length,
  }
  writeFileSync(join(dir, MANIFEST_NAME), JSON.stringify(manifest, null, 2), 'utf8')
  return dir
}

/**
 * 冷恢复一次，返回回放台要校验的三项。
 * @param {string} runDir 样本目录（含 backup.json 或 dsh-perch-backups/<快照>/）
 */
export async function coldRestoreProbe(runDir) {
  const restoredRoot = join(runDir, 'restored')
  const stagingRoot = join(runDir, 'dsh-perch-backups')
  let snapshotRef = ''
  let madeStaging = false

  rmSync(restoredRoot, { recursive: true, force: true })

  try {
    const legacy = join(runDir, 'backup.json')
    if (existsSync(legacy)) {
      const bundle = readBackup(runDir)
      const dir = materializeLegacyBackup(bundle, runDir)
      madeStaging = true
      snapshotRef = dir
    } else {
      const area = join(runDir, 'dsh-perch-backups')
      if (!existsSync(area)) throw new ReplayProbeError('样本缺 backup.json 或 dsh-perch-backups/<快照>/')
      const shots = readdirSync(area, { withFileTypes: true }).filter((e) => e.isDirectory())
      if (!shots.length) throw new ReplayProbeError('样本的 dsh-perch-backups 里没有快照目录')
      snapshotRef = join(area, shots[0].name)
    }

    const restored = await restoreSnapshot(snapshotRef, restoredRoot)
    if (!restored.ok) throw new ReplayProbeError('恢复失败：' + (restored.why || '未知原因'))

    const read = await readEvents(restoredRoot)
    if (read.skipped > 0) {
      throw new ReplayProbeError('恢复后事件流有 ' + read.skipped + ' 行无法解析，拒绝给出假结果')
    }
    if (!read.events.length) throw new ReplayProbeError('恢复后事件流为空')

    const owner = await readJson(paths(restoredRoot).owner, null)
    if (!owner || typeof owner !== 'object') throw new ReplayProbeError('恢复后缺 owner.json')
    const account = owner.account
    if (!account || typeof account !== 'object') {
      throw new ReplayProbeError('恢复后 owner.json 缺 account 身份字段')
    }

    const last = read.events[read.events.length - 1]
    // 必须真的走一次重放，证明这批事件能算出一个模型；模型本身不写进输出。
    const model = deriveSelf(read.events)
    if (!model || typeof model !== 'object') throw new ReplayProbeError('事件流重放没有产出模型')

    return {
      entries: read.events.length,
      lastTimestamp: last.ts ?? null,
      identity: {
        owner_mid: account.mid ?? null,
        owner_name: account.name ?? null,
      },
    }
  } finally {
    // 直接 --dir 跑时也不把恢复产物留在样本目录里；回放台自己也会整体删临时目录。
    rmSync(restoredRoot, { recursive: true, force: true })
    if (madeStaging) rmSync(stagingRoot, { recursive: true, force: true })
  }
}

export function resolveRunDir(argv = [], env = process.env) {
  const i = argv.indexOf('--dir')
  if (i >= 0 && argv[i + 1]) return argv[i + 1]
  return env.PERCH_REPLAY_DIR || process.cwd()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runDir = resolveRunDir(process.argv.slice(2))
  coldRestoreProbe(runDir)
    .then((result) => {
      process.stdout.write(JSON.stringify(result) + '\n')
    })
    .catch((err) => {
      console.error('回放探针失败：' + (err instanceof Error ? err.message : String(err)))
      process.exitCode = 1
    })
}
