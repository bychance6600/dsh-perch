// T-121 · P4-G0b：L2 其余派生节在删除/撤权后的投影（合成临时账本；不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openLedger } from '../../src/ledger.js';
import { writeNote } from '../../src/capture.js';
import { presentL2RestPrompt, clearAffectEventsCache } from '../../plugin/index.js';
import { clearGrowthIndexCache, growthIndexCacheStats } from '../../src/growthindex.js';

const TS = '2026-12-30T00:00:00.000Z';
const PUB = { kind: 'public', id: null };
const OWN = { kind: 'owner', id: null };
const OWNER_SRC = { kind: 'owner', person_id: null };
const SYSTEM = { kind: 'system', person_id: null };
const SYS_DEL = { kind: 'system', person_id: null };
const base = (over = {}) => ({ turn_id: 't-g0b', ts: TS, tags: [], refs: [], audience: PUB, source: OWNER_SRC, ...over });
const cfgOf = (file, over = {}) => ({ ledgerFile: file, instanceId: 'g0', ...over });

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4g0b-'));
  t.after(() => { clearAffectEventsCache(); clearGrowthIndexCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}
function add(l, spec) { return l.append(base(spec)); }

test('T-121 AC1 claims：公开材料追加 deleted 后热读与清缓存冷读都不得再出原文；未删邻条仍在', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 'claim-1', type: 'utterance', body: '我现在很累' });
  add(l, { id: 'claim-2', type: 'utterance', body: '我一直都很认真' });
  const cfg = cfgOf(file);
  const before = presentL2RestPrompt('claims', cfg);
  assert.ok(before.includes('我现在很累'), '删除前 claims 应出现公开材料: ' + before);
  assert.ok(before.includes('我一直都很认真'), '删除前邻条应出现: ' + before);
  add(l, { id: 'del-claim', type: 'deleted', body: '删除', refs: ['claim-1'], source: SYS_DEL, audience: OWN });
  const hot = presentL2RestPrompt('claims', cfg);
  clearAffectEventsCache(file);
  const cold = presentL2RestPrompt('claims', cfg);
  assert.equal(hot.includes('我现在很累'), false, '热读仍出现被删原文: ' + JSON.stringify(hot));
  assert.equal(cold.includes('我现在很累'), false, '冷读仍出现被删原文: ' + JSON.stringify(cold));
  assert.equal(hot.includes('claim-1'), false, '不泄露被删 id: ' + JSON.stringify(hot));
  assert.ok(hot.includes('我一直都很认真'), '未删邻条仍在: ' + JSON.stringify(hot));
  assert.equal(hot, cold, '热读与冷读一致');
});

test('T-121 AC1 growth 相关节（growth-nudge）：删除判断根后成长派生不回流，热读=冷读，未删邻条仍在', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const at = (daysAgo) => () => new Date(Date.now() - daysAgo * 86400000);
  writeNote({ file, kind: 'judgment', body: '合成判断G-待删根', stance: 'adopt', refs: [], audience: OWN, now: at(10), id: 'j-grow' });
  writeNote({ file, kind: 'action-observed', body: '合成行动G-依赖待删', refs: ['j-grow'], audience: OWN, now: at(9), id: 'a-grow' });
  writeNote({ file, kind: 'outcome-observed', body: '合成后果G-依赖待删', refs: ['j-grow', 'a-grow'], audience: OWN, now: at(8), id: 'o-grow' });
  writeNote({ file, kind: 'judgment', body: '合成判断G-未删邻条', stance: 'adopt', refs: [], audience: OWN, now: at(10), id: 'j-neigh' });
  writeNote({ file, kind: 'action-observed', body: '合成行动G-未删邻条', refs: ['j-neigh'], audience: OWN, now: at(9), id: 'a-neigh' });
  const cfg = cfgOf(file);
  const before = presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 });
  assert.ok(before.includes('合成判断G-待删根'), '删除前 growth-nudge 应出现判断: ' + before);
  add(l, { id: 'del-jgrow', type: 'deleted', body: '删除', refs: ['j-grow'], source: SYS_DEL, audience: OWN });
  const hot = presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 });
  clearAffectEventsCache(file);
  const cold = presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 });
  assert.equal(hot.includes('合成判断G-待删根'), false, '热读仍出现被删判断: ' + JSON.stringify(hot));
  assert.equal(hot.includes('合成行动G-依赖待删'), false, '热读仍出现依赖被删判断的行动: ' + JSON.stringify(hot));
  assert.equal(hot.includes('合成后果G-依赖待删'), false, '热读仍出现依赖被删判断的后果: ' + JSON.stringify(hot));
  assert.equal(cold.includes('合成判断G-待删根'), false, '冷读仍出现被删判断: ' + JSON.stringify(cold));
  assert.equal(hot, cold, '热读与冷读一致');
  assert.ok(hot.includes('合成判断G-未删邻条'), '未删邻条仍在: ' + JSON.stringify(hot));
});

