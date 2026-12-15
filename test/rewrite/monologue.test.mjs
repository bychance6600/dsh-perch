import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  RULE_ID, AUDIT_VERSION, OBSERVE_ONLY, HIT_PATTERNS,
  scanThirdPerson, thirdPersonAudit,
} from '../../src/monologue.js';

const hash16 = (s) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
const scan = (t) => scanThirdPerson(t).hitFlags;
const KEYS = ['ts', 'channel', 'audience', 'ruleId', 'hitFlags', 'confidence', 'textLen', 'textHash', 'sent', 'version'];

function deepFreeze(o) {
  if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) deepFreeze(o[k]);
    Object.freeze(o);
  }
  return o;
}
function revoked(target) {
  const r = Proxy.revocable(target, {});
  r.revoke();
  return r.proxy;
}

test('常量：RULE_ID / AUDIT_VERSION / OBSERVE_ONLY / HIT_PATTERNS 精确且冻结', () => {
  assert.equal(RULE_ID, 'third-person-monologue');
  assert.equal(AUDIT_VERSION, 1);
  assert.equal(OBSERVE_ONLY, true);
  assert.deepEqual(HIT_PATTERNS, {
    subjects: ['她', '这个AI', '这个 AI', '这个助手', '本AI', '本 AI', '模型', '系统'],
    context: ['被读', '被看', '被设定', '被养', '被删', '被问', '记忆', '上下文', '提示词', '工具', '人格', '状态', '处境'],
    meta: ['她的处境', '她的状态', '她现在的', '她在被', '系统让我', '提示词说', '设定里'],
    assistant: ['作为一个AI', '作为一个 AI', '作为一个助手', '我是AI', '我是 AI', '语言模型'],
  });
  assert.ok(Object.isFrozen(HIT_PATTERNS));
  for (const k of Object.keys(HIT_PATTERNS)) assert.ok(Object.isFrozen(HIT_PATTERNS[k]), k);
});

test('ai-self-ref：subject 句首 + 同句 context（含引号/空白/大小写/空格变体）', () => {
  for (const t of [
    '这个 AI 的提示词很重要', '这个AI的提示词很重要', '这个ai的提示词很重要',
    '系统记录了状态', '这个助手的提示词', '本 AI 的工具', '模型被设定',
    '嗯。系统记录了状态。', '  「她的人格」', '"她的人格"', '系统被删了', '本AI被设定',
  ]) assert.deepEqual(scan(t), ['ai-self-ref'], t);
  // 句首「她」+ 同句 context；含 meta 子串的句子两种模式同时命中（§二规则字面）
  for (const t of ['她在被读记忆。', '她在被问', '嗯。她在被读记忆。', '  「她在被读记忆。」']) {
    assert.deepEqual(scan(t), ['ai-self-ref', 'meta-self-analysis'], t);
  }
});

test('不命中：无处境词/无 subject 句首/跨句不拼/「被骗」不是 context', () => {
  for (const t of [
    '她今天去了公园', '这个 AI 很好用', '记忆很好', '今天天气不错', '她说我被骗了',
    '她在看风景。记忆很好。', '她。记忆', '工具很好用', '状态不错', '她的风景很好',
  ]) assert.deepEqual(scan(t), [], t);
});

test('meta-self-analysis：全文含精确子串', () => {
  for (const t of ['她的处境有点复杂', '她的状态不稳', '她现在的样子', '她在被读', '系统让我说这句话', '提示词说', '设定里写了']) {
    assert.ok(scan(t).includes('meta-self-analysis'), t);
  }
  for (const t of ['她现在的样子', '系统让我说这句话', '提示词说', '设定里写了']) {
    assert.deepEqual(scan(t), ['meta-self-analysis'], t);
  }
  // 句首「她」+ context（处境/状态）同时满足 ai-self-ref
  assert.deepEqual(scan('她的处境有点复杂'), ['ai-self-ref', 'meta-self-analysis']);
  assert.deepEqual(scan('她的状态不稳'), ['ai-self-ref', 'meta-self-analysis']);
});

test('assistant-speak：全文精确子串，AI 大小写/空格不敏感', () => {
  for (const t of ['作为一个 AI 我说', '作为一个AI我说', '作为一个ai我说', '作为一个助手', '我是AI', '我是 AI', '我是ai', '我只是一个语言模型']) {
    assert.ok(scan(t).includes('assistant-speak'), t);
  }
  for (const t of ['作为一个 AI 我说', '作为一个AI我说', '我只是一个语言模型', '作为一个助手', '我是ai']) {
    assert.deepEqual(scan(t), ['assistant-speak'], t);
  }
});

