/**
 * memory-page.test.mjs —— 只读记忆面板的结构守门（core-039 重写）
 *
 * 不启动浏览器：只查页面字符串里不能丢的入口，以及硬禁——
 * 不画 3D、没有删改入口、不在首屏拉整本账。
 * 分页 / 摘要 / refs 摘录 / 重述冲突的纯函数用例在 memory-panel.test.mjs。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { MEMORY_PAGE } from '../lib/memory-page.js'

test('页面只读：只有「更多」一个按钮，没有删改/收起入口', () => {
  assert.equal((MEMORY_PAGE.match(/<button/g) || []).length, 1, '面板只能有一个用于翻页的按钮')
  assert.match(MEMORY_PAGE, /id="more"/)
  assert.match(MEMORY_PAGE, />更多</)
  assert.doesNotMatch(MEMORY_PAGE, /删|编辑|修改|收起来|隐藏这条/)
})

test('不画 3D：没有画布、布局、投影、拖拽', () => {
  assert.doesNotMatch(MEMORY_PAGE, /<canvas|buildModel|projectAll|grow3d|pointerdown|requestAnimationFrame/)
  assert.doesNotMatch(MEMORY_PAGE, /__memoryGrowth|__memoryGraph/)
})

test('分页懒加载：默认 10 条，点「更多」才取下一页，首屏只发一次请求', () => {
  assert.match(MEMORY_PAGE, /\/dsh-perch\/memory-panel/)
  assert.match(MEMORY_PAGE, /var SIZE = 10;/)
  assert.match(MEMORY_PAGE, /fetch\(API \+ "\?page=" \+ page \+ "&size=" \+ SIZE/)
  assert.match(MEMORY_PAGE, /addEventListener\("click", load\)/)
  assert.equal((MEMORY_PAGE.match(/fetch\(/g) || []).length, 1, '页面里只能有一个取数入口')
})

test('顶部最新反思 + 重述与原句并排 + 冲突标红文案', () => {
  assert.match(MEMORY_PAGE, /最新反思/)
  assert.match(MEMORY_PAGE, /renderLatest\(data\.latestReflect/)
  assert.match(MEMORY_PAGE, /重述/)
  assert.match(MEMORY_PAGE, /原句/)
  assert.match(MEMORY_PAGE, /class="pair"/)
  assert.match(MEMORY_PAGE, /这条重述和原句对不上，看看是不是记岔了/)
  assert.match(MEMORY_PAGE, /it\.mismatch \? ' bad'/)
  assert.match(MEMORY_PAGE, /<span class="flag">对不上<\/span>/)
})

test('文案与只读口径：固定页脚、无「他」、无三道门/四道门、无外部脚本与浏览器存储', () => {
  assert.match(MEMORY_PAGE, /只看不写/)
  assert.doesNotMatch(MEMORY_PAGE, /他/)
  assert.doesNotMatch(MEMORY_PAGE, /四道门|三道门/)
  assert.doesNotMatch(MEMORY_PAGE, /localStorage|indexedDB|document\.cookie/)
  assert.doesNotMatch(MEMORY_PAGE, /<script[^>]+src=/)
  assert.doesNotMatch(MEMORY_PAGE, /https?:/)
})

test('源码里没有写路径（验收的只读正则）', () => {
  const src = readFileSync(new URL('../lib/memory-page.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /POST|DELETE|writeFile|appendEvent/)
})
