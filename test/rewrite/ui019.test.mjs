import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const hasCls = (e, c) => !!(e && e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const byClass = (el, c) => all(el, (e) => hasCls(e, c));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClassBtn = (el, c) => find(el, (e) => e.type === 'button' && hasCls(e, c));
const BODY = {
  e1: { body: '事实正文', epistemic: 'fact', truncated: true, ts: null, source: { channel: '随手记' } },
  e2: { body: '转述正文', epistemic: 'relay', truncated: false, ts: null, source: { channel: '日间记录' } },
  e3: { body: '推测正文', epistemic: 'inference', truncated: false, ts: null, source: { kind: 'her' } },
  o1: { body: '原先的说法', epistemic: 'fact', truncated: true, ts: '2026-12-10T01:00:00.000Z' },
  r1: { body: '后来改口的话', epistemic: 'fact', truncated: false, ts: '2026-12-16T05:00:00.000Z' },
  a1: { body: '矛盾的说法甲', epistemic: 'relay', truncated: false, ts: '2026-12-11T01:00:00.000Z' },
  b1: { body: '矛盾的说法乙', epistemic: 'inference', truncated: false, ts: '2026-12-12T01:00:00.000Z' },
  c1: { body: '冷记忆正文', epistemic: 'fact', truncated: true, ts: '2026-12-15T00:00:00Z' },
  d1: { body: '快固化正文', epistemic: 'relay', truncated: false, ts: '2026-12-14T00:00:00Z' },
  e4: { body: '系统调度记录', epistemic: 'fact', truncated: false, ts: null, source: { kind: 'system', channel: 'sched' } },
};
const CAT = {
  ok: true,
  people: [{ personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' }, { personId: 'p2', lastTs: '2026-12-13T08:00:00.000Z' }],
  aliases: { '阿岚': 'p1' },
  impressions: [{ id: 'im1', subject: 'p1', body: '印象正文一', refs: ['e1'] }, { id: 'im2', subject: 'p2', body: '印象正文二', refs: [] }],
  self: {
    statements: [{ id: 's1', ts: '2026-12-13', body: '自述正文', refs: [] }],
    boundaries: [{ id: 'bx', ts: '2026-12-12', body: '边界正文', refs: [] }],
    milestones: [{ id: 'm1', ts: '2026-12-11', body: '里程碑正文', refs: [] }],
  },
};
const BASE = {
  '/perch/api/entry': { ok: true, mode: 'first', reason: 'no-binding' }, '/perch/api/host-compat': { ok: true, compatible: true, missing: [] },
  '/perch/api/overview': { ok: true, overview: { events: 7, firstTs: '2026-12-01T01:02:03.000Z', lastTs: '2026-12-16T04:05:06.000Z', byAction: { say: 1, see: 2, think: 3, do: 4 }, noAction: 2 } },
  '/perch/api/revisions': { ok: true, revisions: [{ id: 'r1', ts: '2026-12-16T05:00:00.000Z', refs: ['o1'] }] },
  '/perch/api/memory-status': { ok: true, status: { cold: ['c1'], almostSolidified: ['d1'], contradictions: [{ a: 'a1', b: 'b1' }] }, summary: { cold: 1, almostSolidified: 1, contradictions: 1 }, overview: {} },
  '/perch/api/catalog': CAT,
};
function refOf(id) {
  if (id === 'p1') return { ok: true, kind: 'person', id: 'p1', entry: { personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' } };
  return { ok: false, kind: null, id: null, entry: null };
}
function mk(over = {}, calls = null) {
  return async (url) => {
    const u = new URL('http://x' + url), p = u.pathname; if (calls) calls.push(url);
    if (over[p]) return J(over[p](u));
    if (p === '/perch/api/today') return J({ ok: true, state: 'ready', coverage: 'partial', range: { date: u.searchParams.get('date'), timeZone: 'UTC' }, items: [{ id: 'e1', ts: '2026-12-16T01:00:00.000Z' }, { id: 'e2', ts: '2026-12-16T02:05:00.000Z' }, { id: 'e3', ts: '2026-12-16T03:10:00.000Z' }, { id: 'e4', ts: '2026-12-16T04:00:00.000Z' }] });
    if (p === '/perch/api/bodies') { const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean); return J({ ok: true, items: ids.filter((id) => BODY[id]).map((id) => Object.assign({ id, refs: [], type: 'utterance', action: 'say' }, BODY[id])), missing: [] }); }
    if (p === '/perch/api/sources') { const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean); return J({ ok: true, items: ids.filter((id) => BODY[id]).map((id) => ({ id, ts: '2026-12-15T00:00:00Z', type: 'utterance', action: 'say', source: { kind: 'her', channel: 'qq' } })), missing: [] }); }
    if (p === '/perch/api/catalog-ref') return J(refOf(u.searchParams.get('ref')));
    return BASE[p] ? J(BASE[p]) : J({ ok: false, reason: 'x' }, 404);
  };
}
function boot(fetchImpl) {
  let captured; const els = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl;
  const states = new Map(); let cur = null, main = null, rendered = new Set();
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
    useRef(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = { current: init }; return st.hooks[i]; },
    useEffect(fn, d) { const st = cur; st.pending.push({ i: st.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type);
      let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); st.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } return out; };
  const settle = async (n = 12) => { for (let i = 0; i < n; i += 1) await tick(); };
  return { render, settle, css: () => els.map((e) => e.textContent).join('') };
}
async function enter(B, labels) {
  let el = B.render(); await B.settle(); el = B.render();
  for (const label of labels) { const b = byClassBtn(el, label) || btn(el, label); assert.ok(b, label); b.props.onClick(); el = B.render(); await B.settle(); el = B.render(); }
  return el;
}
const day = (s) => { const d = new Date(s); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
const hhmm = (s) => { const d = new Date(s); const p = (n) => (n < 10 ? '0' : '') + n; return p(d.getHours()) + ':' + p(d.getMinutes()); };
const when = (s) => day(s) + ' ' + hhmm(s);
const cal = (d) => d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
test('静态：READ_CSS 单 style、全部 .perch-app 根限定、面板容器查询窄屏排布', () => {
  assert.ok(client.includes('const READ_CSS =') && client.includes('st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;'));
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1);
  const B = boot(mk()); B.render(); const css = B.css();
  for (const s of [
    '.perch-app.ph-first .rd-reader{display:grid;grid-template-columns:clamp(166px,19cqw,300px) minmax(0,1fr)',
    '.perch-app.ph-first .rd-log{display:grid;grid-template-columns:clamp(94px,8.5cqw,145px) minmax(0,1fr)',
    '.perch-app.ph-first .rd-log h3.perch-day-body{', 'font-size:clamp(18px,1.5cqw,23px)', 'line-height:1.78',
    '.perch-app.ph-first .rd-ov .facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))',
    '.perch-app.ph-first .rd-status-group{', '.perch-app.ph-first .rd-status-group .perch-status-empty{',
    '.perch-app.ph-first .rd-contradiction .perch-rel-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))',
    '.perch-app.ph-first .rd-cat-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))',
    '@container perchpage (max-width:850px){', '.perch-app.ph-first .rd-reader{display:block;',
    '@container perchpage (max-width:700px){', '.perch-app.ph-first .rd-cat-grid{grid-template-columns:minmax(0,1fr);gap:22px}', '.perch-app.ph-first .rd-self-groups{grid-template-columns:minmax(0,1fr);gap:18px}',
    '@container perchpage (max-width:600px){', '.perch-app.ph-first .rd-log{grid-template-columns:75px minmax(0,1fr)}', '.perch-app.ph-first .rd-contradiction .perch-rel-pair{grid-template-columns:minmax(0,1fr);gap:1em}',
  ]) assert.ok(css.includes(s), s);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.length > 0); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 200, 'CSS 规则扫描数 ' + rules);
});
test('今天：逐日时间线、事实/转述/推测、频道、截断、不完整提示与日期往返；空态', async () => {
  const B = boot(mk()); let el = await enter(B, ['ph-action']);
  assert.equal(byClass(el, 'rd-journal').length, 1); assert.equal(byClass(el, 'rd-log').length, 4);
  const logs = byClass(el, 'rd-log');
  const hhmm = (s) => { const d = new Date(s); const p = (n) => (n < 10 ? '0' : '') + n; return p(d.getHours()) + ':' + p(d.getMinutes()); };
  assert.equal(text(byClass(logs[0], 'rd-time')[0]), hhmm('2026-12-16T01:00:00.000Z'));
  const out = text(el);
  for (const s of ['事实', '转述', '推测', '事实正文', '转述正文', '推测正文', '仅显示部分原文', '随手记', '日间记录', '对话', '系统记录', '系统调度记录', '记录不完整，可能遗漏']) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('sched'), '不露调度标识');
  const bodyEl = find(el, (e) => e.props && e.props.className === 'perch-day-body'); assert.ok(bodyEl); assert.equal(typeof bodyEl.props.children, 'string');
  assert.ok(btn(el, '前一天') && btn(el, '后一天')); assert.equal(btn(el, '回到今天'), null);
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = cal(new Date()); assert.equal(text(byClass(el, 'rd-cal-date')[0]), today);
  btn(el, '后一天').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const next = new Date(); next.setDate(next.getDate() + 1); assert.equal(text(byClass(el, 'rd-cal-date')[0]), cal(next));
  assert.ok(btn(el, '回到今天')); btn(el, '回到今天').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(text(byClass(el, 'rd-cal-date')[0]), today); assert.equal(btn(el, '回到今天'), null);
  const B2 = boot(mk({ '/perch/api/today': () => ({ ok: true, state: 'no-visible', coverage: 'complete', range: { date: 'x', timeZone: 'UTC' }, items: [] }) }));
  el = await enter(B2, ['ph-action']); const empty = byClass(el, 'rd-empty')[0]; assert.ok(empty);
  assert.ok(text(empty).includes('今天没有可看的记录')); assert.equal(byClass(empty, 'ico').length, 1);
});
test('总览：summary/四类动作卡片/备注/只读搜索占位，无假结果；空态', async () => {
  const calls = []; const B = boot(mk({}, calls)); let el = await enter(B, ['记忆图谱', 'perch-map-overview']);
  const out = text(el);
  assert.ok(out.includes(day('2026-12-01T01:02:03.000Z') + ' 至 ' + day('2026-12-16T04:05:06.000Z') + '，共 7 条事件。'));
  const facts = all(el, (e) => e.type === 'div' && e.props && e.props['data-action']);
  assert.deepEqual(facts.map((f) => text(find(f, (e) => e.type === 'span'))), ['说过', '看见', '想过', '做过']);
  assert.deepEqual(facts.map((f) => text(find(f, (e) => e.type === 'b'))), ['1', '2', '3', '4']);
  assert.ok(out.includes('另有 2 条记录未计入四类动作。')); assert.ok(!out.includes('未分类'));
  const label = find(el, (e) => e.type === 'label'), input = find(el, (e) => e.type === 'input'); assert.ok(label && input);
  assert.equal(text(label), '查找记录'); assert.equal(label.props.htmlFor, input.props.id);
  assert.equal(input.props.type, 'search'); assert.equal(input.props.placeholder, '搜索还没接入'); assert.equal(input.props.maxLength, 60);
  assert.equal(input.props.autoComplete, 'off'); assert.equal(input.props.spellCheck, false); assert.equal(input.props.disabled, true);
  assert.equal(input.props.title, '待接入授权查询'); assert.equal(input.props.onChange, undefined); assert.equal(input.props.onInput, undefined);
  assert.ok(out.includes('待接入授权查询'));
  assert.equal(calls.filter((u) => u.startsWith('/perch/api/overview')).length, 1);
  assert.ok(!calls.some((u) => u.startsWith('/perch/api/bodies') || u.startsWith('/perch/api/sources')), '不新增请求');
  assert.ok(!out.includes('事实正文') && !out.includes('没有找到这条记录'), '无假结果/假无匹配');
  const B2 = boot(mk({ '/perch/api/overview': () => ({ ok: true, overview: { events: 0, firstTs: null, lastTs: null, byAction: {}, noAction: 0 } }) }));
  el = await enter(B2, ['记忆图谱', 'perch-map-overview']);
  assert.ok(text(el).includes('还没有可看的记录')); assert.equal(find(el, (e) => e.type === 'input'), null); assert.equal(byClass(el, 'search').length, 0);
});
test('关系：原先/后来两块 step、出处开关、矛盾并列与 EP/日期；空态', async () => {
  const B = boot(mk()); let el = await enter(B, ['记忆图谱', 'perch-map-relations']);
  assert.equal(byClass(el, 'rd-reader').length, 1); assert.equal(byClass(el, 'rd-side').length, 1); assert.equal(byClass(el, 'rd-reading').length, 1);
  const rev = byClass(el, 'rd-revision').filter((e) => !hasCls(e, 'rd-contradiction')); assert.equal(rev.length, 1);
  const steps = byClass(rev[0], 'rd-step'); assert.equal(steps.length, 2);
  assert.ok(text(steps[0]).includes('原先') && text(steps[0]).includes('原先的说法') && text(steps[0]).includes(when('2026-12-10T01:00:00.000Z')));
  assert.ok(text(steps[1]).includes('后来') && text(steps[1]).includes('后来改口的话') && text(steps[1]).includes(when('2026-12-16T05:00:00.000Z')));
  const out = text(el);
  for (const s of ['事实', '转述', '推测', '查看原始出处', '查看改口出处', '矛盾：' + day('2026-12-11T01:00:00.000Z') + ' 与 ' + day('2026-12-12T01:00:00.000Z') + ' 的说法', '矛盾的说法甲', '矛盾的说法乙', '仅显示部分原文']) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('kind=') && !out.includes('2026-12-16T05:00:00.000Z') && !out.includes('矛盾 a1'), '不露内部标识/原始时间戳/原始 ID');
  const tog = btn(el, '查看改口出处'); assert.equal(tog.props['aria-expanded'], 'false'); assert.ok(!text(el).includes('出处：来自她'));
  tog.props.onClick(); el = B.render(); el = B.render();
  assert.equal(btn(el, '收起出处').props['aria-expanded'], 'true'); assert.equal(btn(el, '查看改口出处'), null); assert.ok(text(el).includes('出处：来自她 · QQ · ' + day('2026-12-15T00:00:00Z'))); assert.ok(text(el).includes('后来改口的话'));
  btn(el, '收起出处').props.onClick(); el = B.render(); el = B.render(); assert.ok(!text(el).includes('出处：来自她')); assert.equal(btn(el, '查看改口出处').props['aria-expanded'], 'false');
  const pair = find(el, (e) => e.props && e.props.className === 'perch-rel-pair'); assert.ok(pair);
  const sa = find(pair, (e) => e.props && e.props.className === 'perch-rel-side perch-rel-a'), sb = find(pair, (e) => e.props && e.props.className === 'perch-rel-side perch-rel-b'); assert.ok(sa && sb);
  assert.ok(text(sa).includes('矛盾的说法甲')); assert.ok(text(sb).includes('矛盾的说法乙')); assert.equal(byClass(pair, 'rd-step').length, 2);
  const B2 = boot(mk({ '/perch/api/revisions': () => ({ ok: true, revisions: [] }), '/perch/api/memory-status': () => ({ ok: true, status: { cold: [], almostSolidified: [], contradictions: [] } }) }));
  el = await enter(B2, ['记忆图谱', 'perch-map-relations']); assert.ok(text(byClass(el, 'rd-empty')[0]).includes('还没有改口记录'));
});
test('记忆状态：三组快速切换、日期在正文上方、EP/截断、出处展开与收起', async () => {
  const urls = []; const B = boot(mk({}, urls)); let el = await enter(B, ['记忆图谱', 'perch-map-status']);
  const out = text(el);
  for (const s of ['冷（1）', '快固化（1）', '矛盾（1）', '冷记忆正文', '事实', '仅显示部分原文']) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('快固化正文'), '默认只显示冷组');
  const tabs = byClass(el, 'rd-status-tab'); assert.equal(tabs.length, 3);
  assert.equal(tabs[0].props['aria-selected'], 'true'); assert.equal(tabs[1].props['aria-selected'], 'false');
  let groups = byClass(el, 'perch-status-group'); assert.equal(groups.length, 1); assert.ok(groups.every((g) => g.type === 'article'));
  assert.ok(groups.every((g) => hasCls(g, 'rd-status-group')), '分组容器带 rd-status-group，命中 READ_CSS 卡片/空态');
  assert.equal(groups[0].props.className, 'perch-status-group rd-status-group perch-status-cold');
  assert.equal(text(find(groups[0], (e) => e.type === 'h3')), '冷（1）');
  const opt = byClass(groups[0], 'rd-option')[0]; assert.ok(opt);
  const kids = opt.props.children; const ti = kids.findIndex((c) => c && c.props && c.props.className === 'rd-option-ts'), bi = kids.findIndex((c) => c && c.props && c.props.className === 'rd-option-body');
  assert.ok(ti >= 0 && bi > ti && text(kids[ti]) === when('2026-12-15T00:00:00Z'));
  const sb = btn(groups[0], '看出处'); assert.equal(sb.props['aria-expanded'], 'false');
  assert.ok(!text(groups[0]).includes('出处：来自她'));
  sb.props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(btn(byClass(el, 'perch-status-cold')[0], '看出处').props['aria-expanded'], 'true');
  const after = text(byClass(el, 'perch-status-cold')[0]);
  for (const s of ['出处：来自她 · QQ · ' + day('2026-12-15T00:00:00Z'), '冷记忆正文']) assert.ok(after.includes(s), s);
  assert.equal(urls.filter((u) => u.startsWith('/perch/api/sources')).length, 1);
  btn(byClass(el, 'perch-status-cold')[0], '看出处').props.onClick(); el = B.render(); el = B.render();
  assert.ok(!text(byClass(el, 'perch-status-cold')[0]).includes('出处：来自她'));
  btn(el, '快固化（1）').props.onClick(); el = B.render(); el = B.render();
  groups = byClass(el, 'perch-status-group'); assert.equal(groups.length, 1);
  assert.ok(hasCls(groups[0], 'perch-status-almost-solidified') && hasCls(groups[0], 'rd-status-group'));
  assert.ok(text(el).includes('快固化正文') && !text(el).includes('冷记忆正文'));
  btn(el, '矛盾（1）').props.onClick(); el = B.render(); el = B.render();
  groups = byClass(el, 'perch-status-group'); assert.equal(groups.length, 1);
  assert.ok(hasCls(groups[0], 'perch-status-contradictions') && hasCls(groups[0], 'rd-status-group'));
  assert.ok(text(el).includes('矛盾的说法甲') && text(el).includes('矛盾的说法乙'));
});
test('实体：人物/实体分列、她自己三组、未命名不露原始 ID、详情卡片与关联印象', async () => {
  const urls = []; const B = boot(mk({}, urls)); let el = await enter(B, ['记忆图谱', 'perch-map-entities']);
  const grid = byClass(el, 'rd-cat-grid')[0]; assert.ok(grid); const cols = grid.props.children; assert.equal(cols.length, 2);
  assert.ok(hasCls(cols[0], 'perch-cat-people') && hasCls(cols[1], 'perch-cat-impressions'));
  assert.equal(text(find(cols[0], (e) => e.type === 'h2')), '人物'); assert.equal(text(find(cols[1], (e) => e.type === 'h2')), '实体');
  const out = text(el);
  for (const s of ['阿岚', '未命名人物', '印象正文一', '印象正文二', '她自己', '陈述', '边界', '里程碑', '自述正文', '边界正文', '里程碑正文', '出处：来自她 · QQ · ' + when('2026-12-15T00:00:00Z')]) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('p1') && !out.includes('p2'), '列表不以原始 ID 冒充名字');
  const personBtns = all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person'); assert.equal(personBtns.length, 2);
  assert.ok(text(personBtns[0]).includes('阿岚')); assert.ok(text(personBtns[1]).includes('未命名人物') && !text(personBtns[1]).includes('未命名人物（'), '未命名人物不再重复日期');
  assert.ok(out.includes(when('2026-12-13T08:00:00.000Z')) && !out.includes('2026-12-13T08:00:00.000Z'), '时间转自然中文');
  personBtns[0].props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const detail = find(el, (e) => e.props && e.props.className === 'perch-cat-detail'); assert.ok(detail); assert.equal(detail.type, 'section');
  const dt = text(detail);
  for (const s of ['详情', '类型：人物', '人物：阿岚', '关联印象', '印象正文一', '出处：来自她 · QQ · ' + when('2026-12-15T00:00:00Z')]) assert.ok(dt.includes(s), s);
  assert.ok(dt.includes('最近出现：' + when('2026-12-14T08:00:00.000Z')) && !dt.includes('2026-12-14T08:00:00.000Z'));
  assert.ok(!dt.includes('personId') && !dt.includes('lastTs') && !dt.includes('（person）') && !dt.includes('p1'), '详情不露英文字段名/原始 ID');
  assert.ok(!dt.includes('印象正文二')); assert.ok(urls.includes('/perch/api/catalog-ref?ref=p1'));
  assert.ok(btn(el, '返回图谱入口') && btn(el, '返回首页'));
});
