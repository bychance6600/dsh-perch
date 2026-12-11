// 升级自检：把「正在跑的版本」和「file: 依赖指向的源目录里的版本」对一遍。
// 背景（2026-10-29 房客 0.7.2 升级失败）：profile 里写
//   "dsh-perch": "file:D:/DSH/plugins-src/dsh-perch"
// 时 pnpm 会往 node_modules\dsh-perch 落一份独立副本；很多人升级的做法是
// robocopy 覆盖源目录然后重启——跑起来的还是 node_modules 里那份旧的，现象是
// 「升了但没变」：没有报错、没有日志，因为新代码根本没被加载。
// 这个模块只做一件事：找到 profile 里那条 file: 依赖指向的目录，读它的
// package.json 版本，和正在跑的 VERSION 比一比。读不到就安静跳过——不许因为
// 查这个把启动搞砸。零依赖；纯读文件，不写、不联网。

import { readdirSync as listDir } from 'node:fs'
import { readFile as readText } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as url from 'node:url'

// npm 包名（= 插件 `export const name`）。
export const PKG_NAME = 'dsh-' + 'perch'
// 改名前的包名：老 profile 里还写着它，读依赖时要一起认。
export const LEGACY_PKG_NAMES = ['dsh-roost', 'dsh-roost-core', 'dsh-perch-core']
const PKG_NAMES = [PKG_NAME, ...LEGACY_PKG_NAMES]

const DEP_FIELDS = 'dependencies devDependencies optionalDependencies'.split(' ')

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

const parseVersion = (text) => {
  const match = VERSION_RE.exec(String(text ?? '').trim())
  if (!match) return null /* 形状不认识 */
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], tag: match[4] ?? '' }
}

// 版本比较：只认 x.y.z[-pre]；其它形状一律当「比不出来」返回 0。
export const compareVersion = (a, b) => {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return 0
  for (let idx = 0; idx < 3; idx += 1) {
    const gap = left.core[idx] - right.core[idx]
    if (gap !== 0) return gap > 0 ? 1 : -1
  } /* 三段数字都相等 */
  // 带预发布号的比不带预发布号的旧（1.0.0-rc.1 < 1.0.0）
  if (left.tag === right.tag) return 0
  if (!left.tag) return 1
  if (!right.tag) return -1
  return left.tag > right.tag ? 1 : -1
};

const readJson = async (file) => readText(file, 'utf8').then((raw) => JSON.parse(raw)).catch(() => null)

// 自己这一份的 package.json 路径：从模块 URL 往上两级（<pkg>/lib/index.js →
// <pkg>/package.json）。
export const runningPkgFile = (moduleUrl = import.meta.url) => {
  try {
    return path.join(path.dirname(path.dirname(url.fileURLToPath(moduleUrl))), 'package.json')
  } catch (_bad) {
    return '' /* URL 坏了就当没有 */
  }
}

// <home>/.dsh/profiles 下的 profile 目录（可用 DSH_ROOST_PROFILES 覆盖，主要给测试用）。
export const profileDirs = ({ home = os.homedir(), env = process.env } = {}) => {
  const base = env.DSH_ROOST_PROFILES || path.join(home, '.dsh', 'profiles')
  const entries = (() => { try { return listDir(base, { withFileTypes: true }) } catch (_nope) { return [] } })()
  const out = []
  for (const d of entries) {
    if (d.isDirectory()) out.push(path.join(base, d.name))
  } /* 只要目录 */
  return out
};

// 从 profile 的 package.json 里取 file: 依赖指向的目录（绝对化）。
export const fileDepDir = (profileDir, pkg) => {
  for (const section of DEP_FIELDS) {
    for (const name of PKG_NAMES) {
      const spec = pkg?.[section]?.[name]
      if (typeof spec !== 'string' || !spec.startsWith('file:')) continue
      const raw = spec.slice('file:'.length).trim()
      if (!raw) return '' /* 空路径 */
      // file:D:/x、file:/x、file:../../x 三种都要认。D:/x 在 POSIX 上不算绝对
      // 路径（CI 跑 Linux 会把它拼到 profile 后面），所以盘符单独判：这个值是
      // 用户写在 profile 里的，跨平台读出来也得认。
      if (/^[A-Za-z]:[\\/]/.test(raw)) return process.platform === 'win32' ? path.resolve(raw) : raw.replace(/\\/g, '/')
      return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(profileDir, raw)
    } /* 包名都试完 */
  } /* 依赖字段都试完 */
  return '' /* 没找到 file: 依赖 */
};

