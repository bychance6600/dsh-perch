import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as M from '../../src/toolsay.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
const NOW = '2026-12-16T10:00:00Z';
const GROUP = { audience: { kind: 'group', id: 'g0' } };
function mk(t, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tsay-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ev.jsonl'), indexFile = join(dir, 'idem.jsonl'), calls = [];
  const deps = { file, indexFile, toolUseId: 'tu1', now: () => new Date(NOW), send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, ...over };
  return { dir, file, indexFile, calls, deps, events: () => readEvents(file), idx: () => M.readIdemIndex(indexFile), ledger: openLedger({ file }) };
}
const say = (deps, text = '你好', extra = {}) => M.perchSay({ text, to: 'owner', ...extra }, deps);
const seedEv = (h, id, type, body, ts = NOW, tags = []) => h.ledger.append({ id, turn_id: 'tools', type, ts, body, tags, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
test('留话：queued 不调 send 不占 token，幂等与冲突', async (t) => {
  let tk = 0;
  const h = mk(t, { token: { acquire: () => { tk++; return true; }, release: () => {}, consume: () => {} } });
  assert.deepEqual(await say(h.deps, '留一句话'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.deepEqual(await say(h.deps, '留一句话'), { ok: true, queued: true, intentId: 'tu1:intent' });
  const evs = h.events();
  assert.equal(evs.length, 1); assert.equal(evs[0].type, 'speech-intent'); assert.equal(evs[0].body, '留一句话'); assert.ok(evs[0].tags.includes('leave'));
  assert.equal(evs[0].turn_id, 'tools'); assert.equal(evs[0].action, 'say'); assert.equal(h.calls.length, 0); assert.equal(tk, 0);
  assert.equal((await say(h.deps, '别的话')).why, 'bad-args'); assert.deepEqual(h.idx().map((e) => e.state), ['processing', 'done']); assert.equal(h.idx().at(-1).queued, true);
});
test('本轮回复、坏参数、缺 send、坏账本 → 永不 reject', async (t) => {
  const h = mk(t, { activeConversation: { audience: { kind: 'owner', id: null } } });
  assert.deepEqual(await M.perchSay({ text: 'x', to: 'owner' }, h.deps), { ok: false, why: 'bad-args', message: '现在正在跟对方说话，直接回复就行' });
  for (const bad of [null, 7, 'x', {}, { text: '', to: 'owner' }, { text: 'x', to: 'nobody' }, { text: 'x', to: 'person' }, { text: 'x'.repeat(2001), to: 'owner' }]) assert.equal((await M.perchSay(bad, h.deps)).why, 'bad-args');
  assert.equal((await M.perchSay({ get text() { throw new Error('b'); } }, h.deps)).why, 'bad-args');
  assert.equal((await M.perchSay({ text: 'x', to: 'owner' }, { ...h.deps, send: undefined })).why, 'internal');
  writeFileSync(h.file, '{bad\n'); assert.equal((await M.perchSay({ text: 'x', to: 'person', target: 'p1' }, h.deps)).why, 'internal'); assert.equal(h.calls.length, 0);
});
test('策略拒绝：suppressed 原文、无 attempt、release token、索引 done', async (t) => {
  let rel = 0, con = 0;
  const h = mk(t, { activeConversation: GROUP, speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 }, token: { acquire: () => true, release: () => rel++, consume: () => con++ } });
  assert.deepEqual(await say(h.deps, '被挡的话'), { ok: true, outcome: 'deferred_by_policy' });
  const e = h.events();
  assert.equal(e.length, 1); assert.equal(e[0].type, 'speech-suppressed'); assert.equal(e[0].body, '被挡的话'); assert.deepEqual(e[0].tags, ['cooldown']);
  assert.equal(rel, 1); assert.equal(con, 0); assert.equal(h.idx().at(-1).outcome, 'deferred_by_policy');
});
test('token acquire 失败 → deferred，写 suppressed token 标签、不 release', async (t) => {
  let rel = 0;
  const h = mk(t, { activeConversation: GROUP, token: { acquire: () => false, release: () => rel++ } });
  assert.deepEqual(await say(h.deps, '没令牌'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(h.events()[0].tags, ['token']); assert.equal(h.events()[0].body, '没令牌'); assert.equal(rel, 0); assert.equal(h.idx().at(-1).outcome, 'deferred_by_policy');
});
test('delivered：intent→attempt→send→result，attempt 先落账，幂等不重发', async (t) => {
  let con = 0, rel = 0, saw = null;
  const h = mk(t, { activeConversation: GROUP, token: { acquire: () => true, release: () => rel++, consume: () => con++ } });
  h.deps.send = async (p) => { h.calls.push(p); saw = h.events().map((e) => e.id); return { ok: true, confirmed: true }; };
  assert.deepEqual(await say(h.deps, '到了'), { ok: true, outcome: 'delivered' }); assert.deepEqual(saw, ['tu1:intent', 'tu1:attempt']);
  assert.deepEqual(h.events().map((e) => e.id), ['tu1:intent', 'tu1:attempt', 'tu1:result']); assert.equal(h.events().at(-1).body, 'outcome:delivered');
  assert.equal(h.calls[0].channel, 'default'); assert.deepEqual(h.calls[0].audience, { kind: 'owner', id: null }); assert.equal(con, 1); assert.equal(rel, 0);
  assert.deepEqual(h.idx().map((e) => e.state), ['processing', 'done']); assert.equal(h.idx().at(-1).outcome, 'delivered');
  assert.deepEqual(await say(h.deps, '到了'), { ok: true, outcome: 'delivered' }); assert.equal(h.calls.length, 1); assert.equal(h.events().length, 3);
});
test('回执三态：unknown consume；失败/抛 release', async (t) => {
  for (const [fn, want, consume, release] of [[async () => ({ ok: true }), 'delivery_unknown', 1, 0], [async () => ({ ok: false, error: 'x' }), 'blocked_by_platform', 0, 1], [async () => { throw new Error('boom'); }, 'blocked_by_platform', 0, 1]]) {
    let c = 0, r = 0;
    const h = mk(t, { activeConversation: GROUP, token: { acquire: () => true, release: () => r++, consume: () => c++ } });
    h.deps.send = async (p) => { h.calls.push(p); return fn(); };
    const out = await say(h.deps, 'x' + want + c);
    assert.equal(out.outcome, want); assert.equal(c, consume); assert.equal(r, release); assert.equal(h.events().at(-1).body, 'outcome:' + want);
  }
});
test('24h 去重命中不重发写 duplicate-24h；窗外照发', async (t) => {
  const h = mk(t, { activeConversation: GROUP });
  assert.equal((await say(h.deps, '同文')).outcome, 'delivered'); h.deps.toolUseId = 'tu2';
  assert.deepEqual(await say(h.deps, '同文'), { ok: true, outcome: 'delivery_unknown' }); assert.equal(h.calls.length, 1);
  const sup = h.events().find((e) => e.type === 'speech-suppressed');
  assert.equal(sup.id, 'tu2:intent'); assert.deepEqual(sup.tags, ['duplicate-24h']); assert.equal(sup.body, '同文'); assert.equal(h.idx().at(-1).outcome, 'delivery_unknown');
  const h2 = mk(t, { activeConversation: GROUP }); seedEv(h2, 'old:intent', 'speech-intent', '旧话', '2026-12-15T09:00:00Z');
  assert.equal((await say(h2.deps, '旧话')).outcome, 'delivered'); assert.equal(h2.calls.length, 1);
});
test('崩溃恢复：processing + attempt 无 result 不重投；有 result 读 outcome；无 attempt 可重试', async (t) => {
  const fp = M.idemFingerprint({ text: '重试', to: 'owner' });
  const h = mk(t, { activeConversation: GROUP });
  seedEv(h, 'tu3:intent', 'speech-intent', '重试'); seedEv(h, 'tu3:attempt', 'delivery-attempt', '重试');
  M.appendIdem(h.indexFile, { toolUseId: 'tu3', fingerprint: fp, state: 'processing' });
  assert.deepEqual(await M.perchSay({ text: '重试', to: 'owner' }, { ...h.deps, toolUseId: 'tu3' }), { ok: true, outcome: 'delivery_unknown' }); assert.equal(h.calls.length, 0);
  seedEv(h, 'tu4:result', 'delivery-result', 'outcome:delivered'); M.appendIdem(h.indexFile, { toolUseId: 'tu4', fingerprint: fp, state: 'processing' });
  assert.deepEqual(await M.perchSay({ text: '重试', to: 'owner' }, { ...h.deps, toolUseId: 'tu4' }), { ok: true, outcome: 'delivered' }); assert.equal(h.calls.length, 0);
  seedEv(h, 'tu5:intent', 'speech-intent', '重试五'); M.appendIdem(h.indexFile, { toolUseId: 'tu5', fingerprint: M.idemFingerprint({ text: '重试五', to: 'owner' }), state: 'processing' });
  assert.equal((await M.perchSay({ text: '重试五', to: 'owner' }, { ...h.deps, toolUseId: 'tu5' })).outcome, 'delivered'); assert.equal(h.calls.length, 1);
});
test('sticker：校验顺序、成功写 intent、幂等、contact 拒绝不写 intent', async (t) => {
  const base = { stickerCatalog: ['a', 'b'], channelCaps: { sticker: true }, activeConversation: { audience: { kind: 'owner', id: null } } };
  const h = mk(t, base);
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h.deps), { ok: true });
  const e = h.events(); assert.equal(e.length, 1); assert.equal(e[0].type, 'speech-intent'); assert.deepEqual(e[0].tags, ['sticker']); assert.equal(e[0].body, 'a'); assert.equal(h.calls.length, 0);
  assert.deepEqual(h.idx().map((x) => x.state), ['processing', 'done']); assert.deepEqual(await M.perchSticker({ name: 'a' }, h.deps), { ok: true }); assert.equal(h.events().length, 1);
  assert.deepEqual(await M.perchSticker({ name: 'zzz' }, h.deps), { ok: false, why: 'unknown-sticker', message: '没有这个表情', available: ['a', 'b'] });
  const h2 = mk(t, base);
  assert.equal((await M.perchSticker({ name: 'a' }, { ...h2.deps, activeConversation: null })).why, 'no-conversation');
  assert.equal((await M.perchSticker({ name: 'a' }, { ...h2.deps, channelCaps: { sticker: false } })).why, 'sticker-unsupported');
  assert.equal((await M.perchSticker({ name: 'a' }, { ...h2.deps, stickerCatalog: 'x' })).why, 'unknown-sticker');
  assert.equal((await M.perchSticker({ name: 'a' }, h2.deps)).ok, true);
  const h3 = mk(t, { ...base, contact: { records: [{ kind: 'stop', audience: 'owner', ts: 1, reason: 'block' }] } });
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h3.deps), { ok: true, outcome: 'deferred_by_policy' }); assert.equal(h3.events().length, 0);
});
test('sticker 20/h 从账本 sticker intent 计数，窗口外不计', async (t) => {
  const base = { stickerCatalog: ['a'], channelCaps: { sticker: true }, activeConversation: { audience: { kind: 'owner', id: null } } };
  const nowMs = Date.parse(NOW);
  const fill = (h, n, old) => { for (let i = 0; i < n; i++) seedEv(h, 's' + old + i, 'speech-intent', 'a', new Date(nowMs - (old ? 61 : 30) * 60000).toISOString(), ['sticker']); };
  const h = mk(t, base); fill(h, 20, 0);
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h.deps), { ok: false, why: 'hourly-limit', message: '这个小时发表情太多了' }); assert.equal(h.events().length, 20);
  const h2 = mk(t, base); fill(h2, 19, 0); fill(h2, 1, 1);
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h2.deps), { ok: true }); assert.equal(h2.events().length, 21);
});
test('并发不交错；gate 抛错不阻后续', async (t) => {
  const h = mk(t, { activeConversation: GROUP });
  const log = [];
  h.deps.send = async (p) => { log.push('start:' + p.text); await new Promise((r) => setTimeout(r, 20)); log.push('end:' + p.text); return { ok: true, confirmed: true }; };
  const [a, b] = await Promise.all([say({ ...h.deps, toolUseId: 'c1' }, '甲'), say({ ...h.deps, toolUseId: 'c2' }, '乙')]);
  assert.equal(a.outcome, 'delivered'); assert.equal(b.outcome, 'delivered'); assert.deepEqual(log, ['start:甲', 'end:甲', 'start:乙', 'end:乙']);
  await assert.rejects(M.withOutboundGate(async () => { throw new Error('x'); })); assert.equal(await M.withOutboundGate(async () => 5), 5);
});
test('索引：坏行跳过、指纹稳定、冲突、白名单、常量冻结', (t) => {
  const h = mk(t);
  for (const v of Object.values(M)) if (v && typeof v === 'object') assert.ok(Object.isFrozen(v));
  assert.equal(M.idemFingerprint(null), ''); assert.equal(M.idemFingerprint({ get text() { throw new Error('b'); } }), '');
  const fp = M.idemFingerprint({ text: 'a', to: 'owner' });
  assert.match(fp, /^[0-9a-f]{64}$/); assert.equal(fp, M.idemFingerprint({ to: 'owner', text: 'a' }));
  writeFileSync(h.indexFile, 'not json\n');
  assert.equal(M.appendIdem(h.indexFile, { toolUseId: 'x', fingerprint: fp, state: 'processing', content: '秘密' }), true);
  const idx = M.readIdemIndex(h.indexFile); assert.equal(idx.length, 1); assert.equal('content' in idx[0], false); assert.equal(idx[0].toolUseId, 'x');
  assert.equal(M.appendIdem(h.indexFile, { toolUseId: 'y', fingerprint: fp, state: 'bogus' }), false); assert.equal(M.lookupIdem(h.indexFile, 'x', fp).state, 'processing');
  assert.equal(M.lookupIdem(h.indexFile, 'x', 'other').state, 'conflict'); assert.equal(M.lookupIdem(h.indexFile, 'none', fp).state, 'none');
  assert.deepEqual(M.readIdemIndex(join(h.dir, 'missing.jsonl')), []);
});
test('幂等结果与 activeConversation 无关：主动结果不冒充留话、留话结果不重发', async (t) => {
  const h = mk(t, { activeConversation: GROUP });
  const args = { text: '幂等结果应保持', to: 'owner' };
  const first = await M.perchSay(args, h.deps);
  assert.deepEqual(first, { ok: true, outcome: 'delivered' });
  assert.deepEqual(await M.perchSay(args, { ...h.deps, activeConversation: null }), first);
  assert.equal(h.events().filter((e) => e.type === 'speech-intent').length, 1);
  const h2 = mk(t);
  const q = await M.perchSay(args, h2.deps);
  assert.deepEqual(await M.perchSay(args, { ...h2.deps, activeConversation: GROUP }), q);
  assert.deepEqual(q, { ok: true, queued: true, intentId: 'tu1:intent' }); assert.equal(h2.calls.length, 0);
});
test('contact 拒绝 say；person→ownerId 归一留话；token 异常兜底释放', async (t) => {
  const h = mk(t, { activeConversation: GROUP, contact: { records: [{ kind: 'stop', audience: 'owner', ts: 1, reason: 'block' }] } });
  assert.deepEqual(await say(h.deps, '被挡'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(h.events()[0].tags, ['contact']); assert.equal(h.calls.length, 0);
  const h2 = mk(t, { ownerId: 'owner-1' });
  assert.deepEqual(await M.perchSay({ text: '归一', to: 'person', target: 'owner-1' }, h2.deps), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.deepEqual(h2.events()[0].audience, { kind: 'owner', id: null });
  let rel = 0; const h3 = mk(t, { activeConversation: GROUP, token: { acquire: () => true, release: () => rel++ } });
  Object.defineProperty(h3.deps, 'speech', { get() { throw new Error('boom'); } });
  assert.equal((await say(h3.deps, '炸')).why, 'internal'); assert.equal(rel, 1);
});
