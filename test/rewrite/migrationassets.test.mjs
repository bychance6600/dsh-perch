// M2 · 迁移资产清单与配置白名单迁移测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ASSET_TABLE, ASSET_POLICIES, assetPlan, configMigrate, mediaRefsIn, checkMediaAssets } from '../../tools/offline/migrationassets.js';

test('资产表：账本/附件 carry，派生 rebuild，凭据 keep，世界书 keep-legacy', () => {
  assert.equal(ASSET_TABLE['events.jsonl'].policy, ASSET_POLICIES.carry);
  assert.equal(ASSET_TABLE['events.jsonl'].target, 'ledger/events.jsonl');
  assert.equal(ASSET_TABLE.media.policy, ASSET_POLICIES.carry);
  assert.equal(ASSET_TABLE['config.json'].policy, ASSET_POLICIES['carry-subset']);
  assert.equal(ASSET_TABLE['owner.json'].policy, ASSET_POLICIES.keep);
  assert.equal(ASSET_TABLE['worldbook.json'].policy, ASSET_POLICIES['keep-legacy']);
  assert.equal(ASSET_TABLE['snapshot.json'].policy, ASSET_POLICIES.rebuild);
  assert.equal(ASSET_TABLE['qq-outbox.jsonl'].policy, ASSET_POLICIES.rebuild);
  assert.equal(ASSET_TABLE['inherited-6.2'].policy, ASSET_POLICIES.carry);
});

test('assetPlan：未知项与 bak/参考文件默认 keep', () => {
  const plan = assetPlan('D:/old', 'D:/new');
  assert.equal(plan.keepFor('config.json.bak-20261108-191350'), true);
  assert.equal(plan.keepFor('eval-out.txt'), true);
  assert.equal(plan.keepFor('说明.md'), true);
  assert.equal(plan.keepFor('some-unknown.json'), false);
  assert.equal(plan.unknownDefault, ASSET_POLICIES.keep);
});

test('configMigrate：白名单键语义映射，未知键进报告，secret 不回显', () => {
  const r = configMigrate({ wakesPerDay: 3, window: ['08:00', '23:00'], channels: { qq: { wsUrl: 'ws://127.0.0.1:8080', accessToken: 'tok-123' } }, stageSpanDays: 30, browse: { enabled: true } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.settings, { 'day.wakesPerDay': 3, 'day.windowStart': '08:00', 'day.windowEnd': '23:00' });
  assert.equal(r.secrets, 1);
  assert.equal(r.migrated.includes('wakesPerDay'), true);
  assert.equal(r.migrated.includes('channels.qq.wsUrl'), false, 'QQ 桥地址归宿主 config.qq，不写设置');
  assert.equal(r.dropped.includes('channels.qq.wsUrl'), true);
  assert.equal(r.unknown.includes('stageSpanDays'), true);
  assert.equal(r.unknown.includes('browse'), true);
  assert.equal('qq.accessToken' in r.settings, false, '旧令牌不进设置明文');
  assert.ok(!JSON.stringify(r).includes('tok-123'));
});

test('configMigrate：非法值 drop 不搬', () => {
  const r = configMigrate({ wakesPerDay: 9, window: ['25:00', '23:00'] });
  assert.equal(r.ok, true);
  assert.equal(r.dropped.includes('wakesPerDay'), true);
  assert.equal(r.dropped.includes('window'), true);
  assert.deepEqual(r.settings, {});
});

test('mediaRefsIn：抽 body 里 media/ 引用去重排序', () => {
  const refs = mediaRefsIn([
    { body: '[图片]media/qq/comfy_a.png 再来 media/qq/comfy_b.png' },
    { body: 'media/qq/comfy_a.png' },
    { body: '没有引用' },
  ]);
  assert.deepEqual(refs, ['media/qq/comfy_a.png', 'media/qq/comfy_b.png']);
});

test('F3 接线：migrate-legacy dry-run 带出 M2 资产/配置/附件核对（只读、不回显 secret 值）', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mig-assets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'copy'); mkdirSync(join(root, 'media', 'qq'), { recursive: true });
  writeFileSync(join(root, 'media', 'qq', 'a.png'), 'x');
  writeFileSync(join(root, 'config.json'), JSON.stringify({ wakesPerDay: 3, window: ['08:00', '23:00'], channels: { qq: { wsUrl: 'ws://127.0.0.1:8080', accessToken: 'SECRET-TOKEN-VALUE' } }, stageSpanDays: 30 }));
  writeFileSync(join(root, 'legacy.jsonl'), JSON.stringify({ id: 'ev_m1', type: 'utterance', ts: '2026-11-02T13:54:13.115Z', source: 'system', origin: 'self', text: '看 media/qq/a.png 和 media/qq/missing.png', refs: [], visibility: 'private' }) + '\n');
  const cli = fileURLToPath(new URL('../../tools/migrate-legacy.mjs', import.meta.url));
  const src = join(root, 'legacy.jsonl'), target = join(root, 'events.jsonl');
  const r = spawnSync(process.execPath, [cli, '--source', src, '--target', target, '--copy-root', root], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  assert.equal(d.assets.ok, true); assert.equal(d.assets.unknownDefault, 'keep');
  assert.equal(d.assets.config.ok, true); assert.equal(d.assets.config.secrets, 1);
  assert.equal(d.assets.config.migrated.includes('wakesPerDay'), true);
  assert.equal(d.assets.config.migrated.includes('channels.qq.accessToken'), false); assert.equal(d.assets.config.dropped.includes('channels.qq.wsUrl'), true);
  assert.equal(d.assets.config.unknown.includes('stageSpanDays'), true);
  assert.deepEqual(d.assets.media, { ok: true, total: 2, checkedCount: 1, missingCount: 1 });
  assert.equal(r.stdout.includes('SECRET-TOKEN-VALUE'), false);
  // dry-run 不写任何目标/配置
  assert.equal(existsSync(target), false);
});

test('checkMediaAssets：存在的算 checked，缺的进 missing', () => {
  const exists = new Set(['media/qq/a.png', 'media/qq/c.png']);
  const fs = { existsSync: (p) => exists.has(p.replace(/\\/g, '/').replace(/^.*media/, 'media')) };
  const r = checkMediaAssets([{ body: 'media/qq/a.png media/qq/b.png' }], 'D:/root/media', fs);
  assert.equal(r.ok, true);
  assert.equal(r.checked.includes('media/qq/a.png'), true);
  assert.equal(r.missing.includes('media/qq/b.png'), true);
});
