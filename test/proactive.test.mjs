/**
 * proactive.test.mjs —— 她主动开口（2026-10-30 m04610；0.5.3 起公开版）
 *
 * 为什么单独测：这一层最容易长成「系统命令她说话」。
 * 这里钉住四条边界：
 *   - 触发只是开门，不是任务（prompt 里可以什么都不做，不含「你应该」）；
 *   - 她说的话必须指回真实事件（refs 1–6 条，且得是她自己的话/听见的话）；
 *   - 频率是上限（一天最多几次、冷却几小时），不是每天必须说；
 *   - 工具默认就在白名单里（0.5.3 团队 #12），公开版与开发版同一套。
 */
import { test } from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fsx from 'node:fs'
import { deliverToOwner, deliverToSister } from '../lib/proactive.js'
import { saveChannelOwner } from '../lib/owner.js'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  PROACTIVE_MAX,
  PROACTIVE_TRIGGER,
  proactiveConfig,
  proactiveSection,
  proactiveState,
  turnsToday,
  lastTurnAt,
  idleHoursOf,
  countsForIdle,
  looseEnds,
  recentMaterial,
  findTriggerSeq,
  hideTrigger,
  sweepTriggers,
  registerProactive,
  writeSay,
} from '../lib/proactive.js'
import { dateKey } from '../lib/settings.js'
import { deriveSelf } from '../lib/derive.js'
import { readEvents } from '../lib/store.js'
import { HER_TOOLS } from '../lib/restrict.js'

