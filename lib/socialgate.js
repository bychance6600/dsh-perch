/**
 * socialgate.js —— 社会层开闸（2026-11-02；core-044 重做）
 *
 * 为什么要一道闸：立宪层（她是谁）从第一天起就生效，因为那是主人和世界在她身上
 * 留下的东西。社会层（她怎么处世）来自外面的人——群友、私信里的陌生人、评论区。
 * 两种影响混在一起，等于让陌生人从第一天起就能改写她。所以社会层必须等：
 *
 *   **只剩一道闸：定型度。** 它已经不是「写了两次反思」就算数，而是
 *   ≥4 条反思、落在 ≥3 个不同自然日、首末跨度 ≥14 天、≥2 组边界、综合分 ≥0.6、
 *   近 30 天没有整条推翻过自己；同一条 session 最多计一条反思，受 social 影响的
 *   反思不计（判据全部在 derive.js 的 typingOf 里，这里只读结果）。
 *
 * 旧闸（core-044 删）：
 *   - 阶段 ≥3：`stage` 现在只是里程碑计数，拿它当「够不够格听外人」没有语义；
 *   - 立场 ≥6：来自旧判断表，表都删了，再拿条数当门是更慢的同一件事；
 *   - 30 天没整条推翻：并入定型度（推翻 → 降级 + 跨度清零），不再单列；
 *   - 活 ≥14 天：并入定型度的「首末跨度 ≥14 天」。
 *
 * 这一道过了，闸门才是"可以开"——但开不开由她自己决定（social_open 工具），
 * 不是主人点个开关。**这个模块只判断"能不能"，从不替她决定"要不要"。**
 *
 * 为什么闸门状态不落盘：它完全由事件流算出来（定型度 / 开 / 关），
 * 落盘反而会留下"上次算过"的阴影——她删不掉记录，也不该被一份缓存代表。
 * 唯一落盘的是她自己按下的那两次：`social-open:<ISO>` / `social-close:<ISO>`
 * 的 meta 事件（derive 认这两个前缀）。
 */

import {
  SOCIAL_OPEN_PREFIX, SOCIAL_CLOSE_PREFIX, lastMetaAt,
  TYPING_MIN_REFLECTS, TYPING_MIN_DAYS, TYPING_MIN_SPAN_DAYS, TYPING_MIN_BOUNDARY_SETS,
  TYPING_STABLE_MIN, TYPING_QUIET_DAYS,
} from './derive.js'
import { logLine } from './log.js'

/** 这一版闸的版本号：迁移时写进 /social 的报告（旧判据会不会已经算定型）。 */
export const SOCIAL_GATE_VERSION = 2

/**
 * 闸门展示的通过线（`gates[0].need`）：**从 derive.js 的判据常量拼**，不在这里手抄。
 * core-044 r6 NOTE 2：手写「4 条 / 3 个日子 / 14 天 / 2 组边界 / 0.60」时，判据一改
 * 展示层不会跟着改，`/social` 与身份文档就会报出与真实判定不一致的阈值。
 *
 * core-044 r7 BLOCK：五项里漏了「近 30 天无推翻」——它是 typingOf 的判据之一（会出现在
 * `missing` 里、能单独把她挡在闸外），展示出来的通过线比真实判据少一条，
 * `/social` 与身份文档于是说「这五项过了就能开」。判据有几条，need 就拼几条。
 */
const TYPING_NEED = [
  `${TYPING_MIN_REFLECTS} 条`,
  `${TYPING_MIN_DAYS} 个日子`,
  `${TYPING_MIN_SPAN_DAYS} 天`,
  `${TYPING_MIN_BOUNDARY_SETS} 组边界`,
  TYPING_STABLE_MIN.toFixed(2),
  `近 ${TYPING_QUIET_DAYS} 天无推翻`,
].join(' / ')

/** 已经写过迁移日志的 root：每个家进程内只写一行，别让每次刷身份文档都追加一遍。 */
const migrationLogged = new Set()

