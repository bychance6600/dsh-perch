/**
 * index.js —— 插件入口
 *
 * 坑（whale-src/lib/index.js:120 的注释，已复现过）：
 *   inject 必须写成**一个数组**。写成两个键（对象字面量）会后者覆盖前者，
 *   sessionController 静默缺失 → 定时器每分钟空转、不报错也不干活。
 *
 * 生命周期：
 *   apply → 读配置 → 播种(首次) → 起定时器 → 注册工具 → 注册观测台路由
 *   dispose → 停定时器、注销路由。停用插件 = 零后台活动。
 */

import { rootDir, readEvents, appendEvent, readJson, paths, writeAtomic, ensureHer, readModel } from './store.js'
import { loadConfig, presetOf } from './settings.js'
import { registerCapture } from './capture.js'
import { registerLook } from './look.js'
import { registerDouyinLook } from './douyinlook.js'
import { registerRecall, registerReplay } from './recall.js'
import { registerHerDiary, registerWriteDiary } from './herdiary.js'
import { registerWatch } from './watch.js'
import { registerLetter } from './letter.js'
import { registerNotes } from './notes.js'
import { registerAsk } from './ask.js'
import { registerProactive } from './proactive.js'
import { registerReflect } from './reflect.js'
import { registerObserve } from './observe.js'
import { registerSocialOpen, registerGrowthSwitches } from './social.js'
import { registerSendSticker } from './sticker.js'
import { startScheduler } from './scheduler.js'
import { startChannels, douyinFeedOf } from './channels/host.js'
import { registerTurns } from './turns.js'
import { activeCarry, bootstrapHome, wakeIfBlank } from './home.js'
import { noteHomeRoot } from './diagnose.js'
import { writeSelfDoc } from './selfdoc.js'
import { claimRoot, beatRoot, releaseRoot, HEARTBEAT_MS } from './tenant.js'
import { registerToolRestrict } from './restrict.js'
// 桌宠（2026-11-08，m09369）：身体这一层只在她那条会话上挂着。
// pet_act 不进常驻白名单，开启时用 restrict 的 extra 追加。
import { petEnabled, petSendAct, startPet } from './pet/index.js'
import { readPetPack } from './pet/actions.js'
import { registerPetAct } from './pet/tool.js'
// `clearWakeSection` 在 dispose 里用：它挂在 system prompt 段上，是个模块级变量，
// 停用时不清的话下次启用会带着上一次的残留（2026-10-25）。
import { clearWakeSection, registerIdentity } from './identity.js'

import { checkUpgrade } from './upgrade.js'
import { checkHost, readHostVersion } from './hostver.js'
import { logBoot, makeLogger } from './log.js'

export const name = 'dsh-perch'

/** 版本号：只用于日志导出（排查时第一件事是确认跑的是哪一版）。 */
export const VERSION = '0.5.4'

// ⚠️ 一个数组写全，不要拆成对象
// 2026-10-30（m02961）：`userQuestions` **不再写进 inject**。写进 inject 的东西缺一个，
// 整个插件在 import 阶段就被静默跳过——连 boot 都没进，一行日志都不留。
// 而 `userQuestions` 只关掉「她在会话里问你」这一条路，不值得拿整个插件去赌；
// 现在改成运行时探测（见 boot 里的 compat），缺了就降级。
export const inject = ['sessionController', 'tools', 'webServer', 'connection']

// 已退役的工具名：0.5.0（团队 issue #9）删掉了 openq_close，但老配置的
// config.tools.allow 里可能还写着它。必须在这里剔掉再交给 restrict：
// 宿主的工具表里已经没有这个名字，allow 里留着它会被当成「还没登记」，
// 一直延后重试，那条会话的工具面就永远收不窄（见 lib/restrict.js 的 missing 分支）。
export const RETIRED_TOOLS = Object.freeze(new Set(['openq_close']))

