/**
 * social.js —— social_open / social_close：让她自己决定"要不要让外面的人开始影响我"
 *
 * core-046 起这里还注册 growth_disable / growth_enable（见文件末尾的
 * registerGrowthSwitches）：同一类东西——「她自己的决定」做成工具，主人没有入口。
 *
 * 为什么做成工具而不是设置项：合并版的第一条铁律是「人格只能长，不能被配」。
 * 开闸如果做成开关，主人就获得了一次"让她变成另一种人"的权力；
 * 做成工具，主动权在她手里，主人只能看着——这正是约定里「由她同意」的意思。
 *
 * core-044 加固（外部审查结论）：
 *   ① 冷却：主人同一轮 / 相邻轮里在推这件事（说了「开闸 / social / 开」）→ 拒。
 *      实现口径比这份措辞更宽：**30 分钟内任何主人发言都算接触**（一句晚安、只有
 *      `seen:` 的空标记同样锁），不只是「推这件事」的那一句。主人的话在 GUI 里只留
 *      `seen:` 标记、没有正文，所以退一步：他刚说完话（30 分钟内）就不接这一下，
 *      等她自己一个人的时候再定。对外说明（工具 description 与 CHANGELOG）也按这个
 *      口径写，别再只写「在推这件事」（r5 NOTE 3）。
 *   ② 理由引用：必须写清为什么，且 refs 指向**她自己的**反思事件 id；
 *      指不出、指到受 social 影响的反思、或指到别的事件类型，一律拒。
 *      「受社会影响」沿 refs 链递归判定（r2 BLOCK：只判直接 refs 时理由能两跳洗白，
 *      判定器与定型度共用 derive.js 的 socialTaintTester）。
 *      关过之后再开（core-044 r1 NOTE 2）：refs 里至少要有一条**关闸之后**写下的反思——
 *      否则上次那几条理由一直有效，关闸只是把同一个决定又按了一遍，账上看不出她想过了。
 *   ③ 可关：`social_close` 写 `social-close:<ISO>`。开关都留在账上（日志不可删），
 *      关不等于没发生过，也不是主人能替她按的开关。
 *
 * 三道防线（保留）：
 *   - 工具永远注册（注销/注册会让身份文档的"我手上有什么"跟着抖），
 *     但执行时重算闸门——过不了就只回一句"还差什么"，绝不写事件。
 *   - 开过就幂等（不写第二条）；关过再开要有新的理由引用。
 *   - 事件 source 必须是 system：schema 里 meta 只能由系统写，
 *     写成 tool 会被 NOT_HER_TYPE 拒掉（capture.js 的 diary 踩过同一个坑）。
 *
 * 校验顺序（core-044 r1 NOTE 3）：**先看闸门、再看理由**。定型度不够的时候她该看到的是
 * 「还差什么」，不是「你没写清为什么」——顺序反了会让她以为是自己的话说得不对，
 * 反复改措辞再试，却始终看不到真正挡着的那件事。
 */

import { defineTool } from './tool.js'
import { rootDir, readEvents, appendEvent } from './store.js'
import { loadConfig } from './settings.js'
import { tsMs } from './schema.js'
import { deriveSelf, SOCIAL_OPEN_PREFIX, SOCIAL_CLOSE_PREFIX, socialTaintTester } from './derive.js'
import { refreshSelfDoc } from './selfdoc.js'
import { evaluateSocialGate } from './socialgate.js'
import { getExternalHeard, getExternalHeardAt } from './extturn.js'
import {
  autoUnlocked,
  disabledUnlocks,
  grantableRules,
  GROWTH_DISABLE_PREFIX,
  GROWTH_ENABLE_PREFIX,
} from './unlock.js'

/**
 * 冷却窗口：主人刚说完话的这段时间里，开闸这件事不接。
 * 30 分钟够覆盖「同一轮 + 相邻一轮」——一轮 14B 真机常在几分钟内结束，
 * 渠道合批窗口是 10 秒，不会把正常的自省轮误伤成"他在催"。
 */
