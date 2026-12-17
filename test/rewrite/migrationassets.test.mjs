// M2 · 迁移资产清单与配置白名单迁移测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_TABLE, ASSET_POLICIES, assetPlan, configMigrate, mediaRefsIn, checkMediaAssets } from '../../src/migrationassets.js';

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
  assert.deepEqual(r.settings, { 'day.wakesPerDay': 3, 'day.windowStart': '08:00', 'day.windowEnd': '23:00', 'qq.bridgeUrl': 'ws://127.0.0.1:8080', 'qq.accessToken': 'tok-123' });
  assert.equal(r.secrets, 1);
  assert.equal(r.migrated.includes('wakesPerDay'), true);
  assert.equal(r.unknown.includes('stageSpanDays'), true);
  assert.equal(r.unknown.includes('browse'), true);
  assert.equal(r.settings['qq.accessToken'], 'tok-123');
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

test('checkMediaAssets：存在的算 checked，缺的进 missing', () => {
  const exists = new Set(['media/qq/a.png', 'media/qq/c.png']);
  const fs = { existsSync: (p) => exists.has(p.replace(/\\/g, '/').replace(/^.*media/, 'media')) };
  const r = checkMediaAssets([{ body: 'media/qq/a.png media/qq/b.png' }], 'D:/root/media', fs);
  assert.equal(r.ok, true);
  assert.equal(r.checked.includes('media/qq/a.png'), true);
  assert.equal(r.missing.includes('media/qq/b.png'), true);
});
