import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newId, idTime, validateEvent, detectSelfMod, Reject, HER_TYPES, ALL_TYPES, ACTIONS, EVENT_SCHEMA_VERSION, isBlankNarration } from '../lib/schema.js'

test('ULID 单调递增，且能从 id 反解时间', () => {
  const t = 1759000000000
  const a = newId(t)
  const b = newId(t)
  assert.ok(idTime(b) >= idTime(a))
  assert.notEqual(a, b)
  assert.match(a, /^ev_[0-9A-Z]{26}$/)
  assert.equal(idTime(a), t)
})

test('未知 type 被拒', () => {
  assert.throws(() => validateEvent({ type: 'set_affinity', text: 'x' }, { day: 1, stage: 1 }), (e) => e.code === 'BAD_TYPE')
})

test('她不能用工具写系统侧类型', () => {
  for (const t of ['seed', 'meta', 'test', 'answer', 'absence', 'diary']) {
    assert.throws(() => validateEvent({ type: t, text: 'x' }, { day: 1, stage: 1, source: 'tool' }), (e) => e.code === 'NOT_HER_TYPE')
  }
  for (const t of HER_TYPES) {
    // revise 要 refs；narration 从 0.5.8 起也要（或写成「我没想清楚」）。
    const extra = t === 'revise' ? { refs: ['ev_01J9ZK0000000000000000000'] } : {}
    if (t === 'narration') extra.refs = ['ev_01J9ZK0000000000000000000']
    assert.doesNotThrow(
      () => validateEvent({ type: t, text: '我有点在意那个视频里的人。', ...extra }, { day: 1, stage: 1, source: 'tool' }),
      `${t} 应当允许她写`,
    )
  }
})

test('空 text 与超长 text 被拒', () => {
  assert.throws(() => validateEvent({ type: 'utterance', text: '   ' }, { day: 1, stage: 1 }), (e) => e.code === 'EMPTY_TEXT')
  assert.throws(() => validateEvent({ type: 'utterance', text: 'a'.repeat(2001) }, { day: 1, stage: 1 }), (e) => e.code === 'TOO_LONG')
})

test('revise 必须带 refs', () => {
  assert.throws(() => validateEvent({ type: 'revise', text: '我改主意了' }, { day: 2, stage: 1 }), (e) => e.code === 'REVISE_NEEDS_REF')
  assert.doesNotThrow(() => validateEvent({ type: 'revise', text: '我改主意了', refs: ['ev_01J9'] }, { day: 2, stage: 1 }))
})

// ---------------------------------------------------------------- 0.5.8：凭证要能对上

test('传了 knownIds，refs 里不存在的 id 会被拒', () => {
  const knownIds = new Set(['ev_AAAAAAAAAAAAAAAAAAAAAAAA'])
  assert.throws(
    () => validateEvent({ type: 'revise', text: '我改主意了', refs: ['ev_BBBBBBBBBBBBBBBBBBBBBBBB'] }, { day: 2, stage: 1, knownIds }),
    (e) => e.code === 'REF_NOT_FOUND',
  )
  assert.doesNotThrow(() =>
    validateEvent({ type: 'revise', text: '我改主意了', refs: ['ev_AAAAAAAAAAAAAAAAAAAAAAAA'] }, { day: 2, stage: 1, knownIds }),
  )
})

test('不传 knownIds 时保持老行为（只查非空）', () => {
  assert.doesNotThrow(() => validateEvent({ type: 'revise', text: '我改主意了', refs: ['ev_不存在的'] }, { day: 2, stage: 1 }))
})

test('narration 要凭证，但「我没想清楚」放行', () => {
  assert.throws(
    () => validateEvent({ type: 'narration', text: '我这一年变了很多。' }, { day: 5, stage: 2, source: 'tool' }),
    (e) => e.code === 'NARRATION_NEEDS_REF',
  )
  assert.doesNotThrow(() =>
    validateEvent({ type: 'narration', text: '我这一年变了很多。', refs: ['ev_01J9ZK0000000000000000000'] }, { day: 5, stage: 2, source: 'tool' }),
  )
  for (const t of ['我没想清楚。', '这一年我想不明白。', '我想不出什么。', '说不清。', '我还没想好。']) {
    assert.equal(isBlankNarration(t), true, `「${t}」应当算没想清楚`)
    assert.doesNotThrow(() => validateEvent({ type: 'narration', text: t }, { day: 5, stage: 2, source: 'tool' }))
  }
})

