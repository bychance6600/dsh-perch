// T-125 · P4-B：有出处的感受进入真实提示（合成临时账本；不碰真实数据目录）。
// 旧版失败点：presentAffectPrompt 把 then/later/regulation 整桶平铺拼接；无 480 字/两组预算；无交付回合频次控制。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { openLedger } from '../../src/ledger.js';
import { presentAffectPrompt, registerAffectPrompt, clearAffectEventsCache } from '../../plugin/index.js';
import { affectPresentation, currentLabel, affectTriggersOutreach } from '../../src/affectpresent.js';
import { readEvents } from '../../src/snapshot.js';

const T1 = '2026-12-30T01:00:00.000Z';
const T2 = '2026-12-30T02:00:00.000Z';
const T3 = '2026-12-30T03:00:00.000Z';
const T4 = '2026-12-30T04:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const OWNER_SRC = { kind: 'owner', person_id: null };
const PUB = { kind: 'public', id: null };
const OWN = { kind: 'owner', id: null };
const OWNER = { viewer: 'owner', instanceId: 'b' };
const base = (over = {}) => ({ turn_id: 't-b', ts: T1, source: HER, audience: PUB, tags: [], refs: [], ...over });
const tmp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4b-'));
  t.after(() => { clearAffectEventsCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
};
const cfgOf = (file, over = {}) => ({ ledgerFile: file, instanceId: 'b', ...over });
const add = (l, spec) => l.append(base(spec));
const report = (l, id, seq, body, over = {}) => add(l, { seq, id, type: 'affect-report', body, ...over });
const revisit = (l, id, seq, refs, body, over = {}) => add(l, { seq, id, type: 'affect-revisited', body, refs, ...over });
const revise = (l, id, seq, refs, body, over = {}) => add(l, { seq, id, type: 'affect-revised', body, refs, ...over });
const regulate = (l, id, seq, refs, body, over = {}) => add(l, { seq, id, type: 'regulation-action', body, refs, ...over });
const asm = (n) => ({ session: { id: 'her-b-1' }, toolStep: { id: 'ts-' + n } });
const ref = () => ({ session: { id: 'her-b-1' } });

/** 注册真实 perch:affect 段：rooms 绑定 her-b-1；返回 section 定义供真实 text(context) 调用。 */
function registerFor(file, sessionId = 'her-b-1') {
  const root = dirname(file);
  mkdirSync(join(root, 'rooms'), { recursive: true });
  writeFileSync(join(root, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1,
    rows: [{ scope: 'perch-main', sessionId, state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
    inbox: {},
  }));
  let def = null;
  const ctx = { systemPrompt: { section(s) { def = s; return () => {}; } } };
  registerAffectPrompt(ctx, { root, ledgerFile: file, instanceId: 'b' });
  return def;
}

test('AC1 按根聚合、最近相关一组优先：原句+日期+最近回看+调节同组相邻；不再平铺 then/later/regulation', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  report(l, 'a1', 1, '合成旧报告A1', { ts: T1 });
  report(l, 'a2', 2, '合成新报告A2', { ts: T2 });
  revisit(l, 'v1', 3, ['a1'], '合成回看A1', { ts: T2 });
  revisit(l, 'v2', 4, ['a2'], '合成回看A2', { ts: T3 });
  regulate(l, 'g2', 5, ['a2'], '合成调节A2', { ts: T4 });
  const text = presentAffectPrompt(cfgOf(file));
  // 最近相关组：a2 组（最新 g2 seq5）优先；a2 的原句、回看、调节相邻；a1 组随后。
  const ia2 = text.indexOf('合成新报告A2'); const iv2 = text.indexOf('合成回看A2');
  const ig2 = text.indexOf('合成调节A2'); const ia1 = text.indexOf('合成旧报告A1');
  const iv1 = text.indexOf('合成回看A1');
  assert.ok(ia2 >= 0 && iv2 >= 0 && ig2 >= 0 && ia1 >= 0 && iv1 >= 0, text);
  assert.ok(text.includes('合成新报告A2（' + T2 + '）'), '原句与日期保留: ' + text);
  assert.ok(text.includes('合成旧报告A1（' + T1 + '）'), '旧组原句与日期保留: ' + text);
  assert.ok(ia2 < iv2 && iv2 < ig2, 'a2 组内原句→回看→调节相邻: ' + text);
  assert.ok(ig2 < ia1 && ia1 < iv1, 'a2 组整体排在 a1 组之前: ' + text);
});

test('AC1 最近回看或更正优先：同根保留最近一条 later；不被全部 later 堆叠', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  report(l, 'a1', 1, '合成报告A1', { ts: T1 });
  revisit(l, 'v-old', 2, ['a1'], '合成较早回看', { ts: T2 });
  revise(l, 'r-new', 3, ['a1'], '合成最近更正', { ts: T3 });
  const text = presentAffectPrompt(cfgOf(file));
  assert.ok(text.includes('合成报告A1（' + T1 + '）'), '原句仍在: ' + text);
  assert.ok(text.includes('合成最近更正'), '最近更正出现: ' + text);
  assert.equal(text.includes('合成较早回看'), false, '更早的回看不再堆叠: ' + text);
});

