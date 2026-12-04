/**
 * settings.js —— 唯一配置入口
 *
 * 设计要点（对应用户 m00497 的要求）：
 *   1. **可扩展**：DEFAULTS 是唯一默认值的来源，读配置时按 DEFAULTS 递归补全。
 *      以后想加新项，只在这里加一个键 + 在 settings.html 加一行，不用改别处。
 *   2. **她不认识这个文件的位置**：配置在 ~/.dsh-perch，不在她的 cwd，也没写进她的提示。
 *   3. **错误不静默**：配置坏了不覆盖，改名备份后用默认值，并在 status 里报出来。
 */

import { readConfig, writeConfig, paths, readJson } from './store.js'
// 请求节奏是 bili 客户端的模块级状态，由配置驱动（issue #5）。
// 这里有 settings → bili 的单向依赖，bili.js 不反过来引 settings，不会成环。
import { setPacing } from './bili.js'

/** 所有可调项。加新项就在这里加，下面读配置会自动补全。 */
export const DEFAULTS = {
  // 成长
  stageSpanDays: 30,          // 7–180
  // 2026-11-02（用户 m03939）：原来 1 次/天，配上 daily.events=2，实际有效上限是
  // min(2, 1) = 1 —— 刷一次站再聊两轮就撞「今日事件已满」，一天剩下的时间她都不动了。
  // 两个旋钮一起抬到 2 / 4，有效上限变成 min(4, 2) = 2。
  wakesPerDay: 2,          // 0–4：每天最多主动醒来几次（0 = 只在你找她时才在）
  window: ['08:00', '23:00'],  // 允许被定时叫醒的时间段（不是一直醒着）

  // 每日事件配额（用户 m00497 要的自定义项）
  // 注意：原来还有 daily.proactive，与 wakesPerDay 语义重复且调度器根本不读它，
  // 属于"两个旋钮管一件事"，已删除。**唤醒次数只认 wakesPerDay**。
  daily: {
    // 2026-10-25：原来配额是"写得有、数不到"（见 scheduler todayCounts 的修复），
    // 修好之后 1 条/天会让 18 张卡里的大多数一辈子轮不上，默认放到 2。
    // 2026-11-02 再放到 4：它只在上限里起作用，真正卡住的是 wakesPerDay。
    events: 4,          // 每天最多推几条成长事件（生效值是它与 wakesPerDay 中较小的那个）
    questions: 1,       // 其中"她向你提问"最多几条 —— 防退化成问答机器
  },

  // 召回（P3，2026-11-12）：literal = 原来的子串匹配；ranked = BM25 + 同义词。
  // 默认 literal：换公式等于换了她能想起什么，保守起见先让主人显式打开。
  recall: {
    mode: 'literal',       // literal | ranked
  },

  // 日记
  diary: {
    enabled: true,          // 她每天写不写日记
    visible: false,         // **默认不给看**：用户 m00497 明确要一个开关决定
    keepDays: 0,            // 0 = 永久保留
  },

  // 冷落：他多少天不出现才算"冷落"
  absenceAfterDays: 2,      // 1–30

  // 她的工具面（2026-10-24 用户批准）
  // 为什么限制：别的插件 / skill 一装上，就会把自己的工具定义塞进她的上下文。
  // 她会莫名其妙多出一堆「能做什么」，然后真的去做。**保持原生成长状态**是目的。
  //
  // ⚠️ 2026-11-07 真机：宿主的默认 preset 变成了 `ptc`。那种模式下**只有 run_code
  // 能直接叫**，她自己的工具必须包在 run_code 里；守卫一挡 run_code，她就只剩一句
  // 「这件事我做不到」，看起来像所有工具都坏了（00:52 私聊实录，连试五次）。
  // 所以默认写 `standard`：原生执行器，她直接叫 her_note / her_recall。
  // 宿主不认识这个名字时 create 会抛，home.js 会如实记日志并回落默认——那时
  // restrict 仍会挡掉多余工具，但 run_code 那条路走不通，得在日志里看得见。
  //   preset  ：她那条会话用的 agent preset（空 = 交给宿主默认，别写空）
  //   restrict：工具面收窄开关（2026-10-24 起用 agent.ctx.tools.restrict()，
  //             agent/created 里只关她一个 agent，不碰全局、不影响你自己的窗口）
  //   allow   ：额外放行的宿主工具名（白名单；空 = 只给她自己的那 7 个）
  tools: {
    preset: 'standard',
    restrict: true,
    allow: [],
  },

  // 两份说好的文件（2026-11-07，用户 m08813）：她要跟另一个窗口对接，
  // 只能碰这两份。默认关、路径为空——这是环境参数，不是人格参数；
  // 开不开、指哪两份，由主人在这里填。
  pair: {
    enabled: false,
    a: '',
    b: '',
  },

  // 桌宠（2026-11-08，m09369）：她住的地方外面再套一个身体。
  // 这是环境参数（开不开、宠物包在哪），不是人格参数；身体不生成台词。
  // 默认关：不 spawn、不注册 pet_act、不连网。
  pet: {
    enabled: false,
    path: '',           // 空 = <root>/pet/dsh-roost-pet.exe；开发态可填 electron.exe
    repo: '',           // 仅开发态：body 仓库根（electron.exe <repo>）；打包产物不用
    args: [],
    size: 1.0,          // 0.5–2.0；body 可以自己记住，这里只是启动时的初值
    position: '',       // '' = 让 body 记住上次位置；或 bottom-right 等
    clickThrough: true, // 空白处点穿，不挡桌面
    pack: 'default',    // 角色包文件夹名（~/.dsh-perch/pets/<id>）；--pet=<id>
    idleSleepMin: 5,    // 多久没动静算睡着（分钟），范围 1–60；回合进行中不算
    pokeMinGapMs: 60000, // 两次戳之间至少隔多久（毫秒），范围 5000–600000
  },

  // 她主动说话（2026-10-30，用户 m04610；0.5.3 起公开版默认开）
  // 频率是上限不是行为要求：到上限就闭嘴，没到也不保证一定开口。
  // 概率随「多久没人说话」缓慢上升（baseChance + 超出 minIdleHours 的每小时 * gainPerHour，封顶 maxChance）。
  proactive: {
    enabled: true,        // 0.5.3：公开版也开着；她不是只有在被回复时才存在
    maxPerDay: 2,         // 一天最多开几次空手回合
    minIdleHours: 3,      // 距上一次记录不足这么久就不打扰（内部默认，不上界面）
    baseChance: 0.15,     // 每次掷骰子的基础概率
    gainPerHour: 0.05,    // 超过 minIdleHours 之后，每多一小时加多少
    maxChance: 0.6,       // 概率上限
    cooldownHours: 4,     // 两次之间至少隔多久
  },

  // 渠道（2026-11-02 合并版）：**默认全关**。
  // 为什么默认关：她第一阶段连主人都未必搭理，没有理由一装好就去接陌生人；
  // 而且「她能碰什么」是环境问题，不该由默认值替主人做决定。
  // 这里的每一项都是环境参数（在哪、什么时候、多频繁），不是人格参数——
  // 它们**不会**让她对同一个人说出不一样的话，所以可以配。
  channels: {
    qq: {
      enabled: false,
      wsUrl: 'ws://127.0.0.1:3001',   // OneBot 11 正向 WS（SnowLuma 默认口）
      accessToken: '',
      bridgePath: '',                 // 桥的程序路径；只用于「启动桥」按钮，不参与任何判断
      replyInGroup: false,            // 群默认拒绝：群是"别人的地方"
      groups: [],                     // 允许她开口的群号（空 = 一个都不许）
      mentionOnly: true,              // 群里只在她被 @ 时开口（用户 m06663：主人一说话她就回，太吵）
      rooms: [],                      // 客厅群：群里 @ 她就回（不看阶段闸），且允许她主动 @ 人
      groupDailyMax: 20,              // 每个群每天最多说几句（客厅群不计数；0 = 不限）
      sisterId: '',                   // 姐妹的 QQ 号（0.5.3）：主动找姐妹说话时投递到这个私聊
    },
    douyin: {
      enabled: false,                 // 子包装了才有这个渠道
      replyInGroup: false,
      groups: [],
      mentionOnly: true,
      browserPath: '',                // 空 = 自动找本机 Edge/Chrome
      // 打开浏览器之后落哪一页（空 = 精选）。抖音的「推荐 / 精选 / 关注」是首页上的
      // tab，地址不同；想让她停在推荐流就填那一页的地址。
      homeUrl: '',
    },
  },

  // 她"不想看"的东西（可追加，用户说以后还会加）
  avoid: {
    keywords: ['恐怖', '血腥', '鬼畜', '政治'],
    upMids: [],             // 屏蔽的 UP 主 mid
    minDuration: 60,        // 秒，太短的不看
  },

  // 刷站（P2）
  // 注意：这里**没有任何一项是"她喜欢什么"**。这些全是环境参数——
  // 她看什么、信不信、想不想写，是她自己的事，不是旋钮。
  browse: {
    enabled: true,          // 装好就能用；不想让她上网就关掉
    perDay: 1,              // 每天最多刷几次，B 站 + 抖音共用一个总数（0 = 从不，最多 6）
    topN: 4,                // 一次看几条
    // 阶段 1 每次轮换几个不同的分区排行（2026-10-27，用户 m00763：首批别只吃固定片单）
    rankingTids: 2,
    deepRead: 6,            // 每条深读几条热评
    danmaku: 6,             // 每条抽几条弹幕（0 = 不抽）
    keywords: [],           // 额外的搜索词（可追加；空 = 只看首页/排行）
    // 她什么时候能上网（2026-10-23 加，用户要求单独可调）
    // 和「什么时候可以被叫醒」是两件事：被叫醒不一定要上网，上网只在她在的时候发生。
    window: ['08:00', '23:00'],
    // 评论区里别人的话（2026-10-24，用户 m02454）
    // 打开后每次浏览最多留 1 条评论给她读（跨视频重复 > 高赞短句 > 25% 随机）。
    // 关掉也能正常上网——只是她再也读不到别人的说法。
    voices: true,
    // 刷抖音（2026-11-02，用户 m03490）：和刷 B 站一个地位，配额与 B 站共用上面那个总数。
    // 没装子包 `dsh-perch-douyin` 时这一整条路直接消失，开着也没用。
    douyin: {
      enabled: false,       // 要装子包、要本机有 Edge/Chrome，所以默认关
      perDay: 1,            // 旧配置的备用值：和 browse.perDay 取大的那个当总上限
      topN: 4,              // 一次看几条
      window: [],           // 空 = 跟 browse.window 同一时段
      browserPath: '',      // 空 = 自动找 Edge/Chrome
    },
  },

  // B 站请求节奏（issue #5，2026-10-28）
  // 为什么可配：机房/服务器 IP 与家宽的风控阈值完全不同。家宽 800ms 很安全，
  // 机房 IP 反而**越刷越快被盯上**——需要放慢；反过来在某些代理下又能更快。
  // 放在设置里比写死合理（写死就是让一部分人永远用不了）。
  // 注意：这是环境参数，不是"她性格"的一部分。
  bili: {
    minIntervalMs: 800,     // 两次请求之间最少等多久
    jitterMs: 500,          // 在最小间隔上再随机多等 0–jitterMs（打散固定节奏）
  },

  // 看画面（2026-10-23 加）
  // 她看一条视频的**画面**：抽 9 帧拼成一张图，她 read_image 看。
  // 为什么单独一个开关而不跟 browse 绑死：抽帧要十秒、要 ffmpeg、占带宽，
  // 有人只想让她读文字。默认开，但每天只给 2 条——一条 9 帧 ≈ 一张图的时间，
  // 再多就变成"以看图为主"了，那不是她该有的生活。
  video: {
    enabled: true,
    perDay: 2,              // 每天最多看几条视频的画面（0 = 从不）
    frames: 9,              // 每张故事板几格（9 = 3×3）
    boards: 1,              // 一条视频看几张故事板（1–3）
    detail: 'normal',       // 细节档：compact / normal / fine
    quality: 64,            // 清晰度：16=360P / 32=480P / 64=720P / 80=1080P
  },

  // 对话与会话（2026-10-23 加）
  // 一个侧栏会话聊到几百轮，上下文必然撑爆——不是"变慢"，是每轮为几十万字付费，
  // 最后直接失败。所以到点上换新会话，旧的改名留档（不删），原话搬几句过去。
  chat: {
    rotateAfter: 40,        // 聊满多少轮换新会话（0 = 永不换）
    // 单轮回复字数预算（2026-10-25 加）。
    //
    // 为什么这条不算「人格设置」：它描述的是**这一轮产出的预算**，不是「她是什么样的人」。
    // 和 wakesPerDay（一天醒几次）、daily.events（一天经历几件事）同级，都是环境参数。
    // 写 0 就完全不提这件事——她的长短由她自己决定（默认就是这个）。
    //
    // 起因：如果某个用户就是想要她写长一点（也不在乎 token），原来没有任何入口：
    // 身份文档里既不许写「你话少」，也没有反向的「可以长」。
    // 有这个数，用户能明确「这一轮最多写多少」，而不必去改她的性格。
    replyChars: 0,          // 单轮最多写多少字（0 = 不限，提示词里不出现任何长度要求）
  },

  // 记忆与上下文（2026-10-23 加）
  // docBudget 是她身份文档的字数上限：超了不是报错，是**按优先级丢可选段**
  // （四条黑名单与"你是谁"永远不丢）。她记得越多，文档越该只留最要紧的。
  memory: {
    docBudget: 1800,        // 身份文档字数预算（600–4000）；2026-10-25 从 1200 提到 1800：
                            // 认知重构 + 矛盾 + 疤 + 别人的说法进来之后，可选段明显变多，1200 会把其中几段挤掉。
    sleepEveryDays: 7,      // 每几天让她"想一想"一次（0 = 不主动想）
    sleepKeep: 12,          // 她总共留多少条自述（超出后最早的折进「更早以前」）
    beliefsShown: 3,        // 她一轮里逐条摆出来的判断数（1–8，设置页默认 3）；其余折成一行
                            // 0.5.0 M5a（issue #8）：代码兜底 BELIEF_SHOWN 仍是 2，
                            // 只把设置页默认从 2 提到 3；折叠数 3 不在设置页里，不动。
                            // 2026-10-25 用户问「想让她记住更多能不能调」——原来写死在
                            // persona.js 的 BELIEF_SHOWN，docBudget 调多大都不会多摆一条。
                            // 2026-10-30（用户 m00112 的 A2）：只存原话、不加工；
                            // 记的是"你曾经说过什么"，不是"你当时是什么意思"。
  },

  // 规则与解禁（R3，2026-10-24）
  // 这里的开关约束的是**申请通道**，不是规则本身：
  // 关掉只是"最近别来跟我要东西"，已有的授权不会被撤销。
  rules: {
    offers: true,           // 允许她在某次醒来里提出「我想改一条规矩」
    holdDays: 3,            // 一张申请几天不处理 = 搁置（不算驳回、不加重冷却）
    cooldownDays: 3,        // 被驳回后至少隔几天才能再提
  },

  // 2026-11-02（用户 m02861）：`observe: {enabled, port}` 删掉了。
  // 它从 2026-10 起就没有任何读者——路由是随宿主 webServer 无条件注册的，
  // 界面上也没有对应的开关，留着只会让人以为「观测台能关」。

  // 界面（2026-10-25 加）
  // 只放「这一版界面怎么显示」的偏好，与她的成长无关。
  ui: {
    ownerHintDismissed: false, // 用户手动关掉「B 站登录还没存」提示卡后记为 true
  },
}