async function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'fish-proactive-'))
  try {
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
    return await fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function line(root, ev) {
  appendFileSync(join(root, 'events.jsonl'), `${JSON.stringify({ v: 1, stage: 1, refs: [], verdict: null, confidence: 0.5, flags: [], ...ev })}\n`, 'utf8')
}

/** 事件数组直接造出来，避免每个用例都落一次盘。 */
function ev(over = {}) {
  const now = Date.now()
  return {
    id: 'ev_x',
    v: 1,
    ts: new Date(now).toISOString(),
    day: dateKey(new Date(now)),
    stage: 1,
    type: 'utterance',
    source: 'tool',
    text: '一句话',
    refs: [],
    verdict: null,
    confidence: 0.5,
    flags: [],
    ...over,
  }
}

const ON = { proactive: { enabled: true } }

test('六种不该开口的情况各有各的理由，别混成一句「不到时候」', () => {
  const now = Date.now()
  const old = new Date(now - 10 * 3_600_000).toISOString()
  const quiet = [ev({ ts: old })]

  assert.match(proactiveState({ config: {}, events: quiet, now }).why, /关着/)

  const used = [ev({ ts: old }), ev({ id: 'ev_t1', type: 'meta', text: `proactive-turn:${dateKey(new Date(now))}:1`, ts: new Date(now - 3 * 3_600_000).toISOString() }), ev({ id: 'ev_t2', type: 'meta', text: `proactive-turn:${dateKey(new Date(now))}:2`, ts: new Date(now - 2 * 3_600_000).toISOString() })]
  assert.match(proactiveState({ config: ON, events: used, now }).why, /上限/)

  const cooling = [ev({ ts: old }), ev({ id: 'ev_t', type: 'meta', text: `proactive-turn:${dateKey(new Date(now))}:x`, ts: new Date(now - 30 * 60_000).toISOString() })]
  assert.match(proactiveState({ config: ON, events: cooling, now }).why, /冷却/)

  const fresh = [ev({ ts: new Date(now - 60_000).toISOString() })]
  assert.match(proactiveState({ config: ON, events: fresh, now }).why, /还不到时候/)

  // 时间窗：她醒着的时段之外不开口。凌晨三点的一句「我想你了」不是自主，是作息被打乱。
  const away = (new Date(now).getHours() + 2) % 24
  const win = [`${String(away).padStart(2, '0')}:00`, `${String((away + 1) % 24).padStart(2, '0')}:00`]
  assert.match(proactiveState({ config: { ...ON, window: win }, events: quiet, now }).why, /时段/)
})

test('概率随「多久没说话」上升，但有上限；配置读进来会夹紧', () => {
  const now = Date.now()
  const hours = (h) => ev({ ts: new Date(now - h * 3_600_000).toISOString() })
  const a = proactiveState({ config: ON, events: [hours(7)], now })
  const b = proactiveState({ config: ON, events: [hours(20)], now })
  assert.equal(a.ok, true)
  assert.ok(b.chance > a.chance, '越久没说话，越可能开口')
  assert.ok(b.chance <= proactiveConfig(ON).maxChance)

  const far = proactiveState({ config: { proactive: { enabled: true, maxChance: 0.3 } }, events: [hours(99)], now })
  assert.ok(far.chance <= 0.3, '封顶必须生效，不然久了就必触发')

  const clamped = proactiveConfig({ proactive: { maxPerDay: 99, minIdleHours: -5, baseChance: 7 } })
  assert.equal(clamped.maxPerDay, 6, '上限是 1–6（A28）：再多就是打扰')
  assert.equal(clamped.minIdleHours, 0)
  assert.equal(clamped.baseChance, 1)

  // 2026-11-07（A28）：默认隔 3 小时才考虑开口；上限不设 0——
  // 0 会把「她自己开口」这条路整个关掉，而那不是这个旋钮该管的事。
  assert.equal(proactiveConfig({ proactive: { enabled: true } }).minIdleHours, 3)
  assert.equal(proactiveConfig({ proactive: { maxPerDay: 0 } }).maxPerDay, 1)
})

test('空手回合的正文只说事实和许可，不写「你应该」', () => {
  const text = proactiveSection({ now: Date.now(), state: { idleHours: 9.5, chance: 0.3 }, material: [{ id: 'ev_a', type: 'utterance', text: '今天有点累' }], loose: [{ id: 'ev_b', text: '你问过一件事，还没答复。' }] })
  assert.match(text, /没有人跟你说话/)
  assert.match(text, /想说什么就说/)
  assert.match(text, /他看得见/, '得说她的话有收件人，不然她以为只是记一笔')
  assert.match(text, /什么都不做|什么都别做/)
  assert.match(text, /1–6 条/)
  assert.doesNotMatch(text, /你应该/)
  assert.match(text, /\[ev_a\]/)
  assert.equal(PROACTIVE_TRIGGER.includes('应该'), false, '触发句不布置任务')
  assert.match(PROACTIVE_TRIGGER, /没有人跟你说话/)
})

test('材料只取她自己的话与听见的东西，悬着的事只列未答的 ask', () => {
  const now = Date.now()
  const events = [
    ev({ id: 'ev_u', ts: new Date(now - 3_600_000).toISOString(), text: '我说过一句' }),
    ev({ id: 'ev_m', type: 'meta', ts: new Date(now - 3_600_000).toISOString(), text: 'diary:2026-10-30' }),
    ev({ id: 'ev_h', type: 'heard', ts: new Date(now - 3_600_000).toISOString(), text: '听见一句' }),
    ev({ id: 'ev_ask', type: 'ask', ts: new Date(now - 3_600_000).toISOString(), text: '我想问你一件事' }),
  ]
  const m = recentMaterial(events, { now })
  assert.deepEqual(m.map((x) => x.id).sort(), ['ev_h', 'ev_u'])
  const loose = looseEnds(events, { now })
  assert.equal(loose.length, 1)
  assert.match(loose[0].text, /还没有得到答复/)

  const answered = [...events, ev({ id: 'ev_ans', type: 'answer', ts: new Date(now - 1000).toISOString(), ask: { askId: 'ev_ask', verdict: 'reject' } })]
  assert.equal(looseEnds(answered, { now }).length, 0, '答过了就不再算悬着')
})

test('her_say 必须指回真实事件：没 refs、超量、不存在、不是材料都写不进去', () => withRoot(async (root) => {
  line(root, ev({ id: 'ev_say', type: 'utterance', text: '我先前的记录', ts: new Date().toISOString() }))
  line(root, ev({ id: 'ev_meta', type: 'meta', text: 'diary:2026-10-30', ts: new Date().toISOString() }))

  assert.match((await writeSay(root, { text: '想说的话' })).note, /refs/)
  assert.match((await writeSay(root, { text: '想说的话', refs: ['ev_say', 'ev_say', 'ev_say', 'ev_say', 'ev_say', 'ev_say', 'ev_say'] })).note, /最多/)
  assert.match((await writeSay(root, { text: '想说的话', refs: ['ev_nope'] })).note, /不存在/)
  assert.match((await writeSay(root, { text: '想说的话', refs: ['ev_meta'] })).note, /不能当材料/)
  assert.match((await writeSay(root, { text: '想'.repeat(PROACTIVE_MAX + 1), refs: ['ev_say'] })).note, /最多/)
  assert.match((await writeSay(root, { text: '   ', refs: ['ev_say'] })).note, /写出来/)
}))

test('写下的一句会落成 utterance（带「她主动说」前缀）并留一条 proactive-say 记账', () => withRoot(async (root) => {
  const now = Date.now()
  line(root, ev({ id: 'ev_say', type: 'utterance', text: '我今天有点累', ts: new Date(now - 3_600_000).toISOString() }))

  const r = await writeSay(root, { text: '我想问你，晚饭吃了没有。', refs: ['ev_say'], why: 'care', now })
  assert.equal(r.ok, true, r.note)

  const { events } = await readEvents(root)
  const said = events.find((e) => e.id === r.id)
  assert.equal(said.type, 'utterance')
  assert.match(said.text, /^（她主动说）我想问你/)
  assert.deepEqual(said.refs, ['ev_say'])

  const meta = events.find((e) => e.type === 'meta' && String(e.text ?? '').startsWith(`proactive-say:${dateKey(new Date(now))}`))
  assert.ok(meta, '得留一条记账，事后查得到她那天为什么开口')
  assert.match(meta.text, /care/)
}))

test('her_say 的每日上限真拦，元话语不算一次开口，坐标用 deriveSelf（A20）', () => withRoot(async (root) => {
  const now = Date.now()
  const t0 = now - 10 * 86_400_000
  line(root, ev({ id: 'ev_seed', type: 'seed', text: '种', source: 'system', ts: new Date(t0).toISOString(), day: dateKey(new Date(t0)) }))
  line(root, ev({ id: 'ev_say', type: 'utterance', text: '我先前的记录', ts: new Date(now - 3_600_000).toISOString() }))

  // 元话语：说的是「这轮没什么要说」，不是一句真的话，不能记成开口。
  const before = (await readEvents(root)).events.length
  const meta = await writeSay(root, { text: '这轮没什么要说的', refs: ['ev_say'], now })
  assert.match(meta.note, /不算开口/)
  assert.equal((await readEvents(root)).events.length, before, '被拦下的不能落进事件流')

  const a = await writeSay(root, { text: '第一句。', refs: ['ev_say'], now })
  const b = await writeSay(root, { text: '第二句。', refs: ['ev_say'], now })
  assert.equal(a.ok, true, a.note)
  assert.equal(b.ok, true, b.note)

  // 默认一天 2 次；第三次要挡在写事件之前。
  const c = await writeSay(root, { text: '第三句。', refs: ['ev_say'], now })
  assert.equal(c.ok, false)
  assert.match(c.note, /上限/)

  const { events } = await readEvents(root)
  const said = events.find((e) => e.id === a.id)
  const model = deriveSelf(events, { now, stageSpanDays: 30 })
  assert.equal(said.day, model.day, '成长坐标要跟她当时那天对得上')
  assert.equal(said.stage, model.stage)
  assert.ok(said.day > 1, '不能写死成第 1 天')
}))

test('0.5.3 起 her_say 默认就在白名单里，公开版也注册', () => {
  assert.equal(HER_TOOLS.includes('her_say'), true, '公开版也要能主动开口')
  const src = readFileSync(new URL('../lib/proactive.js', import.meta.url), 'utf8')
  assert.match(src, /name: 'her_say'/)
  assert.doesNotMatch(src, /devModeSync\s*\(/, '公开版不再靠 .dev 判据')
  assert.match(src, /sisterMaxPerDay/, '姐妹有独立上限')

  const registered = []
  const ctx = { tools: { register: (t) => registered.push(t) } }
  registerProactive(ctx, { root: tmpdir(), log: () => {} })
  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, 'her_say')
  assert.deepEqual(registered[0].parameters.required, ['text', 'refs'])
})

test('her_say 的显示结果是 ContentBlock 数组，不是字符串（0.8.2 真机栽在这）', () => {
  const registered = []
  const ctx = { tools: { register: (t) => registered.push(t) } }
  registerProactive(ctx, { root: tmpdir(), log: () => {} })
  const spec = registered[0]

  // 2026-10-30 真机：她连着两次拿到「Error: content.some is not a function」，
  // 第三轮她写「Don't retry a third time」，然后一个字都没说。
  for (const out of [{ ok: true, note: '' }, { ok: false, note: '这条没记下。' }]) {
    const blocks = spec.output.render({}, out)
    assert.ok(Array.isArray(blocks), 'render 必须返回数组，宿主会对它调 content.some')
    assert.equal(blocks.length, 1)
    assert.equal(blocks[0].type, 'text')
    assert.equal(typeof blocks[0].text, 'string')
    assert.ok(blocks[0].text.length > 0)
  }
  assert.match(spec.output.render({}, { ok: true }).at(0).text, /记下了/)
  assert.match(spec.output.render({}, { ok: false, note: '这条没记下。' }).at(0).text, /没记下/)
})

test('her_say：投递失败时要说没送到，不能让她把「记下了」当「发出去了」', () => withRoot(async (root) => {
  line(root, ev({ id: 'ev_mat', text: '一件真实发生过的事' }))
  writeFileSync(join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: true, sisterId: '10001' } } }))
  const registered = []
  registerProactive({ tools: { register: (t) => registered.push(t) } }, {
    root,
    tenant: { root, herDir: '', tenant: { ok: true, instanceId: '', why: '' } },
    log: () => {},
    channels: { adapters: new Map([['qq', { async send() { return { ok: false, why: 'bad_target' } } }]]) },
  })
  const tool = registered[0]
  const out = await tool.execute(
    { text: '这句没送出去', refs: ['ev_mat'], deliver: 'sister' },
    { session: { header: { id: 'session-26cbdc5e', cwd: join(root, 'home') } } },
  )
  assert.equal(out.ok, true)
  assert.match(out.note, /没送到/)
  assert.doesNotMatch(out.note, /发给你姐妹了/)
  assert.match(tool.output.render({}, out)[0].text, /没送到/)
}))

