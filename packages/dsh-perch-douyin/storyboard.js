/**
 * storyboard.js —— 抖音分镜（A25）
 *
 * 一条视频不再只给三张截图：按格编号拼成一张故事板，每格左下角写时间码，
 * 整张图的像素数不超过预算（默认 480000）。她看故事板时知道每格对应第几秒；
 * 觉得哪一格看不清，就用 sampleId + cell 要那一格的原始采样画面。
 *
 * 三条纪律：
 *   · 这是一次观看的采样，不是整条视频——文本里必须这么说，不许说成"看完了"；
 *   · 零依赖：JPEG/PNG 不引库，ffmpeg 只负责把视频解成 rawvideo；拼图与编号的画法
 *     与 B 站看画面共用主包内核 lib/frames.js，这里只管抖音自己的抽帧、落盘与预算；
 *   · 永不抛：拉不到、解不开、写不进都返回 { ok:false, why }。
 *
 * 借的是思路（SAOS-3624 / dsh-video-storyboard，MIT）：格编号徽标、时间码、像素预算、
 * zoom 按 sampleId+cell 回原图。代码是自己写的——这里没有 jpeg-js，也不引入任何依赖。
 *
 * 2026-12-11（core-029）：拼板常量与绘图、PNG 编码收进 lib/frames.js，本文件改为 import
 * 并原样 re-export（使用方的 import 名不变）；BOARD_PREFIX / SOURCE_PREFIX 仍是本子包
 * 自己的 dy- 前缀，样本文件名约定不变。
 */

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import {
  PIXEL_BUDGET,
  MAX_ZOOMS,
  MAX_CALLS,
  MAX_INVALID,
  SAMPLE_TTL_MS,
  timecode,
  bestLayout,
  layoutCanvas,
  composeBoard,
  encodePng,
  pngSize,
} from '../../lib/frames.js'

export {
  PIXEL_BUDGET,
  MAX_ZOOMS,
  MAX_CALLS,
  MAX_INVALID,
  SAMPLE_TTL_MS,
  timecode,
  bestLayout,
  layoutCanvas,
  composeBoard,
  encodePng,
  pngSize,
}

export const BOARD_PREFIX = 'dy-board-'
export const SOURCE_PREFIX = 'dy-src-'

/**
 * 灰度拉普拉斯方差（4 邻域边缘能量）：越小越糊。
 * 每 2 个像素取一个样，零依赖纯整数算术；坏帧 / 尺寸不对返回 0，永不抛。
 * @param {{width:number,height:number,data:Buffer}} frame rgb24 帧
 */
export function sharpness({ width, height, data } = {}) {
  const w = Math.floor(Number(width) || 0)
  const h = Math.floor(Number(height) || 0)
  if (w < 3 || h < 3 || !data || data.length < w * h * 3) return 0
  let sum = 0
  let sum2 = 0
  let n = 0
  for (let y = 1; y < h - 1; y += 2) {
    const row = y * w
    for (let x = 1; x < w - 1; x += 2) {
      const i = row + x
      const g = (j) => data[j * 3] + data[j * 3 + 1] + data[j * 3 + 2]
      const lap = 4 * g(i) - g(i - w) - g(i + w) - g(i - 1) - g(i + 1)
      sum += lap
      sum2 += lap * lap
      n += 1
    }
  }
  if (!n) return 0
  const mean = sum / n
  const variance = sum2 / n - mean * mean
  return variance > 0 ? variance : 0
}

// ---- 抽帧 ----

/**
 * 用 ffmpeg 把某一秒解成 rgb24。width 固定，高按比例（-2 保证偶数）。
 * 只在这一个函数里碰子进程；测试可以整个换掉。
 */
export function extractFrame({ bin, input, time, width = 720 } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(bin || 'ffmpeg', [
        '-v', 'error',
        '-ss', String(Math.max(0, Number(time) || 0)),
        '-i', input,
        '-frames:v', '1',
        '-vf', 'scale=' + width + ':-2',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgb24',
        'pipe:1',
      ], { windowsHide: true })
    } catch (err) {
      resolve({ ok: false, why: String(err?.message ?? err).slice(0, 120) })
      return
    }
    const out = []
    let errText = ''
    child.stdout.on('data', (b) => out.push(b))
    child.stderr.on('data', (b) => { errText = (errText + b.toString('utf8')).slice(-400) })
    child.on('error', (err) => resolve({ ok: false, why: String(err?.message ?? err).slice(0, 120) }))
    child.on('close', (code) => {
      const data = Buffer.concat(out)
      if (code !== 0 || !data.length) {
        resolve({ ok: false, why: errText.trim().slice(0, 120) || ('ffmpeg 退出 ' + code) })
        return
      }
      const h = data.length / (width * 3)
      if (!Number.isInteger(h) || h < 2) {
        resolve({ ok: false, why: '解出来的画面尺寸不对' })
        return
      }
      resolve({ ok: true, width, height: h, data })
    })
  })
}

