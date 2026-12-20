// core-236（L2 心智/自我陈述接线）：perch_recall(kind='self') → render.renderSelfStatements + fade.visibleStatements。
// 走 plugin apply 注册的真实 perch_recall.execute（假 ctx + 临时账本 + capture 真写入的合成事件）；不触模型、不联网、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { herSpeak, observe, writeNote } from '../../src/capture.js';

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
  assert.equal(m.get(plain.id).text, `- 你说过：「约定的事我会记在心上」（2026-12-11，${plain.id}）（后来我改了：${revise.id}）`);
  assert.equal(m.get(unsure.id).text, `- 你说过：「约定之前我不太确定自己是不是爱热闹」（2026-12-12，${unsure.id}）（当时说没想清楚）`);
  for (const item of r.items) {
    assert.deepEqual(Object.keys(item).sort(), ['citable', 'id', 'text', 'truncated']);
    assert.equal(item.citable, true);
  }
  // 只读：recall 不改账本
  assert.equal(readFileSync(h.file, 'utf8'), before);
  // 普通召回（不带 kind）仍是原话：证词渲染只作用于「翻自述」这一路
  const raw = await h.call({ query: '心上' });
  const rawItem = raw.items.find((i) => i.id === plain.id);
  assert.equal(rawItem.text, '约定的事我会记在心上');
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
  assert.equal(m.get(dropped.id).text, `- 你拒过：「不想晚上出门」（2026-12-10，${dropped.id}）（后来撤回了：${rev.id}）`);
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
