// wire/7a · indexowner 接线：owner-only 路由 /perch/api/owner-alias（GET 审计读 / POST 别名确认或拒绝）。
// 写入口用 indexowner.indexProposalProblems / proposalUsage 校验显式提案 → 只追加 entity-alias-confirmed/rejected（source owner）→
// indexing.aliasTable / graph / catalog 读侧生效；GET 用 aliasProposalEvents / indexCorrections。临时目录 + 合成账本，不联网不触模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { validateEvent } from '../../src/event.js';
import { aliasTable } from '../../src/indexing.js';
import { herSpeak, writeDiary } from '../../src/capture.js';
import { tombstoneEvent } from '../../src/amend.js';

const PATH = '/perch/api/owner-alias', CATALOG = '/perch/api/catalog';
const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'o1' };
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'g1' };
const UNAUTH = { authenticated: false, viewer: 'owner', instanceId: 'x' };
const AT = () => new Date('2026-12-20T09:00:00.000Z');

function routesOf(config) {
  const routes = [];
  const ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx, config);
  return Object.fromEntries(routes.map((r) => [r.path, r]));
}
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
async function call(route, method, body, peer, path = PATH) {
  const res = freshRes();
  const raw = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  await route.handler({ method, url: path, body: raw }, res, peer);
  return { s: res.statusCode, h: res.headers, j: res.body ? JSON.parse(res.body) : null };
}
const post = (route, body, peer = OWNER) => call(route, 'POST', body, peer);
const raw = (file) => readFileSync(file, 'utf8');
const byId = (file) => new Map(readEvents(file).map((e) => [e.id, e]));

function fixture(t, extraConfig = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-wire7a-indexowner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  // 合成账本：她的原话 + 别人的一句 + 一条日记（不可当原文依据）。
  const said = herSpeak({ file, id: 'ev-said', body: '林檎今天在窗边晒太阳', now: AT });
  const other = openLedger({ file }).append({
    id: 'ev-other', turn_id: 'capture', type: 'see', action: 'see', ts: '2026-12-20T09:00:00.000Z', body: '别人说：那只猫叫阿林',
    source: { kind: 'other', person_id: 'p-1' }, audience: { kind: 'owner', id: null },
  });
  const diary = writeDiary({ file, id: 'ev-diary', body: '日记里也提到林檎', now: AT });
  const before = raw(file);
  const routes = routesOf({ ledgerFile: file, ownerId: '900000001', ...extraConfig });
  const route = routes[PATH];
  assert.ok(route && route.kind === 'exact' && typeof route.handler === 'function', '新路由 exact 注册');
  return { dir, file, before, route, routes, said, other, diary };
}

