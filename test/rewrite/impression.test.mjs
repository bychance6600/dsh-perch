import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IMPRESSION_TAG, IMPRESSION_SUBJECT_PREFIX, peopleKnown, impressions, impressionsAbout,
} from '../../src/impression.js';
import { presentImpressions, L2_WIRE_SECTIONS } from '../../src/l2wirepresent.js';

const TS = '2026-12-14T10:00:00+08:00';
const TS2 = '2026-12-14T11:00:00+08:00';
const HER = { kind: 'her', person_id: null };
const deepFreeze = (v) => { if (v !== null && typeof v === 'object') { Object.keys(v).forEach((k) => deepFreeze(v[k])); Object.freeze(v); } return v; };
const imp = (seq, id, over = {}) => ({ id, seq, type: 'utterance', ts: TS, body: `印象 ${id}`, refs: ['ev-old'], tags: [IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p1`], source: HER, action: 'say', ...over });
const revise = (seq, id, refs) => ({ id, seq, type: 'revise', ts: TS, body: '后来我改了', refs, tags: [], source: HER });
const ledger = (seq, over = {}) => ({ id: `ev-${seq}`, seq, type: 'heard', ts: TS, body: '有人说过话', refs: [], tags: [], source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null }, ...over });
function boom(base, key, message = 'boom') {
  const atom = { ...base };
  Object.defineProperty(atom, key, { get() { throw new Error(message); }, enumerable: true });
  return atom;
}
function keysOf(...objs) {
  const seen = [];
  const walk = (v) => { if (v !== null && typeof v === 'object') Object.keys(v).forEach((k) => { seen.push(k); walk(v[k]); }); };
  for (const o of objs) walk(o);
  return seen;
}

test('常量：IMPRESSION_TAG / IMPRESSION_SUBJECT_PREFIX 原样', () => {
  assert.equal(IMPRESSION_TAG, 'impression');
  assert.equal(IMPRESSION_SUBJECT_PREFIX, 'impression:');
});

test('peopleKnown：从 source.person_id 与 audience person 收集、去重、取最后、按 personId 升序；她的 null 不影响', () => {
  const out = peopleKnown([
    ledger(1, { source: HER }),
    ledger(2, { source: { kind: 'owner', person_id: 'p:b' }, audience: { kind: 'person', id: 'p:a' } }),
    ledger(3, { source: { kind: 'other', person_id: 'p:a' }, ts: TS2 }),
    ledger(4, { source: { kind: 'system', person_id: null }, audience: { kind: 'person', id: 'p:b' } }),
    ledger(5, { source: { kind: 'her', person_id: 'p:a' }, ts: TS2 }),
    ledger(6, { source: { kind: 'other', person_id: 'p:c' }, audience: { kind: 'person', id: 'p:c' } }),
    ledger(7, { source: { kind: 'other', person_id: 42 }, audience: { kind: 'group', id: 'g1' } }),
    ledger(8, { source: { kind: 'other', person_id: '  ' }, audience: { kind: 'owner', id: 'o1' } }),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.people, [
    { personId: 'p:a', lastSeq: 5, lastTs: TS2 },
    { personId: 'p:b', lastSeq: 4, lastTs: TS },
    { personId: 'p:c', lastSeq: 6, lastTs: TS },
  ]);
  assert.deepEqual(Object.keys(out.people[0]).sort(), ['lastSeq', 'lastTs', 'personId']);
  // 同一人在同一条里 source 与 audience 各出现一次只算一个；乱序输入按出现顺序，后出现的那条赢（哪怕 seq 更小）
  const dup = peopleKnown([
    ledger(9, { source: { kind: 'owner', person_id: 'p:x' }, audience: { kind: 'person', id: 'p:x' }, ts: TS2 }),
    ledger(3, { source: { kind: 'owner', person_id: 'p:x' } }),
  ]);
  assert.deepEqual(dup, { people: [{ personId: 'p:x', lastSeq: 3, lastTs: TS }], problems: [] });
});

test('peopleKnown：坏条目 / 稀疏 / 非数组 / getter 抛错 / 撤销 Proxy → 不抛，坏条目跳过或进 problems', () => {
  const nullProto = Object.assign(Object.create(null), ledger(3, { source: { kind: 'other', person_id: 'p:np' } }));
  const mixed = [null, 'x', 42, [], undefined, nullProto];
  mixed[9] = ledger(9, { audience: { kind: 'person', id: 'p:9' } });
  assert.deepEqual(peopleKnown(mixed), { people: [{ personId: 'p:9', lastSeq: 9, lastTs: TS }, { personId: 'p:np', lastSeq: 3, lastTs: TS }], problems: [] });
  const classy = Object.assign(new (class Thing {})(), ledger(4, { source: { kind: 'other', person_id: 'p:cls' } }));
  assert.deepEqual(peopleKnown([classy]), { people: [], problems: [] });
  for (const bad of [new Array(1), [null, 'x'], null, undefined, 'x', 7, {}]) assert.deepEqual(peopleKnown(bad), { people: [], problems: [] });
  const noSeq = ledger(1, { source: { kind: 'owner', person_id: 'p:ok' } });
  delete noSeq.seq;
  const broken = peopleKnown([
    noSeq,
    ledger(2, { source: { get person_id() { throw new Error('person_id 炸了'); } } }),
    ledger(3, { audience: { get kind() { throw new Error('kind 炸了'); } } }),
    boom(ledger(5), 'source', 'source 炸了'),
    boom(ledger(6), 'audience', 'audience 炸了'),
    { seq: 7, ts: TS, source: null, audience: 'nope' },
  ]);
  assert.deepEqual(broken.people, [{ personId: 'p:ok', lastSeq: undefined, lastTs: TS }]);
  assert.deepEqual(broken.problems.map((p) => p.seq), [2, 3, 5, 6]);
  assert.ok(broken.problems.every((p) => typeof p.why === 'string' && p.why.length > 0));
  assert.ok(broken.problems[0].why.includes('person_id 炸了') && broken.problems[1].why.includes('kind 炸了'));
  const arr = [];
  Object.defineProperty(arr, '0', { get() { throw new Error('entry getter failed'); } });
  const idx = peopleKnown(arr);
  assert.deepEqual(idx.people, []);
  assert.equal(idx.problems.length, 1);
  assert.equal(idx.problems[0].seq, undefined);
  assert.ok(idx.problems[0].why.includes('entry getter failed'));
  const revoked = Proxy.revocable([ledger(1, { source: { kind: 'other', person_id: 'p1' } })], {});
  revoked.revoke();
  assert.doesNotThrow(() => peopleKnown(revoked.proxy));
  assert.deepEqual(peopleKnown(revoked.proxy), { people: [], problems: [] });
});

test('impressions：her + think/utterance/say + impression + impression:p1 + refs 非空 → stated，subject p1，按 seq 升序', () => {
  const out = impressions([
    imp(3, 'i3'),
    imp(1, 'i1'),
    imp(2, 'i2', { tags: ['diary', IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p1`], type: 'utterance', action: null }),
    imp(4, 'i4', { type: 'think', action: 'say' }),
    imp(5, 'i5', { type: 'think', action: 'think' }),
  ]);
  assert.deepEqual(out, {
    items: ['i1', 'i2', 'i3', 'i4', 'i5'].map((id, i) => ({ id, seq: i + 1, ts: TS, subject: 'p1', body: `印象 ${id}`, refs: ['ev-old'], status: 'stated' })),
    problems: [],
  });
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['body', 'id', 'refs', 'seq', 'status', 'subject', 'ts']);
  assert.ok(!('revisedBy' in out.items[0]));
});

