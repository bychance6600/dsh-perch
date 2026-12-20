import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  EMOTION_TAGS, SCENE_TAGS, indexTagProblems, normalizedTextHash, aliasTable, expandAliases,
} from '../../src/indexing.js';
import { isPerchError } from '../../src/errors.js';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const confirmed = (seq, alias, canonical) => ({
  seq, type: 'entity-alias-confirmed', body: JSON.stringify({ alias, canonical }),
});
const rejected = (seq, alias) => ({
  seq, type: 'entity-alias-rejected', body: JSON.stringify({ alias }),
});

test('词表冻结：8 情绪 + 8 场景，内容与顺序原样', () => {
  assert.equal(EMOTION_TAGS.length, 8);
  assert.equal(SCENE_TAGS.length, 8);
  assert.deepEqual([...EMOTION_TAGS], [
    'calm', 'happy', 'sad', 'angry', 'afraid', 'tired', 'relieved', 'confused',
  ]);
  assert.deepEqual([...SCENE_TAGS], [
    'talk', 'work', 'rest', 'out', 'meal', 'travel', 'online', 'group',
  ]);
  assert.ok(Object.isFrozen(EMOTION_TAGS));
  assert.ok(Object.isFrozen(SCENE_TAGS));
});

test('indexTagProblems：词表内合法（含全部 16 个值），其它标签不受影响', () => {
  assert.deepEqual(indexTagProblems(['emotion:tired', 'scene:meal']), []);
  assert.deepEqual(indexTagProblems([
    'scene:work', 'emotion:calm', 'promise', 'milestone', 'diary', 'replay', 'conflict',
  ]), []);
  for (const tag of EMOTION_TAGS) assert.deepEqual(indexTagProblems([`emotion:${tag}`]), []);
  for (const tag of SCENE_TAGS) assert.deepEqual(indexTagProblems([`scene:${tag}`]), []);
  assert.deepEqual(indexTagProblems([]), []);
});

test('indexTagProblems：越界 / 空值 / 非字符串 / 非数组都报且不抛', () => {
  const badEmotion = indexTagProblems(['emotion:xxx']);
  assert.equal(badEmotion.length, 1);
  assert.equal(badEmotion[0].tag, 'emotion:xxx');
  assert.equal(typeof badEmotion[0].why, 'string');
  assert.ok(badEmotion[0].why.length > 0);

  assert.equal(indexTagProblems(['emotion:']).length, 1);
  assert.equal(indexTagProblems(['scene:']).length, 1);
  assert.equal(indexTagProblems(['scene:party']).length, 1);
  assert.equal(indexTagProblems(['emotion:Tired']).length, 1, '大小写敏感');
  assert.equal(indexTagProblems(['emotion:tired', 'emotion:xxx', 'scene:nope']).length, 2);
  assert.equal(indexTagProblems([123, null, {}, undefined]).length, 4);
  assert.equal(indexTagProblems(['promise', 'emotion:xxx']).length, 1, '其它标签不误伤');

  for (const bad of ['emotion:tired', null, undefined, 42, {}]) {
    const out = indexTagProblems(bad);
    assert.equal(out.length, 1);
    assert.equal(out[0].tag, '(tags)');
  }
});

test('normalizedTextHash：规范化后同哈希，格式 sha256:64hex，不同内容不同哈希', () => {
  const a = normalizedTextHash('  今天  去公园\n散步  ');
  const b = normalizedTextHash('今天 去公园 散步');
  assert.equal(a, b, '空白差异归一');
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  assert.equal(normalizedTextHash('ＡＢＣ'), normalizedTextHash('abc'), 'NFKC 全角 + 小写');
  assert.equal(normalizedTextHash('Hello\tWorld'), normalizedTextHash('hello world'));
  assert.equal(normalizedTextHash('ａｂｃ　ｄｅｆ'), normalizedTextHash('ABC def'));
  assert.equal(normalizedTextHash(''), normalizedTextHash('   '), '空串与纯空白同哈希');
  assert.notEqual(normalizedTextHash('今天去公园'), normalizedTextHash('今天去公园了'));
  assert.notEqual(normalizedTextHash('abc'), normalizedTextHash('abd'));
});

test('normalizedTextHash：非字符串抛 E_BAD_ARGUMENT', () => {
  for (const bad of [null, undefined, 123, {}, ['a'], true]) {
    assert.throws(
      () => normalizedTextHash(bad),
      (err) => isPerchError(err) && err.code === 'E_BAD_ARGUMENT',
    );
  }
});

test('aliasTable：空 / 非数组输入 → 空表', () => {
  assert.deepEqual(aliasTable([]), { aliases: {}, problems: [] });
  assert.deepEqual(aliasTable(null), { aliases: {}, problems: [] });
  assert.deepEqual(aliasTable('x'), { aliases: {}, problems: [] });
  assert.doesNotThrow(() => aliasTable(new Array(1)));
  assert.deepEqual(aliasTable(new Array(1)), { aliases: {}, problems: [] });
  assert.deepEqual(aliasTable([null, undefined, 'x']), { aliases: {}, problems: [] });
});

test('aliasTable：confirmed 后写覆盖，rejected 删除，其它类型跳过', () => {
  const events = [
    confirmed(1, '阿狸', '小狐狸'),
    confirmed(2, '阿狸', '大狐狸'),
    confirmed(3, '猫猫', '小猫咪'),
    rejected(4, '猫猫'),
    { seq: 5, type: 'utterance', body: '阿狸' },
    confirmed(6, '狗', '小狗'),
  ];
  assert.deepEqual(aliasTable(events), {
    aliases: { 阿狸: '大狐狸', 狗: '小狗' },
    problems: [],
  });
});