test('owner confirm：校验过的显式提案 → 只追加 entity-alias-confirmed（source owner，不伪装成她的判断）；目录/别名表读到生效；旧账不动', async (t) => {
  const h = fixture(t);
  const beforeAlias = aliasTable(readEvents(h.file)).aliases;
  assert.equal(Object.hasOwn(beforeAlias, '阿林'), false);
  const r = await post(h.route, { op: 'confirm', alias: '阿林', canonical: '林檎', input_refs: [h.other.id, h.said.id] });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(r.h['cache-control'], 'no-store');
  assert.equal(r.j.ok, true);
  assert.equal(r.j.status, 'confirmed');
  assert.equal(r.j.usage, 'deterministic');
  assert.match(r.j.eventId, /^owner-alias:/);
  assert.equal(r.j.seq, 4);
  // 只追加：旧 3 行逐字节不动，只多一行。
  const after = raw(h.file);
  assert.ok(after.startsWith(h.before), '旧事件一个字节都不动');
  const added = after.slice(h.before.length).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(added.length, 1);
  const ev = added[0];
  assert.equal(validateEvent(ev).ok, true);
  assert.deepEqual(Object.keys(ev).sort(), ['action', 'audience', 'body', 'body_hash', 'fidelity', 'id', 'inferred', 'prev_hash', 'recorded_at', 'refs', 'self_hash', 'seq', 'source', 'tags', 'taint', 'taint_refs', 'ts', 'turn_id', 'type']);
  assert.equal(ev.id, r.j.eventId);
  assert.equal(ev.type, 'entity-alias-confirmed');
  assert.equal(ev.action, 'do');
  assert.equal(ev.turn_id, 'owner-alias');
  assert.deepEqual(ev.source, { kind: 'owner', person_id: null }, '主人发起的数据纠错，不伪装成 her 的判断');
  assert.deepEqual(ev.audience, { kind: 'owner', id: null });
  assert.deepEqual(JSON.parse(ev.body), { alias: '阿林', canonical: '林檎' });
  assert.deepEqual(ev.refs, [h.other.id, h.said.id], '原文依据逐条落 refs');
  assert.ok(ev.tags.includes('index-proposal') && ev.tags.includes('index-field:alias') && ev.tags.includes('index-source:explicit') && ev.tags.includes('index-status:confirmed'));
  assert.equal(openLedger({ file: h.file }).verifyChain().ok, true);
  // 写侧消费：indexing.aliasTable 从账本事件拼出别名表（后写覆盖；confirmed 设置）。
  const events = readEvents(h.file);
  assert.equal(aliasTable(events).aliases['阿林'], '林檎');
  // 下游读侧消费：/perch/api/catalog 的 aliases 跟着变（owner 可见）。
  const cat = await call(h.routes[CATALOG], 'GET', undefined, OWNER, CATALOG);
  assert.equal(cat.s, 200);
  assert.equal(cat.j.ok, true);
  assert.equal(cat.j.aliases['阿林'], '林檎', '目录读侧的 aliases 来自账本上的别名事件');
  // 客人读侧看不到 owner scope 的纠错事件 → 别名表不生效（ACL 不扩）。
  const catGuest = await call(h.routes[CATALOG], 'GET', undefined, GUEST, CATALOG);
  assert.equal(catGuest.s, 200);
  assert.equal(Object.hasOwn(catGuest.j.aliases ?? {}, '阿林'), false, 'owner scope 的别名事件不进 guest 读侧');
  // GET 审计读：可见集上的生效别名表 + aliasProposalEvents 收的提案事件。
  const g = await call(h.route, 'GET', undefined, OWNER);
  assert.equal(g.s, 200);
  assert.equal(g.j.ok, true);
  assert.equal(g.j.aliases['阿林'], '林檎');
  assert.deepEqual(g.j.proposals.map((p) => [p.id, p.seq, p.type, p.refs]), [[ev.id, 4, 'entity-alias-confirmed', [h.other.id, h.said.id]]]);
  assert.deepEqual(g.j.corrections, []);
  assert.equal(g.s, 200);
});