test('0.5.3 删了总开关：老 config 残留 proactive.enabled:false 也不卡她主动开口', () => withRoot(async (root) => {
  line(root, ev({ id: 'ev_mat', text: '一件真实发生过的事' }))
  // 老实例升级过来的配置：总开关还是 false。0.5.3 起这个开关已从设置页删掉，不该再卡。
  writeFileSync(join(root, 'config.json'), JSON.stringify({ proactive: { enabled: false }, channels: { qq: { enabled: true } } }))
  const r = await writeSay(root, { text: '我想开口了。', refs: ['ev_mat'], now: Date.now() })
  assert.equal(r.ok, true)
  assert.doesNotMatch(r.note ?? '', /关着的/)
}))

test('turnsToday / lastTurnAt 只认当日与最近一次，不把别人的 meta 算进来', () => {
  const now = Date.now()
  const dk = dateKey(new Date(now))
  const events = [
    ev({ id: 'ev_t', type: 'meta', text: `proactive-turn:${dk}:${now - 3_600_000}`, ts: new Date(now - 3_600_000).toISOString() }),
    ev({ id: 'ev_d', type: 'meta', text: `proactive-turn:2020-01-01:1`, ts: new Date(now - 5 * 86_400_000).toISOString() }),
    ev({ id: 'ev_other', type: 'meta', text: 'diary:2026-10-30', ts: new Date(now - 1000).toISOString() }),
  ]
  assert.equal(turnsToday(events, dk), 1)
  assert.equal(lastTurnAt(events), now - 3_600_000)
  // 那条 diary 是一秒前写的，但它是系统记账、不是谁说的话：idle 时钟停在 1 小时前那个空手回合上。
  // 改之前这里会算成「一秒前刚说过话」——2026-11-01 用户 m02507 修的就是这个。
  assert.ok(idleHoursOf(events, now) > 0.9, '系统记账不许把 idle 时钟往回拨')
  const withSpeak = [...events, ev({ id: 'ev_u', type: 'utterance', ts: new Date(now - 300).toISOString() })]
  assert.ok(idleHoursOf(withSpeak, now) < 0.1, '她真的说了话，才算「刚才说过」')
  assert.equal(idleHoursOf([], now), Infinity, '一条记录都没有时算「很久」')
})

