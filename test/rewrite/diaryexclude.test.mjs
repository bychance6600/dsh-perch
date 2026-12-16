import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEvents } from '../../src/snapshot.js';
import { herSpeak, observe, writeDiary, isDiary } from '../../src/capture.js';
import { graphView } from '../../src/graph.js';
import { selfStatements, boundaries, milestones, selfPage } from '../../src/selfpage.js';
import { readOverview, readMemoryStatus } from '../../src/readquery.js';
import { readCatalog, readGraphSlice } from '../../src/catalogmap.js';
import { readGraphDisplay } from '../../src/graphdisplay.js';
import { reflectionMarker } from '../../src/reflect.js';
import { search } from '../../src/search.js';
import { perchRecall } from '../../src/toolnotes.js';
import { buildInjection } from '../../src/injection.js';
import { readToday } from '../../src/dayread.js';
import { readBodies } from '../../src/readbodies.js';

const DAY = '2026-12-16';
const TS = '2026-12-16T04:00:00.000Z';
const NOW = () => new Date(TS);
const OWNER = { viewer: 'owner', instanceId: 'i1' };
const HER = { kind: 'her', person_id: null };
const OWN = { kind: 'owner', id: null };
const BASE = { ts: TS, source: HER, audience: OWN };

function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-diary-exclude-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'events.jsonl');
}

test('graphView/readOverview/readMemoryStatus/readCatalog 派生不含 diary；readGraphSlice/Display 当日 memory 节点不含 diary', (t) => {
  const file = fresh(t);
  const say = herSpeak({ file, body: '湖边说', id: 'ev-say', now: NOW });
  const obs = observe({ file, from: { kind: 'world' }, body: '湖边观察', now: NOW });
  const diary = writeDiary({ file, body: '湖边日记 松果', id: 'ev-diary', now: NOW });
  assert.equal(isDiary(diary), true);
  // 带额外标签的日记：不过滤就会被 self / impressions / aliases 计入。
  const diaryEvents = [
    { ...BASE, id: 'd-stmt', seq: 101, type: 'utterance', action: 'say', body: '日记陈述', refs: ['ev-obs'], tags: ['diary', 'self-statement'] },
    { ...BASE, id: 'd-refusal', seq: 102, type: 'refusal', action: null, body: '日记边界', refs: [], tags: ['diary'] },
    { ...BASE, id: 'd-milestone', seq: 103, type: 'utterance', action: null, body: '日记里程碑', refs: [], tags: ['diary', 'milestone'] },
    { ...BASE, id: 'd-imp', seq: 104, type: 'utterance', action: 'say', body: '日记印象', refs: ['ev-obs'], tags: ['diary', 'impression', 'impression:p1'] },
    { ...BASE, id: 'd-alias', seq: 105, type: 'entity-alias-confirmed', action: null, body: JSON.stringify({ alias: '日记别名', canonical: '湖' }), refs: [], tags: ['diary'] },
  ];
  const normal = [
    { ...BASE, id: 'imp-ok', seq: 106, type: 'utterance', action: 'say', body: '普通印象', refs: ['ev-obs'], tags: ['impression', 'impression:p1'] },
    { ...BASE, id: 'alias-ok', seq: 107, type: 'entity-alias-confirmed', action: null, body: JSON.stringify({ alias: '普通别名', canonical: '湖' }), refs: [], tags: [] },
  ];
  for (const ev of diaryEvents) assert.equal(isDiary(ev), true);
  const events = [...readEvents(file), ...diaryEvents, ...normal];
  const nonDiary = events.filter((e) => !isDiary(e)).length;
  assert.equal(nonDiary, 4);

  const view = graphView(events);
  assert.equal(view.overview.events, nonDiary);
  assert.deepEqual(view.self, { statements: [], boundaries: [], milestones: [] });
  assert.deepEqual(view.aliases, { 普通别名: '湖' });
  assert.deepEqual(view.impressions.map((i) => i.id), ['imp-ok']);
  assert.ok(!JSON.stringify(view).includes('日记'));

  const ov = readOverview(events, OWNER, {});
  assert.equal(ov.ok, true);
  assert.equal(ov.overview.events, nonDiary);
  const ms = readMemoryStatus(events, OWNER, {});
  assert.equal(ms.ok, true);
  assert.equal(ms.overview.events, nonDiary);

  const cat = readCatalog(events, OWNER, {});
  assert.equal(cat.ok, true);
  assert.deepEqual(cat.self, { statements: [], boundaries: [], milestones: [] });
  assert.deepEqual(cat.aliases, { 普通别名: '湖' });
  assert.deepEqual(cat.impressions.map((i) => i.id), ['imp-ok']);

  const slice = readGraphSlice(readEvents(file), OWNER, { date: DAY, timeZone: 'UTC' });
  assert.equal(slice.ok, true);
  const memIds = slice.nodes.filter((n) => n.kind === 'memory').map((n) => n.id).sort();
  assert.deepEqual(memIds, [say.id, obs.id].sort());
  assert.ok(!memIds.includes(diary.id));
  const disp = readGraphDisplay(readEvents(file), OWNER, { date: DAY, timeZone: 'UTC' });
  assert.equal(disp.ok, true);
  assert.deepEqual(disp.nodes.filter((n) => n.kind === 'memory').map((n) => n.id).sort(), [say.id, obs.id].sort());
  assert.equal(disp.stats.byKind.memory, 2);
});

