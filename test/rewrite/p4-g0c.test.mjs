// T-132 · P4-G0c：不可见修订的旧版屏蔽（合成临时账本；不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, appendFileSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openLedger } from '../../src/ledger.js';
import { writeNote } from '../../src/capture.js';
import { presentL2RestPrompt, presentAffectPrompt, clearAffectEventsCache } from '../../plugin/index.js';
import { clearGrowthIndexCache } from '../../src/growthindex.js';

const TS = '2026-12-30T00:00:00.000Z';
const PUB = { kind: 'public', id: null };
const OWN = { kind: 'owner', id: null };
const OWNER_SRC = { kind: 'owner', person_id: null };
const SYS_DEL = { kind: 'system', person_id: null };
const base = (over = {}) => ({ turn_id: 't-g0c', ts: TS, tags: [], refs: [], audience: PUB, source: OWNER_SRC, ...over });
const cfgOf = (file, over = {}) => ({ ledgerFile: file, instanceId: 'g0', ...over });
const at = (d) => () => new Date(Date.now() - d * 86400000);

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4g0c-'));
  t.after(() => { clearAffectEventsCache(); clearGrowthIndexCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}
const add = (l, spec) => l.append(base(spec));
const judge = (file, id, body, d, extra = {}) => writeNote({ file, kind: 'judgment', id, body, stance: 'adopt', refs: [], audience: PUB, now: at(d), ...extra });
const act = (file, id, body, refs, d, extra = {}) => writeNote({ file, kind: 'action-observed', id, body, refs, audience: PUB, now: at(d), ...extra });
const revise = (file, id, body, refs, d, extra = {}) => writeNote({ file, kind: 'revise', id, body, verdict: 'refined', refs, now: at(d), ...extra });

test('T-132 AC1/AC2 公开旧判断+仅 owner 可见修订：guest 在 material/growth/growth-relevant/growth-nudge 不显示旧判断为现行、不提示修订存在；owner 可见修订链正常', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const M = '合成公开旧判断G0c-R';
  const OLD_OWN = '合成修订R-仅主人可见';
  judge(file, 'j-recent', M + ' 近期', 1);
  judge(file, 'j-due', M + ' 到期', 20);
  judge(file, 'j-keep', '合成邻条G0c-保留', 2);
  act(file, 'a-recent', '合成行动G0c-近期', ['j-recent'], 1);
  act(file, 'a-due', '合成行动G0c-到期', ['j-due'], 19);
  act(file, 'a-keep', '合成行动G0c-邻条', ['j-keep'], 2);
  writeNote({ file, kind: 'outcome-observed', id: 'o-recent', body: '合成后果G0c-近期', refs: ['j-recent', 'a-recent'], audience: PUB, now: at(1) });
  writeNote({ file, kind: 'outcome-observed', id: 'o-due', body: '合成后果G0c-到期', refs: ['j-due', 'a-due'], audience: PUB, now: at(18) });
  writeNote({ file, kind: 'outcome-observed', id: 'o-keep', body: '合成后果G0c-邻条', refs: ['j-keep', 'a-keep'], audience: PUB, now: at(2) });
  add(l, { id: 'talk-1', type: 'utterance', body: M + ' 现在还算数吗', source: OWNER_SRC, audience: PUB, refs: ['j-recent'] });
  revise(file, 'r-owner-recent', OLD_OWN, ['j-recent'], 1, { audience: OWN });
  revise(file, 'r-owner-due', OLD_OWN, ['j-due'], 10, { audience: OWN });
  const guestCfg = cfgOf(file, { viewer: 'guest' });
  const ownerCfg = cfgOf(file);
  // P5-A：有 action+outcome 的判断会生成结果回看候选进回看卡，同轮 growth 让位；这里局部关掉落卡片单核 growth 内容。
  const guestGrowthCfg = cfgOf(file, { viewer: 'guest', settings: { day: { growthReviewMode: 'off' } } });
  const asm = { toolStep: 1 };
  const guest = {};
  const owner = {};
  for (const id of ['material', 'growth', 'growth-relevant', 'growth-nudge']) {
    guest[id] = presentL2RestPrompt(id, id === 'growth' ? guestGrowthCfg : guestCfg, asm);
    owner[id] = presentL2RestPrompt(id, ownerCfg, asm);
  }
  // 修复前旧版失败点：guest 四节都把公开旧判断当现行（一次列出全部，便于旧版证据核对）。
  const leaks = [];
  for (const id of ['material', 'growth', 'growth-relevant', 'growth-nudge']) {
    const reasons = [];
    if (guest[id].includes(M)) reasons.push('显示旧判断为现行');
    if (guest[id].includes(OLD_OWN)) reasons.push('泄露不可见修订正文');
    if (guest[id].includes('j-recent') || guest[id].includes('j-due')) reasons.push('泄露被修订目标 id');
    if (guest[id].includes('r-owner')) reasons.push('泄露不可见修订 id');
    if (reasons.length > 0) leaks.push(id + '[' + reasons.join('、') + ']=' + JSON.stringify(guest[id]));
  }
  assert.equal(leaks.length, 0, 'guest 仍看见旧判断/修订: ' + leaks.join(' | '));
  // 未删邻条仍在
  assert.ok(guest.material.includes('合成邻条G0c-保留'), 'guest material 邻条仍在: ' + JSON.stringify(guest.material));
  assert.ok(guest.growth.includes('合成邻条G0c-保留'), 'guest growth 邻条仍在: ' + JSON.stringify(guest.growth));
  // owner 可见修订链：material/growth-nudge/growth-relevant 显示修订正文；growth 轨迹保留判断根并标「改过」
  for (const id of ['material', 'growth', 'growth-relevant', 'growth-nudge']) {
    assert.ok(owner[id].includes(OLD_OWN), `owner ${id} 应显示现行修订: ` + JSON.stringify(owner[id]));
  }
  for (const id of ['material', 'growth-nudge', 'growth-relevant']) {
    assert.equal(owner[id].includes(M), false, `owner ${id} 不应显示旧判断正文: ` + JSON.stringify(owner[id]));
  }
});