test('meta:quiet 不刷新 idle：今天没找到模板，不等于她刚说过话（用户 m02507）', () => {
  const now = Date.now()
  const quiet = ev({ id: 'ev_q', type: 'meta', text: 'quiet:2026-10-31 无候选模板，今天不打扰', ts: new Date(now - 60_000).toISOString() })
  const spoke = ev({ id: 'ev_u', type: 'utterance', ts: new Date(now - 6 * 3_600_000).toISOString() })
  assert.equal(countsForIdle(quiet), false, 'quiet 是记账行，不算有人说话')
  assert.ok(idleHoursOf([quiet, spoke], now) > 5.9, '时钟还是停在 6 小时前那句真话上')
  assert.equal(idleHoursOf([quiet], now), Infinity, '只有记账行时，等于「一直没人说话」')
})

test('meta:watched 也不刷新 idle：她看了条视频，不等于她说过话（真机 2026-10-30 22:03 那次假阴性）', () => {
  const now = Date.now()
  // 那次现场：她实际安静了 17.55 小时，插件读到 0.01h，来源是一条 meta:watched。
  const watched = ev({ id: 'ev_w', type: 'meta', text: 'watched:BV1xx411c7mD', ts: new Date(now - 36_000).toISOString() })
  const answer = ev({ id: 'ev_a', type: 'answer', text: '可以', ts: new Date(now - 17.55 * 3_600_000).toISOString() })
  assert.equal(countsForIdle(watched), false)
  const idle = idleHoursOf([watched, answer], now)
  assert.ok(idle > 17.5, '应该是 17.5 小时，不是 0.01 小时')
  // 反过来：几种「真的有人说话」的事件都要算，尤其 seen:（他来过）。
  for (const type of ['utterance', 'revise', 'heard', 'voice', 'ask', 'answer', 'dream']) {
    assert.equal(countsForIdle(ev({ type })), true, `${type} 应该算`)
  }
  assert.equal(countsForIdle(ev({ type: 'meta', text: `seen:${new Date(now).toISOString()}` })), true, 'seen: 算他来过')
  assert.equal(countsForIdle(ev({ type: 'meta', text: `diary:2026-10-31` })), false, 'diary 不算')
  assert.equal(countsForIdle(ev({ type: 'meta', text: `sched:2026-11-01` })), false, 'sched 不算')
})

