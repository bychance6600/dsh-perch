// core-233（B8）人物名动态跟随：入站带昵称/群名片 → 读取侧取最近一次见到的名字（改名跟着变）→ 实体页/星图/详情一致。
// 全部为合成假昵称、假名片、假 QQ 号、临时账本；不碰正式数据、不回填旧账。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { ingestInbound } from '../../src/inboundflow.js';
import { makeEvent, validateEvent } from '../../src/event.js';
import { personNames, readCatalog, readGraphSlice, resolveCatalogRef } from '../../src/catalogmap.js';
import { readGraphDisplay } from '../../src/graphdisplay.js';
import { inbound } from '../../src/qqadapter.js';
import { createQqInboundHandler } from '../../plugin/index.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';

const SELF = '100000001', OWNER = '900000001', G1 = '800000001', G2 = '800000002';
const P1 = '900000101', P2 = '900000102', P3 = '900000103', P4 = '900000104', OLD = '900000109';
const T0 = Date.parse('2026-12-19T01:00:00.000Z');
const iso = (min) => new Date(T0 + min * 60000).toISOString();
const T = (t) => ({ type: 'text', data: { text: t } });
const raw = (o = {}) => ({ post_type: 'message', message_type: 'group', group_id: G1, self_id: SELF, user_id: P1, message_id: 'm1', time: Math.floor(T0 / 1000), message: [T('合成正文')], sender: { user_id: P1, nickname: '合成昵称甲', card: '合成名片甲' }, ...o });
const evOf = (r) => { const x = inbound(r); assert.equal(x.ok, true); return x.event; };
const READER = { viewer: 'owner', instanceId: 'inst-core233' };

test('① 入站事件：sender.name/card → source.nickname/card；空/缺不写、其它字段不变、自己回流不带；validateEvent/makeEvent 接受', () => {
  const deps = { channel: 'qq', accountId: SELF, sourceKind: 'other', now: () => new Date(iso(0)) };
  const named = ingestInbound({ msg: evOf(raw()), deps: { ...deps, groupAccess: { [G1]: 'active' } } });
  const e = named.record;
  assert.equal(named.action, 'record');
  assert.ok(validateEvent(e).ok);
  assert.deepEqual(e.source, { kind: 'other', person_id: P1, nickname: '合成昵称甲', card: '合成名片甲' });
  const anon = ingestInbound({ msg: evOf(raw({ sender: { user_id: P1 } })), deps: { ...deps, groupAccess: { [G1]: 'active' } } }).record;
  assert.deepEqual(anon.source, { kind: 'other', person_id: P1 }, '空/缺不写');
  assert.equal('nickname' in anon.source || 'card' in anon.source, false);
  for (const k of ['id', 'ts', 'recorded_at', 'body', 'refs', 'tags', 'fidelity', 'audience', 'taint', 'taint_refs', 'inferred', 'action']) assert.deepEqual(e[k], anon[k], '其它字段不变：' + k);
  // 只要一项：名片、昵称各自独立；空白不算名字
  const nickOnly = ingestInbound({ msg: evOf(raw({ sender: { user_id: P1, nickname: '合成昵称丙', card: '   ' } })), deps: { ...deps, groupAccess: { [G1]: 'active' } } }).record;
  assert.deepEqual(nickOnly.source, { kind: 'other', person_id: P1, nickname: '合成昵称丙' });
  const cardOnly = ingestInbound({ msg: evOf(raw({ sender: { user_id: P1, card: '合成名片乙' } })), deps: { ...deps, groupAccess: { [G1]: 'active' } } }).record;
  assert.deepEqual(cardOnly.source, { kind: 'other', person_id: P1, card: '合成名片乙' });
  // 主人私聊也带名
  const own = ingestInbound({ msg: evOf(raw({ message_type: 'private', user_id: OWNER, sender: { user_id: OWNER, nickname: '合成主人昵称', card: '合成主人名片' } })), deps: { ...deps, sourceKind: undefined, ownerId: OWNER } }).record;
  assert.deepEqual(own.source, { kind: 'owner', person_id: OWNER, nickname: '合成主人昵称', card: '合成主人名片' });
  // 自己回流：her、不带名字
  const her = ingestInbound({ msg: evOf(raw({ user_id: SELF, sender: { user_id: SELF, nickname: '合成自己昵称', card: '合成自己名片' } })), deps: { ...deps, accountId: SELF } }).record;
  assert.deepEqual(her.source, { kind: 'her', person_id: null });
  // makeEvent / validateEvent 接受可选新字段；类型不对照常拒
  const minimal = { id: 'in:qq:acc:mk1', turn_id: 'inbound', type: 'utterance', action: 'say', ts: iso(0), body: '合成', refs: [], tags: [], source: { kind: 'other', person_id: P1, nickname: '合成昵称', card: '合成名片' }, audience: { kind: 'group', id: G1 }, taint: 'untrusted' };
  const made = makeEvent(minimal);
  assert.ok(validateEvent(made).ok);
  assert.deepEqual(made.source, minimal.source);
  for (const bad of [{ ...minimal.source, nickname: 7 }, { ...minimal.source, nickname: null }, { ...minimal.source, card: [] }]) {
    const v = validateEvent({ ...made, source: bad });
    assert.equal(v.ok, false); assert.ok(v.problems.some((p) => p.field === 'source'));
  }
});