function sampleFile(dir, sampleId, ext) {
  return path.join(dir, BOARD_PREFIX + sampleId + '.' + ext)
}

/** 失效的故事板：连图带元数据一起清掉。 */
export async function pruneSamples(dir, { now = Date.now(), ttlMs = SAMPLE_TTL_MS } = {}) {
  let names = []
  try { names = await fs.readdir(dir) } catch { return 0 }
  let n = 0
  for (const name of names) {
    if (!name.startsWith(BOARD_PREFIX) || !name.endsWith('.json')) continue
    const full = path.join(dir, name)
    try {
      const rec = JSON.parse(await fs.readFile(full, 'utf8'))
      const at = Date.parse(rec?.at ?? '')
      if (!Number.isFinite(at) || now - at > ttlMs) {
        await fs.rm(full, { force: true }).catch(() => {})
        for (const cell of rec?.cells ?? []) await fs.rm(cell.src, { force: true }).catch(() => {})
        await fs.rm(path.join(dir, BOARD_PREFIX + rec?.sampleId + '.png'), { force: true }).catch(() => {})
        n += 1
      }
    } catch { /* 读不出来的留给下一次 */ }
  }
  return n
}

/**
 * 做一张故事板并落盘。
 * @param {{bin:string,input:string,duration:number,outDir:string,id:string,count?:number,
 *          budget?:number,extract?:Function,now?:number,ttlMs?:number}} o
 */
export async function makeStoryboard(o = {}) {
  const bin = o.bin
  const input = o.input
  const duration = o.duration ?? 0
  const outDir = o.outDir
  const id = o.id ?? ''
  const count = o.count ?? 6
  const budget = o.budget ?? PIXEL_BUDGET
  const extract = o.extract ?? extractFrame
  const now = o.now ?? Date.now()
  const ttlMs = o.ttlMs ?? SAMPLE_TTL_MS
  if (!input) return { ok: false, why: '没有视频文件' }
  if (!outDir) return { ok: false, why: '没有放图的地方' }
  const total = Math.max(2, Math.min(16, Math.floor(Number(count) || 6)))
  const sampleId = randomBytes(6).toString('hex')
  try {
    await fs.mkdir(outDir, { recursive: true })
    await pruneSamples(outDir, { now, ttlMs }).catch(() => {})
    const dur = Number(duration) > 0 ? Number(duration) : total
    const times = []
    for (let i = 0; i < total; i += 1) {
      // 均匀取在每一段的中间：避开片头黑场，也不把最后一帧压在结尾。
      times.push(Math.max(0, Math.min(dur - 0.05, (dur * (i + 0.5)) / total)))
    }
    const frames = []
    const usedTimes = []
    for (const t of times) {
      const got = await extract({ bin, input, time: t, width: 720 })
      if (got?.ok && got.data?.length) {
        frames.push({ width: got.width, height: got.height, data: got.data })
        usedTimes.push(t)
      }
    }
    if (frames.length < 2) return { ok: false, why: '只解出一帧，拼不成故事板' }
    const board = composeBoard({ frames, times: usedTimes, budget })
    const png = encodePng(board.width, board.height, board.buffer)
    const boardPath = sampleFile(outDir, sampleId, 'png')
    await fs.writeFile(boardPath, png)
    const cells = []
    for (let i = 0; i < frames.length; i += 1) {
      const f = frames[i]
      const srcPath = path.join(outDir, SOURCE_PREFIX + sampleId + '-' + (i + 1) + '.png')
      await fs.writeFile(srcPath, encodePng(f.width, f.height, f.data))
      cells.push({ ...board.cells[i], src: srcPath, score: sharpness(f) })
    }
    // 最糊的 1–2 格：糊度（拉普拉斯方差）升序取前两个，原图已落盘，直接带出去。
    const blurry = [...cells]
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
      .slice(0, Math.min(2, cells.length))
      .map(({ cell, time, timecode, src }) => ({ cell, time, timecode, src }))
    const rec = {
      sampleId,
      videoId: String(id ?? ''),
      at: new Date(now).toISOString(),
      ttlMs,
      pixelBudget: budget,
      board: boardPath,
      width: board.width,
      height: board.height,
      boardPixels: board.width * board.height,
      cells,
      blurry,
      zoomCount: 0,
      calls: 0,
      invalidCount: 0,
      closed: false,
      closedWhy: '',
    }
    await fs.writeFile(sampleFile(outDir, sampleId, 'json'), JSON.stringify(rec, null, 2))
    return {
      ok: true,
      sampleId,
      path: boardPath,
      cells,
      blurry,
      width: board.width,
      height: board.height,
      boardPixels: board.width * board.height,
      count: frames.length,
    }
  } catch (err) {
    return { ok: false, why: String(err?.message ?? err).slice(0, 120) }
  }
}