test('reject 撤销别名 + 后写覆盖：先 confirm → reject 后 aliasTable 不再有；再 confirm 又生效；GET 按 seq 列出提案；indexCorrections 读侧也返回既有纠错事件', async (t) => {
  const h = fixture(t);
  const c1 = await post(h.route, { op: 'confirm', alias: '阿林', canonical: '林檎', input_refs: [h.other.id] });
  assert.equal(c1.s, 200);
  assert.equal(aliasTable(readEvents(h.file)).aliases['阿林'], '林檎');
  const r = await post(h.route, { op: 'reject', alias: '阿林', input_refs: [h.other.id] });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(r.j.status, 'rejected');
  assert.equal(r.j.usage, 'unusable', 'rejected 提案不作为确定性检索证据');
  let events = readEvents(h.file);
  assert.equal(Object.hasOwn(aliasTable(events).aliases, '阿林'), false, 'rejected 删除别名（后写覆盖）');
  const rejectedEv = events.find((e) => e.id === r.j.eventId);
  assert.equal(rejectedEv.type, 'entity-alias-rejected');
  assert.deepEqual(JSON.parse(rejectedEv.body), { alias: '阿林' });
  assert.equal(rejectedEv.source.kind, 'owner');
  // 旧事件仍原样在账上（没有改旧行）。
  assert.equal(byId(h.file).get(c1.j.eventId).type, 'entity-alias-confirmed');
  // 再 confirm：别名回来。
  const c2 = await post(h.route, { op: 'confirm', alias: '阿林', canonical: '林檎', input_refs: [h.said.id] });
  assert.equal(c2.s, 200);
  events = readEvents(h.file);
  assert.equal(aliasTable(events).aliases['阿林'], '林檎');
  assert.equal(byId(h.file).get(r.j.eventId).type, 'entity-alias-rejected', '旧 rejected 事件没被删改');
  // 生效的别名可改映射（后写覆盖）。
  const c3 = await post(h.route, { op: 'confirm', alias: '阿林', canonical: '小橘', input_refs: [h.said.id] });
  assert.equal(c3.s, 200);
  assert.equal(aliasTable(readEvents(h.file)).aliases['阿林'], '小橘');
  // 补一条合成 index-correction 事件：GET 的 corrections 读侧（indexowner.indexCorrections）照常返回，不改账。
  setIdxCorrection(h);
  const before = raw(h.file);
  const g = await call(h.route, 'GET', undefined, OWNER);
  assert.equal(g.s, 200);
  assert.deepEqual(g.j.proposals.map((p) => p.type), ['entity-alias-confirmed', 'entity-alias-rejected', 'entity-alias-confirmed', 'entity-alias-confirmed']);
  assert.deepEqual(g.j.corrections.map((c) => [c.id, c.seq, c.refs, c.body]), [['ev-ic-1', 8, ['ev-other'], '纠正说明']]);
  assert.equal(g.j.aliases['阿林'], '小橘');
  assert.equal(raw(h.file), before, 'GET 审计读不写账');
  assert.equal(openLedger({ file: h.file }).verifyChain().ok, true);
});
function setIdxCorrection(h) {
  openLedger({ file: h.file }).append({
    id: 'ev-ic-1', turn_id: 'owner-alias', type: 'index-correction', action: 'do', ts: '2026-12-20T09:05:00.000Z', body: '纠正说明',
    refs: [h.other.id], source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null },
  });
}

test('鉴权与方法：未认证 401、guest 403（GET/POST 都不行）、DELETE 405 + Allow: GET, POST；都不写账', async (t) => {
  const h = fixture(t);
  const good = { op: 'confirm', alias: '阿林', canonical: '林檎', input_refs: [h.other.id] };
  for (const [who, peer, s, reason] of [['未认证', UNAUTH, 401, 'unauthenticated'], ['空身份', {}, 401, 'unauthenticated'], ['非 owner', GUEST, 403, 'forbidden']]) {
    const r = await post(h.route, good, peer);
    assert.deepEqual([r.s, r.j.ok, r.j.reason], [s, false, reason], who);
    assert.equal(r.h['cache-control'], 'no-store', who);
    const g = await call(h.route, 'GET', undefined, peer);
    assert.deepEqual([g.s, g.j.ok, g.j.reason], [s, false, reason], who + ' GET');
    assert.equal(raw(h.file), h.before, who + ' 不写账');
  }
  const del = await call(h.route, 'DELETE', undefined, OWNER);
  assert.deepEqual([del.s, del.h.allow, del.j.reason], [405, 'GET, POST', 'method-not-allowed']);
  const put = await call(h.route, 'PUT', good, OWNER);
  assert.deepEqual([put.s, put.h.allow], [405, 'GET, POST']);
  assert.equal(raw(h.file), h.before, '非 GET/POST 不写账');
});

