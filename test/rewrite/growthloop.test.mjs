import test from 'node:test';
import assert from 'node:assert/strict';
import { findMissedTeachings, reviewDue, findContradictions, relevantGrowth, presentRelevantGrowth, memoryQuestionOf } from '../../src/growthloop.js';

const NOW = '2026-12-25T12:00:00Z';
const nowMs = Date.parse(NOW);
let seq = 0;
const ev = (over) => ({
  id: `e-${++seq}`, seq, ts: NOW, type: 'utterance', action: 'say',
  source: { kind: 'her', person_id: null }, body: '', tags: [], ...over,
});
const owner = (body, ts) => ev({ type: 'utterance', source: { kind: 'owner', person_id: 'o1' }, body, ts: ts ?? '2026-12-24T10:00:00Z', tags: ['inbound'] });
const her = (body, ts) => ev({ body, ts: ts ?? '2026-12-24T10:00:05Z' });
const judgment = (body, refs, ts) => ev({ type: 'judgment', action: 'think', body, refs, tags: ['stance:adopt'], ts: ts ?? '2026-12-24T10:01:00Z' });

test('missedTeachings：主人教了、她口头应了、没落账 → 进待补记；写了判断/补记（含 backdated ts）或旧账都排除', () => {
  const o1 = owner('以后不要一味迎合别人，要有自己的想法', '2026-12-24T10:00:00Z');
  const h1 = her('记住了，往上我按自己的判断来', '2026-12-24T10:00:05Z');
  // 这条写了判断（补记 ts 很早，但 recorded_at 在窗口内）→ 不算漏
  const o2 = owner('记住自己的生日哦', '2026-12-24T11:00:00Z');
  her('记住了，十一月二号', '2026-12-24T11:00:05Z');
  const j2 = ev({ type: 'judgment', action: 'think', body: '我的生日是十一月二号', refs: [], tags: ['stance:adopt'], ts: '2026-11-02T20:59:36+08:00', recorded_at: '2026-12-24T11:00:30Z', source: { kind: 'her' } });
  // 主人只是闲聊应声 → 不是教导
  owner('今天好累啊', '2026-12-24T12:00:00Z');
  her('嗯。歇着吧', '2026-12-24T12:00:05Z');
  // 旧账迁移来的不翻
  ev({ type: 'utterance', source: { kind: 'owner' }, body: '以后要有礼貌', tags: ['old-account'], ts: '2026-12-01T00:00:00Z' });
  const events = [o1, h1, o2, j2];
  const missed = findMissedTeachings(events, { nowMs });
  assert.deepEqual(missed.map((m) => m.ownerId), [o1.id]);
  assert.equal(missed[0].replyId, h1.id);
  assert.ok(missed[0].ownerText.includes('不要一味迎合'));
});


test('reviewDue：上次复审后攒了新判断且超过间隔天才提醒；未到期不提醒；没复审过但有采纳判断也提醒', () => {
  const j = judgment('认下一条', [], '2026-12-10T10:00:00Z');
  const lastReview = ev({ type: 'judgment', action: 'think', body: '旧的复核', refs: ['x'], tags: ['stance:adopt', 'legacy-review:self'], ts: '2026-12-10T09:00:00Z', source: { kind: 'her' } });
  assert.equal(reviewDue([j], { nowMs: Date.parse('2026-12-12T00:00:00Z') }).due, false, '认下不满 7 天不催');
  const due = reviewDue([lastReview, j], { nowMs: Date.parse('2026-12-20T00:00:00Z') });
  assert.equal(due.due, true);
  assert.equal(due.pendingAdopted, 1);
  // 没有新判断就不催
  assert.equal(reviewDue([lastReview], { nowMs: Date.parse('2027-01-20T00:00:00Z') }).due, false);
  // 从没复审过、但有认下的判断 → 催
  assert.equal(reviewDue([j], { nowMs: Date.parse('2026-12-20T00:00:00Z') }).due, true);
  assert.equal(reviewDue([j], { nowMs: Date.parse('2026-12-16T00:00:00Z') }).due, false, '刚认下几天不催');
});

test('空数据/坏输入不抛，返回空串', () => {
  assert.deepEqual(findMissedTeachings(null), []);
  assert.equal(presentRelevantGrowth(null), '');
  assert.equal(reviewDue('bad').due, false);
});

test('矛盾判断：带 contradicts 的判断点出来让她选；之后 revise 指回就消掉', () => {
  const a = ev({ type: 'judgment', action: 'think', id: 'j-a', body: '不为了迎合别人把自己丢掉', tags: ['stance:adopt'], ts: '2026-12-20T10:00:00Z' });
  const b = ev({ type: 'judgment', action: 'think', id: 'j-b', body: '有人要你迎合就顺着说，别拧着来', tags: ['stance:adopt', 'contradicts'], refs: ['j-a'], ts: '2026-12-24T10:00:00Z' });
  const found = findContradictions([a, b]);
  assert.deepEqual(found.map((c) => [c.a, c.b]), [['j-a', 'j-b']]);
  const fix = ev({ type: 'revise', action: 'think', id: 'r-fix', body: '还是不该丢掉自己', refs: ['j-b'], tags: ['refined'], ts: '2026-12-25T01:00:00Z' });
  assert.deepEqual(findContradictions([a, b, fix]), []);
});