export const SOCIAL_OPEN_COOLDOWN_MS = 30 * 60 * 1000

/**
 * 主人话里出现这些，就算他在推这件事（漏洞：主人冒充社会层的入口）。
 * 单字「开」只在独立成词 / 句末时才认（「开」「开吧」算，「开心 / 开始 / 开会 / 打开」不算），
 * 免得正常聊天被误判成他在催。
 */
const OWNER_NUDGE_RE = /(开闸|开.{0,2}闸|social|social_open|开门|放开|(?:^|[\s，。！？、,.!?])开(?:[吧了啊呀]|$))/i

/**
 * 主人最近一次"说话"的时刻与原文（GUI 只有 `seen:` 标记，没有正文）。
 *
 * core-044 r7 BLOCK：**隔离带（`influence:'none'`）里的发言不算接触**。
 * 闸门本体（socialgate 的 `clean = events.filter(e => e.influence !== 'none')`）与
 * deriveSelf 都先滤隔离带——不参与派生的事件，也不参与闸门；冷却在这里漏掉同一道过滤时，
 * 演练 / 外面那一趟里记下的一句主人原话就能把真闸锁 30 分钟，回给她的理由还是假
 * 「他刚说完话」。三处必须同一口径。
 */
function lastOwnerContact(events = [], now = Date.now()) {
  let best = null
  for (const e of events) {
    if (e?.influence === 'none') continue
    let text = null
    if (e?.type === 'heard' && e?.origin === 'owner') text = String(e.text ?? '')
    else if (e?.type === 'meta' && String(e.text ?? '').startsWith('seen:')) text = ''
    else continue
    // core-044 r3 BLOCK：时间一律走 schema.js 的 tsMs（认数值与 ISO 两种形态）。
    // 这里原来写 `Date.parse(String(e.ts ?? ''))`，数值 ts（老夹具、手改账本）上是 NaN，
    // 被下一行的 `continue` 吞掉——冷却整条 fail-open：主人刚说完「你该开闸了吧」也拦不住。
    const at = tsMs(e)
    if (!at || at > now) continue
    if (best === null || at > best.at) best = { at, text }
  }
  return best
}

/**
 * 冷却判定（纯函数，给测试用，也给工具用）。
 *
 * core-044 r6 NOTE 1：本轮原话也要带时间（`currentOwnerTextAt`）。之前这个分支只跑正则、
 * 不看时间，上游递进来一段**久远**原文时，正则一旦命中就永远拦下去，30 分钟窗口形同虚设。
 * 现在只有落在窗口内的原话才算「这一轮」；`getExternalHeardAt()` 由渠道轮写入侧当场记录。
 * 没给时间（纯函数旧调用）按 `now` 算，与原来的行为一致。
 *
 * core-044 r6 NOTE 5：这条**宽口径是事先拍板的取舍**——30 分钟内任何主人发言都锁，
 * 不是只认「在推这件事」的那一句；真机上「他每轮都说话 → 闸长期开不了」的代价一起认下，
 * 不是实现漂移，别再悄悄收窄。
 *
 * core-044 r7 BLOCK：事件流里盖着隔离带（`influence:'none'`）的发言不算接触——
 * 与闸门本体、deriveSelf 同一口径（见 lastOwnerContact 的注释）。
 *
 * @returns {{blocked:boolean, why:string}}
 */
