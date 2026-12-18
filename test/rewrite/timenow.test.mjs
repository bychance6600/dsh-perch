// core-226 · 时间注入节测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTimeLine, localTimeZone } from '../../src/timenow.js';

test('formatTimeLine：UTC 与 Asia/Shanghai 双口径、周几', () => {
  assert.equal(formatTimeLine({ now: new Date('2026-12-18T04:20:00Z'), timeZone: 'UTC' }), '现在是 2026-12-18 04:20（周五，UTC）');
  assert.equal(formatTimeLine({ now: new Date('2026-12-18T04:20:00Z'), timeZone: 'Asia/Shanghai' }), '现在是 2026-12-18 12:20（周五，Asia/Shanghai）');
  assert.equal(formatTimeLine({ now: new Date('2026-12-18T16:30:00Z'), timeZone: 'Asia/Shanghai' }), '现在是 2026-12-19 00:30（周六，Asia/Shanghai）');
});

test('formatTimeLine：毫秒时间戳、缺省时钟、非法输入、坏时区', () => {
  assert.equal(formatTimeLine({ now: Date.parse('2026-12-18T04:20:00Z'), timeZone: 'UTC' }), '现在是 2026-12-18 04:20（周五，UTC）');
  const line = formatTimeLine({ timeZone: 'UTC' });
  assert.equal(typeof line, 'string');
  assert.match(line, /^现在是 \d{4}-\d{2}-\d{2} \d{2}:\d{2}（周[一二三四五六日]，UTC）$/);
  assert.equal(formatTimeLine({ now: 'x', timeZone: 'UTC' }), null);
  assert.equal(formatTimeLine({ now: new Date(NaN), timeZone: 'UTC' }), null);
  assert.equal(formatTimeLine({ now: new Date('2026-12-18T04:20:00Z'), timeZone: 'Not/AZone' }), null);
  assert.equal(formatTimeLine(null), null);
  assert.equal(formatTimeLine({ now: new Date('2026-12-18T04:20:00Z'), timeZone: '' }).includes(`，${localTimeZone()}）`), true); // 空时区回落本地：断言格式与时区字段，不写死具体日期（跨时区稳）
});

test('localTimeZone：永远是合法字符串', () => {
  assert.equal(typeof localTimeZone(), 'string');
  assert.ok(localTimeZone().length > 0);
});

test('时间行恒定短（独立节，不参与 injectbudget 预算）', () => {
  for (const tz of ['UTC', 'Asia/Shanghai', 'America/Los_Angeles']) {
    const line = formatTimeLine({ now: new Date('2026-12-18T04:20:00Z'), timeZone: tz });
    assert.ok(line.length <= 60, `${tz}: ${line}`);
    assert.match(line, /^现在是 /);
  }
});
