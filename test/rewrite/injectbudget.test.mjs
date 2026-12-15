import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../../src/injectbudget.js';
const {
  METER_VERSION: V, TRACE_CHANNELS: TC, BLOCK_CLASSES: BC, PRIORITY_ORDER: PO, GLOBAL_TOKEN_LIMIT: GL,
  TEXT_PER_ITEM_CHARS: TI, TEXT_PER_ROUND_CHARS: TR, IMAGE_PER_INJECTION: II, AUDIO_TOKEN_LIMIT: AL,
  EXTERNAL_SOFT_RATIO: ER, TRUNCATION_MARK: M, FAILURE_CODES: FC,
  estimateTokens: est, truncateText: cut, capabilityCheck: cap, traceEntry: trace, planBudget: plan,
} = B;
const a = (n, c = 'a') => c.repeat(n);
const mk = (id, cls, tokens, extra = {}) => ({ id, kind: 'video', ...(cls === undefined ? {} : { cls }), ...(tokens === undefined ? {} : { tokens }), ...extra });
const ids = (r) => r.kept.map((x) => x.id);
const freeze = (v) => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
const revoked = (v) => { const p = Proxy.revocable(v, {}); p.revoke(); return p.proxy; };
const sorted = (xs) => [...xs].sort();

test('常量冻结且取值与契约一致', () => {
  assert.equal(V, 1); assert.equal(PO, BC); assert.equal(ER, 0.4); assert.equal(M, '……〔中段省略，可下钻〕……');
  assert.deepEqual([...TC], ['text', 'image', 'video', 'audio', 'system']);
  assert.deepEqual([...BC], ['owner', 'system', 'own-request', 'memory', 'external']);
  assert.deepEqual([...FC], ['unopenable', 'not-the-content', 'empty', 'unreadable']);
  assert.deepEqual([GL, TI, TR, II, AL], [6000, 500, 1000, 1, 1500]);
  for (const arr of [TC, BC, FC]) { assert.ok(Object.isFrozen(arr)); assert.throws(() => arr.push('x'), TypeError); }
});

test('estimateTokens：CJK/全角标点计 1、其余每 4 计 1、空白不计、非串 0', () => {
  for (const [s, n] of [['', 0], ['你好', 2], ['abcd', 1], ['ab cd', 1], ['abcde', 2], ['你好abcd', 3],
    ['㐀', 1], ['，。！？', 4], ['a，', 2], ['a\u3000b', 1], ['😀😀😀😀', 1], ['   \n\t ', 0]]) assert.equal(est(s), n, s);
  for (const bad of [null, undefined, 3, {}, [], true]) assert.equal(est(bad), 0);
  for (const s of ['', '你好', 'mixed 中 abc !?', '😀𠀀', 'ＡＢ']) assert.ok(Number.isInteger(est(s)) && est(s) >= 0);
});

test('truncateText：按码点首 60%/尾其余+标记，≤limit，不改原串，坏 options 不抛', () => {
  assert.deepEqual(cut(123), { ok: false, text: '', truncated: false, originalChars: 0 });
  assert.deepEqual(cut(null), { ok: false, text: '', truncated: false, originalChars: 0 });
  const same = '你好'.repeat(100);
  assert.deepEqual(cut(same), { ok: true, text: same, truncated: false, originalChars: 200 });
  const r = cut(a(600), { limit: 500 });
  assert.deepEqual(r, { ok: true, text: a(291) + M + a(195), truncated: true, originalChars: 600 });
  assert.equal(Array.from(r.text).length, 500);
  for (const bad of [0, -1, 1.5, '500', NaN, null]) assert.equal(cut(a(600), { limit: bad }).text, r.text);
  assert.equal(cut(a(600), { limit: 3 }).text, Array.from(M).slice(0, 3).join(''));
  const emo = cut('😀'.repeat(600), { limit: 500 });
  assert.equal(emo.text, '😀'.repeat(291) + M + '😀'.repeat(195));
  assert.equal(cut(a(600), { limit: 10, marker: '|' }).text, a(5) + '|' + a(4));
  const opts = { get limit() { throw new Error('boom'); } };
  assert.equal(cut(a(600), opts).text.length, 500);
  assert.equal(cut(a(600), null).truncated, true);
  assert.equal(cut(a(600), revoked({ limit: 1 })).truncated, true);
});

