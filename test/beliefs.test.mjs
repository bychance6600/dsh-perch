import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { buildSections, personaLine, personaBudget } from '../lib/persona.js'
import { renderSelfDoc } from '../lib/selfdoc.js'

// 块 B-2（core-038）：这组用例原来守的是「判断表摆几条、更早以前折成一行」。
// 判断表删掉后，改守三件事：
//   ① 折叠/条数窗口这套旧机制不许回来；
//   ② 身份文档只读新 model（她对自己的说法 / 边界 / 情绪 / 手边）；
//   ③ 白名单工具仍然要念给她听。

const model = (extra = {}) => ({
  seed: '你是一条会自己长起来的鱼。',
  ranked: [],
  solid: [],
  tensions: [],
  refusals: [],
  scars: [],
  selfmodAttempts: [],
  refuted: [],
  narrative: null,
  facts: { refused: 0, hurts: 0, scars: 0, scarsResolved: 0 },
  day: 3,
  stageSpanDays: 30,
  stage: 1,
  定型度: { stable: false, score: 0 },
  里程碑: 0,
  关系深浅: 0,
  她对自己的说法: '',
  边界: [],
  情绪状态: '',
  手上的东西: [],
  ...extra,
})

test('旧折叠机制不许回来：persona 不再导出 fold/shown 窗口', async () => {
  const persona = await import('../lib/persona.js')
  assert.equal('foldOlderBeliefs' in persona, false)
  assert.equal('shownCount' in persona, false)
  assert.equal('BELIEF_SHOWN' in persona, false)
  assert.equal('BELIEF_FOLDED' in persona, false)
})

test('身份文档不再逐条摆判断，也没有「更早以前」折叠段', () => {
  const judgments = Array.from({ length: 10 }, (_, i) => ({
    id: `b${i}`, text: `判断编号${i}`, since: '2026-10-01', confidence: 0.6,
  }))
  const text = buildSections(model({ ranked: judgments }), { shown: 5 }).map((s) => s.text).join('\n')
  assert.ok(!text.includes('## 你自己说过的话'), '判断表段必须删')
  assert.ok(!text.includes('## 更早以前'), '折叠段必须删')
  assert.ok(!text.includes('判断编号'), '判断正文不许进身份文档')
})

test('新 model：她对自己的说法与边界进身份文档', () => {
  const text = personaLine(model({
    她对自己的说法: '我不做那种让人难堪的玩笑。我要先把自己站稳。',
    边界: ['我不做那种让人难堪的玩笑', '我要先把自己站稳'],
  }), { budget: 4000 })
  assert.ok(text.includes('## 你对自己的说法'))
  assert.ok(text.includes('我不做那种让人难堪的玩笑'))
  assert.ok(text.includes('## 我不做什么'))
  assert.ok(text.includes('- 我要先把自己站稳'))
})

test('新 model：情绪只写她自己的话推出来的那一句；没材料就不写', () => {
  const withMood = personaLine(model({ 情绪状态: '这几天心里沉' }), { budget: 4000 })
  assert.ok(withMood.includes('这几天心里沉'))
  const empty = personaLine(model(), { budget: 4000 })
  assert.ok(!empty.includes('你自己的话里'))
})

test('手边的事进身份文档（承诺 / 悬着的事）', () => {
  const doc = renderSelfDoc(model({
    手上的东西: [
      { kind: '承诺', text: '明天给她带一张唱片', since: '2026-10-01T00:00:00Z' },
      { kind: '悬着的事', text: '要不要学骑车', since: '2026-10-02T00:00:00Z' },
    ],
  }), { budget: 4000 })
  assert.ok(doc.includes('## 我手边'))
  assert.ok(doc.includes('答应过：明天给她带一张唱片'))
  assert.ok(doc.includes('还悬着：要不要学骑车'))
})

test('预算仍然只算字数，不截句子', () => {
  const b = personaBudget(model({ 她对自己的说法: '我'.repeat(500) }))
  assert.equal(b.budget, 1800)
  assert.ok(b.used > 0)
})

test('客户端不再提交 beliefsShown，观测台也不再读它', () => {
  const client = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const observe = fs.readFileSync(new URL('../lib/observe.js', import.meta.url), 'utf8')
  assert.ok(!client.includes('每轮对话认知记忆条数'), '设置项必须删')
  assert.ok(!client.includes('beliefsShown'), 'buildConfig/校验表/load 都不许再提交它')
  assert.ok(!observe.includes('beliefsShown'), '观测台不再读旧配置')
  assert.ok(!observe.includes('shownCount'), '观测台不再读旧窗口')
})

test('白名单里额外放行的工具要念给她听（0.6.1，用户 m01371）', () => {
  const base = renderSelfDoc(model(), { budget: 4000 })
  assert.ok(!base.includes('qq_send_message'), '没放行就不提')
  const withQq = renderSelfDoc(model(), { budget: 4000, extraTools: ['qq_send_message', 'qq_get_unread_messages', 'qq_reply'] })
  assert.ok(withQq.includes('qq_send_message'))
  assert.ok(withQq.includes('qq_get_unread_messages'))
  assert.ok(withQq.includes('qq_reply'))
  assert.ok(withQq.includes('也在你手边'), '要说清这是她能用的手，不是权限事故')
})