const LIMITS = {
  stageSpanDays: [7, 180],
  wakesPerDay: [0, 4],
  'daily.events': [0, 6],
  'daily.questions': [0, 6],
  'diary.keepDays': [0, 3650],
  absenceAfterDays: [1, 30],
  'browse.topN': [1, 20],
  'browse.deepRead': [0, 40],
  'browse.danmaku': [0, 30],
  'browse.perDay': [0, 6],
  'bili.minIntervalMs': [200, 120000],
  'bili.jitterMs': [0, 60000],
  'video.perDay': [0, 6],
  'video.frames': [4, 16],
  'video.boards': [1, 3],
  'video.quality': [16, 80],
  'avoid.minDuration': [0, 3600],
  'chat.rotateAfter': [0, 500],
  'chat.replyChars': [0, 2000],
  'memory.docBudget': [600, 4000],
  'memory.sleepEveryDays': [0, 60],
  'memory.sleepKeep': [0, 100],
  'memory.beliefsShown': [1, 8],
  'rules.holdDays': [1, 30],
  'rules.cooldownDays': [1, 30],
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj)
}

function setPath(obj, dotted, val) {
  const parts = dotted.split('.')
  const last = parts.pop()
  let cur = obj
  for (const p of parts) {
    if (typeof cur[p] !== 'object' || cur[p] === null || Array.isArray(cur[p])) cur[p] = {}
    cur = cur[p]
  }
  cur[last] = val
}

