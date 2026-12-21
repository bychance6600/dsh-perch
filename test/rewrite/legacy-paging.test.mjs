// 旧版看法分页：只把旧条和原话出处递给她，不替她写判断；分页不重不漏、owner-only、只读。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { observe } from '../../src/capture.js';
import { buildLegacyView, legacyViewPage, legacyViewItems, writeLegacyView } from '../../src/legacyview.js';
import { perchRecall, perchRemember } from '../../src/toolnotes.js';
import { readEvents } from '../../src/snapshot.js';

const TS = '2026-12-22T02:00:00.000Z';
const NOW = () => new Date(TS);
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-legacy-paging-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const judgment = (i) => ({
  text: `旧看法 ${i}`,
  sourceId: `old-j-${i}`,
  quotes: [{ id: `ev-${i}`, ts: TS, type: 'heard', text: `原话 ${i}` }],
});

test('旧判断按原时间从早到晚排，条目显示旧版判断时间和曾取代原话', () => {
  const oldEvents = [
    { id: 'ev-sup', ts: '2026-10-20T08:00:00.000Z', type: 'utterance', text: '更早被取代的原话' },
  ];
  const snapshot = {
    model: {
      beliefs: [
        { id: 'old-new', text: '较新的判断', since: '2026-12-01T00:00:00.000Z' },
        { id: 'old-old', text: '较早的判断', since: '2026-11-01T00:00:00.000Z', supersedes: ['ev-sup'] },
        { id: 'old-mid', text: '中间的判断', since: '2026-11-15T00:00:00.000Z' },
        { id: 'old-none', text: '没有时间的判断' },
      ],
    },
  };
  const view = buildLegacyView({ snapshot, oldEvents });
  assert.deepEqual(view.judgments.map((x) => x.sourceId), ['old-old', 'old-mid', 'old-new', 'old-none']);

  // 即使旧文件本身顺序乱了，分页也按原始时间升序给（无时间排最后，id 在分页间稳定）。
  const unsorted = { ...view, judgments: [...view.judgments].reverse() };
  const page = legacyViewPage(unsorted, { category: 'judgment', limit: 10 });
  assert.deepEqual(page.items.map((x) => x.id), [
    'judgment:old-old', 'judgment:old-mid', 'judgment:old-new', 'judgment:old-none',
  ]);
  assert.equal(page.items[0].text.includes('旧版判断时间：2026-11-01T00:00:00.000Z'), true);
  assert.equal(page.items[0].text.includes('旧版曾取代的原话（ev-sup）：更早被取代的原话'), true);
  assert.equal(page.items[1].text.includes('旧版判断时间：2026-11-15T00:00:00.000Z'), true);
  assert.equal(page.items[2].text.includes('旧版判断时间：2026-12-01T00:00:00.000Z'), true);
  assert.equal(page.items[3].text.includes('旧版判断时间：'), false);
  assert.equal(page.nextOffset, null);
});

test('legacyViewPage：旧判断分页有 total/nextOffset、有原话出处、不重不漏，category 可筛选', () => {
  const judgments = Array.from({ length: 35 }, (_, i) => judgment(i + 1));
  const view = {
    judgments,
    impressions: [{ person: '甲', text: '印象一', quotes: [{ id: 'ev-imp', text: '印象原话' }] }],
    notes: [{ text: '便签一', sourceId: 'note-1' }, { text: '便签二' }],
    boundaries: [{ text: '边界一' }],
    selfStatements: [],
    initialSettings: [{ label: 'seed', text: '初始设定' }],
    identityDocs: [{ name: '身份', text: '身份正文' }],
    legacyNames: [{ name: '旧名', via: '叫旧名' }],
  };
  const first = legacyViewPage(view, { limit: 7, maxChars: 4000, category: 'judgment' });
  assert.equal(first.total, 35);
  assert.equal(first.offset, 0);
  assert.equal(first.items.length, 7);
  assert.equal(first.nextOffset, 7);
  assert.equal(first.items.every((x) => x.citable === false), true);
  assert.equal(first.items.every((x) => x.text.includes('旧版整理，可能不准')), true);
  assert.equal(first.items[0].text.includes('原话（ev-1）：原话 1'), true);
  assert.equal(first.items[0].text.includes('出处编号：old-j-1'), true);

  const seen = new Set();
  let offset = 0, pages = 0;
  while (offset !== null) {
    const page = legacyViewPage(view, { limit: 7, maxChars: 4000, offset, category: 'judgment' });
    assert.equal(page.total, 35);
    assert.equal(page.offset, offset);
    for (const it of page.items) {
      assert.equal(seen.has(it.id), false, `重复条目 ${it.id}`);
      seen.add(it.id);
      assert.equal(it.text.includes('原话（ev-'), true);
    }
    offset = page.nextOffset;
    pages += 1;
    assert.ok(pages <= 10);
  }
  assert.equal(seen.size, 35);
  assert.equal(pages, 5);

  const notes = legacyViewPage(view, { category: 'note', limit: 10 });
  assert.equal(notes.total, 2);
  assert.deepEqual(notes.items.map((x) => x.id), ['note:note-1', 'note:2']);
  assert.equal(legacyViewItems(view, { limit: 2 }).length, 2, '旧入口保持可用');
  assert.equal(legacyViewPage(view, { offset: 99, category: 'judgment' }).items.length, 0);
  assert.equal(legacyViewPage(view, { offset: 99, category: 'judgment' }).nextOffset, null);
});