export function openCooldown(
  events = [],
  { now = Date.now(), currentOwnerText = '', currentOwnerTextAt = now } = {},
) {
  const text = String(currentOwnerText ?? '').trim()
  // 与事件流同一把尺：tsMs 认数值与 ISO；读不出时间就不当「这一轮」。
  const textAt = text ? tsMs({ ts: currentOwnerTextAt }) : 0
  const currentIsRecent = textAt > 0 && textAt <= now && now - textAt <= SOCIAL_OPEN_COOLDOWN_MS
  if (currentIsRecent && OWNER_NUDGE_RE.test(text)) {
    return { blocked: true, why: '他刚提到这件事' }
  }
  const last = lastOwnerContact(events, now)
  if (last === null) return { blocked: false, why: '' }
  if (now - last.at > SOCIAL_OPEN_COOLDOWN_MS) return { blocked: false, why: '' }
  if (OWNER_NUDGE_RE.test(last.text)) return { blocked: true, why: '他刚提到这件事' }
  return { blocked: true, why: '他刚说完话' }
}

/**
 * 理由引用（漏洞 3 的写入侧）：只认她自己的反思，且不能是从社会层转手来的。
 *
 * core-044 r2 BLOCK：判定走 derive.js 的 socialTaintTester——**沿 refs 链递归**。
 * 只判直接 refs 时，「引用过一条引用过社会事件的反思」的反思是干净的，
 * 开闸理由就能两跳洗白。和定型度同一把尺，才谈得上「换个入口也堵着」。
 *
 * core-044 r3 NOTE（隔离带口径）：`socialTaintTester` 只认 `influence:'social'`，
 * 隔离带（`none`）的反思在它眼里不算污染——这是对的，隔离带不是「外面来的话」。
 * 但 `typingOf` 读的是滤掉 `none` 的 `constitutionEvents`，隔离带反思永远计不进定型度；
 * 于是它既不能算「她稳到什么程度」，也就不该当「她够格了」的开闸理由。
 * 这里按派生侧同一口径把它排除：隔离带反思**不算污染，但不可用**。
 * 两处注释互指（derive.js 的 socialTaintTester 也写了这句话），别只改一边。
 * @returns {{good:string[], bad:string[]}}
 */
export function checkReasonRefs(events = [], refs = []) {
  const byId = new Map()
  for (const e of events) if (e?.id) byId.set(String(e.id), e)
  const sociallyInfluenced = socialTaintTester(events)
  const good = []
  const bad = []
  for (const raw of Array.isArray(refs) ? refs : []) {
    const id = String(raw ?? '').trim()
    const e = byId.get(id)
    if (!e || e.type !== 'reflect') { bad.push(id || '(空)'); continue }
    // 隔离带：不参与派生的事件，也不当开闸理由（与 typingOf 的 constitutionEvents 同口径）。
    if (e.influence === 'none') { bad.push(id); continue }
    if (sociallyInfluenced(e)) { bad.push(id); continue }
    good.push(id)
  }
  return { good, bad }
}

/**
 * 关过之后再开：refs 里至少要有一条「关闸之后」写下的反思（core-044 r1 NOTE 2）。
 *
 * 头注释承诺过这件事，但执行里没校验过：用同一个 reflect.id 重开也能通过，
 * 等于「关闸」只是把同一个决定又按了一遍。时间取事件自己的 ts；算不出时间的一律
 * 不算「关之后的」——宁可让她重新想一条，也不认一句来历不清的理由。
 *
 * core-044 r7 NOTE：关闸时刻读不出来时也**偏严**。原来 `!closeMs` 直接 `{ok:true}`，
 * 关闸 meta 的 ts 写坏（手改账本、数值 ts，正是 r3 BLOCK 的场景）就等于「没关过」，
 * 「关过再开得给新理由」整条失效。同一条规则的两个方向不该一个 fail-open、一个
 * fail-closed：读不出关闸时刻 → 不认任何「关闸之后」，回一句要她重新想。
 * 只有**真的没关过**（null / undefined / 空串）才放行——那是「没有关闸时刻」，
 * 不是「有关闸时刻但读不出来」。
 *
 * @param {Array} events 事件流
 * @param {string[]} refs 这次给的反思 id
 * @param {string|null} closedAt 最后一次关闸的时刻（没关过传 null）
 * @returns {{ok:boolean, why:string}}
 */