test('② 真实入站路径：OneBot 原帧 → qqadapter → createQqInboundHandler → 账本；旧账原样不动、之后再收到才补名', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-c233-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledgerFile = join(dir, 'ledger.jsonl');
  const ledger = openLedger({ file: ledgerFile });
  // 旧账：没有 nickname/card 的历史事件（合成）
  const oldEvent = ledger.append(makeEvent({ id: 'old-1', turn_id: 'inbound', type: 'utterance', action: 'say', ts: iso(-10), body: '合成旧账', refs: [], tags: ['inbound'], fidelity: 'original', source: { kind: 'other', person_id: OLD }, audience: { kind: 'public', id: null }, taint: 'untrusted', inferred: false }));
  assert.equal('nickname' in oldEvent.source, false);
  const before = readFileSync(ledgerFile, 'utf8');
  const onEvent = createQqInboundHandler({ ledgerFile, groupAccess: { [G1]: 'active' }, ownerId: OWNER }, { accountId: SELF, client: null });
  assert.doesNotThrow(() => onEvent(evOf(raw({ message_id: 'n1' }))));
  assert.doesNotThrow(() => onEvent(evOf(raw({ message_id: 'n2', user_id: P2, sender: { user_id: P2, nickname: '合成昵称乙', card: '' } }))));
  assert.doesNotThrow(() => onEvent(evOf(raw({ message_id: 'n3', user_id: P3, sender: { user_id: P3 } }))));
  const after = readFileSync(ledgerFile, 'utf8');
  assert.equal(after.startsWith(before), true, '旧账那一行原样保留，没有回填');
  const evs = readEvents(ledgerFile);
  assert.equal(evs.length, 4);
  assert.deepEqual(evs[0], oldEvent);
  assert.deepEqual(evs[1].source, { kind: 'other', person_id: P1, nickname: '合成昵称甲', card: '合成名片甲' });
  assert.deepEqual(evs[2].source, { kind: 'other', person_id: P2, nickname: '合成昵称乙' });
  assert.deepEqual(evs[3].source, { kind: 'other', person_id: P3 });
  for (const e of evs) assert.ok(validateEvent(e).ok);
  const ch = openLedger({ file: ledgerFile }).verifyChain(); assert.equal(ch.ok, true); assert.equal(ch.entries, 4);
  // 读取侧：旧人 OLD 仍然没有名字；之后再收到 OLD 的一条消息（合成）才补上
  let n = personNames(evs); assert.equal(n.ok, true);
  assert.equal(n.names[P1], '合成名片甲'); assert.equal(n.names[P2], '合成昵称乙'); assert.equal(n.names[P3], undefined); assert.equal(n.names[OLD], undefined);
  onEvent(evOf(raw({ message_id: 'n4', user_id: OLD, sender: { user_id: OLD, nickname: '合成回归昵称', card: '' } })));
  n = personNames(readEvents(ledgerFile));
  assert.equal(n.names[OLD], '合成回归昵称', '旧人再现才补名');
  assert.equal(readFileSync(ledgerFile, 'utf8').startsWith(before), true, '仍旧账仍未被改写');
});

