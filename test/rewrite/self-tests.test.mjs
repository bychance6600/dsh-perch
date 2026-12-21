import test from 'node:test';
import assert from 'node:assert/strict';

import { renderSelfStatements } from '../../src/render.js';
import { SELF_TAG, selfPage } from '../../src/selfpage.js';

const TS = '2026-12-14T10:00:00+08:00';
const HER = { kind: 'her', person_id: null };
const COLD_PHRASE = '你还没说过多少关于自己的话';
const SUMMARY_PATTERN = /你是[^。\n]*的人/;

function stmt(seq, id, body, over = {}) {
  return {
    id,
    seq,
    type: 'utterance',
    action: 'say',
    ts: TS,
    body,
    refs: ['ev-old'],
    tags: [SELF_TAG],
    source: HER,
    ...over,
  };
}

// 两段截然不同的历史：同样两条陈述、同样的字段形状，只有内容与 id 不同。
const HISTORY_A = [
  stmt(1, 'a1', '我喜欢在江边画画'),
  stmt(2, 'a2', '我每天早起跑步'),
];
const HISTORY_B = [
  stmt(1, 'b1', '我一直在学编程'),
  stmt(2, 'b2', '我最近在学做面包'),
];

test('把 L 换成两段截然不同的历史，她的证词跟着变', () => {
  const outA = renderSelfStatements(HISTORY_A);
  const outB = renderSelfStatements(HISTORY_B);

  // 两段历史各自都成立：不是冷启动，证词是两行，不含摘要句
  assert.equal(outA.cold, false);
  assert.equal(outB.cold, false);
  assert.equal(outA.lines.length, 2);
  assert.equal(outB.lines.length, 2);
  assert.ok(!SUMMARY_PATTERN.test(outA.text));
  assert.ok(!SUMMARY_PATTERN.test(outB.text));

  // A 的证词含 A 的两句、不含 B 的任何一句
  assert.ok(outA.text.includes('我喜欢在江边画画'));
  assert.ok(outA.text.includes('我每天早起跑步'));
  assert.ok(!outA.text.includes('我一直在学编程'));
  assert.ok(!outA.text.includes('我最近在学做面包'));

  // B 的证词含 B 的两句、不含 A 的任何一句
  assert.ok(outB.text.includes('我一直在学编程'));
  assert.ok(outB.text.includes('我最近在学做面包'));
  assert.ok(!outB.text.includes('我喜欢在江边画画'));
  assert.ok(!outB.text.includes('我每天早起跑步'));

  // 声音跟着历史变：输出由输入历史决定，不是固定模板
  assert.notEqual(outA.text, outB.text);

  // selfPage 的陈述 id 各自恰好是自己的两条，互不串
  const pageA = selfPage(HISTORY_A);
  const pageB = selfPage(HISTORY_B);
  assert.deepEqual(pageA.statements.map((s) => s.id), ['a1', 'a2']);
  assert.deepEqual(pageB.statements.map((s) => s.id), ['b1', 'b2']);
  assert.deepEqual(pageA.statements.map((s) => s.body), ['我喜欢在江边画画', '我每天早起跑步']);
  assert.deepEqual(pageB.statements.map((s) => s.body), ['我一直在学编程', '我最近在学做面包']);
  assert.deepEqual(pageA.boundaries, []);
  assert.deepEqual(pageA.milestones, []);
  assert.deepEqual(pageB.boundaries, []);
  assert.deepEqual(pageB.milestones, []);

  // 同一输入两次调用结果一致
  assert.deepEqual(renderSelfStatements(HISTORY_A), outA);
  assert.deepEqual(renderSelfStatements(HISTORY_B), outB);
  assert.deepEqual(selfPage(HISTORY_A), pageA);
  assert.deepEqual(selfPage(HISTORY_B), pageB);
});

test('清空 L：冷链启动、不凭空发明自我', () => {
  const outEmpty = renderSelfStatements([]);
  assert.equal(outEmpty.cold, true);
  assert.deepEqual(outEmpty.lines, []);
  assert.ok(outEmpty.text.includes(COLD_PHRASE));
  assert.ok(!SUMMARY_PATTERN.test(outEmpty.text));
  assert.equal(outEmpty.lines.length, 0);

  const pageEmpty = selfPage([]);
  assert.deepEqual(pageEmpty.statements, []);
  assert.deepEqual(pageEmpty.boundaries, []);
  assert.deepEqual(pageEmpty.milestones, []);
  assert.equal(pageEmpty.statements.length, 0);

  // 只有非自我事件：her 的 utterance 没有 self-statement 标签 + other 来源的事件
  const nonSelf = [
    {
      id: 'u1',
      seq: 1,
      type: 'utterance',
      action: 'say',
      ts: TS,
      body: '今天天气不错',
      refs: ['ev-old'],
      tags: [],
      source: HER,
    },
    {
      id: 'o1',
      seq: 2,
      type: 'utterance',
      action: 'say',
      ts: TS,
      body: '外面发生了一件事',
      refs: ['ev-old'],
      tags: [SELF_TAG],
      source: { kind: 'other', person_id: 'p1' },
    },
  ];
  const outNonSelf = renderSelfStatements(nonSelf);
  assert.equal(outNonSelf.cold, true);
  assert.deepEqual(outNonSelf.lines, []);
  assert.ok(outNonSelf.text.includes(COLD_PHRASE));
  assert.ok(!SUMMARY_PATTERN.test(outNonSelf.text));

  const pageNonSelf = selfPage(nonSelf);
  assert.deepEqual(pageNonSelf.statements, []);
  assert.deepEqual(pageNonSelf.boundaries, []);
  assert.deepEqual(pageNonSelf.milestones, []);

  // 空 L 与非自我事件都不凭空长出自我
  assert.equal(outEmpty.lines.length, 0);
  assert.equal(outNonSelf.lines.length, 0);
  assert.equal(pageEmpty.statements.length, 0);
  assert.equal(pageNonSelf.statements.length, 0);

  // 同一空输入两次调用结果一致（确定性，无随机）
  assert.deepEqual(renderSelfStatements([]), outEmpty);
  assert.deepEqual(renderSelfStatements(nonSelf), outNonSelf);
  assert.deepEqual(selfPage([]), pageEmpty);
  assert.deepEqual(selfPage(nonSelf), pageNonSelf);
});
