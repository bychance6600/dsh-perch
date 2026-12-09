/**
 * stickers.js —— 她的表情库（0.6.0 表情包 · 核心层）
 *
 * 别人发来的表情/图片：收下、去重（sha256）、打上限（300 张）、淘汰（30 天没用就删）。
 * 她要发时：从库里挑一张。渠道无关——出站由渠道适配器翻译。
 *
 * 三条纪律：
 *   · 零依赖：sha256 用 node:crypto，其余文件系统内置。
 *   · 目录即索引：不引数据库、不落额外索引文件；列表从目录扫出来。
 *   · 不抛：坏输入返回 { ok:false, why }。
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { mediaDir, IMAGE_MIME, MAX_IMAGE_BYTES, sniffMime } from './media.js'

/** 库上限（张），超出淘汰最久没动过的。 */
export const STICKER_MAX = 300
/** 多少天没动过就淘汰。 */
export const STICKER_TTL_DAYS = 30

/** 表情库根目录：<root>/media/stickers/（不存在就建）。 */
export async function stickersRoot(root) {
  const dir = join(await mediaDir(root), 'stickers')
  await fs.mkdir(dir, { recursive: true })
  return dir
}

/** 内容指纹（去重键）。 */
export function sha256Of(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

// ---- 说明（每张一句，2026-12-09 云湄真机反馈：「给每张配一句，我挑起来才不像抽签」）----
// 存在 <root>/media/stickers/labels.json（sha16 → 一句话）；坏了当空，不影响收发。

/** 说明文件路径（库根不存在时也给出路径；写入时才建目录）。 */
export async function labelsPath(root) {
  return join(await stickersRoot(root), 'labels.json')
}

/** 读全部说明；文件坏了/没有/不是对象就是空对象。 */
export async function readLabels(root) {
  try {
    const raw = await fs.readFile(await labelsPath(root), 'utf8')
    const obj = JSON.parse(raw)
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
    return obj
  } catch {
    return {}
  }
}

/** 给某张配一句（按 sha16 前 16 位）；空说明拒。 */
export async function setLabel(root, sha16, label) {
  const key = String(sha16 ?? '').replace(/[^a-f0-9]/gi, '').slice(0, 16).toLowerCase()
  if (key.length !== 16) return { ok: false, why: '没有这张的编号' }
  // 按码点截，别把 emoji 代理对切一半；换行压成空格。
  const text = Array.from(String(label ?? '').trim().replace(/[\r\n]+/g, ' ')).slice(0, 40).join('')
  if (text === '') return { ok: false, why: '说明是空的' }
  const all = await readLabels(root)
  all[key] = text
  const file = await labelsPath(root)
  try {
    await fs.writeFile(file, JSON.stringify(all, null, 1), { mode: 0o600 })
    // mode 只在新建时看；已存在时补一次 chmod（Windows 上 chmod 不一定买账，失败不挡）。
    await fs.chmod(file, 0o600).catch(() => {})
  } catch (error) {
    return { ok: false, why: `说明没写进去：${error?.message ?? error}` }
  }
  return { ok: true, label: text }
}

/** 某张的说明；没有就是空串。 */
export async function labelOf(root, sha16) {
  const all = await readLabels(root)
  return String(all[String(sha16 ?? '').toLowerCase()] ?? '')
}

function dayKey(now) {
  const d = new Date(now)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return y + m + dd
}

function sanitizeSource(source) {
  const s = String(source ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16)
  return s || 'unknown'
}

/** 扫目录重建列表，按 mtime 记「最后一次动过」。 */
export async function listStickers(root) {
  const base = await stickersRoot(root)
  const out = []
  for (const day of await fs.readdir(base).catch(() => [])) {
    const dayPath = join(base, day)
    const st = await fs.stat(dayPath).catch(() => null)
    if (!st?.isDirectory()) continue
    for (const name of await fs.readdir(dayPath).catch(() => [])) {
      const m = /^([a-f0-9]{16})_([A-Za-z0-9_-]*)\.([A-Za-z0-9]+)$/.exec(name)
      if (!m) continue
      const p = join(dayPath, name)
      const fst = await fs.stat(p).catch(() => null)
      if (!fst) continue
      out.push({ path: p, sha256: m[1], source: m[2], ext: m[3], at: fst.mtime.toISOString(), size: fst.size })
    }
  }
  return out
}

/**
 * 收一张表情进库。同 sha256 已存在就跳过（不重写、不改 mtime）。
 *
 * @param {{root:string, buf:Buffer, source?:string, allow?:boolean, mime?:string, now?:number}} o
 */
export async function collect(o = {}) {
  const root = o.root
  if (!root) return { ok: false, why: '没有数据目录' }
  if (o.allow === false) return { ok: false, why: '不在白名单' }
  const buf = o.buf
  if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, why: '空文件' }
  if (buf.length > MAX_IMAGE_BYTES) {
    return { ok: false, why: `太大了（${(buf.length / 1048576).toFixed(1)}MB，上限 ${MAX_IMAGE_BYTES / 1048576}MB）` }
  }
  const mime = sniffMime(buf) ?? String(o.mime ?? '').trim()
  const ext = IMAGE_MIME[mime] ?? 'bin'
  const sha = sha256Of(buf)
  const prefix = sha.slice(0, 16)
  const base = await stickersRoot(root)
  await fs.chmod(base, 0o700).catch(() => {})
  // 去重是**库级**的，不按当天目录：同一张隔天再收到也算重复（审查 r1 BLOCK）。
  const all = await listStickers(root)
  if (all.some((x) => x.sha256 === prefix)) {
    return { ok: true, skipped: 'dup', sha256: sha, mime, ext }
  }
  const day = dayKey(o.now ?? Date.now())
  const dir = join(base, day)
  await fs.mkdir(dir, { recursive: true })
  await fs.chmod(dir, 0o700).catch(() => {})
  const target = join(dir, prefix + '_' + sanitizeSource(o.source) + '.' + ext)
  await fs.writeFile(target, buf, { mode: 0o600 })
  await prune({ root, now: o.now ?? Date.now() }).catch(() => {})
  return { ok: true, path: target, sha256: sha, mime, ext, size: buf.length }
}

