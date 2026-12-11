/**
 * store.js —— 状态库的唯一读写口（账本只增不改，快照可重建）
 *
 * 一个 root（默认 ~/.dsh-perch）里摆着：
 *   events.jsonl      事件账本，一行一条，唯一可信源，只能追加
 *   state.json        派生快照：删了随时能从账本重算，不是真相
 *   snapshot.json     大账本重放的加速缓存：指纹对不上就丢，见 snapshot.js
 *   owner.json        主人身份（含 cookie），写入时收紧到 0600
 *   config.json       环境参数（作息、配额），不归她本人
 *   diary/ out/       按天命名的 markdown（日记同日追加、报告整篇覆盖）
 *   home/             她自己的房间：会话 cwd 指向这里而不是 root
 *   cache/            体检派生值的缓存，删了不影响正确性
 *
 * 两条铁律：
 *   1. 账本只能 appendFile 追加。没有任何函数会改写或删除 events.jsonl 里的旧行。
 *   2. state.json 是重建出来的派生品。改它没意义，rebuild() 会覆盖。
 *
 * 所有写盘都是 async；原子写走「写临时文件 → rename」。
 */

import fsp from 'node:fs/promises'
import path from 'node:path'
import { validateEvent, EVENT_SCHEMA_VERSION } from './schema.js'
import { defaultRoot, readLocationSync, resolveDefaultRoot } from './locate.js'
import { logLine } from './log.js'

/**
 * 状态库根目录（同步函数）。
 *
 * 查找顺序固定为三级，前一级没给出才看下一级：
 *   1. 环境变量 DSH_ROOST_HOME（测试与多实例场景用）
 *   2. 迁移指针 ~/.dsh-perch-location.json（搬家后记下的新位置）
 *   3. 老默认位置（必要时把 .dsh-roost 时代的老目录挪过来，见 locate.js）
 *
 * 必须同步：paths() 的默认参数几十处写成 `paths(root = rootDir())`，没法改成 await。
 * 指针文件读坏了按「没迁过」处理，这里绝不抛错。
 */
export function rootDir() {
  const fromEnv = process.env.DSH_ROOST_HOME
  if (fromEnv) return fromEnv
  const fromPointer = readLocationSync()
  if (fromPointer) return fromPointer
  return resolveDefaultRoot()
}

/** 给定 root 后，家目录里每件东西的固定位置。键名是其它模块的公共契约。 */
export function paths(root = rootDir()) {
  return {
    root,
    events: path.join(root, 'events.jsonl'),
    state: path.join(root, 'state.json'),
    snapshot: path.join(root, 'snapshot.json'),
    owner: path.join(root, 'owner.json'),
    config: path.join(root, 'config.json'),
    diaryDir: path.join(root, 'diary'),
    outDir: path.join(root, 'out'),
    // 她的房间（= home/）。会话 cwd 落在这里、而不是 root，否则她站在
    // events.jsonl / config.json 旁边，随便 `cat` 一下就看见全部历史与参数，
    // 把「读自己的设定」从禁止变成顺手。房间与账本隔着一次主动的 `cd ..`。
    herDir: path.join(root, 'home'),
    cacheDir: path.join(root, 'cache'),
  }
}

async function makeDir(dir) {
  await fsp.mkdir(dir, { recursive: true })
}

/** 建好并返回她的工作目录。已存在就直接返回，幂等。 */
export async function ensureHer(root = rootDir()) {
  const room = paths(root).herDir
  await makeDir(room)
  return room
}

/**
 * 原子写：先把全文写进同目录下的临时文件，再 rename 顶替目标。
 * 同卷 rename 是原子的，读者要么看到旧版、要么看到新版，不会看到半截。
 *
 * Windows 上 rename 覆盖正在被读的文件会偶发 EPERM/EACCES/EBUSY（杀软、
 * 另一个进程的 readJson、宿主读 home.json），那是争用不是权限问题，按
 * 下面这串越来越长的间隔重试。首次 rename 零等待，只有真撞上争用才会
 * 走到后面的档位——宁可多等两秒，也不丢一次写。档位与可重试码由
 * tools/probe-atomic-write.mjs 的实测定下来（core-004），别随意动。
 */
const RETRY_DELAYS_MS = [0, 10, 20, 40, 80, 160, 320, 640, 1280, 2560]
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])