test('T-121 AC2 删除闭包（refs 反向依赖）：删来源后依赖它的引用/判断/标题一起隐藏，邻条仍在', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 's1', type: 'utterance', body: '我现在很累 合成来源S1' });
  add(l, { id: 's2', type: 'utterance', body: '我现在很开心 合成来源S2' });
  add(l, { id: 'x1', type: 'utterance', body: '我最近一直很困 合成隐藏引用X1', refs: ['s1'] });
  add(l, { id: 'x2', type: 'utterance', body: '我一直都很认真 合成二级隐藏引用X2', refs: ['x1'] });
  add(l, { id: 'n1', type: 'utterance', body: '我现在有点烦 合成邻条N1' });
  writeNote({ file, kind: 'judgment', body: '合成判断J1依赖来源', stance: 'adopt', refs: ['s1'], audience: OWN, now: () => new Date(Date.now() - 86400000), id: 'j1' });
  writeNote({ file, kind: 'judgment', body: '合成判断J2邻条', stance: 'adopt', refs: ['s2'], audience: OWN, now: () => new Date(Date.now() - 86400000), id: 'j2' });
  const cfg = cfgOf(file);
  const beforeClaims = presentL2RestPrompt('claims', cfg);
  const beforeMaterial = presentL2RestPrompt('material', cfg);
  assert.ok(beforeClaims.includes('合成来源S1'), '删除前 claims 应出现来源: ' + beforeClaims);
  assert.ok(beforeClaims.includes('合成隐藏引用X1'), '删除前 claims 应出现隐藏引用: ' + beforeClaims);
  assert.ok(beforeMaterial.includes('合成判断J1依赖来源'), '删除前 material 应出现依赖判断: ' + beforeMaterial);
  assert.ok(beforeMaterial.includes('合成判断J2邻条'), '删除前 material 应出现邻条判断: ' + beforeMaterial);
  add(l, { id: 'del-s1', type: 'deleted', body: '删除', refs: ['s1'], source: SYS_DEL, audience: OWN });
  const hotClaims = presentL2RestPrompt('claims', cfg);
  const hotMaterial = presentL2RestPrompt('material', cfg);
  clearAffectEventsCache(file);
  const coldClaims = presentL2RestPrompt('claims', cfg);
  const coldMaterial = presentL2RestPrompt('material', cfg);
  assert.equal(hotClaims.includes('合成来源S1'), false, '热读 claims 仍出被删来源: ' + JSON.stringify(hotClaims));
  assert.equal(hotClaims.includes('合成隐藏引用X1'), false, '热读 claims 仍出一级隐藏引用: ' + JSON.stringify(hotClaims));
  assert.equal(hotClaims.includes('合成二级隐藏引用X2'), false, '热读 claims 仍出二级隐藏引用: ' + JSON.stringify(hotClaims));
  assert.equal(hotMaterial.includes('合成判断J1依赖来源'), false, '热读 material 仍出依赖被删来源的判断: ' + JSON.stringify(hotMaterial));
  assert.ok(hotClaims.includes('合成邻条N1'), 'claims 邻条仍在: ' + JSON.stringify(hotClaims));
  assert.ok(hotClaims.includes('合成来源S2'), 'claims 未删来源S2仍在: ' + JSON.stringify(hotClaims));
  assert.ok(hotMaterial.includes('合成判断J2邻条'), 'material 邻条仍在: ' + JSON.stringify(hotMaterial));
  assert.equal(hotClaims, coldClaims, 'claims 热冷一致');
  assert.equal(hotMaterial, coldMaterial, 'material 热冷一致');
});

