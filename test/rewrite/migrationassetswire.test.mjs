// M2 · 非事件状态执行器接线测试：合成副本里的附件/配置/keep/rebuild/unknown 分类与守卫。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { migrateAssets, NON_EVENT_CLASSES, settingsFromConfig } from '../../tools/offline/migrationassets.js';

const cli = fileURLToPath(new URL('../../tools/migrate-assets.mjs', import.meta.url));
const sha = (b) => `sha256:${createHash('sha256').update(b).digest('hex')}`;

function world() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m2-'));
  const copyRoot = path.join(base, 'copy');
  const oldRoot = path.join(copyRoot, 'old');
  const newRoot = path.join(copyRoot, 'new');
  fs.mkdirSync(path.join(oldRoot, 'media', 'qq'), { recursive: true });
  fs.mkdirSync(newRoot, { recursive: true });
  const events = [
    { id: 'ev_1', type: 'utterance', ts: '2026-11-02T13:54:13.115Z', text: '看 [图片]media/qq/a.png', refs: [], visibility: 'private' },
    { id: 'ev_2', type: 'utterance', ts: '2026-11-02T13:55:13.115Z', text: '没有附件', refs: [], visibility: 'private' },
  ];
  fs.writeFileSync(path.join(oldRoot, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  fs.writeFileSync(path.join(oldRoot, 'media', 'qq', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
  fs.writeFileSync(path.join(oldRoot, 'config.json'), JSON.stringify({ wakesPerDay: 3, window: ['08:00', '23:00'], channels: { qq: { wsUrl: 'ws://127.0.0.1:8080', accessToken: 'tok-secret-xyz', qq: '10001' } }, stageSpanDays: 30 }));
  fs.writeFileSync(path.join(oldRoot, 'owner.json'), '{"cookie":"secret"}');
  fs.writeFileSync(path.join(oldRoot, 'snapshot.json'), '{"derived":true}');
  fs.writeFileSync(path.join(oldRoot, 'worldbook.json'), '{"entries":[{"k":"住所","v":"某地"}]}');
  fs.writeFileSync(path.join(oldRoot, 'eval-out.txt'), 'old eval notes');
  fs.writeFileSync(path.join(oldRoot, 'mystery.bin'), Buffer.from([1, 2, 3]));
  fs.chmodSync(path.join(oldRoot, 'config.json'), 0o600);
  return { base, copyRoot, oldRoot, newRoot, events };
}

test('NON_EVENT_CLASSES：六类清单齐全（附件/配置/索引缓存/审计/定时与通知/凭据密钥）', () => {
  assert.deepEqual(NON_EVENT_CLASSES.map((c) => c.cls), ['attachments', 'config-preferences', 'indexes-caches', 'audit-logs', 'scheduled-tasks-notifications', 'credentials-keys']);
  for (const c of NON_EVENT_CLASSES) { assert.equal(c.items.length > 0, true); assert.equal(typeof c.note, 'string'); }
});

test('migrateAssets：附件字节一致+哈希+权限继承；config 白名单；keep/rebuild/legacy/unknown 不进新根', () => {
  const w = world();
  try {
    const raw = fs.readFileSync(path.join(w.oldRoot, 'media', 'qq', 'a.png'));
    const res = migrateAssets({ oldRoot: w.oldRoot, newRoot: w.newRoot, copyRoot: w.copyRoot });
    assert.equal(res.ok, true, JSON.stringify(res));
    const dst = path.join(w.newRoot, 'media', 'qq', 'a.png');
    assert.deepEqual(fs.readFileSync(dst), raw);
    const m = res.copied.find((c) => c.name === 'media');
    assert.equal(m.manifest[0].hash, sha(raw));
    assert.equal(m.manifest[0].size, raw.length);
    assert.equal(m.target, 'media');
    if (process.platform !== 'win32') assert.equal(fs.statSync(dst).mode & 0o777, fs.statSync(path.join(w.oldRoot, 'media', 'qq', 'a.png')).mode & 0o777);
    // 附件引用核对
    assert.equal(res.media.total, 1);
    assert.equal(res.media.checkedCount, 1);
    // config：白名单生效、secret 只计数、报告不含明文
    const cfg = JSON.parse(fs.readFileSync(path.join(w.newRoot, 'config.json'), 'utf8'));
    assert.equal(cfg.day.wakesPerDay, 3);
    assert.equal(cfg.day.windowStart, '08:00');
    assert.equal((cfg.qq || {}).bridgeUrl, undefined, '旧 QQ 桥地址归宿主 config.qq，不写设置');
    assert.equal((cfg.qq || {}).accessToken, undefined, '旧 QQ 令牌不写设置明文');
    assert.equal(res.config.dropped.includes('channels.qq.wsUrl'), true);
    assert.equal(cfg.stageSpanDays, undefined);
    assert.equal(res.config.secrets, 1);
    assert.deepEqual(res.config.unknown, ['channels', 'stageSpanDays']);
    assert.equal(res.config.dropped.includes('channels.qq.qq'), true);
    assert.equal(JSON.stringify(res).includes('tok-secret-xyz'), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(w.newRoot, 'config.json')).mode & 0o777, 0o600);
    // 不进新根 / 原位不动
    for (const f of ['owner.json', 'snapshot.json', 'worldbook.json', 'eval-out.txt', 'mystery.bin', 'events.jsonl']) {
      assert.equal(fs.existsSync(path.join(w.newRoot, f)), false, f);
      assert.equal(fs.existsSync(path.join(w.oldRoot, f)), true, f);
    }
    assert.equal(res.kept.some((k) => k.name === 'owner.json'), true);
    assert.equal(res.kept.some((k) => k.name === 'eval-out.txt'), true);
    assert.equal(res.rebuilt.some((k) => k.name === 'snapshot.json'), true);
    assert.equal(res.legacy.some((k) => k.name === 'worldbook.json'), true);
    assert.equal(res.unknown.some((k) => k.name === 'mystery.bin'), true);
    assert.equal(res.unknown.some((k) => k.name === 'eval-out.txt'), false);
    assert.deepEqual(res.delegated, ['events.jsonl']);
    // 重跑幂等：同字节同哈希
    const again = migrateAssets({ oldRoot: w.oldRoot, newRoot: w.newRoot, copyRoot: w.copyRoot });
    assert.equal(again.ok, true);
    assert.deepEqual(fs.readFileSync(dst), raw);
    assert.equal(again.copied.find((c) => c.name === 'media').manifest[0].hash, m.manifest[0].hash);
  } finally { fs.rmSync(w.base, { recursive: true, force: true }); }
});

test('migrateAssets：缺附件 fail-closed（不写任何新文件）', () => {
  const w = world();
  try {
    fs.rmSync(path.join(w.oldRoot, 'media', 'qq', 'a.png'));
    const res = migrateAssets({ oldRoot: w.oldRoot, newRoot: w.newRoot, copyRoot: w.copyRoot });
    assert.equal(res.ok, false);
    assert.equal(res.why, 'missing-media');
    assert.deepEqual(res.missing, ['media/qq/a.png']);
    assert.equal(fs.readdirSync(w.newRoot).length, 0);
  } finally { fs.rmSync(w.base, { recursive: true, force: true }); }
});

test('migrateAssets：副本守卫（copyRoot 之外/.dsh 段/同一或嵌套根/坏参数）', () => {
  const w = world();
  try {
    const outside = path.join(w.base, 'outside');
    fs.mkdirSync(outside);
    assert.deepEqual(migrateAssets({ oldRoot: w.oldRoot, newRoot: outside, copyRoot: w.copyRoot }), { ok: false, why: 'outside-copy' });
    assert.deepEqual(migrateAssets({ oldRoot: w.oldRoot, newRoot: w.oldRoot, copyRoot: w.copyRoot }), { ok: false, why: 'bad-roots' });
    assert.deepEqual(migrateAssets({ oldRoot: w.oldRoot, newRoot: path.join(w.oldRoot, 'sub'), copyRoot: w.copyRoot }), { ok: false, why: 'bad-roots' });
    const dataDir = path.join(w.base, '.dsh-perch');
    fs.mkdirSync(dataDir);
    assert.deepEqual(migrateAssets({ oldRoot: dataDir, newRoot: w.newRoot, copyRoot: dataDir }), { ok: false, why: 'outside-copy' });
    assert.equal(migrateAssets({}).why, 'bad-args');
  } finally { fs.rmSync(w.base, { recursive: true, force: true }); }
});

test('settingsFromConfig：扁平点号键还原嵌套', () => {
  assert.deepEqual(settingsFromConfig({ 'day.wakesPerDay': 3, 'qq.bridgeUrl': 'ws://x' }), { day: { wakesPerDay: 3 }, qq: { bridgeUrl: 'ws://x' } });
});

test('CLI migrate-assets：副本内成功、报告落盘且不回显 secret；副本外退出 3', () => {
  const w = world();
  try {
    const report = path.join(w.copyRoot, 'assets-report.json');
    const r = spawnSync(process.execPath, [cli, '--copy-root', w.copyRoot, '--old-root', w.oldRoot, '--new-root', w.newRoot, '--out', report], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.includes('tok-secret-xyz'), false);
    const rep = JSON.parse(fs.readFileSync(report, 'utf8'));
    assert.equal(rep.ok, true);
    assert.equal(fs.existsSync(path.join(w.newRoot, 'media', 'qq', 'a.png')), true);
    const outside = path.join(w.base, 'out2');
    fs.mkdirSync(outside);
    const r2 = spawnSync(process.execPath, [cli, '--copy-root', w.copyRoot, '--old-root', w.oldRoot, '--new-root', outside], { encoding: 'utf8' });
    assert.equal(r2.status, 3);
    assert.equal(JSON.parse(r2.stdout).why, 'outside-copy');
  } finally { fs.rmSync(w.base, { recursive: true, force: true }); }
});
