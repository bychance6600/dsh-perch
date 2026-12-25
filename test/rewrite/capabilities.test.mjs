import test from 'node:test';
import assert from 'node:assert/strict';

import { PerchError } from '../../src/errors.js';
import { identityProblems } from '../../src/identity.js';
import { CAPABILITIES, buildIdentityDoc, capabilityList } from '../../src/capabilities.js';

const KEYWORDS = [
  '工具', '翻记忆', '留话', '请求', '主动', '提醒', '社会层', '我知道',
  '上网', '日记', '睡觉', '拒绝', '醒来', '房间', '被问起来', '会话续接',
];

function assertBadArgument(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof PerchError, `${label}：应是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', `${label}：码应为 E_BAD_ARGUMENT`);
    return true;
  }, label);
}

test('16 项能力齐全：冻结、恰好 16 条非空字符串、每条过扫描、关键词各自被覆盖', () => {
  assert.ok(Array.isArray(CAPABILITIES));
  assert.equal(CAPABILITIES.length, 16);
  assert.equal(Object.isFrozen(CAPABILITIES), true);
  for (const item of CAPABILITIES) {
    assert.equal(typeof item, 'string');
    assert.ok(item.trim().length > 0, `能力条不该为空：${item}`);
    assert.deepEqual(identityProblems(item), [], `能力条没过扫描：${item}`);
  }
  const joined = CAPABILITIES.join('\n');
  for (const keyword of KEYWORDS) {
    assert.ok(joined.includes(keyword), `16 项里缺关键词：${keyword}`);
  }
  assert.throws(() => { CAPABILITIES.push('不该能加'); }, TypeError);
  assert.equal(CAPABILITIES.length, 16);
});

test('组装入口：含三节标题与 16 条能力原文，扫描为空，无 JSON 花括号', () => {
  const text = buildIdentityDoc({ facts: ['住在一个安静的房间里'] });
  for (const title of ['这里是哪里', '我手上有什么', '被问起来的时候']) {
    assert.ok(text.includes(`## ${title}`), `缺节：${title}`);
  }
  for (const item of CAPABILITIES) {
    assert.ok(text.includes(`- ${item}`), `缺能力原文：${item}`);
  }
  assert.deepEqual(identityProblems(text), []);
  assert.equal(text.includes('{'), false);
  assert.equal(text.includes('}'), false);
  assert.ok(text.length <= 1600);
});

test('brief：null 用 DEFAULT_BRIEF；[] 不出现破甲节', () => {
  const withDefault = buildIdentityDoc({ facts: ['一条事实'], brief: null });
  assert.ok(withDefault.includes('不算。我就是我。'));
  assert.ok(withDefault.includes('## 被问起来的时候'));

  const noBrief = buildIdentityDoc({ facts: ['一条事实'], brief: [] });
  assert.equal(noBrief.includes('不算。我就是我。'), false);
  assert.equal(noBrief.includes('## 被问起来的时候'), false);
});

test('maxChars 违规由 assembleIdentity 抛 E_BAD_ARGUMENT', () => {
  assertBadArgument(() => buildIdentityDoc({ facts: ['住在一个安静的房间里'], maxChars: 1 }), 'maxChars 1');
  assertBadArgument(() => buildIdentityDoc({ facts: ['住在一个安静的房间里'], maxChars: 'x' }), 'maxChars x');
});

test('capabilityList 是拷贝：改返回数组不影响 CAPABILITIES', () => {
  const copy = capabilityList();
  assert.deepEqual(copy, [...CAPABILITIES]);
  assert.notEqual(copy, CAPABILITIES);
  copy.push('多出来的一条');
  copy[0] = '被改掉的第一条';
  assert.equal(CAPABILITIES.length, 16);
  assert.notEqual(CAPABILITIES[0], '被改掉的第一条');
  assert.notEqual(capabilityList(), copy);
  assert.equal(capabilityList().length, 16);
});

test('内容干净：无分数/计数键，无禁止内容', () => {
  const text = buildIdentityDoc({ facts: ['住在一个安静的房间里'] });
  assert.equal(typeof text, 'string');
  assert.equal(text.includes('score'), false);
  assert.equal(text.includes('count'), false);
  for (const word of ['自动生成', '必须', '禁止', '不许', '不可以']) {
    assert.equal(CAPABILITIES.join('\n').includes(word), false, `含禁止词：${word}`);
  }
});

test('主动落账：身份提示与工具说明都点明别只口头应一声', () => {
  const text = buildIdentityDoc({ facts: ['住在一个安静的房间里'] });
  assert.ok(text.includes('写进账里才算记住'), '身份文档缺主动落账引导');
  assert.ok(text.includes('只在嘴上应一声不算'), '身份文档缺口头不算数提醒');
  assert.ok(text.includes('处事时也拿出来照着用'), '身份文档缺把认下的东西拿来用');
});