test('readMemoryStatus：status 三清单（cold/almostSolidified/contradictions）也不含 diary', () => {
  const ev = (seq, over = {}) => ({ ...BASE, id: `e${seq}`, seq, type: 'utterance', action: 'say', body: '正文', refs: [], tags: [], ...over });
  const events = [
    { ...BASE, id: 'd1', seq: 1, type: 'think', action: 'think', body: '日记', refs: [], tags: ['diary'] },
    ev(2, { refs: ['d1'] }),
    ev(3, { refs: ['d1'] }),
    ev(4),
    { ...BASE, id: 'd5', seq: 5, type: 'utterance', action: null, body: '日记矛盾', refs: ['e2'], tags: ['diary', 'contradicts'] },
  ];
  assert.equal(events.filter((e) => isDiary(e)).length, 2);
  const narrow = readMemoryStatus(events, OWNER, { window: 1, mentionsNeeded: 3 });
  assert.equal(narrow.ok, true);
  assert.equal(narrow.overview.events, 3);
  // 不过滤时 d1 会进 cold、d5 会进 contradictions、d1 被 e2/e3 提及两次会进 almostSolidified。
  assert.deepEqual(narrow.status.cold, ['e2', 'e3']);
  assert.deepEqual(narrow.status.almostSolidified, []);
  assert.deepEqual(narrow.status.contradictions, []);
  const wide = readMemoryStatus(events, OWNER, {});
  assert.equal(wide.ok, true);
  assert.deepEqual(wide.status.cold, [], '默认 window:50 对照：无冷区');
});

test('selfpage 四函数：传入含 diary 事件也不出日记条目，普通条目照常', () => {
  const events = [
    { ...BASE, id: 's-ok', seq: 1, type: 'utterance', action: 'say', body: '普通陈述', refs: ['x'], tags: ['self-statement'] },
    { ...BASE, id: 'd-stmt', seq: 2, type: 'utterance', action: 'say', body: '日记陈述', refs: ['x'], tags: ['diary', 'self-statement'] },
    { ...BASE, id: 'b-ok', seq: 3, type: 'refusal', action: null, body: '普通边界', refs: [], tags: [] },
    { ...BASE, id: 'd-refusal', seq: 4, type: 'refusal', action: null, body: '日记边界', refs: [], tags: ['diary'] },
    { ...BASE, id: 'm-ok', seq: 5, type: 'utterance', action: null, body: '普通里程碑', refs: [], tags: ['milestone'] },
    { ...BASE, id: 'd-milestone', seq: 6, type: 'utterance', action: null, body: '日记里程碑', refs: [], tags: ['diary', 'milestone'] },
  ];
  assert.deepEqual(selfStatements(events).statements.map((s) => s.id), ['s-ok']);
  assert.deepEqual(boundaries(events).items.map((i) => i.id), ['b-ok']);
  assert.deepEqual(milestones(events).items.map((i) => i.id), ['m-ok']);
  const page = selfPage(events);
  assert.deepEqual(page.statements.map((s) => s.id), ['s-ok']);
  assert.deepEqual(page.boundaries.map((i) => i.id), ['b-ok']);
  assert.deepEqual(page.milestones.map((i) => i.id), ['m-ok']);
  const onlyDiary = events.filter((e) => isDiary(e));
  assert.deepEqual(selfPage(onlyDiary), { statements: [], boundaries: [], milestones: [] });
});

