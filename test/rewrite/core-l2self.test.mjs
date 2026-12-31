// core-239（L2 心智/自我陈述接线，wire/harden-237-239 加固回归）：perch_recall(kind='self') → render.renderSelfTestimony + fade.visibleStatements。
// 走 plugin apply 注册的真实 perch_recall.execute（假 ctx + 临时账本 + capture 真写入的合成事件）；不触模型、不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { herSpeak, observe, writeNote } from '../../src/capture.js';
import { renderSelfStatements, renderSelfTestimony } from '../../src/render.js';
import { perchRecall, selfTestimonyOf } from '../../src/toolnotes.js';
import { statementFade, visibleStatements } from '../../src/fade.js';
import { readEvents } from '../../src/snapshot.js';

const PUBLIC = { kind: 'public', id: null };
const off = () => {};
const day = (d) => () => new Date(`2026-12-${d}T09:00:00.000Z`);

function mountRecall(t, cfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-l2self-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const registered = [];
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; } },
    effect(fn) { return fn(); },
  };
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001', ...cfg };
  apply(ctx, config);
  const recall = registered.find((x) => x.name === 'perch_recall');
  assert.ok(recall, 'apply 应注册 perch_recall');
  return { dir, file, config, call: async (args, callId = 'c-1') => recall.execute(args, { callId }) };
}

const seen = (h, body, now = day('10')) => observe({ file: h.file, from: { kind: 'owner', person_id: null }, body, tags: [], audience: PUBLIC, now });

test('真实回注路径：kind=self 的 recall 用证词行（带日期/状态注记）替代原话；条目形状不变、只读', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '周五一起把书架装好');
  const plain = writeNote({ file: h.file, kind: 'self', body: '约定的事我会记在心上', refs: [src.id], audience: PUBLIC, now: day('11') });
  const unsure = writeNote({ file: h.file, kind: 'self', body: '约定之前我不太确定自己是不是爱热闹', refs: [src.id], unsure: true, audience: PUBLIC, now: day('12') });
  const revise = writeNote({ file: h.file, kind: 'revise', body: '改口：约定前先想清楚', refs: [plain.id], verdict: 'refined', audience: PUBLIC, now: day('13') });
  const before = readFileSync(h.file, 'utf8');

  const r = await h.call({ query: '约定', kind: 'self' });
  assert.equal(r.ok, true);
  const m = new Map(r.items.map((i) => [i.id, i]));
  assert.deepEqual([...m.keys()].sort(), [plain.id, unsure.id].sort());
  // P3 现行性：refined 改口保留现行、用修订正文（不再是旧说法 + 后来我改了注记）。
  assert.equal(m.get(plain.id).text, `- 你说过：「改口：约定前先想清楚」（2026-12-11，${plain.id}）`);
  assert.equal(m.get(unsure.id).text, `- 你说过：「约定之前我不太确定自己是不是爱热闹」（2026-12-12，${unsure.id}）（当时说没想清楚）`);
  for (const item of r.items) {
    assert.deepEqual(Object.keys(item).sort(), ['citable', 'id', 'text', 'truncated']);
    assert.equal(item.citable, true);
  }
  // 只读：recall 不改账本
  assert.equal(readFileSync(h.file, 'utf8'), before);
  // D-2026-12-30-044（G3/T-123）：普通召回（不带 kind）对 refined 自述也必须标出现行/修订并给现行正文，旧正文不再冒充现行；
  // 原文仍在本条旧自述原文里保留可查（kind=self 的证词渲染仍照旧）。
  const raw = await h.call({ query: '心上' });
  const rawItem = raw.items.find((i) => i.id === plain.id);
  assert.equal(rawItem.text, `（她的自述；已修订：refined，修订 ${revise.id}）现行：「改口：约定前先想清楚」；旧自述原文：「约定的事我会记在心上」`);
});