// @param {object} opts
// @param {string} opts.version   正在跑的版本（插件里的 VERSION）
// @param {string} [opts.pkgFile] 自己这一份 package.json（默认从 import.meta.url 推）
// @param {string} [opts.profilesDir] profile 根目录（默认 ~/.dsh/profiles）
// @param {string} [opts.home]
// @param {object} [opts.env]
// @returns {Promise<{ok:boolean,stale:boolean,skipped?:boolean,running:string,source:string,sourcePath:string,profile:string,why:string}>}
export const checkUpgrade = async (opts = {}) => {
  const { version = '', pkgFile = '', profilesDir = '', home, env } = opts
  const fromArg = String(version ?? '')
  const fromPkg = String((await readJson(pkgFile || runningPkgFile()))?.version ?? '')
  const running = fromArg || fromPkg
  const base = {
    ok: false,
    stale: false,
    running,
    source: '',
    sourcePath: '',
    profile: '',
    why: '',
  }
  const scanDirs = profilesDir ? [profilesDir] : profileDirs({ home, env })
  if (!scanDirs.length) {
    return { ...base, skipped: true, why: '没找到 profile 目录，跳过' }
  }
  const seenDirs = []
  const matches = []
  for (const dir of scanDirs) {
    const pkg = await readJson(path.join(dir, 'package.json'))
    const srcDir = fileDepDir(dir, pkg) // 这条 profile 钉的源目录
    if (!srcDir) continue // 没有 file: 依赖
    seenDirs.push(srcDir)
    const srcPkg = await readJson(path.join(srcDir, 'package.json'))
    const srcVersion = String(srcPkg?.version ?? '') // 源目录里的版本
    if (!srcVersion) continue // 源目录读不到版本
    // 这个 profile 装进去的那份是哪个版本？跟正在跑的相等，说明这条依赖就是
    // 「当前这条命」。一台机器可能有 web / desktop 两个 profile，各自钉着不同
    // 的源目录，不能随手抓第一个。
    const installed = String(
      (await Promise.all(PKG_NAMES.map((n) => readJson(path.join(dir, 'node_modules', n, 'package.json')))))
        .map((p) => p?.version)
        .find((v) => v !== undefined) ?? '',
    )
    matches.push({ dir, srcDir, srcVersion, installed })
  } /* 扫描完所有 profile */
  if (!matches.length) {
    if (seenDirs.length) {
      return { ...base, skipped: true, sourcePath: seenDirs[0], why: '源目录里读不到 package.json 版本' } // 有源目录没版本
    }
    return { ...base, skipped: true, why: '没有找到 file: 安装的源目录（可能是从 npm 或软链装的）' } // 没有源目录
  }
  // 「装进去的那份 == 正在跑的版本」的那条才是此刻真正加载的来源，优先取它。
  const pick = matches.find((h) => h.installed && h.installed === running) ?? matches[0]
  // 源目录跟正在跑的同一份（软链 / 直接跑源目录），没什么可提醒的。
  if (pick.srcVersion === running) return { ...base, ok: true, source: pick.srcVersion, sourcePath: pick.srcDir, profile: pick.dir } // 版本一致
  if (compareVersion(pick.srcVersion, running) === 1) {
    const newer = { ...base, ok: true, stale: true, source: pick.srcVersion, sourcePath: pick.srcDir, profile: pick.dir, why: '源目录里是 ' + pick.srcVersion + '，正在跑的却是 ' + running }
    return newer
  }
  // 源目录比正在跑的旧：可能是「已经装好了，源目录还是旧的」，但同样值得知道。
  const older = { ...base, ok: true, stale: true, older: true, source: pick.srcVersion, sourcePath: pick.srcDir, profile: pick.dir }
  older.why = '正在跑的是 ' + running + '，源目录里还是旧的 ' + pick.srcVersion
  return older
};