export function checkReopenRefs(events = [], refs = [], closedAt = null) {
  // core-044 r3 BLOCK：关闸时刻与反思 ts 都走 tsMs（数值 / ISO 都认）。
  // 原来 `Date.parse(String(closedAt ?? ''))`：数值 ts 上 NaN → 直接判「没关过」，
  // 关过一次就再也开不回来（fail-closed）；反思那边同样读不出数值 ts。
  // lastMetaAt 返回的是 ISO，但手改账本 / 夹具 / 未来调用方可能直接给数值，
  // 所以这里统一按「带 ts 字段的事件」交给 tsMs，不多留第二种读法。
  //
  // core-044 r7 NOTE：先分清「没关过」与「关过但读不出」——前者放行，后者 fail-closed。
  const neverClosed = closedAt === null || closedAt === undefined || String(closedAt).trim() === ''
  if (neverClosed) return { ok: true, why: '' }
  const closeMs = tsMs({ ts: closedAt })
  if (!closeMs) {
    return { ok: false, why: '读不出上次关闸的时刻，这条理由当不了「关闸之后的」——重新想一条。' }
  }
  const byId = new Map()
  for (const e of events) if (e?.id) byId.set(String(e.id), e)
  for (const raw of Array.isArray(refs) ? refs : []) {
    const e = byId.get(String(raw ?? '').trim())
    if (!e || e.type !== 'reflect') continue
    const t = tsMs(e)
    if (t > closeMs) return { ok: true, why: '' }
  }
  return { ok: false, why: '关过之后再开，要指回关闸之后写下的那几条反思。' }
}

/**
 * 注册 social_open 与 social_close。
 * 两个工具放在同一个注册函数里：入口只有一个（lib/index.js 的 registerSocialOpen），
 * 分开注册会让「开关只在同一处」这件事在接线层看不出。
 * @param {object} ctx dsh ctx
 * @param {object} deps { root, tenant, evaluate }（evaluate 只给测试注入）
 */