test('撤回是一等公民：她撤回的自述不再作为 self 证词返回，原话仍可经普通 recall 翻到', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '那天的争执');
  const kept = writeNote({ file: h.file, kind: 'self', body: '争执时我先听完再开口', refs: [src.id], audience: PUBLIC, now: day('11') });
  const gone = writeNote({ file: h.file, kind: 'self', body: '争执时我一向不爱解释', refs: [src.id], audience: PUBLIC, now: day('11') });
  herSpeak({ file: h.file, body: '那句收回', refs: [gone.id], tags: ['withdraw'], audience: PUBLIC, now: day('14') });

  const r = await h.call({ query: '争执', kind: 'self' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.id), [kept.id]);
  assert.equal(r.items[0].text, `- 你说过：「争执时我先听完再开口」（2026-12-11，${kept.id}）`);
  const raw = await h.call({ query: '解释' });
  const got = raw.items.find((i) => i.id === gone.id);
  assert.ok(got, '撤回的自述原话仍能被普通召回翻到');
  assert.equal(got.text, '争执时我一向不爱解释');
});

test('被显式取代的旧陈述：话题（query）谈到它才出，没谈到就不出现在 self 证词里', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '湖边的下午');
  const old = writeNote({ file: h.file, kind: 'self', body: '湖边散步让我安心', refs: [src.id], audience: PUBLIC, now: day('10') });
  const fresh = writeNote({ file: h.file, kind: 'self', body: '如今我更愿意去山里走走', refs: [src.id], audience: PUBLIC, now: day('11') });
  observe({ file: h.file, from: { kind: 'system', person_id: null }, body: '旧说法被新说法取代', refs: [old.id], tags: ['superseded'], audience: PUBLIC, now: day('12') });

  // query='湖' 单字：L0 词面命中 old 的正文（含「湖」），但与正文 bigram 无交集 → 被取代的旧陈述按话题门控隐藏
  const miss = await h.call({ query: '湖', kind: 'self' });
  assert.equal(miss.ok, true);
  assert.deepEqual(miss.items.map((i) => i.id), []);
  // query='湖边'：L0 命中且 topic bigram 与正文相交 → 旧陈述作为「旧说法」证词出现；未被取代的新陈述不受影响
  const hit = await h.call({ query: '湖边', kind: 'self' });
  assert.equal(hit.ok, true);
  assert.deepEqual(hit.items.map((i) => i.id), [old.id]);
  assert.match(hit.items[0].text, /^- 你说过：「湖边散步让我安心」（2026-12-10，.+）$/);
  const other = await h.call({ query: '如今', kind: 'self' });
  assert.deepEqual(other.items.map((i) => i.id), [fresh.id]);
});

test('kind=revise 的召回用 stance.revisionHistory 渲染「旧说法 → 新说法」；一次改口指多条旧说法出多行；普通召回仍原话', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '那天聊了承诺的事');
  const a = writeNote({ file: h.file, kind: 'self', body: '承诺的事我一定当场答应', refs: [src.id], audience: PUBLIC, now: day('10') });
  const b = writeNote({ file: h.file, kind: 'self', body: '承诺的事我先听听再答', refs: [src.id], audience: PUBLIC, now: day('10') });
  const rev = writeNote({ file: h.file, kind: 'revise', body: '承诺不是随口应下就行', refs: [a.id, b.id], verdict: 'refined', audience: PUBLIC, now: day('12') });
  const r = await h.call({ query: '承诺', kind: 'revise' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.id), [rev.id]);
  assert.equal(r.items[0].text, [
    `- 你改过口：「承诺的事我一定当场答应」 → 「承诺不是随口应下就行」（2026-12-12，${rev.id}）`,
    `- 你改过口：「承诺的事我先听听再答」 → 「承诺不是随口应下就行」（2026-12-12，${rev.id}）`,
  ].join('\n'));
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['citable', 'id', 'text', 'truncated']);
  // 指回的不是自述（找不到旧说法原文）→ 如实写「旧说法找不到原文」，不编
  const raw = await h.call({ query: '随口应下' });
  assert.equal(raw.items.find((i) => i.id === rev.id).text, '承诺不是随口应下就行');
});