test('T-121 AC2 审查备注：deleted 受众比 reader 视图窄时也生效（guest 看不到 deleted 事件仍须隐藏公开目标）', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 'pub-claim', type: 'utterance', body: '我现在很累 合成公开说法', audience: PUB });
  add(l, { id: 'own-claim', type: 'utterance', body: '我现在很难过 合成仅主人说法', audience: OWN });
  const guestCfg = cfgOf(file, { viewer: 'guest' });
  const beforeGuest = presentL2RestPrompt('claims', guestCfg);
  assert.ok(beforeGuest.includes('合成公开说法'), 'guest 删除前应看到公开说法: ' + beforeGuest);
  assert.equal(beforeGuest.includes('合成仅主人说法'), false, 'guest 不应看到仅主人说法: ' + beforeGuest);
  // 删除事件受众是 owner（比 guest 视图窄，guest 根本收不到这条追加的 deleted）。
  add(l, { id: 'del-pub', type: 'deleted', body: '删除', refs: ['pub-claim'], source: SYS_DEL, audience: OWN });
  const hotGuest = presentL2RestPrompt('claims', guestCfg);
  const hotOwner = presentL2RestPrompt('claims', cfgOf(file));
  clearAffectEventsCache(file);
  const coldGuest = presentL2RestPrompt('claims', guestCfg);
  assert.equal(hotGuest.includes('合成公开说法'), false, 'guest 热读仍出被删公开说法: ' + JSON.stringify(hotGuest));
  assert.equal(hotOwner.includes('合成公开说法'), false, 'owner 热读仍出被删公开说法: ' + JSON.stringify(hotOwner));
  assert.equal(coldGuest.includes('合成公开说法'), false, 'guest 冷读仍出被删公开说法: ' + JSON.stringify(coldGuest));
  assert.equal(hotGuest, coldGuest, 'guest 热冷一致');
});

test('T-121 AC3 换人/撤权/授权过期无新事件即生效；无权者不得条目、id或数量', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 'pub-c', type: 'utterance', body: '我现在很开心 合成公开说法C', audience: PUB });
  add(l, { id: 'priv-c', type: 'utterance', body: '我现在很难过 合成私密说法C', source: { kind: 'other', person_id: 'p1' }, audience: { kind: 'person', id: 'p1' } });
  const grant = (over = {}) => ({ viewer: 'owner', instanceId: 'g0', scopes: ['person:p1'], purpose: 'g0', expiresAt: Date.now() + 3600000, ...over });
  const no = presentL2RestPrompt('claims', cfgOf(file));
  assert.ok(no.includes('合成公开说法C'));
  assert.equal(no.includes('合成私密说法C'), false, '无授权不出现私密');
  const yes = presentL2RestPrompt('claims', cfgOf(file, { grants: [grant()] }));
  assert.ok(yes.includes('合成私密说法C'), '有效授权可见: ' + yes);
  // 同一账本、不追加任何事件：授权过期即失效（缓存里已有可见视图）
  const expired = presentL2RestPrompt('claims', cfgOf(file, { grants: [grant({ expiresAt: Date.now() - 1000 })] }));
  assert.equal(expired.includes('合成私密说法C'), false, '授权过期无新事件也失效: ' + JSON.stringify(expired));
  assert.ok(expired.includes('合成公开说法C'), '公开仍在');
  // 换实例授权不匹配
  const otherInstance = presentL2RestPrompt('claims', cfgOf(file, { grants: [grant({ instanceId: 'other' })] }));
  assert.equal(otherInstance.includes('合成私密说法C'), false, '别的实例授权不生效');
  // 换人（guest）即使带 owner 授权也看不到私密；公开仍在
  const guest = presentL2RestPrompt('claims', cfgOf(file, { viewer: 'guest', grants: [grant()] }));
  assert.equal(guest.includes('合成私密说法C'), false, 'guest 无权看私密: ' + guest);
  assert.ok(guest.includes('合成公开说法C'), 'guest 仍见公开: ' + guest);
  // 无权者不得被删/私密条目 id 或数量
  assert.equal(no.includes('priv-c'), false, '不泄露私密 id');
  assert.equal(/\d+\s*(条|项|个)/.test(no), false, '无权者输出不含条目数量文本: ' + JSON.stringify(no));
  assert.equal(/\d+\s*(条|项|个)/.test(guest), false, 'guest 输出不含条目数量文本: ' + JSON.stringify(guest));
  assert.equal(Object.prototype.hasOwnProperty.call(growthIndexCacheStats(), 'count'), false, '缓存统计无数量泄漏到输出');
});

