#!/usr/bin/env node
/**
 * tools/replay-probe.mjs —— S3 冷恢复探针（真实版）
 *
 * 契约（与 dsh-perch-plan/tools/s3/README.md 对齐）：
 *   - 从 PERCH_REPLAY_DIR / --dir 指向的目录读 `backup.json`；
 *   - 用产品自己的 restoreBackup 把备份恢复到该目录下的 `restored/`；
 *   - 从恢复后的根目录 readEvents + deriveSelf，不读 state.json / snapshot.json；
 *   - stdout 只输出一个 JSON 对象：
 *       { "entries": number, "lastTimestamp": string, "identity": { "owner_mid", "owner_name" } }
 *
 * 只读：不写真实数据目录，不写事件流；restored/ 是本次样本目录里的临时产物，由回放台整体删除。
 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { restoreBackup } from '../lib/backup.js'
import { paths, readEvents, readJson } from '../lib/store.js'
import { deriveSelf } from '../lib/derive.js'

export class ReplayProbeError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ReplayProbeError'
  }
}

function readBackup(runDir) {
  const file = join(runDir, 'backup.json')
  if (!existsSync(file)) throw new ReplayProbeError('样本缺 backup.json：' + file)
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    throw new ReplayProbeError('backup.json 读不出：' + err.message)
  }
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1)
  try {
    return JSON.parse(raw)
  } catch (err) {
    throw new ReplayProbeError('backup.json 不是合法 JSON：' + err.message)
  }
}

/**
 * 冷恢复一次，返回回放台要校验的三项。
 * @param {string} runDir 样本目录（含 backup.json）
 */
export async function coldRestoreProbe(runDir) {
  const backup = readBackup(runDir)
  const restoredRoot = join(runDir, 'restored')
  rmSync(restoredRoot, { recursive: true, force: true })

  try {
    const restored = await restoreBackup(backup, restoredRoot)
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
        owner_name: account.name ?? null
      }
    }
  } finally {
    // 直接 --dir 跑时也不把恢复产物留在样本目录里；回放台自己也会整体删临时目录。
    rmSync(restoredRoot, { recursive: true, force: true })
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