test('指回找不到旧说法的改口：如实标「旧说法找不到原文」', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '那天的约定');
  const j = writeNote({ file: h.file, kind: 'judgment', body: '约定要看场合', audience: PUBLIC, now: day('10') });
  const rev = writeNote({ file: h.file, kind: 'revise', body: '约定要分人', refs: [j.id], verdict: 'refined', audience: PUBLIC, now: day('11') });
  const r = await h.call({ query: '约定', kind: 'revise' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.id), [rev.id]);
  assert.equal(r.items[0].text, `- 你改过口：旧说法找不到原文 → 「约定要分人」（2026-12-11，${rev.id}）`);
});

test('kind=refusal 的召回按 stance.ruleGates 标注：还守着 / 被哪次改口撤回；普通召回仍原话', async (t) => {
  const h = mountRecall(t);
  const kept = writeNote({ file: h.file, kind: 'refusal', body: '不想被叫外号', audience: PUBLIC, now: day('10') });
  const dropped = writeNote({ file: h.file, kind: 'refusal', body: '不想晚上出门', audience: PUBLIC, now: day('10') });
  const rev = writeNote({ file: h.file, kind: 'revise', body: '晚上出门也可以，看跟谁', refs: [dropped.id], verdict: 'refined', audience: PUBLIC, now: day('12') });

  const r = await h.call({ query: '不想', kind: 'refusal' });
  assert.equal(r.ok, true);
  const m = new Map(r.items.map((i) => [i.id, i]));
  assert.deepEqual([...m.keys()].sort(), [kept.id, dropped.id].sort());
  assert.equal(m.get(kept.id).text, `- 你说过不：「不想被叫外号」（2026-12-10，${kept.id}）（还守着的拒绝）`);
  // P3 现行性：refined 的拒绝仍现行（修订正文），只有 refuted 才撤回；召回历史里仍保留她当时说的原话。
  assert.equal(m.get(dropped.id).text, `- 你说过不：「不想晚上出门」（2026-12-10，${dropped.id}）（已修订：refined，修订 ${rev.id}；现行：「晚上出门也可以，看跟谁」）`);
  const raw = await h.call({ query: '外号' });
  assert.equal(raw.items.find((i) => i.id === kept.id).text, '不想被叫外号');
});

test('预算/截断沿用 recall 的 4000 字上限：证词行变长导致截断时 truncated 置位，总预算不超限', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '长话');
  const tail = '事'.repeat(900);
  for (let i = 0; i < 6; i += 1) writeNote({ file: h.file, id: `mine-${i}`, kind: 'self', body: `长话${tail}${i}`, refs: [src.id], audience: PUBLIC, now: day('11') });
  const r = await h.call({ query: '长话', kind: 'self', limit: 50 });
  assert.equal(r.ok, true);
  const total = r.items.reduce((n, x) => n + (x.text?.length ?? 0), 0);
  assert.ok(total <= 4000, `总预算不超 4000，实际 ${total}`);
  assert.ok(r.items.some((x) => x.truncated === true), '证词行前缀变长，后面的条目应被截断');
  // 预算用尽后的命中条目不回注文本（recall 既有行为：budget 0 → item 无 text）；有文本的每条都是证词行开头（尾部可能被预算截断）
  assert.ok(r.items.length <= 6);
  for (const item of r.items) if (item.text !== undefined) assert.ok(item.text.startsWith('- 你说过：「长话事'), '有文本的条目以证词行开头');
});

// ── core-239 NOTE 1 加固：id↔证词改取 render 侧结构化对应，不再从展示文案反解析 ──
const stmt = (seq, id, body, extra = {}) => ({
  seq, id, ts: `2026-12-0${Math.min(seq, 9)}T09:00:00.000Z`, type: 'think',
  source: { kind: 'her', person_id: null }, tags: ['self-statement'], refs: ['r1'], body, ...extra,
});