test('真实规模：2929 条旧判断按页走完，不重不漏、nextOffset 最终为 null', () => {
  const view = { judgments: Array.from({ length: 2929 }, (_, i) => judgment(i + 1)) };
  const seen = new Set();
  let offset = 0, pages = 0;
  while (offset !== null) {
    const page = legacyViewPage(view, { limit: 10, maxChars: 4000, offset, category: 'judgment' });
    assert.equal(page.total, 2929);
    for (const it of page.items) {
      assert.equal(seen.has(it.id), false);
      seen.add(it.id);
    }
    offset = page.nextOffset;
    pages += 1;
    assert.ok(pages <= 400);
  }
  assert.equal(seen.size, 2929);
  assert.equal(pages, 293);
});

test('perch_recall kind=legacy：owner-only 分页只读，原话可引用；perch_remember 由她自己写判断', (t) => {
  const dir = tmp(t), file = path.join(dir, 'events.jsonl');
  const seenEv = observe({ file, from: { kind: 'owner', person_id: null }, body: '原话在这里', audience: { kind: 'owner', id: null }, now: NOW });
  const view = {
    judgments: Array.from({ length: 26 }, (_, i) => ({
      text: `旧看法 ${i + 1}`, sourceId: `old-j-${i + 1}`,
      quotes: [{ id: seenEv.id, ts: TS, type: 'heard', text: '原话在这里' }],
    })),
  };
  assert.equal(view.judgments.length, 26);
  const w = writeLegacyView({ root: dir, view, now: NOW });
  assert.equal(w.ok, true);
  const deps = (extra = {}) => ({ file, now: NOW, reader: { viewer: 'owner', instanceId: 'o1' }, legacyViewFile: w.file, ...extra });
  const before = fs.readFileSync(file, 'utf8');

  const p1 = perchRecall({ kind: 'legacy', category: 'judgment', limit: 10 }, deps());
  assert.equal(p1.ok, true);
  assert.equal(p1.total, 26);
  assert.equal(p1.offset, 0);
  assert.equal(p1.nextOffset, 10);
  assert.equal(p1.items.length, 10);
  assert.equal(p1.items.every((x) => x.citable === false), true);
  assert.equal(p1.items[0].text.includes('【旧版整理，可能不准】'), true);
  assert.equal(p1.items[0].text.includes(`原话（${seenEv.id}）：原话在这里`), true);
  const p2 = perchRecall({ kind: 'legacy', category: 'judgment', limit: 10, offset: p1.nextOffset }, deps());
  assert.equal(p2.nextOffset, 20);
  const p3 = perchRecall({ kind: 'legacy', category: 'judgment', limit: 10, offset: p2.nextOffset }, deps());
  assert.equal(p3.items.length, 6);
  assert.equal(p3.nextOffset, null);
  assert.equal(new Set([...p1.items, ...p2.items, ...p3.items].map((x) => x.id)).size, 26);
  assert.equal(fs.readFileSync(file, 'utf8'), before, '翻旧版参考不写账');
  assert.equal(readEvents(file).length, 1, '翻完也不替她写判断');

  // 参数边界：分页参数只属于 kind=legacy，非法值拒。
  for (const args of [
    { kind: 'legacy', offset: -1 }, { kind: 'legacy', offset: 1.5 }, { kind: 'legacy', offset: '0' },
    { kind: 'legacy', category: 'bogus' }, { query: '旧', offset: 0 }, { kind: 'names', offset: 0 },
    { kind: 'legacy', limit: 0 }, { kind: 'legacy', limit: 51 },
  ]) {
    const r = perchRecall(args, deps());
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.equal(r.why, 'bad-args');
  }
  const beyond = perchRecall({ kind: 'legacy', category: 'judgment', offset: 999 }, deps());
  assert.equal(beyond.ok, true);
  assert.deepEqual(beyond.items, []);
  assert.equal(beyond.nextOffset, null);

  // 非主人看不到旧版参考，也不泄漏 total。
  const guest = perchRecall({ kind: 'legacy', offset: 0, category: 'judgment' }, deps({ reader: { viewer: 'guest', instanceId: 'g1' } }));
  assert.deepEqual(guest, { ok: true, items: [] });
  const missing = perchRecall({ kind: 'legacy' }, { file, now: NOW, reader: { viewer: 'owner', instanceId: 'o1' }, legacyViewFile: path.join(dir, 'no-such.json') });
  assert.deepEqual(missing, { ok: true, items: [] });

  // 她看完后自己写新判断：系统只提供可引用原话，落账由 perch_remember 完成。
  const written = perchRemember({
    text: '这条旧看法我认一半，改成我自己的话', kind: 'judgment', stance: 'adopt',
    refs: [seenEv.id], evidence_refs: [seenEv.id], uncertainty: '有点犹豫',
  }, deps({ toolUseId: 'legacy-review-1' }));
  assert.deepEqual(written, { ok: true, written: true, eventId: 'legacy-review-1:result' });
  const evs = readEvents(file);
  assert.equal(evs.length, 2);
  const herJudgment = evs.at(-1);
  assert.equal(herJudgment.type, 'judgment');
  assert.equal(herJudgment.source.kind, 'her');
  assert.ok(herJudgment.tags.includes('stance:adopt'));
  assert.deepEqual(herJudgment.refs, [seenEv.id]);
  assert.equal(herJudgment.body, '这条旧看法我认一半，改成我自己的话');
});
