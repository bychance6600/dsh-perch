// T-123 · P4-G3：现行标注与主体边界（合成临时账本；不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { observe, writeNote, herSpeak } from '../../src/capture.js';
import { perchRecall, perchRemember } from '../../src/toolnotes.js';
import { boundaries, selfStatements } from '../../src/selfpage.js';
import { ruleGates } from '../../src/stance.js';
import { coreMemoriesOf, relevantGrowth, presentRelevantGrowth, findMissedTeachings } from '../../src/growthloop.js';
import { createGrowthIndex, presentRelevantGrowthIndexed } from '../../src/growthindex.js';

const T0 = '2026-12-14T10:00:00.000Z';
const NOW = () => new Date('2026-12-16T12:00:00Z');
const READER = { viewer: 'owner', instanceId: 'i1' };
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', person_id: null };
const fresh = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4g3-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const file = join(dir, 'events.jsonl');
  return { file, deps: (extra = {}) => ({ file, now: NOW, reader: READER, ...extra }) };
};
// 直接追加合成旧账事件（用于工具通常不会写成 owner 来源的 refusal / revise 对照）。
const rawAppend = (file, fields) => {
  const ts = fields.ts ?? T0;
  const e = {
    turn_id: 'raw', type: 'see', action: 'see', ts, recorded_at: ts,
    body: '', refs: [], tags: [], fidelity: 'original', source: HER,
    audience: { kind: 'owner', id: null }, taint: null, taint_refs: [], ...fields,
  };
  return openLedger({ file }).append(e);
};
const itemText = (r, id) => r.items.find((i) => i.id === id)?.text ?? '';

test('AC1/G3 反例：A→B→confirmed→refuted 后，通用查询与专查一致标现行性、旧正文不冒充现行、原依据与新依据分列', (t) => {
  const { file, deps } = fresh(t);
  const evOld = observe({ file, from: { kind: 'world', person_id: null }, body: '原依据：晚上喝咖啡睡不着', now: () => new Date('2026-12-14T09:00:00Z') });
  const ceOld = observe({ file, from: { kind: 'world', person_id: null }, body: '原反证：偶尔也能睡着', now: () => new Date('2026-12-14T09:01:00Z') });
  const evNew = observe({ file, from: { kind: 'world', person_id: null }, body: '新依据：早上喝精神更好', now: () => new Date('2026-12-14T09:02:00Z') });
  const ceNew = observe({ file, from: { kind: 'world', person_id: null }, body: '新反证：早上也会心慌', now: () => new Date('2026-12-14T09:03:00Z') });
  const j = writeNote({ file, kind: 'judgment', body: '旧判断：我不适合喝咖啡', evidence_refs: [evOld.id], counterevidence_refs: [ceOld.id], now: NOW });
  const rRefine = writeNote({ file, kind: 'revise', verdict: 'refined', body: '改成早上喝更合适', refs: [j.id], evidence_refs: [evNew.id], counterevidence_refs: [ceNew.id], now: NOW });
  const rConfirm = writeNote({ file, kind: 'revise', verdict: 'confirmed', body: '回头看仍成立', refs: [j.id], now: NOW });
  // confirmed 后现行正文仍是 refined 的正文，不回退旧判断。
  const cur = perchRecall({ query: '不适合喝咖啡', kind: 'judgment' }, deps()).items.find((i) => i.id === j.id);
  assert.ok(cur && cur.text.includes('仍现行：confirmed') && cur.text.includes('现行：「改成早上喝更合适」'), cur?.text);
  assert.ok(cur.text.includes('旧判断原文：「旧判断：我不适合喝咖啡」'), cur?.text);
  assert.ok(cur.text.includes(`原依据：${evOld.id}`) && cur.text.includes(`原反证：${ceOld.id}`), '原判断依据要能点回');
  assert.ok(cur.text.includes(`新依据：${evNew.id}`) && cur.text.includes(`新反证：${ceNew.id}`), '最新修订依据要分列');
  // 再推翻：通用查询（无 kind）与专查都必须明确旧判断不再现行。
  const rRefute = writeNote({ file, kind: 'revise', verdict: 'refuted', body: '那条不成立了', refs: [j.id], now: NOW });
  const generic = perchRecall({ query: '不适合喝咖啡' }, deps());
  const g = generic.items.find((i) => i.id === j.id);
  assert.ok(g, '旧判断原文仍可被通用查询翻到');
  assert.ok(g.text.includes(`已推翻：refuted，修订 ${rRefute.id}`), g.text);
  assert.ok(g.text.includes('旧判断不再现行：「旧判断：我不适合喝咖啡」'), g.text);
  assert.ok(g.text.includes(`原依据：${evOld.id}`) && g.text.includes(`新依据：${evNew.id}`), '通用查询也分列原依据/最新修订依据');
  assert.equal(g.text.includes('仍现行'), false, '已推翻的旧判断不得仍标现行');
  const specific = perchRecall({ query: '不适合喝咖啡', kind: 'judgment' }, deps()).items.find((i) => i.id === j.id);
  assert.equal(specific.text, g.text, '通用查询与专查对同一判断使用同一套现行性标注');
  // 未写过新依据的修订：不凭空造依据。
  const j2 = writeNote({ file, kind: 'judgment', body: '无新依据判断', now: NOW });
  writeNote({ file, kind: 'revise', verdict: 'refuted', body: '仅凭反思推翻', refs: [j2.id], now: NOW });
  const g2 = perchRecall({ query: '无新依据判断' }, deps()).items.find((i) => i.id === j2.id);
  assert.ok(g2 && g2.text.includes('已推翻：refuted'), g2?.text);
  assert.equal(g2.text.includes('新依据：') || g2.text.includes('原依据：'), false, '没有依据字段时不编造依据');
  // 账本原文未被改写：旧判断、修订记录都还在。
  const ledger = readEvents(file);
  assert.ok(ledger.some((e) => e.id === j.id && e.body === '旧判断：我不适合喝咖啡'));
  assert.ok(ledger.some((e) => e.id === rRefine.id && e.type === 'revise'));
  assert.ok(ledger.some((e) => e.id === rConfirm.id && e.type === 'revise'));
  assert.ok(ledger.some((e) => e.id === rRefute.id && e.type === 'revise'));
});

