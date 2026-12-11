// tenant.js —— 「这条写入是谁发的、发给哪个家」的唯一校验口。
// 由来（2026-10-28 房客反馈 m01319）：root 是进程级解析的（env → 迁移指针 →
// 默认路径），同一台机器开两个工作区或插件文件夹搬过一次，就会出现两份实例
// 共用同一份 events.jsonl——写进去的事件没有「谁写的」，她分不清是哪栋房子的事。
// 三条规矩（用户原话）：写事件要带 sessionId；写之前校验调用者 cwd 属于当前 root，
// 不属于就拒绝并说明；身份文件只允许 root 对应的那条会话写。
// 另外加一层「一个 root 只认一个实例」的占用声明（instance.json）：两边 cwd 都在
// 同一个 root 里时，光靠 cwd 分辨不出「两个实例指向同一个 root」，必须在加载时就
// 认出「这个家已经有人住」。

import fsp from 'node:fs/promises'
import path from 'node:path'
import * as crypto from 'node:crypto'
import os from 'node:os'

import * as logging from './log.js'

const logLine = logging.logLine

// 占用声明文件名（放在 root 里，跟着数据目录一起搬走）。
export const TENANT_FILE = 'instance' + '.json'

// 声明的有效期：心跳每 15 秒一次，45 秒 = 连掉三次心跳才算上一任已经没了。
// 太长会让重启后的接管变慢，太短会让自己抢自己的家（一次卡顿不该判死刑）。
export const CLAIM_TTL_MS = 45 * 1000

// 家里那把跨进程的锁（2026-10-29 m02162）。占用权解决「谁是房主」，解决不了
// 「两个实例同时启动、各自读到空 home.json、各建一条会话」；进程内的单飞
// （home.js 的 inflight）管不到另一个进程，所以补一层文件锁：`wx` 独占创建，
// 谁先建出锁文件谁进临界区，另一个等着。取舍：零依赖，只用 wx + mtime 判陈旧；
// 锁文件写在 root 里（.talk-session.lock），不进 home.json；等不到就不硬建
// （返回 locked:false），交给调用方决定要不要只读复用。
export const LOCK_TTL_MS = 30 * 1000

export const withFileLock = async (file, fn, opts = {}) => {
  const { ttl = LOCK_TTL_MS, timeout = 8_000, wait = 40 } = opts
  const startedAt = Date.now()
  try { await fsp.mkdir(path.dirname(String(file)), { recursive: true }) } catch (_mk) { /* 建不出来就让 open 去报 */ }
  let acquired = false
  while (!acquired) {
    let handle = null
    try {
      handle = await fsp.open(file, 'wx')
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }))
      acquired = true
    } catch (cause) {
      if (cause?.code !== 'EEXIST') throw cause
      // mtime 太老 = 上一任死在临界区里了（没来得及 unlink），直接接管。
      const ageMs = await fsp.stat(file).then((st) => Date.now() - st.mtimeMs).catch(() => Infinity)
      if (ageMs > ttl) { await fsp.unlink(file).catch(() => {}); continue } // 陈旧锁：接管
      if (Date.now() - startedAt > timeout) {
        return { ok: false, locked: false, why: '另一个实例正在建这个家的会话，等了 8 秒还没交还' } // 超时
      }
      await new Promise((resolve) => setTimeout(resolve, wait))
    } finally { /* 无论成败都关掉句柄 */
      if (handle) await handle.close().catch(() => {})
    }
  }
  try {
    return await fn() /* 临界区执行 */
  } finally { /* 出来一定收掉锁 */
    try { await fsp.unlink(file) } catch (_gone) { /* 已经不在了 */ }
  }
};

// 心跳间隔。
export const HEARTBEAT_MS = 15 * 1000

const onWindows = process.platform === 'win32'
// Windows 写法的绝对路径：盘符（D:\）或 UNC（\\server\share）。
const DRIVE_RE = /^[a-zA-Z]:[\\/]/
const UNC_RE = /^\\\\[^\\]/

