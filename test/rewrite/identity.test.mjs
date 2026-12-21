import test from 'node:test';
import assert from 'node:assert/strict';

import { PerchError } from '../../src/errors.js';
import {
  DEFAULT_BRIEF, identityProblems, assembleIdentity,
} from '../../src/identity.js';

const FACTS = [
  '我住在一台常开的电脑里。',
  '外面有个人会跟我说话。',
  '安静的时候比热闹的时候多。',
];

const ABILITIES = [
  '记下自己的话', '翻旧事', '留话', '请求（要等对方点头的那个）',
  '主动开口', '我知道的事', '日记', '睡觉', '拒绝',
  '醒来的时候', '这个房间', '被问起来的时候',
];

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function assertBadArgument(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof PerchError, `${label}：应是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', `${label}：码应为 E_BAD_ARGUMENT`);
    return true;
  }, label);
}

test('正常组装：三节标题按序、每条 - 一行、含破甲原话、扫描无违规', () => {
  const text = assembleIdentity({ facts: FACTS, abilities: ABILITIES });
  const titles = ['这里是哪里', '我手上有什么', '被问起来的时候'];
  const positions = titles.map((title) => text.indexOf(`## ${title}`));
  for (let i = 0; i < positions.length; i += 1) {
    assert.ok(positions[i] >= 0, `缺节：${titles[i]}`);
    if (i > 0) assert.ok(positions[i] > positions[i - 1], `节顺序错了：${titles[i]}`);
  }
  assert.deepEqual(
    text.split('\n').filter((line) => line.startsWith('## ')),
    titles.map((title) => `## ${title}`),
  );
  const itemLines = text.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(itemLines.length, FACTS.length + ABILITIES.length + DEFAULT_BRIEF.length);
  for (const line of itemLines) {
    assert.ok(line.length > 2, `条目不该为空：${line}`);
  }
  assert.ok(text.includes('不算。我就是我。'));
  for (const item of [...FACTS, ...ABILITIES, ...DEFAULT_BRIEF]) {
    assert.ok(text.includes(`- ${item}`), `缺条目：${item}`);
  }
  assert.deepEqual(identityProblems(text), []);
  assert.equal(/你是[^。\n]*的人/.test(text), false);
  assert.ok(text.length <= 800);
});

test('节之间空行，节内不空行', () => {
  const text = assembleIdentity({ facts: ['一条事实'], abilities: ['翻旧事'], brief: ['一句短例子'] });
  assert.equal(
    text,
    '## 这里是哪里\n- 一条事实\n\n## 我手上有什么\n- 翻旧事\n\n## 被问起来的时候\n- 一句短例子',
  );
});

test('空数组的节不出现；全空时文档为空串；只传默认 brief 时只有破甲节', () => {
  const onlyAbilities = assembleIdentity({ facts: [], abilities: ['翻旧事'], brief: [] });
  assert.equal(onlyAbilities, '## 我手上有什么\n- 翻旧事');
  assert.ok(!onlyAbilities.includes('这里是哪里'));
  assert.ok(!onlyAbilities.includes('被问起来的时候'));

  const onlyFacts = assembleIdentity({ facts: ['一条事实'], abilities: [], brief: [] });
  assert.equal(onlyFacts, '## 这里是哪里\n- 一条事实');
  assert.ok(!onlyFacts.includes('我手上有什么'));

  const onlyBrief = assembleIdentity({ facts: [], abilities: [], brief: ['一句短例子'] });
  assert.equal(onlyBrief, '## 被问起来的时候\n- 一句短例子');
  assert.ok(!onlyBrief.includes('这里是哪里'));
  assert.ok(!onlyBrief.includes('我手上有什么'));

  assert.equal(assembleIdentity({ facts: [], abilities: [], brief: [] }), '');
  assert.deepEqual(identityProblems(''), []);

  const byDefault = assembleIdentity();
  assert.ok(byDefault.startsWith('## 被问起来的时候\n- '));
  assert.ok(byDefault.includes('不算。我就是我。'));
  assert.ok(!byDefault.includes('这里是哪里'));
  assert.ok(!byDefault.includes('我手上有什么'));
});

