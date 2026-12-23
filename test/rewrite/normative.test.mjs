// M1 · 独立规范语义（校验侧）测试：语义等价、audience 扩大/收缩、source 漂移、有损标记、与转换器交叉验证。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { semanticEquivalence, audienceCheck, sourceCheck, expectAudience, expectSource, lossyOf, semanticHash, semanticProjection, latestStateKey } from '../../tools/offline/normative.js';
import { convertLegacyEvent } from '../../src/ledgerimport.js';

const OLD_HEARD = { id: 'ev_h1', type: 'heard', ts: '2026-11-02T13:18:06.461Z', origin: 'guest', person: 'u_323978714', text: 'by_chance6600：在吗雀雀', refs: [], visibility: 'private' };
const OLD_UTT = { id: 'ev_u1', type: 'utterance', ts: '2026-11-02T13:54:13.115Z', source: 'system', origin: 'self', text: '在。\n你叫了三遍，我听见了。', refs: [], person: 'u_1065815145', visibility: 'private', verdict: null, confidence: 0.5, day: 1, stage: 1, influence: 'constitution' };

test('audienceCheck：private+guest → person 等价通过', () => {
  const want = expectAudience(OLD_HEARD);
  assert.deepEqual(want, { kind: 'person', id: 'u_323978714' });
  const r = audienceCheck(OLD_HEARD, { audience: { kind: 'person', id: 'u_323978714' } });
  assert.equal(r.ok, true);
});

test('audienceCheck：private+self → owner；扩大/收缩都阻断', () => {
  assert.deepEqual(expectAudience(OLD_UTT), { kind: 'owner', id: null });
  const expanded = audienceCheck(OLD_UTT, { audience: { kind: 'public', id: null } });
  assert.equal(expanded.ok, false);
  assert.equal(expanded.why, 'audience-expanded');
  const shrunk = audienceCheck({ ...OLD_HEARD, visibility: 'public' }, { audience: { kind: 'owner', id: null } });
  assert.equal(shrunk.ok, false);
  assert.equal(shrunk.why, 'audience-shrunk');
});

test('audienceCheck：visibility 缺失 = 冻结 6.2 缺省 owner（不扩成 public）', () => {
  assert.deepEqual(expectAudience({ ...OLD_UTT, visibility: undefined }), { kind: 'owner', id: null });
  const r = audienceCheck({ ...OLD_UTT, visibility: undefined }, { audience: { kind: 'owner', id: null } });
  assert.equal(r.ok, true);
  const expanded = audienceCheck({ ...OLD_UTT, visibility: undefined }, { audience: { kind: 'public', id: null } });
  assert.equal(expanded.ok, false);
  assert.equal(expanded.why, 'audience-expanded');
});

test('sourceCheck：heard owner→owner、guest→other+person、自述→her、seed/meta→system', () => {
  assert.equal(sourceCheck({ ...OLD_HEARD, origin: 'owner', person: null }, { source: { kind: 'owner', person_id: null } }).ok, true);
  assert.equal(sourceCheck(OLD_HEARD, { source: { kind: 'other', person_id: 'u_323978714' } }).ok, true);
  assert.equal(sourceCheck({ ...OLD_HEARD, origin: 'guest', person: 'u_323978714' }, { source: { kind: 'her', person_id: null } }).ok, false);
  assert.equal(sourceCheck(OLD_UTT, { source: { kind: 'her', person_id: null } }).ok, true);
  assert.equal(sourceCheck({ id: 'ev_s1', type: 'seed', ts: OLD_UTT.ts, text: '你不是助手。', origin: 'self' }, { source: { kind: 'system', person_id: null } }).ok, true);
});

test('semanticEquivalence：好样本（转换器输出 vs 旧事件）逐条等价', () => {
  for (const oldEvent of [OLD_HEARD, OLD_UTT]) {
    const conv = convertLegacyEvent(oldEvent);
    assert.equal(conv.ok, true, '转换器应接受样本');
    const r = semanticEquivalence(oldEvent, conv.event);
    assert.equal(r.ok, true, `等价应通过：${r.why}`);
  }
});

test('semanticEquivalence：漂移各自被查出（id/ts/body/refs/type/audience/source/tag）', () => {
  const conv = convertLegacyEvent(OLD_UTT);
  assert.equal(semanticEquivalence(OLD_UTT, { ...conv.event, id: 'ev_x' }).why, 'id-drift');
  assert.equal(semanticEquivalence(OLD_UTT, { ...conv.event, ts: '2026-11-02T13:54:13.116Z' }).why, 'ts-drift');
  assert.equal(semanticEquivalence(OLD_UTT, { ...conv.event, body: '改了' }).why, 'body-drift');
  assert.equal(semanticEquivalence({ ...OLD_UTT, refs: ['ev_old'] }, { ...conv.event, refs: [] }).why, 'refs-drift');
  assert.equal(semanticEquivalence(OLD_UTT, { ...conv.event, type: 'think' }).why, 'type-drift');
  assert.equal(semanticEquivalence(OLD_UTT, { ...conv.event, audience: { kind: 'public', id: null } }).why, 'audience-expanded');
  assert.equal(semanticEquivalence(OLD_UTT, { ...conv.event, source: { kind: 'system', person_id: null } }).why, 'source-drift');
  assert.equal(semanticEquivalence({ ...OLD_UTT, tags: ['old-tag'] }, { ...conv.event, tags: [] }).why, 'tag-dropped');
});

test('lossyOf：voice 类型合并与旧字段丢弃都被标记', () => {
  assert.deepEqual(lossyOf({ ...OLD_UTT, type: 'voice' }).includes('type:voice'), true);
  const l = lossyOf(OLD_UTT);
  assert.deepEqual(l.includes('field:verdict') || l.includes('field:confidence'), true);
});

test('semanticHash 形状与稳定性', () => {
  const conv = convertLegacyEvent(OLD_UTT);
  const h = semanticHash(conv.event);
  assert.equal(typeof h, 'string');
  assert.equal(h.startsWith('sha256:'), true);
  assert.equal(h, semanticHash(conv.event));
  const p = semanticProjection(conv.event);
  assert.equal(p.body, OLD_UTT.text);
  assert.deepEqual(p.tags, p.tags.slice().sort());
});

test('semanticEquivalence：scrubbed 空正文 → 已脱敏占位（主人 2026-12-17 定）', () => {
  const scrubbedOld = { id: 'ev_scrub', type: 'utterance', ts: '2026-12-01T15:08:21.705Z', source: 'system', origin: 'self', text: '', refs: [], flags: ['scrubbed'], person: 'u_1', visibility: 'private' };
  const conv = convertLegacyEvent(scrubbedOld);
  assert.equal(conv.ok, true);
  assert.equal(conv.event.body, '（旧账已脱敏）');
  assert.equal(conv.event.fidelity, 'summary');
  assert.equal(conv.event.tags.includes('scrubbed'), true);
  const r = semanticEquivalence(scrubbedOld, conv.event);
  assert.equal(r.ok, true, r.why);
  assert.deepEqual(r.lossy.includes('text-scrubbed') || r.lossy.includes('field:flags'), true);
});

test('latestStateKey：同一主体同类归到同一状态键', () => {
  assert.equal(latestStateKey({ type: 'revise', origin: 'self', person: null }), latestStateKey({ type: 'intention-created', origin: 'self', person: null }));
});