export async function writeAtomic(file, text, mode) {
  await makeDir(path.dirname(file))
  const staging = `${file}.${process.pid}.${Date.now()}.tmp`
  await fsp.writeFile(staging, text, 'utf8')
  if (mode) await fsp.chmod(staging, mode).catch(() => {})
  let attempt = 0
  for (;;) {
    const pause = RETRY_DELAYS_MS[attempt]
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause))
    try {
      await fsp.rename(staging, file)
      return
    } catch (err) {
      const budgetSpent = attempt >= RETRY_DELAYS_MS.length - 1
      if (!RETRYABLE_RENAME_CODES.has(err?.code) || budgetSpent) {
        await fsp.rm(staging, { force: true }).catch(() => {})
        throw err
      }
    }
    attempt += 1
  }
}

/**
 * 读一个 JSON 文件。三种失败各自有明确出口：
 *   - 文件不存在（ENOENT）→ 返回 fallback（默认 null），上层当「还没有」
 *   - 内容不是合法 JSON → 把坏文件挪成 `<名>.corrupt.<时间戳>` 留证据，返回 fallback
 *   - 其它错误（权限等）→ 原样抛出
 * Windows 记事本存 UTF-8 会带 BOM：只在开头剥掉一个 U+FEFF，正文里的不动。
 */