function clampNum(v, [lo, hi], dflt) {
  const n = Number(v)
  if (!Number.isFinite(n)) return dflt
  return Math.max(lo, Math.min(hi, n))
}

/**
 * 按 DEFAULTS 的形状补全（新增键自动出现，旧配置不会缺字段）。
 * 同时**保留 actual 里 DEFAULTS 没有的键**：用户自己往后加的自定义项不能因为
 * 插件版本没跟上就被吃掉（这是「配置可扩展」的底线）。
 */
function fillDefaults(defaults, actual) {
  if (Array.isArray(defaults)) {
    return Array.isArray(actual) ? actual.filter((x) => typeof x === 'string').map((s) => s.trim()).filter(Boolean) : [...defaults]
  }
  if (defaults && typeof defaults === 'object') {
    const out = {}
    const act = actual && typeof actual === 'object' && !Array.isArray(actual) ? actual : {}
    for (const [k, v] of Object.entries(defaults)) {
      out[k] = fillDefaults(v, act[k])
    }
    for (const [k, v] of Object.entries(act)) {
      if (!(k in out)) out[k] = v
    }
    return out
  }
  return actual === undefined || actual === null ? defaults : actual
}

/** 规范化 + 夹值。永远返回一个可用的完整配置。 */
export function normalizeConfig(raw = {}) {
  // 2026-11-07（A28）：growthDays 只是「四阶段一共多少天」的尺子，不是寿命上限。
  // 名字改成 stageSpanDays；老配置里的 growthDays 在这里迁移一次，新键优先。
  // 迁移只发生在内存里，下一次 updateConfig 落盘时旧键就没了——读配置本身不写盘。
  const rawObj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const hadNew = Object.prototype.hasOwnProperty.call(rawObj, 'stageSpanDays')
  const hadOld = Object.prototype.hasOwnProperty.call(rawObj, 'growthDays')
  const oldSpan = hadOld ? rawObj.growthDays : undefined
  const cfg = fillDefaults(DEFAULTS, raw || {})
  if (!hadNew && hadOld) cfg.stageSpanDays = oldSpan
  delete cfg.growthDays

  for (const [key, range] of Object.entries(LIMITS)) {
    const cur = getPath(cfg, key)
    setPath(cfg, key, Math.round(clampNum(cur, range, getPath(DEFAULTS, key))))
  }

  // 时间窗：两个合法 HH:MM 且 起 != 止；跨零点（22:00–02:00）也允许
  cfg.window = validWindow(cfg.window, DEFAULTS.window)

  cfg.stageSpanDays = Math.round(cfg.stageSpanDays)
  // 召回模式只认两档；拼错、旧配置、陌生值都回 literal，绝不静默变成别的排序。
  cfg.recall = { ...DEFAULTS.recall, ...(cfg.recall && typeof cfg.recall === 'object' && !Array.isArray(cfg.recall) ? cfg.recall : {}) }
  cfg.recall.mode = cfg.recall.mode === 'ranked' ? 'ranked' : 'literal'

  cfg.diary = { ...DEFAULTS.diary, ...cfg.diary }
  cfg.diary.visible = Boolean(cfg.diary.visible)
  cfg.diary.enabled = Boolean(cfg.diary.enabled)

  // 黑名单：去重、去空、保序（用户以后往数组里 push 就行，加一条不用改代码）
  cfg.avoid = { ...DEFAULTS.avoid, ...cfg.avoid }
  cfg.avoid.keywords = dedupe(cfg.avoid.keywords)
  cfg.avoid.upMids = dedupe(cfg.avoid.upMids)

  // 刷站：布尔严格化 + 关键词去重（同上，可追加）+ 上网时段自校验
  cfg.browse = { ...DEFAULTS.browse, ...cfg.browse }
  cfg.browse.enabled = Boolean(cfg.browse.enabled)
  cfg.browse.voices = cfg.browse.voices !== false
  cfg.browse.keywords = dedupe(cfg.browse.keywords)
  cfg.browse.window = validWindow(cfg.browse.window, DEFAULTS.browse.window)
  // 两个 perDay 都夹在 0–6：B 站和抖音共用一个总数（B15 的口径）。
  cfg.browse.perDay = Math.max(0, Math.min(6, Number(cfg.browse.perDay) || 0))
  // 刷抖音：默认关；时段留空表示跟 browse.window 走（空数组不算坏值）
  const dyin = cfg.browse.douyin && typeof cfg.browse.douyin === 'object' ? cfg.browse.douyin : {}
  cfg.browse.douyin = { ...DEFAULTS.browse.douyin, ...dyin }
  cfg.browse.douyin.enabled = cfg.browse.douyin.enabled === true
  cfg.browse.douyin.perDay = Math.max(0, Math.min(6, Number(cfg.browse.douyin.perDay) || 0))
  cfg.browse.douyin.topN = Math.max(1, Math.min(20, Number(cfg.browse.douyin.topN) || 4))
  cfg.browse.douyin.window = Array.isArray(cfg.browse.douyin.window) && cfg.browse.douyin.window.length
    ? validWindow(cfg.browse.douyin.window, DEFAULTS.browse.window)
    : []
  cfg.browse.douyin.browserPath = String(cfg.browse.douyin.browserPath ?? '').slice(0, 400)

  // 看画面：细节档只认三档，别的值回落到 normal（老配置里没有这一组）
  cfg.video = { ...DEFAULTS.video, ...cfg.video }
  cfg.video.enabled = cfg.video.enabled !== false
  cfg.video.detail = ['compact', 'normal', 'fine'].includes(String(cfg.video.detail)) ? String(cfg.video.detail) : 'normal'

  // 请求节奏：夹值已由 LIMITS 做过，这里只保证是对象（老配置里没有这一组）
  cfg.bili = { ...DEFAULTS.bili, ...cfg.bili }


  // 主动说话（0.8.1 本机实验）：布尔严格化 + 数值夹紧（夹紧规则真身在 proactive.js）
  cfg.proactive = { ...DEFAULTS.proactive, ...cfg.proactive }
  cfg.proactive.enabled = Boolean(cfg.proactive.enabled)

  // 渠道：布尔严格化 + 群号去重（群号可能是数字，统一成字符串再比）
  // 只认三个渠道名，别的键原样留着但不进 cfg.channels——避免把拼错的
  // 渠道名当功能开关，让人以为开了却没生效。
  cfg.channels = { ...DEFAULTS.channels, ...(cfg.channels && typeof cfg.channels === 'object' ? cfg.channels : {}) }
  for (const key of Object.keys(DEFAULTS.channels)) {
    const cur = cfg.channels[key] && typeof cfg.channels[key] === 'object' ? cfg.channels[key] : {}
    cfg.channels[key] = { ...DEFAULTS.channels[key], ...cur }
    cfg.channels[key].enabled = cfg.channels[key].enabled === true
    cfg.channels[key].replyInGroup = cfg.channels[key].replyInGroup === true
    cfg.channels[key].groups = dedupe(Array.isArray(cfg.channels[key].groups) ? cfg.channels[key].groups.map((g) => String(g).trim()) : [])
    // 客厅群（2026-11-17）：和群白名单同一种形状，去重去空。
    cfg.channels[key].rooms = dedupe(Array.isArray(cfg.channels[key].rooms) ? cfg.channels[key].rooms.map((g) => String(g).trim()) : [])
    // 每群每天上限：整数、0–200（0 = 不限）；填错了回落到 20，不要让她突然不说话了。
    const dm = Number(cfg.channels[key].groupDailyMax)
    cfg.channels[key].groupDailyMax = Number.isFinite(dm) ? Math.max(0, Math.min(200, Math.round(dm))) : 20
    // 字符串类环境参数统一截干净：没填就是空串，不是 undefined。
    for (const k of ['wsUrl', 'accessToken', 'browserPath', 'bridgePath', 'ownerId', 'homeUrl', 'sisterId']) {
      if (cfg.channels[key][k] !== undefined) cfg.channels[key][k] = String(cfg.channels[key][k] ?? '').trim().slice(0, 400)
    }
  }

  // 她的工具面：preset 名 trim（空 = 用宿主默认组合），allow 去重去空
  // 不改 allow 的语义——它只是"额外放行"，真正的收窄由 preset 完成。
  cfg.tools = { ...DEFAULTS.tools, ...cfg.tools }
  cfg.tools.preset = String(cfg.tools.preset ?? '').trim()
  cfg.tools.restrict = cfg.tools.restrict !== false
  cfg.tools.allow = dedupe(cfg.tools.allow)

  // 两份文件（2026-11-07，m08813）：路径必须是字符串，开关只认 true。
  // 不在这里校验路径存不存在：文件可能还没建，工具执行时会如实说「不在了」。
  // 路径长度给足，Windows 的长路径和中文目录都放得下。
  cfg.pair = { ...DEFAULTS.pair, ...(cfg.pair && typeof cfg.pair === 'object' && !Array.isArray(cfg.pair) ? cfg.pair : {}) }
  cfg.pair.enabled = cfg.pair.enabled === true
  cfg.pair.a = String(cfg.pair.a ?? '').trim().slice(0, 500)
  cfg.pair.b = String(cfg.pair.b ?? '').trim().slice(0, 500)

  // 桌宠（2026-11-08）：开关只认 true；路径是环境参数，空 = 没装。
  // args 只收字符串，防止配置文件里塞进来奇怪的结构。
  const rawPet = raw && typeof raw.pet === 'object' && !Array.isArray(raw.pet) ? raw.pet : {}
  const petIn = cfg.pet && typeof cfg.pet === 'object' && !Array.isArray(cfg.pet) ? cfg.pet : {}
  const legacyPack = String(rawPet.petId ?? petIn.petId ?? '').trim()
  const packIn = String(rawPet.pack ?? '').trim()
  cfg.pet = { ...DEFAULTS.pet, ...petIn }
  cfg.pet.enabled = cfg.pet.enabled === true
  cfg.pet.path = String(cfg.pet.path ?? '').trim().slice(0, 500)
  cfg.pet.repo = String(cfg.pet.repo ?? '').trim().slice(0, 500)
  // 老配置里叫 petId；统一迁到 pack，保留旧值，别让已经选好的角色丢回 default。
  // 注意先看原始输入：DEFAULTS.pet.pack 已经是 'default'，合并后再判空就永远判不到。
  if (packIn === '' && legacyPack) cfg.pet.pack = legacyPack
  delete cfg.pet.petId
  cfg.pet.pack = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(String(cfg.pet.pack ?? '').trim())
    ? String(cfg.pet.pack).trim()
    : 'default'
  cfg.pet.args = Array.isArray(cfg.pet.args) ? cfg.pet.args.map((x) => String(x)).slice(0, 20) : []
  const petSize = Number(cfg.pet.size)
  cfg.pet.size = Number.isFinite(petSize) ? Math.min(2, Math.max(0.5, petSize)) : 1.0
  cfg.pet.position = ['', 'bottom-right', 'bottom-left', 'top-right', 'top-left', 'center'].includes(String(cfg.pet.position ?? ''))
    ? String(cfg.pet.position ?? '')
    : ''
  cfg.pet.clickThrough = cfg.pet.clickThrough !== false
  const petIdle = Number(cfg.pet.idleSleepMin)
  cfg.pet.idleSleepMin = Number.isFinite(petIdle)
    ? Math.min(60, Math.max(1, Math.round(petIdle)))
    : DEFAULTS.pet.idleSleepMin
  const pokeGap = Number(cfg.pet.pokeMinGapMs)
  cfg.pet.pokeMinGapMs = Number.isFinite(pokeGap)
    ? Math.min(600_000, Math.max(5_000, Math.round(pokeGap)))
    : DEFAULTS.pet.pokeMinGapMs

  // 对话与界面（2026-10-25）：replyChars 由 LIMITS 夹值，这里只补布尔严格化
  cfg.chat = { ...DEFAULTS.chat, ...cfg.chat }
  cfg.ui = { ...DEFAULTS.ui, ...cfg.ui }
  cfg.ui.ownerHintDismissed = Boolean(cfg.ui.ownerHintDismissed)

  return cfg
}