test('reflectionMarker：日记不推高 marker，非日记 think 仍计入', (t) => {
  const file = fresh(t);
  const diary = writeDiary({ file, body: '湖边日记', now: NOW });
  const atEnd = { ...diary, id: 'd-last', seq: 99 };
  const think50 = { ...BASE, id: 'r-50', seq: 50, type: 'think', action: 'think', body: '想想', refs: [], tags: [] };
  const think120 = { ...BASE, id: 'r-120', seq: 120, type: 'think', action: 'think', body: '再想想', refs: [], tags: [] };
  assert.equal(isDiary(atEnd), true);
  assert.equal(reflectionMarker([think50, atEnd]), 50);
  assert.equal(reflectionMarker([atEnd, think50]), 50);
  assert.equal(reflectionMarker([atEnd]), 0);
  assert.equal(reflectionMarker([think50, atEnd, think120]), 120);
});

test('search 默认排除 diary、includeDiary:true 保留；perchRecall 默认不含、kind diary 含且 citable:false', (t) => {
  const file = fresh(t);
  const say = herSpeak({ file, body: '湖边说', id: 'ev-say', now: NOW });
  const obs = observe({ file, from: { kind: 'world' }, body: '湖边观察', now: NOW });
  const diary = writeDiary({ file, body: '湖边日记 松果', id: 'ev-diary', now: NOW });
  const events = readEvents(file);

  const def = search(events, '湖边');
  const defIds = def.results.map((r) => r.id);
  assert.ok(defIds.includes(say.id) && defIds.includes(obs.id));
  assert.ok(!defIds.includes(diary.id));
  assert.deepEqual(search(events, '松果').results, [], '只命中日记 → 默认无结果');
  const inc = search(events, '湖边', { includeDiary: true });
  assert.ok(inc.results.map((r) => r.id).includes(diary.id));
  assert.ok(search(events, '松果', { includeDiary: true }).results.map((r) => r.id).includes(diary.id));

  const deps = { file, now: NOW, reader: OWNER };
  const rDef = perchRecall({ query: '湖边' }, deps);
  assert.equal(rDef.ok, true);
  const rDefIds = rDef.items.map((i) => i.id);
  assert.ok(rDefIds.includes(say.id) && rDefIds.includes(obs.id));
  assert.ok(!rDefIds.includes(diary.id));
  const rDiary = perchRecall({ query: '湖边', kind: 'diary' }, deps);
  assert.deepEqual(rDiary.items, [{ id: diary.id, text: '湖边日记 松果', truncated: false, citable: false }]);
});

test('injection 上下文不含 diary；readToday/readBodies 直读仍含 diary（owner 可见）', (t) => {
  const file = fresh(t);
  const say = herSpeak({ file, body: '湖边说', id: 'ev-say', now: NOW });
  const diary = writeDiary({ file, body: '湖边日记 松果', id: 'ev-diary', now: NOW });
  const events = readEvents(file);
  const out = buildInjection({ reader: OWNER, events, query: '湖边', options: { now: '2026-12-16T05:00:00Z', search: { limit: 10 } } });
  assert.equal(out.ok, true);
  assert.ok(out.text.includes(say.body));
  assert.ok(!out.text.includes('湖边日记') && !out.text.includes('松果'));
  assert.equal(out.report.hitCount, 1);

  const today = readToday(events, OWNER, { date: DAY, timeZone: 'UTC' });
  assert.equal(today.ok, true);
  assert.ok(today.items.some((x) => x.id === diary.id));
  const bodies = readBodies(events, [say.id, diary.id], OWNER, {});
  assert.equal(bodies.ok, true);
  assert.deepEqual(bodies.items.map((x) => x.id), [say.id, diary.id]);
  assert.equal(bodies.items[1].body, '湖边日记 松果');
});