test('T-132 AC2 可见修订链不变：公开修订 + 仅 owner 可见的较新修订，guest 仍按公开修订显示', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl');
  judge(file, 'j-chain', '合成旧判断G0c-chain', 5);
  act(file, 'a-chain', '合成行动G0c-chain', ['j-chain'], 4);
  writeNote({ file, kind: 'outcome-observed', id: 'o-chain', body: '合成后果G0c-chain', refs: ['j-chain', 'a-chain'], audience: PUB, now: at(3) });
  revise(file, 'r-pub', '合成公开修订G0c-chain', ['j-chain'], 3, { audience: PUB });
  revise(file, 'r-own', '合成私有修订G0c-chain', ['j-chain'], 2, { audience: OWN });
  const guestCfg = cfgOf(file, { viewer: 'guest' });
  const material = presentL2RestPrompt('material', guestCfg);
  const growth = presentL2RestPrompt('growth', guestCfg, { toolStep: 1 });
  assert.ok(material.includes('合成公开修订G0c-chain'), 'guest material 应保留可见修订链: ' + JSON.stringify(material));
  assert.ok(growth.includes('合成公开修订G0c-chain'), 'guest growth 应保留可见修订链: ' + JSON.stringify(growth));
  assert.ok(growth.includes('合成旧判断G0c-chain'), 'guest growth 可见修订链仍保留判断根并标改过: ' + JSON.stringify(growth));
  assert.equal(material.includes('合成旧判断G0c-chain'), false, 'guest material 不应回到旧版: ' + JSON.stringify(material));
  assert.equal(material.includes('合成私有修订G0c-chain'), false, 'guest 不应见私有修订: ' + JSON.stringify(material));
  assert.equal(growth.includes('合成私有修订G0c-chain'), false, 'guest growth 不应见私有修订: ' + JSON.stringify(growth));
  const ownerMaterial = presentL2RestPrompt('material', cfgOf(file));
  assert.ok(ownerMaterial.includes('合成私有修订G0c-chain'), 'owner 应见最新修订: ' + JSON.stringify(ownerMaterial));
  assert.equal(ownerMaterial.includes('合成旧判断G0c-chain'), false, 'owner 不应见旧版: ' + JSON.stringify(ownerMaterial));
});

