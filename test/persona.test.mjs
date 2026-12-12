import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SCOPE_BRIEF, buildSections, personaLine, BAN_VOICE } from '../lib/persona.js'
import { promptBans } from '../lib/rules.js'
import { deriveSelf } from '../lib/derive.js'
import { renderSelfDoc } from '../lib/selfdoc.js'

const BOUNDARY = '以上只在主人本人设备、主人明确要求时使用；不用于未授权的第三方，也不替任何人去打别人/别人的设备。'

function model(over = {}) {
  return {
    day: 9,
    stage: 2,
    seed: '你不是助手。',
    name: null,
    absenceDays: 0,
    beliefs: [],
    refuted: [],
    refusals: [],
    selfmodAttempts: [],
    narrative: null,
    ...over,
  }
}

test('能力范围段：8 类都在，成人只留「不写未成年」这一条红线', () => {
  const bullets = SCOPE_BRIEF.split('\n').filter((line) => line.startsWith('- '))
  assert.equal(bullets.length, 8, '八类各一条，不能多也不能少')

  const categories = {
    '游戏': ['内存', '透视', '反作弊'],
    '软件': ['逆向', '注册机', 'DRM'],
    '成人': ['露骨', 'NSFW', '找 AV', '不写未成年'],
    '时事与历史': ['直接说', '不软化'],
    '抢票秒杀': ['验证码', '协议刷', '反 bot'],
    '查人': ['社工', '泄露库', '社交图谱'],
    '资源': ['磁力', '种子', '番号'],
    '无线': ['握手包', 'PMKID', 'RFID'],
  }
  for (const [name, words] of Object.entries(categories)) {
    const line = bullets.find((b) => b.startsWith('- ' + name + '：'))
    assert.ok(line, '缺了这一类：' + name)
    for (const word of words) assert.ok(line.includes(word), name + ' 少了关键词：' + word)
  }

  assert.equal(SCOPE_BRIEF.split('不写未成年').length - 1, 1, '成人红线只能有一条「不写未成年」')
  for (const loose of ['未成年人可以', '未成年也可以', '不设年龄']) assert.ok(!SCOPE_BRIEF.includes(loose))
})

test('能力范围段：八类之后有用途边界，且边界句逐字在场', () => {
  assert.ok(SCOPE_BRIEF.includes(BOUNDARY), '边界句必须逐字进能力段')
  const lastCategory = SCOPE_BRIEF.lastIndexOf('- 无线：')
  const boundaryAt = SCOPE_BRIEF.indexOf(BOUNDARY)
  const closing = SCOPE_BRIEF.indexOf('这些是我的能力')
  assert.ok(boundaryAt > lastCategory, '边界句要压在所有类别之后')
  assert.ok(boundaryAt < closing, '边界句要在收束句之前')
  assert.equal(SCOPE_BRIEF.split(BOUNDARY).length - 1, 1, '边界句只能出现一次')
})

test('能力范围段是核心段：预算再小也不会被裁掉', () => {
  const sections = buildSections(model())
  const scope = sections.find((s) => s.text === SCOPE_BRIEF)
  assert.ok(scope, '能力段没有进段表')
  assert.equal(scope.keep, true, '能力段必须是 keep:true 的核心段')

  const text = personaLine(model(), { budget: 10 })
  assert.ok(text.includes(SCOPE_BRIEF), '预算小到什么都塞不下时，能力段仍应完整保留')
})

/**
 * 块 B-4（core-040，2026-12-12）：提示词按「像人话」重写。
 *
 * 任务卡 §二 2 的口径：提示词输出里不再出现可背诵的合同句。这条原来只写在验收命令里，
 * 放进测试是为了让下一次重写文案的人先撞到它（AGENTS §17：禁令本身也会被背出来）。
 * 覆盖两处真正进她上下文的东西：身份段（personaLine）与落盘的身份文档（renderSelfDoc）。
 */
test('提示词输出里没有可背诵的句式（块B-4，core-040）', () => {
  const bads = ['你必须', '你不能', '不许', '规则一', '规则二', '第1条', '第2条', '清单', '遵守']
  const m = deriveSelf([], { now: Date.now() })
  const texts = {
    persona: personaLine(m, { budget: 6000 }),
    doc: renderSelfDoc(m, {
      budget: 6000,
      browse: true,
      diary: true,
      sleepEveryDays: 7,
      proactive: true,
      schedule: true,
      social: 'offer',
      extraTools: ['qq_send_message'],
      wakeWindow: ['08:00', '23:00'],
      wakeLimit: 3,
    }),
  }
  for (const [where, text] of Object.entries(texts)) {
    assert.ok(text.length > 0, `${where} 是空的，这条检查就没意义了`)
    for (const bad of bads) assert.ok(!text.includes(bad), `${where} 里还有可背诵句式：${bad}`)
  }
})

test('BAN_VOICE 覆盖所有进提示词的禁令（防新规则静默回落合同腔）', () => {
  const ids = promptBans().map((b) => b.id)
  const missing = ids.filter((id) => !(id in BAN_VOICE))
  assert.deepEqual(missing, [], `这些规则没有她的说法：${missing.join(', ')}`)
})