/**
 * 迁移日志（core-044 r1 NOTE 7）：迁移报告不能只活在 `/social` 接口里。
 * 她可能永远不打开设置页，而「换版本之后资格变了」这件事得在切换 main 之前被人看见。
 *
 * 写在既有惯例的那个日志文件里（`<root>/logs/dsh-perch.log`，lib/log.js），
 * 不写事件：迁移结论是机器的判断，不是她的经历，不该进她的账本。
 * 每个 root 只写一行；写不进去也不抛（logLine 自己吞）。
 * @returns {boolean} 这次有没有真写
 */
export function logMigration(gate = {}, root, { log = logLine } = {}) {
  const m = gate?.migration ?? {}
  if (m.changed !== true) return false
  const key = `${root ?? ''}|v${m.version}`
  if (migrationLogged.has(key)) return false
  migrationLogged.add(key)
  // logLine 收的是「片段数组」，不是一整句（它内部统一 scrub + 拼长度）。
  log('warn', [
    '社会闸迁移：旧判据和现行判据结论不同（切换前要人重新评估一遍）',
    `version=${m.version}`,
    `legacyStable=${m.legacyStable === true}`,
    `stable=${m.stable === true}`,
    `openAt=${m.at ?? '(没开过)'}`,
    `closedAt=${m.closedAt ?? '(没关过)'}`,
  ], root)
  return true
}

// 开 / 关时刻的读法：直接用 derive.js 的 lastMetaAt，**不留第二份实现**。
//
// core-044 r2 NOTE（lib/derive.js:433 / lib/socialgate.js:70）：这里原来自己写了一遍
// `Date.parse(text.slice(...)) || Date.parse(e.ts)`，而 derive 那边兜底用 `tsMs(e)`。
// 数值 ts（老测试夹具、手改过的账本）上 `Date.parse(String(1790000000000))` 是 NaN，
// 于是同一份账本会出现「派生侧认关着、闸门侧认开着」——注释里声称的「两边口径一致」
// 也就成了空话。现在两处共用一个函数，兜底同样是 tsMs（认数值与 ISO 两种形态）。

/** 她按下开闸的那一刻（最后一次）；没开过返回 null。 */
export function socialOpenAt(events = []) {
  return lastMetaAt(events, SOCIAL_OPEN_PREFIX)
}

/** 她按下关闸的那一刻（最后一次）；没关过返回 null。 */
export function socialCloseAt(events = []) {
  return lastMetaAt(events, SOCIAL_CLOSE_PREFIX)
}

/**
 * 当前生效的开 / 关状态。
 * 开过、也关过 → 以最后一次动作为准；只开没关 = 开着。
 * @returns {{open:boolean, at:string|null, closedAt:string|null}}
 */
export function socialState(events = []) {
  const openAt = socialOpenAt(events)
  const closeAt = socialCloseAt(events)
  const open = openAt !== null
    && (closeAt === null || Date.parse(closeAt) < Date.parse(openAt))
  return { open, at: open ? openAt : null, closedAt: closeAt }
}

/**
 * 算这一道闸（只剩定型度）。
 * @param {object} opts { model, events, now }
 * @returns {{ok:boolean, open:boolean, at:string|null, closedAt:string|null,
 *   gates:Array, why:string, migration:object}}
 */
