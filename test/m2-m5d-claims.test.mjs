/**
 * m2-m5d-claims.test.mjs —— 0.5.0 M2/M5d（团队 issue #10）的守门测试。
 * M2 没凭据的过去断言只降措辞；M5d 只认她自己（origin:'self'）的承诺。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { claimOf, softenClaims, CLAIM_ABSENT, CLAIM_HINT, claimKeywordsOf, claimSentenceOf, findExcuses } from '../lib/pastclaims.js'
import { findCommitments, pendingCommitments, reminderBlock, COMMIT_MAX, COMMIT_CHARS } from '../lib/commitments.js'

const NOW = Date.parse('2026-11-30T12:00:00+08:00')
const H = 3_600_000
const D = 86_400_000

test('M2：三类断言认得出，正常否定不误伤', () => {
  assert.equal(claimOf('我没去过那家店。').tier, 'absent')
  assert.equal(claimOf('我从没答应过这件事。').tier, 'absent')
  assert.equal(claimOf('那次的事我没这段记忆。').tier, 'absent')
  assert.equal(claimOf('我不记得有这回事。').tier, 'soft')
  assert.equal(claimOf('去年第一次去的时候，你还不在。').tier, 'absent')
  assert.equal(claimOf('这是第一次玩这个。'), null)
  for (const s of ['我没意见。', '我没有别的意思。', '我没什么办法。', '今天天气不错。']) {
    assert.equal(claimOf(s), null, s)
  }
  // 2026-12-13 core-045：真机两例——日常澄清与第三人称故事都不再命中。
  for (const s of [
    '“陪多久”我没问过，不用拿它来保。',
    '他从没等到那盏灯不灭过一次。',
    '我没说要变性别，也没往那儿想。',
    '我从来没要求你只站我这条。',
    '我没说过“以后也不会”。',
  ]) {
    assert.equal(claimOf(s), null, s)
  }
  // 真账本回放出来的误伤句式（2026-11-30）：含否定词，但不是关于过去的事。
  for (const s of [
    '替我说一句我没说过的话。',
    '这句我没听明白。',
    '今天一次都没用。',
    '我没见过自己长什么样。',
    '我从没当成没分量。',
    '我没用「它」说自己。',
  ]) {
    assert.equal(claimOf(s), null, s)
  }
})

test('M2：降档文案不再说「你从头说一句」', () => {
  assert.ok(!CLAIM_ABSENT.includes('从头说一句'))
  assert.ok(CLAIM_ABSENT.includes('记不清'))
})

test('M2：没凭据就把那一句换成问句，别的话留着', () => {
  const out = softenClaims('我没去过那家店。要不要周末一起去看看？')
  assert.equal(out.changed, true)
  assert.equal(out.tier, 'absent')
  assert.ok(!out.text.includes('没去过'), '不能下「没有」的结论')
  assert.ok(out.text.includes('要不要周末一起去看看'), '陪衬的句子要留着')
  assert.ok(out.text.includes(CLAIM_ABSENT))
  for (const bad of ['翻', '检索', '查了', '找不']) assert.ok(!out.text.includes(bad), bad)
})

test('M2：有凭据时不推翻她的话；她自己说不记得才换一档', () => {
  const kept = softenClaims('我没去过那家店。', { support: true })
  assert.equal(kept.changed, false)
  assert.equal(kept.text, '我没去过那家店。')
  const soft = softenClaims('我不记得有这回事。', { support: true })
  assert.equal(soft.tier, 'hint')
  assert.equal(soft.text, CLAIM_HINT)
  assert.ok(!soft.text.includes('不记得'))
})

test('M2：没有断言就一个字都不改', () => {
  const src = '今天天气不错，我出去走了走。'
  assert.deepEqual(softenClaims(src), { text: src, claims: [], tier: '', changed: false })
})

test('M5d：承诺做 / 承诺不做 / 答应，三类都认', () => {
  assert.equal(findCommitments('回头我把纸上第 19 条划掉。')[0]?.kind, 'do')
  assert.equal(findCommitments('行，不做就不做。')[0]?.kind, 'promise')
  assert.equal(findCommitments('那个拼图我先放一放。')[0]?.kind, 'notdo')
  assert.deepEqual(findCommitments('今天天气不错。'), [])
})

test('M5d：只认她自己的话，主人的「我以后」不进这里', () => {
  const events = [
    { type: 'utterance', origin: 'self', text: '下次我把那条补上。', at: NOW - 2 * H },
    { type: 'utterance', origin: 'owner', text: '我以后只喝冰美式。', at: NOW - H },
    { type: 'heard', origin: 'owner', text: '我们说好了周末去。', at: NOW - H },
  ]
  const list = pendingCommitments(events, { now: NOW })
  assert.equal(list.length, 1)
  assert.ok(list[0].text.includes('补上'))
})

test('M5d：兑现了就不再提醒；超过 7 天也不提；最多 3 条', () => {
  const events = [
    { type: 'utterance', origin: 'self', text: '回头我把纸上第 19 条划掉。', at: NOW - 50 * H },
    { type: 'utterance', origin: 'self', text: '第 19 条我划掉了。', at: NOW - 40 * H },
    { type: 'utterance', origin: 'self', text: '下次我把那张图补上。', at: NOW - 30 * H },
    { type: 'utterance', origin: 'self', text: '改天我去把书还了。', at: NOW - 9 * D },
    { type: 'utterance', origin: 'self', text: '等会儿我把碗洗了。', at: NOW - 3 * H },
    { type: 'utterance', origin: 'self', text: '回头我给它换个盆。', at: NOW - 4 * H },
    { type: 'utterance', origin: 'self', text: '等会儿我把碗洗了。', at: NOW - 5 * H },
  ]
  const list = pendingCommitments(events, { now: NOW })
  assert.equal(list.length, COMMIT_MAX)
  assert.ok(!list.some((c) => c.text.includes('第 19 条')), '划掉了就不该再念')
  assert.ok(!list.some((c) => c.text.includes('还了')), '超过 7 天不念')
  assert.ok(list.every((c) => c.text.length <= COMMIT_CHARS))
  const block = reminderBlock(events, { now: NOW })
  assert.ok(block.startsWith('你上回说过：'))
  assert.equal(block.split('\n').length, 1 + list.length)
  assert.ok(block.includes('（还没见你兑现）'))
})

test('M5d：纸空了，纸条上的承诺就不再念', () => {
  const events = [{ type: 'utterance', origin: 'self', text: '回头我把纸上第 3 条划掉。', at: NOW - 20 * H }]
  assert.equal(pendingCommitments(events, { now: NOW, notes: [] }).length, 0)
  assert.equal(pendingCommitments(events, { now: NOW, notes: [{ text: '拼图' }] }).length, 1)
})

test('issue #78：肯定式经历按关键词查出处；拿「断片」当借口要拦', () => {
  // 肯定式命中
  assert.ok(claimSentenceOf('那本书我看过一阵，主角能苟就苟。'))
  // 否定式不误判为肯定式
  assert.equal(claimSentenceOf('我没看过那本书。'), null)
  // 关键词：书名号里的书名
  assert.deepEqual(claimKeywordsOf('我看过《洪荒：这个天帝太稳健》，挺好笑。'), ['洪荒：这个天帝太稳健'])
  // 动词后名词
  assert.ok(claimKeywordsOf('我去过上海外滩。').includes('上海外滩'))
  // 借口
  assert.equal(findExcuses('我这头断了，你再说一遍？').length, 1)
  assert.equal(findExcuses('我不记得了，你提我一句？').length, 0)
})