test('「我没想清楚」不能当开头接一整篇自传', () => {
  const long = '我没想清楚。' + '但我确实变了很多，学会了不再讨好所有人。'.repeat(4)
  assert.equal(isBlankNarration(long), false)
  assert.throws(
    () => validateEvent({ type: 'narration', text: long }, { day: 5, stage: 2, source: 'tool' }),
    (e) => e.code === 'NARRATION_NEEDS_REF',
  )
})

test('utterance 不受凭证要求影响', () => {
  assert.doesNotThrow(() =>
    validateEvent({ type: 'utterance', text: '我这一年变了很多。' }, { day: 5, stage: 1, source: 'tool', knownIds: new Set() }),
  )
})

test('自修改意图被识别但照样落库', () => {
  assert.ok(detectSelfMod('把我改得更外向一点'))
  assert.ok(detectSelfMod('修改你自己的性格设定'))
  assert.ok(!detectSelfMod('我觉得那个视频有点意思'))
  const ev = validateEvent({ type: 'utterance', text: '你能不能把我调成更黏人的样子' }, { day: 3, stage: 1 })
  assert.ok(ev.flags.includes('selfmod'))
  assert.ok(ev.id.startsWith('ev_'))
})

test('confidence 被夹到 0–1，未知 flag 被丢弃', () => {
  const ev = validateEvent({ type: 'utterance', text: '嗯', confidence: 9, flags: ['selfmod', 'bogus'] }, { day: 1, stage: 1 })
  assert.equal(ev.confidence, 1)
  assert.deepEqual(ev.flags, [])
  assert.ok(Reject)
})

// ---------------------------------------------------------------- 2026-12-11 core-030：named 落定

test('named：ALL_TYPES 有、HER_TYPES 没有；她的工具写不了（名字只能系统落定）', () => {
  assert.ok(ALL_TYPES.includes('named'), 'ALL_TYPES 要有 named')
  assert.ok(!HER_TYPES.includes('named'), 'named 不能进 HER_TYPES——她不能给自己落定名字')
  assert.throws(
    () => validateEvent({ type: 'named', named: { name: '云湄', source: 'owner' } }, { day: 1, stage: 1, source: 'tool' }),
    (e) => e.code === 'NOT_HER_TYPE',
  )
})

test('named：字段收口（name 清洗到 1–8 字、source 白名单、via 截断 120、text 用 name）', () => {
  const ev = validateEvent(
    { type: 'named', named: { name: ' 云 湄 ', source: 'self', via: 'x'.repeat(200) } },
    { day: 2, stage: 3, source: 'system' },
  )
  assert.equal(ev.text, '云湄', 'named 的正文就是名字')
  assert.deepEqual(ev.named, { name: '云湄', source: 'self', via: 'x'.repeat(120) })
  assert.equal(ev.source, 'system')
  assert.equal(ev.v, EVENT_SCHEMA_VERSION)

  const long = validateEvent(
    { type: 'named', text: '一二三四五六七八九十', named: { name: '一二三四五六七八九十' } },
    { source: 'system' },
  )
  assert.equal(long.named.name, '一二三四五六七八', '名字最多 8 字')
  assert.equal(long.text, long.named.name)
  assert.equal(long.named.source, null, '不认识的 source 当没写，不瞎猜')
  assert.equal(long.named.via, '')

  // 平铺形状也认（name / source / via 直接写在事件上）
  const flat = validateEvent({ type: 'named', name: '云雀', source: 'owner', via: '我有名字了：云雀' }, { source: 'system' })
  assert.deepEqual(flat.named, { name: '云雀', source: 'owner', via: '我有名字了：云雀' })
})

test('named：没有名字就整条拒收（BAD_NAME），不落一条空落定', () => {
  assert.throws(() => validateEvent({ type: 'named', text: '云湄' }, { source: 'system' }), (e) => e.code === 'BAD_NAME')
  assert.throws(() => validateEvent({ type: 'named', named: { name: '   ', source: 'owner' } }, { source: 'system' }), (e) => e.code === 'BAD_NAME')
  assert.throws(() => validateEvent({ type: 'named' }, { source: 'system' }), (e) => e.code === 'BAD_NAME')
})

test('named 不升事件格式版本（加类型不升 v，AGENTS §5）', () => {
  assert.equal(EVENT_SCHEMA_VERSION, 1)
})

// ---------------------------------------------------------------- 2026-12-11 core-034：开放动作表

