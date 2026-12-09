/**
 * stickeradmin.js —— 表情包的可选管理（0.6.0）
 *
 * 主线是零维护：自动收、自动去重、300 张上限、30 天淘汰。这里只给「想自己管」的人
 * 三个动作：看数量、删一张、导一张。不做也不会少任何东西（规格 §三）。
 *
 * 规矩：
 *   · 只碰 `<root>/media/stickers/`（realpath 后比前缀），越界一律拒。
 *   · 导入复用 `collect`：同图不重复、超上限自己淘汰，不新写一套。
 *   · 不抛：坏输入返回 { ok:false, why }。
 */

import { realpathSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { collect, labelOf, listStickers, setLabel, STICKER_MAX } from './stickers.js'

function relSlash(root, abs) {
  return relative(root, abs).split(sep).join('/')
}

/** 库根的真实路径；还没建库时返回空串。 */
function baseOf(root) {
  try { return realpathSync(resolve(root, 'media', 'stickers')) } catch { return '' }
}

/** 列表：数量 + 上限 + 每条（相对路径/大小/最后动过/说明）。 */
export async function listForAdmin(root) {
  const items = await listStickers(root)
  const out = []
  for (const x of items) {
    out.push({ rel: relSlash(root, x.path), size: x.size, at: x.at, label: await labelOf(root, x.sha256) })
  }
  return { count: out.length, max: STICKER_MAX, items: out }
}

/** 删一张：只允许 `media/stickers/` 内已存在的文件。 */
export async function deleteSticker(root, rel) {
  const base = baseOf(root)
  if (base === '') return { ok: false, why: '库里还没有表情' }
  let abs
  try { abs = realpathSync(resolve(root, String(rel ?? '').trim())) } catch { return { ok: false, why: '这张不在库里' } }
  if (!(abs === base || abs.startsWith(base + sep))) return { ok: false, why: '路径不在表情库里' }
  try { if (!statSync(abs).isFile()) return { ok: false, why: '不是文件' } } catch { return { ok: false, why: '这张不在库里' } }
  await fs.rm(abs, { force: true })
  return { ok: true }
}

/** 导一张：body 是 base64；复用 collect 的去重/上限/淘汰。 */
export async function importSticker(root, opts = {}) {
  // opts 可能是 null（JSON body 就是 `null`）：默认值只对 undefined 生效，这里显式兜住。
  const s = String(opts?.data ?? '').trim()
  if (s === '') return { ok: false, why: '没有图' }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(s)) return { ok: false, why: '不是 base64' }
  const buf = Buffer.from(s, 'base64')
  if (!buf.length) return { ok: false, why: '没有图' }
  return collect({ root, buf, source: 'import' })
}

/** 给某张配一句说明：rel 必须在库内（realpath 校验），说明截到 40 字。 */
export async function setStickerLabel(root, rel, label) {
  const base = baseOf(root)
  if (base === '') return { ok: false, why: '库里还没有表情' }
  let abs
  try { abs = realpathSync(resolve(root, String(rel ?? '').trim())) } catch { return { ok: false, why: '这张不在库里' } }
  if (!(abs === base || abs.startsWith(base + sep))) return { ok: false, why: '路径不在表情库里' }
  try { if (!statSync(abs).isFile()) return { ok: false, why: '不是文件' } } catch { return { ok: false, why: '这张不在库里' } }
  const sha16 = /([a-f0-9]{16})_[^/\\]*\.[A-Za-z0-9]+$/i.exec(String(rel))?.[1]
  if (!sha16) return { ok: false, why: '认不出这张的编号' }
  return setLabel(root, sha16, label)
}
