// store.js —— 状态库的唯一读写口：账本只增不改，快照随时可重算。
// 一个 root（默认 ~/.dsh-perch）里的布局见 paths()；events.jsonl 是唯一可信源，
// state.json 与 snapshot.json 都是派生品，丢了重放一遍就能回来。
// 所有写盘都是 async；原子写走「写临时文件 → rename」。

import fsp from 'node:fs/promises'
import path from 'node:path'
import * as schemaModule from './schema.js'
import * as locateModule from './locate.js'
import * as logging from './log.js'

const { validateEvent, EVENT_SCHEMA_VERSION, ACTIONS } = schemaModule
const { defaultRoot, readLocationSync, resolveDefaultRoot } = locateModule
const logLine = logging.logLine

// 根目录查找顺序：环境变量 DSH_ROOST_HOME → 迁移指针 → 老默认位置。
// 必须同步：paths() 的默认参数几十处写成 paths(root = rootDir())，没法 await。
// 指针文件读坏了按「没迁过」处理，这里绝不抛错。
export const rootDir = () => process.env.DSH_ROOST_HOME || readLocationSync() || resolveDefaultRoot()

// 给定 root 后，家目录里每件东西的固定位置。键名是其它模块的公共契约。
export const paths = (root = rootDir()) => {
  const j = (seg) => path.join(root, seg)
  const base = { root, events: j('events.jsonl'), state: j('state.json'), snapshot: j('snapshot.json') }
  return Object.assign(base, {
    owner: j('owner.json'),
    config: j('config.json'),
    diaryDir: j('diary'),
    outDir: j('out'),
    // 她的房间（= home/）。会话 cwd 落在这里而不是 root：账本与配置在父目录，
    // 得主动 `cd ..` 才碰得到，把「顺手看见」降级成「刻意去找」。
    herDir: j('home'),
    // 体检值的派生缓存：只有算过的结果，删了不影响正确性。
    cacheDir: j('cache'),
  })
};

// 建好并返回她的工作目录。已存在就直接返回，幂等。
export const ensureHer = async (root = rootDir()) => {
  const room = paths(root).herDir
  await fsp.mkdir(room, { recursive: true })
  return room
};

// 原子写：先写同目录下的临时文件，再 rename 顶替目标。同卷 rename 是原子的，
// 读者要么看到旧版、要么看到新版，不会看到半截。
// Windows 上 rename 覆盖正在被读的文件会偶发 EPERM/EACCES/EBUSY（杀软、另一个
// 进程的 readJson、宿主读 home.json），那是争用不是权限问题，按下面这串越来越
// 长的间隔重试。首次 rename 零等待，只有真撞上争用才走到后面的档位——宁可多等
// 两秒，也不丢一次写。档位与可重试码由 tools/probe-atomic-write.mjs 实测
// 定下来（core-004），别随意动。
const RETRY_DELAYS_MS = [0, 10, 20, 40, 80, 160, 320, 640, 1280, 2560]
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])

export const writeAtomic = async (file, text, mode) => {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const staging = `${file}.${process.pid}.${Date.now()}.tmp`
  await fsp.writeFile(staging, text, 'utf8')
  if (mode) await fsp.chmod(staging, mode).catch(() => {})
  let failure = null
  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt += 1) {
    const pause = RETRY_DELAYS_MS[attempt]
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause))
    try {
      await fsp.rename(staging, file)
      return // rename 成功
    } catch (cause) {
      failure = cause
      if (!RETRYABLE_RENAME_CODES.has(cause?.code)) break
    }
  }
  await fsp.rm(staging, { force: true }).catch(() => {})
  throw failure
};

// 读一个 JSON 文件，三种失败各自有明确出口：
//   - 文件不存在（ENOENT）→ 返回 fallback，上层当「还没有」
//   - 内容不是合法 JSON → 把坏文件挪成 <名>.corrupt.<时间戳> 留证据，返回 fallback
//   - 其它错误（权限等）→ 原样抛出
// Windows 记事本存 UTF-8 会带 BOM：只在开头剥掉一个 U+FEFF，正文里的不动。
export const readJson = async (file, fallback = null) => {
  const raw = await fsp.readFile(file, 'utf8').catch((cause) => {
    if (cause?.code === 'ENOENT') return null
    throw cause
  })
  if (raw === null) return fallback
  let text = raw
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
  const parsed = await Promise.resolve().then(() => JSON.parse(text)).catch((cause) => cause)
  if (parsed instanceof SyntaxError) {
    await fsp.rename(file, `${file}.corrupt.${Date.now()}`).catch(() => {})
    return fallback // 坏文件留证据，不静默吞
  }
  if (parsed instanceof Error) throw parsed
  return parsed
};