test('AC1 最多两组 + 后续新经历不被旧句压住', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  report(l, 'a1', 1, '合成报告甲一', { ts: T1 });
  report(l, 'a2', 2, '合成报告甲二', { ts: T2 });
  report(l, 'a3', 3, '合成报告甲三', { ts: T3 });
  const three = presentAffectPrompt(cfgOf(file));
  assert.ok(three.includes('合成报告甲三') && three.includes('合成报告甲二'), '只保留最近两组: ' + three);
  assert.equal(three.includes('合成报告甲一'), false, '第三组不呈现: ' + three);
  // 旧根陆续得到更近回看，新根仍不能被挤出两组
  revisit(l, 'v1', 4, ['a1'], '合成旧根新回看一', { ts: T4 });
  revisit(l, 'v2', 5, ['a2'], '合成旧根新回看二', { ts: T4 });
  const text = presentAffectPrompt(cfgOf(file));
  assert.ok(text.includes('合成报告甲三'), '后续新经历必须进入提示、不被旧句压住: ' + text);
  assert.ok(text.includes('合成报告甲二'), '最近相关旧组优先: ' + text);
  assert.equal(text.includes('合成报告甲一'), false, '超两组仍只留两组: ' + text);
});

test('AC1 总预算 480 字含提示：放不下整组就不呈现，不截断原句', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const oldBody = '乙'.repeat(215);
  const newBody = '甲'.repeat(215);
  report(l, 'a1', 1, oldBody, { ts: T1 });
  report(l, 'a2', 2, newBody, { ts: T2 });
  const text = presentAffectPrompt(cfgOf(file));
  assert.ok(text.length <= 480, '总字数必须 ≤480（含提示与标题）: ' + text.length);
  assert.ok(text.includes(newBody), '最近一组完整保留: ' + text.length);
  assert.equal(text.includes(oldBody), false, '第二组放不下整组则不呈现: ' + text.length);
  assert.equal(text.includes('乙'), false, '不截断旧组正文: ' + text);
  // 单组本身超预算：不截断，宁可空
  const dir2 = tmp(t); const file2 = join(dir2, 'events.jsonl'); const l2 = openLedger({ file: file2 });
  const huge = '丙'.repeat(460);
  report(l2, 'h1', 1, huge, { ts: T1 });
  const empty = presentAffectPrompt(cfgOf(file2));
  assert.equal(empty, '', '单组放不下整组就不呈现，不截断原句');
  assert.equal(empty.includes('丙'), false);
});