test('T-121 AC4 重置、坏尾、截断、断链不沿用旧派生；热读冷读一致', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 'c-old', type: 'utterance', body: '我现在很累 合成旧纪元说法' });
  const cfg = cfgOf(file);
  assert.ok(presentL2RestPrompt('claims', cfg).includes('合成旧纪元说法'));
  // 追加 deleted（建立缓存）→ 热读隐藏
  add(l, { id: 'del-cold', type: 'deleted', body: '删除', refs: ['c-old'], source: SYS_DEL, audience: OWN });
  assert.equal(presentL2RestPrompt('claims', cfg).includes('合成旧纪元说法'), false, '删除后隐藏');
  // 截断回删除前（去掉 deleted 行）：不得沿用旧派生，原说法应回来
  const rawBeforeDelete = readFileSync(file, 'utf8').trim().split('\n').slice(0, -1).join('\n') + '\n';
  writeFileSync(file, rawBeforeDelete, 'utf8');
  const afterTruncate = presentL2RestPrompt('claims', cfg);
  assert.ok(afterTruncate.includes('合成旧纪元说法'), '截断去掉删除行后旧说法应重新可见（不沿用旧缓存）: ' + JSON.stringify(afterTruncate));
  // 恢复含删除行的账本 → 再次隐藏；再追加 reset-completed + 新说法
  add(l, { id: 'c-old2', type: 'utterance', body: '我现在很困 合成待重置说法' });
  assert.ok(presentL2RestPrompt('claims', cfg).includes('合成待重置说法'));
  add(l, { id: 'reset-1', type: 'reset-completed', body: '重置', source: SYSTEM, audience: PUB });
  add(l, { id: 'c-new', type: 'utterance', body: '我现在很开心 合成重置后新说法' });
  const afterReset = presentL2RestPrompt('claims', cfg);
  assert.ok(afterReset.includes('合成重置后新说法'), 'reset 后新说法可见: ' + afterReset);
  assert.equal(afterReset.includes('合成待重置说法'), false, 'reset 后旧纪元不出现: ' + JSON.stringify(afterReset));
  clearAffectEventsCache(file);
  assert.equal(presentL2RestPrompt('claims', cfg), afterReset, 'reset 后热冷一致');
  // 坏尾（半行 JSON）：读取失败不得沿用旧缓存
  const rawGood = readFileSync(file, 'utf8');
  appendFileSync(file, '{"seq":999,"id":"half', 'utf8');
  assert.equal(presentL2RestPrompt('claims', cfg), '', '坏尾不沿用旧缓存');
  writeFileSync(file, rawGood, 'utf8');
  assert.ok(presentL2RestPrompt('claims', cfg).includes('合成重置后新说法'), '恢复完整账本后正常');
  // 断链：追加 seq 不连续的 deleted（首条 seq ≠ lastSeq+1）→ 回退全量重建，删除仍生效
  const rawLines = rawGood.trim().split('\n');
  const lastEv = JSON.parse(rawLines[rawLines.length - 1]);
  const gapDel = { ...lastEv, seq: lastEv.seq + 5, id: 'del-cnew-gap', type: 'deleted', body: '删除', refs: ['c-new'], source: SYS_DEL, audience: OWN };
  appendFileSync(file, JSON.stringify(gapDel) + '\n', 'utf8');
  const gapHot = presentL2RestPrompt('claims', cfg);
  assert.equal(gapHot.includes('合成重置后新说法'), false, '断链追加删除后不沿用旧派生: ' + JSON.stringify(gapHot));
  clearAffectEventsCache(file);
  assert.equal(presentL2RestPrompt('claims', cfg), gapHot, '断链后热冷一致');
});

test('T-121 AC4 增量：删根后追加依赖它的隐藏引用链，热读与冷读一致不回流', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 's1', type: 'utterance', body: '我现在很累 合成来源S1链' });
  add(l, { id: 'c1', type: 'utterance', body: '我一直都很认真 合成引用C1链', refs: ['s1'] });
  const cfg = cfgOf(file);
  assert.ok(presentL2RestPrompt('claims', cfg).includes('合成来源S1链'));
  add(l, { id: 'del-s1', type: 'deleted', body: '删除', refs: ['s1'], source: SYS_DEL, audience: OWN });
  assert.equal(presentL2RestPrompt('claims', cfg).includes('合成来源S1链'), false, '热读隐藏被删来源');
  // 删除后追加一条引用已删 s1 的非 affect 中间事件，再追加引用它的新事件
  add(l, { id: 'x1', type: 'utterance', body: '我最近一直很困 合成隐藏引用X1链', refs: ['s1'] });
  add(l, { id: 'x2', type: 'utterance', body: '我一直都很认真 合成二级隐藏引用X2链', refs: ['x1'] });
  add(l, { id: 'n1', type: 'utterance', body: '我现在很开心 合成独立邻条N1链' });
  const hot = presentL2RestPrompt('claims', cfg);
  clearAffectEventsCache(file);
  const cold = presentL2RestPrompt('claims', cfg);
  assert.equal(hot.includes('合成来源S1链'), false, '被删来源不回流');
  assert.equal(hot.includes('合成隐藏引用X1链'), false, '一级隐藏引用不回流: ' + JSON.stringify(hot));
  assert.equal(hot.includes('合成二级隐藏引用X2链'), false, '二级隐藏引用不回流: ' + JSON.stringify(hot));
  assert.ok(hot.includes('合成独立邻条N1链'), '独立邻条仍在: ' + JSON.stringify(hot));
  assert.equal(hot, cold, '热读=冷读');
});

