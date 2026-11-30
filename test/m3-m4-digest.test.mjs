/**
 * m3-m4-digest.test.mjs —— 0.5.0 M3/M4（团队 issue #10）的守门测试。
 * M3 翻不到时给「最近三天做过什么」；M4 搬屋子首屏那一句 ≤120 字、只在 moved 出现。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { digestLine, recentDigestText } from '../lib/recentdigest.js'
import { freshWakeText } from '../lib/wakeconst.js'
import { prefetchFor } from '../lib/prefetch.js'
import { appendEvent } from '../lib/store.js'

const NOW = Date.parse('2026-11-30T12:00:00+08:00')
const H = 3_600_000
const D = 86_400_000

test('M3：最近三天只数事实，不抄正文，不摊开别人私聊', () => {
  const events = [
    { type: 'utterance', text: '我今天去看了海，风很大。', at: NOW - 2 * H },
    { type: 'utterance', text: '晚上煮了面。', at: NOW - 3 * H },
    { type: 'diary', text: '今天写了一篇很长的日记。', at: NOW - 5 * H },
    { type: 'heard', text: '这是一句别人私聊里的秘密。', at: NOW - 6 * H, visibility: 'private' },
    { type: 'heard', text: '群里有人问了个问题。', at: NOW - 7 * H, visibility: 'public' },
    { type: 'utterance', text: '四天前的事不该出现。', at: NOW - 4 * D },
    { type: 'meta', text: 'echo-stripped:3', at: NOW - H },
  ]
  const text = recentDigestText(events, { now: NOW })
  assert.ok(text.split('\n').length <= 5)
  assert.ok(!text.includes('风很大'), '不抄正文')
  assert.ok(!text.includes('秘密'), '别人的私聊不摊开')
  assert.ok(!text.includes('四天前'), '只看最近三天')
  for (const s of ['说过 2 句', '写过 1 篇日记', '听过 1 句', '没翻到']) assert.ok(text.includes(s), s)
})

test('M3：三天什么都没做也有话说', () => {
  const text = recentDigestText([], { now: NOW })
  assert.ok(text.split('\n').length <= 5)
  assert.ok(text.includes('没翻到') && text.includes('没什么动静'))
})

test('M3：M1 预取没命中时改走同一份摘要', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'perch-tail-'))
  try {
    await appendEvent({ type: 'utterance', text: '今天把阳台的花浇了。' }, { day: 1, stage: 1, source: 'tool' }, root)
    const block = await prefetchFor(root, '你还记得那次在河边吗', { now: NOW, names: [] })
    assert.ok(block, '没命中也要给立足点')
    assert.equal(block.source, 'recent')
    assert.ok(block.text.includes('最近三天'))
    assert.ok(block.chars <= 400)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('M4：搬屋子首屏那一句 ≤120 字，且只在 moved 出现', () => {
  const events = [
    { type: 'utterance', text: 'a', at: NOW - H },
    { type: 'utterance', text: 'b', at: NOW - 2 * H },
    { type: 'diary', text: 'c', at: NOW - 3 * H },
    { type: 'heard', text: 'd', at: NOW - 4 * H },
  ]
  const line = digestLine(events, { now: NOW })
  assert.ok(line.length > 0 && line.length <= 120, line)
  assert.ok(line.includes('最近三天') && !line.includes('\n'))
  const moved = freshWakeText(new Date(NOW), { moved: true, recent: line })
  assert.ok(moved.includes(line) && moved.includes('搬进这间屋子'))
  assert.ok(!freshWakeText(new Date(NOW), { moved: false, recent: line }).includes(line))
})
