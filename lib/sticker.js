/**
 * sticker.js —— send_sticker：她要发一张表情
 *
 * 为什么做成工具：发不发、发哪张，是她自己的判断（人格层的事）。
 * 工具只做一件事：把选择落成一行 `[表情]<库内路径>`，真发交给渠道适配器
 * （与 `bili_watch` 只抽帧、不碰播放器同一个思路）。
 *
 * 2026-12-09（云湄真机）：「库里有几张你不说，我就不知道我发出去的是什么脸」——
 * 每张可以配一句说明：挑的时候一起给她，发的时候也能顺手配。
 *
 * 三条规矩：
 *   · 只出标记行，不自己发消息、不碰渠道——渠道层只负责「把话送到」。
 *   · 路径必须落在 `<root>/media/stickers/` 内（realpath 后比前缀），越界一律拒。
 *   · 不引依赖。
 */

import { realpathSync, statSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { defineTool } from './tool.js'
import { rootDir } from './store.js'
import { pickOne, setLabel } from './stickers.js'

/** 绝对路径 → 相对 root 的斜杠路径（QQ 那边按 `media/...` 认）。 */
function relSlash(root, abs) {
  return relative(root, abs).split(sep).join('/')
}

/** 库根的真实路径；库还没建时返回空串。 */
function stickersBase(root) {
  try { return realpathSync(resolve(root, 'media', 'stickers')) } catch { return '' }
}

/**
 * 传进来的路径能不能发：必须在 `media/stickers` 内、真实存在、是文件。
 * 通过返回相对 root 的路径；不通过返回空串。
 */
export function safeStickerRel(root, want) {
  const base = stickersBase(root)
  if (base === '') return ''
  let abs
  try { abs = realpathSync(resolve(root, String(want ?? '').trim())) } catch { return '' }
  if (!(abs === base || abs.startsWith(base + sep))) return ''
  try { if (!statSync(abs).isFile()) return '' } catch { return '' }
  return relSlash(root, abs)
}

/** 从文件名里取 sha16（`<sha16>_<源>.<ext>`）；取不到返回空串。 */
function sha16Of(rel) {
  const m = /([a-f0-9]{16})_[^/\\]*\.[A-Za-z0-9]+$/i.exec(String(rel ?? ''))
  return m ? m[1].toLowerCase() : ''
}

/**
 * 注册 send_sticker。
 * @param {object} ctx dsh ctx
 * @param {object} deps { root }
 */
export function registerSendSticker(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  return ctx.tools.register(
    defineTool({
      name: 'send_sticker',
      description:
        '想发一张表情的时候用。不传路径就随手从库里挑一张；也可以传路径，发库里指定的那一张。' +
        '每张可以带一句说明（它是哪张脸）；传 label 就顺手给这张配上。' +
        '结果是一行 `[表情]<路径>`——把这一行原样放进你要说的话里，渠道那边会真的发出去。' +
        '库里还没有表情时，它返回空。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '库内某张的路径（media/stickers/ 下）；不传就随手挑一张' },
          label: { type: 'string', description: '给这张配一句说明（它会记住，下次挑到带出来）' },
        },
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            line: { type: 'string', description: '要原样放进话里的那一行；没发时是空串' },
            label: { type: 'string', description: '这张的说明；没配是空串' },
            note: { type: 'string', description: '机器状态，不是她的话' },
          },
          required: ['ok', 'line', 'label', 'note'],
        },
        render: (_args, out) => {
          if (!out.ok) return [{ type: 'text', text: `[没发：${out.note}]` }]
          const head = out.line
          const tail = out.label ? `\n（这张是：${out.label}）` : '\n（这张还没配说明）'
          return [{ type: 'text', text: head + tail }]
        },
      },
      async execute(args = {}) {
        const want = String(args?.path ?? '').trim()
        const label = String(args?.label ?? '').trim()
        if (want !== '') {
          const rel = safeStickerRel(root, want)
          if (rel === '') return { ok: false, line: '', label: '', note: '这张不在表情库里。' }
          let saved = ''
          if (label !== '') {
            const r = await setLabel(root, sha16Of(rel), label)
            saved = r.ok ? r.label : ''
          }
          return { ok: true, line: `[表情]${rel}`, label: saved, note: saved ? '发这张，说明记下了。' : '发这一张。' }
        }
        const pick = await pickOne({ root })
        if (!pick) return { ok: false, line: '', label: '', note: '库里还没有表情。' }
        // 挑出来的那张也走同一道校验：库内软链指向库外时照样拒（r1 NOTE-2）。
        const rel = safeStickerRel(root, pick.path)
        if (rel === '') return { ok: false, line: '', label: '', note: '这张不在表情库里。' }
        let saved = ''
        if (label !== '') {
          const r = await setLabel(root, sha16Of(rel), label)
          saved = r.ok ? r.label : ''
        }
        return {
          ok: true,
          line: `[表情]${rel}`,
          label: saved || pick.label || '',
          note: saved
            ? '随手挑了一张，说明记下了。'
            : (pick.label ? '随手挑了一张。' : '随手挑了一张（这张还没配说明）。'),
        }
      },
    }),
  )
}