// 合成事件工厂（读侧/派生用）
const evt = (seq, source, audience = { kind: 'public', id: null }, min = seq, over = {}) => ({ seq, id: 'e' + seq, ts: iso(min), type: 'utterance', action: 'say', turn_id: 'inbound', body: '合成正文' + seq, refs: [], tags: ['inbound'], fidelity: 'original', source, audience, taint: 'untrusted', taint_refs: [], inferred: false, ...over });
const src = (pid, nickname, card) => ({ kind: 'other', person_id: pid, ...(nickname ? { nickname } : {}), ...(card ? { card } : {}) });

test('③ personNames：名片优先否则昵称；两者分别取最后非空；跨群/私聊；换名片/改名跟着变；旧事件与 her 无名', () => {
  assert.deepEqual(personNames(null), { ok: false, names: null });
  const events = [
    evt(1, src(P1)), // 旧事件无名
    evt(2, { ...src(P1, '合成昵称一', '合成名片一'), kind: 'her' }), // her 不取
    evt(3, src(P1, '合成昵称一', '合成名片一'), { kind: 'group', id: G1 }),
    evt(4, src(P2, '合成昵称二'), { kind: 'group', id: G2 }),
    evt(5, src(P2, '合成昵称二改'), { kind: 'group', id: G1 }), // 跨群改名（无名片）
    evt(6, src(P1, '合成昵称一新', '合成名片二'), { kind: 'person', id: P1 }), // 私聊里换名片
    evt(7, src(P1, '合成昵称又改', ''), { kind: 'group', id: G2 }), // 空名片不覆盖最后非空名片；昵称也不影响名片优先
    evt(8, src(P3, '合成昵称三', '合成名片三')), evt(9, src(P3, '合成昵称三改', '   ')), // 空白不覆盖
    evt(10, src(P4, undefined, '   ')), evt(11, src(P4)), evt(12, null), evt(13, 'bad'), evt(14, src('  ')),
  ];
  const r = personNames(events);
  assert.equal(r.ok, true);
  assert.equal(r.names[P1], '合成名片二');
  assert.equal(r.names[P2], '合成昵称二改');
  assert.equal(r.names[P3], '合成名片三');
  assert.equal(r.names[P4], undefined);
  const renamed = personNames([...events, evt(15, src(P1, '', '合成名片三')), evt(16, src(P2, '合成昵称二再改', ''))]);
  assert.equal(renamed.names[P1], '合成名片三', '再换名片跟着变');
  assert.equal(renamed.names[P2], '合成昵称二再改', '纯改名也跟着变');
  const frozen = events.map((e) => JSON.stringify(e)); const copy = personNames(events);
  assert.deepEqual(events.map((e) => JSON.stringify(e)), frozen, '不改入参'); assert.deepEqual(Object.keys(copy.names).sort(), Object.keys(r.names).sort());
  // 旧格式（只有 source.kind/person_id）不产生名字
  const oldOnly = personNames([evt(1, { kind: 'other', person_id: P1 }), evt(2, { kind: 'owner', person_id: OWNER })]);
  assert.deepEqual({ ...oldOnly.names }, {});
});