export async function readJson(file, fallback = null) {
  let text
  try {
    text = await fsp.readFile(file, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return fallback
    throw err
  }
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
  try {
    return JSON.parse(text)
  } catch (err) {
    if (err instanceof SyntaxError) {
      await fsp.rename(file, `${file}.corrupt.${Date.now()}`).catch(() => {})
      return fallback
    }
    throw err
  }
}

/**
 * 读全量事件账本。
 *
 * 宽容规则（旧账本必须原样读进来）：
 *   - 空行与解析失败的行跳过并计数（skipped），绝不因一行坏账挡住启动
 *   - 不认识的事件类型照样收（类型过滤是下游的事）
 *   - 没有 v 字段 = 版本号机制上线前写的，按 v1 语义补上当前版本号并计入 legacy
 *   - 解析出来不是「带 id 的对象」也算坏行
 *
 * 返回 { events, skipped, legacy }；账本不存在时返回 { events: [], skipped: 0 }。
 */
export async function readEvents(root = rootDir()) {
  const ledger = paths(root).events
  let content
  try {
    content = await fsp.readFile(ledger, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return { events: [], skipped: 0 }
    throw err
  }
  const events = []
  let skipped = 0
  let legacy = 0
  for (const line of content.split('\n')) {
    const compact = line.trim()
    if (!compact) continue
    let ev
    try {
      ev = JSON.parse(compact)
    } catch {
      skipped += 1
      continue
    }
    if (!ev || typeof ev !== 'object' || !ev.id) {
      skipped += 1
      continue
    }
    if (!Number.isInteger(ev.v)) {
      ev.v = EVENT_SCHEMA_VERSION
      legacy += 1
    }
    events.push(ev)
  }
  return { events, skipped, legacy }
}

/**
 * 追加一条事件。这是账本唯一的写入口。
 *
 * @param {object} raw  未校验的事件
 * @param {object} ctx  { day, stage, source } 等校验上下文
 *
 * revise / narration 带 refs 义务，写之前读一遍全量账本把已知 id 交给校验器；
 * 其余类型不为此多读一次盘。读账本失败时退化成「不知道有哪些 id」，不拒收。
 * 校验拒收与落盘失败都会写日志再抛错（调用方的 .catch 语义不变）。
 */
export async function appendEvent(raw, ctx = {}, root = rootDir()) {
  const type = String(raw?.type ?? '')
  let knownIds = null
  if (type === 'revise' || type === 'narration') {
    try {
      const { events } = await readEvents(root)
      knownIds = new Set(events.map((e) => e.id).filter(Boolean))
    } catch {
      knownIds = null
    }
  }
  let ev
  try {
    ev = validateEvent(raw, { ...ctx, knownIds })
  } catch (err) {
    logLine('warn', [
      '事件被校验拒收：',
      `type=${type || '?'}`,
      `source=${String(ctx?.source ?? '?')}`,
      String(err?.message ?? err).slice(0, 300),
    ], root)
    throw err
  }
  const home = paths(root)
  await makeDir(home.root)
  try {
    await fsp.appendFile(home.events, JSON.stringify(ev) + '\n', 'utf8')
  } catch (err) {
    logLine('error', [
      '事件没写进去：',
      `type=${type || '?'}`,
      `source=${String(ctx?.source ?? '?')}`,
      `${err?.code ?? ''} ${String(err?.message ?? err).slice(0, 300)}`,
    ], root)
    throw err
  }
  return ev
}

export async function writeState(state, root = rootDir()) {
  await writeAtomic(paths(root).state, JSON.stringify(state, null, 2))
}

/**
 * 从账本重算并落盘派生快照，返回写入的 state。
 * 重算之后顺手把完整模型写成 snapshot.json，让下次启动不必从头重放；
 * 快照写失败只记日志，不影响 rebuild 的结果。
 */
export async function rebuild(root = rootDir(), opts = {}) {
  const { events } = await readEvents(root)
  // 惰性 import：与 derive / snapshot 的依赖都保持单向
  const { deriveSelf } = await import('./derive.js')
  const model = deriveSelf(events, opts)
  const state = {
    builtAt: new Date().toISOString(),
    events: events.length,
    day: model.day,
    stage: model.stage,
    stageName: model.stageName,
    stageForced: model.stageForced,
    name: model.name,
    beliefCount: model.beliefCount,
    absenceDays: model.absenceDays,
    needs: model.needs,
  }
  await writeState(state, root)
  try {
    const { writeSnapshot } = await import('./snapshot.js')
    await writeSnapshot(root, model, events, opts)
  } catch (err) {
    logLine('warn', [
      '快照没写成，下次照常重放：',
      String(err?.message ?? err).slice(0, 300),
    ], root)
  }
  return state
}

/** 读派生模型：先查 snapshot.json，命中就直接返回，否则从头重放。 */
export async function readModel(root = rootDir(), opts = {}) {
  const { readModel } = await import('./snapshot.js')
  return readModel(root, opts)
}

/** 同 readModel，多带 fromSnapshot / reason，供 bench 与测试看命中路径。 */
export async function readModelMeta(root = rootDir(), opts = {}) {
  const { readModelMeta } = await import('./snapshot.js')
  return readModelMeta(root, opts)
}

/** 读派生快照。不存在 / 坏掉都返回 null（调用方应改用 rebuild）。 */
export async function readState(root = rootDir()) {
  return readJson(paths(root).state, null)
}

/** 主人身份（cookie 在里面），文件以 0600 落盘。 */
export async function readOwner(root = rootDir()) {
  return readJson(paths(root).owner, null)
}

export async function writeOwner(owner, root = rootDir()) {
  await writeAtomic(paths(root).owner, JSON.stringify(owner, null, 2), 0o600)
}

export async function readConfig(root = rootDir()) {
  return readJson(paths(root).config, null)
}

export async function writeConfig(cfg, root = rootDir()) {
  await writeAtomic(paths(root).config, JSON.stringify(cfg, null, 2))
}

/** 日记同一天追加时两段之间的分隔行。 */
export const DAILY_JOIN = '\n\n---\n\n'

/**
 * 日记 / 报告落盘。
 *
 * 日记（diaryDir）按「同日追加」：同一天再写一遍不覆盖，把新旧两段用
 * `---` 接在同一个文件里；新段与最后一段一字不差时什么都不写（幂等）。
 * 报告（outDir）是派生品，永远整篇覆盖。
 */
export async function writeDaily(dirName, dateKey, text, root = rootDir()) {
  const file = path.join(paths(root)[dirName], `${dateKey}.md`)
  if (dirName === 'diaryDir') {
    const prev = await readDaily(dirName, dateKey, root).catch(() => null)
    if (prev !== null) {
      const old = String(prev).replace(/\r\n/g, '\n').trimEnd()
      const body = String(text).replace(/\r\n/g, '\n').trim()
      if (old === body) return file
      await writeAtomic(file, `${old}${DAILY_JOIN}${body}\n`)
      return file
    }
  }
  await writeAtomic(file, text)
  return file
}

export async function readDaily(dirName, dateKey, root = rootDir()) {
  try {
    return await fsp.readFile(path.join(paths(root)[dirName], `${dateKey}.md`), 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}

/** 列出现有日记的日期，新日期在前。目录不存在返回空数组。 */
export async function listDiary(root = rootDir()) {
  try {
    const names = await fsp.readdir(paths(root).diaryDir)
    return names
      .filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n))
      .map((n) => n.slice(0, 10))
      .sort()
      .reverse()
  } catch (err) {
    if (err?.code === 'ENOENT') return []
    throw err
  }
}