// 归一化路径：绝对化、去掉末尾分隔符、Windows 下忽略大小写。
export const normPath = (p) => {
  const raw = String(p ?? '').trim()
  if (!raw) { return '' }
  // `D:\a\home` 这种 Windows 写法的绝对路径，在 POSIX 上 resolve() 会把它当相对
  // 路径拼到 cwd 后面（CI 在 ubuntu 上因此红过），isInside 的前缀判断永远对不上。
  // 这类路径不看当前系统，一律按 Windows 规则归一：分隔符统一成 /、盘符路径小写。
  if (!onWindows && (DRIVE_RE.test(raw) || UNC_RE.test(raw))) {
    let out = raw.replace(/[\\/]+/g, '/') // 分隔符统一
    if (!/^[a-zA-Z]:\/?$/.test(out)) out = out.replace(/\/+$/, '') // 盘符根（C:/）保留末尾斜杠
    return DRIVE_RE.test(out) ? out.toLowerCase() : out
  }
  let out = path.resolve(raw)
  // 盘符根（C:\）的反斜杠不能去掉，否则 isInside 的前缀判断会失准
  if (out.length > 3 || (out.length === 3 && !/[\\/]$/.test(out))) out = out.replace(/[\\/]+$/, '')
  return onWindows ? out.toLowerCase() : out
};

// 进程还活着吗。只用来判断「上一个实例是不是崩了」：同一个家重启后，旧声明的
// 心跳可能才过去几秒，只看 TTL 会把自己锁在门外 45 秒。
export const pidAlive = (pid) => {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) { return false }
  try {
    process.kill(n, 0) // 信号 0 只探活，不真发信号
    return true /* 探到了 */
  } catch (cause) {
    // EPERM 表示进程存在但不是我的（Windows 上常见）：仍算活着
    return cause?.code === 'EPERM'
  }
};

// child 是不是 parent 本身或在 parent 里。
export const isInside = (child, parent) => {
  // 两侧分隔符先统一成 /：Windows 归一会给反斜杠，POSIX 给正斜杠，混着比
  // （root 是 Windows 写法、cwd 是 POSIX 写法）会误判成「在外面」。
  const toSlash = (v) => (v ? v.replace(/[\\/]+/g, '/') : '')
  const c = toSlash(normPath(child))
  const p = toSlash(normPath(parent))
  if (!c || !p) { return false }
  if (c === p) { return true }
  const prefix = p.endsWith('/') ? p : p + '/'
  return c.startsWith(prefix)
};

// 取路径里最后一段目录名（拒绝话术里辨认「哪一栋房子」用，只给日志看）。
export const leafName = (p) => {
  const segments = String(p ?? '').split(/[\\/]+/).filter(Boolean)
  return segments[segments.length - 1] || ''
};

// 从宿主传进来的 ToolExecution 里读调用者：exec.agent.session 是会话对象，
// id 在 session.id，cwd 在 session.header.cwd。没有 exec（单测、定时器、系统
// 路径）时返回空，由 checkCaller 决定放不放行。
export const callerOf = (exec) => {
  const sess = exec?.agent?.session ?? exec?.session ?? null
  const sid = sess?.id ?? sess?.header?.id ?? ''
  const dir = sess?.header?.cwd ?? sess?.cwd ?? ''
  return { sessionId: sid ? String(sid) : '', cwd: dir ? String(dir) : '', sandbox: String(sess?.header?.sandbox ?? '') }
};