test('触发语收尾：回合结束后能把那条 user/message 换成空节点（用户 m05007）', () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 7 } },
    { seq: 2, type: 'step/start', data: { step: 2 } },
    {
      seq: 3,
      type: 'user/message',
      data: { role: 'user', content: [{ type: 'text', text: '（现在没有人跟你说话。）' }], source: { kind: 'user', rpcId: 'proactive-1793372588185' } },
    },
  ]
  assert.equal(findTriggerSeq(events, 'proactive-1793372588185'), 3)
  assert.equal(findTriggerSeq(events, 'proactive-别的'), 0)

  const session = {
    appended: null,
    snapshotEvents: () => events,
    append(type, data, opts) {
      this.appended = { type, data, opts }
    },
  }
  assert.equal(hideTrigger(session, { rpcId: 'proactive-1793372588185' }), true)
  assert.equal(session.appended.type, 'system/message')
  // 空 content 才不投影任何消息；id 必须是非空字符串——宿主 v4 的
  // assertV4SystemMessageFields 会查它，缺了整批写盘会抛、并把会话置成 drainPaused。
  assert.equal(session.appended.data.message.role, 'system')
  assert.deepEqual(session.appended.data.message.content, [])
  assert.equal(typeof session.appended.data.message.id, 'string', '替换节点必须带 id（2026-11-01 真机：缺 id 会让整条会话写不下去）')
  assert.ok(session.appended.data.message.id.length > 0)
  // 还必须带 producer-owned source：宿主 v4 的 assertV4MessageSources 缺了它整条会话
  // 读不出来（2026-12-12 真机：报 "format v4 message requires a producer-owned source kind"）。
  assert.equal(session.appended.data.message.source?.kind, 'system-prompt', '替换节点必须带 source.kind')
  assert.deepEqual(session.appended.opts.surfaceOp, { op: 'replace', startSeq: 3, endSeq: 3 })
  assert.deepEqual(session.appended.opts.sourceEventSeqs, [3], '要带 sourceEventSeqs，宿主才知道替的是哪条')
  assert.equal(session.appended.data.turn, 7, 'turn 取触发语所在回合，不伪造')
  assert.equal(session.appended.data.step, 2)

  // 落点不在开着的回合里（启动补扫、turn/end 之后）一律不写：宿主的 v4 关系校验
  // 会判 `system/message does not match an open turn and step`，写进去等于把整条
  // 会话毒成读不出来（2026-12-12 真机：session-78545ec1）。
  const bare = {
    appended: null,
    snapshotEvents: () => [{ seq: 1, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: 'x' }], source: { rpcId: 'proactive-bare' } } }],
    append(type, data, opts) {
      this.appended = { type, data, opts }
    },
  }
  assert.equal(hideTrigger(bare, { rpcId: 'proactive-bare' }), false)
  assert.equal(bare.appended, null, '没有开着的回合时不许写 system/message')

  // 回合已经结束也一样：step/end + turn/end 之后不写。
  const closed = {
    appended: null,
    snapshotEvents: () => [
      { seq: 1, type: 'turn/start', data: { turn: 7 } },
      { seq: 2, type: 'step/start', data: { turn: 7, step: 1 } },
      { seq: 3, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '（现在没有人跟你说话。）' }], source: { kind: 'user', rpcId: 'proactive-closed' } } },
      { seq: 4, type: 'step/end', data: { turn: 7, step: 1 } },
      { seq: 5, type: 'turn/end', data: { turn: 7 } },
    ],
    append(type, data, opts) {
      this.appended = { type, data, opts }
    },
  }
  assert.equal(hideTrigger(closed, { rpcId: 'proactive-closed' }), false)
  assert.equal(closed.appended, null, '回合结束之后不许再改对话表面')

  // 找不到、没会话、没 rpcId 都不该抛，也不该乱写。
  assert.equal(hideTrigger(session, { rpcId: 'proactive-别的' }), false)
  assert.equal(hideTrigger(null, { rpcId: 'proactive-1793372588185' }), false)
  assert.equal(hideTrigger(session, {}), false)
})