test('结构化证词对应：renderSelfTestimony 的 entries 与 lines 同序等长、id 直接来自事件；旧 renderSelfStatements 五键形状逐字不变', () => {
  const weirdId = 'id（甲），乙）';
  const events = [
    stmt(1, weirdId, '我说话总带括号（当时说没想清楚）'),
    stmt(2, 's-2', '我平时不太确定', { tags: ['self-statement', 'unsure'] }),
    stmt(3, 's-3', '这句后来收回', {}),
    { seq: 4, id: 'w-1', type: 'think', ts: '2026-12-04T09:00:00.000Z', source: { kind: 'her', person_id: null }, tags: ['withdraw'], refs: ['s-3'], body: '' },
  ];
  const full = renderSelfTestimony(events);
  assert.deepEqual(full.entries.map((e) => e.id), [weirdId, 's-2']);
  assert.deepEqual(full.entries.map((e) => e.line), full.lines);
  assert.deepEqual(full.withdrawn, ['s-3']);
  assert.ok(full.lines[0].includes(`，${weirdId}）`), '正文里的状态注记字样只是正文，不影响结构化 id');
  const legacy = renderSelfStatements(events);
  assert.deepEqual(Object.keys(legacy).sort(), ['cold', 'lines', 'problems', 'text', 'withdrawn']);
  assert.equal(legacy.text, full.text);
  assert.deepEqual(legacy.lines, full.lines);
  assert.deepEqual(legacy.withdrawn, full.withdrawn);
  assert.deepEqual(legacy.problems, full.problems);
  // 兼容回归：旧返回形状里没有 entries，调用方若拿到旧形状必须 fail-closed，不得回退到文案反解析
  assert.equal(selfTestimonyOf(events, '括号', { render: renderSelfStatements }), null);
});

test('真实召回：事件 id/正文带括号逗号与状态注记字样时仍按结构化 id 替换成对应证词行；普通召回原话不变', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '括号那天');
  const weirdId = 'mine（甲），乙）';
  const body = '我习惯把话说成「（后来我改了：不是真的）」（当时说没想清楚）';
  const written = writeNote({ file: h.file, id: weirdId, kind: 'self', body, refs: [src.id], audience: PUBLIC, now: day('11') });
  assert.equal(written.id, weirdId);
  const r = await h.call({ query: '习惯', kind: 'self' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.id), [weirdId]);
  assert.equal(r.items[0].text, `- 你说过：「${body}」（2026-12-11，${weirdId}）`);
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['citable', 'id', 'text', 'truncated']);
  const raw = await h.call({ query: '习惯' });
  assert.equal(raw.items.find((i) => i.id === weirdId).text, body);
});

// ── core-239 NOTE 2 加固（core-244 再加固：结构化失败标识）：self 证词管线异常 fail-closed ──
test('selfTestimonyOf 注入异常：render / visible / fade 自报失败（结构化 failed:true）/ 缺 entries 一律 null，不返回半截过滤状态', () => {
  const events = [stmt(1, 'a', '那句还在')];
  const boom = () => { throw new Error('合成故障'); };
  assert.equal(selfTestimonyOf(events, '那句', { render: boom }), null);
  assert.equal(selfTestimonyOf(events, '那句', { visible: boom }), null);
  // 自报失败按结构化标识 failed:true 判定：why 文案随便怎么写都认（不再依赖「陈述…计算失败」中文前缀）。
  assert.equal(selfTestimonyOf(events, '那句', { visible: () => ({ visible: [], hidden: [], problems: [{ why: '任意措辞（可见性）', failed: true, stage: 'visibility' }] }) }), null);
  assert.equal(selfTestimonyOf(events, '那句', { visible: () => ({ visible: [], hidden: [], problems: [{ why: '任意措辞（淡出）', failed: true, stage: 'fade' }] }) }), null);
  // 旧口径里只靠文案前缀、没有 failed 标识的普通问题不触发整路失败；其余字段合法时照常返回状态。
  const noted = selfTestimonyOf(events, '那句', { visible: () => ({ visible: [{ id: 'a' }], hidden: [], problems: [{ seq: 1, why: '普通提示：这条可以跳过' }] }) });
  assert.ok(noted && noted.lines.get('a'), '非失败类 problems 不整路清空');
  assert.equal(selfTestimonyOf(events, '那句', { render: () => ({ lines: ['- 你说过：「那句还在」（2026-12-01，a）'] }) }), null);
  const ok = selfTestimonyOf(events, '那句');
  assert.ok(ok && ok.lines instanceof Map && ok.withdrawn instanceof Set && ok.hidden instanceof Set);
  assert.equal(ok.lines.get('a'), '- 你说过：「那句还在」（2026-12-01，a）');
});