test('T-121 AC2/AC4 真实重启：新进程冷读与热读一致，被删材料不回流', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 'claim-r', type: 'utterance', body: '我现在很累 合成重启前公开说法' });
  add(l, { id: 'claim-n', type: 'utterance', body: '我现在很开心 合成重启邻条' });
  const cfg = cfgOf(file);
  assert.ok(presentL2RestPrompt('claims', cfg).includes('合成重启前公开说法'));
  add(l, { id: 'del-r', type: 'deleted', body: '删除', refs: ['claim-r'], source: SYS_DEL, audience: OWN });
  const hot = presentL2RestPrompt('claims', cfg);
  const pluginHref = pathToFileURL(fileURLToPath(new URL('../../plugin/index.js', import.meta.url))).href;
  const script = 'import { presentL2RestPrompt } from ' + JSON.stringify(pluginHref) + ';'
    + 'process.stdout.write(presentL2RestPrompt("claims", ' + JSON.stringify({ ledgerFile: file, instanceId: 'g0' }) + '));';
  const fresh = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
  assert.equal(fresh, hot, '重启冷读与热读一致');
  assert.equal(hot.includes('合成重启前公开说法'), false, '热读不回流被删材料');
  assert.ok(hot.includes('合成重启邻条'), '邻条仍在');
});