test('守卫拒绝时必须当场返回，不能「日志说拒了、事件流照样多一条」（用户 m05007 真机）', () => withRoot(async (root) => {
  line(root, ev({ id: 'ev_mat', text: '一件真实发生过的事' }))
  const registered = []
  const ctx = { tools: { register: (t) => registered.push(t) } }
  registerProactive(ctx, {
    root,
    tenant: { root, herDir: '', tenant: { ok: true, instanceId: '', why: '' } },
    log: () => {},
  })
  const tool = registered[0]
  const before = (await readEvents(root)).events.length

  // 从别的工作区调用：不在这个家 → 守卫拒 → 不许落盘
  const out = await tool.execute(
    { text: '这句不该写进去', refs: ['ev_mat'] },
    { session: { header: { id: 'session-elsewhere', cwd: 'D:/somewhere-else' } } },
  )
  assert.equal(out.ok, false)
  assert.match(out.note, /没有落盘|另一个家/)
  assert.equal((await readEvents(root)).events.length, before, '拒绝时事件数不能变')

  // 同一份 tenant，换回她自己的会话 → 放行
  const okOut = await tool.execute(
    { text: '这句可以写', refs: ['ev_mat'] },
    { session: { header: { id: 'session-26cbdc5e', cwd: join(root, 'home') } } },
  )
  assert.equal(okOut.ok, true)
  assert.equal((await readEvents(root)).events.length, before + 2, '写一条 utterance + 一条 meta')
}))