test('别人的话（owner/system/other/world）带 impression 标签 → 不进清单也不报 problem；非 think/utterance/say、没标签、非普通对象也不进', () => {
  const events = [
    imp(1, 'owner', { source: { kind: 'owner', person_id: 'p1' } }),
    imp(2, 'system', { source: { kind: 'system', person_id: null } }),
    imp(3, 'other', { source: { kind: 'other', person_id: 'p1' } }),
    imp(4, 'world', { source: { kind: 'world', person_id: null } }),
    imp(5, 'nosrc', { source: null }),
    imp(6, 'typeless', { source: undefined }),
    imp(7, 'see', { type: 'see', action: 'see' }),
    imp(8, 'do', { type: 'do', action: 'do' }),
    imp(9, 'notag', { tags: [`${IMPRESSION_SUBJECT_PREFIX}p1`] }),
    imp(10, 'diarytag', { tags: ['diary'] }),
    Object.assign(new (class Thing {})(), imp(11, 'classy')),
  ];
  assert.deepEqual(impressions(events), { items: [], problems: [] });
});

test('缺 refs / refs 不合法 / 主体标签缺失或重复或为空 / body 空 → problems，不进清单', () => {
  const missing = imp(1, 'r-missing');
  delete missing.refs;
  const out = impressions([
    missing,
    imp(2, 'r-empty', { refs: [] }),
    imp(3, 'r-elem', { refs: ['ev-old', 7] }),
    imp(4, 'r-str', { refs: 'ev-old' }),
    imp(5, 's-missing', { tags: [IMPRESSION_TAG] }),
    imp(6, 's-empty', { tags: [IMPRESSION_TAG, IMPRESSION_SUBJECT_PREFIX] }),
    imp(7, 's-two', { tags: [IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p1`, `${IMPRESSION_SUBJECT_PREFIX}p2`] }),
    imp(8, 's-dup', { tags: [IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p1`, `${IMPRESSION_SUBJECT_PREFIX}p1`] }),
    imp(9, 'body-empty', { body: '   ' }),
  ]);
  assert.deepEqual(out.items, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(out.problems.every((p) => typeof p.why === 'string' && p.why.length > 0));
  for (const i of [0, 1, 2, 3]) assert.ok(out.problems[i].why.includes('refs'));
  for (const i of [4, 6, 7]) assert.ok(out.problems[i].why.includes('主体标签'));
  assert.ok(out.problems[5].why.includes('personId') && out.problems[8].why.includes('body'));
});

test('revise：后面的标 revised + revisedBy，旧印象保留；早的 / 同 seq 不算；多条取 seq 最大（同 seq 取后出现）；没印象 → []', () => {
  const out = impressions([
    imp(2, 'i4'), imp(5, 'i1'), imp(6, 'i2'), imp(10, 'i3'),
    revise(1, 'r-early', ['i4']), revise(4, 'r-early2', ['i1']),
    revise(7, 'r1', ['i1', 'i2']), revise(9, 'r2', ['i1']),
    revise(10, 'r-same', ['i3']), revise(11, 'r-other', ['nope']),
    revise(12, 'r-tie-a', ['i4']), revise(12, 'r-tie-b', ['i4']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.items.map((i) => [i.id, i.status, i.revisedBy]), [
    ['i4', 'revised', 'r-tie-b'], ['i1', 'revised', 'r2'], ['i2', 'revised', 'r1'], ['i3', 'stated', undefined],
  ]);
  assert.deepEqual(out.items[1], { id: 'i1', seq: 5, ts: TS, subject: 'p1', body: '印象 i1', refs: ['ev-old'], status: 'revised', revisedBy: 'r2' });
  assert.ok(!('revisedBy' in out.items[3]));
  assert.deepEqual(impressions([]), { items: [], problems: [] });
  assert.deepEqual(impressions([revise(1, 'r1', ['nope']), ledger(2)]), { items: [], problems: [] });
});

test('impressionsAbout：按 subject 过滤；非字符串 personId → []；永不抛', () => {
  const events = [
    imp(1, 'i1'), imp(2, 'i2', { tags: [IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p2`] }),
    imp(3, 'i3'), revise(4, 'r1', ['i1']), imp(5, 'i4', { tags: [IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p2`] }),
  ];
  assert.deepEqual(impressionsAbout(events, 'p1').map((i) => [i.id, i.status]), [['i1', 'revised'], ['i3', 'stated']]);
  assert.deepEqual(impressionsAbout(events, 'p2').map((i) => i.id), ['i2', 'i4']);
  assert.deepEqual(impressionsAbout(events, 'nobody'), []);
  for (const bad of [undefined, null, 7, {}, [], () => {}]) assert.deepEqual(impressionsAbout(events, bad), []);
  assert.deepEqual(impressionsAbout(null, 'p1'), []);
});

test('结果无分数 / 计数字段（keys 检查）', () => {
  const events = [
    imp(1, 'i1'), imp(2, 'i2', { tags: [IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p2`] }),
    revise(3, 'r1', ['i1']),
    ledger(4, { source: { kind: 'owner', person_id: 'p1' }, audience: { kind: 'person', id: 'p2' } }),
  ];
  const a = impressions(events);
  const b = peopleKnown(events);
  assert.deepEqual(Object.keys(a).sort(), ['items', 'problems']);
  assert.deepEqual(Object.keys(b).sort(), ['people', 'problems']);
  const seen = keysOf(a, b, impressionsAbout(events, 'p1'));
  assert.ok(seen.length > 0);
  for (const key of seen) assert.ok(!/score|weight|confidence|count|total|sum|rank/i.test(key), `不允许的键：${key}`);
});

test('稀疏数组 / 非普通对象 / getter 抛错 / 撤销 Proxy → 不抛', () => {
  const nullProto = Object.assign(Object.create(null), imp(3, 'i3'));
  const mixed = [null, 'x', 42, [], undefined, nullProto];
  mixed[9] = imp(9, 'i9');
  const out = impressions(mixed);
  assert.deepEqual(out.items.map((i) => i.id), ['i3', 'i9']);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(impressions(new Array(1)), { items: [], problems: [] });
  const boomOut = impressions([
    boom(imp(1, 'i1'), 'tags', 'tags 炸了'),
    boom(imp(2, 'i2'), 'source', 'source 炸了'),
    boom(imp(3, 'i3'), 'body', 'body 炸了'),
    boom(imp(4, 'i4'), 'seq', 'seq 炸了'),
    boom(imp(5, 'i5'), 'refs', 'refs 炸了'),
  ]);
  assert.deepEqual(boomOut.items, []);
  assert.deepEqual(boomOut.problems.map((p) => p.seq), [1, 2, 3, undefined, 5]);
  for (const [i, text] of [[0, 'tags 炸了'], [1, 'source 炸了'], [2, 'body 炸了'], [3, 'seq 炸了'], [4, 'refs 炸了']]) {
    assert.ok(boomOut.problems[i].why.includes(text));
  }
  const arr = [];
  Object.defineProperty(arr, '0', { get() { throw new Error('entry getter failed'); } });
  const idx = impressions(arr);
  assert.deepEqual(idx.items, []);
  assert.equal(idx.problems.length, 1);
  assert.ok(idx.problems[0].why.includes('entry getter failed'));
  const tagsProxy = Proxy.revocable([IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p1`], {});
  tagsProxy.revoke();
  const herEvent = { ...imp(1, 'i1'), tags: tagsProxy.proxy };
  assert.doesNotThrow(() => impressions([herEvent]));
  assert.deepEqual(impressions([herEvent]).items, []);
  assert.equal(impressions([herEvent]).problems.length, 1);
  const otherEvent = { ...imp(2, 'i2', { source: { kind: 'owner', person_id: 'p1' } }), tags: tagsProxy.proxy };
  assert.deepEqual(impressions([otherEvent]), { items: [], problems: [] });
  const srcProxy = Proxy.revocable({ kind: 'her' }, {});
  srcProxy.revoke();
  assert.doesNotThrow(() => impressions([{ ...imp(3, 'i3'), source: srcProxy.proxy }]));
  const revokedEvents = Proxy.revocable([ledger(1)], {});
  revokedEvents.revoke();
  assert.doesNotThrow(() => impressions(revokedEvents.proxy));
  assert.deepEqual(impressions(revokedEvents.proxy), { items: [], problems: [] });
  const known = peopleKnown([{ ...ledger(1, { source: { kind: 'owner', person_id: 'p1' } }), tags: tagsProxy.proxy }]);
  assert.deepEqual(known, { people: [{ personId: 'p1', lastSeq: 1, lastTs: TS }], problems: [] });
});

test('纯函数：深冻结入参不被改；连调两次结果相同；返回的 refs 是拷贝', () => {
  const events = deepFreeze([
    imp(5, 'i5'), imp(1, 'i1'), revise(9, 'r9', ['i5']),
    ledger(2, { source: { kind: 'owner', person_id: 'p1' }, audience: { kind: 'person', id: 'p2' } }),
    ledger(3, { source: { kind: 'owner', person_id: 'p1' } }),
  ]);
  const snapshot = JSON.stringify(events);
  assert.deepEqual(impressions(events), impressions(events));
  assert.deepEqual(peopleKnown(events), peopleKnown(events));
  assert.deepEqual(impressionsAbout(events, 'p1'), impressionsAbout(events, 'p1'));
  assert.equal(JSON.stringify(events), snapshot);
  const direct = impressions(events);
  direct.items[0].refs.push('mutated');
  direct.items[0].body = '改了';
  assert.deepEqual(events[1].refs, ['ev-old']);
  assert.equal(events[1].body, '印象 i1');
});

test('presentImpressions：只列当前未改口印象，称呼用最近名字/群名片，空数据回空串；注册为 perch:impressions order 129', () => {
  const person = ledger(1, { source: { kind: 'other', person_id: 'p1', nickname: '果子', card: '果子名片' } });
  const a = imp(2, 'i1', { type: 'think', action: 'think', body: '说话很直接' });
  const b = imp(3, 'i2', { type: 'think', action: 'think', body: '旧看法' });
  const rev = revise(4, 'r1', ['i2']);
  const out = presentImpressions([person, a, b, rev]);
  assert.match(out, /^## 我对人的印象/);
  assert.ok(out.includes('对「果子名片」：说话很直接'));
  assert.ok(!out.includes('旧看法'), '已改口的旧印象不列');
  assert.equal(presentImpressions([]), '');
  assert.equal(presentImpressions(null), '');
  const wrapped = presentImpressions([person, imp(2, 'i1', { type: 'think', action: 'think', body: '第一行\n第二行' })]);
  assert.ok(wrapped.includes('第一行 第二行') && !wrapped.includes('\n第二行'), '正文换行不破坏列表');
  const sec = L2_WIRE_SECTIONS.find((s) => s.id === 'impressions');
  assert.deepEqual([sec && sec.name, sec && sec.order], ['perch:impressions', 129]);
});
