// M5 · 故障注入：校验器必须能查出 少一条/重复/主体互换/改权限/丢撤销/断出处/篡改证据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertLegacyEvent, planLegacyImport } from '../../src/ledgerimport.js';
import { reconcileSemantics, semanticEquivalence } from '../../src/normative.js';

const OLD_A = { id: 'ev_a', type: 'utterance', ts: '2026-11-02T13:54:13.115Z', source: 'system', origin: 'self', text: '在。', refs: [], person: 'u_1', visibility: 'private' };
const OLD_B = { id: 'ev_b', type: 'heard', ts: '2026-11-02T13:54:14.115Z', origin: 'owner', text: '在吗', refs: [], visibility: 'private' };
const OLD_C = { id: 'ev_c', type: 'revise', ts: '2026-11-02T13:55:00.115Z', source: 'system', origin: 'self', text: '改口', refs: ['ev_a'], visibility: 'private' };

function migrated() {
  const plan = planLegacyImport({ rawText: [OLD_A, OLD_B, OLD_C].map((e) => JSON.stringify(e)).join('\n'), waiveLines: [] });
  assert.equal(plan.ok, true);
  return { olds: [OLD_A, OLD_B, OLD_C], news: plan.migratedEvents };
}

test('故障：少一条（新缺 ev_b）→ 对账 missing', () => {
  const { olds, news } = migrated();
  const r = reconcileSemantics(olds, news.filter((e) => e.id !== 'ev_b'));
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['ev_b']);
});

test('故障：多一条（新多 ev_x）→ 对账 extra', () => {
  const { olds, news } = migrated();
  const r = reconcileSemantics(olds, [...news, { id: 'ev_x', type: 'utterance', ts: '2026-11-02T13:56:00.115Z', body: '多出来的', refs: [], tags: [], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, action: 'say' }]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.extra, ['ev_x']);
});

test('故障：主体互换（ev_a 与 ev_b 的 source/audience 互换）→ drifted', () => {
  const { olds, news } = migrated();
  const a = news.find((e) => e.id === 'ev_a'), b = news.find((e) => e.id === 'ev_b');
  const swappedA = { ...a, source: b.source, audience: b.audience };
  const swappedB = { ...b, source: a.source, audience: a.audience };
  const r = reconcileSemantics(olds, news.map((e) => (e.id === 'ev_a' ? swappedA : e.id === 'ev_b' ? swappedB : e)));
  assert.equal(r.ok, false);
  assert.equal(r.drifted.length, 2);
});

test('故障：权限扩大（ev_a audience 改 public）→ drifted(why=audience-expanded)', () => {
  const { olds, news } = migrated();
  const r = reconcileSemantics(olds, news.map((e) => (e.id === 'ev_a' ? { ...e, audience: { kind: 'public', id: null } } : e)));
  assert.equal(r.ok, false);
  assert.equal(r.drifted[0].why, 'audience-expanded');
});

test('故障：断出处（ev_c refs 丢掉 ev_a）→ refs-drift', () => {
  const { olds, news } = migrated();
  const r = reconcileSemantics(olds, news.map((e) => (e.id === 'ev_c' ? { ...e, refs: [] } : e)));
  assert.equal(r.ok, false);
  assert.equal(r.drifted[0].why, 'refs-drift');
});

test('故障：篡改证据（ev_a body 改字）→ body-drift', () => {
  const { olds, news } = migrated();
  const r = reconcileSemantics(olds, news.map((e) => (e.id === 'ev_a' ? { ...e, body: '不在了。' } : e)));
  assert.equal(r.ok, false);
  assert.equal(r.drifted[0].why, 'body-drift');
});

test('故障：丢撤销（ev_c 类型漂移成 utterance）→ type-drift', () => {
  const { olds, news } = migrated();
  const r = reconcileSemantics(olds, news.map((e) => (e.id === 'ev_c' ? { ...e, type: 'utterance' } : e)));
  assert.equal(r.ok, false);
  assert.equal(r.drifted[0].why, 'type-drift');
});

test('完好账本：对账全绿', () => {
  const { olds, news } = migrated();
  const r = reconcileSemantics(olds, news);
  assert.equal(r.ok, true);
  assert.equal(r.matched, 3);
});
