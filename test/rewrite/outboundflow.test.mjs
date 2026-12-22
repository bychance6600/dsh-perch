import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareOutbound, OUTBOUND_STEPS, THIRD_PERSON_OBSERVE_ONLY, OUTBOUND_REFUSAL_BY,
} from '../../src/outboundflow.js';
import { SOFT_REFUSAL } from '../../src/outgate.js';
import { CROSS_REFUSAL } from '../../src/crossaudience.js';
import { KNOWN_UNCERTAIN_PREFIX } from '../../src/outputcheck.js';

const STEPS = ['outgate', 'echo', 'thirdPersonObserve', 'crossAudience', 'outputCheck', 'adapter'];
const EVENTS = [{ id: 'e1', seq: 1 }, { id: 'e2', seq: 2 }];
const PRIVATE = { scene: 'private', peerId: '100' };
const T = (text) => ({ type: 'text', data: { text } });
const base = (over = {}) => ({ text: '今天天气不错', events: EVENTS, refs: ['e1'], target: PRIVATE, ...over });
const BAD = (reason) => ({ ok: false, reason, text: null, adapter: null, report: null });

function deepFreeze(v) {
  if (v !== null && typeof v === 'object') {
    for (const key of Object.keys(v)) deepFreeze(v[key]);
    Object.freeze(v);
  }
  return v;
}
function revokedProxy(target) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
function boom(baseObj, key) {
  const o = { ...baseObj };
  Object.defineProperty(o, key, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
}

test('冻结常量：OUTBOUND_STEPS / THIRD_PERSON_OBSERVE_ONLY / OUTBOUND_REFUSAL_BY', () => {
  assert.deepEqual(OUTBOUND_STEPS, STEPS);
  assert.equal(Object.isFrozen(OUTBOUND_STEPS), true);
  assert.equal(THIRD_PERSON_OBSERVE_ONLY, true);
  assert.deepEqual(OUTBOUND_REFUSAL_BY, ['outgate', 'cross-audience']);
  assert.equal(Object.isFrozen(OUTBOUND_REFUSAL_BY), true);
});

test('正常 pass：原文直通、adapter 出 action/params、report 全字段、无 score', () => {
  const out = prepareOutbound(base());
  assert.equal(out.ok, true);
  assert.equal(out.text, '今天天气不错');
  assert.deepEqual(out.adapter, {
    ok: true, action: 'send_private_msg',
    params: { user_id: '100', message: [T('今天天气不错')] },
  });
  assert.deepEqual(out.report.outgate, { action: 'pass', reasons: [] });
  assert.equal(out.report.echo, null);
  assert.deepEqual(out.report.thirdPerson, { hitFlags: [], audit: null });
  assert.deepEqual(out.report.crossAudience, { hit: false, action: 'skipped', reasonCode: null });
  assert.deepEqual(out.report.outputCheck, { uncertain: false, missingRefs: [] });
  assert.equal(out.report.blockedBy, null);
  assert.deepEqual(out.report.stepsUsed, STEPS);
  assert.deepEqual(Object.keys(out.report), [
    'outgate', 'echo', 'thirdPerson', 'crossAudience', 'outputCheck', 'blockedBy', 'stepsUsed',
  ]);
  assert.ok(!('score' in out) && !('score' in out.report) && !JSON.stringify(out).includes('"score"'));
  const g = prepareOutbound(base({ target: { scene: 'group', peerId: 42 } }));
  assert.equal(g.ok, true);
  assert.deepEqual(g.adapter, {
    ok: true, action: 'send_group_msg',
    params: { group_id: '42', message: [T('今天天气不错')] },
  });
  assert.notEqual(out.report.stepsUsed, g.report.stepsUsed);
  out.report.stepsUsed.push('x');
  assert.deepEqual(OUTBOUND_STEPS, STEPS);
});

test('outgate：downgrade 替换后继续；硬禁 block → SOFT_REFUSAL、跳过 echo/outputCheck、blockedBy=outgate', () => {
  const down = prepareOutbound(base({ text: '看 C:\\Users\\me\\notes.txt' }));
  assert.equal(down.ok, true);
  assert.equal(down.text, '看 本地的路径');
  assert.deepEqual(down.report.outgate, { action: 'downgrade', reasons: ['abs-path'] });
  assert.equal(down.adapter.params.message[0].data.text, '看 本地的路径');
  assert.equal(down.report.blockedBy, null);
  assert.deepEqual(down.report.outputCheck, { uncertain: false, missingRefs: [] });

  const echo = { fragments: ['规则片段甲乙丙'], used: 0, budget: 100 };
  const out = prepareOutbound(base({ text: '电话 13800138000', echo }));
  assert.equal(out.ok, true);
  assert.equal(out.text, SOFT_REFUSAL);
  assert.deepEqual(out.report.outgate, { action: 'block', reasons: ['phone'] });
  assert.equal(out.report.blockedBy, 'outgate');
  assert.equal(out.report.echo, null);
  assert.equal(out.report.outputCheck, null);
  assert.equal(out.report.crossAudience.action, 'skipped');
  assert.equal(out.adapter.params.message[0].data.text, SOFT_REFUSAL);
  assert.ok(!JSON.stringify(out).includes('13800138000'));
});

test('thirdPerson 只观测：命中不改 text、不拦，audit 脱敏不含原文', () => {
  const text = '系统让我说这句话';
  const meta = { ts: '2026-12-15T00:00:00Z', channel: 'qq', audience: 'person:B' };
  const out = prepareOutbound(base({ text, thirdPersonMeta: meta }));
  assert.equal(out.ok, true);
  assert.equal(out.text, text);
  assert.equal(out.adapter.params.message[0].data.text, text);
  assert.deepEqual(out.report.thirdPerson.hitFlags, ['meta-self-analysis']);
  const audit = out.report.thirdPerson.audit;
  assert.ok(audit && typeof audit === 'object');
  assert.equal(audit.ruleId, 'third-person-monologue');
  assert.deepEqual(audit.hitFlags, ['meta-self-analysis']);
  assert.equal(audit.sent, true);
  assert.equal(audit.ts, '2026-12-15T00:00:00Z');
  assert.equal(typeof audit.textHash, 'string');
  assert.ok(!JSON.stringify(audit).includes(text));
  assert.equal(out.report.blockedBy, null);
  const noMeta = prepareOutbound(base({ text }));
  assert.ok(noMeta.report.thirdPerson.audit && noMeta.report.thirdPerson.audit.ts === null);
  const multi = prepareOutbound(base({ text: '她在被读记忆。她的处境有点复杂，作为一个 AI 我说。' }));
  assert.deepEqual(multi.report.thirdPerson.hitFlags, ['ai-self-ref', 'meta-self-analysis', 'assistant-speak']);
  assert.equal(multi.text, '她在被读记忆。她的处境有点复杂，作为一个 AI 我说。');
});

test('outputCheck：无有效 refs → uncertain true 加「（我不确定）」不删原文；缺 ref 逐个报', () => {
  const out = prepareOutbound(base({ refs: [] }));
  assert.equal(out.ok, true);
  assert.equal(out.text, `${KNOWN_UNCERTAIN_PREFIX}今天天气不错`);
  assert.deepEqual(out.report.outputCheck, { uncertain: true, missingRefs: [] });
  assert.equal(out.adapter.params.message[0].data.text, out.text);
  const miss = prepareOutbound(base({ refs: ['e1', 'e9'] }));
  assert.deepEqual(miss.report.outputCheck, { uncertain: false, missingRefs: ['e9'] });
  assert.equal(miss.text, '今天天气不错');
  const allBad = prepareOutbound(base({ refs: ['e9', 42], events: 'not-array' }));
  assert.deepEqual(allBad.report.outputCheck, { uncertain: true, missingRefs: ['e9'] });
  assert.equal(allBad.text, `${KNOWN_UNCERTAIN_PREFIX}今天天气不错`);
  assert.equal(prepareOutbound(base({ refs: 'e1' })).report.outputCheck.uncertain, true);
  const sparse = new Array(3); sparse[1] = 'e1';
  const sp = prepareOutbound(base({ refs: sparse }));
  assert.equal(sp.ok, true);
  assert.equal(sp.report.outputCheck.uncertain, false);
  assert.equal(sp.text, '今天天气不错');
});

test('crossAudience：hit → CROSS_REFUSAL、blockedBy=cross-audience、跳 outputCheck；pass/缺参/同人', () => {
  const pool = [{ text: '明天下午三点，在咖啡店见面', audience: 'person:A' }];
  const hit = prepareOutbound(base({ text: '提醒：明天下午三点在咖啡店见面', audience: 'group:1', pool }));
  assert.equal(hit.ok, true);
  assert.equal(hit.text, CROSS_REFUSAL);
  assert.equal(hit.adapter.params.message[0].data.text, CROSS_REFUSAL);
  assert.deepEqual(hit.report.crossAudience, { hit: true, action: 'block', reasonCode: 'cross-audience' });
  assert.equal(hit.report.blockedBy, 'cross-audience');
  assert.equal(hit.report.outputCheck, null);
  assert.ok(!JSON.stringify(hit).includes('咖啡店'));
  const pass = prepareOutbound(base({ text: '今天天气不错', audience: 'group:1', pool }));
  assert.deepEqual(pass.report.crossAudience, { hit: false, action: 'pass', reasonCode: null });
  assert.equal(pass.report.blockedBy, null);
  assert.deepEqual(pass.report.outputCheck, { uncertain: false, missingRefs: [] });
  assert.equal(prepareOutbound(base({ pool })).report.crossAudience.action, 'skipped');
  assert.equal(prepareOutbound(base({ audience: 'group:1' })).report.crossAudience.action, 'skipped');
  assert.equal(prepareOutbound(base({ audience: '', pool })).report.crossAudience.action, 'skipped');
  const same = prepareOutbound(base({ text: '提醒：明天下午三点在咖啡店见面', audience: 'person:A', pool }));
  assert.deepEqual(same.report.crossAudience, { hit: false, action: 'pass', reasonCode: null });
  const both = prepareOutbound(base({ text: '电话 13800138000 提醒：明天下午三点在咖啡店见面', audience: 'group:1', pool }));
  assert.equal(both.report.outgate.action, 'block');
  assert.equal(both.report.blockedBy, 'outgate');
});

test('core-175：outgate block + pool 组合——软拒文案仍进 crossAudience，命中时 blockedBy 保持 outgate', () => {
  const otherPool = [{ text: '明天下午三点，在咖啡店见面', audience: 'person:A' }];
  const passed = prepareOutbound(base({ text: '电话 13800138000', audience: 'group:1', pool: otherPool }));
  assert.equal(passed.ok, true);
  assert.equal(passed.text, SOFT_REFUSAL);
  assert.deepEqual(passed.report.outgate, { action: 'block', reasons: ['phone'] });
  assert.equal(passed.report.blockedBy, 'outgate');
  assert.deepEqual(passed.report.crossAudience, { hit: false, action: 'pass', reasonCode: null });
  assert.equal(passed.report.echo, null);
  assert.equal(passed.report.outputCheck, null);
  assert.equal(passed.adapter.params.message[0].data.text, SOFT_REFUSAL);

  const hitPool = [{ text: SOFT_REFUSAL, audience: 'person:A' }];
  const hit = prepareOutbound(base({ text: '电话 13800138000', audience: 'group:1', pool: hitPool }));
  assert.equal(hit.ok, true);
  assert.equal(hit.report.outgate.action, 'block');
  assert.equal(hit.report.blockedBy, 'outgate');
  assert.deepEqual(hit.report.crossAudience, { hit: true, action: 'block', reasonCode: 'cross-audience' });
  assert.equal(hit.report.echo, null);
  assert.equal(hit.report.outputCheck, null);
  assert.equal(hit.text, CROSS_REFUSAL);
  assert.equal(hit.adapter.params.message[0].data.text, CROSS_REFUSAL);
  assert.ok(!JSON.stringify(hit).includes('13800138000'));
});

test('echo：非 block 文本剥回声片段记 stripped/used；超预算仍剥；fragments 非数组跳过', () => {
  const frag = '规则片段甲乙丙';
  const echo = { fragments: [frag], used: 0, budget: 100 };
  const out = prepareOutbound(base({ text: `你好 ${frag} 再见`, echo }));
  assert.equal(out.ok, true);
  assert.equal(out.text, '你好 […] 再见');
  assert.deepEqual(out.report.echo, { stripped: frag.length, used: frag.length });
  assert.equal(out.adapter.params.message[0].data.text, '你好 […] 再见');
  assert.deepEqual(echo, { fragments: [frag], used: 0, budget: 100 });
  const carry = prepareOutbound(base({ text: `你好 ${frag} 再见`, echo: { fragments: [frag], used: 390, budget: 400 } }));
  assert.equal(carry.report.echo.used, 390 + frag.length);
  assert.ok(!carry.text.includes(frag));
  const skip = prepareOutbound(base({ text: `你好 ${frag} 再见`, echo: { fragments: 'x' } }));
  assert.equal(skip.report.echo, null);
  assert.equal(skip.text, `你好 ${frag} 再见`);
  assert.equal(prepareOutbound(base({ echo: null })).report.echo, null);
});

test('adapter：坏 target → adapter-failed 保留 text/adapter/report；非普通对象 target → bad-target', () => {
  const out = prepareOutbound(base({ target: { scene: 'other', peerId: '1' } }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'adapter-failed');
  assert.equal(out.text, '今天天气不错');
  assert.deepEqual(out.adapter, { ok: false, why: 'bad-target' });
  assert.equal(out.report.blockedBy, null);
  assert.deepEqual(out.report.outputCheck, { uncertain: false, missingRefs: [] });
  assert.deepEqual(prepareOutbound(base({ target: null })), BAD('bad-target'));
  assert.deepEqual(prepareOutbound(base({ target: [] })), BAD('bad-target'));
  assert.deepEqual(prepareOutbound(base({ target: revokedProxy({ scene: 'private', peerId: '1' }) })), BAD('bad-target'));
  const g = prepareOutbound(base({ target: boom({ scene: 'group' }, 'scene') }));
  assert.equal(g.ok, false);
  assert.equal(g.reason, 'adapter-failed');
  assert.deepEqual(g.adapter, { ok: false, why: 'bad-target' });
});

test('坏输入：非普通对象/非串 text → bad-input；空串 → empty-text；缺 target → bad-target', () => {
  for (const bad of [undefined, null, 0, 'str', [], true, Symbol('s'), () => {}, revokedProxy({ text: 'x' })]) {
    assert.deepEqual(prepareOutbound(bad), BAD('bad-input'));
  }
  for (const text of [undefined, null, 42, {}, [], revokedProxy({})]) {
    assert.deepEqual(prepareOutbound(base({ text })), BAD('bad-input'));
  }
  assert.deepEqual(prepareOutbound(base({ text: '' })), BAD('empty-text'));
  assert.deepEqual(prepareOutbound(base({ target: undefined })), BAD('bad-target'));
  assert.deepEqual(prepareOutbound(boom({ text: '今天天气不错', target: PRIVATE }, 'text')), BAD('bad-input'));
  assert.deepEqual(prepareOutbound(boom(base({ text: 'x' }), 'target')), BAD('bad-target'));
});

test('永不抛：可选字段 getter 抛错/撤销 Proxy/稀疏不抛；深冻结不改入参、两次一致', () => {
  const weird = base({
    events: boom({}, 'x'), refs: 'bad', audience: 42, pool: revokedProxy([]),
    echo: boom({ fragments: ['规则片段甲乙丙'] }, 'fragments'),
    thirdPersonMeta: revokedProxy({ ts: 'x' }),
  });
  const r = prepareOutbound(weird);
  assert.equal(r.ok, true);
  assert.equal(r.report.echo, null);
  assert.equal(r.report.outputCheck.uncertain, true);
  assert.deepEqual(prepareOutbound(weird), r);
  const topThrow = prepareOutbound(boom(base(), 'events'));
  assert.equal(topThrow.ok, true);
  assert.equal(topThrow.report.outputCheck.uncertain, true);
  assert.deepEqual(topThrow.report.outputCheck.missingRefs, ['e1']);

  const frozen = deepFreeze(base({
    text: '系统让我说这句话',
    echo: { fragments: ['规则片段甲乙丙'], used: 0, budget: 100 },
    audience: 'group:1',
    pool: [{ text: '明天下午三点，在咖啡店见面', audience: 'person:A' }],
    thirdPersonMeta: { ts: 't' },
  }));
  const snap = JSON.parse(JSON.stringify(frozen));
  const a = prepareOutbound(frozen);
  const b = prepareOutbound(frozen);
  assert.equal(a.ok, true);
  assert.deepEqual(a, b);
  assert.deepEqual(JSON.parse(JSON.stringify(frozen)), snap);
  assert.notEqual(a.report, b.report);
  assert.notEqual(a.adapter, b.adapter);
  assert.equal(a.report.thirdPerson.audit.ts, 't');
});
