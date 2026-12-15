import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK_KINDS, ROLES, IMAGE_ROLE, ORDER_RULE, PERCEIVED_AS_IMAGE, ATOMIC, assembleMessage,
} from '../../src/messageassembly.js';

function deepFreeze(v) {
  if (v !== null && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
}
function revoked(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
const protoThrow = new Proxy({}, { getPrototypeOf() { throw new Error('boom'); } });
const getThrow = (target = {}) => new Proxy(target, { get() { throw new Error('boom'); } });
const getterThrow = (key) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error('boom'); } });
const fail = (reason) => ({ ok: false, reason, blocks: null });
const text = (t) => ({ kind: 'text', text: t });
const image = (extra = {}) => ({ kind: 'image', ref: 'img:1', description: '一只猫', ...extra });
const audio = (extra = {}) => ({ kind: 'audio', ref: 'a:1', description: '一段话', ...extra });
const video = (extra = {}) => ({ kind: 'video', ref: 'v:1', description: '一段画面', ...extra });

test('常量：冻结枚举与取值', () => {
  assert.deepEqual([...BLOCK_KINDS], ['text', 'image', 'audio', 'video']);
  assert.deepEqual([...ROLES], ['user', 'assistant', 'system']);
  assert.equal(Object.isFrozen(BLOCK_KINDS), true);
  assert.equal(Object.isFrozen(ROLES), true);
  assert.equal(IMAGE_ROLE, 'user');
  assert.equal(ORDER_RULE, 'perception-source-order');
  assert.equal(PERCEIVED_AS_IMAGE, 'user_injected');
  assert.equal(ATOMIC, true);
});

test('正常装配：文本 + 图 + 语音，缺省 role user，块按原序', () => {
  const r = assembleMessage({
    parts: [text('看这个'), { kind: 'image', ref: 'img:1', description: '一只猫' }, { kind: 'audio', ref: 'a:1', description: '一段话' }],
  });
  assert.deepEqual(r, {
    ok: true,
    role: 'user',
    blocks: [
      { type: 'text', text: '看这个' },
      { type: 'image', ref: 'img:1', description: '一只猫', perceivedAs: 'user_injected' },
      { type: 'audio', ref: 'a:1', description: '一段话' },
    ],
  });
  assert.deepEqual(Object.keys(r).sort(), ['blocks', 'ok', 'role']);
  assert.deepEqual(Object.keys(r.blocks[0]).sort(), ['text', 'type']);
  assert.deepEqual(Object.keys(r.blocks[1]).sort(), ['description', 'perceivedAs', 'ref', 'type']);
  assert.deepEqual(Object.keys(r.blocks[2]).sort(), ['description', 'ref', 'type']);
  assert.equal(r.blocks[1].perceivedAs, PERCEIVED_AS_IMAGE);
});

test('正常装配：video/text 混序保持输入原序，不重排；text 保留原字符串（含空白）', () => {
  const parts = [video(), text('  中间  '), image(), text('尾')];
  const r = assembleMessage({ role: 'user', parts });
  assert.equal(r.ok, true);
  assert.deepEqual(r.blocks.map((b) => b.type), ['video', 'text', 'image', 'text']);
  assert.equal(r.blocks[1].text, '  中间  ');
  assert.deepEqual(r.blocks[0], { type: 'video', ref: 'v:1', description: '一段画面' });
  const r2 = assembleMessage({ parts: [text('先'), video(), text('后')] });
  assert.deepEqual(r2.blocks.map((b) => b.type), ['text', 'video', 'text']);
});

test('正常装配：非 user 身份可带 text/audio/video（无图）', () => {
  for (const role of ['assistant', 'system']) {
    const r = assembleMessage({ role, parts: [text('x'), audio(), video()] });
    assert.equal(r.ok, true);
    assert.equal(r.role, role);
    assert.deepEqual(r.blocks.map((b) => b.type), ['text', 'audio', 'video']);
  }
});

test('拒绝路径：role 与 parts', () => {
  assert.deepEqual(assembleMessage({ role: 'bot', parts: [text('x')] }), fail('bad-role'));
  assert.deepEqual(assembleMessage({ role: '', parts: [text('x')] }), fail('bad-role'));
  assert.deepEqual(assembleMessage({ role: null, parts: [text('x')] }), fail('bad-role'));
  assert.deepEqual(assembleMessage({ role: 'bot', parts: [] }), fail('bad-role'));
  assert.deepEqual(assembleMessage({ parts: [] }), fail('empty'));
  assert.deepEqual(assembleMessage({ role: 'assistant', parts: [] }), fail('empty'));
  for (const parts of ['x', {}, null, 1, undefined, true, { length: 0 }]) {
    assert.deepEqual(assembleMessage({ parts }), fail('bad-input'));
  }
});

test('拒绝路径：ImageBlock 只挂 user', () => {
  for (const role of ['assistant', 'system']) {
    assert.deepEqual(assembleMessage({ role, parts: [text('看'), image()] }), fail('image-not-user'));
    assert.deepEqual(assembleMessage({ role, parts: [image()] }), fail('image-not-user'));
  }
  const r = assembleMessage({ role: 'assistant', parts: [text('a'), image(), text('b')] });
  assert.deepEqual(r, fail('image-not-user'));
  assert.equal(r.blocks, null);
});