test('负向：坏 op / alias / canonical / input_refs（缺、空、非串、不存在、日记、已删、owner 不可见的 person scope）→ 400；缺 store → 500；一律不写账', async (t) => {
  const h = fixture(t);
  // 一条 person 私聊（owner 默认不可见）和一条之后会被删的事件。
  const privEvent = openLedger({ file: h.file }).append({
    id: 'ev-priv', turn_id: 'inbound', type: 'utterance', action: 'say', ts: '2026-12-20T09:02:00.000Z', body: '私聊的话',
    source: { kind: 'other', person_id: 'p-9' }, audience: { kind: 'person', id: 'p-9' }, taint: 'untrusted', taint_refs: ['ev-priv:inbound'],
  });
  const doomed = openLedger({ file: h.file }).append({
    id: 'ev-doomed', turn_id: 't', type: 'utterance', action: 'say', ts: '2026-12-20T09:03:00.000Z', body: '将被删',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  });
  tombstoneEvent({ file: h.file, targetSeq: doomed.seq, reason: '测试', by: 'owner', confirm: true, now: AT });
  const snap = raw(h.file);
  const base = { op: 'confirm', alias: '阿林', canonical: '林檎', input_refs: [h.other.id] };
  const cases = [
    [{ ...base, op: 'delete' }, 'bad-op'], [{ ...base, op: undefined }, 'bad-op'], [{ ...base, op: 'CONFIRM' }, 'bad-op'],
    [{ ...base, alias: '' }, 'bad-alias'], [{ ...base, alias: '   ' }, 'bad-alias'], [{ ...base, alias: 1 }, 'bad-alias'], [{ ...base, alias: 'a'.repeat(201) }, 'bad-alias'],
    [{ ...base, canonical: '' }, 'bad-canonical'], [{ ...base, canonical: '   ' }, 'bad-canonical'], [{ ...base, canonical: '阿林' }, 'bad-canonical'], [{ ...base, canonical: 'a'.repeat(201) }, 'bad-canonical'], [{ ...base, canonical: undefined }, 'bad-canonical'],
    [{ ...base, input_refs: undefined }, 'bad-refs'], [{ ...base, input_refs: [] }, 'bad-refs'], [{ ...base, input_refs: 'ev-other' }, 'bad-refs'], [{ ...base, input_refs: ['ev-other', ''] }, 'bad-refs'], [{ ...base, input_refs: [1] }, 'bad-refs'],
    [{ ...base, input_refs: ['no-such-event'] }, 'bad-refs'],
    [{ ...base, input_refs: [h.diary.id] }, 'bad-refs'], // 日记不是原文依据
    [{ ...base, input_refs: [doomed.id] }, 'bad-refs'], // 已删
    [{ ...base, input_refs: [privEvent.id] }, 'bad-refs'], // owner 默认不可见的私聊
    [{ op: 'reject', alias: '阿林', input_refs: [h.diary.id] }, 'bad-refs'],
  ];
  for (const [body, reason] of cases) {
    const r = await post(h.route, body);
    assert.deepEqual([r.s, r.j.ok, r.j.reason], [400, false, reason], JSON.stringify(body));
    assert.equal(raw(h.file), snap, `被拒后不写账：${reason} ${JSON.stringify(body)}`);
  }
  // 坏 body（对象以外/空串）：ownerRoute 层 400 bad-json；不写账。
  for (const rawBody of ['', '[]', 'null', '"str"', 'not-json']) {
    const r = await post(h.route, rawBody);
    assert.equal(r.s, 400, rawBody);
    assert.equal(r.j.ok, false);
    assert.equal(raw(h.file), snap, `坏 body 不写账：${rawBody}`);
  }
  // 没有账本配置 → 500 no-store（POST）；GET 则回空三表。
  const routesNoStore = routesOf({ ownerId: '900000001' });
  const noStore = await post(routesNoStore[PATH], base);
  assert.deepEqual([noStore.s, noStore.j.ok, noStore.j.reason], [500, false, 'no-store']);
  const g0 = await call(routesNoStore[PATH], 'GET', undefined, OWNER);
  assert.deepEqual([g0.s, g0.j.ok, g0.j.aliases, g0.j.proposals, g0.j.corrections], [200, true, {}, [], []]);
  // 合法 reject 不需要 canonical（即使传了也不进事件正文）。
  const rejectWithCanonical = await post(h.route, { op: 'reject', alias: '阿林', canonical: '林檎', input_refs: [h.other.id] });
  assert.equal(rejectWithCanonical.s, 200);
  assert.deepEqual(JSON.parse(readEvents(h.file).find((e) => e.id === rejectWithCanonical.j.eventId).body), { alias: '阿林' });
});
