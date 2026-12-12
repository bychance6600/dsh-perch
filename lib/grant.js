/**
 * grant.js —— 把一次「解禁裁决」真的写进事件流（0.7.5，2026-10-29）
 *
 * **dead（core-042 起不再人批）**：2026-12-12 主人拍板「人批 = 变相设置」，
 * 解锁改成 `unlock.js` 的 `autoUnlocked`（条件到了自己就会）。调度器的提问卡片、
 * 观测台的 `/decide` 路由都已删除，仓库里不再有调用方。
 * 函数与 schema 原样保留：旧账本里的 `grant` 事件仍要能读、能当已解锁认；
 * 若哪天真要用人批，先改设计文档，别直接把这个函数接回去。
 *
 * 历史上它把「点头」收在一条唯一写入路径上（会话里的提问卡片 + 观测台规则页），
 * 两个坑别删：
 *   1. `appendEvent` 的第二参是 ctx、第三参才是 root。传错位 → source 落回 'tool'
 *      → schema 以 NOT_HER_TYPE 拒收（她不能写系统事件），裁决永远写不进去。
 *   2. 批准之后必须立刻重写身份文档：她下一次开口就得看得见「这件事现在可以了」。
 */

import { appendEvent, readEvents, rootDir } from './store.js'
import { validateEvent } from './schema.js'
import { deriveSelf } from './derive.js'
import { loadConfig } from './settings.js'
import { refreshSelfDoc } from './selfdoc.js'

/**
 * 写下一条 `grant`（dead，core-042；见文件头）。
 *
 * @param {string} root
 * @param {object} opts
 * @param {string} opts.offerId 被裁决的申请 id（决定它不再出现在 pending 里）
 * @param {string} opts.rule 规则 id
 * @param {'approve'|'reject'} opts.verdict
 * @param {string} [opts.reason] 她的原话；空则用「可以。」/「这次不行。」
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function recordGrant(root = rootDir(), opts = {}) {
  const verdict = opts.verdict === 'approve' ? 'approve' : opts.verdict === 'reject' ? 'reject' : null
  if (!verdict) return { ok: false, error: 'verdict 只能是 approve 或 reject' }
  const offerId = String(opts.offerId ?? '')
  if (!offerId) return { ok: false, error: '申请 id 是空的' }

  const { config } = opts.config ? { config: opts.config } : await loadConfig(root)
  const { events } = await readEvents(root).catch(() => ({ events: [] }))
  const model = deriveSelf(events, config)
  const reason = String(opts.reason ?? '').trim()
  const text = reason || (verdict === 'approve' ? '可以。' : '这次不行。')
  const ctxArg = { day: model.day, stage: model.stage, source: 'system' }

  try {
    await appendEvent(
      validateEvent(
        {
          type: 'grant',
          text,
          grant: { rule: String(opts.rule ?? ''), offerId, verdict },
          day: model.day,
          stage: model.stage,
        },
        ctxArg,
      ),
      // 第二参是 ctx、第三参才是 root（0.7.4 的教训，见文件头）。
      ctxArg,
      root,
    )
  } catch (err) {
    return { ok: false, error: err?.message || '写入失败' }
  }

  if (verdict === 'approve') await refreshSelfDoc(root, { config }).catch(() => {})
  return { ok: true }
}