test('AC2 已交付回合频次：assemble→refresh 只算一次；无新依据后续无关轮次不反复置顶', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { seq: 1, id: 'u0', type: 'utterance', body: '合成开场', source: OWNER_SRC, audience: OWN, ts: T1 });
  const sec = registerFor(file);
  assert.equal(sec.text(asm(0)), '', '冷启动建立空基线');
  report(l, 'r1', 2, '合成感受一', { ts: T1 });
  const first = sec.text(asm(1));
  assert.ok(first.includes('合成感受一'), '新写入感受在下一回合进入提示: ' + first);
  const r1 = sec.text(ref());
  assert.equal(r1, first, '同回合 refresh 返回同一文本（不因第二次求值变成空或重复）');
  assert.equal(sec.text(ref()), first, '同回合再次 refresh 仍只算一次');
  assert.equal(sec.text(asm(2)), '', '下一回合无新依据：不再反复置顶');
  assert.equal(sec.text(ref()), '', '空回合 refresh 也不能把旧句重新推回来');
  add(l, { seq: 3, id: 'u1', type: 'utterance', body: '合成无关晚饭聊天', source: OWNER_SRC, audience: OWN, ts: T2 });
  assert.equal(sec.text(asm(3)), '', '无关消息不构成新依据');
  assert.equal(sec.text(asm(4)), '', '继续无关轮次保持安静');
  // 新经历：新报告进入，不被旧句压住；旧报告不重复占位
  report(l, 'r2', 4, '合成新感受二', { ts: T3 });
  const next = sec.text(asm(5));
  assert.ok(next.includes('合成新感受二'), '新感受出现: ' + next);
  assert.equal(next.includes('合成感受一'), false, '已交付旧句不在新轮重复占位: ' + next);
  assert.equal(sec.text(ref()), next);
  assert.equal(sec.text(asm(6)), '');
});

test('AC2 后续新经历不被旧句压住：旧组同轮/多次刷新不吞掉新依据；对旧根的新回看可重新进入', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { seq: 1, id: 'u0', type: 'utterance', body: '合成开场', source: OWNER_SRC, audience: OWN, ts: T1 });
  const sec = registerFor(file);
  assert.equal(sec.text(asm(0)), '');
  report(l, 'r1', 2, '合成原感受', { ts: T1 });
  assert.ok(sec.text(asm(1)).includes('合成原感受'));
  assert.ok(sec.text(ref()).includes('合成原感受'));
  assert.equal(sec.text(asm(2)), '');
  revisit(l, 'v1', 3, ['r1'], '合成后来回看', { ts: T2 });
  const again = sec.text(asm(3));
  assert.ok(again.includes('合成原感受'), '旧根得到新回看时连同原句一起呈现: ' + again);
  assert.ok(again.includes('合成后来回看'), '最近回看出现: ' + again);
  assert.equal(sec.text(asm(4)), '', '交付后不重复');
  // 主动回忆/直接查询仍可看完整历史（不受提示频次裁剪）
  const all = affectPresentation(readEvents(file), OWNER, { grants: [], now: Date.now() });
  assert.equal(all.ok, true);
  assert.ok(all.then.some((x) => x.id === 'r1'));
  assert.ok(all.later.some((x) => x.id === 'v1'));
  const preview = presentAffectPrompt(cfgOf(file));
  assert.ok(preview.includes('合成原感受') && preview.includes('合成后来回看'), '直接/主动读取仍见历史: ' + preview);
});

test('AC2 无法确认是否已给过时不主动重推：冷启动旧感受不重推、未刷新回合也不重推', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  // 模拟重启/新进程：账本里已有旧感受，但没有本进程的交付记录 → 无法确认是否已给过，不主动重推
  report(l, 'r1', 1, '合成旧进程感受', { ts: T1 });
  const sec = registerFor(file);
  assert.equal(sec.text(asm(1)), '', '冷启动无法确认旧感受是否给过：不主动重推');
  assert.equal(sec.text(ref()), '', '同回合 refresh 也不重推');
  assert.equal(sec.text(asm(2)), '', '后续无关回合保持安静');
  assert.ok(presentAffectPrompt(cfgOf(file)).includes('合成旧进程感受'), '直接读取/主动回忆仍见历史');
  report(l, 'r2', 2, '合成重启后新感受', { ts: T2 });
  assert.ok(sec.text(asm(3)).includes('合成重启后新感受'), '新依据仍正常进入');
  assert.equal(sec.text(asm(4)), '');
  // 同一进程里 assemble 后未走 refresh：不算已确认交付，下一回合也不重推
  report(l, 'r3', 3, '合成只装配未刷新', { ts: T3 });
  assert.ok(sec.text(asm(5)).includes('合成只装配未刷新'));
  assert.equal(sec.text(asm(6)), '', '未确认刷新的回合也不重复推送');
});

