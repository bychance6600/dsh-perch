// locate.js —— 「她住在哪个文件夹」的唯一真相源（2026-10-28，用户 m06510）。
// rootDir() 是同步函数，且被 paths(root = rootDir()) 这类默认参数用（几十处），
// 默认参数不可能 await，所以「读一个记录当前位置的文件」必须能同步做。
// 本模块只做同步读，不写任何东西。
// 优先级（与 rootDir 一致）：环境变量 DSH_ROOST_HOME → 指针文件
// ~/.dsh-perch-location.json 的 root 字段 → 老默认 ~/.dsh-perch。
// 指针文件必须放在数据目录之外（放里面等于搬家时把门牌号一起搬走），
// 所以它是 ~/.dsh-perch-location.json，不是 <root>/location.json。

import { readFileSync as readTextSync, statSync, existsSync, renameSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

// 指针文件的绝对路径。注意它在数据目录之外。
export const locationFile = () => process.env.DSH_ROOST_LOCATION || path.join(os.homedir(), '.dsh-perch-location.json')

// 默认位置（没迁移过时用的那个）。
export const defaultRoot = () => path.join(os.homedir(), '.dsh-perch')

let legacyScanDone = false

// 2026-11-10 改名：老数据目录叫 .dsh-roost。第一次在新名下找家时，如果新目录
// 还不存在、旧目录存在，就把旧的整个搬过来（同卷 rename 是瞬时的）。搬不动
// （被占用 / 权限 / 跨卷慢）就照旧用旧目录——绝不让她因为改名起不来。
export const resolveDefaultRoot = () => {
  const fresh = defaultRoot()
  if (legacyScanDone) {
    if (existsSync(fresh)) { return fresh }
    return existsSync(legacyRoot()) ? legacyRoot() : fresh
  }
  legacyScanDone = true
  try {
    if (!existsSync(fresh)) {
      const oldHome = legacyRoot()
      if (existsSync(oldHome)) renameSync(oldHome, fresh)
    }
  } catch (_move) { /* 搬不动就用旧的 */ }
  if (existsSync(fresh)) { return fresh }
  return existsSync(legacyRoot()) ? legacyRoot() : fresh // 搬不动就还用旧的
};

const legacyRoot = () => path.join(os.homedir(), '.dsh-roost')

// 模块级缓存：rootDir() 会被高频调用（每个 paths() 默认参数一次），每次都 stat
// 一次盘太浪费。迁移完调 invalidateLocation() 清掉。
let cachedRoot = null
let lastCacheAt = 0
const CACHE_MS = 2 * 1000

// 读指针文件里记的位置。读不到、读坏了、字段不是绝对路径，一律返回空串——
// 绝不抛。它的调用者是 rootDir()，那里抛一次整个插件就起不来了。
export const readLocationSync = ({ fresh = false } = {}) => {
  const nowMs = Date.now()
  if (!fresh && cachedRoot !== null && nowMs - lastCacheAt < CACHE_MS) return cachedRoot
  let root = '' /* 默认空 = 没迁过 */
  try {
    const obj = JSON.parse(readTextSync(locationFile(), 'utf8'))
    const rawRoot = String(obj?.root ?? '').trim()
    // 只认绝对路径：相对路径会被当成「相对于当前工作目录」，那是随机的。
    const looksAbsolute = /^[A-Za-z]:[\\/]/.test(rawRoot) || rawRoot.startsWith('/') || rawRoot.startsWith('\\\\')
    if (rawRoot && looksAbsolute) root = rawRoot
  } catch (_bad) {
    root = '' /* 读不到就当没迁过 */
  }
  cachedRoot = root
  lastCacheAt = nowMs
  return root /* 指针文件里的位置 */
};

// 迁移之后必须调用一次，否则同一个进程里还会用旧位置。
export const invalidateLocation = () => {
  cachedRoot = null
  lastCacheAt = 0
};

// 目标目录是不是一个能当数据目录的地方（不判空、不建目录，只做形状判断）。
export const looksLikeRoot = (dir) => {
  try { return statSync(dir).isDirectory() } catch (_nope) { return false }
};