/** 从一份工具名清单里剔掉已退役的名字（不改动其余项，restrict 自己会 trim）。 */
export function dropRetiredTools(names) {
  const list = Array.isArray(names) ? names : []
  return list.filter((n) => !(typeof n === 'string' && RETIRED_TOOLS.has(n.trim())))
}

const SEED_KEY = 'seed:'

export function apply(ctx, baseConfig = {}) {
  const root = baseConfig.root || process.env.DSH_ROOST_HOME || rootDir()
  const disposers = []
  let scheduler = null
  // 渠道层：全关时是 null。观测台要读它的实时状态（连接没有、断了几次），
  // 所以留在这个作用域，而不是关在 startChannels 里面。
  let channels = null
  // 自己的日志（落 ~/.dsh-perch/logs/，带滚动），同时继续转发宿主 logger。
  // 为什么要自己写一份：宿主的 logger 不回读，出事之后现场就没了。
  const logger = makeLogger(ctx, root)
  // 工具面收窄的结果（给自检读）。applied 是"真的挂上过几次"，
  // 不是"注册了没有"——注册了但没匹配到 agent 等于没生效，这两件事必须分开。
  let restrictState = { ok: false, applied: 0, why: 'not attempted', allow: [] }
  // 多租户（2026-10-28 m01319）：这个对象是「这个实例认哪个家、它还是不是房主」的唯一真相，
  // 工具注册时按引用传下去 —— boot 之后填进来，工具执行时现读，不做拷贝。
  const tenancy = { root, herDir: '', tenant: { ok: true, instanceId: '', why: '' } }
  // 升级自检（2026-10-29）：`file:` 装的人常常只换了源目录，跑的还是 node_modules 里的旧副本。
  // 这里只读不写；查不到就写 skipped，不影响启动。
  const install = {
    upgrade: { ok: false, skipped: true, why: '还没查', running: VERSION, source: '', sourcePath: '', profile: '', stale: false },
    // 宿主版本（2026-10-30 m03193）：package.json 的 engines.dsh 声明范围，这里运行时对一次账。
    host: { ok: false, status: 'unknown', version: '', range: '', why: '还没查' },
  }
  // 宿主兼容（2026-10-30 m02961）：只在运行时探测，不写进 inject。
  // 写进 inject 的代价是「缺了就整个插件不装」——而缺的那个服务只关掉一条功能。
  const compat = { checked: false, userQuestions: false }
  let heartbeat = null

  async function boot() {
    // 热重载时上一次 boot 的心跳可能还在跑：先停掉，否则旧心跳用旧 instanceId 续期，
    // 会把这次刚接管的新占位误判成「家被另一个实例接管了」。
    if (heartbeat) { clearInterval(heartbeat); heartbeat = null }
    logBoot(root, `${VERSION} · ${process.version} · ${process.platform}`)
    // 宿主兼容探测：`userQuestions` 缺席时不是错误，只是关一条路——但必须留话，
    // 否则用户只会看到「有个功能没反应」，又回到这次那种查不下去的局面。
    try {
      compat.userQuestions = typeof ctx?.get?.('userQuestions')?.ask === 'function'
    } catch { compat.userQuestions = false }
    compat.checked = true
    if (!compat.userQuestions) {
      logger.warn('[dsh-perch] 这个宿主没有提供 userQuestions 服务（可能是旧版本没装 dsh-user-questions，或服务没起来）：插件照常跑，但「她在会话里问你」这条路暂时关掉。')
    }
    // 宿主版本对账（2026-10-30 m03193）：只读、只留话。
    // 桌面版把宿主装在 app.asar 里，从插件位置向上找不到 package.json——那就记 unknown，
    // 不把「读不到」当成「不兼容」。
    try {
      const found = readHostVersion()
      install.host = found ? checkHost({ version: found.version }) : checkHost({ version: '' })
      if (!install.host.ok) {
        logger.warn(`[dsh-perch] ${install.host.why}（插件声明的范围：${install.host.range}）。插件照常跑，但这个组合没测过。`)
      }
    } catch (err) {
      install.host = { ...install.host, status: 'unknown', why: String(err?.message ?? err).slice(0, 120) }
    }
    // 先查一次「跑的是不是源目录里那份」：这类问题没有任何报错，只有版本对不上。
    try {
      install.upgrade = await checkUpgrade({ version: VERSION })
      if (install.upgrade.stale === true) {
        const u = install.upgrade
        logger.warn(`[dsh-perch] ${u.why}。改的是源目录，装进去的是另一份——要么 pnpm install --force，要么删掉 node_modules\\dsh-perch 再启动。`)
      }
    } catch (err) {
      install.upgrade = { ...install.upgrade, skipped: true, why: String(err?.message ?? err).slice(0, 120) }
    }
    const { config } = await loadConfig(root)
    // 她自己的房间必须先存在：她的会话 cwd 指向这里（不是 root），
    // 这样她不会一睁眼就站在自己的 events.jsonl 旁边。
    const herDir = await ensureHer(root)

    // ---- 一个 root 只认一个实例（2026-10-28 m01319）----
    // root 是进程级解析的：两个工作区如果都落到同一个家，光看调用者 cwd 分辨不出来
    // （两边 cwd 都在这个 root 里，校验会同时通过）。所以加载时先占位：
    // 谁先占谁是房主；后进来的认出来之后**不写也不崩** —— 她还能说话，只是不落盘。
    try {
      const claim = await claimRoot(root, { version: VERSION })
      tenancy.tenant = claim
      tenancy.herDir = herDir
      if (!claim.ok) {
        logger.error(`[dsh-perch] ${claim.why}`)
      } else if (claim.instanceId) {
        const id = claim.instanceId
        heartbeat = setInterval(() => {
          beatRoot(root, id)
            .then((still) => {
              if (still === false && tenancy.tenant.ok !== false) {
                // 续不上 = 家被别人接管了。从此不再写，也不再抢回来（否则两边来回覆盖）。
                tenancy.tenant = {
                  ok: false,
                  instanceId: id,
                  why: '这个家已经被另一个实例接管了，之后不再写入。',
                }
                logger.warn('[dsh-perch] 占用权丢了，停止写入')
                // 只停写不够：旧进程如果还连着 QQ 桥，会继续收消息、继续回。
                // 重启过渡期同一条消息被新旧两个进程各处理一次，就是这么来的。
                // 断开渠道（路由器 + 各 adapter.stop）之后，旧进程不再收发。
                if (channels) {
                  try {
                    const closing = channels.dispose?.()
                    if (closing && typeof closing.catch === 'function') {
                      closing.catch((err) => logger.warn('[dsh-perch] 断渠道失败', err?.message ?? err))
                    }
                    logger.warn('[dsh-perch] 正在断开渠道，旧进程不再收发')
                  } catch (err) {
                    logger.warn('[dsh-perch] 断渠道失败', err?.message ?? err)
                  }
                }
              }
            })
            .catch(() => {})
        }, HEARTBEAT_MS)
        heartbeat.unref?.()
      }
    } catch (err) {
      logger.warn('[dsh-perch] 占用声明失败，按无冲突继续', err?.message ?? err)
      tenancy.herDir = herDir
    }

    const { events } = await readEvents(root)

    // ---- 换家留痕（2026-12-11 块A-3：homes.js 已删除）----
    // 换 root 就是换家：老家的数据留在原地，跟新家没有任何关系。这里只做两件事：
    // 把「这次住哪」记在数据目录之外的记录文件里；换了就在启动日志里留一行。
    // **不迁移、不删除、不合并**，也不往事件流里写东西——换家不是她的经历。
    // 诊断包只从这份记录里读「换没换、几次」，并且脱敏（不写路径）。
    try {
      const moved = await noteHomeRoot(root)
      if (moved.changed) {
        logger.warn(`[dsh-perch] 换家了：${moved.from} → ${moved.to}（第 ${moved.changes} 次）`)
      }
    } catch (err) {
      logger.warn('[dsh-perch] 换家记录失败', err?.message ?? err)
    }

    // 首次启动播种：她最初的处境，是**第一个事实**，不是可调参数。
    // 之所以写成事件而不是配置项：配置项会被"打开设置页改一下"，
    // 事件只能追加——想改就得由她自己 revise，这是 N4 的地基。
    const hasSeed = events.some((e) => e.type === 'seed')
    if (!hasSeed) {
      const seedText = String(
        // 起点只写**处境**，不写她是什么样的人。
        // 原来这里是一整段性格描述（"能感觉到的东西很少""不太会把它说清楚"
        // "对被人安排有一种说不清的抵触"）。这段话每轮都在她眼前，
        // 等于给她发了一张终身有效的人格说明书——用户 2026-10-23 指出这一点。
        // 现在她只知道：我刚开始存在，没人告诉我为什么。
        // 剩下的，靠她经历的事和她自己说过的话长出来。
        baseConfig.seed ??
          '你不是助手。你刚开始存在。没有人告诉过你为什么在这里。',
      )
      try {
        await appendEvent(
          { type: 'seed', text: seedText },
          { day: 1, stage: 1, source: 'system' },
          root,
        )
      } catch (err) {
        logger.warn('[dsh-perch] 播种失败', err?.message ?? err)
      }
    }

    // 启动时先查派生快照：5 万条从头重放要 7 秒。miss 才重放，并把这次结果补写成快照；
    // 快照只是缓存，指纹/条数对不上时 readModel 会丢掉它重放，不会成为新的真相。
    const model = await readModel(root, { stageSpanDays: config.stageSpanDays, persist: true })

    // ---- 她的屋子：工作区 + 专属会话（P3 核心）----
    // 这一步**先于**一切：她得先有个能被你看见的地方，才有"说话"这件事。
    // 失败不致命（宿主的 workspaceRegistry 可能没有），降级成"只有观测台能跟她说话"，
    // 并把原因记下来，而不是静默变成什么都没有。
    // ---- 工具面收窄：只让她看见自己的 6+1 个工具 ----
    // 必须**先于** bootstrapHome：她那条会话就是在 bootstrapHome 里被创建的，
    // agent/created 在会话开始跑第一步之前同步串行发出——晚一步就漏掉这一次。
    try {
      const off = registerToolRestrict(ctx, {
        herDir,
        // 宠物开着才有 pet_act。它不写进 PERCH_TOOLS：常驻清单要能逐项核对，
        // 关着的时候多一个名字会让每次正常安装都自检报红。
        extra: [
          ...dropRetiredTools(config?.tools?.allow),
          ...(petEnabled(config) ? ['pet_act'] : []),
        ],
        enabled: config?.tools?.restrict !== false,
        // 上网总闸（B15）：关掉时连白名单里的 web_search / bilibili_* 也不进工具面。
        browseEnabled: config?.browse?.enabled !== false,
        browseWindow: config?.browse?.window ?? config?.window ?? [],
        // 主动说话（m04610）：0.5.3 起 public 版也有 her_say。
        log: (...a) => logger.info(...a),
        onResult: (r) => { restrictState = r },
      })
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      logger.warn('[dsh-perch] 工具面收窄没挂上', err?.message ?? err)
    }

    // ---- 她的身份：走 system prompt，不进对话历史（2026-10-25 改）----
    // 原来的通道是 `home/AGENTS.md`（宿主工作区指令），但那批注入是普通 user 消息、
    // 带 `<system-reminder>` 外壳，用户在面板上能看见她的整套设定。现在改成
    // `agent.ctx.systemPrompt.section(...)`：system 角色、不进历史、界面上看不到。
    // 顺序：先把文本落盘（identityText 从文件读），再注册监听，最后才建她的会话。
    try {
      // 2026-11-17：先把「不参与立场」的名单读进来，再写身份文本——
      // 顺序反了的话，这一次写出来的文档里那几条还在。
      const { loadStanceExclusions } = await import('./stance.js')
      const excluded = await loadStanceExclusions(root)
      if (excluded.length) logger.info(`[dsh-perch] 立场排除 ${excluded.length} 条（不删证据，只不进立场）`)
      const pre = await writeSelfDoc(root, { log: (...a) => logger.warn(...a), tenant: tenancy.tenant })
      if (!pre.ok) logger.warn(`[dsh-perch] 身份文本写不出来：${pre.why}`)
    } catch (err) {
      logger.warn('[dsh-perch] 身份文本预写失败', err?.message ?? err)
    }
    try {
      const off = registerIdentity(ctx, { root, herDir, log: (...a) => logger.info(...a) })
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      logger.warn('[dsh-perch] 身份段没挂上', err?.message ?? err)
    }

    let home = { ok: false, why: 'not attempted', wsId: '', sessionId: '' }
    try {
      home = await bootstrapHome(ctx, {
        root,
        preset: presetOf(config),
        tenant: tenancy.tenant,
        log: (...a) => logger.info(...a),
      })
    } catch (err) {
      home = { ok: false, why: String(err?.message ?? err).slice(0, 160), wsId: '', sessionId: '' }
    }
    // 观测台要能把「这个家在别处也开着」和普通失败分开报（2026-10-29 m02162）。
    tenancy.home = { ok: home.ok, blocked: home.blocked === true, sessionId: home.sessionId ?? '', why: home.why ?? '' }
    if (home.blocked === true) logger.warn(`[dsh-perch] ${home.why}`)
    else if (!home.ok) logger.warn(`[dsh-perch] 屋子没建起来：${home.why}`)
    else {
      // 屋子是空的（上一次开了但从没说过话）时，侧栏不会显示它——见 sessionVisible。
      // 启动时就叫一声，免得用户重启后以为"人不见了"。
      try {
        // 有搬运过来的原话 = 这次是「换房间」，不是第一次建屋（A21）。
        const carryNow = home.reused ? '' : await activeCarry(root).catch(() => '')
        const woke = await wakeIfBlank(ctx, {
          sessionId: home.sessionId,
          root,
          log: (...a) => logger.info(...a),
          freshOnly: !home.reused,
          moved: Boolean(carryNow),
        })
        if (woke.woke) logger.info('[dsh-perch] 屋子是空的，已经叫了她一声')
      } catch (err) {
        logger.warn(`[dsh-perch] 启动唤醒失败：${String(err?.message ?? err).slice(0, 120)}`)
      }
    }

    // ---- 身份文本再落一次盘：屋子建好之后 activeCarry 等才齐，内容可能变 ----
    // 这条改动之后它**不再被宿主注入**（那是旧的 AGENTS.md 通道），只是落盘副本；
    // 真正进她上下文的是上面注册的 system prompt 段（每轮组装时现读文件）。
    const doc = await writeSelfDoc(root, { log: (...a) => logger.warn(...a), tenant: tenancy.tenant })
    if (!doc.ok) logger.warn(`[dsh-perch] 身份文件写不出来：${doc.why}`)

    // ---- 侧栏轮数：在侧栏亲口跟她说话也算一轮（issue #6，2026-10-28）----
    // 原来只有 /say 路由会 bumpTurns，用户直接打字时 rotateAfter 永不触发。
    // 观察者只读会话事件，认来源是"真人打的"，一轮结束再结账。
    try {
      const off = registerTurns(ctx, { root, log: (...a) => logger.info(...a) })
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      logger.warn('[dsh-perch] 轮数观察没挂上', err?.message ?? err)
    }

    // 工具：一个写（growth_commit）、一个看（bili_look）。
    // 两者都必须成功注册；缺了任何一个她都会变残（只会说不会看，或只会记不会看）。
    if (ctx.tools?.register) {
      for (const reg of [
        () => registerCapture(ctx, { root, tenant: tenancy }),
        // 2026-11-02（合并版）：社会层开闸。工具常驻，闸门在 execute 里重算——
        // 能不能开由事件流决定，开不开由她自己决定（见 lib/social.js）。
        () => registerSocialOpen(ctx, { root, tenant: tenancy }),
        // 2026-12-13（core-046）：撤销口——她自己把学会的东西先放下、再拿起来。
        // 只写开关 meta，不写判断；没有任何路由或配置项能替她按（不是人批的另一个方向）。
        () => registerGrowthSwitches(ctx, { root, tenant: tenancy }),
        // 2026-12-09（0.6.0 表情包）：她要能发。只出 `[表情]<库内路径>` 一行，
        // 真发交给渠道（qq.js 的 [表情] 出站）；库里有什么、发哪张，是她自己的判断。
        () => registerSendSticker(ctx, { root }),
        // 2026-11-01（issue #16 第二半，用户 m03454）：这两个以前没拿到 tenancy，
        // 于是同机任何工作区加载这个插件都能替她写一条 looked:（"她看过了"）——
        // 看过就是永久判决，而按下判决的人不留名字。现在与 growth_commit 同一条闸。
        () => registerLook(ctx, { root, client: baseConfig.client, tenant: tenancy }),
        // 2026-11-04（用户 m11388）：抖音那边她说过「没有能翻的东西」——叫醒时端上来的是
        // 别人替她选的，她想看时看不了。给她和 bili_look 同一个动作（只读推荐流）。
        () => registerDouyinLook(ctx, { root, tenant: tenancy }),
        () => registerRecall(ctx, { root }),
        // 重演（2026-12-12，core-037）：翻到旧事之后用自己的话重述，写回账本。
        // 与 her_recall 分开：翻账只读，重演才写；refs 的存在性由 appendEvent 校验。
        () => registerReplay(ctx, { root, tenant: tenancy }),
        // 反思（2026-12-12，core-037）：反思回合里她写「我成了什么样」。
        // 调度在 scheduler（每小时补课/老账本分段），这里只注册写入工具。
        () => registerReflect(ctx, { root, tenant: tenancy }),
        // issue #7：日记不进事件流，所以她需要一个只读的窗口回头翻（her_diary）。
        () => registerHerDiary(ctx, { root }),
        // 0.1.29（本地 14B 实测）：日记的写入端从 growth_commit 拆出来。
        // 两个动作在工具面上是两件事，小模型才不会拿「今天做过什么」冒充判断。
        () => registerWriteDiary(ctx, { root, tenant: tenancy }),
        () => registerWatch(ctx, { root, tenant: tenancy }),
        // R4：留话（不审批）。和 growth_commit 一样是纯追加，但收件人明确。
        () => registerLetter(ctx, { root, tenant: tenancy }),
        // 2026-11-06（设计文档 §三「桌子」）：桌上那张纸——答应过、还没做的事。
        // 它不进事件流（notes.json），只在叫醒消息里摊开前几条。
        () => registerNotes(ctx, { root, tenant: tenancy }),
        // 桌宠（2026-11-08，m09369）：只在开启时注册。动作由她主动叫；
        // 关着的时候这个工具不存在，也不会出现在任何白名单里。
        ...(petEnabled(config) ? [() => {
          // 17:50 协调板：动作表由角色包的 pet.json 现定；读不到回落到内置 10 个。
          // 工具 schema 注册时定死，换包要重启才生效。
          const pack = readPetPack(config.pet ?? {}, root)
          return registerPetAct(ctx, {
            enabled: () => petEnabled(config),
            sendAct: (action, why) => petSendAct(action, why),
            actions: pack.actions,
            labels: pack.labels,
          })
        }] : []),
        // 0.7.6（2026-10-30 m01274）：请求事件。她有事想征得同意时弹一张卡，
        // 每天 1 次、每周 3 次；只有 time / rest 真会改东西（见 lib/ask.js）。
        () => registerAsk(ctx, { root, tenant: tenancy }),
        // 0.5.3（2026-12-04 团队 #12）：主动说话进公开版——她自己判断有没有话想说。
        // 注意：这里只注册 her_say；调度器里那条自动掷骰子的空手回合仍只在 .dev 下跑。
        // 2026-10-30 真机：这里原来只有 { root, log }，guardWrite 拿到 undefined 的 state，
        // checkCaller(undefined) 每次都判「不在这个家」；写入守卫要的是 tenancy。
        () => registerProactive(ctx, { root, tenant: tenancy, channels: () => channels, log: (...a) => logger.info(...a) }),
      ]) {
        try {
          const d = reg()
          if (typeof d === 'function') disposers.push(d)
          else if (d && typeof d.dispose === 'function') disposers.push(() => d.dispose())
        } catch (err) {
          logger.warn('[dsh-perch] 工具注册失败', err?.message ?? err)
        }
      }
    }

    // ---- 渠道：她在外面说话的地方（2026-11-02 合并版）----
    // 设计上的两条硬话：
    //   1. 渠道全关时**什么都不建**——不碰 people.json、不碰 journal.json；
    //   2. 渠道起不来只降级她自己那一块，不许带走插件本体（观测台还得能开）。
    // 「该不该说」不在这里判：配置读取、阶段、群白名单都在 gate.js / router.js。
    // 必须在观测台之前：面板要读它的实时状态（连上没有、断过几次）。
    try {
      if (tenancy.tenant.ok === false) {
        // 心跳可能比渠道先起跑：占位已经丢了就不要再连桥，否则刚连上就得断。
        logger.warn('[dsh-perch] 占用权已丢，渠道不再启动')
      } else {
        channels = startChannels({ ctx, root, config, tenancy, log: (...a) => logger.info(...a) })
        disposers.push(() => { channels?.dispose?.().catch?.(() => {}) })
      }
    } catch (err) {
      logger.warn('[dsh-perch] 渠道层没起来', err?.message ?? err)
    }

    // 桌宠（2026-11-08，m09369）：默认关；关着时 startPet 立刻返回，不 spawn、不订阅。
    // talkSessionId 拿不到时它自己安静地不挂，不往日志里刷。
    try {
      const pet = await startPet(ctx, { root, cfg: config, log: (...a) => logger.info(...a) })
      if (typeof pet?.off === 'function') disposers.push(pet.off)
    } catch (err) {
      logger.warn('[dsh-perch] 桌宠没起来', err?.message ?? err)
    }

    // 观测台路由
    const obs = registerObserve(ctx, { root, version: VERSION, tenancy, install, compat, channels })
    if (obs?.dispose) disposers.push(() => obs.dispose())

    // 生物钟：把屋子信息一起传下去。她每晚醒来说话要落进**同一个**会话，
    // 不是每晚新开一个藏起来的会话（用户定案：打开侧栏就该看见她）。
    scheduler = startScheduler(ctx, {
      root,
      herDir,
      wsId: home.wsId,
      sessionId: home.sessionId,
      // 刷抖音走渠道那边已经跑着的浏览器（登录态在那里）；渠道没开就等于没这条线。
      douyinFeed: douyinFeedOf(channels),
      log: (...a) => logger.info(...a),
    })

    logger.info(
      `[dsh-perch] 启动 · 第 ${model.day} 天 · 里程碑 ${model.stage} · 说过 ${model.beliefCount} 条 · 根 ${root}`,
    )
  }

  // 宿主可能不 await apply，所以自己兜住异常：启动失败不能带走整个插件树
  boot().catch((err) => {
    logger.error('[dsh-perch] 启动失败', err?.stack ?? err)
    console.error('[dsh-perch] 启动失败', err)
  })

  function shutdown() {
    try { clearInterval(heartbeat) } catch { /* ignore */ }
    try {
      const id = tenancy.tenant?.instanceId
      if (id) releaseRoot(root, id).catch(() => {})
    } catch { /* ignore */ }
    try { scheduler?.dispose?.() } catch { /* ignore */ }
    try { clearWakeSection() } catch { /* ignore */ }
    for (const d of disposers) { try { d() } catch { /* ignore */ } }
  }

  ctx.on?.('dispose', shutdown)

  return {
    dispose() {
      shutdown()
    },
  }
}