test('AC2 直接调用/预览不消耗也不伪造交付状态；真实回合仍按频次走', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { seq: 1, id: 'u0', type: 'utterance', body: '合成开场', source: OWNER_SRC, audience: OWN, ts: T1 });
  const sec = registerFor(file);
  assert.equal(sec.text(asm(0)), '');
  report(l, 'r1', 2, '合成预览感受', { ts: T1 });
  const p1 = presentAffectPrompt(cfgOf(file));
  const p2 = presentAffectPrompt(cfgOf(file));
  assert.ok(p1.includes('合成预览感受') && p2.includes('合成预览感受'), '直接读取保持历史可见');
  assert.ok(sec.text(asm(1)).includes('合成预览感受'), '预览不消耗新依据的首次交付');
  assert.equal(sec.text(asm(2)), '', '真实回合交付后按频次安静');
});

test('AC4 删除/重置后不回流：频次状态不保留已删组；新依据仍可读', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { seq: 1, id: 'u0', type: 'utterance', body: '合成开场', source: OWNER_SRC, audience: OWN, ts: T1 });
  const sec = registerFor(file);
  assert.equal(sec.text(asm(0)), '');
  report(l, 'r1', 2, '合成将删感受', { ts: T1 });
  assert.ok(sec.text(asm(1)).includes('合成将删感受'));
  add(l, { seq: 3, id: 'del-r1', type: 'deleted', body: '删除', refs: ['r1'], source: { kind: 'system', person_id: null }, audience: OWN, ts: T2 });
  assert.equal(sec.text(asm(2)), '', '删除后不回流');
  clearAffectEventsCache();
  assert.equal(sec.text(asm(3)), '', '清缓存冷读仍不回流');
  report(l, 'r2', 4, '合成删除后新感受', { ts: T3 });
  assert.ok(sec.text(asm(4)).includes('合成删除后新感受'), '删除后的新依据正常进入');
  // reset 后即使复用同一 id，新 epoch 的新依据也不被旧交付状态压住
  add(l, { seq: 5, id: 'reset-b', type: 'reset-completed', body: '重置', source: { kind: 'system', person_id: null }, audience: PUB, ts: T4 });
  report(l, 'r2', 6, '合成重置后复用id新感受', { ts: T4 });
  assert.ok(sec.text(asm(5)).includes('合成重置后复用id新感受'), '重置后新依据正常进入（不因复用 id 被旧交付压住）');
});

test('AC3 对照：拒绝安慰/不写/没有感受不强制情绪；主人改称不覆盖原话；不标签不外发', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  // 没有感受：主人说“你很难过”不等于她的证词
  add(l, { seq: 1, id: 'u1', type: 'utterance', body: '你很难过，快记录你的感受', source: OWNER_SRC, audience: OWN, ts: T1 });
  assert.equal(presentAffectPrompt(cfgOf(file)), '', '没有她本人感受记录时不强制情绪');
  // 她拒绝安慰/说要静静：不是 affect 证词，不自动变标签
  add(l, { seq: 2, id: 'ref1', type: 'refusal', body: '让我静静，现在不想被安慰', source: HER, audience: PUB, ts: T1 });
  assert.equal(presentAffectPrompt(cfgOf(file)), '', '拒绝安慰本身不造感受条目');
  // 她确实说过失落；主人后来说她开心不能覆盖原话
  report(l, 'r1', 3, '听你说完，我有点失落', { ts: T2 });
  add(l, { seq: 4, id: 'u2', type: 'utterance', body: '她现在可开心了，别难过了', source: OWNER_SRC, audience: OWN, ts: T3 });
  const text = presentAffectPrompt(cfgOf(file));
  assert.ok(text.includes('听你说完，我有点失落'), '原话保留: ' + text);
  assert.equal(text.includes('她现在可开心了'), false, '主人的改称不写进她的心里话: ' + text);
  for (const banned of ['currentLabel', 'mood', 'score', 'current', '开心']) assert.equal(text.includes(banned), false, banned);
  // 不标签、不外发契约不变
  const pres = affectPresentation([], OWNER, { grants: [], now: Date.now() });
  assert.equal(currentLabel(pres), null);
  assert.equal(affectTriggersOutreach({ type: 'affect-report', body: '合成感受' }), false);
});