test('T-121 AC2 全节覆盖：共用视图的 15 节在删除根后都不回流（含 refs/evidence 依赖），热冷一致且邻条仍在', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const M = '合成删除标记X';
  const ago = (d) => new Date(Date.now() - d * 86400000).toISOString();
  // claims 邻条（未删）
  add(l, { id: 'neigh-claim', type: 'utterance', body: '我现在很开心 合成保留邻条' });
  // knowledge
  add(l, { id: 'k-1', type: 'see', action: 'see', source: { kind: 'world', person_id: null }, tags: ['knowledge'], body: '合成删除标记X 知识条目' });
  // claims 待删
  add(l, { id: 'claim-x', type: 'utterance', body: '我现在很累 合成删除标记X' });
  // material / absorb：外部材料 + 她认下的判断（refs 指回材料）
  add(l, { id: 'mat-src', type: 'see', action: 'see', source: { kind: 'world', person_id: null }, body: '合成删除标记X 外部材料' });
  add(l, { id: 'j-absorb', type: 'judgment', ts: ago(1), source: { kind: 'her', person_id: null }, audience: OWN, tags: ['stance:adopted'], refs: ['mat-src'], body: '合成删除标记X 认下的判断' });
  // relation（scope 信号）
  add(l, { id: 'rel-1', type: 'utterance', source: { kind: 'her', person_id: null }, tags: ['counts', 'scope:' + M], body: '合成删除标记X 关系信号' });
  // will
  add(l, { id: 'w-1', type: 'intention-created', source: { kind: 'her', person_id: null }, body: '合成删除标记X 意愿' });
  // hazards
  add(l, { id: 'haz-1', type: 'utterance', tags: ['hazard:owner-old-text'], body: '合成删除标记X 高危' });
  // hot
  add(l, { id: 'hot-1', type: 'think', action: 'think', source: { kind: 'system', person_id: null }, tags: ['hot-entity', 'hot-entity:' + M], body: '合成删除标记X 熟名字' });
  // impressions（需要 refs 非空）
  add(l, { id: 'imp-ref', type: 'utterance', body: '合成删除标记X 印象依据' });
  add(l, { id: 'imp-1', type: 'think', action: 'think', source: { kind: 'her', person_id: null }, tags: ['impression', 'impression:qq:1'], refs: ['imp-ref'], body: '合成删除标记X 印象' });
  // self + narrative：20 条自我陈述（含 refs），触发 narrative 复审阈值并进入 self
  const selfIds = [];
  for (let i = 1; i <= 20; i += 1) {
    const id = 'ns-' + i; selfIds.push(id);
    add(l, { id, type: 'utterance', source: { kind: 'her', person_id: null }, tags: ['self-statement'], refs: ['imp-ref'], body: '我一直都很认真 合成删除标记X ' + i });
  }
  // growth：近期判断 + 行动（growth 不淡出不占卡）；到期判断 + 行动/后果（growth-nudge）
  add(l, { id: 'j-grow-x', type: 'judgment', ts: ago(1), source: { kind: 'her', person_id: null }, audience: OWN, tags: ['stance:adopted'], refs: [], body: '合成删除标记X 近期判断' });
  add(l, { id: 'a-grow-x', type: 'action-observed', ts: ago(1), source: { kind: 'her', person_id: null }, audience: OWN, refs: ['j-grow-x'], body: '合成删除标记X 近期行动' });
  add(l, { id: 'o-grow-x', type: 'outcome-observed', ts: ago(1), source: { kind: 'her', person_id: null }, audience: OWN, refs: ['j-grow-x', 'a-grow-x'], body: '合成删除标记X 近期后果' });
  add(l, { id: 'j-nudge-x', type: 'judgment', ts: ago(10), source: { kind: 'her', person_id: null }, audience: OWN, tags: ['stance:adopted'], refs: [], body: '合成删除标记X 到期判断' });
  add(l, { id: 'a-nudge-x', type: 'action-observed', ts: ago(9), source: { kind: 'her', person_id: null }, audience: OWN, refs: ['j-nudge-x'], body: '合成删除标记X 到期行动' });
  const cfg = cfgOf(file); const asm = { toolStep: 1 };
  // P5-A：有 action+outcome 的判断现在会生成结果回看候选进回看卡，同轮 growth 让位；这里关掉落卡片单独核对 growth 投影内容。
  const cfgGrowth = cfgOf(file, { settings: { day: { growthReviewMode: 'off' } } });
  const SECTIONS = ['knowledge', 'claims', 'material', 'absorb', 'narrative', 'relation', 'will', 'hazards', 'hot', 'impressions', 'self', 'growth', 'growth-nudge', 'growth-relevant', 'integration'];
  const before = {};
  for (const id of SECTIONS) before[id] = presentL2RestPrompt(id, id === 'growth' ? cfgGrowth : cfg, asm);
  for (const id of ['knowledge', 'claims', 'material', 'absorb', 'narrative', 'relation', 'will', 'hazards', 'hot', 'impressions', 'self', 'growth', 'growth-nudge', 'growth-relevant', 'integration']) {
    assert.ok(before[id].includes(M) || before[id].includes('haz-1'), `删除前 ${id} 应出现待删材料: ` + JSON.stringify(before[id]));
  }
  // 一条 deleted 指向所有待删根（含 refs 反向依赖的材料与判断）
  const refs = ['k-1', 'claim-x', 'mat-src', 'rel-1', 'w-1', 'haz-1', 'hot-1', 'imp-1', 'imp-ref', ...selfIds, 'j-grow-x', 'j-nudge-x'];
  add(l, { id: 'del-all', type: 'deleted', body: '删除', refs, source: SYS_DEL, audience: OWN });
  const hot = {}; for (const id of SECTIONS) hot[id] = presentL2RestPrompt(id, cfg, asm);
  hot.growth = presentL2RestPrompt('growth', cfgGrowth, asm);
  for (const id of SECTIONS) {
    assert.equal(hot[id].includes(M), false, `热读 ${id} 仍出现被删材料: ` + JSON.stringify(hot[id]));
    assert.equal(hot[id].includes('haz-1'), false, `热读 ${id} 仍泄露被删 id: ` + JSON.stringify(hot[id]));
  }
  assert.ok(hot.claims.includes('合成保留邻条'), '未删邻条仍在 claims: ' + JSON.stringify(hot.claims));
  clearAffectEventsCache(file);
  for (const id of SECTIONS) {
    const cold = presentL2RestPrompt(id, id === 'growth' ? cfgGrowth : cfg, asm);
    assert.equal(cold, hot[id], `清缓存冷读 ${id} 与热读一致`);
  }
});

