// hostver.js —— 宿主版本自检（2026-10-30 m03193）。
// 市场惯例（扫本机 ~/.dsh/profiles/*/node_modules 得出）：插件在 package.json 里写
//   "engines": { "dsh": ">=0.2.0-rc.1 <0.3.0-0" }
// 宿主安装/检查时读这个键，把不满足的项按 engines.dsh 报出来。这里的常量必须和
// package.json 里那条一字不差，test/hostver.test.mjs 会盯着它们不分叉。
// 运行时再对一次账：宿主版本不在范围内时只留话、不拒绝启动——旧版本里大部分
// 功能仍然能用，硬拒会把人挡在门外，而这条信息本来就该由人自己判断。
// 零依赖：只用 node:fs / node:path / node:url，加上同目录的版本比较。

import { existsSync as fsExists, readFileSync as fsReadText } from 'node:fs'
import path from 'node:path'
import * as url from 'node:url'
import * as upgradeModule from './upgrade.js'

const compareVersion = upgradeModule.compareVersion

// 支持范围。改这里必须同步改 package.json 的 engines.dsh。
export const SUPPORTED_RANGE = '>=' + '0.2.0-rc.1' + ' <' + '0.3.0-0'

// 宿主包名：桌面版是 dsh-desktop-runtime，Web/headless 是 dsh。
const HOST_PKGS = [
  '@deepseek-ai/dsh',
  '@deepseek-ai/dsh-desktop-runtime',
]

// 在某一层目录的 node_modules 里找宿主包，找到合法版本就返回，否则 null。
// 坏 json 跳过（不因为一个坏文件判死），由外层继续往上一层层找。
const probeDir = (dir, pkgNames, exists, read) => {
  for (const pkg of pkgNames) {
    const file = path.join(dir, 'node_modules', pkg, 'package.json')
    if (!exists(file)) continue
    try {
      const j = JSON.parse(read(file, 'utf8'))
      if (typeof j?.version === 'string' && j.version.trim()) {
        return { version: j.version.trim(), pkg, file }
      }
    } catch (_bad) {
      // 坏 json：继续往上找
    } /* 坏 json 跳过 */
  }
  return null /* 这一层没有 */
};

// 从插件自己的位置往上找宿主的 package.json。插件装在 profile 的 node_modules
// 下，宿主也在同一棵树里；桌面版则挂在 app.asar 内，这种情况找不到——返回 null，
// 按 unknown 处理，不报错。
// @param {{start?: string, exists?: Function, read?: Function, pkgNames?: string[]}} [opts]
// @returns {{version: string, pkg: string, file: string} | null}
export const readHostVersion = (opts = {}) => {
  const { start, exists = fsExists, read = fsReadText, pkgNames = HOST_PKGS } = opts
  let here
  try {
    here = path.resolve(start ?? path.dirname(url.fileURLToPath(import.meta.url)))
  } catch (_bad) {
    return null /* 自己的位置都拿不到 */
  } /* 起点解析完 */
  for (let hops = 0; hops < 8; hops += 1) {
    const found = probeDir(here, pkgNames, exists, read)
    if (found) return found
    const parent = path.dirname(here)
    if (parent === here) { break } // 到根了
    here = parent // 上一层
  }
  return null /* 8 层内没找到 */
};

const VER_FRAGMENT = 'v?(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)'

// 只认 `>=X <Y` 这种两头写法（我们自己发射的范围就是这个形状），解析不出来
// 就给空串，交给 checkHost 当 unknown。
// @param {string} range
// @returns {{min: string, max: string}}
export const parseRange = (range) => {
  const rangeText = String(range ?? '')
  const grabMin = new RegExp('>=\\s*' + VER_FRAGMENT).exec(rangeText) ?? new RegExp('\\^\\s*' + VER_FRAGMENT).exec(rangeText)
  const grabMax = new RegExp('<\\s*' + VER_FRAGMENT).exec(rangeText)
  return {
    min: grabMin ? grabMin[1] : '',
    max: grabMax ? grabMax[1] : '',
  } /* 解析结果 */
};

const NUMERIC_PREFIX_RE = /^\d+\.\d+\.\d+/

// 判定宿主版本是否在我们声明过的范围里。
// status：supported / older / newer / unknown。ok 只在 supported 时为真。
// @param {{version?: string, range?: string}} [opts]
// @returns {{ok: boolean, status: string, version: string, range: string, why: string}}
export const checkHost = (opts = {}) => {
  const { version, range = SUPPORTED_RANGE } = opts
  const hostVer = String(version ?? '').trim()
  if (!hostVer) {
    return { ok: false, status: 'unknown', version: '', range, why: '没找到宿主版本号（' + '桌面版把宿主装进 app.asar，读不到）' }
  }
  if (!NUMERIC_PREFIX_RE.test(hostVer)) {
    return { ok: false, status: 'unknown', version: hostVer, range, why: '宿主版本号看不懂：' + hostVer }
  }
  const bounds = parseRange(range)
  if (bounds.min && compareVersion(hostVer, bounds.min) < 0) {
    return { ok: false, status: 'older', version: hostVer, range, why: '这个宿主（' + hostVer + '）比支持的下限 ' + bounds.min + ' 还旧' }
  }
  if (bounds.max && compareVersion(hostVer, bounds.max) >= 0) {
    return { ok: false, status: 'newer', version: hostVer, range, why: '这个宿主（' + hostVer + '）超出了支持的上限 ' + bounds.max }
  }
  if (!bounds.min && !bounds.max) {
    return { ok: false, status: 'unknown', version: hostVer, range, why: '支持范围看不懂：' + range }
  }
  return { ok: true, status: 'supported', version: hostVer, range, why: '' }
};