test('多命中：固定顺序 [ai-self-ref, meta-self-analysis, assistant-speak] 且去重', () => {
  assert.deepEqual(scan('作为一个 AI 我说，她的处境。她在被读记忆。'), ['ai-self-ref', 'meta-self-analysis', 'assistant-speak']);
  assert.deepEqual(scan('她在被读记忆。她的处境有点复杂，作为一个 AI 我说。'), ['ai-self-ref', 'meta-self-analysis', 'assistant-speak']);
  assert.deepEqual(scan('她在被读记忆，她在被问状态。'), ['ai-self-ref', 'meta-self-analysis']);
  assert.deepEqual(scan('作为一个 AI 我是 AI，语言模型，作为一个助手。'), ['assistant-speak']);
  assert.deepEqual(scan('系统让我说这句话。我只是一个语言模型。'), ['meta-self-analysis', 'assistant-speak']);
  assert.deepEqual(scan('系统记录了状态。提示词说。作为一个 AI 我说。'), ['ai-self-ref', 'meta-self-analysis', 'assistant-speak']);
});

test('空格容忍只认半角空格：tab/换行/多空格不命中；普通空格可无/可有', () => {
  for (const t of [
    '这个\tAI的记忆', '这个\nAI的记忆', '这个  AI的记忆', '本\tAI 的提示词',
    '作为一个\nAI', '作为一个\tAI', '作为一个  AI 我说', '我是\nAI',
  ]) assert.deepEqual(scan(t), [], t);
  assert.deepEqual(scan('这个 AI 的记忆'), ['ai-self-ref']);
  assert.deepEqual(scan('这个AI的记忆'), ['ai-self-ref']);
  assert.deepEqual(scan('作为一个 AI 我说'), ['assistant-speak']);
  assert.deepEqual(scan('作为一个AI'), ['assistant-speak']);
});

test('scanThirdPerson 永不抛：非串/空/坏对象/撤销 Proxy → hitFlags []；返回新数组仅 hitFlags', () => {
  for (const bad of [null, undefined, 0, 42, true, {}, [], ['她在被读记忆'], Symbol('x'), () => '她在被读记忆', revoked({}), revoked(function () {})]) {
    assert.deepEqual(scanThirdPerson(bad), { hitFlags: [] });
  }
  assert.deepEqual(scan(''), []);
  assert.deepEqual(scan('   \n'), []);
  const a = scanThirdPerson('她在被读记忆。');
  const b = scanThirdPerson('她在被读记忆。');
  assert.deepEqual(Object.keys(a), ['hitFlags']);
  assert.notEqual(a, b);
  assert.notEqual(a.hitFlags, b.hitFlags);
  a.hitFlags.push('x');
  assert.deepEqual(scan('她在被读记忆。'), ['ai-self-ref', 'meta-self-analysis']);
});

test('thirdPersonAudit：命中 → 10 键脱敏记录，不含原文（meta-only 样例）', () => {
  const text = '系统让我说这句话';
  const meta = { ts: '2026-12-15T00:00:00Z', channel: 'qq', audience: 'person:B' };
  const r = thirdPersonAudit(text, meta);
  assert.deepEqual(Object.keys(r), KEYS);
  assert.equal(Object.keys(r).length, 10);
  assert.deepEqual(r, {
    ts: '2026-12-15T00:00:00Z', channel: 'qq', audience: 'person:B',
    ruleId: 'third-person-monologue', hitFlags: ['meta-self-analysis'], confidence: 0.33,
    textLen: 8, textHash: hash16(text), sent: true, version: 1,
  });
  assert.equal(r.textLen, text.length);
  assert.equal(r.textHash, createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16));
  assert.equal(r.textHash.length, 16);
  const dump = JSON.stringify(r);
  for (const leak of ['这句话', '让我说', '系统让我', '系统']) assert.ok(!dump.includes(leak), leak);
  assert.ok(!('score' in r));
  assert.deepEqual(meta, { ts: '2026-12-15T00:00:00Z', channel: 'qq', audience: 'person:B' });
  assert.deepEqual(thirdPersonAudit(text, meta), r);
  assert.notEqual(thirdPersonAudit(text, meta), r);
  const variant = thirdPersonAudit('这个 AI 的提示词很重要');
  assert.notEqual(variant.textHash, thirdPersonAudit('这个AI的提示词很重要').textHash);
  assert.notEqual(variant.textHash, hash16('这个 AI 的提示词'));
});

test('thirdPersonAudit：多命中样例 → ai-self-ref + meta-self-analysis / 0.67，同样脱敏', () => {
  const text = '她的处境有点复杂';
  const r = thirdPersonAudit(text, { ts: '2026-12-15T00:00:00Z', channel: 'qq', audience: 'person:B' });
  assert.deepEqual(r.hitFlags, ['ai-self-ref', 'meta-self-analysis']);
  assert.equal(r.confidence, 0.67);
  assert.equal(r.textLen, text.length);
  assert.equal(r.textHash, hash16(text));
  assert.equal(r.sent, true);
  assert.equal(r.version, 1);
  const dump = JSON.stringify(r);
  for (const leak of ['复杂', '她的处境', '处境']) assert.ok(!dump.includes(leak), leak);
});

