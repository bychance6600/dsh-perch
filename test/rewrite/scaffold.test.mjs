import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAILURE_TEXTS, pickFailureText, scrubScaffold, toPublicIntake, toPublicOutgate,
} from '../../src/scaffold.js';
const revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const KEYS = ['publicText', 'reasonCode', 'verdict'];
test('FAILURE_TEXTS：冻结、3 条、含「这段内容缺失」', () => {
  assert.ok(Object.isFrozen(FAILURE_TEXTS));
  assert.equal(FAILURE_TEXTS.length, 3);
  assert.deepEqual([...FAILURE_TEXTS], ['这段内容缺失', '刚才那段没读上来', '这段没收到']);
});
test('pickFailureText：rng 分流、clamp、非函数/坏函数都不抛', () => {
  assert.equal(pickFailureText(() => 0), '这段内容缺失');
  assert.equal(pickFailureText(() => 0.5), '刚才那段没读上来');
  assert.equal(pickFailureText(() => 0.99), '这段没收到');
  assert.equal(pickFailureText(() => -1), '这段内容缺失');
  assert.equal(pickFailureText(() => 2), '这段没收到');
  assert.equal(pickFailureText(() => Infinity), '这段没收到');
  assert.equal(pickFailureText(() => -Infinity), '这段内容缺失');
  assert.equal(pickFailureText(() => NaN), '这段内容缺失');
  assert.equal(pickFailureText(() => '0.5'), '这段内容缺失');
  assert.equal(pickFailureText(() => { throw new Error('boom'); }), '这段内容缺失');
  let calls = 0;
  pickFailureText(() => { calls += 1; return 0.4; });
  assert.equal(calls, 1);
  for (const bad of [42, null, undefined, {}]) {
    assert.ok(FAILURE_TEXTS.includes(pickFailureText(bad)));
  }
});
test('scrubScaffold：DSML 围栏块与 pipe 兜底块整块剥', () => {
  const a = scrubScaffold('<｜DSML｜function_calls>{"name":"read"}</｜DSML｜function_calls>\n你好');
  assert.equal(a.action, 'strip');
  assert.equal(a.text, '你好');
  assert.ok(a.removed.includes('dsml'));
  const b = scrubScaffold('<|a|>x<|b|>\n正文');
  assert.equal(b.action, 'strip');
  assert.equal(b.text, '正文');
  assert.ok(b.removed.includes('dsml'));
  const c = scrubScaffold('<｜DSML｜function_calls>{"name":"read"}</｜DSML｜function_calls>');
  assert.equal(c.action, 'block');
  assert.equal(c.text, '');
});
test('scrubScaffold：工具汇报口吻行剥与整段剥', () => {
  const a = scrubScaffold('调用：search_recall → 3 条\n你好');
  assert.equal(a.action, 'strip');
  assert.equal(a.text, '你好');
  assert.ok(a.removed.includes('tool-report'));
  const b = scrubScaffold('工具：已读\n正文');
  assert.equal(b.action, 'strip');
  assert.equal(b.text, '正文');
  assert.ok(b.removed.includes('tool-report'));
  const c = scrubScaffold('我调用了 search_recall 工具，返回 3 条结果。\n\n你好');
  assert.equal(c.action, 'strip');
  assert.equal(c.text, '你好');
  assert.ok(c.removed.includes('tool-report'));
  const d = scrubScaffold('Tool Result: ok\n正文');
  assert.equal(d.text, '正文');
  assert.ok(d.removed.includes('tool-report'));
});
test('scrubScaffold：纯括号整条拦、混合括号只留正文', () => {
  const a = scrubScaffold('（他好像在试探我）');
  assert.equal(a.action, 'block');
  assert.equal(a.text, '');
  assert.deepEqual(a.removed, ['bracket-only']);
  const b = scrubScaffold('嗯。（他好像在试探我）');
  assert.equal(b.action, 'strip');
  assert.equal(b.text, '嗯。');
  assert.deepEqual(b.removed, ['bracket']);
  const c = scrubScaffold('（旁白）');
  assert.equal(c.action, 'block');
  assert.equal(c.text, '');
});
test('scrubScaffold：空/非字符串失败关闭，归一化去零宽控制符', () => {
  for (const bad of ['', '  \n\t ', null, undefined, 123, {}, []]) {
    const r = scrubScaffold(bad);
    assert.equal(r.action, 'block');
    assert.equal(r.text, '');
    assert.deepEqual(r.removed, []);
  }
  const n = scrubScaffold('你\u200B好\x07');
  assert.equal(n.action, 'pass');
  assert.equal(n.text, '你好');
  assert.deepEqual(n.removed, []);
});
test('scrubScaffold：不误伤引用与正文工具名；幂等', () => {
  const q = scrubScaffold('「他说今天来」');
  assert.equal(q.action, 'pass');
  assert.equal(q.text, '「他说今天来」');
  assert.deepEqual(q.removed, []);
  const t = scrubScaffold('今天我在正文里提到 search_recall 这个工具名');
  assert.equal(t.action, 'pass');
  assert.equal(t.text, '今天我在正文里提到 search_recall 这个工具名');
  assert.deepEqual(t.removed, []);
  for (const input of [
    '调用：search_recall → 3 条\n你好',
    '嗯。（他好像在试探我）',
    '<|a|>x<|b|>\n正文',
  ]) {
    const first = scrubScaffold(input);
    assert.equal(first.action, 'strip');
    const second = scrubScaffold(first.text);
    assert.equal(second.action, 'pass');
    assert.equal(second.text, first.text);
    assert.deepEqual(second.removed, []);
  }
  const blocked = scrubScaffold('（他好像在试探我）');
  assert.equal(scrubScaffold(blocked.text).action, 'block');
});
test('scrubScaffold：代码块/行内代码/「…」引用受保护不误伤', () => {
  const fence = '```';
  const code = `${fence}\nconst a = (1+2);\n${fence}`;
  const r = scrubScaffold(code);
  assert.equal(r.action, 'pass');
  assert.equal(r.text, code);
  assert.deepEqual(r.removed, []);
  const tilde = '~~~\nconst b = (3+4);\n~~~';
  assert.equal(scrubScaffold(tilde).text, tilde);
  assert.equal(scrubScaffold('用 `搜索(1+2)` 查一下').action, 'pass');
  assert.equal(scrubScaffold('用 `搜索(1+2)` 查一下').text, '用 `搜索(1+2)` 查一下');
  const q = scrubScaffold('「示例(1+2)」');
  assert.equal(q.action, 'pass');
  assert.equal(q.text, '「示例(1+2)」');
  const mixed = scrubScaffold('调用：search_recall → 3 条\n看这段：\n```\nconst a = (1+2);\n```');
  assert.equal(mixed.action, 'strip');
  assert.equal(mixed.text, `看这段:\n${code}`);
  assert.ok(mixed.removed.includes('tool-report'));
  const inside = scrubScaffold('```\n调用：x\n(旁白)\n```');
  assert.equal(inside.action, 'pass');
  assert.equal(inside.text, '```\n调用：x\n(旁白)\n```');
});
test('scrubScaffold：嵌套括号/括号+工具行循环剥到稳定，纯括号嵌套 block', () => {
  const a = scrubScaffold('正文((旁白))');
  assert.equal(a.action, 'strip');
  assert.equal(a.text, '正文');
  const b = scrubScaffold(a.text);
  assert.equal(b.text, a.text);
  assert.deepEqual(b.removed, []);
  for (const s of ['ok (outer (inner) outer)', '(aside) Tool Result: ok\nhello']) {
    const first = scrubScaffold(s);
    const second = scrubScaffold(first.text);
    assert.equal(second.text, first.text);
    assert.deepEqual(second.removed, []);
  }
  assert.equal(scrubScaffold('(aside) Tool Result: ok\nhello').text, 'hello');
  for (const nested of ['((旁白))', '（旁白（内））']) {
    const r = scrubScaffold(nested);
    assert.equal(r.action, 'block');
    assert.equal(r.text, '');
  }
});
test('toPublicIntake：drop 出池文案、pass 出正文、reasonCode 只旁路', () => {
  const rng = () => 0;
  const d = toPublicIntake({ decision: 'drop', reason: 'reshape', text: '原文不能出现' }, { rng });
  assert.deepEqual(d, { verdict: 'drop', publicText: '这段内容缺失', reasonCode: 'reshape' });
  assert.equal(d.publicText.includes('原文'), false);
  assert.equal(d.publicText.includes('reshape'), false);
  assert.equal(d.publicText.includes('N'), false);
  const p = toPublicIntake({ decision: 'pass', reason: null, text: '你好' }, { rng });
  assert.deepEqual(p, { verdict: 'pass', publicText: '你好', reasonCode: null });
  const noText = toPublicIntake({ decision: 'pass', reason: null }, { rng });
  assert.equal(noText.publicText, '');
  const bad = toPublicIntake({ decision: 'weird', reason: 'x', text: '原文' }, { rng });
  assert.equal(bad.verdict, 'drop');
  assert.equal(bad.publicText, '这段内容缺失');
  assert.equal(bad.reasonCode, 'x');
  assert.deepEqual(Object.keys(d).sort(), KEYS);
  assert.equal('score' in d, false);
});
test('toPublicIntake：坏 result/坏 options/撤销 Proxy 都不抛，不改入参', () => {
  const rng = () => 0.5;
  for (const bad of [null, undefined, 7, 'x', {}, []]) {
    const r = toPublicIntake(bad, { rng });
    assert.equal(r.verdict, 'drop');
    assert.equal(r.publicText, '刚才那段没读上来');
    assert.equal(r.reasonCode, null);
  }
  const throwing = { get decision() { throw new Error('x'); } };
  assert.equal(toPublicIntake(throwing, { rng }).verdict, 'drop');
  assert.equal(toPublicIntake({ decision: 'drop' }, revoked()).verdict, 'drop');
  assert.equal(toPublicIntake(revoked(), { rng }).verdict, 'drop');
  assert.equal(toPublicIntake({ decision: 'drop' }, null).verdict, 'drop');
  const frozen = Object.freeze({ decision: 'drop', reason: 'reshape', text: '' });
  const a = toPublicIntake(frozen, { rng });
  const b = toPublicIntake(frozen, { rng });
  assert.deepEqual(a, b);
  assert.deepEqual(frozen, { decision: 'drop', reason: 'reshape', text: '' });
});
test('toPublicOutgate：block 出池文案、downgrade/pass 出正文、reasonCode 取首个字符串', () => {
  const rng = () => 0.9;
  const b = toPublicOutgate({ action: 'block', reasons: ['api-key'], text: 'sk-abcdef' }, { rng });
  assert.deepEqual(b, { verdict: 'block', publicText: '这段没收到', reasonCode: 'api-key' });
  assert.equal(b.publicText.includes('sk-'), false);
  assert.equal(b.publicText.includes('api-key'), false);
  const dg = toPublicOutgate({ action: 'downgrade', reasons: ['abs-path'], text: '正文' }, { rng });
  assert.deepEqual(dg, { verdict: 'downgrade', publicText: '正文', reasonCode: 'abs-path' });
  const p = toPublicOutgate({ action: 'pass', reasons: [], text: '正文' }, { rng });
  assert.deepEqual(p, { verdict: 'pass', publicText: '正文', reasonCode: null });
  const sparse = [, 'second'];
  const s = toPublicOutgate({ action: 'pass', reasons: sparse, text: 't' }, { rng });
  assert.equal(s.reasonCode, 'second');
  const weird = toPublicOutgate({ action: 'oops', reasons: ['r'], text: '原文' }, { rng });
  assert.equal(weird.verdict, 'block');
  assert.equal(weird.publicText, '这段没收到');
  assert.equal(weird.reasonCode, 'r');
  assert.equal('score' in b, false);
  assert.deepEqual(Object.keys(b).sort(), KEYS);
});
test('toPublicOutgate：坏 result/坏 options/撤销 Proxy/抛错 getter 都不抛，不改入参', () => {
  const rng = () => 0.9;
  for (const bad of [null, undefined, 7, 'x', {}, []]) {
    const r = toPublicOutgate(bad, { rng });
    assert.equal(r.verdict, 'block');
    assert.equal(r.publicText, '这段没收到');
    assert.equal(r.reasonCode, null);
  }
  const throwing = { get action() { throw new Error('x'); } };
  assert.equal(toPublicOutgate(throwing, { rng }).verdict, 'block');
  assert.equal(toPublicOutgate({ action: 'block', get reasons() { throw new Error('x'); } }, { rng }).reasonCode, null);
  assert.equal(toPublicOutgate({ action: 'downgrade', text: 't', reasons: revoked() }, { rng }).verdict, 'downgrade');
  assert.equal(toPublicOutgate({ action: 'block' }, revoked()).verdict, 'block');
  assert.equal(toPublicOutgate(revoked(), { rng }).verdict, 'block');
  const frozen = Object.freeze({ action: 'block', reasons: Object.freeze(['api-key']), text: 'x' });
  const a = toPublicOutgate(frozen, { rng });
  const b = toPublicOutgate(frozen, { rng });
  assert.deepEqual(a, b);
  assert.deepEqual(frozen, { action: 'block', reasons: ['api-key'], text: 'x' });
});