test('④ readCatalog / resolveCatalogRef：每个 person 附最近名字（无名不带 name 字段）；只看可见事件，不泄私聊名字', () => {
  const events = [
    evt(1, src(P1), undefined, 0), // 旧事件无名
    evt(2, src(P1, '合成昵称一', '合成名片一'), undefined, 1),
    evt(3, src(P1, '合成昵称一新', '合成名片二'), undefined, 2),
    evt(4, src(P2, '合成昵称二'), undefined, 3),
    evt(5, { kind: 'other', person_id: P2, nickname: '合成私密昵称', card: '合成私密名片' }, { kind: 'person', id: P2 }, 4), // 主人未获私聊授权 → 不可见
    evt(6, src(P3, '合成昵称四新'), undefined, 5),
    evt(7, src(P3, '合成昵称四', '合成名片四'), undefined, 6),
    evt(8, { ...src(P4, '合成她昵称', '合成她名片'), kind: 'her' }, undefined, 7),
  ];
  const cat = readCatalog(events, READER);
  assert.equal(cat.ok, true);
  const byId = Object.fromEntries(cat.people.map((p) => [p.personId, p]));
  assert.equal(byId[P1].name, '合成名片二', '换名片取最后非空 card');
  assert.equal(byId[P2].name, '合成昵称二', '不可见的私聊名片不泄漏、不覆盖可见名字');
  assert.equal(byId[P3].name, '合成名片四', '有非空名片则优先于更晚的昵称');
  assert.equal('name' in byId[P4], false, 'her 来源不产生名字：旧人保持未命名，不产生 name 字段');
  assert.equal(byId[P1].lastTs, iso(2));
  const ref = resolveCatalogRef(cat, P1);
  assert.equal(ref.ok, true); assert.equal(ref.kind, 'person'); assert.equal(ref.entry.name, '合成名片二');
  // guest 只见 public：看不到 owner 私聊授权范围，且没有 public 的 OWNER 不出现
  const guest = readCatalog(events, { viewer: 'guest', instanceId: 'inst-core233' });
  assert.equal(guest.people.some((p) => p.personId === P2 && p.name === '合成私密名片'), false);
  // 空目录形状不变
  const empty = readCatalog([], READER);
  assert.deepEqual(empty, { ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } });
});

test('⑤ 星图读取：人物节点带最近名字（跨日取整份可见账本的最新名），无名旧人不带 name；graphdisplay 透传', () => {
  const events = [
    evt(1, src(P1, '合成昵称一', '合成名片一'), undefined, 0),
    evt(2, src(P1, '合成昵称一', '合成名片二'), undefined, 1),
    evt(3, src(P2, '合成昵称二', '合成名片二'), undefined, 2),
    evt(4, src(P2, '合成昵称二', '合成次日名片'), undefined, 24 * 60 + 5), // 次日：不在 12-19 切片，但已是最近见到的名字
    evt(5, src(P3, undefined, undefined), undefined, 3), // 无名旧人
  ];
  const opts = { date: '2026-12-19', timeZone: 'UTC', now: T0 };
  const slice = readGraphSlice(events, READER, opts);
  assert.equal(slice.ok, true);
  const nodes = Object.fromEntries(slice.nodes.filter((n) => n.kind === 'person').map((n) => [n.personId, n]));
  assert.equal(nodes[P1].name, '合成名片二');
  assert.equal(nodes[P2].name, '合成次日名片', '改名后选中较早日期也显示最近见到的名字');
  assert.equal(nodes[P2].lastTs, iso(2), 'lastTs 仍按所选切片的可见记录，不因名字来源改动');
  assert.equal('name' in nodes[P3], false); assert.equal(nodes[P3].lastTs, iso(3));
  assert.equal(nodes[OLD], undefined);
  const disp = readGraphDisplay(events, READER, opts);
  assert.equal(disp.ok, true);
  const dnodes = Object.fromEntries(disp.nodes.filter((n) => n.kind === 'person').map((n) => [n.personId, n]));
  assert.equal(dnodes[P1].name, '合成名片二'); assert.equal(dnodes[P2].name, '合成次日名片'); assert.equal('name' in dnodes[P3], false);
});