// 写入前的调用者校验。
// @param {string} root 本实例的数据目录
// @param {object} exec 宿主传的工具执行上下文（可能没有）
// @param {object} opts { herDir, tool } herDir = root/her，她的会话 cwd 落在这里
// @returns {{ok:boolean, sessionId:string, cwd:string, system?:boolean, unknownCwd?:boolean, why?:string}}
export const checkCaller = (root, exec, opts = {}) => {
  const { herDir = '', tool = 'growth_commit', outsideOk = true } = opts
  const who = callerOf(exec)
  const sessionId = who.sessionId
  const cwd = who.cwd
  // 1) 没有任何会话信息：定时器 / 测试 / 系统侧写入，本来就发生在 root 内部。
  if (!sessionId && !cwd) return { ok: true, sessionId: '', cwd: '', system: true } // 系统侧放行
  // 2) 有会话但宿主没给 cwd：证明不了归属，也不能因为「查不到」就把她写字的笔
  //    收走——放行，事件里 cwd 留空，日志记一笔。
  if (!cwd) return { ok: true, sessionId, cwd: '', unknownCwd: true }
  // 3) cwd 必须在这个家里（root 或 root/her），否则拒绝。
  if (isInside(cwd, root) || (herDir && isInside(cwd, herDir))) return { ok: true, sessionId, cwd }
  // 这个文件以前一行日志都没有，checkCaller 拒绝时只 return {ok:false, why}——
  // 「她写了但没落盘」这种最需要现场证据的故障查不到。补一行，带上工具名、
  // 两条路径和会话 id。
  const denyWhy = [
    `这条调用来自另一个家（${cwd}），不是这里（${root}）。`,
    `为了不把话写进别人的屋子，${tool} 这次没有落盘。`,
    '如果这里就是她该待的地方，检查 profile 的 cordis.patch.yml 里这个插件的 root 配置；',
    '如果你只是从别的窗口顺手点了一下，回到她自己的那条对话再说。',
  ].join('')
  logLine('warn', [
    '写入被拒（' + '不在这个家）：',
    'tool=' + tool,
    'session=' + (sessionId || '?'),
    'cwd=' + cwd,
    'root=' + root,
  ], root)
  return { ok: false, sessionId, cwd, why: denyWhy }
};

// 占一个家。一个 root 同时只允许一个活着的实例。
// @returns {Promise<{ok:boolean, instanceId:string, owner?:object, why?:string}>}
export const claimRoot = async (root, opts = {}) => {
  const { version = '', now = Date.now(), instanceId = crypto.randomUUID(), pid = process.pid, host = os.hostname() } = opts
  const file = path.join(root, TENANT_FILE)
  const prev = await fsp.readFile(file, 'utf8').then((raw) => JSON.parse(raw)).catch(() => null) /* 上一任的声明，读不到当没人住 */
  // 有声明、心跳没过期、同机时进程真的还在——三条同时成立才算「还住着」。
  // 进程探活是为了重启：旧声明的心跳可能才过去几秒，只看 TTL 会把自己锁在门外
  // 45 秒。跨机器（共享盘）不查 pid——别人的 pid 在本地没有意义。
  const stillFresh = !!(prev && typeof prev === 'object' && prev.instanceId) && now - Number(prev.beatAt ?? 0) < CLAIM_TTL_MS
  const onSameHost = !!prev && String(prev.host ?? '') === String(host)
  const occupant = stillFresh && (!onSameHost || pidAlive(prev.pid))
  // 同进程重载（DSH 切模型 / 热重载：pid 没变、instanceId 重新生成）不算「另一个
  // 实例」——允许接管自己的旧声明。否则每次热重载她都被自己几秒前的旧声明挡在
  // 门外，只读降级、写入全拒。
  const reloadSamePid = !!prev && onSameHost && Number(prev.pid) === Number(pid)
  if (occupant && prev.instanceId !== instanceId && !reloadSamePid) {
    const owner = {
      instanceId: '' + prev.instanceId,
      version: '' + (prev.version ?? ''),
      pid: Number(prev.pid ?? 0), // 上一任的进程号
      beatAt: Number(prev.beatAt ?? 0),
      bootAt: Number(prev.bootAt ?? 0),
      dataDir: '' + (prev.dataDir ?? ''),
    }
    const why = [
      '这个数据目录已经被另一个插件实例占着（两份实例指向了同一个家）。',
      '两边写进去的话会混在一条事件流里，她分不清是谁在跟她说话。',
      '解决办法：给其中一个工作区在 profile 的 cordis.patch.yml 里单独配 root（或设置页里改数据目录），',
      '让两个家真的分开。',
    ].join('')
    return { ok: false, instanceId, owner, why }
  }
  const bootAt = prev && prev.instanceId === instanceId ? Number(prev.bootAt ?? now) : now
  const claim = { instanceId, version: '' + version, pid: Number(pid), bootAt, beatAt: now, host: '' + host, dataDir: '' + root }
  const writeFailed = await fsp.writeFile(file, JSON.stringify(claim, null, 2) + '\n', 'utf8').then(() => null).catch((cause) => cause)
  if (writeFailed) {
    // 写不进去（只读盘 / 权限）不等于「有别人占着」：当没占成但也不拦，记原因。
    return { ok: true, instanceId, why: '占用声明没写成：' + (writeFailed?.code ?? writeFailed?.message ?? 'unknown') }
  }
  return { ok: true, instanceId } // 占成了
};