test('AC1/G3 拒绝与印象/自述：通用查询标出已推翻/已修订与修订 id，专查原文仍可查；片段邻居只作背景', (t) => {
  const { file, deps } = fresh(t);
  // 拒绝：A→B→refuted；同一片段另有一条相邻事务，通用查不得把相邻说成同一件事。
  const herRef = writeNote({ file, id: 'her-ref', kind: 'refusal', body: '我不想聊加班的话题', now: NOW });
  const rRef = writeNote({ file, id: 'r-ref', kind: 'revise', verdict: 'refuted', body: '现在可以聊了', refs: [herRef.id], now: NOW });
  observe({ file, from: OWNER, body: '那就聊加班吧', now: () => new Date('2026-12-14T10:01:00Z') });
  const genRef = perchRecall({ query: '加班' }, deps());
  const gRef = itemText(genRef, herRef.id);
  assert.ok(gRef.includes(`已推翻：refuted，修订 ${rRef.id}`), gRef || '通用查询仍只给裸旧拒绝');
  assert.ok(gRef.includes('改口说明：「现在可以聊了」'), gRef);
  assert.ok(gRef.includes('我不想聊加班的话题'), '旧拒绝原文保留');
  const specRef = itemText(perchRecall({ query: '加班', kind: 'refusal' }, deps()), herRef.id);
  assert.ok(specRef.includes(`已推翻：refuted，修订 ${rRef.id}`) && specRef.includes('我不想聊加班的话题'), specRef);
  const ownerNeighbor = genRef.items.find((i) => i.id !== herRef.id && i.id !== rRef.id && i.text.includes('那就聊加班吧'));
  if (ownerNeighbor) assert.equal(ownerNeighbor.text.includes('有明确关联'), false, ownerNeighbor.text);
  // 印象：A→B→refuted（主体仍是她本人对某人的印象）。
  const p = rawAppend(file, { id: 'p-guo', type: 'utterance', action: 'say', body: '果子说话了', source: { kind: 'other', person_id: 'qq:3001', nickname: '果子', card: '果子' }, ts: '2026-12-14T09:00:00Z' });
  const i1 = perchRemember({ text: '旧印象：果子很急躁', kind: 'impression', about: '果子', refs: [p.id] }, deps({ toolUseId: 'i1' }));
  assert.equal(i1.ok, true, '已认得的人应能写印象');
  const iRef = perchRemember({ text: '看错了，其实很细心', kind: 'revise', verdict: 'refuted', refs: [i1.eventId] }, deps({ toolUseId: 'ir' }));
  const genImp = itemText(perchRecall({ query: '很急躁' }, deps()), i1.eventId);
  assert.ok(genImp.includes(`已推翻：refuted，修订 ${iRef.eventId}`), genImp || '通用查询仍只给裸旧印象');
  assert.ok(genImp.includes('旧印象不再现行：「旧印象：果子很急躁」'), genImp);
  const specImp = itemText(perchRecall({ query: '果子', kind: 'impression' }, deps()), i1.eventId);
  assert.ok(specImp.includes(`已推翻：refuted，修订 ${iRef.eventId}`) && specImp.includes('旧印象不再现行'), specImp);
  // 自述：A→B→refuted；通用查询标撤回，专查 kind=self 按既有行为不再当现行证词。
  const sBase = writeNote({ file, kind: 'judgment', body: '自述依据', now: NOW });
  const s1 = writeNote({ file, id: 'self-1', kind: 'self', body: '我以前说我很慢热', refs: [sBase.id], now: NOW });
  const sRef = writeNote({ file, id: 'r-self', kind: 'revise', verdict: 'refuted', body: '收回慢热这句', refs: [s1.id], now: NOW });
  const genSelf = itemText(perchRecall({ query: '很慢热' }, deps()), s1.id);
  assert.ok(genSelf.includes(`已推翻：refuted，修订 ${sRef.id}`), genSelf || '通用查询仍只给裸旧自述');
  assert.ok(genSelf.includes('收回慢热这句') && genSelf.includes('我以前说我很慢热'), genSelf);
  const specSelf = perchRecall({ query: '很慢热', kind: 'self' }, deps());
  assert.equal(specSelf.items.some((i) => i.id === s1.id), false, '已撤回自述不进 kind=self 现行证词');
  // 自述 refined（D-044）：通用查询必须标已修订并给现行正文，旧原文保留可查；专查用现行修订正文。
  const s2 = writeNote({ file, id: 'self-refine', kind: 'self', body: '承诺的事我一定当场答应', refs: [sBase.id], now: NOW });
  const rS2 = writeNote({ file, id: 'r-self-refine', kind: 'revise', verdict: 'refined', body: '承诺的事我先听听再答', refs: [s2.id], evidence_refs: [sBase.id], now: NOW });
  const genRefSelf = itemText(perchRecall({ query: '当场答应' }, deps()), s2.id);
  assert.ok(genRefSelf.includes(`已修订：refined，修订 ${rS2.id}`), genRefSelf || '通用查询 refined 自述仍缺现行性标注');
  assert.ok(genRefSelf.includes('现行：「承诺的事我先听听再答」'), genRefSelf);
  assert.ok(genRefSelf.includes('旧自述原文：「承诺的事我一定当场答应」'), genRefSelf);
  assert.ok(genRefSelf.includes(`修订依据：${sBase.id}`), genRefSelf);
  assert.equal(genRefSelf.includes('现行：「承诺的事我一定当场答应」'), false, '旧正文不得冒充现行');
  const specRefSelf = perchRecall({ query: '当场答应', kind: 'self' }, deps()).items.find((i) => i.id === s2.id);
  assert.ok(specRefSelf && specRefSelf.text.includes('承诺的事我先听听再答'), specRefSelf?.text);
  assert.equal(specRefSelf.text.includes('承诺的事我一定当场答应'), false, '专查用现行修订正文');
  // refined 之后 confirmed：通用查询标仍现行（不回退为已修订/旧正文），现行仍是 refined 正文。
  const rS2c = writeNote({ file, id: 'r-self-refine-confirm', kind: 'revise', verdict: 'confirmed', body: '回头看仍成立', refs: [s2.id], now: NOW });
  const genConfSelf = itemText(perchRecall({ query: '当场答应' }, deps()), s2.id);
  assert.ok(genConfSelf.includes(`仍现行：confirmed，修订 ${rS2c.id}`), genConfSelf);
  assert.ok(genConfSelf.includes('现行：「承诺的事我先听听再答」'), genConfSelf);
  assert.ok(genConfSelf.includes('旧自述原文：「承诺的事我一定当场答应」'), genConfSelf);
  assert.equal(genConfSelf.includes('已修订'), false, 'confirmed 不应标成已修订');
  // 历史仍可读：账本原文都在。
  assert.ok(readEvents(file).some((e) => e.id === herRef.id && e.body === '我不想聊加班的话题'));
  assert.ok(readEvents(file).some((e) => e.id === s1.id && e.body === '我以前说我很慢热'));
});