/**
 * 从库里随机挑一张。挑到就把 mtime 刷新（=「用过」），供淘汰按 30 天算。
 * 2026-12-09：带上这张的说明（没配是空串），她挑的时候才知道是哪张脸。
 */
export async function pickOne(o = {}) {
  const list = await listStickers(o.root)
  if (!list.length) return null
  const rand = typeof o.rand === 'function' ? o.rand() : Math.random()
  const pick = list[Math.min(list.length - 1, Math.floor(rand * list.length))] ?? list[0]
  const now = new Date()
  await fs.utimes(pick.path, now, now).catch(() => {})
  return { ...pick, label: await labelOf(o.root, pick.sha256) }
}

/**
 * 淘汰：先删过期（超过 maxAgeDays 没动过），再按数量砍最老的一批。
 * @returns {{removed:number}}
 */
export async function prune(o = {}) {
  const root = o.root
  const maxCount = Number.isFinite(o.maxCount) ? Number(o.maxCount) : STICKER_MAX
  const maxAgeDays = Number.isFinite(o.maxAgeDays) ? Number(o.maxAgeDays) : STICKER_TTL_DAYS
  const now = o.now ?? Date.now()
  const list = await listStickers(root)
  const ageLimit = maxAgeDays * 24 * 60 * 60 * 1000
  const keep = []
  let removed = 0
  for (const it of list) {
    const age = now - Date.parse(it.at)
    if (Number.isFinite(age) && age > ageLimit) {
      await fs.rm(it.path, { force: true }).catch(() => {})
      removed += 1
    } else {
      keep.push(it)
    }
  }
  if (keep.length > maxCount) {
    keep.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    for (const it of keep.slice(0, keep.length - maxCount)) {
      await fs.rm(it.path, { force: true }).catch(() => {})
      removed += 1
    }
  }
  return { removed }
}