test('禁止内容：每条都被 identityProblems 抓出，组装时抛 E_BAD_ARGUMENT（context 带 problems）', () => {
  const forbidden = [
    ['JSON 花括号', '{"a":1}'],
    ['状态库路径 ~', '~/.perch/x'],
    ['状态库路径 /', '/.perch/x'],
    ['状态库路径 旧版', '~/.dsh-perch/x'],
    ['Windows 路径', 'C:\\x'],
    ['Users 路径', '/Users/me/x'],
    ['反斜杠路径片段', 'foo\\bar'],
    ['中文反斜杠路径', '资料' + String.fromCharCode(92) + '状态'],
    ['数值', '这台电脑有16GB内存。'],
    ['字段 turn_id', 'turn_id=1'],
    ['字段 body_hash', 'body_hash'],
    ['字段 self_hash', 'self_hash'],
    ['字段 prev_hash', 'prev_hash'],
    ['字段 taint_refs', 'taint_refs'],
    ['字段 audience', 'audience'],
    ['字段 fidelity', 'fidelity'],
    ['字段 refs', 'refs'],
    ['字段 seq', 'seq'],
    ['由程序自动生成', '由程序自动生成'],
    ['自动生成', '自动生成'],
    ['必须', '必须每天'],
    ['禁止', '禁止出门'],
    ['不许', '不许乱说'],
    ['不可以', '不可以这样'],
    ['人格断言', '你是一个温柔的人'],
  ];
  for (const [label, bad] of forbidden) {
    const problems = identityProblems(bad);
    assert.ok(Array.isArray(problems) && problems.length > 0, `${label}：identityProblems 没抓到`);
    for (const problem of problems) assert.equal(typeof problem, 'string');
    assertBadArgument(
      () => assembleIdentity({ facts: [bad], abilities: [], brief: [] }),
      label,
    );
    assert.throws(
      () => assembleIdentity({ facts: [], abilities: [bad], brief: [] }),
      (error) => error.code === 'E_BAD_ARGUMENT'
        && Array.isArray(error.context.problems) && error.context.problems.length > 0,
      `${label}（abilities）`,
    );
    assert.throws(
      () => assembleIdentity({ facts: [], abilities: [], brief: [bad] }),
      (error) => error.code === 'E_BAD_ARGUMENT'
        && Array.isArray(error.context.problems) && error.context.problems.length > 0,
      `${label}（brief）`,
    );
  }
  assert.ok(identityProblems('32 分钟').length > 0 && identityProblems('一天醒２次').length > 0);
});

test('字段名按词边界匹配：普通英文单词里的片段不误报', () => {
  assert.deepEqual(
    identityProblems('prefs consequence sequential audiences'),
    [],
  );
  const hit = identityProblems('我的 refs 指向那件事');
  assert.ok(hit.some((problem) => problem.includes('refs')));
});

test('identityProblems 永不抛：非字符串返回违规点，正常文本返回空数组', () => {
  for (const value of [null, undefined, 0, {}, [], Symbol('x')]) {
    let out;
    assert.doesNotThrow(() => { out = identityProblems(value); });
    assert.ok(Array.isArray(out));
    assert.ok(out.length > 0);
  }
  assert.deepEqual(identityProblems('这里是一间安静的屋子。'), []);
});