// 读全量事件账本。宽容规则（旧账本必须原样读进来）：
//   - 空行与解析失败的行跳过并计数（skipped），绝不因一行坏账挡住启动
//   - 不认识的事件类型照样收（类型过滤是下游的事）
//   - 没有 v 字段 = 版本号机制上线前写的，按 v1 语义补上当前版本号并计入 legacy
//   - 解析出来不是「带 id 的对象」也算坏行
// 返回 { events, skipped, legacy }；账本不存在时返回 { events: [], skipped: 0 }。
export const readEvents = async (root = rootDir()) => {
  const ledger = paths(root).events
  const content = await fsp.readFile(ledger, 'utf8').catch((cause) => {
    if (cause?.code === 'ENOENT') return null
    throw cause
  })
  if (content === null) return { events: [], skipped: 0 }
  const collected = []
  let skippedLines = 0
  let legacyCount = 0
  for (const line of content.split('\n')) {
    const compact = line.trim()
    if (!compact) continue
    let ev
    try {
      ev = JSON.parse(compact)
    } catch (_parse) {
      skippedLines += 1
      continue
    }
    if (!ev || typeof ev !== 'object' || !ev.id) { skippedLines += 1; continue }
    if (!Number.isInteger(ev.v)) {
      ev.v = EVENT_SCHEMA_VERSION
      legacyCount += 1
    }
    collected.push(ev)
  }
  return { events: collected, skipped: skippedLines, legacy: legacyCount }
};

// 追加一条事件。这是账本唯一的写入口。
//   @param {object} raw  未校验的事件
//   @param {object} ctx  { day, stage, source } 等校验上下文
// revise / narration / replay / reflect 带 refs 义务，写之前读一遍全量账本把已知 id
// 交给校验器；其余类型不为此多读一次盘。读账本失败时退化成「不知道有哪些 id」，不拒收。
// 2026-12-12（core-037）：哪些类型要查存在性由动作表的 refs:'required' 决定，
// 不再写死类型名——新加重演/反思时漏改这里，就会变成「写了不存在的 id 也入账」。
// 校验拒收与落盘失败都会写日志再抛错（调用方的 .catch 语义不变）。
export const appendEvent = async (raw, ctx = {}, root = rootDir()) => {
  const type = '' + (raw?.type ?? '')
  const action = Object.hasOwn(ACTIONS, type) ? ACTIONS[type] : null
  const needsKnownIds = action?.refs === 'required'
  const attempt = needsKnownIds
    ? await readEvents(root).then((r) => ({ ok: true, r }), () => ({ ok: false }))
    : null
  const knownIds = attempt?.ok ? new Set(attempt.r.events.map((e) => e.id).filter(Boolean)) : null
  let ev /* 校验后的事件 */
  try {
    ev = validateEvent(raw, Object.assign({}, ctx, { knownIds }))
  } catch (cause) {
      logLine('warn', [
        ['事件被校验拒收：'].join(''),
        'type=' + (type || '?'),
        'source=' + String(ctx?.source ?? '?'),
        String(cause?.message ?? cause).slice(0, 300),
      ], root)
      throw cause
  }
  const home = paths(root)
  await fsp.mkdir(home.root, { recursive: true })
  try {
    await fsp.appendFile(home.events, JSON.stringify(ev) + '\n', 'utf8')
  } catch (cause) {
      logLine('error', [
        ['事件没写进去：'].join(''),
        'type=' + (type || '?'),
        'source=' + String(ctx?.source ?? '?'),
        (cause?.code ?? '') + ' ' + String(cause?.message ?? cause).slice(0, 300),
      ], root)
      throw cause
  }
  return ev // 校验并落盘后的事件
};

export const writeState = async (state, root = rootDir()) => writeAtomic(paths(root).state, JSON.stringify(state, null, 2))

