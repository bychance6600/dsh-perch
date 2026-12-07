#!/usr/bin/env node
// 并发读探针（core-004 的证据工具）：一边按 --poll-ms 读同一个文件，一边连续 writeAtomic
// 写同一个文件，统计写丢了几次（抛错即算丢）。Windows 上 rename 覆盖被读句柄挡住会报
// EPERM/EACCES/EBUSY，重试预算用尽那次写就永久丢了——lib/store.js 的 RENAME_WAIT 就是这里。
//
// 零依赖、只写系统临时目录、不联网；文件名不以 .test.mjs 结尾，不会进 node --test。
// 用法：
//   node tools/probe-atomic-write.mjs [--writes 1000] [--poll-ms 1] [--store <store.js 路径>]
//   --store 指到另一份 checkout，就能用同一个探针量「改前 / 改后」的丢写次数。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const arg = (n, def) => {
  const i = process.argv.indexOf('--' + n)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def
}

const writes = Number(arg('writes', '1000'))
const pollMs = Number(arg('poll-ms', '1'))
const storePath = arg('store', fileURLToPath(new URL('../lib/store.js', import.meta.url)))

const { writeAtomic } = await import(pathToFileURL(storePath).href)
if (typeof writeAtomic !== 'function') {
  console.error(`探针：${storePath} 里没有导出 writeAtomic`)
  process.exit(2)
}

const root = await mkdtemp(join(tmpdir(), 'perch-atomic-probe-'))
const file = join(root, 'home.json')
await writeFile(file, JSON.stringify({ n: 0 }, null, 2), 'utf8')

let reading = true
let reads = 0
const reader = (async () => {
  while (reading) {
    try {
      await readFile(file, 'utf8')
      reads += 1
    } catch {
      // 读不到的瞬间不算失败：探针量的是「写有没有丢」，不是「读有没有赢」
    }
    await new Promise((r) => setTimeout(r, pollMs))
  }
})()

const started = Date.now()
let lost = 0
let slowestWriteMs = 0
const codes = {}
for (let i = 1; i <= writes; i++) {
  const t0 = Date.now()
  try {
    await writeAtomic(file, JSON.stringify({ n: i }, null, 2))
  } catch (err) {
    lost += 1
    const code = String(err?.code ?? err?.name ?? 'unknown')
    codes[code] = (codes[code] ?? 0) + 1
  }
  slowestWriteMs = Math.max(slowestWriteMs, Date.now() - t0)
}
reading = false
await reader
await rm(root, { recursive: true, force: true })

console.log(JSON.stringify({
  store: storePath,
  writes,
  pollMs,
  reads,
  lost,
  codes,
  slowestWriteMs,
  elapsedMs: Date.now() - started,
}))