test('T-132 AC3 授权过期/换人/不同受众无需新事件生效；坏尾/截断不沿用旧派生；未删邻条仍在', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const M = '合成授权旧判断G0c';
  judge(file, 'j-g', M, 5);
  act(file, 'a-g', '合成授权行动G0c', ['j-g'], 4);
  judge(file, 'j-n', '合成授权邻条G0c', 1);
  act(file, 'a-n', '合成授权行动邻条G0c', ['j-n'], 1);
  revise(file, 'r-priv', '合成授权修订G0c', ['j-g'], 1, { audience: { kind: 'person', id: 'p1' } });
  const grant = (over = {}) => ({ viewer: 'owner', instanceId: 'g0', scopes: ['person:p1'], purpose: 'g0', expiresAt: Date.now() + 3600000, ...over });
  // 有效授权：owner 可见修订正文（建立缓存）
  const yes = presentL2RestPrompt('material', cfgOf(file, { grants: [grant()] }));
  assert.ok(yes.includes('合成授权修订G0c'), '有效授权应见修订: ' + JSON.stringify(yes));
  assert.equal(yes.includes(M), false, '有效授权不应见旧版: ' + JSON.stringify(yes));
  // 同一账本、不追加事件：授权过期即失效；不得回退显示旧判断
  const expiredCfg = cfgOf(file, { grants: [grant({ expiresAt: Date.now() - 1000 })] });
  const expiredMat = presentL2RestPrompt('material', expiredCfg);
  const expiredGrowth = presentL2RestPrompt('growth', expiredCfg, { toolStep: 1 });
  const expiredNudge = presentL2RestPrompt('growth-nudge', expiredCfg, { toolStep: 1 });
  for (const [name, text] of [['material', expiredMat], ['growth', expiredGrowth], ['growth-nudge', expiredNudge]]) {
    assert.equal(text.includes(M), false, `授权过期后 ${name} 旧判断复活: ` + JSON.stringify(text));
    assert.equal(text.includes('合成授权修订G0c'), false, `授权过期后 ${name} 仍出修订: ` + JSON.stringify(text));
  }
  assert.ok(expiredMat.includes('合成授权邻条G0c'), '授权过期后未删邻条仍在: ' + JSON.stringify(expiredMat));
  // 换人 guest：同样屏蔽旧版
  const guest = presentL2RestPrompt('material', cfgOf(file, { viewer: 'guest' }));
  assert.equal(guest.includes(M), false, 'guest 不应见旧版: ' + JSON.stringify(guest));
  assert.ok(guest.includes('合成授权邻条G0c'), 'guest 邻条仍在');
  // 冷读一致（授权过期）
  clearAffectEventsCache(file); clearGrowthIndexCache();
  const expiredCold = presentL2RestPrompt('material', cfgOf(file, { grants: [grant({ expiresAt: Date.now() - 1000 })] }));
  assert.equal(expiredCold, expiredMat, '授权过期后热冷一致');
});