test('T-121 round-2 BLOCK1：evidence_refs / counterevidence_refs 所引来源被删后，依赖判断在 material/growth/growth-relevant 隐藏', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const at = (d) => () => new Date(Date.now() - d * 86400000);
  add(l, { id: 'src-ev', type: 'utterance', body: '合成证据来源E-咖啡提神' });
  add(l, { id: 'src-ce', type: 'utterance', body: '合成反证来源C-咖啡提神' });
  writeNote({ file, kind: 'judgment', id: 'j-ev', body: '合成判断E-依据被删不应显示', stance: 'adopt', refs: [], evidence_refs: ['src-ev'], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'judgment', id: 'j-ce', body: '合成判断C-反证被删不应显示', stance: 'adopt', refs: [], counterevidence_refs: ['src-ce'], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'action-observed', id: 'a-ev', body: '合成行动E-依赖不应显示', refs: ['j-ev'], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'outcome-observed', id: 'o-ev', body: '合成后果E-依赖不应显示', refs: ['j-ev', 'a-ev'], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'judgment', id: 'j-ok', body: '合成判断K-未删邻条', stance: 'adopt', refs: [], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'action-observed', id: 'a-ok', body: '合成行动K-未删邻条', refs: ['j-ok'], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'outcome-observed', id: 'o-ok', body: '合成后果K-未删邻条', refs: ['j-ok', 'a-ok'], audience: OWN, now: at(1) });
  const cfg = cfgOf(file); const asm = { toolStep: 1 };
  const cfgGrowth = cfgOf(file, { settings: { day: { growthReviewMode: 'off' } } });
  const beforeMaterial = presentL2RestPrompt('material', cfg);
  const beforeGrowth = presentL2RestPrompt('growth', cfgGrowth, asm);
  assert.ok(beforeMaterial.includes('合成判断E-依据被删不应显示'), '删除前 material 应出现 evidence_refs 判断: ' + beforeMaterial);
  assert.ok(beforeMaterial.includes('合成判断C-反证被删不应显示'), '删除前 material 应出现 counterevidence_refs 判断: ' + beforeMaterial);
  assert.ok(beforeMaterial.includes('合成判断K-未删邻条'), '删除前 material 应出现邻条: ' + beforeMaterial);
  assert.ok(beforeGrowth.includes('合成判断E-依据被删不应显示'), '删除前 growth 应出现 evidence_refs 判断: ' + beforeGrowth);
  add(l, { id: 'del-ev', type: 'deleted', body: '删除来源', refs: ['src-ev', 'src-ce'], source: SYS_DEL, audience: OWN });
  const hotMaterial = presentL2RestPrompt('material', cfg);
  const hotGrowth = presentL2RestPrompt('growth', cfgGrowth, asm);
  const hotRelevant = presentL2RestPrompt('growth-relevant', cfg, asm);
  const hotNudge = presentL2RestPrompt('growth-nudge', cfg, asm);
  clearAffectEventsCache(file);
  const coldMaterial = presentL2RestPrompt('material', cfg);
  const coldGrowth = presentL2RestPrompt('growth', cfgGrowth, asm);
  assert.equal(hotMaterial.includes('合成判断E-依据被删不应显示'), false, '证据被删后 material 仍显示判断: ' + JSON.stringify(hotMaterial));
  assert.equal(hotMaterial.includes('合成判断C-反证被删不应显示'), false, '反证被删后 material 仍显示判断: ' + JSON.stringify(hotMaterial));
  assert.equal(hotGrowth.includes('合成判断E-依据被删不应显示'), false, '证据被删后 growth 仍显示判断: ' + JSON.stringify(hotGrowth));
  assert.equal(hotGrowth.includes('合成行动E-依赖不应显示'), false, '证据被删后 growth 仍显示依赖行动: ' + JSON.stringify(hotGrowth));
  assert.equal(hotRelevant.includes('合成判断E-依据被删不应显示'), false, '证据被删后 growth-relevant 仍显示判断: ' + JSON.stringify(hotRelevant));
  assert.equal(hotNudge.includes('合成判断E-依据被删不应显示'), false, '证据被删后 growth-nudge 仍显示判断: ' + JSON.stringify(hotNudge));
  assert.ok(hotMaterial.includes('合成判断K-未删邻条'), '未删邻条仍在 material: ' + JSON.stringify(hotMaterial));
  assert.ok(hotGrowth.includes('合成判断K-未删邻条'), '未删邻条仍在 growth: ' + JSON.stringify(hotGrowth));
  assert.equal(hotMaterial, coldMaterial, 'material 热冷一致');
  assert.equal(hotGrowth, coldGrowth, 'growth 热冷一致');
});

