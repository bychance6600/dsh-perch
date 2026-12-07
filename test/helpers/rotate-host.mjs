import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { paths, writeAtomic } from '../../lib/store.js'

// 默认的屋子：turns 39 + 默认 rotateAfter 40，这一轮说完就该换。
export const HOME = { wsId: 'ws-house', sessionId: 's-house', title: '跟她说话', preset: 'standard', turns: 39 }

export function homePath(root) {
  return join(paths(root).root, 'home.json')
}
export async function seedHome(root, extra = {}) {
  await writeAtomic(homePath(root), JSON.stringify({ ...HOME, ...extra }, null, 2))
  return homePath(root)
}
export async function readHome(root) {
  return JSON.parse(await readFile(homePath(root), 'utf8'))
}
// 假宿主：busy 照真宿主（这一轮还在跑），stopActivity 不为 true 就抛 WorkspaceActiveSessionError。

export function fakeHost({ sessions = [], ids = [], busy = false, archive, finishTurn = true, replyText = '嗯。' } = {}) {
  const calls = { create: [], rename: [], archive: [], seq: [] }
  const ws = { id: 'ws-house', path: '/x', title: '她的家', sessionIds: [...sessions], archivedSessionIds: [] }
  let n = 0
  const listeners = []
  const ctx = {
    calls,
    get: (k) => (k === 'workspaceRegistry' ? ctx.workspaceRegistry : undefined),
    sessionController: {
      async create(o = {}) {
        calls.create.push(o)
        if (!o.workspaceId) return {} // 按 sessionId 复用已有会话：宿主不新建，只回空对象
        n += 1
        const sessionId = ids.length ? ids.shift() : `s-${n}`
        ws.sessionIds.unshift(sessionId)
        calls.seq.push(`create:${sessionId}`)
        return { sessionId }
      },
      async rename(o) { calls.rename.push(o); calls.seq.push(`rename:${o.sessionId}`); return {} },
      // 2026-12-07 core-008：真宿主收下 prompt 之后一定会跑出一轮、最后发 turn/end。
      // 这个替身以前只 resolve 不发事件，于是 wakeIfBlank() 开的唤醒窗口永远不关
      // （关窗只认 turn/end 或 5 分钟 unref 定时器），在「全文件同进程」的隔离模式下
      // 污染后面所有文件：router 撞上 inWake() 会等满 WAKE_BUSY_WAIT_MS=60s，
      // 等 turn/end 的那条会等满 TURN_TIMEOUT_MS=120s。这里补上真宿主的那两步。
      // 需要「这一轮还没跑完」的用例传 finishTurn:false。
      async prompt(req = {}) {
        if (!finishTurn) return
        const session = { header: { id: req.sessionId }, id: req.sessionId }
        setImmediate(() => {
          ctx.emit(session, {
            type: 'assistant/message',
            data: { turn: 1, step: 1, message: { id: `m-${Date.now()}`, role: 'assistant', content: [{ type: 'text', text: replyText }] } },
          })
          ctx.emit(session, { type: 'turn/end', data: {} })
        })
      },
    },
    workspaceRegistry: {
      get: (id) => (id === ws.id ? ws : null),
      list: () => [ws],
      get archivedSessionIds() { return ws.archivedSessionIds },
      async archiveSession(sid, opts = {}) {
        calls.archive.push({ sid, opts })
        calls.seq.push(`archive:${sid}`)
        if (busy && opts.stopActivity !== true) throw new Error('WorkspaceActiveSessionError: 旧会话这一轮还没跑完')
        if (archive) return archive(sid, opts)
        ws.sessionIds = ws.sessionIds.filter((x) => x !== sid)
        ws.archivedSessionIds.push(sid)
        return {}
      },
    },
    // 事件总线：先订阅再投递要靠它验早到的 turn/end，也要能伪造别的回合的事件。
    on(name, fn) {
      if (name !== 'session/event') return () => {}
      listeners.push(fn)
      return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1) }
    },
    emit(session, event) { for (const fn of [...listeners]) fn(session, event) },
  }
  ctx.archived = ws.archivedSessionIds
  return ctx
}
