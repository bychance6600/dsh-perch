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

export function fakeHost({ sessions = [], ids = [], busy = false, archive } = {}) {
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
      async prompt() {},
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
