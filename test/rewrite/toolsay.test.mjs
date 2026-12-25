import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as M from '../../src/toolsay.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { DEFAULT_POLICY } from '../../src/speechpolicy.js';
const NOW = '2026-12-16T10:00:00Z';
const GROUP = { audience: { kind: 'group', id: 'g0' } };
const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
function mk(t, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tsay-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'ev.jsonl'), indexFile = join(dir, 'idem.jsonl'), calls = [];
  const deps = { file, indexFile, toolUseId: 'tu1', now: () => new Date(NOW), send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN }, ...over };
  return { dir, file, indexFile, calls, deps, events: () => readEvents(file), idx: () => M.readIdemIndex(indexFile), ledger: openLedger({ file }) };
}
const say = (deps, text = '你好', extra = {}) => M.perchSay({ text, to: 'owner', ...extra }, deps);
const seedEv = (h, id, type, body, ts = NOW, tags = []) => h.ledger.append({ id, turn_id: 'tools', type, ts, body, tags, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
const seedSticker = (h, id, ts, tags = ['sticker']) => { seedEv(h, id + ':intent', 'speech-intent', 'a', ts, tags); seedEv(h, id + ':attempt', 'delivery-attempt', 'a', ts, ['sticker']); seedEv(h, id + ':result', 'delivery-result', 'outcome:delivered', ts, []); };
const tagsOf = (e) => e.tags;

test('留话：queued 不调 send 不占 token，幂等与冲突', async (t) => {
  let tk = 0;
  const h = mk(t, { token: { acquire: () => { tk++; return true; }, release: () => {}, consume: () => {} } });
  assert.deepEqual(await say(h.deps, '留一句话'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.deepEqual(await say(h.deps, '留一句话'), { ok: true, queued: true, intentId: 'tu1:intent' });
  const evs = h.events();
  assert.equal(evs.length, 1); assert.equal(evs[0].type, 'speech-intent'); assert.equal(evs[0].body, '留一句话'); assert.deepEqual(evs[0].tags, ['leave', 'to:owner', 'no-active-conversation']);
  assert.equal(h.calls.length, 0); assert.equal(tk, 0);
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
const groupSay = (deps, text) => M.perchSay({ text, to: 'group', target: 'g0' }, deps);
test('策略拒绝：suppressed 原文、无 attempt、release token、索引 done', async (t) => {
  let rel = 0, con = 0;
  const h = mk(t, { groupInput: { ...GIN, whitelisted: false }, speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 }, token: { acquire: () => true, release: () => rel++, consume: () => con++ } });
  assert.deepEqual(await groupSay(h.deps, '被挡的话'), { ok: true, outcome: 'deferred_by_policy' });
  const e = h.events();
  assert.equal(e.length, 1); assert.equal(e[0].type, 'speech-suppressed'); assert.equal(e[0].body, '被挡的话'); assert.deepEqual(e[0].tags, ['not-whitelisted']);
  assert.equal(rel, 1); assert.equal(con, 0); assert.equal(h.idx().at(-1).outcome, 'deferred_by_policy');
});
test('群主动走 groupDeliveryVerdict 七条、不走 proactiveVerdict 他人冷却', async (t) => {
  const h = mk(t, { speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 } });
  assert.deepEqual(await groupSay(h.deps, '群主打'), { ok: true, outcome: 'delivered' });
  assert.equal(h.calls.length, 1); assert.deepEqual(h.calls[0].audience, { kind: 'group', id: 'g0' });
  const h2 = mk(t, { groupInput: { ...GIN, participation: 'quiet' }, speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 } });
  assert.deepEqual(await groupSay(h2.deps, '群不主打'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(h2.events()[0]), ['participation-quiet']);
  assert.equal(h2.calls.length, 0);
  const h3 = mk(t, { groupInput: { ...GIN, groupSentToday: 5 } });
  assert.deepEqual(await groupSay(h3.deps, '配额满'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(h3.events()[0]), ['group-quota']);
  const h4 = mk(t, { activeConversation: GROUP, speech: { sentThisRound: 0, sinceLastContactMin: 5, hour: 10 } });
  assert.deepEqual(await say(h4.deps, '主人冷却仍旧走 proactive'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(h4.events()[0]), ['cooldown']);
});
test('群坏 groupInput（缺省/null/数组/非对象）无会话信号：不许发、记 bad-input，不读 groupPolicy', async (t) => {
  for (const bad of [undefined, null, [], 'x', 7, true]) {
    const h = mk(t, { groupInput: bad, groupPolicy: { whitelisted: true } });
    assert.deepEqual(await groupSay(h.deps, '坏输入不冒泡'), { ok: true, outcome: 'deferred_by_policy' }, String(bad));
    assert.equal(h.calls.length, 0); assert.deepEqual(tagsOf(h.events()[0]), ['bad-input'], String(bad));
  }
});
test('person 主动：映射 acquaintance，60 分钟冷却生效，开关默认关', async (t) => {
  const policy = { ...DEFAULT_POLICY, acquaintanceEnabled: true };
  const ask = (deps, text) => M.perchSay({ text, to: 'person', target: 'p1' }, deps);
  const cool = mk(t, { policy, speech: { sentThisRound: 0, sinceLastContactMin: 30, hour: 10 } });
  assert.deepEqual(await ask(cool.deps, '还没到点'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(cool.events()[0]), ['cooldown']); assert.equal(cool.calls.length, 0);
  const ok = mk(t, { policy, speech: { sentThisRound: 0, sinceLastContactMin: 60, hour: 10 } });
  assert.deepEqual(await ask(ok.deps, '到点了'), { ok: true, outcome: 'delivered' });
  assert.equal(ok.calls.length, 1);
  const off = mk(t, { speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 } });
  assert.deepEqual(await ask(off.deps, '开关关着'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(off.events()[0]), ['switch-off']); assert.equal(off.calls.length, 0);
  const grp = mk(t, { speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 } });
  assert.deepEqual(await groupSay(grp.deps, '群冷却独立'), { ok: true, outcome: 'delivered' });
  const grpNo = mk(t, { groupInput: { ...GIN, hour: 2 }, speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 } });
  assert.deepEqual(await groupSay(grpNo.deps, '群静默时段'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(grpNo.events()[0]), ['quiet-hours']); assert.equal(grpNo.calls.length, 0);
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
  assert.deepEqual(await say(h.deps, '到了'), { ok: true, outcome: 'delivered' }); assert.equal(h.calls.length, 1); assert.equal(h.events().length, 3);
});
test('send 结果走 speechOutcomeOfDelivery：适配器三态 + 旧 stub 三态 + 抛错→unknown→delivery_unknown', async (t) => {
  const cases = [
    [async () => ({ ok: true, confirmed: true }), 'delivered', 1, 0, []],
    [async () => ({ ok: true }), 'delivery_unknown', 1, 0, []],
    [async () => ({ ok: false, error: 'x' }), 'blocked_by_platform', 0, 1, []],
    [async () => { throw new Error('boom'); }, 'delivery_unknown', 1, 0, []],
    [async () => ({ status: 'sent', messageId: 'm1' }), 'delivered', 1, 0, []],
    [async () => ({ status: 'failed', error: 'x', retcode: 100 }), 'blocked_by_platform', 0, 1, ['retcode:100']],
    [async () => ({ status: 'unknown' }), 'delivery_unknown', 1, 0, []],
  ];
  let n = 0;
  for (const [fn, want, consume, release, tags] of cases) {
    n += 1;
    let c = 0, r = 0;
    const h = mk(t, { activeConversation: GROUP, toolUseId: 'tu' + n, token: { acquire: () => true, release: () => r++, consume: () => c++ } });
    h.deps.send = async (p) => { h.calls.push(p); return fn(); };
    const out = await say(h.deps, 'x' + n);
    assert.equal(out.outcome, want, 'case ' + n);
    assert.equal(c, consume, 'consume ' + n); assert.equal(r, release, 'release ' + n);
    assert.equal(h.events().at(-1).body, 'outcome:' + want);
    assert.deepEqual(h.events().at(-1).tags, tags);
    assert.equal(h.idx().at(-1).outcome, want);
  }
});
test('24h 去重命中 → deferred_by_policy（tags duplicate-24h、不调 send、release token）；窗外照发', async (t) => {
  let rel = 0, con = 0;
  const h = mk(t, { activeConversation: GROUP, token: { acquire: () => true, release: () => rel++, consume: () => con++ } });
  assert.equal((await say(h.deps, '同文')).outcome, 'delivered'); h.deps.toolUseId = 'tu2';
  assert.deepEqual(await say(h.deps, '同文'), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(h.calls.length, 1); assert.equal(rel, 1); assert.equal(con, 1);
  const sup = h.events().find((e) => e.type === 'speech-suppressed');
  assert.equal(sup.id, 'tu2:intent'); assert.deepEqual(sup.tags, ['duplicate-24h']); assert.equal(sup.body, '同文');
  assert.equal(h.idx().at(-1).outcome, 'deferred_by_policy');
  const h2 = mk(t, { activeConversation: GROUP }); seedEv(h2, 'old:intent', 'speech-intent', '旧话', '2026-12-15T09:00:00Z');
  assert.equal((await say(h2.deps, '旧话')).outcome, 'delivered'); assert.equal(h2.calls.length, 1);
});
test('accountId 绑定事件 tags；不同 accountId 重入 denied 硬拒不写盘；旧无标签事件不拒', async (t) => {
  const h = mk(t, { activeConversation: GROUP, accountId: 'accA' });
  assert.equal((await say(h.deps, '带账号')).outcome, 'delivered');
  for (const id of ['tu1:intent', 'tu1:attempt', 'tu1:result']) {
    const e = h.events().find((x) => x.id === id);
    assert.equal(e.tags.includes('account:accA'), true, id);
  }
  const beforeEvents = h.events().length, beforeIdx = h.idx().length;
  assert.deepEqual(await say({ ...h.deps, accountId: 'accB' }, '带账号'), { ok: false, why: 'denied', message: '账号对不上' });
  assert.equal(h.events().length, beforeEvents); assert.equal(h.idx().length, beforeIdx);
  const deny = await say({ ...h.deps, toolUseId: 'tu2', accountId: 'accB' }, '换号话');
  assert.deepEqual(deny, { ok: false, why: 'denied', message: '账号对不上' });
  assert.equal(h.events().length, beforeEvents); assert.equal(h.idx().length, beforeIdx); assert.equal(h.calls.length, 1);
  const lv = mk(t, { accountId: 'accA' });
  assert.deepEqual(await say(lv.deps, '留条'), { ok: true, queued: true, intentId: 'tu1:intent' });
  const beforeLvEv = lv.events().length, beforeLvIdx = lv.idx().length;
  assert.deepEqual(await say({ ...lv.deps, accountId: 'accB' }, '留条'), { ok: false, why: 'denied', message: '账号对不上' });
  assert.equal(lv.events().length, beforeLvEv); assert.equal(lv.idx().length, beforeLvIdx);
  const h2 = mk(t, { activeConversation: GROUP, accountId: 'accA' });
  seedEv(h2, 'old:intent', 'speech-intent', '旧话', '2026-12-15T12:00:00Z');
  assert.deepEqual(await say(h2.deps, '旧话'), { ok: true, outcome: 'deferred_by_policy' });
  const sup = h2.events().find((e) => e.type === 'speech-suppressed');
  assert.deepEqual(sup.tags, ['duplicate-24h', 'account:accA']);
  const h3 = mk(t, { accountId: 'accA' });
  assert.deepEqual(await say(h3.deps, '留个条'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.equal(h3.events()[0].tags.includes('account:accA'), true);
  const h4 = mk(t, { activeConversation: GROUP, accountId: 'accA' });
  await say(h4.deps, '已发'); h4.deps.toolUseId = 'tu2';
  assert.equal((await say(h4.deps, '已发')).outcome, 'deferred_by_policy');
  assert.equal(h4.events().find((e) => e.type === 'speech-suppressed').tags.includes('account:accA'), true);
});
test('崩溃恢复：processing + attempt 无 result 不重投；有 result 读 outcome；无 attempt 可重试；账号不匹配拒', async (t) => {
  const fp = M.idemFingerprint({ text: '重试', to: 'owner' });
  const h = mk(t, { activeConversation: GROUP });
  seedEv(h, 'tu3:intent', 'speech-intent', '重试'); seedEv(h, 'tu3:attempt', 'delivery-attempt', '重试');
  M.appendIdem(h.indexFile, { toolUseId: 'tu3', fingerprint: fp, state: 'processing' });
  assert.deepEqual(await M.perchSay({ text: '重试', to: 'owner' }, { ...h.deps, toolUseId: 'tu3' }), { ok: true, outcome: 'delivery_unknown' }); assert.equal(h.calls.length, 0);
  seedEv(h, 'tu4:result', 'delivery-result', 'outcome:delivered'); M.appendIdem(h.indexFile, { toolUseId: 'tu4', fingerprint: fp, state: 'processing' });
  assert.deepEqual(await M.perchSay({ text: '重试', to: 'owner' }, { ...h.deps, toolUseId: 'tu4' }), { ok: true, outcome: 'delivered' }); assert.equal(h.calls.length, 0);
  seedEv(h, 'tu5:intent', 'speech-intent', '重试五'); M.appendIdem(h.indexFile, { toolUseId: 'tu5', fingerprint: M.idemFingerprint({ text: '重试五', to: 'owner' }), state: 'processing' });
  assert.equal((await M.perchSay({ text: '重试五', to: 'owner' }, { ...h.deps, toolUseId: 'tu5' })).outcome, 'delivered'); assert.equal(h.calls.length, 1);
  const h2 = mk(t, { activeConversation: GROUP, accountId: 'accA' });
  h2.ledger.append({ id: 'tu6:attempt', turn_id: 'tools', type: 'delivery-attempt', ts: NOW, body: 'x', tags: ['account:accB'], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  M.appendIdem(h2.indexFile, { toolUseId: 'tu6', fingerprint: M.idemFingerprint({ text: 'x', to: 'owner' }), state: 'processing' });
  assert.deepEqual(await M.perchSay({ text: 'x', to: 'owner' }, { ...h2.deps, toolUseId: 'tu6' }), { ok: false, why: 'denied', message: '账号对不上' });
});
test('sticker：校验顺序、成功写 intent、幂等、contact 拒绝不写 intent、20/h', async (t) => {
  const base = { stickerCatalog: ['a', 'b'], channelCaps: { sticker: true }, activeConversation: { audience: { kind: 'owner', id: null } } };
  const h = mk(t, base);
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h.deps), { ok: true });
  const e = h.events(); assert.equal(e.length, 1); assert.equal(e[0].type, 'speech-intent'); assert.deepEqual(e[0].tags, ['sticker']);
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h.deps), { ok: true }); assert.equal(h.events().length, 1);
  assert.deepEqual(await M.perchSticker({ name: 'zzz' }, h.deps), { ok: false, why: 'unknown-sticker', message: '没有这个表情', available: ['a', 'b'] });
  assert.equal((await M.perchSticker({ name: 'a' }, { ...h.deps, activeConversation: null })).why, 'no-conversation');
  assert.equal((await M.perchSticker({ name: 'a' }, { ...h.deps, channelCaps: { sticker: false } })).why, 'sticker-unsupported');
  const h3 = mk(t, { ...base, contact: { records: [{ kind: 'stop', audience: 'owner', ts: 1, reason: 'block' }] } });
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h3.deps), { ok: true, outcome: 'deferred_by_policy' }); assert.equal(h3.events().length, 0);
  const nowMs = Date.parse(NOW);
  const fill = (hh, n, old) => { for (let i = 0; i < n; i++) seedSticker(hh, 's' + old + i, new Date(nowMs - (old ? 61 : 30) * 60000).toISOString()); };
  const h4 = mk(t, base); fill(h4, 20, 0);
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h4.deps), { ok: false, why: 'hourly-limit', message: '这个小时发表情太多了' });
  const h5 = mk(t, base); fill(h5, 19, 0); fill(h5, 1, 1);
  assert.deepEqual(await M.perchSticker({ name: 'a' }, h5.deps), { ok: true }); assert.equal(h5.events().length, 61);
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
  const idx = M.readIdemIndex(h.indexFile); assert.equal(idx.length, 1); assert.equal('content' in idx[0], false);
  assert.equal(M.appendIdem(h.indexFile, { toolUseId: 'y', fingerprint: fp, state: 'bogus' }), false);
});
test('幂等结果与 activeConversation 无关；contact 拒绝 say；person→ownerId 归一留话；token 异常兜底释放', async (t) => {
  const h = mk(t, { activeConversation: GROUP });
  const args = { text: '幂等结果应保持', to: 'owner' };
  const first = await M.perchSay(args, h.deps);
  assert.deepEqual(first, { ok: true, outcome: 'delivered' });
  assert.deepEqual(await M.perchSay(args, { ...h.deps, activeConversation: null }), first);
  const h2 = mk(t);
  const q = await M.perchSay(args, h2.deps);
  assert.deepEqual(await M.perchSay(args, { ...h2.deps, activeConversation: GROUP }), q);
  assert.deepEqual(q, { ok: true, queued: true, intentId: 'tu1:intent' }); assert.equal(h2.calls.length, 0);
  const hc = mk(t, { activeConversation: GROUP, contact: { records: [{ kind: 'stop', audience: 'owner', ts: 1, reason: 'block' }] } });
  assert.deepEqual(await say(hc.deps, '被挡'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(hc.events()[0].tags, ['contact']);
  const h3 = mk(t, { ownerId: 'owner-1' });
  assert.deepEqual(await M.perchSay({ text: '归一', to: 'person', target: 'owner-1' }, h3.deps), { ok: true, queued: true, intentId: 'tu1:intent' });
  let rel = 0; const h4 = mk(t, { activeConversation: GROUP, token: { acquire: () => true, release: () => rel++ } });
  Object.defineProperty(h4.deps, 'speech', { get() { throw new Error('boom'); } });
  assert.equal((await say(h4.deps, '炸')).why, 'internal'); assert.equal(rel, 1);
});
test('sticker 库模式：name/id 命中、缺 id 坏条目 denied、unknown+available、no-conversation、stickerScope 覆盖', async (t) => {
  const lib = [
    { id: 'st_aaaaaaaaaaaaaaaa', fingerprint: 'a', label: '猫', scope: 'owner', visibility: 'owner' },
    { id: 'st_bbbbbbbbbbbbbbbb', fingerprint: 'b', label: '群图', scope: 'group:g0', visibility: 'group:g0' },
    { id: 'st_cccccccccccccccc', fingerprint: 'c', label: '私图', scope: 'private:p1', visibility: 'person:p1' },
  ];
  const base = { stickerLibrary: lib, channelCaps: { sticker: true }, activeConversation: { audience: { kind: 'group', id: 'g0' } } };
  assert.ok(M.SAY_TOOL_WHY.includes('no-sticker'));
  const h = mk(t, base);
  assert.deepEqual(await M.perchSticker({ name: '猫' }, h.deps), { ok: true });
  const e = h.events(); assert.equal(e.length, 1); assert.equal(e[0].id, 'tu1:intent'); assert.equal(e[0].body, 'st_aaaaaaaaaaaaaaaa'); assert.deepEqual(e[0].tags, ['sticker']); assert.deepEqual(e[0].audience, { kind: 'group', id: 'g0' });
  const h2 = mk(t, base);
  assert.deepEqual(await M.perchSticker({ name: 'st_bbbbbbbbbbbbbbbb' }, h2.deps), { ok: true }); assert.equal(h2.events()[0].body, 'st_bbbbbbbbbbbbbbbb');
  const h3 = mk(t, base);
  assert.deepEqual(await M.perchSticker({ name: '私图' }, h3.deps), { ok: true }); assert.equal(h3.events()[0].body, 'st_cccccccccccccccc');
  const hb = mk(t, { ...base, stickerLibrary: [{ fingerprint: 'x', label: '坏图' }] });
  assert.deepEqual(await M.perchSticker({ name: '坏图' }, hb.deps), { ok: false, why: 'denied', message: '这张表情现在用不了' }); assert.equal(hb.events().length, 0);
  const h4 = mk(t, base);
  const u = await M.perchSticker({ name: '不存在' }, h4.deps);
  assert.equal(u.why, 'unknown-sticker'); assert.deepEqual(u.available, ['猫', '群图', '私图']); assert.equal(h4.events().length, 0);
  assert.equal((await M.perchSticker({ name: '猫' }, { ...h.deps, activeConversation: null })).why, 'no-conversation');
  assert.equal((await M.perchSticker({ name: 7 }, h.deps)).why, 'bad-args');
  const hp = mk(t, { ...base, activeConversation: { audience: { kind: 'person', id: 'p1' } } });
  assert.deepEqual(await M.perchSticker({ name: '私图' }, hp.deps), { ok: true });
  const ho = mk(t, { ...base, activeConversation: { audience: { kind: 'owner', id: null } } });
  assert.deepEqual(await M.perchSticker({ name: '猫' }, ho.deps), { ok: true });
  // 主人私聊带 ownerId 时按 private:<ownerId> 识别私聊来源表情（主人自己的表情包可用），不再固定成 private:owner
  const hoo = mk(t, { ...base, ownerId: 'p1', activeConversation: { audience: { kind: 'owner', id: null } } });
  assert.deepEqual(await M.perchSticker({ name: '私图' }, hoo.deps), { ok: true });
  assert.equal(hoo.events()[0].body, 'st_cccccccccccccccc');
  const hooPick = mk(t, { ...base, ownerId: 'p1', stickerLibrary: [lib[2]], activeConversation: { audience: { kind: 'owner', id: null } } });
  assert.deepEqual(await M.perchSticker({}, hooPick.deps), { ok: true });
  assert.equal(hooPick.events()[0].body, 'st_cccccccccccccccc');
  const hs = mk(t, { ...base, stickerScope: 'private:p1' });
  assert.deepEqual(await M.perchSticker({ name: '私图' }, hs.deps), { ok: true });
});
test('sticker 发送不按来源/群限制；remove=true 真删且不发；collect=true 收当前消息图片', async (t) => {
  const lib = [
    { id: 'st_gggggggggggggggg', fingerprint: 'g', label: '蓝发女仆', scope: 'group:g0', visibility: 'group:g0', relPath: 'media/stickers/20261224/st_gggggggggggggggg_inbound.gif', mime: 'image/gif' },
    { id: 'st_pppppppppppppppp', fingerprint: 'p', label: '别家私图', scope: 'private:p2', visibility: 'person:p2', relPath: 'media/stickers/20261224/p.png', mime: 'image/png' },
    { id: 'st_qqqqqqqqqqqqqqqq', fingerprint: 'q', label: '别的群', scope: 'group:g2', visibility: 'group:g2', relPath: 'media/stickers/20261224/q.gif', mime: 'image/gif' },
  ];
  const base = { stickerLibrary: lib, channelCaps: { send: ['image'] }, ownerId: 'p1', activeConversation: { audience: { kind: 'owner', id: null } } };
  const h = mk(t, base);
  const r = await M.perchSticker({ name: '蓝发女仆' }, h.deps);
  assert.equal(r.ok, true); assert.equal(r.degraded, 'image'); assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].text, '[图片]media/stickers/20261224/st_gggggggggggggggg_inbound.gif');
  const h2 = mk(t, base);
  assert.equal((await M.perchSticker({ name: '别家私图' }, h2.deps)).ok, true);
  assert.equal(h2.calls[0].text, '[图片]media/stickers/20261224/p.png');
  const h3 = mk(t, { ...base, stickerLibrary: [lib[2]], activeConversation: { audience: { kind: 'person', id: 'p9' } } });
  const r3 = await M.perchSticker({}, h3.deps);
  assert.equal(r3.ok, true); assert.equal(h3.calls[0].text, '[图片]media/stickers/20261224/q.gif');
  const removed = [];
  const h4 = mk(t, { ...base, removeSticker: async (id) => { removed.push(id); return { ok: true, removed: true }; } });
  assert.deepEqual(await M.perchSticker({ name: '蓝发女仆', remove: true }, h4.deps), { ok: true, removed: true, stickerId: lib[0].id });
  assert.deepEqual(removed, [lib[0].id]); assert.equal(h4.events().length, 0); assert.equal(h4.calls.length, 0);
  assert.deepEqual(await M.perchSticker({ name: '不存在', remove: true }, h4.deps), { ok: false, why: 'unknown-sticker', message: '没有这个表情' });
  assert.equal((await M.perchSticker({ remove: true }, h4.deps)).why, 'bad-args');
  assert.deepEqual(await M.perchSticker({ name: '别的群', remove: true }, h3.deps), { ok: false, why: 'sticker-unsupported', message: '现在删不了表情' });
  const h5 = mk(t, { ...base, removeSticker: async () => ({ ok: false, why: 'io' }) });
  assert.deepEqual(await M.perchSticker({ name: '蓝发女仆', remove: true }, h5.deps), { ok: false, why: 'io', message: '没删成' });
  const collected = [];
  const hc = mk(t, { ...base, collectSticker: async (o) => { collected.push(o); return { ok: true, collected: 1, stickerIds: ['st_new'], message: '收进表情库 1 张（猫猫）' }; } });
  assert.deepEqual(await M.perchSticker({ collect: true, label: ' 猫猫 ' }, hc.deps), { ok: true, collected: 1, stickerIds: ['st_new'], message: '收进表情库 1 张（猫猫）' });
  assert.deepEqual(collected, [{ label: '猫猫' }]); assert.equal(hc.events().length, 0); assert.equal(hc.calls.length, 0);
  assert.equal((await M.perchSticker({ collect: true, label: 7 }, hc.deps)).why, 'bad-args');
  assert.equal((await M.perchSticker({ collect: true, remove: true }, hc.deps)).why, 'bad-args');
  const hc2 = mk(t, { ...base, collectSticker: async () => ({ ok: false, why: 'no-image', message: '这条消息里没有能收的图片' }) });
  assert.deepEqual(await M.perchSticker({ collect: true }, hc2.deps), { ok: false, why: 'no-image', message: '这条消息里没有能收的图片' });
  const hc3 = mk(t, { ...base, collectSticker: undefined });
  assert.deepEqual(await M.perchSticker({ collect: true }, hc3.deps), { ok: false, why: 'sticker-unsupported', message: '现在收不了表情' });
});

test('sticker 库模式：降级发图、pickSticker 无 name、no-sticker、unsupported、20/h、幂等、contact、onStickerUsed', async (t) => {
  const lib = [
    { id: 'st_aaaaaaaaaaaaaaaa', fingerprint: 'a', label: '猫', scope: 'owner', visibility: 'owner', relPath: 'media/stickers/20261216/st_aaaaaaaaaaaaaaaa_qq.png' },
    { id: 'st_bbbbbbbbbbbbbbbb', fingerprint: 'b', label: '狗', scope: 'owner', visibility: 'owner', lastUsedAt: 5, mime: 'image/png' },
  ];
  const base = { stickerLibrary: lib, activeConversation: { audience: { kind: 'owner', id: null } } };
  const h = mk(t, { ...base, channelCaps: { sticker: true } });
  assert.deepEqual(await M.perchSticker({}, h.deps), { ok: true }); assert.equal(h.events()[0].body, 'st_aaaaaaaaaaaaaaaa');
  const hx = mk(t, { ...base, stickerLibrary: [], channelCaps: { sticker: true } });
  assert.deepEqual(await M.perchSticker({}, hx.deps), { ok: false, why: 'no-sticker', message: '现在没有能发的表情' }); assert.equal(hx.events().length, 0);
  const used = [];
  const hi = mk(t, { ...base, channelCaps: { send: ['image'] }, onStickerUsed: (id) => { used.push(id); } });
  assert.deepEqual(await M.perchSticker({ name: '猫' }, hi.deps), { ok: true, degraded: 'image', stickerId: 'st_aaaaaaaaaaaaaaaa', outcome: 'delivered' });
  assert.equal(hi.calls.length, 1, 'image 降级必须真正调用 send'); assert.equal(hi.calls[0].text, '[图片]media/stickers/20261216/st_aaaaaaaaaaaaaaaa_qq.png');
  const ie = hi.events(); assert.deepEqual(ie.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
  assert.deepEqual(ie[0].tags, ['sticker', 'image-fallback']); assert.equal(ie[0].body, 'media/stickers/20261216/st_aaaaaaaaaaaaaaaa_qq.png'); assert.deepEqual(used, ['st_aaaaaaaaaaaaaaaa']);
  assert.deepEqual(await M.perchSticker({ name: '猫' }, hi.deps), { ok: true, degraded: 'image', stickerId: 'st_aaaaaaaaaaaaaaaa', outcome: 'delivered' }); assert.equal(hi.events().length, 3); assert.equal(hi.calls.length, 1); assert.equal(used.length, 1);
  const failCalls = [];
  const hfail = mk(t, { ...base, channelCaps: { send: ['image'] }, send: async (p) => { failCalls.push(p); return { ok: false, error: 'x' }; } });
  assert.deepEqual(await M.perchSticker({ name: '猫' }, hfail.deps), { ok: true, degraded: 'image', stickerId: 'st_aaaaaaaaaaaaaaaa', outcome: 'blocked_by_platform' });
  assert.deepEqual(hfail.events().map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
  assert.equal(hfail.events()[2].body, 'outcome:blocked_by_platform');
  assert.equal(failCalls.length, 1); assert.deepEqual(await M.perchSticker({ name: '猫' }, hfail.deps), { ok: true, degraded: 'image', stickerId: 'st_aaaaaaaaaaaaaaaa', outcome: 'blocked_by_platform' }); assert.equal(failCalls.length, 1, '已发送失败的重放不重复发');
  const hu = mk(t, { ...base, channelCaps: { send: [] } });
  assert.deepEqual(await M.perchSticker({ name: '猫' }, hu.deps), { ok: false, why: 'sticker-unsupported', message: '这个渠道发不了表情' });
  const hlim = mk(t, { ...base, channelCaps: { send: ['image'] } });
  for (let i = 0; i < 20; i++) seedSticker(hlim, 's' + i, new Date(Date.parse(NOW) - 60000).toISOString(), i === 0 ? ['sticker', 'image-fallback'] : ['sticker']);
  assert.equal((await M.perchSticker({ name: '猫' }, hlim.deps)).why, 'hourly-limit');
  const hc = mk(t, { ...base, channelCaps: { sticker: true }, contact: { records: [{ kind: 'stop', audience: 'owner', ts: 1, reason: 'block' }] } });
  assert.deepEqual(await M.perchSticker({ name: '猫' }, hc.deps), { ok: true, outcome: 'deferred_by_policy' }); assert.equal(hc.events().length, 0);
  const ht = mk(t, { ...base, channelCaps: { sticker: true }, onStickerUsed: () => { throw new Error('x'); } });
  assert.deepEqual(await M.perchSticker({ name: '猫' }, ht.deps), { ok: true });
});

test('主人 QQ 可用且无活跃会话：perch_say 直接发主人 QQ 不落留话；主人互动回合不受冷却；通道不可用才留话', async (t) => {
  const h = mk(t, { ownerQqReady: true, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 } });
  assert.deepEqual(await say(h.deps, '直接发'), { ok: true, outcome: 'delivered' });
  assert.equal(h.calls.length, 1); assert.deepEqual(h.calls[0].audience, { kind: 'owner', id: null });
  const evs = h.events();
  assert.deepEqual(evs.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
  assert.equal(evs.some((e) => Array.isArray(e.tags) && (e.tags.includes('leave') || e.tags.includes('no-active-conversation'))), false);
  // 主人正在本会话直接说话（互动回合）：发到主人 QQ 是应答，不被冷却挡住
  const h2 = mk(t, { ownerQqReady: true, ownerInteractive: true, speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 } });
  assert.deepEqual(await say(h2.deps, '（叹气）给你看'), { ok: true, outcome: 'delivered' });
  assert.equal(h2.calls.length, 1); assert.equal(h2.calls[0].text, '（叹气）给你看');
  // 非互动回合：仍走主动说话策略（冷却时 deferred，不发也不留话）
  const h3 = mk(t, { ownerQqReady: true, speech: { sentThisRound: 0, sinceLastContactMin: 1, hour: 10 } });
  assert.deepEqual(await say(h3.deps, '冷启动'), { ok: true, outcome: 'deferred_by_policy' });
  assert.equal(h3.calls.length, 0);
  // QQ 通道不可用：保持留话
  const h4 = mk(t);
  assert.deepEqual(await say(h4.deps, '留话'), { ok: true, queued: true, intentId: 'tu1:intent' });
  assert.equal(h4.calls.length, 0);
  assert.deepEqual(h4.events()[0].tags, ['leave', 'to:owner', 'no-active-conversation']);
});


test('G14：perchSay 群与主人主动都按 minute 判静默时段', async (t) => {
  const policy = { quietStartMin: 22 * 60 + 30, quietEndMin: 7 * 60 + 30 };
  const h1 = mk(t, { groupPolicy: policy, groupInput: { ...GIN, hour: 22, minute: 22 * 60 + 29 } });
  assert.deepEqual(await groupSay(h1.deps, '群放行'), { ok: true, outcome: 'delivered' });
  const h2 = mk(t, { groupPolicy: policy, groupInput: { ...GIN, hour: 22, minute: 22 * 60 + 30 } });
  assert.deepEqual(await groupSay(h2.deps, '群静默'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(h2.events()[0]), ['quiet-hours']);
  const ownerPolicy = { ...DEFAULT_POLICY, ownerExempt: false, quietStartMin: 22 * 60 + 30, quietEndMin: 7 * 60 + 30 };
  const h3 = mk(t, { activeConversation: GROUP, policy: ownerPolicy, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 22, minute: 22 * 60 + 29 } });
  assert.deepEqual(await say(h3.deps, '主人放行'), { ok: true, outcome: 'delivered' });
  const h4 = mk(t, { activeConversation: GROUP, policy: ownerPolicy, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 22, minute: 22 * 60 + 30 } });
  assert.deepEqual(await say(h4.deps, '主人静默'), { ok: true, outcome: 'deferred_by_policy' });
  assert.deepEqual(tagsOf(h4.events()[0]), ['quiet-hours']);
});