test('capabilityCheck 区分没有能力与这次失败；traceEntry 六字段/四类失败码/不含原文', () => {
  assert.deepEqual(cap('image', { supported: false, available: true }), { ok: false, reason: 'no-capability' });
  assert.deepEqual(cap('image', { supported: false, available: false }), { ok: false, reason: 'no-capability' });
  assert.deepEqual(cap('image', { supported: true, available: false }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(cap('image', { supported: true }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(cap('image', { supported: true, available: true }), { ok: true, reason: null });
  assert.deepEqual(cap('text', { supported: 'true', available: true }), { ok: false, reason: 'no-capability' });
  for (const bad of [null, undefined, [], 'x', 1, true, Object.create({})]) assert.deepEqual(cap('text', bad), { ok: false, reason: 'bad-input' });
  assert.deepEqual(cap('text', { get supported() { throw new Error('x'); } }), { ok: false, reason: 'bad-input' });
  assert.deepEqual(cap('text', { supported: true, get available() { throw new Error('x'); } }), { ok: false, reason: 'bad-input' });
  assert.deepEqual(cap('text', revoked({ supported: true })), { ok: false, reason: 'bad-input' });
  const ok = trace({ step: 'fetch', channel: 'text', source: 'web', route: 'http', ms: 12, failure: null, text: '原文', token: 'secret' });
  assert.deepEqual(ok, { step: 'fetch', channel: 'text', source: 'web', route: 'http', ms: 12, failure: null });
  assert.ok(!JSON.stringify(ok).includes('原文') && !JSON.stringify(ok).includes('secret'));
  for (const f of FC) assert.equal(trace({ step: 's', channel: 'audio', source: 'x', route: null, ms: 0, failure: f }).failure, f);
  assert.equal(trace({ step: 's', channel: 'text', source: 'x', route: null, ms: null, failure: 'boom' }).failure, null);
  assert.equal(trace({ step: 's', channel: 'text', source: 'x', route: null, ms: null, failure: 3 }).failure, null);
  assert.deepEqual(trace({ step: 's', channel: 'video', source: 'x', route: null, ms: null }), { step: 's', channel: 'video', source: 'x', route: null, ms: null, failure: null });
  for (const bad of [null, 'x', [], { step: '', channel: 'text', source: 'x', route: null, ms: null },
    { step: 's', channel: 'text', source: 'x', route: null }, { step: 's', channel: 'text', source: 'x', ms: null },
    { step: 's', channel: 'bogus', source: 'x', route: null, ms: null }, { step: 's', channel: 'text', source: ' ', route: null, ms: null },
    { step: 5, channel: 'text', source: 'x', route: null, ms: null }, { step: 's', channel: 'text', source: 'x', route: 5, ms: null },
    { step: 's', channel: 'text', source: 'x', route: null, ms: -1 }, { step: 's', channel: 'text', source: 'x', route: null, ms: Infinity },
    { step: 's', channel: 'text', source: 'x', route: null, ms: NaN }]) assert.equal(trace(bad), null);
  assert.equal(trace({ get step() { throw new Error('x'); } }), null);
  assert.equal(trace(revoked({ step: 's' })), null);
});

test('planBudget：坏输入 fail-closed、无效块跳过、缺 cls 按 external、tokens 取法、抛错 getter 跳过', () => {
  for (const bad of [null, undefined, {}, 'x', 3, revoked([])]) assert.deepEqual(plan(bad), { ok: false, kept: null, dropped: null, report: null });
  const arrProxy = new Proxy([], { get(t, k) { if (k === 'length') throw new Error('x'); return t[k]; } });
  assert.equal(plan(arrProxy).ok, false);
  const empty = plan([]);
  assert.deepEqual([empty.ok, empty.kept, empty.dropped, empty.report.meterVersion, empty.report.dynamic_token_count, empty.report.external_token_count, empty.report.external_ratio, empty.report.over_global],
    [true, [], [], 1, 0, 0, 0, false]);
  assert.deepEqual(empty.report.by_channel, { text: 0, image: 0, video: 0, audio: 0, system: 0 });
  assert.deepEqual(empty.report.by_class, { owner: 0, system: 0, 'own-request': 0, memory: 0, external: 0 });
  const r = plan([null, 7, 'x', [], {}, { id: '', kind: 'video' }, { id: 'x', kind: 'bogus' }, { id: 'x', kind: 'video', cls: 'nope' },
    { id: 'e', kind: 'video', cls: null }, mk('v', 'owner', 7), mk('v2', 'system', -1, { text: '你好' }),
    mk('v3', undefined, '9', { text: 'abcd' }), mk('v4', 'memory', Infinity, { text: null })]);
  assert.deepEqual(ids(r), ['v', 'v2', 'v3', 'v4']);
  assert.deepEqual(r.kept.map((x) => x.tokens), [7, 2, 1, 0]);
  assert.deepEqual([r.report.by_class.external, r.report.by_channel.video, r.dropped], [1, 10, []]);
  const FAIL = { ok: false, kept: null, dropped: null, report: null };
  const throwing = Object.defineProperty({ id: 't', kind: 'video' }, 'text', { get() { throw new Error('x'); }, enumerable: true });
  assert.deepEqual(plan([throwing]), FAIL);
  const arr = [mk('a', 'owner', 1)];
  Object.defineProperty(arr, 0, { get() { throw new Error('x'); }, enumerable: true });
  assert.deepEqual(plan(arr), FAIL);
  assert.deepEqual(plan(new Proxy([], { get(t, k) { if (k === 'length') throw new Error('x'); return t[k]; } })), FAIL);
  const sparse = [mk('s1', 'owner', 1)];
  sparse[3] = mk('s2', 'owner', 2);
  assert.deepEqual(ids(plan(sparse)), ['s1', 's2']);
  assert.deepEqual(plan(['a', 'b'].map((id) => mk(id, 'owner', Number.MAX_VALUE))), FAIL);
  const big = plan([mk('big', 'owner', Number.MAX_SAFE_INTEGER)]);
  assert.deepEqual([big.ok, big.report.dynamic_token_count, big.report.by_channel.video, big.report.by_class.owner, big.report.over_global],
    [true, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, true]);
});

test('text：单条截 500、一轮截/丢 1000，截断后 tokens 按最终文本重估，不改入参', () => {
  const long = { id: 'o', kind: 'text', cls: 'owner', text: a(600) };
  const before = JSON.stringify(long);
  const k = plan([long]).kept[0];
  assert.deepEqual([Array.from(k.text).length, k.text === a(291) + M + a(195), k.tokens, est(k.text), est(a(500))], [500, true, est(k.text), 133, 125]);
  assert.deepEqual(plan([long]).report.truncated, ['o']);
  assert.equal(JSON.stringify(long), before); assert.equal('tokens' in long, false);
  const r2 = plan([mk('t1', 'owner', undefined, { kind: 'text', text: a(400) }), mk('t2', 'memory', undefined, { kind: 'text', text: a(400) }),
    mk('t3', 'external', undefined, { kind: 'text', text: a(400) })]);
  assert.deepEqual(ids(r2), ['t1', 't2', 't3']);
  assert.equal(r2.kept[2].text, a(111) + M + a(75));
  assert.equal(r2.kept[2].tokens, est(r2.kept[2].text));
  assert.deepEqual(r2.report.truncated, ['t3']);
  assert.equal(r2.report.by_channel.text, 100 + 100 + 58);
  const r3 = plan([mk('a1', 'owner', undefined, { kind: 'text', text: a(600) }), mk('a2', 'system', undefined, { kind: 'text', text: a(600) }),
    mk('a3', 'memory', undefined, { kind: 'text', text: a(100) })]);
  assert.deepEqual(ids(r3), ['a1', 'a2']);
  assert.deepEqual(r3.dropped, [{ id: 'a3', why: 'text-per-round' }]);
  assert.deepEqual(r3.report.truncated, ['a1', 'a2']);
  assert.equal(r3.report.dynamic_token_count, 266);
});

test('image 只留最高优先级第一张；audio >1500 摘要+下钻，1500/500 原样', () => {
  const r = plan([mk('e1', 'external', 5, { kind: 'image' }), mk('o1', 'owner', 5, { kind: 'image' }), mk('o2', 'owner', 5, { kind: 'image' })]);
  assert.deepEqual(ids(r), ['o1']);
  assert.deepEqual(r.dropped, [{ id: 'o2', why: 'image-over' }, { id: 'e1', why: 'image-over' }]);
  assert.deepEqual([r.report.by_class.owner, r.report.external_token_count], [5, 0]);
  const r2 = plan([mk('a1', 'external', 2000, { kind: 'audio', text: a(300) }), mk('a2', 'owner', 500, { kind: 'audio', text: '短' }),
    mk('a3', 'memory', 1501, { kind: 'audio' }), mk('a4', 'own-request', 1500, { kind: 'audio', text: '正好' })]);
  assert.deepEqual(ids(r2), ['a1', 'a2', 'a3', 'a4']);
  const get = (id) => r2.kept.find((x) => x.id === id);
  const a1 = get('a1');
  assert.deepEqual([a1.summary, a1.drillRef, a1.tokens, Array.from(a1.text).length, a1.text.includes(M)], [true, 'a1', 300, 200, true]);
  assert.deepEqual([get('a2').summary, get('a2').text, get('a2').tokens, get('a3').summary, get('a3').drillRef, get('a3').text, get('a3').tokens, get('a4').summary, get('a4').tokens],
    [undefined, '短', 500, true, 'a3', '', 300, undefined, 1500]);
  assert.deepEqual(sorted(r2.report.audio_summarized), ['a1', 'a3']);
  assert.deepEqual(sorted(r2.report.truncated), ['a1', 'a3']);
  assert.equal(r2.report.by_class.external, 300);
});

test('外部 40% 软上限：从外部末尾整块裁、带 drillRef，内部类不动；≤40% 不动', () => {
  const r = plan([mk('e1', 'external', 100), mk('e2', 'external', 100), mk('e3', 'external', 100), mk('e4', 'external', 100),
    mk('m', 'memory', 100), mk('o', 'owner', 100), mk('s', 'system', 50), mk('r', 'own-request', 50)]);
  assert.deepEqual(ids(r), ['e1', 'e2', 'm', 'o', 's', 'r']);
  assert.deepEqual(r.report.external_trimmed, ['e4', 'e3']);
  assert.deepEqual(r.dropped, [{ id: 'e4', why: 'external-soft-cap', drillRef: 'e4' }, { id: 'e3', why: 'external-soft-cap', drillRef: 'e3' }]);
  assert.deepEqual([r.report.external_token_count, r.report.dynamic_token_count, r.report.external_ratio, r.report.over_global], [200, 500, 0.4, false]);
  assert.deepEqual(r.report.by_class, { owner: 100, system: 50, 'own-request': 50, memory: 100, external: 200 });
  assert.deepEqual(plan([mk('o2', 'owner', 300), mk('e5', 'external', 200)]).dropped, []);
  const r3 = plan([mk('x', 'external', 10)]);
  assert.deepEqual(ids(r3), []);
  assert.equal(r3.report.external_ratio, 0);
  assert.deepEqual(r3.dropped, [{ id: 'x', why: 'external-soft-cap', drillRef: 'x' }]);
});

test('全局 6000：external → memory → own-request 冲末尾丢；owner/system 永不丢；超了标 over_global', () => {
  const r = plan([mk('o1', 'owner', 2000), mk('s1', 'system', 1500), mk('r1', 'own-request', 1000), mk('r2', 'own-request', 1000), mk('m1', 'memory', 1000), mk('m2', 'memory', 1000)]);
  assert.deepEqual(ids(r), ['o1', 's1', 'r1', 'r2']);
  assert.deepEqual(r.dropped, [{ id: 'm2', why: 'global-cap' }, { id: 'm1', why: 'global-cap' }]);
  assert.deepEqual([r.report.dynamic_token_count, r.report.over_global], [5500, false]);
  const alone = plan([mk('o', 'owner', 7000)]);
  assert.deepEqual([ids(alone), alone.report.over_global, alone.report.dynamic_token_count], [['o'], true, 7000]);
  const ov = plan([mk('o2', 'owner', 4000), mk('s2', 'system', 3000), mk('m3', 'memory', 500)]);
  assert.deepEqual([ids(ov), ov.report.over_global], [['o2', 's2'], true]);
  assert.deepEqual(ov.dropped, [{ id: 'm3', why: 'global-cap' }]);
  const ex = plan([mk('o3', 'owner', 5000), mk('e', 'external', 3000)]);
  assert.deepEqual([ex.report.external_trimmed, ids(ex), ex.report.over_global], [[], ['o3'], false]);
  assert.deepEqual(ex.dropped, [{ id: 'e', why: 'global-cap' }]);
  const mix = plan([mk('e6', 'external', 100), mk('m4', 'memory', 200), mk('r3', 'own-request', 300), mk('o4', 'owner', 6000)]);
  assert.deepEqual(mix.dropped.map((d) => d.why), ['global-cap', 'global-cap', 'global-cap']);
  assert.deepEqual(ids(mix), ['o4']);
});

test('report 字段齐、无原文无 score；深冻结不抛；两次一致；kept 保原序且为新对象', () => {
  const input = freeze([mk('e', 'external', 20, { text: '外部原文秘密' }), mk('o', 'owner', 40, { text: '主人原文秘密' }),
    mk('m', 'memory', undefined, { kind: 'text', text: '记忆' })]);
  const snapshot = JSON.parse(JSON.stringify(input));
  const r1 = plan(input), r2 = plan(input);
  assert.deepEqual(r1, r2); assert.deepEqual(input, snapshot);
  const rep = r1.report;
  assert.deepEqual(Object.keys(rep).sort(), sorted(['audio_summarized', 'by_channel', 'by_class', 'dropped', 'dynamic_token_count',
    'external_ratio', 'external_token_count', 'external_trimmed', 'meterVersion', 'over_global', 'truncated']));
  assert.deepEqual([rep.meterVersion, rep.dynamic_token_count, rep.external_token_count, rep.external_ratio, rep.over_global], [1, 62, 20, 20 / 62, false]);
  assert.equal(rep.dynamic_token_count, r1.kept.reduce((s, x) => s + x.tokens, 0));
  assert.deepEqual(rep.by_channel, { text: 2, image: 0, video: 60, audio: 0, system: 0 });
  assert.deepEqual(rep.by_class, { owner: 40, system: 0, 'own-request': 0, memory: 2, external: 20 });
  assert.deepEqual([rep.truncated, rep.dropped, rep.external_trimmed, rep.audio_summarized], [[], [], [], []]);
  assert.deepEqual([('score' in rep), ('score' in r1)], [false, false]);
  assert.ok(!JSON.stringify(rep).includes('秘密') && !JSON.stringify(rep).includes('记忆'));
  assert.deepEqual(ids(r1), ['e', 'o', 'm']);
  assert.notEqual(r1.kept[0], input[0]);
  assert.notEqual(r1.dropped, rep.dropped);
});