test('core-244 加固：rendered.problems 自报失败（failed:true）→ selfTestimonyOf 为 null；普通渲染提示（如摘要句式拦截）不整路空', () => {
  const events = [stmt(1, 'a', '那句还在')];
  const goodRender = renderSelfTestimony(events);
  const goodVis = visibleStatements(events, { topic: '那句' });
  assert.ok(Array.isArray(goodRender.entries) && goodRender.entries.length === 1);
  assert.ok(Array.isArray(goodRender.withdrawn) && Array.isArray(goodVis.hidden) && Array.isArray(goodVis.visible));
  // 渲染侧自报失败：即便 entries/withdrawn 形状都合法，也整路 null；文案里完全不含旧的中文前缀。
  for (const stage of ['fade', 'visibility']) {
    const failedRender = { ...goodRender, problems: [...goodRender.problems, { why: '渲染自己报的失败（任意措辞）', failed: true, stage }] };
    assert.equal(selfTestimonyOf(events, '那句', { render: () => failedRender, visible: () => goodVis }), null, `rendered.problems failed:true（${stage}）→ null`);
  }
  // 只有摘要句式拦截这类普通 problems（无 failed 标识）时仍正常返回同一份证词映射。
  const noteOnly = { ...goodRender, problems: [...goodRender.problems, { seq: 1, why: '自我陈述命中摘要句式（你是……的人），只渲染证词不渲染摘要' }] };
  const kept = selfTestimonyOf(events, '那句', { render: () => noteOnly, visible: () => goodVis });
  assert.ok(kept && kept.lines.get('a') === goodRender.entries[0].line);
  // 真实渲染器正常路径的 problems 均为空且没有 failed 标识。
  assert.deepEqual(goodRender.problems, []);
  assert.deepEqual(goodVis.problems, []);
});

test('core-244 加固：失败分支单独锁住——合法 entries 但缺 withdrawn / 合法 visible 但缺 hidden 都 fail-closed', () => {
  const events = [stmt(1, 'a', '那句还在')];
  const goodRender = renderSelfTestimony(events);
  const goodVis = visibleStatements(events, { topic: '那句' });
  assert.ok(Array.isArray(goodRender.entries) && goodRender.entries.length > 0, 'entries 确实合法且非空');
  assert.equal(Object.hasOwn(goodRender, 'withdrawn'), true);
  const noWithdrawn = { entries: goodRender.entries, problems: goodRender.problems };
  assert.equal(Object.hasOwn(noWithdrawn, 'withdrawn'), false);
  assert.equal(selfTestimonyOf(events, '那句', { render: () => noWithdrawn }), null, '合法 entries + 缺 withdrawn → null');
  assert.ok(Array.isArray(goodVis.visible) && goodVis.visible.length > 0, 'visible 确实合法且非空');
  assert.equal(Object.hasOwn(goodVis, 'hidden'), true);
  const noHidden = { visible: goodVis.visible, problems: goodVis.problems };
  assert.equal(Object.hasOwn(noHidden, 'hidden'), false);
  assert.equal(selfTestimonyOf(events, '那句', { render: () => goodRender, visible: () => noHidden }), null, '合法 visible + 缺 hidden → null');
  // 对照：两者都齐时同一份输入正常给出证词映射。
  const ok = selfTestimonyOf(events, '那句', { render: () => goodRender, visible: () => goodVis });
  assert.ok(ok && ok.lines.get('a') === goodRender.entries[0].line);
});