// ───────────── 前端：实体页 / 星图列表 / 详情 / 悬停共用同一显示名口径 ─────────────
const SRC = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const G = '/perch/api/graph', C = '/perch/api/catalog', CR = '/perch/api/catalog-ref';
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (data) => ({ ok: true, status: 200, async json() { return data; } });
const find = (el, pred) => { if (!el || typeof el !== 'object') return null; if (Array.isArray(el)) { for (const c of el) { const r = find(c, pred); if (r) return r; } return null; } if (pred(el)) return el; return el.props ? find(el.props.children, pred) : null; };
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClassBtn = (el, cls) => find(el, (e) => e.type === 'button' && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const CAT = {
  ok: true,
  people: [{ personId: 'p1', lastTs: '2026-12-19T01:00:00.000Z', name: '名片旧' }, { personId: 'p2', lastTs: '2026-12-19T01:02:00.000Z', name: '名片二' }, { personId: 'p3', lastTs: '2026-12-19T01:03:00.000Z' }],
  aliases: { '别名周': 'p1' },
  impressions: [{ id: 'im1', ts: '2026-12-19T01:02:00.000Z', subject: 'p2', body: '合成印象关于二', refs: [], status: 'stated' }, { id: 'im2', ts: '2026-12-19T01:03:00.000Z', subject: 'p3', body: '合成印象关于三', refs: [], status: 'stated' }],
  self: { statements: [], boundaries: [], milestones: [] },
};
function mkGraph(over = {}) {
  return { ok: true, range: { date: '2026-12-19', timeZone: 'UTC', start: '2026-12-19T00:00:00.000Z', end: '2026-12-20T00:00:00.000Z' },
    stats: { totalNodes: 6, totalEdges: 0, byKind: { memory: 0, person: 4, entity: 2, milestone: 0 }, byEdgeKind: { revision: 0, contradiction: 0, source: 0 } },
    nodes: [
      { id: 'person:p1', personId: 'p1', kind: 'person', lastTs: '2026-12-19T01:00:00.000Z', name: '名片旧' },
      { id: 'person:p2', personId: 'p2', kind: 'person', lastTs: '2026-12-19T01:02:00.000Z', name: '名片二' },
      { id: 'person:p3', personId: 'p3', kind: 'person', lastTs: '2026-12-19T01:03:00.000Z' },
      { id: 'person:p4', personId: 'p4', kind: 'person', lastTs: '2026-12-19T01:04:00.000Z', name: '节点名' },
      { id: 'entity:im1', ref: 'im1', kind: 'entity', ts: '2026-12-19T01:02:00.000Z', subject: 'p2', body: '合成印象关于二', refs: [], status: 'stated' },
      { id: 'entity:im2', ref: 'im2', kind: 'entity', ts: '2026-12-19T01:03:00.000Z', subject: 'p3', body: '合成印象关于三', refs: [], status: 'stated' },
    ], edges: [], truncated: false, listPath: 'list', decorationNotNode: true, ...over };
}
function refOf(url) {
  const id = new URL('http://x' + url).searchParams.get('ref');
  if (id === 'p1') return { ok: true, kind: 'person', id: 'p1', entry: { personId: 'p1', lastTs: '2026-12-19T01:00:00.000Z', name: '名片旧' } };
  if (id === 'p2') return { ok: true, kind: 'person', id: 'p2', entry: { personId: 'p2', lastTs: '2026-12-19T01:02:00.000Z', name: '名片二' } };
  if (id === 'p3') return { ok: true, kind: 'person', id: 'p3', entry: { personId: 'p3', lastTs: '2026-12-19T01:03:00.000Z' } };
  for (const im of CAT.impressions) if (im.id === id) return { ok: true, kind: 'impression', id, entry: { ...im } };
  return { ok: false, kind: null, id: null, entry: null };
}
function fakeFetch(urls, over = {}) {
  return async (url) => { urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url === C) return resJ(over.catalog || CAT);
    if (url.startsWith(CR + '?')) return resJ(over.ref || refOf(url));
    if (url.startsWith(G + '?')) return resJ(over.graph || mkGraph());
    if (url.startsWith('/perch/api/bodies?')) return resJ({ ok: true, items: [], missing: [] });
    if (url.startsWith('/perch/api/sources?')) return resJ({ ok: true, items: [], missing: [] });
    return resJ({ ok: false });
  };
}
// 最简 vm 渲染器（同 uientities/uistar 测试的假 React 口径）+ 画布（供星图 StarKernel 悬停）
function boot() {
  let captured = null; const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  vm.runInNewContext(SRC, sandbox);
  const states = new Map(); let cur = null, main = null; const docEv = {};
  const doc = { hidden: false, head: { appendChild() {} }, createElement() { return { setAttribute() {}, textContent: '', remove() {} }; }, addEventListener(k, f) { (docEv[k] = docEv[k] || []).push(f); }, removeEventListener(k, f) { docEv[k] = (docEv[k] || []).filter((x) => x !== f); } };
  sandbox.document = doc;
  const ctx = new Proxy({}, { get(t, k) { if (k === 'createRadialGradient') return () => ({ addColorStop() {} }); if (typeof k !== 'string' || k === 'then') return undefined; return () => {}; }, set(t, k, v) { t[k] = v; return true; } });
  const ev = {};
  const canvas = { className: '', style: {}, width: 0, height: 0, getContext(kind) { return kind === '2d' ? ctx : null; }, getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 520 }; }, addEventListener(k, f) { (ev[k] = ev[k] || []).push(f); }, removeEventListener(k, f) { ev[k] = (ev[k] || []).filter((x) => x !== f); }, fire(k, e) { for (const f of (ev[k] || []).slice()) f(e); } };
  let rafId = 0, clock = 0; const rafQ = new Map();
  sandbox.requestAnimationFrame = (fn) => { const id = (rafId += 1); rafQ.set(id, fn); return id; };
  sandbox.cancelAnimationFrame = (id) => { rafQ.delete(id); };
  sandbox.performance = { now: () => clock };
  sandbox.ResizeObserver = class { observe() {} disconnect() {} };
  sandbox.window.matchMedia = () => ({ media: '', matches: true, addEventListener() {}, removeEventListener() {} });
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (type === 'canvas' && out.ref && typeof out.ref === 'object') out.ref.current = canvas; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api; const active = new Set();
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      active.add(el.type); let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children); return { type: el.type, props };
  }
  const render = (props) => { active.clear(); const out = node({ type: main.c, props: props || { api } }); for (const [t, s] of states) if (!active.has(t)) { for (const p of s.prev) p?.cleanup?.(); states.delete(t); } return out; };
  const settle = async (n = 4) => { for (let i = 0; i < n; i += 1) await tick(); return render(); };
  return { api, render, settle, sandbox, canvas };
}
async function enterEntities(r, urls, over = {}) {
  r.sandbox.fetch = fakeFetch(urls, over);
  let el = r.render({ api: r.api }); await tick(); el = r.render({ api: r.api });
  btn(el, '记忆图谱').props.onClick(); el = r.render({ api: r.api }); byClassBtn(el, 'perch-map-entities').props.onClick(); el = r.render({ api: r.api });
  return r.settle(4);
}
async function enterGraph(r, urls, over = {}) {
  r.sandbox.fetch = fakeFetch(urls, over);
  let el = r.render({ api: r.api }); await tick(); el = r.render({ api: r.api });
  btn(el, '记忆图谱').props.onClick(); el = r.render({ api: r.api }); btn(el, '星图').props.onClick(); el = r.render({ api: r.api });
  return r.settle(4);
}