test('aliasTable：坏 body / 缺字段 / 值相同 / 非对象 → problems 跳过且不抛', () => {
  const events = [
    { seq: 1, type: 'entity-alias-confirmed', body: '{bad json' },
    { seq: 2, type: 'entity-alias-confirmed', body: JSON.stringify({ alias: 'a' }) },
    { seq: 3, type: 'entity-alias-confirmed', body: JSON.stringify({ alias: '', canonical: 'a' }) },
    { seq: 4, type: 'entity-alias-confirmed', body: JSON.stringify({ alias: 'a', canonical: 'a' }) },
    { seq: 5, type: 'entity-alias-confirmed', body: JSON.stringify(['a', 'b']) },
    { seq: 6, type: 'entity-alias-confirmed', body: 123 },
    { seq: 7, type: 'entity-alias-rejected', body: 'not json' },
    { seq: 8, type: 'entity-alias-rejected', body: JSON.stringify({}) },
    { seq: 9, type: 'entity-alias-rejected', body: JSON.stringify({ alias: '' }) },
    { seq: 10, type: 'entity-alias-rejected', body: JSON.stringify({ alias: 5 }) },
    confirmed(11, '阿狸', '小狐狸'),
  ];
  const out = aliasTable(events);
  assert.deepEqual(out.aliases, { 阿狸: '小狐狸' });
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const p of out.problems) {
    assert.equal(typeof p.why, 'string');
    assert.ok(p.why.length > 0);
  }
});

test('aliasTable：按 seq 升序扫描（乱序输入也稳定），非对象跳过，不改入参', () => {
  const events = [
    rejected(5, '阿狸'),
    confirmed(2, '阿狸', '小狐狸'),
    null, 42, 'x',
    confirmed(9, '阿狸', '狐狸精'),
  ];
  const snapshot = JSON.stringify(events);
  deepFreeze(events);
  const expected = { aliases: { 阿狸: '狐狸精' }, problems: [] };

  const out = aliasTable(events);
  assert.deepEqual(out, expected);
  assert.equal(JSON.stringify(events), snapshot, '入参没被改');
  assert.deepEqual(aliasTable([...events].reverse()), expected, '乱序输入结果一致');
});

test('aliasTable：__proto__ 别名不污染原型', () => {
  const out = aliasTable([confirmed(1, '__proto__', '安全')]);
  assert.ok(Object.hasOwn(out.aliases, '__proto__'));
  assert.equal(out.aliases.__proto__, '安全');
  assert.equal(({}).安全, undefined);
  assert.equal(Object.getPrototypeOf(out.aliases), Object.prototype);
  assert.notEqual({}.polluted, true);
});

test('expandAliases：出现才展开，去重，按 alias 字典序（普通比较）', () => {
  assert.deepEqual(expandAliases('cab', { c: 'C', b: 'B', a: 'A' }), ['A', 'B', 'C']);
  assert.deepEqual(expandAliases('阿狸和小狐狸还有猫', {
    阿狸: '小狐狸', 小狐狸: '小狐狸', 猫: '小猫',
  }), ['小狐狸', '小猫']);
  assert.deepEqual(expandAliases('xy', { x: 'same', y: 'same' }), ['same']);
  assert.deepEqual(expandAliases('aB', { B: 'b', a: 'a' }), ['b', 'a'], '大写 B 排在小写 a 前');
  assert.deepEqual(expandAliases('Alice', { alice: 'A' }), [], '大小写按字面 includes');
  assert.deepEqual(expandAliases('鲍勃来了', { 阿狸: '小狐狸' }), []);
  assert.deepEqual(expandAliases('阿狸', {}), []);
});

test('expandAliases：text 非字符串 / aliases 非对象 → []', () => {
  const aliases = { 阿狸: '小狐狸' };
  for (const bad of [null, undefined, 123, {}, ['阿狸']]) {
    assert.deepEqual(expandAliases(bad, aliases), []);
  }
  for (const bad of [null, undefined, 123, '阿狸', ['阿狸']]) {
    assert.deepEqual(expandAliases('阿狸', bad), []);
  }
  assert.deepEqual(expandAliases('ab', { '': 'x', a: 'A' }), ['A'], '空 alias 不命中');
});

test('纯函数：不读时钟、不碰 fs、不改入参、同输入同输出', () => {
  const events = deepFreeze([confirmed(2, '阿狸', '小狐狸'), rejected(1, '阿狸')]);
  const aliases = deepFreeze({ 阿狸: '小狐狸' });
  const tags = deepFreeze(['emotion:tired', 'scene:meal', 'emotion:xxx']);
  const realNow = Date.now;
  Date.now = () => { throw new Error('不许读时钟'); };
  try {
    const first = aliasTable(events);
    assert.deepEqual(aliasTable(events), first);
    assert.deepEqual(expandAliases('阿狸', aliases), ['小狐狸']);
    assert.equal(indexTagProblems(tags).length, 1);
  } finally {
    Date.now = realNow;
  }
  const source = readFileSync(new URL('../../src/indexing.js', import.meta.url), 'utf8');
  assert.ok(!source.includes('node:fs'), '不引 fs');
  assert.ok(!source.includes('Date') && !source.includes('performance'), '不读时钟');
});