test('补扫：历史里遗留的触发语也要收走，但别误伤她复述这句话（用户 m05031）', () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 3 } },
    { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '（现在没有人跟你说话。）' }] } },
    { seq: 3, type: 'assistant/message', data: {} },
    { seq: 4, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '（现在没有人跟你说话。）这句不是我写的' }] } },
    { seq: 5, type: 'turn/start', data: { turn: 4 } },
    { seq: 6, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '（现在没有人跟你说话。）' }] } },
    { seq: 7, type: 'step/start', data: { turn: 4, step: 1 } },
  ]
  const appended = []
  const session = {
    snapshotEvents: () => events,
    append(type, data, opts) {
      appended.push({ type, data, opts })
    },
  }
  assert.equal(sweepTriggers(session), 2, '两条完全相等的收走；她复述的那条留着')
  assert.deepEqual(appended.map((a) => a.opts.surfaceOp.startSeq), [2, 6])
  assert.deepEqual(appended.map((a) => a.opts.sourceEventSeqs), [[2], [6]])
  assert.equal(appended[0].data.turn, 4)
  assert.equal(appended[1].data.turn, 4)
  assert.deepEqual(appended.map((a) => a.data.step), [1, 1], '落点都取当前开着的 step')

  // 每条替换节点都得有自己的 id，不能复用
  const ids = appended.map((a) => String(a.data.message.id ?? ''))
  assert.equal(ids.filter((id) => id.length > 0).length, 2, '两条都要带 id')
  assert.notEqual(ids[0], ids[1], '两条替换节点不能共用一个 id')

  // 没有开着的回合（启动时补扫就是这样：上一次对话早就 turn/end 了）一条都不许收：
  // 写进去就是一条让整条会话读不出来的坏事件（2026-12-12 真机：session-78545ec1）。
  const closed = {
    appended: [],
    snapshotEvents: () => [
      { seq: 1, type: 'turn/start', data: { turn: 3 } },
      { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '（现在没有人跟你说话。）' }] } },
      { seq: 3, type: 'step/start', data: { turn: 3, step: 1 } },
      { seq: 4, type: 'step/end', data: { turn: 3, step: 1 } },
      { seq: 5, type: 'turn/end', data: { turn: 3 } },
    ],
    append(type, data, opts) {
      this.appended.push({ type, data, opts })
    },
  }
  assert.equal(sweepTriggers(closed), 0)
  assert.equal(closed.appended.length, 0, '回合关着时不许写 system/message')

  // 已收过的再扫不会再叠：把 replace 节点也放进事件流里
  events.push({ seq: 8, type: 'system/message', data: { surfaceOp: { op: 'replace', startSeq: 2, endSeq: 2 }, message: { id: 'sys-2', role: 'system', content: [] } } })
  events.push({ seq: 9, type: 'system/message', data: { surfaceOp: { op: 'replace', startSeq: 6, endSeq: 6 }, message: { id: 'sys-6', role: 'system', content: [] } } })
  appended.length = 0
  assert.equal(sweepTriggers(session), 0)
})

test('deliverToOwner：QQ 开着、知道主人的号，就把这句话真的送到私聊', async () => {
  const root = fsx.mkdtempSync(path.join(os.tmpdir(), 'fish-pd-'))
  fsx.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: true, ownerId: '10002, 10003' } } }))
  const sent = []
  const ch = { adapters: new Map([['qq', { async send(x) { sent.push(x); return { ok: true } } }]]) }
  const ok = await deliverToOwner(root, '在。', { channels: ch })
  assert.equal(ok, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].conversation.kind, 'dm')
  assert.equal(sent[0].conversation.id, '10002')
  assert.equal(sent[0].text, '在。')
})

test('deliverToOwner：主人号以 owner.json 为准，老 config 的 ownerId 只作回落（A29）', async () => {
  const root = fsx.mkdtempSync(path.join(os.tmpdir(), 'fish-pd-json-'))
  try {
    fsx.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: true, ownerId: '99999' } } }))
    await saveChannelOwner('qq', '10002, 10003', root)
    const sent = []
    const ch = { adapters: new Map([['qq', { async send(x) { sent.push(x); return { ok: true } } }]]) }
    assert.equal(await deliverToOwner(root, '在。', { channels: ch }), true)
    assert.equal(sent[0].conversation.id, '10002', '用的是 owner.json 里的号，不是 config 里的旧号')
    // 清掉之后不复活：即便 config 还写着 99999，也不发
    await saveChannelOwner('qq', '', root)
    sent.length = 0
    assert.equal(await deliverToOwner(root, '在。', { channels: ch }), false)
    assert.equal(sent.length, 0)
  } finally {
    fsx.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('deliverToOwner：QQ 关着、或者没有适配器，就当没这回事，不抛', async () => {
  const root = fsx.mkdtempSync(path.join(os.tmpdir(), 'fish-pd2-'))
  fsx.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: false } } }))
  const ch = { adapters: new Map([['qq', { async send() { return { ok: true } } }]]) }
  assert.equal(await deliverToOwner(root, '在。', { channels: ch }), false)
  fsx.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: true, ownerId: '10002' } } }))
  assert.equal(await deliverToOwner(root, '在。', { channels: { adapters: new Map() } }), false)
})