export function evaluateSocialGate({ model = {}, events = [], now = Date.now() } = {}) {
  // 隔离带（2026-11-02，用户 m03227）：外面那一趟留下的 meta 不算数。
  // 和 deriveSelf 入口同一条规矩——不参与派生的事件，也不参与闸门。
  const clean = events.filter((e) => e?.influence !== 'none')
  const state = socialState(clean)
  const typed = model?.定型度?.stable === true
  const detail = model?.定型度 ?? {}
  // core-044 r5 BLOCK：notes 是**提示**（「有几条反思沾了外面的话」），不是判据。
  // 它不进 missing、不参与 ok / stable——只在差着的时候并进 why，让她看得出
  // 「不是没写，是写的那些不算她自己的」。
  const notes = (Array.isArray(detail.notes) ? detail.notes : [])
    .filter((n) => typeof n === 'string' && n.trim())
  const gates = []

  gates.push({
    id: 'typing',
    label: '定型',
    ok: typed,
    value: `${Number(detail.reflects ?? 0)} 条反思 · ${Number(detail.days ?? 0)} 个日子 · `
      + `${Number(detail.spanDays ?? 0)} 天跨度 · ${Number(detail.boundarySets ?? 0)} 组边界 · ${Number(detail.score ?? 0)}`,
    need: TYPING_NEED,
    why: typed
      ? '她已经定型了：说法前后一致，边界也立住了'
      : [
        ...(Array.isArray(detail.missing) && detail.missing.length
          ? detail.missing
          : ['反思还不够稳，边界也还没立住']),
        ...notes,
      ].join('；'),
  })

  // ok 只回答「现在够不够格」——开没开看 open。开过之后定型度回落，
  // 资格也随之回落（影响先冻结），不把历史当成一张永久通行证。
  //
  // 三个读点都按「open 管开没开、ok 管够不够格」分开读，不许把 ok 当 open 用：
  //   - lib/selfdoc.js 的 socialSection：先看 gate.open（开了就渲染 open 段，
  //     冻结提示在里面），再看 gate.ok 决定要不要给 offer 段。按 ok 渲染 open 段
  //     会让「开过、后来判据回落」的那段时间身份文档整节消失，冻结那句话说不出。
  //   - lib/observe.js 的 /social：open / ok / frozen 三个字段分开摆，前端按 open 说话。
  //   - lib/social.js 的 execute：先认 gate.open（开着 → 幂等），再用 gate.ok 挡新开。
  // 由 test/socialgate.test.mjs 的「定型度回落之后冻结提示还在」钉住。
  const ok = typed
  const why = state.open
    ? `已经在 ${state.at} 开过了`
    : (typed ? '定型度够了，要不要开她自己定' : (gates[0].why ?? '还没定型'))
  return {
    ok,
    open: state.open,
    at: state.at,
    closedAt: state.closedAt,
    gates,
    why,
    /**
     * 迁移报告（漏洞 6）：旧判据（2 条反思 / 2 组边界 / 0.5，含已删的兜底）
     * 会不会已经判它定型。切换 main 前看这个：`changed:true` 就是「换版本之后
     * 资格变了」，要人重新评估一遍，不能默认它该开。
     */
    migration: {
      version: SOCIAL_GATE_VERSION,
      legacyStable: detail.legacyStable === true,
      stable: typed,
      changed: (detail.legacyStable === true) !== typed,
      at: state.at,
      closedAt: state.closedAt,
      now: new Date(Number(now) || Date.now()).toISOString(),
    },
  }
}

/**
 * 给界面/提示词用的一句话（不出现数值以外的东西，也不替她表态）。
 *
 * core-044 r6 NOTE 4：`open` 与 `ok` 必须分开读。开着、定型度却回落时（影响冻结），
 * 不能报「还差……」，那会把已经开过的账说回成「还没开成」；要说的是「现在先搁着」。
 * 没有 ok 的老调用（只传 open）保持原样。
 * @param {{gates?:Array, open?:boolean, ok?:boolean, why?:string}} gate
 */
export function gateBrief(gate = {}) {
  if (gate.open) {
    return gate.ok === false
      ? '外面的人已经在影响我了，只是现在先搁着。'
      : '外面的人已经在影响我了。'
  }
  const closed = (gate.gates ?? []).filter((g) => !g.ok)
  if (!closed.length) return '我可以决定要不要让外面的人开始影响我了。'
  return `还差：${closed.map((g) => g.why).join('；')}。`
}