/** 读一张故事板的元数据。号不对/文件没了返回 null。 */
export async function readSample(dir, sampleId) {
  const id = String(sampleId ?? '').trim()
  if (!/^[a-f0-9]{6,40}$/.test(id)) return null
  try {
    return JSON.parse(await fs.readFile(sampleFile(dir, id, 'json'), 'utf8'))
  } catch {
    return null
  }
}

async function saveSample(dir, rec) {
  await fs.writeFile(sampleFile(dir, rec.sampleId, 'json'), JSON.stringify(rec, null, 2))
}

/**
 * 按 sampleId + cell 要一格原图。
 * 每次调用都算一次模型调用（预算 MAX_CALLS）；放大成功另有 MAX_ZOOMS 上限；
 * 连续 MAX_INVALID 次无效格号就停止这次观看（A25 的"连续三次无效决策"）。
 */
export async function zoomSample({ dir, sampleId, cell, now = Date.now() } = {}) {
  const rec = await readSample(dir, sampleId)
  if (!rec) return { ok: false, why: '这张故事板已经不在了（号不对或已经清理），重新打开一条再看。' }
  if (rec.closed) return { ok: false, why: rec.closedWhy || '这次观看已经停了。' }
  const at = Date.parse(rec.at ?? '')
  const ttl = Number(rec.ttlMs ?? SAMPLE_TTL_MS)
  if (!Number.isFinite(at) || now - at > ttl) {
    rec.closed = true
    rec.closedWhy = '这张故事板过期了，重新打开一条再看。'
    await saveSample(dir, rec).catch(() => {})
    return { ok: false, why: rec.closedWhy }
  }
  rec.calls = Number(rec.calls ?? 0) + 1
  if (rec.calls > MAX_CALLS) {
    rec.closed = true
    rec.closedWhy = '这次观看的调用预算用完了（' + MAX_CALLS + ' 次）——想看就重新打开一条。'
    await saveSample(dir, rec).catch(() => {})
    return { ok: false, why: rec.closedWhy }
  }
  const n = Number(cell)
  const list = Array.isArray(rec.cells) ? rec.cells : []
  if (!Number.isInteger(n) || n < 1 || n > list.length) {
    rec.invalidCount = Number(rec.invalidCount ?? 0) + 1
    if (rec.invalidCount >= MAX_INVALID) {
      rec.closed = true
      rec.closedWhy = '连续 ' + MAX_INVALID + ' 次格号不对，这次观看停了。'
    }
    await saveSample(dir, rec).catch(() => {})
    return {
      ok: false,
      why: rec.closed ? rec.closedWhy : ('没有第 ' + (Number.isFinite(n) ? n : '') + ' 格——这张图只有 ' + list.length + ' 格。'),
      invalid: true,
      remaining: Math.max(0, MAX_INVALID - rec.invalidCount),
    }
  }
  if (Number(rec.zoomCount ?? 0) >= MAX_ZOOMS) {
    await saveSample(dir, rec).catch(() => {})
    return { ok: false, why: '这次观看的放大次数用完了（' + MAX_ZOOMS + ' 次）——再看一条吧。' }
  }
  rec.zoomCount = Number(rec.zoomCount ?? 0) + 1
  rec.invalidCount = 0
  await saveSample(dir, rec).catch(() => {})
  const hit = list[n - 1]
  return {
    ok: true,
    path: hit.src,
    cell: n,
    time: hit.time,
    timecode: hit.timecode,
    remaining: Math.max(0, MAX_ZOOMS - rec.zoomCount),
  }
}
