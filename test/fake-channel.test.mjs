import { test } from 'node:test'
import assert from 'node:assert/strict'

import { degradeMarkers } from '../lib/channels/router.js'
import { create as createQQ } from '../lib/channels/qq.js'

/** 假通道的能力表：只声明「收什么、发什么」，核心一行不改。 */
const STICKER_CHANNEL = { image: true, sticker: true, voice: true }
const IMAGE_ONLY = { image: true, sticker: false, voice: false }
const TEXT_ONLY = { image: false, sticker: false, voice: false }

test('假通道·支持表情：标记行原样保留', () => {
  const text = '给你看\n[表情]media/stickers/20261209/0123456789abcdef_qq.png'
  const out = degradeMarkers(text, STICKER_CHANNEL)
  assert.equal(out.text, text)
  assert.equal(out.dropped, 0)
})

test('假通道·只支持图：独占行的 [表情] 降级成 [图片]（当图发）', () => {
  const text = '给你看\n[表情]media/stickers/20261209/0123456789abcdef_qq.png'
  const out = degradeMarkers(text, IMAGE_ONLY)
  assert.equal(out.text, '给你看\n[图片]media/stickers/20261209/0123456789abcdef_qq.png')
  assert.equal(out.dropped, 0)
})

test('假通道·什么都不支持：丢那行，其余文字照发', () => {
  const text = '先说一句。\n[表情]media/stickers/20261209/0123456789abcdef_qq.png\n再说一句。'
  const out = degradeMarkers(text, TEXT_ONLY)
  assert.equal(out.text, '先说一句。\n再说一句。')
  assert.equal(out.dropped, 1)
})

test('正文里随口提的「[表情]」不算标记（不误伤）', () => {
  const text = '[表情]只是打了这几个字'
  assert.equal(degradeMarkers(text, IMAGE_ONLY).text, text)
  assert.equal(degradeMarkers(text, TEXT_ONLY).text, text)
})

test('适配器没声明 capabilities：原样返回（不破坏未知适配器）', () => {
  const text = '给你看\n[表情]media/stickers/x.png'
  assert.deepEqual(degradeMarkers(text, undefined), { text, dropped: 0 })
})

test('qq 适配器声明了能力表（图 / 表情 / 语音都能）', () => {
  const qq = createQQ({ config: { wsUrl: 'ws://127.0.0.1:1', token: '' }, WebSocketImpl: class {} })
  assert.deepEqual(qq.capabilities, { image: true, sticker: true, voice: true })
  assert.equal(typeof qq.send, 'function')
})