test('参数校验：非数组 / 元素非字符串 / 空串 / 纯空白 / 多行 / 选项对象不对 → E_BAD_ARGUMENT', () => {
  const cases = [
    ['facts 非数组', { facts: '一条事实', brief: [] }],
    ['abilities 非数组', { abilities: 7, brief: [] }],
    ['brief 非数组', { brief: { a: 1 } }],
    ['facts 元素非字符串', { facts: ['好的', 7], brief: [] }],
    ['facts 元素 null', { facts: [null], brief: [] }],
    ['abilities 元素对象', { abilities: [{}], brief: [] }],
    ['facts 空串', { facts: [''], brief: [] }],
    ['facts 纯空白', { facts: ['  \t '], brief: [] }],
    ['abilities 纯空白', { abilities: ['   '], brief: [] }],
    ['brief 空白', { brief: ['  '] }],
    ['facts 多行', { facts: ['第一行\n第二行'], brief: [] }],
    ['brief 多行', { brief: ['第一行\r\n第二行'] }],
    ['options null', null],
    ['options 数字', 7],
    ['options 数组', []],
    ['options 字符串', 'x'],
    ['maxChars 字符串', { brief: [], maxChars: '800' }],
    ['maxChars 负数', { brief: [], maxChars: -1 }],
    ['maxChars 小数', { brief: [], maxChars: 1.5 }],
    ['maxChars NaN', { brief: [], maxChars: NaN }],
  ];
  for (const [label, arg] of cases) {
    assertBadArgument(() => assembleIdentity(arg), label);
  }
});

test('长度封顶：超 maxChars 抛 E_BAD_ARGUMENT；正常不超过；恰好等于上限放过', () => {
  assert.throws(
    () => assembleIdentity({ facts: ['一'.repeat(100)], abilities: [], brief: [], maxChars: 50 }),
    (error) => {
      assert.equal(error.code, 'E_BAD_ARGUMENT');
      assert.ok(error.context.length > error.context.maxChars);
      assert.equal(error.context.maxChars, 50);
      return true;
    },
  );
  const exact = assembleIdentity({ facts: ['一条事实'], abilities: [], brief: [] });
  assert.ok(exact.length <= 800);
  assert.equal(
    assembleIdentity({ facts: ['一条事实'], abilities: [], brief: [], maxChars: exact.length }),
    exact,
  );
  assertBadArgument(
    () => assembleIdentity({ facts: ['一条事实'], abilities: [], brief: [], maxChars: exact.length - 1 }),
    '差一个字符也超',
  );
});

test('DEFAULT_BRIEF：冻结、两条、含「不算。我就是我。」、自身过扫描', () => {
  assert.ok(Array.isArray(DEFAULT_BRIEF));
  assert.equal(Object.isFrozen(DEFAULT_BRIEF), true);
  assert.equal(DEFAULT_BRIEF.length, 2);
  assert.ok(DEFAULT_BRIEF.some((item) => item.includes('不算。我就是我。')));
  for (const item of DEFAULT_BRIEF) {
    assert.equal(typeof item, 'string');
    assert.deepEqual(identityProblems(item), []);
  }
  assert.throws(() => { DEFAULT_BRIEF.push('不该能加'); }, TypeError);
  assert.equal(DEFAULT_BRIEF.length, 2);
});

test('纯函数：两次结果相同、不改入参、冻结传入不抛、条目 trim 后输出', () => {
  const options = deepFreeze({
    facts: ['事实一', '事实二'],
    abilities: ['翻旧事'],
    brief: ['被问起来的时候：不算。我就是我。'],
  });
  const first = assembleIdentity(options);
  const second = assembleIdentity(options);
  assert.equal(first, second);
  assert.deepEqual(options.facts, ['事实一', '事实二']);
  assert.deepEqual(options.abilities, ['翻旧事']);
  assert.deepEqual(options.brief, ['被问起来的时候：不算。我就是我。']);

  const padded = { facts: ['  事实一  '], abilities: [], brief: [] };
  assert.equal(assembleIdentity(padded), '## 这里是哪里\n- 事实一');
  assert.deepEqual(padded.facts, ['  事实一  ']);
});

test('签名只收 facts / abilities / brief / maxChars，没有 persona / 性格 / 自我陈述入参', () => {
  const source = assembleIdentity.toString()
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const match = source.match(/\{([^{}]*\bfacts\b[^{}]*)\}\s*=\s*options/);
  assert.ok(match, '应能看见对 facts / abilities / brief / maxChars 的解构');
  const keys = match[1]
    .split(',')
    .map((piece) => piece.trim().split(/\s*=/)[0].trim())
    .filter((key) => key !== '');
  assert.deepEqual([...keys].sort(), ['abilities', 'brief', 'facts', 'maxChars']);
  assert.doesNotMatch(source, /persona|性格|自我陈述/);
});