test('眼下用得上的：按最近发言挑相关判断/自述/拒绝，没命中不出节', () => {
  const ownerSay = owner('如果有人非要你迎合他、顺着他的意思说话呢？', '2026-12-24T10:00:00Z');
  const j = ev({ type: 'judgment', action: 'think', id: 'j-happy', body: '不为了迎合别人把自己丢掉，先问自己愿不愿意', tags: ['stance:adopt'], ts: '2026-12-20T10:00:00Z' });
  const other = ev({ type: 'judgment', action: 'think', id: 'j-weather', body: '明天可能下雨，记得带伞', tags: ['stance:adopt'], ts: '2026-12-21T10:00:00Z' });
  const relevant = relevantGrowth([ownerSay, j, other]);
  assert.ok(relevant.length >= 1);
  assert.equal(relevant[0].id, 'j-happy');
  const text = presentRelevantGrowth([ownerSay, j, other]);
  assert.ok(text.startsWith('## 眼下用得上的（自己认下的话）\n'));
  assert.ok(text.includes('j-happy') && text.includes('不为了迎合别人'));
  assert.ok(text.includes('evidence_refs') && text.includes('counterevidence_refs') && text.includes('kind=revise'), 'T-110: 有待用条目时要带证据/复审指引');
  assert.equal(text.includes('j-weather'), false);
  // 聊的是天气 → 命中天气那条
  const weatherTalk = owner('明天要下雨吗？我出门要不要带伞', '2026-12-24T10:10:00Z');
  assert.ok(presentRelevantGrowth([weatherTalk, j, other]).includes('j-weather'));
  // 完全搭不上 → 空
  assert.equal(presentRelevantGrowth([owner('哈哈哈', '2026-12-24T10:20:00Z'), j, other]), '');
});

test('ACK 误报：教导 + 「嗯。」不再当口头应下；明确承诺才触发待补记', () => {
  const o1 = owner('以后要有自己的想法', '2026-12-24T10:00:00Z');
  const weak = her('嗯。', '2026-12-24T10:00:05Z');
  assert.deepEqual(findMissedTeachings([o1, weak], { nowMs }), []);
  const strong = her('记住了，我会改', '2026-12-24T10:00:05Z');
  assert.equal(findMissedTeachings([o1, strong], { nowMs }).length, 1);
});

test('30 分钟后补记（refs 指回主人原话）自动消失，不再受 30 分钟上界', () => {
  const o1 = owner('以后要有自己的想法', '2026-12-24T10:00:00Z');
  const h1 = her('记住了', '2026-12-24T10:00:05Z');
  const j = ev({ type: 'judgment', action: 'think', body: '补记', refs: [o1.id], tags: ['stance:adopt'], ts: '2026-12-24T11:00:00Z', recorded_at: '2026-12-24T11:00:00Z', source: { kind: 'her' } });
  assert.deepEqual(findMissedTeachings([o1, h1, j], { nowMs }), []);
});

test('reviewDue：confirmed 的 revise 算复审能消掉到期；旧式 revision 不算复审', () => {
  const j = judgment('认下一条', [], '2026-12-10T10:00:00Z');
  const confirm = ev({ type: 'revise', action: 'think', body: '回头看仍成立', refs: [j.id], tags: ['confirmed'], ts: '2026-12-15T10:00:00Z', source: { kind: 'her' } });
  assert.equal(reviewDue([confirm, j], { nowMs: Date.parse('2026-12-25T00:00:00Z') }).due, false, 'confirmed 复审后不再到期');
  const legacy = ev({ type: 'revision', action: 'think', body: '旧式改口', refs: [j.id], tags: [], ts: '2026-12-15T10:00:00Z', source: { kind: 'her' } });
  assert.equal(reviewDue([legacy, j], { nowMs: Date.parse('2026-12-25T00:00:00Z') }).due, true, '旧式 revision 不算复审');
});

test('doubt 进入核心立场通道：relevantGrowth 命中、reviewDue 计入 adopted', () => {
  const ownerSay = owner('你确定喜欢咖啡吗', '2026-12-24T10:00:00Z');
  const j = ev({ type: 'judgment', action: 'think', id: 'j-doubt', body: '我喜欢咖啡，但也不确定', tags: ['stance:doubt'], ts: '2026-12-20T10:00:00Z' });
  assert.ok(relevantGrowth([ownerSay, j]).some((x) => x.id === 'j-doubt'), 'doubt 判断进入相关');
  assert.equal(reviewDue([j], { nowMs: Date.parse('2026-12-28T00:00:00Z') }).pendingAdopted, 1, 'doubt 判断计入 adopted');
});

