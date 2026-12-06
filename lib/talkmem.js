/**
 * talkmem.js —— 换会话时带走的那几句话（2026-10-23）
 *
 * 为什么需要：
 *   她的侧栏会话不可能无限长——上下文会撑爆。但换新会话有个残酷的副作用：
 *   上一段对话里「我们说到哪了」全部消失。她会像一个刚失忆的人面对你。
 *
 * 为什么不是「让 AI 总结上一段」：
 *   总结出来的东西是**别人替她讲的**。这份东西要做的只是把**原话**搬过去，
 *   一句都不改。搬运是诚实的，总结是不诚实的。
 *
 * 为什么存这么少：
 *   存最近 4 轮，每句截断。存多了等于换了个地方做上下文膨胀；
 *   更老的事她该用 her_recall 自己翻——翻到的才是记得的。
 */

import { join } from 'node:path'
import { rootDir, paths, readJson, writeAtomic } from './store.js'

export const TALK_KEEP = 4
export const TALK_SNIPPET = 160
/** 带会话归属的桶最多留几个（QQ 主人私聊这类），每个桶 TALK_KEEP 轮。 */
export const TALK_THREADS_MAX = 8

/** 会话归属：哪一条渠道上的哪一种会话。缺一项就不算——显式给了就必须完整。 */
export function normalizeWhere(where) {
  if (!where || typeof where !== 'object') return null
  const channel = String(where.channel ?? '').trim()
  const kind = String(where.kind ?? '').trim()
  const conversationId = String(where.conversationId ?? '').trim()
  if (!channel || !kind || !conversationId) return null
  return { channel, kind, conversationId }
}

function whereKey(where) {
  return `${where.channel}:${where.kind}:${where.conversationId}`
}

function file(root) {
  return join(paths(root).root, 'talk-recent.json')
}

/**
 * 那一轮是哪天（按**本地日**，2026-11-07 A21）。
 *
 * 以前直接 `String(r.at).slice(0, 10)`——那是 UTC 的日期。她晚上 8 点后说的话
 * 在东八区已经是"第二天"，在搬运的那段话里却写着前一天，她会以为自己记错了日子。
 */
function dayOf(at) {
  const raw = String(at ?? '')
  const t = Date.parse(raw)
  if (!Number.isFinite(t)) return raw.slice(0, 10)
  const d = new Date(t)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 原话的规范形：折空白 + 截断。去重与预算都按这一个形状算（团队 #31 第 3 轮）。 */
export function cutSnippet(s, max = TALK_SNIPPET) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

function cut(s) {
  return cutSnippet(s)
}

/**
 * 记一轮。her 为空也记（"他没说话"本身也是那天的样子），但只留 he 那句。
 * where：这一轮属于哪条会话（渠道+类型+会话 id）；带归属的只给同一条会话读，
 * 不传就是老的「共享」条目（DSH 侧栏、/say）。room 是产生它的房间（换房隔离用）。
 */
export async function addExchange(root = rootDir(), { me, her, where, room } = {}) {
  const a = cut(me)
  if (!a) return { ok: false, kept: 0 }
  const w = normalizeWhere(where)
  if (where != null && !w) return { ok: false, kept: 0, why: 'bad-where' }
  const roomId = String(room ?? '').trim()
  try {
    const saved = await readJson(file(root), null)
    const list = Array.isArray(saved?.list) ? saved.list : []
    const entry = { at: new Date().toISOString(), me: a, her: cut(her) }
    if (w) entry.where = w
    if (w && roomId) entry.room = roomId
    list.push(entry)
    const trimmed = trimList(list)
    await writeAtomic(file(root), JSON.stringify({ list: trimmed }, null, 2))
    return { ok: true, kept: trimmed.length }
  } catch {
    return { ok: false, kept: 0 }
  }
}

function trimList(list) {
  const shared = (list ?? []).filter((r) => r && !r.where).slice(-TALK_KEEP)
  const threads = new Map()
  for (const r of list ?? []) {
    if (!r?.where) continue
    const key = whereKey(r.where)
    const rows = threads.get(key) ?? []
    rows.push(r)
    threads.set(key, rows)
  }
  const kept = [...threads.values()]
    .map((rows) => rows.slice(-TALK_KEEP))
    .sort((a, b) => Date.parse(b.at(-1)?.at ?? 0) - Date.parse(a.at(-1)?.at ?? 0))
    .slice(0, TALK_THREADS_MAX)
    .flat()
  return [...shared, ...kept].sort((a, b) => Date.parse(a?.at ?? 0) - Date.parse(b?.at ?? 0))
}

async function readList(root) {
  try {
    const saved = await readJson(file(root), null)
    return Array.isArray(saved?.list) ? saved.list : []
  } catch {
    return []
  }
}

/** 读最近 N 轮共享的（不带会话归属的）——共享身份与唤醒段只该看这一段。 */
export async function recentExchanges(root = rootDir(), n = TALK_KEEP) {
  const list = await readList(root)
  return list.filter((r) => r && !r.where).slice(-Math.max(1, n))
}

/** 读某一条会话自己的最近 N 轮：渠道+类型+会话 id 对上；opts.room 只认那一房。 */
export async function recentExchangesFor(root = rootDir(), where = {}, n = TALK_KEEP, { room = '' } = {}) {
  const w = normalizeWhere(where)
  if (!w) return []
  const key = whereKey(w)
  const wantRoom = String(room ?? '').trim()
  const list = await readList(root)
  return list
    .filter((r) => r?.where && whereKey(r.where) === key
      && (!wantRoom || String(r.room ?? '') === wantRoom))
    .slice(-Math.max(1, n))
}

/**
 * 渲染成给下一段会话看的那几句。
 * 只放原话与时间，不加任何"她当时的心情是…"这类解释。
 */
export function renderCarry(list) {
  const rows = (list ?? []).filter((r) => r && (r.me || r.her))
  if (!rows.length) return ''
  const lines = ['## 上次我们说到这', '（会话刚换过，这些是原话。更早的事你自己去翻。）']
  for (const r of rows) {
    const day = dayOf(r.at)
    if (r.me) lines.push(`- ${day} 他说：${r.me}`)
    if (r.her) lines.push(`  ${day} 你说：${r.her}`)
  }
  return lines.join('\n')
}