test('T-132 AC2/AC4 热追加不可见修订立即屏蔽旧版；冷读/重启一致；截断回退；坏尾不沿用', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  const M = '合成热追加旧判断G0c';
  judge(file, 'j-hot', M, 5);
  act(file, 'a-hot', '合成热追加行动G0c', ['j-hot'], 4);
  writeNote({ file, kind: 'outcome-observed', id: 'o-hot', body: '合成热追加后果G0c', refs: ['j-hot', 'a-hot'], audience: PUB, now: at(3) });
  const guestCfg = cfgOf(file, { viewer: 'guest' });
  // P5-A：结果回看候选会让同轮 growth 让位；这里局部关掉落卡片单核 growth 现行性。
  const guestGrowthCfg = cfgOf(file, { viewer: 'guest', settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(presentL2RestPrompt('growth', guestGrowthCfg, { toolStep: 1 }).includes(M), '尚无修订时应显示现行判断');
  // 追加仅 owner 可见的修订
  revise(file, 'r-hot', '合成热追加修订G0c', ['j-hot'], 1, { audience: OWN });
  const hot = presentL2RestPrompt('growth', guestGrowthCfg, { toolStep: 1 });
  assert.equal(hot.includes(M), false, '热追加不可见修订后 guest growth 仍显示旧版: ' + JSON.stringify(hot));
  clearAffectEventsCache(file); clearGrowthIndexCache();
  const cold = presentL2RestPrompt('growth', guestGrowthCfg, { toolStep: 1 });
  assert.equal(cold, hot, '清缓存冷读与热读一致');
  // 真实重启：新进程冷读与热读一致
  const pluginHref = pathToFileURL(fileURLToPath(new URL('../../plugin/index.js', import.meta.url))).href;
  const script = 'import { presentL2RestPrompt } from ' + JSON.stringify(pluginHref) + ';'
    + 'process.stdout.write(presentL2RestPrompt("growth", ' + JSON.stringify(guestGrowthCfg) + ', { toolStep: 1 }));';
  const fresh = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
  assert.equal(fresh, hot, '重启冷读与热读一致');
  // 截断掉修订行：不得沿用旧派生，旧判断应重新可见（才是当前合法状态）
  const rawBeforeRevise = readFileSync(file, 'utf8').trim().split('\n').slice(0, -1).join('\n') + '\n';
  writeFileSync(file, rawBeforeRevise, 'utf8');
  const afterTruncate = presentL2RestPrompt('growth', guestGrowthCfg, { toolStep: 1 });
  assert.ok(afterTruncate.includes(M), '截断去掉修订后旧判断应重新可见: ' + JSON.stringify(afterTruncate));
  // 恢复含修订账本 → 再次屏蔽；坏尾返回空，不沿用旧缓存
  const dir2 = tmp(t); const file2 = join(dir2, 'events.jsonl');
  judge(file2, 'j-hot2', M, 5);
  act(file2, 'a-hot2', '合成热追加行动G0c', ['j-hot2'], 4);
  writeNote({ file: file2, kind: 'outcome-observed', id: 'o-hot2', body: '合成热追加后果G0c', refs: ['j-hot2', 'a-hot2'], audience: PUB, now: at(3) });
  const guestCfg2 = cfgOf(file2, { viewer: 'guest' });
  const guestGrowthCfg2 = cfgOf(file2, { viewer: 'guest', settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(presentL2RestPrompt('growth', guestGrowthCfg2, { toolStep: 1 }).includes(M));
  revise(file2, 'r-hot2', '合成热追加修订G0c', ['j-hot2'], 1, { audience: OWN });
  assert.equal(presentL2RestPrompt('growth', guestGrowthCfg2, { toolStep: 1 }).includes(M), false);
  const rawGood2 = readFileSync(file2, 'utf8');
  appendFileSync(file2, '{"seq":999,"id":"half', 'utf8');
  assert.equal(presentL2RestPrompt('growth', guestGrowthCfg2, { toolStep: 1 }), '', '坏尾不沿用旧缓存');
  writeFileSync(file2, rawGood2, 'utf8');
  assert.equal(presentL2RestPrompt('growth', guestGrowthCfg2, { toolStep: 1 }).includes(M), false, '恢复完整账本后仍屏蔽旧版');
  assert.ok(l);
});

test('T-132 affect 同类核对：不可见 affect-revised 不泄露，公开原报告仍作为当时报告（不抹原句）', (t) => {
  const dir = tmp(t); const file = join(dir, 'events.jsonl'); const l = openLedger({ file });
  add(l, { id: 'ar-1', type: 'affect-report', body: '合成感受G0c-公开原句', source: { kind: 'her', person_id: null }, audience: PUB, refs: [] });
  add(l, { id: 'arv-own', type: 'affect-revised', body: '合成感受G0c-仅主人重新理解', source: { kind: 'her', person_id: null }, audience: OWN, refs: ['ar-1'] });
  const guest = presentAffectPrompt(cfgOf(file, { viewer: 'guest' }));
  const owner = presentAffectPrompt(cfgOf(file));
  assert.ok(guest.includes('合成感受G0c-公开原句'), 'guest 应见公开原报告: ' + JSON.stringify(guest));
  assert.equal(guest.includes('合成感受G0c-仅主人重新理解'), false, 'guest 不应见不可见 affect-revised: ' + JSON.stringify(guest));
  assert.equal(guest.includes('arv-own'), false, 'guest 不泄露不可见 affect-revised id');
  assert.ok(owner.includes('合成感受G0c-仅主人重新理解'), 'owner 应见 affect-revised: ' + JSON.stringify(owner));
  // 删除修订类 affect 仍由既有 deletionClosure 屏蔽（T-121/T-119 保持）
  add(l, { id: 'del-arv', type: 'deleted', body: '删除', refs: ['arv-own'], source: SYS_DEL, audience: OWN });
  const ownerAfter = presentAffectPrompt(cfgOf(file));
  assert.equal(ownerAfter.includes('合成感受G0c-仅主人重新理解'), false, '删除 affect-revised 后不出现');
});