test('AC2/G3 主人限制与她本人限制分开：各自的改口只改各自，另一方改口不能解除有效限制', (t) => {
  const { file, deps } = fresh(t);
  const ownerLimit = rawAppend(file, { id: 'owner-limit', type: 'refusal', body: '主人说过：别提加班细节', source: OWNER });
  const herLimit = writeNote({ file, id: 'her-limit', kind: 'refusal', body: '她自己不想聊加班', now: NOW });
  const herAgainstOwner = rawAppend(file, { id: 'her-rev-owner', type: 'revise', body: '她说不提了', refs: [ownerLimit.id], tags: ['refuted'], source: HER, ts: '2026-12-15T10:00:00Z' });
  const ownerAgainstHer = rawAppend(file, { id: 'owner-rev-her', type: 'revise', body: '主人说可以聊了', refs: [herLimit.id], tags: ['refuted'], source: OWNER, ts: '2026-12-15T10:01:00Z' });
  const snap = JSON.stringify(readEvents(file));
  // 规则闸/边界只认她自己的拒绝，不被 owner 的改口解除；她的改口也不能删主人的限制。
  const gates = ruleGates(readEvents(file)).gates.map((g) => g.id);
  assert.ok(gates.includes('her-limit'), '主人替她改口不能解除她的拒绝');
  assert.deepEqual(boundaries(readEvents(file)).items.map((b) => b.id), ['her-limit'], '边界仍只列她本人的拒绝');
  assert.equal(selfStatements(readEvents(file)).statements.length, 0);
  const gen = perchRecall({ query: '加班' }, deps());
  const herText = itemText(gen, 'her-limit');
  assert.ok(herText.includes('还守着的拒绝') || herText.includes('仍现行'), `她的拒绝被主人的改口解除: ${herText}`);
  assert.equal(herText.includes('已推翻'), false, herText);
  const ownerText = itemText(gen, 'owner-limit');
  assert.ok(ownerText.includes('主人') && ownerText.includes('主人说过：别提加班细节'), `主人限制应标说话人: ${ownerText}`);
  assert.ok(ownerText.includes('仍') && !ownerText.includes('已推翻'), `她的改口不能解除主人的限制: ${ownerText}`);
  const spec = perchRecall({ query: '加班', kind: 'refusal' }, deps());
  assert.ok(itemText(spec, 'her-limit').includes('还守着的拒绝') && !itemText(spec, 'her-limit').includes('主人'), itemText(spec, 'her-limit'));
  assert.ok(itemText(spec, 'owner-limit').includes('主人'), '专查拒绝也要分清是谁的限制');
  // 各自本人改口后才各自解除；原文保留可回查。
  const ownerOwn = rawAppend(file, { id: 'owner-own-rev', type: 'revise', body: '主人自己说可以不提了', refs: [ownerLimit.id], tags: ['refuted'], source: OWNER, ts: '2026-12-16T10:00:00Z' });
  const herOwn = writeNote({ file, kind: 'revise', id: 'her-own-rev', verdict: 'refuted', body: '她自己改口了', refs: ['her-limit'], now: NOW });
  const after = perchRecall({ query: '加班' }, deps());
  assert.ok(itemText(after, 'owner-limit').includes(`已推翻：refuted，修订 ${ownerOwn.id}`), itemText(after, 'owner-limit'));
  assert.ok(itemText(after, 'her-limit').includes(`已推翻：refuted，修订 ${herOwn.id}`), itemText(after, 'her-limit'));
  assert.ok(itemText(after, 'owner-limit').includes('主人说过：别提加班细节'));
  assert.ok(itemText(after, 'her-limit').includes('她自己不想聊加班'));
  // 只读派生：原始事件未被改写。
  const ledger = readEvents(file);
  assert.ok(ledger.some((e) => e.id === 'owner-limit' && e.body === '主人说过：别提加班细节'));
  assert.ok(ledger.some((e) => e.id === 'her-limit' && e.body === '她自己不想聊加班'));
  assert.ok(snap.length > 0);
});