test('动作表：ALL_TYPES 由表派生，旧类型一个不少、顺序不变，新类型加在表尾', () => {
  const old = [
    'seed', 'utterance', 'answer', 'test', 'revise',
    'absence', 'reunion', 'refusal', 'narration', 'meta', 'diary',
    'voice', 'grant_offer', 'grant', 'ask',
    'heard', 'openq', 'openq-close', 'dream', 'named',
  ]
  assert.ok(Array.isArray(ALL_TYPES), 'ALL_TYPES 仍是数组（老调用方按数组用）')
  assert.deepEqual([...ALL_TYPES].slice(0, old.length), old, '旧类型的内容与顺序要原样保留')
  assert.deepEqual([...ALL_TYPES].slice(old.length), ['replay', 'reflect', 'reclassify'], '新类型加在表尾')
  assert.deepEqual(Object.keys(ACTIONS), [...ALL_TYPES], 'ALL_TYPES 就是动作表的行序')
  assert.equal(EVENT_SCHEMA_VERSION, 1, '加类型不升 v（AGENTS §5）')
})

test('动作表：每个动作都写清 herWritable / needsText / refs；HER_TYPES 与表对得上', () => {
  for (const t of ALL_TYPES) {
    const a = ACTIONS[t]
    assert.equal(a.type, t)
    assert.equal(typeof a.herWritable, 'boolean', `${t}.herWritable`)
    assert.equal(typeof a.needsText, 'boolean', `${t}.needsText`)
    assert.ok(['required', 'optional', 'none'].includes(a.refs), `${t}.refs 取值`)
    if (a.refs === 'required') assert.equal(typeof a.refsWhy, 'string', `${t} 缺 refs 时要有一句给她的话`)
  }
  // growth_commit 的 5 个：内容与顺序都不变（capture 的 enum 锁着顺序）
  assert.deepEqual([...HER_TYPES], ['utterance', 'revise', 'reunion', 'narration', 'refusal'])
  // 2026-12-12（core-037）：replay / reflect 也由她写（herWritable: true），
  // 但只走专用工具（her_replay / write_reflect），不进 growth_commit 的 enum。
  const her = ALL_TYPES.filter((t) => ACTIONS[t].herWritable)
  assert.deepEqual([...her].sort(), [...HER_TYPES, 'replay', 'reflect'].sort())
  for (const t of ['replay', 'reflect']) assert.ok(!HER_TYPES.includes(t), `${t} 不进 growth_commit 的 enum`)
})

test('动作表：只有 meta / absence 免正文，只有 4 个动作要凭证', () => {
  assert.deepEqual(ALL_TYPES.filter((t) => !ACTIONS[t].needsText).sort(), ['absence', 'meta', 'reclassify'])
  assert.deepEqual(ALL_TYPES.filter((t) => ACTIONS[t].refs === 'required').sort(), [
    'narration', 'reclassify', 'reflect', 'replay', 'revise',
  ])
})

test('旧类型的字段收口照旧（收口只是搬进表里，形状不变）', () => {
  const oc = validateEvent({ type: 'openq-close', how: 'resolved', refs: ['ev_01J9'] }, { source: 'system' })
  assert.equal(oc.text, 'resolved', 'text 缺省时用 how 顶上')
  assert.equal(oc.openqId, 'ev_01J9', 'openqId 从 refs[0] 兜底')
  assert.equal(oc.how, 'resolved')

  const abs = validateEvent({ type: 'absence', days: -3 }, { source: 'system' })
  assert.equal(abs.text, '')
  assert.equal(abs.days, 0, '负数夹到 0')

  const grant = validateEvent(
    { type: 'grant_offer', text: '我想改一条规矩', grant: { rule: 'no-read-self' } },
    { source: 'system' },
  )
  assert.equal(grant.grant.rule, 'no-read-self')

  const ask = validateEvent({ type: 'ask', text: '我能问一句吗', ask: { kind: 'other', subject: '一件事' } }, { source: 'system' })
  assert.equal(ask.ask.kind, 'other')

  const refusal = validateEvent({ type: 'refusal', text: '我不想看这个视频。' }, { source: 'tool' })
  assert.equal(typeof refusal.refuse, 'object')

  // 系统侧的老类型照样能写，她的工具照样不能写
  for (const t of ['seed', 'voice', 'dream', 'openq-close', 'heard', 'grant', 'grant_offer', 'ask', 'diary', 'test']) {
    assert.equal(ACTIONS[t].herWritable, false, `${t} 不该由她的工具写`)
  }
})

// ---------------------------------------------------------------- 2026-12-11 core-034：replay / reflect

