// G22：设置页默认值与运行时默认值一致；固定/只读项不是摆设——运行时真正读取设置里的值。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, speechPolicyFromSettings } from '../../plugin/index.js';
import { readSettings, SETTINGS_GROUPS } from '../../src/settingsschema.js';
import { DEFAULT_POLICY, resolvePolicy, proactiveVerdict } from '../../src/speechpolicy.js';
import { filterRoamItems, SHORT_VIDEO_SECONDS } from '../../src/sourcepolicy.js';
import { evictStickers, collectSticker, STICKER_LIBRARY_LIMIT, STICKER_IDLE_DAYS } from '../../src/stickers.js';
import { saveSticker, loadStickerLibrary, pruneStickerLibrary } from '../../src/stickerstore.js';
import { aboutInfo } from '../../src/aboutfeedback.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-g22-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const off = () => {};
const fieldOf = (gid, key) => SETTINGS_GROUPS.find((g) => g.id === gid).fields.find((f) => f.key === key);
const DAY = 24 * 60 * 60 * 1000;

test('G22 默认值对齐：设置 schema 与运行时兜底一致（ownerCooldown=30、短视频 60、表情库 300/30、每轮 1）', () => {
  const s = readSettings({}).settings;
  assert.equal(s.speech.ownerCooldownMin, 30);
  assert.equal(DEFAULT_POLICY.ownerCooldownMin, 30);
  assert.equal(resolvePolicy({ ownerCooldownMin: 5 }).ownerCooldownMin, 30, '非法值回落同一默认');
  assert.equal(s.speech.ownerCooldownMin, DEFAULT_POLICY.ownerCooldownMin);
  assert.equal(s.speech.perRoundMax, DEFAULT_POLICY.perRoundMax);
  assert.equal(s.world.shortVideoSeconds, SHORT_VIDEO_SECONDS);
  assert.equal(s.stickers.libraryLimit, STICKER_LIBRARY_LIMIT);
  assert.equal(s.stickers.idleDays, STICKER_IDLE_DAYS);
  assert.equal(fieldOf('speech', 'neverProactiveStrangers').default, !DEFAULT_POLICY.strangerProactive);
});

test('G22 设置真正被运行时消费：neverProactiveStrangers → strangerProactive；短视频阈值 → perch_look 过滤', async (t) => {
  assert.deepEqual(speechPolicyFromSettings({ speech: { neverProactiveStrangers: true } }), { strangerProactive: false });
  assert.deepEqual(speechPolicyFromSettings({ speech: { neverProactiveStrangers: false } }), { strangerProactive: true });
  const stranger = { targetKind: 'stranger', sentThisRound: 0, hour: 10 };
  assert.deepEqual(proactiveVerdict(stranger, resolvePolicy({ strangerProactive: false })), { allowed: false, reason: 'stranger-never' });
  assert.deepEqual(proactiveVerdict(stranger, resolvePolicy({ strangerProactive: true })), { allowed: true, reason: null });

  // 过滤函数真正使用传入的 shortVideoSeconds（默认 60，传 100 时 90 秒也被判太短）
  const items = [{ id: 'v90', title: '九十秒', durationSec: 90, author: 'UP' }];
  assert.deepEqual(filterRoamItems(items, { what: 'home', source: 'bilibili' }).items.map((x) => x.id), ['v90']);
  assert.deepEqual(filterRoamItems(items, { what: 'home', source: 'bilibili', shortVideoSeconds: 100 }).items, []);

  // plugin toolDeps 把阈值透到 perchLook（显式无设置路径注入 100，90 秒被滤掉）
  const dir = TMP(t);
  const reg = [];
  const ctx = { webServer: { register: () => off }, effect: (fn) => fn(), tools: { register(tool) { reg.push(tool); return off; }, guard: () => off, restrict: () => off } };
  apply(ctx, {
    ledgerFile: join(dir, 'events.jsonl'), capabilities: { web: true, files: true }, lookShortVideoSeconds: 100,
    lookState: { day: '2026-12-23', used: 0, riskUntil: 0, riskHalved: false }, lookDay: '2026-12-23',
    look: async () => ({ ok: true, items: items }),
  });
  const r = await reg.find((x) => x.name === 'perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'g22-look' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.items, [], '短视频阈值从 deps/settings 一路传到过滤');
});

test('G22 表情库规则真正被运行时消费：evict/collect/save/prune 按传入的 libraryLimit/idleDays 淘汰', (t) => {
  const T = Date.UTC(2026, 11, 23, 4, 0, 0);
  const mk = (id, t) => ({ id, fingerprint: id, scope: 'owner', visibility: 'owner', addedAt: t, lastUsedAt: t, usedCount: 0 });
  // 默认 30 天/300 条；传 options 后按设置值
  const three = [mk('a', T - 2 * DAY), mk('b', T - 2000), mk('c', T - 1000)];
  assert.deepEqual(evictStickers(three, T, { limit: 2 }).evicted.map((x) => x.id), ['a']);
  assert.deepEqual(evictStickers(three, T, { idleDays: 1 }).evicted.map((x) => x.id), ['a']);
  assert.equal(evictStickers(three, T).evicted.length, 0, '默认值不变');
  const col = collectSticker(three, { fingerprint: 'd', scope: 'owner' }, T, { limit: 2 });
  assert.equal(col.library.length, 2);
  assert.deepEqual(col.evicted.map((x) => x.id), ['a', 'b']);
  // 落盘保存/清理同样按传入规则
  const dir = TMP(t);
  const save = (n, now) => saveSticker({ root: dir, input: { scope: 'public', mime: 'image/png', label: 'l' + n }, bytes: Buffer.from('g22-bytes-' + n), now, limit: 2 });
  assert.equal(save(1, T).ok, true); assert.equal(save(2, T + 1).ok, true); assert.equal(save(3, T + 2).ok, true);
  const lib = loadStickerLibrary({ root: dir });
  assert.equal(lib.length, 2, 'saveSticker 按 limit=2 淘汰最老');
  assert.equal(lib.some((x) => x.label === 'l1'), false);
  assert.equal(lib.some((x) => x.label === 'l3'), true);
  const pr = pruneStickerLibrary({ root: dir, now: T + 3, limit: 1, idleDays: 1 });
  assert.equal(pr.ok, true);
  assert.equal(pr.library.length, 1, 'pruneStickerLibrary 按 limit=1 保留最新');
  assert.equal(pr.evicted.length, 1);
  assert.equal(pruneStickerLibrary({ root: dir, now: T + 3, idleDays: 0 }).library.length, 0, 'idleDays=0 全部按闲置淘汰');
});

test('G22 updateMode 从设置读取，只接受受支持的 link-only（其他值回退）', () => {
  assert.equal(aboutInfo({ version: '1.2.1', updateMode: 'link-only' }).info.updateMode, 'link-only');
  assert.equal(aboutInfo({ version: '1.2.1', updateMode: 'auto' }).info.updateMode, 'link-only');
  assert.equal(readSettings({}).settings.other.updateMode, 'link-only');
});