/**
 * 时段校验：两个合法 HH:MM 且起止不同。
 * 坏值一律回退到**它自己的默认**，不跟着别的时段走
 * （否则把"醒来时间"改坏会顺手把"上网时间"也改掉）。
 */
function validWindow(w, fallback) {
  const a = Array.isArray(w) ? w : fallback
  const ok = a.length === 2 && TIME_RE.test(String(a[0])) && TIME_RE.test(String(a[1])) && String(a[0]) !== String(a[1])
  return ok ? [String(a[0]), String(a[1])] : [...fallback]
}

function dedupe(arr) {
  const seen = new Set()
  const out = []
  for (const x of Array.isArray(arr) ? arr : []) {
    const s = String(x ?? '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/**
 * 白名单输入 → 名字数组（纯函数）。
 * 分隔符与界面一致：半角/全角逗号、空格、换行都算，去重保序。
 */
/**
 * 她这条会话该用哪套 agent preset（2026-11-07 真机）。
 *
 * 配置里写空 = "交给宿主默认"——而宿主 0.2.0-rc 的默认是 `ptc`：只有 run_code
 * 能直接叫，她自己的工具全得包在 run_code 里，守卫一挡就全废。空字符串这个
 * 含义已经不成立了，这里把它解释成 `standard`（原生执行器）。写死的名字照用。
 */
export function presetOf(cfg = {}) {
  const p = String(cfg?.tools?.preset ?? '').trim()
  return p || 'standard'
}

export function parseToolNames(input) {
  // 数组也要再拆一次：界面偶尔会把「一项里带逗号」的东西整条提上来，
  // 拼错的名字就这样混过形状校验，最后整条收窄失效。
  const raw = (Array.isArray(input) ? input : [input]).flatMap((x) => String(x ?? '').split(/[,，\s]+/))
  const seen = new Set()
  const out = []
  for (const x of raw) {
    const s = String(x ?? '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/**
 * 白名单校验（纯函数）：拼错的字母、根本不存在的工具 → unknown，**不许保存**。
 *
 * 为什么必须挡（2026-10-24 查明）：宿主 `tools.restrict({ allow })` 遇到不认识的名字会
 * 抛错，整条收窄当场不生效——她会退回全量工具面。所以这里宁可不让存。
 *
 * `known` 传 null（拿不到名单）时只做形状校验，返回 checked:false，
 * 不把「不知道」当成「不存在」。
 */
export function validateToolNames(input, known) {
  const names = parseToolNames(input)
  const list = Array.isArray(known) ? known.map((x) => String(x)) : null
  const knownSet = list && list.length ? new Set(list) : null
  const unknown = []
  for (const n of names) {
    // 工具名一律小写 + 数字 + 下划线（宿主注册名就是这个形状）
    if (!/^[a-z][a-z0-9_-]*$/.test(n)) { unknown.push(n); continue }
    if (knownSet && !knownSet.has(n)) unknown.push(n)
  }
  return { ok: unknown.length === 0, names, unknown, checked: Boolean(knownSet) }
}

/**
 * 保存前的清洗（0.8.3，2026-10-31 issue #14 @ming-fish）：把「这台机器上确实没有」
 * 的名字丢掉，其余照常留下。
 *
 * 为什么不再整表拒绝：设置页的自动保存是**整表提交**，一个人手改过的 `config.json` 里
 * 只要留着一个早就没有的工具名，就会让整页所有设置都存不进去，而界面上的提示还指着
 * 「插件这一版还没接上它」——方向完全错了。他遇到的那个名字是裸的 `delete`。
 *
 * 丢弃不等于放过：丢掉的名字会随 `dropped` 原样回给界面，用户看得到自己少了什么，
 * 拼错的字母也不会悄悄生效。用户自己手输白名单的那条路（`saveTools`）仍然严格拦，
 * 因为那时候是**他刚敲进去的字**，该当场告诉他打错了。
 */
export function sanitizeToolNames(input, known) {
  const check = validateToolNames(input, known)
  const drop = new Set(check.unknown)
  const names = check.names.filter((n) => !drop.has(n))
  return { names, dropped: check.unknown, checked: check.checked }
}

/** 读配置（文件不存在时返回默认值，不写盘） */
export async function loadConfig(root) {
  const raw = await readConfig(root)
  let res
  if (raw === null) {
    res = { config: normalizeConfig({}), fresh: true, broken: false }
  } else {
    let broken = false
    try {
      res = { config: normalizeConfig(raw), fresh: false, broken }
    } catch {
      broken = true
      res = { config: normalizeConfig({}), fresh: false, broken }
    }
  }
  // 每次读配置都把节奏推给 bili 客户端：设置页保存后下一次请求就是新间隔，
  // 不用重启插件。失败也不能连累读配置本身。
  try {
    setPacing(res.config?.bili)
  } catch {
    /* 节奏挂了不影响读配置 */
  }
  return res
}

/** 合并式更新：只改你传的键，其余保持。传未知键会原样存下（向前兼容）。 */
export async function updateConfig(patch, root) {
  const { config: cur } = await loadConfig(root)
  const merged = deepMerge(cur, patch && typeof patch === 'object' ? patch : {})
  const next = normalizeConfig(merged)
  await writeConfig(next, root)
  return next
}

function deepMerge(base, patch) {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v)
    } else if (v !== undefined) {
      out[k] = v
    }
  }
  return out
}

/** 当前是否落在今天的活跃时间窗内 */
export function inWindow(cfg, now = new Date()) {
  const [sh, sm] = cfg.window[0].split(':').map(Number)
  const [eh, em] = cfg.window[1].split(':').map(Number)
  const cur = now.getHours() * 60 + now.getMinutes()
  const start = sh * 60 + sm
  const end = eh * 60 + em
  return start <= end ? cur >= start && cur <= end : cur >= start || cur <= end
}

/** 今天的日期键（本地时区，YYYY-MM-DD） */
export function dateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 时间窗内随机一个落点（同一个 seed 稳定，便于测试） */
export function pickWakeTime(cfg, seed = Math.random()) {
  const [sh, sm] = cfg.window[0].split(':').map(Number)
  const [eh, em] = cfg.window[1].split(':').map(Number)
  const start = sh * 60 + sm
  let end = eh * 60 + em
  if (end <= start) end += 24 * 60
  const t = start + Math.floor(seed * (end - start))
  return ((t % 1440) + 1440) % 1440
}

export async function configFileInfo(root) {
  const p = paths(root)
  const raw = await readJson(p.config, null)
  return { path: p.config, exists: raw !== null, keys: raw ? Object.keys(raw) : [] }
}