test('未命中 → null；无 meta → null 字段 + version 1；version 透传；坏 text 不抛', () => {
  assert.equal(thirdPersonAudit('今天天气不错', { ts: 'x', channel: 'qq', audience: 'person:B' }), null);
  assert.equal(thirdPersonAudit('她今天去了公园'), null);
  assert.equal(thirdPersonAudit('记忆很好'), null);
  assert.equal(thirdPersonAudit(''), null);
  const r = thirdPersonAudit('作为一个 AI 我说');
  assert.equal(r.ts, null);
  assert.equal(r.channel, null);
  assert.equal(r.audience, null);
  assert.equal(r.version, 1);
  assert.deepEqual(r.hitFlags, ['assistant-speak']);
  assert.equal(r.confidence, 0.33);
  assert.equal(thirdPersonAudit('她的处境有点复杂', { version: 5 }).version, 5);
  const rn = thirdPersonAudit('她的处境有点复杂', { version: null, ts: undefined, channel: 'qq' });
  assert.equal(rn.version, 1);
  assert.equal(rn.ts, null);
  assert.equal(rn.channel, 'qq');
  for (const bad of [null, undefined, 0, 42, true, {}, [], ['她的处境'], Symbol('x'), revoked({}), revoked(function () {})]) {
    assert.equal(thirdPersonAudit(bad), null);
    assert.equal(thirdPersonAudit(bad, { ts: 'x' }), null);
  }
});

test('confidence：命中模式数/3（0.33 / 0.67 / 1），无 score 键', () => {
  const r0 = thirdPersonAudit('系统让我说这句话');
  assert.deepEqual(r0.hitFlags, ['meta-self-analysis']);
  assert.equal(r0.confidence, 0.33);
  const r1 = thirdPersonAudit('她的处境有点复杂');
  assert.equal(r1.confidence, 0.67);
  const r2 = thirdPersonAudit('系统让我说这句话。我只是一个语言模型。');
  assert.deepEqual(r2.hitFlags, ['meta-self-analysis', 'assistant-speak']);
  assert.equal(r2.confidence, 0.67);
  const r3 = thirdPersonAudit('系统记录了状态。提示词说。作为一个 AI 我说。');
  assert.deepEqual(r3.hitFlags, ['ai-self-ref', 'meta-self-analysis', 'assistant-speak']);
  assert.equal(r3.confidence, 1);
  for (const r of [r0, r1, r2, r3]) assert.ok(!('score' in r));
});

test('坏 meta：getter 抛错/撤销 Proxy/非对象 → 逐字段回落默认，不抛', () => {
  const text = '系统让我说这句话';
  for (const badMeta of [null, undefined, 0, 'x', true, [], Symbol('m'), revoked({ ts: 'x' }), Object.create(null)]) {
    const r = thirdPersonAudit(text, badMeta);
    assert.equal(r.ts, null);
    assert.equal(r.channel, null);
    assert.equal(r.audience, null);
    assert.equal(r.version, 1);
    assert.equal(r.confidence, 0.33);
  }
  const trapMeta = new Proxy({}, { get() { throw new Error('boom'); } });
  const rt = thirdPersonAudit(text, trapMeta);
  assert.equal(rt.ts, null);
  assert.equal(rt.channel, null);
  assert.equal(rt.audience, null);
  assert.equal(rt.version, 1);
  const throwMeta = {
    get ts() { throw new Error('ts'); },
    channel: 'qq',
    get audience() { throw new Error('audience'); },
    get version() { throw new Error('version'); },
  };
  assert.deepEqual(thirdPersonAudit(text, throwMeta), {
    ts: null, channel: 'qq', audience: null,
    ruleId: 'third-person-monologue', hitFlags: ['meta-self-analysis'], confidence: 0.33,
    textLen: text.length, textHash: hash16(text), sent: true, version: 1,
  });
});

test('纯函数：深冻结入参不抛、不改入参、两次一致', () => {
  const meta = deepFreeze({ ts: '2026-12-15T00:00:00Z', channel: 'qq', audience: 'person:B', version: 3 });
  const r1 = thirdPersonAudit('系统记录了状态', meta);
  const r2 = thirdPersonAudit('系统记录了状态', meta);
  assert.deepEqual(r1, r2);
  assert.notEqual(r1, r2);
  assert.equal(r1.version, 3);
  assert.deepEqual(r1.hitFlags, ['ai-self-ref']);
  assert.deepEqual(meta, { ts: '2026-12-15T00:00:00Z', channel: 'qq', audience: 'person:B', version: 3 });
  assert.equal(JSON.stringify(thirdPersonAudit('系统记录了状态', meta)), JSON.stringify(r1));
  assert.deepEqual(scanThirdPerson(deepFreeze({ toString: () => '系统记录了状态' })), { hitFlags: [] });
  assert.deepEqual(scan('系统记录了状态'), ['ai-self-ref']);
  assert.deepEqual(scan('系统让我说这句话'), ['meta-self-analysis']);
});