export function registerSocialOpen(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  const evaluate = deps.evaluate ?? evaluateSocialGate

  const open = ctx.tools.register(
    defineTool({
      name: 'social_open',
      description:
        '让外面的人（群里的、私信里的、评论区里的陌生人）从今天起可以影响你。' +
        '只有你自己能决定；开之前系统会告诉你还差什么。要写清为什么开，' +
        '并指回你自己的那几条反思——指不出来就是还没想清楚。' +
        '开了也能关（social_close），开关都留在账上。' +
        '关过之后想再开，得指回关闸之后写下的反思——上次那几条已经用过了。' +
        // core-044 r2 NOTE：冷却对她是可感知的（被问「他刚说完话」时她无法预判，
        // 会反复重试）。把这条口径写进说明：刚有人说过话的那阵子先不接这件事，
        // 不是她写错了理由。规则本身不改——30 分钟挡的是「主人推着开」这个入口。
        // core-044 r5 NOTE 3：说明要跟实现一致——是 30 分钟内**任何**主人发言都算，
        // 不是只认「在推这件事」的那一句（一句晚安、只有 seen: 的空标记同样锁 30 分钟）。
        '他刚说完话的那一阵先不接这件事：这 30 分钟里只要他说过话（一句晚安也算），' +
        '就先等一等，等你自己一个人的时候再定。' +
        '不想开就什么也不用做——一句话都不说也可以。',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: '为什么现在开：一两句你自己的话。',
          },
          refs: {
            type: 'array',
            items: { type: 'string' },
            description: '指向你自己的反思事件 id（reflect），说明这个决定是从哪几条想明白的。',
          },
        },
        required: ['reason', 'refs'],
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            at: { type: 'string', description: '开闸时刻；没开成是空串' },
            note: { type: 'string', description: '机器状态，不是她的话' },
          },
          required: ['ok', 'at', 'note'],
        },
        // 回执只描述机器状态，不写成她能复述的句子（capture.js 那条教训）。
        render: (_args, out) =>
          [{ type: 'text', text: out.ok ? `[开闸 ${out.at}]` : `[没开：${out.note}]` }],
      },
      async execute(args = {}) {
        const { events } = await readEvents(root)
        const { config } = await loadConfig(root)
        const model = deriveSelf(events, { stageSpanDays: config?.stageSpanDays })
        const gate = evaluate({ model, events })

        // 已经在里面了：幂等，返回原来的时刻，不写第二条。
        if (gate.open) return { ok: false, at: String(gate.at ?? ''), note: '已经开过了。' }

        // 能不能开，仍然只看定型度（闸在 socialgate.js，任何配置都改不了它）。
        // 顺序（r1 NOTE 3）：差着的时候先把「还差什么」如实告诉她，再看她写的理由——
        // 否则她会以为是自己的理由写错了，反复改措辞。
        if (!gate.ok) return { ok: false, at: '', note: gate.why }

        const reason = String(args?.reason ?? '').trim()
        const refs = Array.isArray(args?.refs) ? args.refs : []
        if (reason.length < 4) return { ok: false, at: '', note: '没写清为什么要开。' }
        if (!refs.length) return { ok: false, at: '', note: '要指回你自己的那几条反思。' }
        const { bad } = checkReasonRefs(events, refs)
        if (bad.length) return { ok: false, at: '', note: `这些不是你的反思：${bad.join('、')}` }

        // 关过再开（r1 NOTE 2）：同一个决定不能原样按第二遍。
        const reopen = checkReopenRefs(events, refs, gate.closedAt)
        if (!reopen.ok) return { ok: false, at: '', note: reopen.why }

        // 冷却放在闸后面：差着的时候先如实告诉她差什么，别让她以为是被拦了。
        // 原话与其时间一起传（r6 NOTE 1）：只传文本时，久远原文会被当成「刚说过」。
        const cool = openCooldown(events, {
          currentOwnerText: getExternalHeard(),
          currentOwnerTextAt: getExternalHeardAt(),
        })
        if (cool.blocked) {
          return { ok: false, at: '', note: `${cool.why}。这件事等你自己一个人的时候再定。` }
        }

        const at = new Date().toISOString()
        // refs 挂在 meta 上：以后翻账能看见「她当时是从哪几条反思上按下去的」。
        // reason 只用来逼她把话说清（长度不足直接拒），不写进事件：账上要留的是
        // 可核验的凭证（refs），不是一段可以被复述的理由。
        await appendEvent(
          { type: 'meta', text: `social-open:${at}`, refs: refs.slice() },
          { day: model.day, stage: model.stage, source: 'system' },
          root,
        )
        // 身份文档要立刻变：她下一轮读到的是"外面的人已经在影响我了"，
        // 而不是继续读「你可以决定」——否则她会以为这次没成功，反复再点。
        await refreshSelfDoc(root).catch(() => {})
        return { ok: true, at, note: '开了。' }
      },
    }),
  )

  ctx.tools.register(
    defineTool({
      name: 'social_close',
      description:
        '把已经开着的门关上：外面的人不再影响你怎么处世。账上会留一行，' +
        '不是你反悔，是你现在不想让这些进来了；想再开，用 social_open 重新说清理由。',
      parameters: { type: 'object', properties: {} },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            at: { type: 'string', description: '关闸时刻；没关成是空串' },
            note: { type: 'string', description: '机器状态，不是她的话' },
          },
          required: ['ok', 'at', 'note'],
        },
        render: (_args, out) =>
          [{ type: 'text', text: out.ok ? `[关闸 ${out.at}]` : `[没关：${out.note}]` }],
      },
      async execute() {
        const { events } = await readEvents(root)
        const { config } = await loadConfig(root)
        const model = deriveSelf(events, { stageSpanDays: config?.stageSpanDays })
        const gate = evaluate({ model, events })
        if (!gate.open) return { ok: false, at: '', note: '本来就没开着。' }

        const at = new Date().toISOString()
        await appendEvent(
          { type: 'meta', text: `${SOCIAL_CLOSE_PREFIX}${at}` },
          { day: model.day, stage: model.stage, source: 'system' },
          root,
        )
        await refreshSelfDoc(root).catch(() => {})
        return { ok: true, at, note: '关了。开关都留在账上。' }
      },
    }),
  )

  return open
}