// 心跳：只有自己还是房主时才续期。被别人接管后不再抢回来（否则两个实例会来回覆盖）。
// @returns {Promise<boolean>} 还是不是房主
export const beatRoot = async (root, instanceId, opts = {}) => {
  const { now = Date.now() } = opts
  if (!instanceId) { return false }
  const file = path.join(root, TENANT_FILE)
  const cur = await fsp.readFile(file, 'utf8').then((raw) => JSON.parse(raw)).catch(() => null)
  if (!cur || cur.instanceId !== instanceId) return false // 房主换人了，不抢
  return fsp.writeFile(file, JSON.stringify({ ...cur, beatAt: now }, null, 2) + '\n', 'utf8')
    .then(() => true) // 续期成功
    .catch(() => false) // 写失败
};

// 停用/卸载时让出这个家，让下一次加载能立刻接管。
export const releaseRoot = async (root, instanceId, opts = {}) => {
  const { now = Date.now() } = opts
  if (!instanceId) { return false }
  const file = path.join(root, TENANT_FILE)
  const cur = await fsp.readFile(file, 'utf8').then((raw) => JSON.parse(raw)).catch(() => null)
  if (!cur || cur.instanceId !== instanceId) return false // 已经不是房主了
  return fsp.writeFile(
    file,
    JSON.stringify({ ...cur, instanceId: '', releasedAt: now, beatAt: 0 }, null, 2) + '\n',
    'utf8',
  ).then(() => true).catch(() => false) // 让出结果 = 写没写成
};

// 给工具注册用的一层薄壳：把「检查 + 拒绝」写成统一形状，避免每个工具各写一遍。
// @returns {{ok:true, sessionId:string} | {ok:false, note:string}}
export const guardWrite = (state, exec, tool) => {
  // 房主身份优先：root 已经被别人占着时，这个实例的任何写入都不该落盘。
  const takenByOther = state && state.tenant && state.tenant.ok === false
  if (takenByOther) {
    // 只读降级这条分支以前也不留痕；那句「已被另一个实例占着」来自 claimRoot
    // 的返回值，不写日志的话「因为家被占着所以写不进去」这件事根本查不到。
    const tenantWhy = String(state?.tenant?.why ?? '').slice(0, 200)
    logLine('warn', ['写入被拒（家被另一个实例占着）：', 'tool=' + tool, tenantWhy], state?.root)
    const note = state.tenant.why || '这个家被另一个实例占着，这次没有写。'
    return { ok: false, note }
  }
  const res = checkCaller(state?.root, exec, { herDir: state?.herDir, tool }) // 家没被占，再看调用者
  if (!res.ok) { return { ok: false, note: res.why } }
  return { ok: true, sessionId: res.sessionId } // 放行
};