test('T-121 round-2 BLOCK2：删除修订事件后旧判断不复活（material/growth/growth-nudge），隐藏修订同样使目标失效', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const at = (d) => () => new Date(Date.now() - d * 86400000);
  writeNote({ file, kind: 'judgment', id: 'j-old', body: '合成旧判断A-删除修订后不应复活', stance: 'adopt', refs: [], audience: OWN, now: at(10) });
  writeNote({ file, kind: 'revise', id: 'r-new', body: '合成修订判断B-现行修订', verdict: 'refined', refs: ['j-old'], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'judgment', id: 'j-keep', body: '合成判断K-未删邻条', stance: 'adopt', refs: [], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'action-observed', id: 'a-keep', body: '合成行动K-未删邻条', refs: ['j-keep'], audience: OWN, now: at(1) });
  writeNote({ file, kind: 'outcome-observed', id: 'o-keep', body: '合成后果K-未删邻条', refs: ['j-keep', 'a-keep'], audience: OWN, now: at(1) });
  const cfg = cfgOf(file); const asm = { toolStep: 1 };
  const cfgGrowth = cfgOf(file, { settings: { day: { growthReviewMode: 'off' } } });
  const beforeMaterial = presentL2RestPrompt('material', cfg);
  const beforeGrowth = presentL2RestPrompt('growth', cfgGrowth, asm);
  assert.ok(beforeMaterial.includes('合成修订判断B-现行修订'), '删除修订前 material 应显示现行修订: ' + beforeMaterial);
  assert.equal(beforeMaterial.includes('合成旧判断A-删除修订后不应复活'), false, '删除修订前 material 不应显示旧版: ' + beforeMaterial);
  assert.ok(beforeGrowth.includes('合成修订判断B-现行修订'), '删除修订前 growth 应显示修订: ' + beforeGrowth);
  add(l, { id: 'del-r', type: 'deleted', body: '删除修订', refs: ['r-new'], source: SYS_DEL, audience: OWN });
  const hotMaterial = presentL2RestPrompt('material', cfg);
  const hotGrowth = presentL2RestPrompt('growth', cfgGrowth, asm);
  const hotNudge = presentL2RestPrompt('growth-nudge', cfg, asm);
  clearAffectEventsCache(file);
  const coldMaterial = presentL2RestPrompt('material', cfg);
  const coldGrowth = presentL2RestPrompt('growth', cfgGrowth, asm);
  const coldNudge = presentL2RestPrompt('growth-nudge', cfg, asm);
  for (const [name, text] of [['material', hotMaterial], ['growth', hotGrowth], ['growth-nudge', hotNudge]]) {
    assert.equal(text.includes('合成旧判断A-删除修订后不应复活'), false, `删除修订后 ${name} 旧版复活: ` + JSON.stringify(text));
    assert.equal(text.includes('合成修订判断B-现行修订'), false, `删除修订后 ${name} 仍出被删修订: ` + JSON.stringify(text));
    assert.equal(text.includes('j-old'), false, `删除修订后 ${name} 泄露被修订目标 id: ` + JSON.stringify(text));
  }
  assert.ok(hotMaterial.includes('合成判断K-未删邻条'), '未删邻条仍在 material: ' + JSON.stringify(hotMaterial));
  assert.ok(hotGrowth.includes('合成判断K-未删邻条'), '未删邻条仍在 growth: ' + JSON.stringify(hotGrowth));
  assert.equal(hotMaterial, coldMaterial, 'material 热冷一致');
  assert.equal(hotGrowth, coldGrowth, 'growth 热冷一致');
  assert.equal(hotNudge, coldNudge, 'growth-nudge 热冷一致');
  // 间接隐藏修订：revision 的 evidence_refs 来源被删 → 修订不可见 → 被修订目标一并失效，旧版不复活
  const dir2 = tmp(t); const file2 = join(dir2, 'events.jsonl'); const l2 = openLedger({ file: file2 });
  add(l2, { id: 's-rev', type: 'utterance', body: '合成修订依据S' });
  writeNote({ file: file2, kind: 'judgment', id: 'j-old2', body: '合成旧判断A2-隐藏修订后不应复活', stance: 'adopt', refs: [], audience: OWN, now: at(10) });
  writeNote({ file: file2, kind: 'revise', id: 'r-new2', body: '合成修订判断B2-依据被删', verdict: 'refined', refs: ['j-old2'], evidence_refs: ['s-rev'], audience: OWN, now: at(1) });
  const cfg2 = cfgOf(file2);
  assert.ok(presentL2RestPrompt('material', cfg2).includes('合成修订判断B2-依据被删'), '删除依据前 material 应显示修订');
  add(l2, { id: 'del-srev', type: 'deleted', body: '删除依据', refs: ['s-rev'], source: SYS_DEL, audience: OWN });
  const afterMaterial = presentL2RestPrompt('material', cfg2);
  clearAffectEventsCache(file2);
  const afterCold = presentL2RestPrompt('material', cfg2);
  assert.equal(afterMaterial.includes('合成旧判断A2-隐藏修订后不应复活'), false, '修订依据被删后旧版复活: ' + JSON.stringify(afterMaterial));
  assert.equal(afterMaterial.includes('合成修订判断B2-依据被删'), false, '修订依据被删后被删修订仍出: ' + JSON.stringify(afterMaterial));
  assert.equal(afterMaterial, afterCold, '间接隐藏修订后热冷一致');
});