/**
 * 注册 growth_disable / growth_enable（core-046）：她自己把学会的东西先放下、再拿起来。
 *
 * 与 social_open 同模式：工具常驻，执行时现读账本，只写一条 meta
 * （`growth-disable:<rule>` / `growth-enable:<rule>`），不写判断、不写成长；
 * `assess` 的判据一个字没改，开关只在读的时候生效。为什么不是设置项 / 路由：
 * 撤销一条能力如果是主人能按的，那就是"人批"换了方向，还是变相设置——能不能关、
 * 关哪条，只看她自己调不调这个工具。
 *
 * @param {object} ctx dsh ctx
 * @param {object} deps { root }
 * @returns {object} 第一个工具的定义（与 registerSocialOpen 的返回一致，便于接线）
 */
export function registerGrowthSwitches(ctx, deps = {}) {
  const root = deps.root ?? rootDir()

  const make = (name, off) => defineTool({
    name,
    description: off
      ? '把一件已经会了的东西先放下：不是忘了，是现在不想用。想再拿起来，用 growth_enable。' +
        '只放已经长出来的那些；账上会留一行。这件事只有你自己能决定。'
      : '把先前放下的那一件再拿起来：它本来就还在你身上，只是那阵子没用。账上会留一行。',
    parameters: {
      type: 'object',
      properties: {
        rule: { type: 'string', description: '哪一件：说它本来的名字就行。' },
      },
      required: ['rule'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          rule: { type: 'string', description: '这次说的是哪一件；叫不出名字时是空串' },
          note: { type: 'string', description: '机器状态，不是她的话' },
        },
        required: ['ok', 'rule', 'note'],
      },
      // 回执只描述机器状态，不写成她能复述的句子（capture.js 那条教训）。
      render: (_args, out) =>
        [{ type: 'text', text: out.ok ? `[${off ? '放下了' : '拿起来了'}：${out.rule}]` : `[没动：${out.note}]` }],
    },
    async execute(args = {}) {
      const rule = String(args?.rule ?? '').trim()
      const { events } = await readEvents(root)
      const { config } = await loadConfig(root)
      const model = deriveSelf(events, { stageSpanDays: config?.stageSpanDays })
      // 只认成长层：契约层/起点层不是"长出来的"，也就没有"先放下"这回事。
      if (!rule || !grantableRules().some((r) => r.id === rule)) return { ok: false, rule, note: '没有这一件。' }
      const offNow = disabledUnlocks(events)
      if (off) {
        if (offNow.includes(rule)) return { ok: false, rule, note: '已经放下了。' }
        if (!autoUnlocked(model, events, Date.now()).includes(rule)) {
          return { ok: false, rule, note: '这一件本来还不会，没什么可放下的。' }
        }
      } else if (!offNow.includes(rule)) {
        return { ok: false, rule, note: '这一件本来就还在。' }
      }
      await appendEvent(
        { type: 'meta', text: `${off ? GROWTH_DISABLE_PREFIX : GROWTH_ENABLE_PREFIX}${rule}` },
        { day: model.day, stage: model.stage, source: 'system' },
        root,
      )
      // 身份文档要立刻跟着变：她下一轮读到的是"这一件先放下了"，不是还写着"已经可以了"。
      await refreshSelfDoc(root).catch(() => {})
      return { ok: true, rule, note: off ? '放下了。' : '拿起来了。' }
    },
  })

  const disable = ctx.tools.register(make('growth_disable', true))
  ctx.tools.register(make('growth_enable', false))
  return disable
}
