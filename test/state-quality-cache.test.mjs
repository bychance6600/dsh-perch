/**
 * state-quality-cache.test.mjs —— 块 B-2（core-038）后的 /state 契约
 *
 * 这个文件原来守的是「判断漂移三个体检值」接进 /state 后的前缀缓存纪律
 * （账本没变不重算、前缀坏了回退全量）。判断表从 model 删掉后：
 *   - /state 不再产出 quality，也不再写 cache/consistency.json / novelty.json；
 *   - 旧缓存即使还在盘上，也不会被 /state 读取或改写。
 * 这条用真路由打，因为「接口形状」只有打一次才看得出来。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { appendEvent } from '../lib/store.js'
import { registerObserve } from '../lib/observe.js'

async function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'fish-qcache-'))
  try {
    writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
    return await fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function fakeCtx(routes) {
  return {
    get(name) {
      if (name === 'connection') return { requestRejection: () => null }
      if (name === 'webServer') return { register(ex) { routes.set(ex.path, ex.handler); return () => {} } }
      if (name === 'agents') return { get: () => null, list: () => [] }
      if (name === 'workspaceRegistry') return { list: () => [] }
      return undefined
    },
  }
}

async function getState(root) {
  const routes = new Map()
  registerObserve(fakeCtx(routes), { root })
  const handler = routes.get('/dsh-perch/state')
  assert.ok(handler, '/state 路由要注册上')
  const req = Object.assign(Readable.from([]), { method: 'GET', url: '/dsh-perch/state', headers: {} })
  let status = 0
  let text = ''
  const res = {
    writableEnded: false,
    writeHead(code) { status = code },
    end(chunk) { text = String(chunk ?? ''); res.writableEnded = true },
  }
  await handler(req, res)
  return { status, json: text ? JSON.parse(text) : null }
}

const CACHE = (root) => join(root, 'cache', 'consistency.json')
const NOVELTY = (root) => join(root, 'cache', 'novelty.json')

async function seed(root) {
  const lines = ['今天在想要不要把那句话收回来', '我又梦到那条河了', '下雨了，窗台上有水', '今天没有做梦']
  for (const text of lines) {
    await appendEvent({ type: 'utterance', text }, { day: 1, stage: 1, source: 'system' }, root)
  }
}

test('/state 不再产出 quality，也不写判断漂移缓存', () => withRoot(async (root) => {
  await seed(root)
  const first = await getState(root)
  assert.equal(first.status, 200)
  assert.equal('quality' in first.json, false, '/state 不再有 quality')
  assert.equal(existsSync(CACHE(root)), false, '不写 consistency 缓存')
  assert.equal(existsSync(NOVELTY(root)), false, '不写 novelty 缓存')

  // 第二次打：仍然不写、不读（盘上没有也不会去建）。
  const second = await getState(root)
  assert.equal(second.status, 200)
  assert.equal(existsSync(CACHE(root)), false)
  assert.equal(existsSync(NOVELTY(root)), false)
}))

test('盘上留着的旧质量缓存不会被 /state 读取或改写', () => withRoot(async (root) => {
  mkdirSync(join(root, 'cache'), { recursive: true })
  const old = JSON.stringify({ at: '2026-01-01T00:00:00.000Z', fingerprint: 'append-only-v1', data: { n: 1, lastId: 'ev_x', sum: 0, pairs: 0 } })
  writeFileSync(CACHE(root), old, 'utf8')
  writeFileSync(NOVELTY(root), JSON.stringify({ at: '2026-01-01T00:00:00.000Z', data: { n: 1, lastId: 'ev_x', day: '2026-01-01', value: { score: 1 } } }), 'utf8')

  await seed(root)
  const r = await getState(root)
  assert.equal(r.status, 200)
  assert.equal(readFileSync(CACHE(root), 'utf8'), old, '旧缓存一个字节都不该被改')
  assert.equal('quality' in r.json, false)
}))
