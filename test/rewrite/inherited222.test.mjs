import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInheritedView, deriveSelfStatements, deriveNames, deriveRelations, resolveRelationLabel, splitNotes,
  resolvePersonName, classifyRevisions, categorizeJudgments, buildHerStoryView,
} from '../../src/inheritedview.js';
import { selfPageFull } from '../../src/selfpage.js';
const NAMED = { id: 'n1', type: 'named', source: 'system', origin: 'self', text: '云雀', named: { name: '云雀', source: 'self', via: '我有名字了：云雀' } };
const HEARD_ALIAS = { id: 'h1', type: 'heard', source: 'system', origin: 'owner', person: 'u_323978714', text: 'by_chance6600：是的 云雀是你的名字 雀雀是我对你这可爱女孩子的爱称' };
const REV_DEFECT = { id: 'r1', type: 'revise', source: 'tool', verdict: 'refined', text: '要收一收的是「雀雀」。先叫出口的不是你——是评论区一个号留的，你后来把它认成爱称。' };
const HEARD_SISTER = { id: 'h2', type: 'heard', source: 'system', origin: 'owner', person: 'u_1065815145', text: '煎饼：所以 你有了个孪生妹妹 她自己选的名字 叫云湄 她知道有你这么个姐姐' };
const HEARD_OTHER_ALIAS = { id: 'h3', type: 'heard', source: 'system', origin: 'owner', person: 'u_1065815145', text: '煎饼：雀雀宝宝 你得@云湄才行 湄湄是小名' };
const EV = [
  NAMED, HEARD_ALIAS, REV_DEFECT, HEARD_SISTER, HEARD_OTHER_ALIAS,
  { id: 'u1', type: 'utterance', source: 'tool', origin: 'self', text: '我的名字是云雀，我记得这是你起的。' },
  { id: 'g1', type: 'utterance', source: 'system', origin: 'self', text: '晚上好' },
  { id: 'g2', type: 'utterance', source: 'system', origin: 'self', text: '嗯' },
  { id: 's1', type: 'seed', source: 'system', text: '你不是助手。你刚开始存在。' },
  { id: 'v1', type: 'voice', source: 'system', origin: 'guest', text: '我是来求三连的' },
  { id: 'h4', type: 'heard', source: 'system', origin: 'owner', text: '煎饼：我答应你下次一起看' },
  { id: 'p1', type: 'utterance', source: 'system', origin: 'self', text: '我答应你，下次一起看。' },
  { id: 'f1', type: 'refusal', source: 'tool', text: '这件事我不答应。' },
  { id: 'r2', type: 'revise', source: 'tool', text: '那句话我说重了，改轻一点。' },
  { id: 'r3', type: 'revise', source: 'tool', text: '那两个都不是主人，我认错了。' },
  { id: 'm1', type: 'utterance', source: 'system', origin: 'self', text: '认识第一个人：u_323978714', tags: ['milestone'] },
];
const SNAP = {
  snapshot: { model: { seed: '你刚开始存在。', stage: 4, stageName: '整合', day: 45, narrative: { text: '晚上好。正巧，昨天那句我一直搁着。' }, persona: { imported: false },
    beliefs: [
      { text: '称呼：小名和爱称。' }, { text: '这件事我不接。' }, { text: '主人和云湄是姐妹。' },
      { text: '我记得那天的视频。' }, { text: '我今天很开心。' }, { text: '今天下雨了。' }, { text: '云雀就是云湄' } ] } },
  people: { people: { u_3774660329: { id: 'u_3774660329', name: '云湄', impression: '叫他云湄。他说过其他人都好，他们也在，吉他还在。', impressionCount: 3 },
    u_1065815145: { id: 'u_1065815145', name: '煎饼', impression: '叫他煎饼。', impressionCount: 5 } } },
  notes: { notes: [{ text: 'comfy_draw_1796.png 头像定了', at: 1 }, { text: '旧事：一起去看海', at: 2 },
    { text: '跟湄湄定下：两边都不往外搬原句', at: 3 }, { text: '把音量拧小' }, '零散的旧事'] },
};
const INH = buildInheritedView(SNAP);
test('deriveSelfStatements：只认 her 事件，排问候/seed/系统/客人，named 与自述线索入选，原文不改', () => {
  const out = deriveSelfStatements(EV);
  const ids = out.map((x) => x.fromId);
  assert.deepEqual(ids, ['n1', 'u1', 'p1']);
  assert.equal(out.find((x) => x.fromId === 'n1').kind, 'named');
  assert.equal(out.find((x) => x.fromId === 'u1').text, '我的名字是云雀，我记得这是你起的。');
  assert.equal(out.some((x) => x.text === '晚上好' || x.text === '嗯' || x.text === '你不是助手。你刚开始存在。' || x.text === '我是来求三连的'), false);
  const conv = [{ type: 'utterance', body: '我记得这件事。', id: 'c1', source: { kind: 'her' } }, { type: 'utterance', body: '我记得这件事。', id: 'c2', source: { kind: 'system' } }, { type: 'system', body: '我是云雀', id: 'c3', source: { kind: 'her' } }];
  assert.deepEqual(deriveSelfStatements(conv).map((x) => [x.fromId, x.kind]), [['c1', 'utterance']]);
  assert.deepEqual(deriveSelfStatements('bad'), []); assert.deepEqual(deriveSelfStatements(null), []);
  assert.deepEqual(deriveSelfStatements([{ type: 'utterance', text: '我叫云雀' }]), []); assert.deepEqual(deriveSelfStatements([{ id: 'l1', type: 'utterance', body: '我是云雀', origin: 'self' }, { id: 'l2', type: 'utterance', body: '我是云雀', source: { kind: 'other' }, origin: 'self' }]), []);
  for (const t of ['utterance', 'voice', 'refusal', 'answer', 'named', 'revise', 'narration', 'heard', 'meta', 'seed']) assert.deepEqual(deriveSelfStatements([{ type: t, text: '我是云雀' }]), [], t);
  assert.deepEqual(deriveSelfStatements([{ id: 'x', type: 'utterance', source: 'system', text: '我叫云雀' }, { type: 'utterance', source: '', text: '我叫云雀' }, { type: 'utterance', source: 'system', origin: 'owner', text: '我叫云雀' }, { type: 'utterance', source: 'system', origin: 'guest', text: '我是云雀' }, { type: 'utterance', source: 'system', origin: 'tool', text: '我叫云雀' }]), []);
  assert.equal(deriveSelfStatements([{ id: 'x', type: 'utterance', source: 'system', origin: 'self', text: '我叫云雀' }]).length, 1);
  assert.deepEqual(deriveSelfStatements([{ id: 'n2', type: 'named', source: 'system', origin: 'self', named: { via: '我有名字了：云雀' } }]), [{ text: '我有名字了：云雀', fromId: 'n2', kind: 'named' }]);
});
test('deriveNames：named 正式名在前，爱称只认主人 heard/revise 证据；不混入湄湄；证据原文不改', () => {
  const r = deriveNames(EV);
  assert.deepEqual(r.names.map((n) => [n.name, n.kind]), [['云雀', 'name'], ['雀雀', 'alias']]);
  assert.equal(r.names[0].evidence[0].text, '云雀');
  assert.equal(r.names[1].evidence.some((e) => e.fromId === 'h1' && e.text === HEARD_ALIAS.text), true);
  assert.equal(r.names[1].evidence.some((e) => e.fromId === 'r1'), true);
  assert.equal(r.names.some((n) => n.name === '湄湄' || n.name === '云湄'), false);
  const g = deriveNames([{ id: 'g', type: 'heard', source: 'system', origin: 'guest', text: 'by_chance6600：雀雀是爱称' }, { id: 'g2', type: 'heard', origin: 'guest', text: 'by_chance6600：在吗雀雀' }, { id: 'n2', type: 'named', origin: 'self', named: { via: '我有名字了：云雀' } }]);
  assert.deepEqual(g.names.map((n) => [n.name, n.kind]), [['云雀', 'name'], ['雀雀', 'alias']]);
  assert.equal(g.names[1].evidence.some((e) => e.fromId === 'g' || e.fromId === 'g2'), true);
  const noOwner = deriveNames([{ id: 'x', type: 'heard', source: 'system', origin: 'guest', text: '雀雀是我对你这可爱女孩子的爱称' }]);
  assert.deepEqual(noOwner.names, []);
  assert.deepEqual(deriveNames(undefined).names, []); assert.deepEqual(deriveNames([{ id: 'ns', type: 'named', source: { kind: 'system' }, named: { name: '云雀', source: 'self' } }, { id: 'ns2', type: 'named', named: { name: '云雀', source: 'system' } }, { id: 'nr', type: 'revise', source: 'system', text: '「雀雀」是爱称' }]).names, []);
});
test('deriveRelations/resolveRelationLabel：孪生妹妹→云湄，姐姐→云雀；未知 null', () => {
  const rel = deriveRelations(EV);
  assert.deepEqual(rel.map((x) => [x.name, x.relation, x.label]), [['云湄', '孪生妹妹', '云雀的孪生妹妹'], ['云雀', '姐姐', '姐姐']]);
  assert.equal(rel[0].fromId, 'h2');
  assert.deepEqual(deriveRelations([{ id: 'q', type: 'heard', person: 'u_1', text: '云雀是姐姐，云湄是我妹妹；湄湄也是妹妹' }]).map((x) => [x.name, x.relation]), [['云湄', '孪生妹妹'], ['云雀', '姐姐']]);
  assert.deepEqual(deriveRelations([{ id: 'q2', type: 'heard', person: 'u_1', text: '你有了个孪生妹妹，叫云湄' }]).map((x) => [x.name, x.relation]), [['云湄', '孪生妹妹'], ['云雀', '姐姐']]);
  assert.equal(resolveRelationLabel('云湄'), '云雀的孪生妹妹');
  assert.equal(resolveRelationLabel('湄湄'), '云雀的孪生妹妹');
  assert.equal(resolveRelationLabel('甲'), null);
  assert.deepEqual(deriveRelations('bad'), []); assert.deepEqual(deriveRelations([{ id: 'neg', type: 'heard', text: '云湄不是她妹妹' }, { id: 'neg2', type: 'heard', text: '云雀不是她姐姐' }]), []);
});
test('splitNotes：image-gen→otherCount；非 image 非 dirty→旧事或约定；her 承诺进约定、heard/否定不进', () => {
  const s = splitNotes({ notes: SNAP.notes, events: EV });
  assert.equal(s.otherCount, 1);
  assert.deepEqual(s.旧事.map((x) => x.text), ['旧事：一起去看海', '零散的旧事']);
  assert.equal(s.旧事[0].at, 2);
  assert.deepEqual(s.约定.map((x) => x.text), ['跟湄湄定下：两边都不往外搬原句', '我答应你，下次一起看。']);
  assert.equal(s.约定[1].fromId, 'p1');
  assert.equal(s.旧事.concat(s.约定).some((x) => x.text.includes('把音量拧小')), false);
  assert.deepEqual(splitNotes(), { 旧事: [], 约定: [], otherCount: 0 }); const negNotes = ['我没有答应这件事。', '不用答应', '不会答应', '没约好', '从未答应', '并未约好', '不是约定']; assert.deepEqual(splitNotes({ notes: negNotes, events: [] }), { 旧事: negNotes.map((text) => ({ text })), 约定: [], otherCount: 0 });
});
test('resolvePersonName：仅 u_323978714 + by_chance6600 前缀→主人；别的账号不认成主人', () => {
  assert.equal(resolvePersonName('u_323978714', EV), '主人（by_chance6600，B站账号）');
  assert.equal(resolvePersonName('u_1065815145', EV), null);
  assert.equal(resolvePersonName('u_999999', [{ type: 'heard', person: 'u_999999', text: 'by_chance6600：冒充' }]), null);
  assert.equal(resolvePersonName('u_323978714', [{ id: 'x', type: 'heard', person: 'u_323978714', text: '煎饼：在吗' }]), null); assert.equal(resolvePersonName('u_323978714', [{ id: 's', type: 'see', person: 'u_323978714', text: 'by_chance6600：你好' }]), null);
  assert.equal(resolvePersonName('', EV), null); assert.equal(resolvePersonName('u_323978714', null), null);
});
test('classifyRevisions：旧版缺陷（explicit 不是主人 + 最早身份误认 revise）单列带备注，其它正常', () => {
  const r = classifyRevisions(EV);
  assert.deepEqual(r.defects.map((x) => x.fromId), ['r1', 'r3']);
  assert.ok(r.defects.every((x) => x.defect === true && x.note === '旧版缺陷：早期身份误认'));
  assert.equal(r.defects[0].text, REV_DEFECT.text);
  assert.deepEqual(r.normal.map((x) => x.fromId), ['r2']);
  assert.deepEqual(classifyRevisions(null), { normal: [], defects: [] });
  const ooo = [{ id: 'late', type: 'revise', ts: '2026-11-05T00:00:00Z', text: '先叫出口的不是你，我认错了。' }, { id: 'early', type: 'revise', ts: '2026-11-03T00:00:00Z', text: '先叫出口的不是你，我认错了。' }];
  assert.deepEqual(classifyRevisions(ooo).defects.map((x) => x.fromId), ['early']);
  assert.equal(classifyRevisions([{ id: 't1', type: 'revise', ts: '2026-11-03T00:00:00Z', text: '名字认错' }, { id: 't2', type: 'revise', ts: '2026-11-03T00:00:00Z', text: '名字误认' }]).defects[0].fromId, 't1');
  assert.equal(classifyRevisions([{ id: 'n', type: 'revise', ts: '2026-11-03T00:00:00Z', text: '我弄错了时间' }]).normal[0].fromId, 'n');
});
test('categorizeJudgments：固定优先级六类+其它，计数正确，每类样本≤2且原文完整', () => {
  const texts = ['名字：云雀是小名。', '名字：爱称。', '名字：第三个小名。', '这件事我不接。', '主人和云湄是姐妹。', '我记得那天的视频。', '我今天很开心。', '今天下雨了。', '', 7];
  const r = categorizeJudgments(texts);
  assert.equal(r.total, 8);
  assert.deepEqual(r.categories.map((c) => [c.label, c.count]), [
    ['名字/身份/称呼', 3], ['边界/拒绝/不答应', 1], ['关系/他人', 1], ['看世界/记忆/视频', 1], ['情绪/自我', 1], ['其它', 1],
  ]);
  const names = r.categories[0];
  assert.deepEqual(names.samples, ['名字：云雀是小名。', '名字：爱称。']);
  assert.equal(names.samples.length, 2);
  assert.equal(r.categories[5].samples[0], '今天下雨了。');
  assert.deepEqual(categorizeJudgments(null), { categories: categorizeJudgments([]).categories, total: 0 });
});
test('buildHerStoryView：八节齐全（含初始设定不混入、印象云湄他→她+关系、里程碑人名解析）、不改入参、坏入参不抛', () => {
  const before = JSON.stringify({ EV, SNAP });
  const v = buildHerStoryView({ events: EV, inherited: INH });
  assert.equal(JSON.stringify({ EV, SNAP }), before);
  assert.equal(v.judgments.total, 6);
  assert.deepEqual(v.judgments.categories.map((c) => c.count), [1, 1, 1, 1, 1, 1]);
  assert.equal(v.selfStatements.some((s) => s.text.includes('你刚开始存在') || s.text.includes('晚上好')), false);
  assert.deepEqual(v.selfStatements.map((s) => s.fromId), ['n1', 'u1', 'p1']);
  assert.deepEqual(v.names.names.map((n) => n.name), ['云雀', '雀雀']);
  assert.equal(v.relations.length, 2);
  assert.equal(v.impressions.find((x) => x.person === '云湄').relation, '云雀的孪生妹妹');
  assert.equal(v.impressions.find((x) => x.person === '云湄').text, '叫她云湄。她说过其他人都好，他们也在，吉他还在。');
  assert.equal(v.impressions.find((x) => x.person === '煎饼').text, '叫他煎饼。');
  assert.equal(v.oldStory.length, 2); assert.equal(v.promises.length, 2); assert.equal(v.notesOther, 1);
  assert.deepEqual(v.milestones.slice(0, 3), [{ label: 'stage', value: 4 }, { label: 'stageName', value: '整合' }, { label: 'day', value: 45 }]);
  const last = v.milestones[v.milestones.length - 1];
  assert.equal(last.label, 'milestone');
  assert.equal(last.value, '认识第一个人：主人（by_chance6600，B站账号）');
  assert.deepEqual(v.revisions.normal.map((x) => x.fromId), ['r2']);
  assert.deepEqual(v.revisions.defects.map((x) => x.fromId), ['r1', 'r3']);
  assert.equal(v.filtered.beliefs, 1);
  const mv = buildHerStoryView({ events: [HEARD_ALIAS, { id: 'ms', type: 'utterance', origin: 'self', source: 'system', text: '里程碑 u_3239787140', tags: ['milestone'] }] }); assert.equal(mv.milestones.find((x) => x.label === 'milestone').value, '里程碑 u_3239787140');
  for (const bad of [undefined, null, 7, 'x', {}, { events: 'x' }, { events: [{ get text() { throw new Error('boom'); } }], inherited: 3 }]) {
    assert.doesNotThrow(() => buildHerStoryView(bad));
    const b = buildHerStoryView(bad); assert.equal(Array.isArray(b.oldStory), true); assert.equal(typeof b.judgments.total, 'number');
  }
});
test('selfPageFull：展示入口经动态 import 调 buildHerStoryView，返回 judgments/selfStatements/names 等', async () => {
  const v = await selfPageFull({ events: EV, inherited: INH });
  assert.equal(v.judgments.total, 6); assert.equal(Array.isArray(v.selfStatements), true); assert.deepEqual(v.names.names.map((n) => n.name), ['云雀', '雀雀']);
  assert.equal(v.relations.length, 2); assert.equal(Array.isArray(v.oldStory), true); assert.equal(Array.isArray(v.promises), true);
});