test('⑥ 实体页：人物行/印象行/详情「人物」按 别名表 > 最近名字 > 未命名人物；人物名不再只靠别名', async () => {
  const r = boot(), urls = []; let el = await enterEntities(r, urls);
  const personBtns = () => all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person');
  const impBtns = () => all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-impression');
  assert.equal(personBtns().length, 3);
  // astra-entities 合入后：人物按最近出现倒序（p3→p2→p1），p1 排末位；名字口径不变。
  const pNames = personBtns().map((x) => text(x));
  assert.ok(pNames.some((t) => t.includes('别名周') && !t.includes('名片旧')), '别名表优先于最近名字');
  assert.ok(pNames.some((t) => t.includes('名片二')), '无别名时显示最近名字');
  assert.ok(pNames.some((t) => t.includes('未命名人物') && !t.includes('p3')), '无名无别名旧人显示未命名人物');
  assert.ok(pNames[0].includes('未命名人物'), '最近出现者排首位（p3）');
  assert.ok(pNames[2].includes('别名周'), '最早出现者排末位（p1）');
  assert.ok(text(impBtns()[0]).includes('名片二') && text(impBtns()[1]).includes('未命名人物'), '印象行的关联人物用同一口径');
  const detail = () => text(find(el, (e) => e.props && e.props.className === 'perch-cat-detail'));
  const openAt = async (list, idx) => { list()[idx].props.onClick(); el = r.render({ api: r.api }); await tick(); await tick(); el = r.render({ api: r.api }); return detail(); };
  let d = await openAt(personBtns, 2);
  assert.ok(d.includes('类型：人物') && d.includes('人物：别名周') && !d.includes('名片旧') && !d.includes('p1'), d);
  d = await openAt(personBtns, 1);
  assert.ok(d.includes('人物：名片二') && !d.includes('p2'), d);
  d = await openAt(personBtns, 0);
  assert.ok(d.includes('人物：未命名人物') && !d.includes('p3'), d);
  d = await openAt(impBtns, 0);
  assert.ok(d.includes('类型：印象') && d.includes('关于：名片二') && !d.includes('p2'), d);
  d = await openAt(impBtns, 1);
  assert.ok(d.includes('关于：未命名人物') && !d.includes('p3'), d);
});