test('拒绝路径：文字替身与 ref 校验', () => {
  for (const description of [undefined, '', '   ', '\n\t', null, 1, {}, []]) {
    assert.deepEqual(assembleMessage({ parts: [image({ description })] }), fail('no-standin'));
    assert.deepEqual(assembleMessage({ parts: [audio({ description })] }), fail('no-standin'));
    assert.deepEqual(assembleMessage({ parts: [video({ description })] }), fail('no-standin'));
  }
  for (const ref of [undefined, '', '  ', null, 1, {}, []]) {
    assert.deepEqual(assembleMessage({ parts: [image({ ref })] }), fail('bad-part'));
    assert.deepEqual(assembleMessage({ parts: [audio({ ref })] }), fail('bad-part'));
    assert.deepEqual(assembleMessage({ parts: [video({ ref })] }), fail('bad-part'));
  }
  assert.deepEqual(assembleMessage({ role: 'assistant', parts: [image({ description: ' ' })] }), fail('no-standin'));
  assert.deepEqual(assembleMessage({ role: 'assistant', parts: [image({ ref: '' })] }), fail('bad-part'));
});

test('拒绝路径：text 与非法 part', () => {
  for (const t of [undefined, '', '   ', null, 1, {}, [], true]) {
    assert.deepEqual(assembleMessage({ parts: [{ kind: 'text', text: t }] }), fail('bad-part'));
  }
  assert.deepEqual(assembleMessage({ parts: [{ kind: 'sticker', ref: 's:1', description: '贴纸' }] }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: [{ kind: 'TEXT', text: 'x' }] }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: [{ kind: undefined, text: 'x' }] }), fail('bad-part'));
  for (const part of [null, undefined, 1, 'x', [], [text('x')], () => {}, new Date()]) {
    assert.deepEqual(assembleMessage({ parts: [part] }), fail('bad-part'));
  }
});

test('原子性：中间块坏 → 整条失败 blocks null（不留残缺块）', () => {
  const r1 = assembleMessage({ parts: [text('前'), image({ description: '' }), audio()] });
  assert.deepEqual(r1, fail('no-standin'));
  assert.equal(r1.blocks, null);
  const r2 = assembleMessage({ parts: [image(), text(''), audio()] });
  assert.deepEqual(r2, fail('bad-part'));
  assert.equal(r2.blocks, null);
  const r3 = assembleMessage({ parts: [audio(), { kind: 'nope' }, video()] });
  assert.deepEqual(r3, fail('bad-part'));
  assert.equal(r3.blocks, null);
  const r4 = assembleMessage({ parts: [text('ok'), image({ ref: '' }), video({ description: ' ' })] });
  assert.deepEqual(r4, fail('bad-part'));
});

test('坏输入不抛：非普通对象 / 稀疏 / getter 抛错 / 撤销 Proxy / 原型抛错', () => {
  for (const input of [null, undefined, 'x', 7, true, [], [text('x')], () => {}, new Date(), Object.create({})]) {
    assert.deepEqual(assembleMessage(input), fail('bad-input'));
  }
  assert.deepEqual(assembleMessage(revoked()), fail('bad-input'));
  assert.deepEqual(assembleMessage(protoThrow), fail('bad-input'));
  assert.deepEqual(assembleMessage(getThrow({ parts: [text('x')] })), fail('bad-input'));
  assert.deepEqual(assembleMessage(getterThrow('role')), fail('bad-input'));
  assert.deepEqual(assembleMessage(getterThrow('parts')), fail('bad-input'));
  assert.deepEqual(assembleMessage({ parts: [, text('x')] }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: new Array(2) }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: [getterThrow('kind')] }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: [{ kind: 'text', get text() { throw new Error('boom'); } }] }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: [{ kind: 'image', get ref() { throw new Error('boom'); }, description: '猫' }] }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: [{ kind: 'image', ref: 'img:1', get description() { throw new Error('boom'); } }] }), fail('bad-part'));
  assert.deepEqual(assembleMessage({ parts: [image(), revoked()] }), fail('bad-part'));
  const arr = [text('x')];
  assert.deepEqual(assembleMessage(new Proxy({ parts: arr }, { get(t, k) { if (k === 'parts') throw new Error('boom'); return t[k]; } })), fail('bad-input'));
});

test('深冻结不抛；不改入参；返回新对象；两次一致；无 score', () => {
  const input = deepFreeze({
    role: 'user',
    parts: [text('看这个'), image(), audio(), video()],
  });
  const before = JSON.stringify(input);
  const r1 = assembleMessage(input);
  const r2 = assembleMessage(input);
  assert.equal(r1.ok, true);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(r1, r2);
  assert.notEqual(r1, r2);
  assert.notEqual(r1.blocks, r2.blocks);
  assert.notEqual(r1.blocks[0], r2.blocks[0]);
  assert.notEqual(r1.blocks[0], input.parts[0]);
  assert.notEqual(r1.blocks[1], input.parts[1]);
  assert.equal(Object.isFrozen(input.parts[0]), true);
  r1.blocks[1].description = '改掉';
  assert.equal(input.parts[1].description, '一只猫');
  assert.equal('score' in r1, false);
  assert.equal(JSON.stringify(r1).includes('score'), false);
  const frozenDeep = deepFreeze({ parts: [{ kind: 'image', ref: 'img:2', description: '深冻图' }] });
  assert.equal(assembleMessage(frozenDeep).ok, true);
});