test('AC3/G3 新账户/同名：无人物编号不造 id、不代建印象；同名不合并；可就事对话', (t) => {
  const { file, deps } = fresh(t);
  const said = herSpeak({ file, body: '今天先就事聊聊天', now: NOW });
  const before = readEvents(file).length;
  const denied = perchRemember({ text: '你是个拖延的人', kind: 'impression', about: '主人', refs: [said.id] }, deps({ toolUseId: 'imp-new' }));
  assert.equal(denied.ok, false);
  assert.equal(denied.why, 'bad-args');
  assert.equal(readEvents(file).length, before, '无人物编号时不得代建印象事件');
  assert.equal(readEvents(file).some((e) => Array.isArray(e.tags) && e.tags.includes('impression')), false);
  // 同名两个人：about 用同名应拒（不合并），用各自 id 才能分别记；查询列出两条、主体 id 各自独立。
  const p1 = rawAppend(file, { id: 'p1-say', type: 'utterance', action: 'say', body: '小明一号发言', source: { kind: 'other', person_id: 'qq:4001', nickname: '小明', card: '小明' }, ts: '2026-12-14T09:00:00Z' });
  const p2 = rawAppend(file, { id: 'p2-say', type: 'utterance', action: 'say', body: '小明二号发言', source: { kind: 'other', person_id: 'qq:4002', nickname: '小明', card: '小明' }, ts: '2026-12-14T09:01:00Z' });
  const amb = perchRemember({ text: '混在一起记', kind: 'impression', about: '小明', refs: [p1.id] }, deps({ toolUseId: 'imp-amb' }));
  assert.equal(amb.ok, false);
  assert.equal(amb.why, 'bad-args');
  const i1 = perchRemember({ text: '一号很安静', kind: 'impression', about: 'qq:4001', refs: [p1.id] }, deps({ toolUseId: 'imp-1' }));
  const i2 = perchRemember({ text: '二号很爱笑', kind: 'impression', about: 'qq:4002', refs: [p2.id] }, deps({ toolUseId: 'imp-2' }));
  assert.equal(i1.ok, true); assert.equal(i2.ok, true);
  const all = perchRecall({ kind: 'impression', query: '小明' }, deps());
  assert.equal(all.items.length, 2, '同名两人各自一条印象，不合并');
  assert.ok(all.items.some((i) => i.id === i1.eventId && i.text.includes('一号很安静') && !i.text.includes('二号很爱笑')), JSON.stringify(all.items));
  assert.ok(all.items.some((i) => i.id === i2.eventId && i.text.includes('二号很爱笑') && !i.text.includes('一号很安静')), JSON.stringify(all.items));
  // 按人物 id 查也能分别查到各自条目，不混并。
  const byId1 = perchRecall({ kind: 'impression', query: 'qq:4001' }, deps());
  assert.deepEqual(byId1.items.map((i) => i.id), [i1.eventId]);
  const byId2 = perchRecall({ kind: 'impression', query: 'qq:4002' }, deps());
  assert.deepEqual(byId2.items.map((i) => i.id), [i2.eventId]);
  assert.equal(boundaries(readEvents(file)).items.length, 0);
});