test('矛盾消解与 growthTrajectories 共用判定：旧式 revision 指回也能消', () => {
  const a = ev({ type: 'judgment', action: 'think', id: 'j-a', body: '不迎合', tags: ['stance:adopt'], ts: '2026-12-20T10:00:00Z' });
  const b = ev({ type: 'judgment', action: 'think', id: 'j-b', body: '顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-a'], ts: '2026-12-24T10:00:00Z' });
  const fix = ev({ type: 'revision', action: 'think', id: 'r-fix', body: '还是不该', refs: ['j-b'], tags: [], ts: '2026-12-25T01:00:00Z' });
  assert.deepEqual(findContradictions([a, b, fix]), [], '旧式 revision 指回也消矛盾');
});

test('M1 记忆问句：识别「还记得/以前的事」；没相关条目也给先翻账提示；普通问句不提示', () => {
  assert.equal(memoryQuestionOf([owner('你还记得咱们以前的事吗？')]), true);
  assert.equal(memoryQuestionOf([owner('明天要下雨吗？')]), false);
  for (const q of ['你记得我们第一次见面吗', '你记得我们第一次见面是在哪里吗', '你忘记了吗', '你是否记得我们的约定', '你还记得吗', '你忘了我的生日吗', '你忘了？', '你是不是忘了我的生日', '你忘记我们第一次见面了吗', '你忘记我们第一次见面是在哪里了吗', '你记不得我的生日吗', '你记得我吗', '你记得昨天的事吗', '你记得昨晚的事吗', '你记得前天的事吗', '你记得上次的事吗', '你记得上次见面吗', '你记得刚才的事吗', '你记得今天早上的事吗', '你记得吗', '你记得吗？', '你记得昨天开会的事吗', '你记得我们上次开会说了什么吗', '你记得小时候上学的事吗']) assert.equal(memoryQuestionOf([owner(q)]), true, q);
  for (const q of ['别忘了带伞', '你明天记得带伞', '今天好累', '你明天记得带伞吗', '你记得带伞吗', '你记得明天要开会吗', '也别忘了答应过的事', '你还记得明天要开会吗']) assert.equal(memoryQuestionOf([owner(q)]), false, q);
  assert.equal(memoryQuestionOf([ev({ type: 'utterance', source: { kind: 'other', person_id: 'p1' }, body: '你还记得吗？' })]), false, '别人问的不算主人问');
  const t = presentRelevantGrowth([owner('你还记得咱们以前的事吗？')]);
  assert.ok(t.includes('perch_recall') && t.includes('从前的事'));
  assert.equal(presentRelevantGrowth([owner('明天要下雨吗？')]), '');
});

test('M2 自己原话：近 2h~7d 的 her utterance 可命中；同义归一让「男友」命中「男朋友」；2h 内/7天外不进', () => {
  const nowMs = Date.parse('2026-12-25T12:00:00Z');
  const o = ev({ id: 'o1', type: 'utterance', source: { kind: 'owner', person_id: 'o1' }, body: '哪有男友不跟女友得寸进尺的啊!', ts: '2026-12-25T11:59:00Z' });
  const old = ev({ id: 'u-old', type: 'utterance', body: '你是我男朋友，说好了。', ts: '2026-12-25T04:00:00Z' });
  const recent = ev({ id: 'u-recent', type: 'utterance', body: '你是我男朋友，刚说的。', ts: '2026-12-25T11:30:00Z' });
  const tooOld = ev({ id: 'u-tooOld', type: 'utterance', body: '你是我男朋友，很久以前。', ts: '2026-12-16T04:00:00Z' });
  const r = relevantGrowth([o, old, recent, tooOld], { nowMs });
  assert.ok(r.some((x) => x.id === 'u-old' && x.kind === 'utterance'), '8h 前的原话应命中');
  assert.equal(r.some((x) => x.id === 'u-recent'), false, '2h 内刚说的不进');
  assert.equal(r.some((x) => x.id === 'u-tooOld'), false, '7 天外不进');
});

test('M3 要紧旧话：关系/承诺/身份类的 her utterance 不用 cue 也自动带上，但明确是历史原话、是否仍适用需核对；普通闲聊不进', () => {
  const nowMs = Date.parse('2026-12-27T00:19:59+08:00');
  const lover = ev({ id: 'u-lover', type: 'utterance', body: '你是我男朋友。这句话不反悔。', ts: '2026-12-26T16:47:42+08:00' });
  const chat = ev({ id: 'u-chat', type: 'utterance', body: '今天天气不错，出去走走。', ts: '2026-12-26T16:50:00+08:00' });
  const txt = presentRelevantGrowth([lover, chat], { nowMs });
  assert.ok(txt.includes('## 要紧旧话（历史原话：当时说过，是否仍适用需核对'), '标题明说是历史原话、是否仍适用需核对');
  assert.ok(txt.includes('- 历史原话：「你是我男朋友。这句话不反悔。」（2026-12-26，u-lover）'), '保留原话、日期、id，行内标历史原话');
  assert.equal(txt.includes('- 要紧旧话：'), false, '不再用会被误读为现行立场的旧行内标签');
  assert.equal(txt.includes('## 要紧旧话（不用翻也还在的）'), false, '不再用旧标题');
  assert.equal(txt.includes('今天天气不错'), false, '普通闲聊不进要紧旧话');
});