test('召回 fail-closed：证词渲染或淡出过滤抛错时 kind=self 返回空结果，已撤回/已淡出的自述不借原文重新出现', async (t) => {
  const h = mountRecall(t);
  const src = seen(h, '争执那天');
  const kept = writeNote({ file: h.file, kind: 'self', body: '争执时我先听完再开口', refs: [src.id], audience: PUBLIC, now: day('10') });
  const gone = writeNote({ file: h.file, kind: 'self', body: '争执时我一向不爱解释', refs: [src.id], audience: PUBLIC, now: day('10') });
  herSpeak({ file: h.file, body: '那句收回', refs: [gone.id], tags: ['withdraw'], audience: PUBLIC, now: day('11') });
  const old = writeNote({ file: h.file, kind: 'self', body: '争执之后我一向先道歉', refs: [src.id], audience: PUBLIC, now: day('09') });
  observe({ file: h.file, from: { kind: 'system', person_id: null }, body: '旧说法被新说法取代', refs: [old.id], tags: ['superseded'], audience: PUBLIC, now: day('12') });
  const deps = (selfTestimonyImpl) => ({ file: h.file, reader: { viewer: 'owner', instanceId: 'inst-failclosed' }, selfTestimonyImpl });
  // 正常路径：query '争执' 词面命中三条；已撤回的 gone 不进 self 证词，kept 正常出（old 被取代但话题命中，见既有用例）
  const ok = await perchRecall({ query: '争执', kind: 'self' }, deps(undefined));
  assert.equal(ok.ok, true);
  assert.ok(ok.items.some((i) => i.id === kept.id));
  assert.equal(ok.items.some((i) => i.id === gone.id), false, '已撤回的不在正常 self 结果里');
  assert.ok(ok.items.every((i) => i.text.startsWith('- 你说过：')), '正常路径全部是证词行，不是原文');
  // 注入1：render 抛错。未加固时 try/catch 回 null → 调用方跳过 withdrawn/hidden 过滤 → gone 的原文被重新吐出；现在整路为空
  const r1 = await perchRecall({ query: '争执', kind: 'self' }, deps({ render: () => { throw new Error('render boom'); } }));
  assert.deepEqual(r1, { ok: true, items: [] });
  // 注入2：render 正常（带 withdrawn），但 visibleStatements 抛错 → hidden 算不出来 → 整路为空，faded 的 old 不借原话出现
  const r2 = await perchRecall({ query: '争执', kind: 'self' }, deps({ visible: () => { throw new Error('fade boom'); } }));
  assert.deepEqual(r2, { ok: true, items: [] });
  // 注入3：fade 内部吞掉异常、只在 problems 里自报计算失败（结构化 failed:true）→ 同样视为失败，整路为空
  const r3 = await perchRecall({ query: '争执', kind: 'self' }, deps({ visible: () => ({ visible: [], hidden: [], problems: [{ why: '合成（任意措辞）', failed: true, stage: 'visibility' }] }) }));
  assert.deepEqual(r3, { ok: true, items: [] });
  // 注入4：renderer 只给旧形状（lines，无结构化 entries）→ 不回退文案反解析，整路为空
  const r4 = await perchRecall({ query: '争执', kind: 'self' }, deps({ render: renderSelfStatements }));
  assert.deepEqual(r4, { ok: true, items: [] });
  // 注入5（core-244）：渲染侧形状合法但 problems 自报 failed:true → 整路为空（不把半截渲染当证词）
  const baseRender = renderSelfTestimony(readEvents(h.file));
  assert.ok(Array.isArray(baseRender.entries) && baseRender.entries.length > 0);
  const r5 = await perchRecall({ query: '争执', kind: 'self' }, deps({ render: () => ({ ...baseRender, problems: [...baseRender.problems, { why: '渲染自报失败（合成，任意措辞）', failed: true, stage: 'fade' }] }) }));
  assert.deepEqual(r5, { ok: true, items: [] });
  // 普通召回不受影响，仍能翻到原话（包括已撤回/已淡出的陈述）
  const raw = await h.call({ query: '争执' });
  assert.ok(raw.items.some((i) => i.id === gone.id) && raw.items.some((i) => i.id === old.id));
});

// ── harden-th（TH-245-08）：真实生产端故障注入——不手工注入 render/visible 替身，直接让 fade.js / render.js 的真实代码自报失败并传递 ──