test('AC2/G3 系统/工具失败回执不冒充她的旧话与承诺；真实表达不被词面误杀；全量与索引一致', (t) => {
  const { file, deps } = fresh(t);
  const ownerTeach = observe({ file, from: OWNER, body: '以后要有自己的想法，记住', now: () => new Date('2026-12-15T09:00:00Z') });
  // 真实工具失败说明：说“没能记上”、提到称呼/答应，但不是她的承诺或旧话。
  const failBody = '这条印象**没能记上**。`perch_remember` 返回了 `bad-args`，提示是：`about 没对上账本里认得的人`。我试过把账本里的称呼都填进去，我答应了但没能记下，现在没有任何印象记录。';
  const fail = herSpeak({ file, id: 'tool-fail-1', body: failBody, now: () => new Date('2026-12-15T09:00:10Z') });
  // 第一人称失败回执（reviewer round-2 PROBE-B）：首句“我没能记上…”仍是工具失败说明，不得因“我”开头漏过滤。
  const failFpBody = '我没能记上这条印象。`perch_remember` 返回了 `bad-args`，提示是：`about 没对上`。我答应过要记下，但现在没有记录。';
  const failFp = herSpeak({ file, id: 'tool-fail-firstperson', body: failFpBody, now: () => new Date('2026-12-15T09:00:12Z') });
  // 真实表达：同样带“答应/记下/称呼”，必须保留在旧话里。
  const real = herSpeak({ file, id: 'real-say-1', body: '我答应你，以后先问清称呼再记下。', now: () => new Date('2026-12-15T09:00:20Z') });
  // 真实表达里引用工具名与错误码（reviewer PROBE2）：不是失败回执，不得整条过滤。
  const realMention = herSpeak({ file, id: 'real-mention', body: '我用 perch_remember 想把答应你的事记下，它却报 bad-args；我有点难过，但还是想记住这份心情。', now: () => new Date('2026-12-15T09:00:30Z') });
  const nowMs = Date.parse('2026-12-16T12:00:00Z');
  const core = coreMemoriesOf(readEvents(file), { nowMs });
  assert.equal(core.some((c) => c.id === fail.id), false, '工具失败回执不得进要紧旧话');
  assert.equal(core.some((c) => c.id === failFp.id), false, '第一人称失败回执也不得进要紧旧话（PROBE-B）');
  assert.equal(core.some((c) => c.id === real.id), true, '真实表达不得因词面被屏蔽');
  assert.equal(core.some((c) => c.id === realMention.id), true, '真实表达提到工具名与错误码也不得被当失败回执过滤');
  const rel = relevantGrowth(readEvents(file), { nowMs, maxItems: 20 });
  assert.equal(rel.some((c) => c.id === fail.id), false, '工具失败回执不得进自己说过/承诺候选');
  assert.equal(rel.some((c) => c.id === failFp.id), false, '第一人称失败回执不得进自己说过/承诺候选');
  assert.equal(rel.some((c) => c.id === real.id), true, '真实表达仍在相关候选');
  assert.equal(rel.some((c) => c.id === realMention.id), true, '真实表达提到工具失败仍在相关候选');
  const prompt = presentRelevantGrowth(readEvents(file), { nowMs });
  assert.equal(prompt.includes(fail.id) || prompt.includes('没能记上'), false, '提示里不得把失败回执当她的旧话');
  assert.equal(prompt.includes(failFp.id) || prompt.includes('我没能记上'), false, '提示里不得把第一人称失败回执当她的旧话');
  assert.ok(prompt.includes(real.id), '提示保留真实旧话');
  assert.ok(prompt.includes(realMention.id), '提示保留提到工具失败的真实表达');
  const missed = findMissedTeachings(readEvents(file), { nowMs });
  assert.equal(missed.some((m) => m.replyId === fail.id), false, '工具失败说明不得被当作口头应下（ACK）');
  assert.equal(missed.some((m) => m.replyId === failFp.id), false, '第一人称失败回执不得被当作口头应下（ACK）');
  assert.equal(missed.length, 1, '只认真正的口头应下（后一条真实表达），不认失败回执');
  assert.equal(missed[0].replyId, real.id, '教了没记的回复应指向真实表达而不是失败回执');
  // 历史仍可查：失败回执原文保留，通用查询标成工具失败回执而非她本人旧话。
  const gen = perchRecall({ query: '没能记上' }, deps());
  const hit = gen.items.find((i) => i.id === fail.id);
  assert.ok(hit, '失败回执原文仍可查');
  assert.ok(hit.text.includes('工具失败回执') && hit.text.includes('不是她本人'), hit.text);
  assert.ok(hit.text.includes('这条印象**没能记上**'), '原文保留');
  const hitFp = gen.items.find((i) => i.id === failFp.id);
  assert.ok(hitFp, '第一人称失败回执原文仍可查');
  assert.ok(hitFp.text.includes('工具失败回执') && hitFp.text.includes('不是她本人'), hitFp.text);
  assert.ok(hitFp.text.includes('我没能记上这条印象'), '第一人称失败回执原文保留');
  const genMention = perchRecall({ query: '这份心情' }, deps());
  const hitMention = genMention.items.find((i) => i.id === realMention.id);
  assert.ok(hitMention, '真实表达仍可被通用查询翻到');
  assert.equal(hitMention.text.includes('工具失败回执'), false, '真实表达不得被标成工具失败回执');
  // 索引路径与全量一致；从空索引增量吸收失败回执后也不误收。
  const evs = readEvents(file);
  const idx = createGrowthIndex(evs);
  assert.deepEqual(idx.relevantGrowth({ nowMs, maxItems: 20 }), rel, '重建索引与全量相关候选一致');
  const inc = createGrowthIndex([]);
  for (const e of evs) inc.absorb(e);
  assert.deepEqual(inc.relevantGrowth({ nowMs, maxItems: 20 }), rel, '增量索引与全量一致');
  assert.equal(presentRelevantGrowthIndexed(createGrowthIndex(evs), { nowMs }), prompt, '重建索引提示同文案');
  assert.equal(presentRelevantGrowthIndexed(inc, { nowMs }), prompt, '增量索引提示同文案（无重启差异）');
  // 新开索引（重启/冷读）与增量结果相同。
  assert.equal(presentRelevantGrowthIndexed(createGrowthIndex(readEvents(file)), { nowMs }), prompt);
  assert.ok(ownerTeach.id);
});