// 从账本重算并落盘派生快照，返回写入的 state。重算之后顺手把完整模型写成
// snapshot.json，让下次启动不必从头重放；快照写失败只记日志，不影响返回值。
export const rebuild = async (root = rootDir(), opts = {}) => {
  const read = await readEvents(root)
  const events = read.events
  // 惰性 import：与 derive / snapshot 的依赖都保持单向
  const deriveModule = await import('./derive.js')
  const model = deriveModule.deriveSelf(events, opts)
  const state = {}
  state.builtAt = new Date().toISOString()
  state.events = events.length
  state.day = model.day
  state.stage = model.stage
  state.stageName = model.stageName
  state.stageForced = model.stageForced
  state.name = model.name
  state.beliefCount = model.beliefCount
  state.absenceDays = model.absenceDays
  state.needs = model.needs
  await writeState(state, root) // 先落 state
  try {
    const snapshotModule = await import('./snapshot.js')
    await snapshotModule.writeSnapshot(root, model, events, opts)
  } catch (err) {
      logLine('warn', [
        '快照没写成，下次照常重放：',
        String(err?.message ?? err).slice(0, 300),
      ], root)
  }
  return state // rebuild 的返回值
};

// 读派生模型：先查 snapshot.json，命中就直接返回，否则从头重放。
export const readModel = async (root = rootDir(), opts = {}) => {
  const snapshotModule = await import('./snapshot.js')
  return snapshotModule.readModel(root, opts)
};

// 同 readModel，多带 fromSnapshot / reason，供 bench 与测试看命中路径。
export const readModelMeta = async (root = rootDir(), opts = {}) => {
  const snapshotModule = await import('./snapshot.js')
  return snapshotModule.readModelMeta(root, opts)
};

// 读派生快照。不存在 / 坏掉都返回 null（调用方应改用 rebuild）。
export const readState = async (root = rootDir()) => readJson(paths(root).state, null)

// 主人身份（cookie 在里面），文件以 0600 落盘。
export const readOwner = async (root = rootDir()) => readJson(paths(root).owner, null)

export const writeOwner = async (owner, root = rootDir()) => writeAtomic(paths(root).owner, JSON.stringify(owner, null, 2), 0o600)

export const readConfig = async (root = rootDir()) => readJson(paths(root).config, null)

export const writeConfig = async (cfg, root = rootDir()) => writeAtomic(paths(root).config, JSON.stringify(cfg, null, 2))

// 日记同一天追加时两段之间的分隔行。
export const DAILY_JOIN = ['', '', '---', '', ''].join('\n')

// 日记 / 报告落盘。日记（diaryDir）按「同日追加」：同一天再写一遍不覆盖，把新旧
// 两段用 `---` 接在同一个文件里；新段与最后一段一字不差时什么都不写（幂等）。
// 报告（outDir）是派生品，永远整篇覆盖。
export const writeDaily = async (dirName, dateKey, text, root = rootDir()) => {
  const file = path.join(paths(root)[dirName], dateKey + '.md')
  if (dirName !== 'diaryDir') {
    await writeAtomic(file, text)
    return file
  }
  const prev = await readDaily(dirName, dateKey, root).catch(() => null)
  if (prev === null) {
    await writeAtomic(file, text)
    return file
  }
  const old = String(prev).replace(/\r\n/g, '\n').trimEnd()
  const body = String(text).replace(/\r\n/g, '\n').trim()
  if (old === body) return file // 与最后一版完全一样：不追加，保持幂等
  await writeAtomic(file, old + DAILY_JOIN + body + '\n')
  return file
};

export const readDaily = async (dirName, dateKey, root = rootDir()) => {
  const file = path.join(paths(root)[dirName], dateKey + '.md')
  return fsp.readFile(file, 'utf8').catch((cause) => {
    if (cause?.code === 'ENOENT') return null
    throw cause
  })
};

// 列出现有日记的日期，新日期在前。目录不存在返回空数组。
export const listDiary = async (root = rootDir()) => {
  const dir = paths(root).diaryDir
  const names = await fsp.readdir(dir).catch((cause) => {
    if (cause?.code === 'ENOENT') return []
    throw cause
  })
  const dates = []
  for (const n of names) {
    if (/^\d{4}-\d{2}-\d{2}\.md$/.test(n)) dates.push(n.slice(0, 10))
  }
  return dates.sort().reverse()
};
