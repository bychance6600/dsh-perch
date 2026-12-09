/**
 * attachments.js —— 渠道无关的统一附件对象（0.6.0 表情包 · 抽象层）
 *
 * 任何渠道进来的图片 / 表情 / 语音 / 文件，都先归一化成同一个形状，再交给上层
 * （表情库、路由器、提示词）。渠道适配器只负责「把自家消息翻成这个对象」，
 * 校验（路径在 media 内、大小上限）在这里做一次。
 *
 * 三条纪律：
 *   · 零依赖：只用 node 内置。
 *   · 路径必须落在 <root>/media/ 里，`..` 穿越一律拒。
 *   · 不抛：校验不过返回 { ok:false, why }。
 */

import { resolve, sep } from 'node:path'

/** 现在认识的附件类型。加新类型先改这里，渠道翻译跟着改。 */
export const ATTACHMENT_KINDS = ['image', 'sticker', 'voice', 'file']

/** 单张附件默认上限，与 media.js 的图上限一致。 */
export const MAX_ATTACHMENT_BYTES = 6 * 1024 * 1024

/** media 根的绝对路径（不建目录，只用来比对）。 */
function mediaBase(root) {
  return resolve(String(root ?? ''), 'media')
}

/** 某个绝对路径是否落在 root 的 media 目录内（防 `..` 穿越）。 */
export function isInsideMedia(root, absPath) {
  const base = mediaBase(root)
  const p = resolve(String(absPath ?? ''))
  return p === base || p.startsWith(base + sep)
}

/**
 * 把一条原始附件归一化成统一对象，并做校验。
 *
 * @param {object} raw 渠道给的原始形状（type/kind、localPath、mime、from、at、size、label、channel、sha256）
 * @param {{root?:string, maxBytes?:number}} [opts]
 * @returns {{ok:true, attachment:object} | {ok:false, why:string}}
 */
export function normalizeAttachment(raw = {}, opts = {}) {
  const fail = (why) => ({ ok: false, why })
  const root = opts.root
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MAX_ATTACHMENT_BYTES
  if (!root) return fail('没有数据目录')

  const kind = String(raw.kind ?? raw.type ?? '').trim()
  if (!ATTACHMENT_KINDS.includes(kind)) return fail('附件类型不认识：' + (kind || '(空)'))

  const localPath = String(raw.localPath ?? '').trim()
  if (!localPath) return fail('没有文件路径')
  const abs = resolve(localPath)
  if (!isInsideMedia(root, abs)) return fail('文件不在 media 里')

  const size = Number(raw.size ?? 0)
  if (size > maxBytes) {
    return fail(`附件太大（${(size / 1048576).toFixed(1)}MB，上限 ${maxBytes / 1048576}MB）`)
  }

  return {
    ok: true,
    attachment: {
      kind,
      channel: String(raw.channel ?? '').trim(),
      localPath: abs,
      mime: String(raw.mime ?? '').trim(),
      sha256: String(raw.sha256 ?? '').trim(),
      // 给提示词看的一行元数据（不进正文，只当一句 label）
      label: String(raw.label ?? '').trim().slice(0, 200),
      from: String(raw.from ?? '').trim(),
      at: String(raw.at ?? '').trim(),
      size: size > 0 ? size : 0,
    },
  }
}
