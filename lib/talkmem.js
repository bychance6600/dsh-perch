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

/** 会话归属：哪一条渠道上的哪一种会话。缺一项就不算，退回「共享」那一桶。 */
export function normalizeWhere(where) {
  if (!where || typeof where !== 'object') return null
  const channel = String(where.channel ?? '').trim().slice(0, 16)
  const kind = String(where.kind ?? '').trim().slice(0, 8)
  const conversationId = String(where.conversationId ?? '').trim().slice(0, 64)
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

function cut(s) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > TALK_SNIPPET ? t.slice(0, TALK_SNIPPET - 1) + '…' : t
}

/**
 * 记一轮。her 为空也记（"他没说话"本身也是那天的样子），但只留 he 那句。
 *
 * where（团队 #31）：这一轮属于哪条会话（渠道 + 私聊/群 + 会话 id）。
 * 带归属的条目只给**同一条会话**读，不进共享那一桶——QQ 私聊的原话不能
 * 串给群聊、访客和唤醒轮。不传 where 就是老的「共享」条目（DSH 侧栏、/say）。
 */
export async function addExchange(root = rootDir(), { me, her, where } = {}) {
  const a = cut(me)
  if (!a) return { ok: false, kept: 0 }
  const w = normalizeWhere(where)
  try {
    const saved = await readJson(file(root), null)
    const list = Array.isArray(saved?.list) ? saved.list : []
    const entry = { at: new Date().toISOString(), me: a, her: cut(her) }
    if (w) entry.where = w
    list.push(entry)
    const trimmed = trimList(list)
    await writeAtomic(file(root), JSON.stringify({ list: trimmed }, null, 2))
    return { ok: true, kept: trimmed.length }
  } catch {
    return { ok: false, kept: 0 }
  }
}

/** 两桶分开裁：共享桶、每个会话各留 TALK_KEEP 轮，最多 TALK_THREADS_MAX 个会话。
 *  预算 4 轮 × 2 方 × 160 字 = 1280 字。 */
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

/**
 * 读某一条会话自己的最近 N 轮（团队 #31）：渠道 + 类型 + 会话 id 三项都要对上。
 */
export async function recentExchangesFor(root = rootDir(), where = {}, n = TALK_KEEP) {
  const w = normalizeWhere(where)
  if (!w) return []
  const key = whereKey(w)
  const list = await readList(root)
  return list.filter((r) => r?.where && whereKey(r.where) === key).slice(-Math.max(1, n))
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