test('⑦ 实体页详情：别名记录的「指向」也走 别名表 > 最近名字 > 未命名人物（指向无别名的人时显示最近名字）', async () => {
  const r = boot(), urls = []; const over = { ref: { ok: true, kind: 'alias', id: 'p2', entry: { alias: '别名周', canonical: 'p2' } } };
  let el = await enterEntities(r, urls, over);
  all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person')[0].props.onClick(); el = r.render({ api: r.api });
  await tick(); await tick(); el = r.render({ api: r.api });
  const d = text(find(el, (e) => e.props && e.props.className === 'perch-cat-detail'));
  assert.ok(d.includes('类型：别名') && d.includes('别名：别名周') && d.includes('指向：名片二') && !d.includes('p2'), d);
});

test('⑧ 星图：人物节点/详情、实体 subject 用同一显示口径（别名 > 节点最近名 > 目录名 > 未命名人物）', async () => {
  const r = boot(), urls = []; let el = await enterGraph(r, urls);
  const out = text(el);
  for (const s of ['personId：别名周', 'personId：名片二', 'personId：未命名人物', 'personId：节点名', 'subject：名片二', 'subject：未命名人物']) assert.ok(out.includes(s), '星图缺少：' + s);
  assert.ok(!out.includes('personId：名片旧') && !out.includes('personId：p1') && !out.includes('subject：p3'), '别名优先，且不露原始 personId');
  const personBtns = () => all(el, (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-person');
  const entBtns = () => all(el, (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-entity');
  const detail = () => text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'));
  personBtns()[0].props.onClick(); el = r.render({ api: r.api });
  assert.ok(detail().includes('personId：别名周') && !detail().includes('名片旧'), detail());
  personBtns()[1].props.onClick(); el = r.render({ api: r.api });
  assert.ok(detail().includes('personId：名片二') && detail().includes('lastTs：2026-12-19T01:02:00.000Z'), detail());
  entBtns()[0].props.onClick(); el = r.render({ api: r.api });
  assert.ok(detail().includes('subject：名片二'), detail());
  entBtns()[1].props.onClick(); el = r.render({ api: r.api });
  assert.ok(detail().includes('subject：未命名人物'), detail());
});

test('⑨ 星图悬停气泡：人物显示名 = 别名表优先 > 最近名字 > 未命名人物；只读目录名字不挡星图', async () => {
  const single = (pid, name) => mkGraph({ nodes: [{ id: 'person:' + pid, personId: pid, kind: 'person', lastTs: '2026-12-19T01:00:00.000Z', ...(name ? { name } : {}) }], stats: { totalNodes: 1, totalEdges: 0, byKind: { memory: 0, person: 1, entity: 0, milestone: 0 }, byEdgeKind: { revision: 0, contradiction: 0, source: 0 } } });
  async function peekOf(pid, name, over = {}) {
    const r = boot(), urls = []; const timers = new Set();
    r.sandbox.setTimeout = (fn) => { timers.add(fn); return fn; }; r.sandbox.clearTimeout = (fn) => { timers.delete(fn); };
    let el = await enterGraph(r, urls, { graph: single(pid, name), ...over });
    assert.equal(find(el, (e) => e.props && e.props.className === 'star-peek'), null);
    const cv = () => find(el, (e) => e.type === 'canvas').props;
    let spot = null;
    for (let y = 0; y <= 520 && !spot; y += 8) for (let x = 0; x <= 800 && !spot; x += 8) { r.canvas.fire('pointermove', { clientX: x, clientY: y, pointerId: 1 }); if (r.canvas.style.cursor === 'pointer') spot = { x, y }; }
    assert.ok(spot, '找到人物节点的可悬停点');
    const e = { pointerType: 'mouse', currentTarget: r.canvas, pointerId: 1, button: 0, clientX: spot.x, clientY: spot.y };
    r.canvas.fire('pointermove', e); cv().onPointerMove(e);
    for (const fn of [...timers]) { timers.delete(fn); fn(); }
    el = r.render({ api: r.api });
    const peek = find(el, (e2) => e2.props && e2.props.className === 'star-peek');
    assert.ok(peek, '悬停出气泡');
    return text(peek);
  }
  let t = await peekOf('p1', '名片旧'); assert.ok(t.includes('别名周') && !t.includes('名片旧'), t);
  t = await peekOf('p2', '名片二'); assert.ok(t.includes('名片二'), t);
  t = await peekOf('p3'); assert.ok(t.includes('未命名人物'), t);
  t = await peekOf('p2', '节点兜底名', { catalog: { ok: false, reason: 'read-failed' } }); assert.ok(t.includes('节点兜底名'), '目录读不到时用节点自带最近名 ' + t);
});

test('⑩ 静态守卫：星图渲染内核（StarKernel）逐字节未改；依赖仍空', () => {
  const src = readFileSync(new URL('../../src/groupstate.js', import.meta.url), 'utf8');
  assert.ok(src.includes('export function groupCards') && !src.includes('personNames'), 'groupstate 现有导出/语义未动');
  const a = SRC.indexOf('    function StarKernel(props) {'), b = SRC.indexOf('    function StarPeek(');
  assert.ok(a > 0 && b > a);
  assert.equal(createHash('sha256').update(SRC.slice(a, b)).digest('hex'), 'bde460d77bf797a00b4f3179ce716ca465fa8d6043628f0ae27a7b144d57cd23', 'StarKernel 冻结块逐字节未改');
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const k of ['dependencies', 'peerDependencies', 'devDependencies']) assert.deepEqual(pkg[k], {}, k);
});