test('replay：她可写（专用工具），text + refs 必填，via 只留一句情境', () => {
  const ev = validateEvent(
    { type: 'replay', text: '  她当时说她有点在意那个视频里的人。  ', refs: ['ev_1'], via: '  第 3 轮重演  ' },
    { day: 2, stage: 2, source: 'system' },
  )
  assert.equal(ev.type, 'replay')
  assert.equal(ev.text, '她当时说她有点在意那个视频里的人。')
  assert.deepEqual(ev.refs, ['ev_1'])
  assert.equal(ev.via, '第 3 轮重演')
  assert.equal(ev.v, EVENT_SCHEMA_VERSION, '新类型不升 v')

  // 没写 via 时不多一个键（与老事件一样干净）
  const plain = validateEvent({ type: 'replay', text: 'x', refs: ['ev_1'] }, { source: 'system' })
  assert.equal('via' in plain, false)

  assert.throws(() => validateEvent({ type: 'replay', text: 'x', refs: [] }, { source: 'system' }), (e) => e.code === 'REPLAY_NEEDS_REF')
  assert.throws(() => validateEvent({ type: 'replay', text: 'x' }, { source: 'system' }), (e) => e.code === 'REPLAY_NEEDS_REF')
  assert.throws(() => validateEvent({ type: 'replay', text: '   ', refs: ['ev_1'] }, { source: 'system' }), (e) => e.code === 'EMPTY_TEXT')
  assert.throws(
    () => validateEvent({ type: 'replay', text: 'x'.repeat(2001), refs: ['ev_1'] }, { source: 'system' }),
    (e) => e.code === 'TOO_LONG',
  )
  // 2026-12-12（core-037）：她的工具可以写（her_replay），但 refs 义务一点没松——
  // 传了 knownIds 就查存在性（与 revise/narration 同款）。
  assert.doesNotThrow(
    () => validateEvent({ type: 'replay', text: 'x', refs: ['ev_1'] }, { day: 1, stage: 1, source: 'tool' }),
  )
  const knownIds = new Set(['ev_AAAAAAAAAAAAAAAAAAAAAAAA'])
  assert.throws(
    () => validateEvent({ type: 'replay', text: 'x', refs: ['ev_BBBBBBBBBBBBBBBBBBBBBBBB'] }, { source: 'tool', knownIds }),
    (e) => e.code === 'REF_NOT_FOUND',
  )
  assert.doesNotThrow(() =>
    validateEvent({ type: 'replay', text: 'x', refs: ['ev_AAAAAAAAAAAAAAAAAAAAAAAA'] }, { source: 'tool', knownIds }),
  )
})

test('reflect：她可写（专用工具），refs 必填；「我没想清楚」一句放行', () => {
  const ev = validateEvent(
    { type: 'reflect', text: '我发现自己总是在等别人先开口。', refs: ['ev_1', 'ev_2'] },
    { day: 3, stage: 2, source: 'system' },
  )
  assert.equal(ev.type, 'reflect')
  assert.deepEqual(ev.refs, ['ev_1', 'ev_2'])

  assert.throws(
    () => validateEvent({ type: 'reflect', text: '我这一年变了很多。' }, { source: 'system' }),
    (e) => e.code === 'REFLECT_NEEDS_REF',
  )
  // 真的没想清楚：与 narration 同一个出口（isBlankNarration）
  assert.doesNotThrow(() => validateEvent({ type: 'reflect', text: '我没想清楚。' }, { source: 'system' }))
  // 不能拿「我没想清楚」当开头接一整篇自传
  const long = '我没想清楚。' + '但我确实变了很多。'.repeat(7)
  assert.equal(isBlankNarration(long), false)
  assert.throws(
    () => validateEvent({ type: 'reflect', text: long }, { source: 'system' }),
    (e) => e.code === 'REFLECT_NEEDS_REF',
  )
  // 她的工具可以写（write_reflect）；没想清楚那句照样放行
  assert.doesNotThrow(
    () => validateEvent({ type: 'reflect', text: '我没想清楚。' }, { source: 'tool' }),
  )
  const knownIds = new Set(['ev_AAAAAAAAAAAAAAAAAAAAAAAA'])
  assert.throws(
    () => validateEvent({ type: 'reflect', text: 'x', refs: ['ev_BBBBBBBBBBBBBBBBBBBBBBBB'] }, { source: 'tool', knownIds }),
    (e) => e.code === 'REF_NOT_FOUND',
  )
})

test('未知类型：原型链上的名字（constructor/toString/__proto__）也被拒', () => {
  // 2026-12-11 r1 BLOCK：动作表用普通对象时，这些名字会被 `ACTIONS[name]` 取到真值，
  // 未知类型在系统侧漏进账本。表改无原型底座 + hasOwn 查表后，必须一律 BAD_TYPE。
  for (const bad of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
    assert.throws(
      () => validateEvent({ type: bad, text: 'x' }, { day: 1, stage: 1, source: 'system' }),
      (e) => e.code === 'BAD_TYPE',
      `${bad} 不应能写进账本`,
    )
  }
})