test('deliverToSister：配了姐妹号送到她私聊；没配就什么都不发', () => withRoot(async (root) => {
  const sent = []
  const ch = { adapters: new Map([['qq', { async send(x) { sent.push(x); return { ok: true } } }]]) }
  const cfg = (qq) => writeFileSync(join(root, 'config.json'), JSON.stringify({ channels: { qq } }))
  cfg({ enabled: true, sisterId: '10001' })
  assert.equal(await deliverToSister(root, '我换杯子了。', { channels: ch }), true)
  assert.equal(sent[0].conversation.kind, 'dm')
  assert.equal(sent[0].conversation.id, '10001')
  const { events } = await readEvents(root)
  assert.ok(events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('proactive-sister-dm:')))
  cfg({ enabled: true })
  assert.equal(await deliverToSister(root, '在。', { channels: ch }), false)
  assert.equal(sent.length, 1)
}))

test('writeSay：对姐妹说的话记成 social，前缀跟对主人分开', () => withRoot(async (root) => {
  const now = new Date()
  now.setHours(10, 0, 0, 0)
  const at = now.getTime()
  line(root, { id: 'ev_say', type: 'utterance', text: '今天想喝冰美式。', ts: new Date(at - 3_600_000).toISOString(), day: dateKey(new Date(at)) })
  writeFileSync(join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: true, sisterId: '10001' } } }))
  const r = await writeSay(root, { text: '我换了杯子。', refs: ['ev_say'], target: 'sister', now: at })
  assert.equal(r.ok, true)
  const { events } = await readEvents(root)
  const said = events.find((e) => e.id === r.id)
  assert.match(said.text, /^（她主动对姐妹说）/)
  assert.deepEqual(
    [said.influence, said.origin, said.channel, said.visibility, said.person],
    ['social', 'self', 'qq', 'private', 'u_10001'],
  )
  assert.ok(events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith(`proactive-sister:${dateKey(new Date(at))}:`)))
}))

test('姐妹上限：一天 8 次，第 9 次拒；不占对主人的 2 次', () => withRoot(async (root) => {
  const now = new Date()
  now.setHours(9, 0, 0, 0)
  const base = now.getTime()
  line(root, { id: 'ev_say', type: 'utterance', text: '今天想喝冰美式。', ts: new Date(base - 3_600_000).toISOString(), day: dateKey(new Date(base)) })
  writeFileSync(join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: true, sisterId: '10001' } } }))
  for (let i = 0; i < 8; i += 1) {
    const r = await writeSay(root, { text: `第 ${i + 1} 句。`, refs: ['ev_say'], target: 'sister', now: base + i * 31 * 60_000 })
    assert.equal(r.ok, true, `第 ${i + 1} 句应该能写`)
  }
  const ninth = await writeSay(root, { text: '第 9 句。', refs: ['ev_say'], target: 'sister', now: base + 8 * 31 * 60_000 })
  assert.equal(ninth.ok, false)
  assert.match(ninth.note, /够多了/)
  const owner = await writeSay(root, { text: '想问你一件事。', refs: ['ev_say'], now: base + 9 * 31 * 60_000 })
  assert.equal(owner.ok, true, '姐妹的次数不该挤掉对主人的')
}))

test('姐妹冷却：刚找过她，10 分钟内不再发', () => withRoot(async (root) => {
  const now = new Date()
  now.setHours(10, 0, 0, 0)
  const at = now.getTime()
  const ago = new Date(at - 3 * 60_000)
  line(root, { id: 'ev_say', type: 'utterance', text: '今天想喝冰美式。', ts: new Date(at - 3_600_000).toISOString(), day: dateKey(new Date(at)) })
  line(root, { id: 'ev_sister_dm', type: 'meta', text: `proactive-sister-dm:${ago.toISOString()}`, ts: ago.toISOString(), day: dateKey(now) })
  writeFileSync(join(root, 'config.json'), JSON.stringify({ channels: { qq: { enabled: true, sisterId: '10001' } } }))
  const r = await writeSay(root, { text: '又想到一件事。', refs: ['ev_say'], target: 'sister', now: at })
  assert.equal(r.ok, false)
  assert.match(r.note, /刚找过她/)
  assert.match(r.note, /7 分钟/)
  assert.match(r.note, /不是今天的次数用完了/, '冷却不是每日次数用完，别让她这么转告')
  const later = await writeSay(root, { text: '过十分钟了。', refs: ['ev_say'], target: 'sister', now: at + 7 * 60_000 })
  assert.equal(later.ok, true, '满 10 分钟就该放行')
}))