test('TH-245-08 真实生产端 failed/stage 传递：fade.js 的真实 catch 自报 {failed:true,stage} → render.js 的真实 collectGate/renderSelfCore 透传为整路空证词且 cold:false → selfTestimonyOf 默认真实链路得 null', (t) => {
  const h = mountRecall(t);
  const src = seen(h, '争执那天');
  writeNote({ file: h.file, kind: 'self', body: '争执时我先听完再开口', refs: [src.id], audience: PUBLIC, now: day('10') });
  const old = writeNote({ file: h.file, kind: 'self', body: '争执之后我一向先道歉', refs: [src.id], audience: PUBLIC, now: day('09') });
  observe({ file: h.file, from: { kind: 'system', person_id: null }, body: '旧说法被新说法取代', refs: [old.id], tags: ['superseded'], audience: PUBLIC, now: day('12') });
  const events = readEvents(h.file);

  // 正常路径（对照）：真实 renderSelfTestimony 有证词行、cold:false、problems 里没有任何 failed:true。
  const good = renderSelfTestimony(events, { budgetChars: 100000, topic: '争执' });
  assert.ok(good.entries.length >= 2 && good.cold === false, '正常路径照常渲染证词');
  assert.equal(good.problems.some((p) => p && p.failed === true), false, '正常路径不自报失败');

  // 故障注入：临时替换 Array.prototype.slice，只在调用栈来自 statementFade / visibleStatements 时抛一次，
  // 让 fade.js 自己的 try→catch 失败分支真实执行（不是手工塞一个 failed 对象给消费端）。同步调用，finally 立刻恢复。
  const origSlice = Array.prototype.slice;
  const poison = (stageName, fn) => {
    Array.prototype.slice = function poisonedSlice(...args) {
      let hit = false;
      try { hit = String(new Error().stack).includes(stageName); } catch { hit = false; }
      if (hit) throw new Error(`合成故障：只打断 ${stageName} 内部的 slice`);
      return origSlice.apply(this, args);
    };
    try { return fn(); } finally { Array.prototype.slice = origSlice; }
  };
  assert.equal(Array.prototype.slice, origSlice, '注入器自身不改掉 slice');

  // ① 真实 statementFade：自报结构化失败（failed:true + stage:'fade'），不只是中文文案。
  const fadeFailed = poison('statementFade', () => statementFade(events));
  assert.deepEqual([fadeFailed.active, fadeFailed.faded], [[], []]);
  assert.equal(fadeFailed.problems.length, 1);
  const fp = fadeFailed.problems[0];
  assert.equal(fp.failed, true, 'fade.js 生产 catch 必须写 failed:true');
  assert.equal(fp.stage, 'fade', 'fade.js 生产 catch 必须写 stage:fade');

  // ② 真实 renderSelfTestimony（render.js 的 collectGate → renderSelfCore）：把 fade 的失败透传进 rendered.problems，
  //    并且整路不出（不能把「算不出淡出/门控」当成「没有要隐藏的旧陈述」照常渲染，也不能误报冷启动）。
  const renderedFailed = poison('statementFade', () => renderSelfTestimony(events, { budgetChars: 100000, topic: '争执' }));
  assert.deepEqual(renderedFailed.text, '');
  assert.deepEqual(renderedFailed.lines, []);
  assert.deepEqual(renderedFailed.entries, []);
  assert.equal(renderedFailed.cold, false, '计算失败不是冷启动');
  assert.equal(renderedFailed.withdrawn.length, 0);
  assert.ok(renderedFailed.problems.some((p) => p && p.failed === true && p.stage === 'fade'), 'render.js 真实透传 {failed:true, stage:fade}');
  // 旧五键形状 renderSelfStatements 同源同值透传。
  const statementsFailed = poison('statementFade', () => renderSelfStatements(events, { budgetChars: 100000, topic: '争执' }));
  assert.deepEqual([statementsFailed.text, statementsFailed.lines.length, statementsFailed.cold], ['', 0, false]);
  assert.ok(statementsFailed.problems.some((p) => p && p.failed === true && p.stage === 'fade'));

  // ③ 真实 visibleStatements：同样的真实 catch → {failed:true, stage:'visibility'}。
  const visFailed = poison('visibleStatements', () => visibleStatements(events, { topic: '争执' }));
  assert.deepEqual([visFailed.visible, visFailed.hidden], [[], []]);
  assert.equal(visFailed.problems.length, 1);
  assert.equal(visFailed.problems[0].failed, true, 'fade.js 可见性 catch 必须写 failed:true');
  assert.equal(visFailed.problems[0].stage, 'visibility', '可见性失败必须写 stage:visibility');

  // ④ render.js 的可见性门控失败透传：statementFade 正常（有 superseded 的旧陈述 → 必须走 visibleStatements 门控），
  //    只有 visibleStatements 真实失败 → collectGate 识别 reportedFailure(vis.problems) → 整路空证词 + problems 带 visibility 失败。
  const renderedGateFailed = poison('visibleStatements', () => renderSelfTestimony(events, { budgetChars: 100000, topic: '争执' }));
  assert.deepEqual(renderedGateFailed.entries, []);
  assert.deepEqual(renderedGateFailed.lines, []);
  assert.equal(renderedGateFailed.text, '');
  assert.equal(renderedGateFailed.cold, false, '门控失败不是冷启动');
  assert.ok(renderedGateFailed.problems.some((p) => p && p.failed === true && p.stage === 'visibility'), 'render.js 真实透传 {failed:true, stage:visibility}');

  // ⑤ 消费端走默认真实实现（selfTestimonyOf 不传第三个 impl 参数）：真实 render/visible 链路的失败 → null。
  assert.equal(poison('statementFade', () => selfTestimonyOf(events, '争执')), null, '真实 fade 阶段失败 → selfTestimonyOf null');
  assert.equal(poison('visibleStatements', () => selfTestimonyOf(events, '争执')), null, '真实 visibility 阶段失败 → selfTestimonyOf null');
  // 对照：没注入时同一条默认真实链路照常返回证词映射（说明上面的 null 只来自故障）。
  const ok = selfTestimonyOf(events, '争执');
  assert.ok(ok && ok.lines.size >= 2, '默认真实链路正常时给出证词映射');
  assert.equal(Array.prototype.slice, origSlice, 'slice 已恢复');
});
// ── harden-th（TH-245-10）：真实挂载的 perch_recall 对非字符串 query 的对照（旧 buildInjection 侧已随 core-249 退役，现役侧补齐）──

test('TH-245-10 真实挂载 perch_recall 的 query：缺省 / 显式 null / 数字 / 数组 / 布尔 / 对象 / 空串 / 纯空白一律 bad-args 且不读账本；合法字符串照常命中', async (t) => {
  const h = mountRecall(t);
  const said = seen(h, '窗台上的绿萝有三片新叶');
  const before = readFileSync(h.file, 'utf8');
  const origRead = fs.readFileSync;
  const spy = { ledgerReads: 0 };
  fs.readFileSync = function patched(p, ...rest) { if (p === h.file) spy.ledgerReads += 1; return origRead.call(this, p, ...rest); };
  t.after(() => { fs.readFileSync = origRead; });
  const badQueries = [
    ['缺省', {}],
    ['显式 undefined', { query: undefined }],
    ['显式 null', { query: null }],
    ['数字', { query: 42 }],
    ['数组', { query: ['绿萝'] }],
    ['布尔', { query: true }],
    ['对象', { query: { text: '绿萝' } }],
    ['空串', { query: '' }],
    ['纯空白', { query: '   \t ' }],
  ];
  try {
    for (const [label, args] of badQueries) {
      const r = await h.call(args);
      assert.equal(r.ok, false, `${label} query 必须被拒`);
      assert.equal(r.why, 'bad-args', `${label} query → bad-args`);
      assert.equal(Array.isArray(r.items), false, `${label} query 不返回条目`);
    }
    assert.equal(spy.ledgerReads, 0, '以上非法 query 全部在入口被拒：一次账本读取都没发生');
  } finally { fs.readFileSync = origRead; }
  // 对照：合法字符串 query 走真实检索，命中那条合成事件；账本只读、字节不变。
  const ok = await h.call({ query: '绿萝' });
  assert.equal(ok.ok, true);
  assert.ok(ok.items.some((i) => i.id === said.id), '合法 query 照常命中');
  assert.equal(readFileSync(h.file, 'utf8'), before, '查询不改账');
});
