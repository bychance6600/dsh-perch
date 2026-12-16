import test from 'node:test';
import assert from 'node:assert/strict';
import { HEALTH_COMPONENTS, HEALTH_LABELS, HEALTH_STATUSES, RESTART_CHANNELS, RESTART_STATUSES, sanitizeHealthMessage, readHealth, restartChannel, readRestartStatus, readHelpSteps } from '../../src/maintenance.js';

const R = { viewer: 'owner', instanceId: 'inst-1' };
const NOW = '2026-12-16T10:00:00.000Z';
const MS = Date.parse(NOW);

test('域1：readHealth 七组件顺序/标签/checkedAt/retryable/缺与坏→unknown/不评价她', () => {
  assert.deepEqual([...HEALTH_COMPONENTS], ['panel', 'qq', 'bilibili', 'douyin', 'ffmpeg', 'asr', 'voiceprint']);
  assert.deepEqual([...HEALTH_STATUSES], ['ok', 'warn', 'fail', 'unknown']);
  assert.deepEqual([...RESTART_CHANNELS], ['qq', 'bilibili', 'douyin']);
  assert.deepEqual([...RESTART_STATUSES], ['running', 'done', 'failed']);
  for (const [k, v] of Object.entries({ panel: '面板', qq: 'QQ 渠道', bilibili: 'B 站', douyin: '抖音', ffmpeg: 'ffmpeg', asr: '语音转写', voiceprint: '声纹' })) assert.equal(HEALTH_LABELS[k], v);
  const checks = {
    panel: { status: 'ok', message: '正常', checkedAt: 1 }, qq: { status: 'fail', message: '桥没连上' },
    bilibili: { status: 'warn', message: '没登录' }, douyin: { status: 'fail', message: '登录过期', checkedAt: 5 },
    ffmpeg: { status: 'fail', message: '缺 ffmpeg' }, asr: { status: 'ok' }, voiceprint: { status: 'ok', retryable: true },
  };
  const h = readHealth({ checks, now: NOW });
  assert.equal(h.ok, true); assert.equal(h.checkedAt, NOW);
  assert.deepEqual(h.items.map((i) => i.key), [...HEALTH_COMPONENTS]);
  assert.deepEqual(h.items.map((i) => i.label), HEALTH_COMPONENTS.map((k) => HEALTH_LABELS[k]));
  for (const it of h.items) assert.deepEqual(Object.keys(it), ['key', 'label', 'status', 'message', 'checkedAt', 'retryable']);
  const by = Object.fromEntries(h.items.map((i) => [i.key, i]));
  assert.equal(by.panel.checkedAt, 1); assert.equal(by.qq.checkedAt, NOW); assert.equal(by.douyin.checkedAt, 5);
  assert.equal(by.qq.retryable, true); assert.equal(by.bilibili.retryable, true); assert.equal(by.panel.retryable, false);
  assert.equal(by.ffmpeg.retryable, false); assert.equal(by.ffmpeg.status, 'fail'); assert.equal(by.ffmpeg.message, '缺 ffmpeg');
  assert.equal(by.voiceprint.retryable, true, 'checks.retryable===true 覆盖');
  assert.equal(JSON.stringify(h).match(/memory|persona|人格|记忆|评分/), null, '不评价她');
  const bad = readHealth({ checks: { qq: { status: 'nope', message: 'x' }, panel: 'bad', douyin: { status: 'warn', retryable: true } }, now: 7 });
  const bm = Object.fromEntries(bad.items.map((i) => [i.key, i]));
  assert.equal(bm.qq.status, 'unknown'); assert.equal(bm.qq.retryable, false); assert.equal(bm.qq.checkedAt, 7); assert.equal(bm.qq.message, 'x');
  assert.equal(bm.panel.status, 'unknown'); assert.equal(bm.panel.message, '还没检查'); assert.equal(bm.douyin.retryable, true);
  for (const c of [undefined, null, 'x', [], 7, { get qq() { throw new Error('boom'); } }]) {
    const r = readHealth({ checks: c, now: NOW });
    assert.equal(r.ok, true); assert.equal(r.items.length, 7);
    assert.ok(r.items.every((i) => i.status === 'unknown' && i.message === '还没检查' && i.retryable === false && i.checkedAt === NOW));
  }
});

test('域1b：sanitizeHealthMessage 凭据/路径/堆栈清除，空与非串默认', () => {
  const def = sanitizeHealthMessage('');
  assert.equal(typeof def, 'string'); assert.ok(def.length > 0);
  assert.equal(sanitizeHealthMessage('   '), def); assert.equal(sanitizeHealthMessage(null), def); assert.equal(sanitizeHealthMessage({ a: 1 }), def);
  const raws = ['token=abc123 连接失败', 'Cookie: sid=secretcookie', 'Authorization: Bearer xyz.abc', 'key=sk-xxxxyyyy', '启动失败 C:\\Users\\me\\x.js',
    '读 /home/alice/.config 失败', '读 /Users/bob/secret 失败', 'Error: boom\n    at run (D:\\app\\x.js:1:9)\n    at main (x.js:2:3)', 'Error: x\n at foo.js:1',
    JSON.stringify({ token: 'abc123' }), '"access_token": "acc-secret-1"', 'mytoken=abc', 'token：abc', '读取 /var/log/perch.log 失败', '读取 C:/Users/me/config.json 失败',
    '语音转写启动失败：/usr/local/bin/ffmpeg 不存在，读 D:/app/x.js 超时', '\\\\server\\share\\x', '读 /etc/x 失败', '读 /tmp/x 失败', '读 /root/x 失败', 'Error: raw boom'];
  for (const raw of [JSON.stringify({ token: 'abc123' }), '读取 /var/log/perch.log 失败', '读取 C:/Users/me/config.json 失败', '语音转写启动失败：/usr/local/bin/ffmpeg 不存在，读 D:/app/x.js 超时', '\\\\server\\share\\x', 'mytoken=abc', 'token：abc', '"access_token": "acc-secret-1"', 'Error: raw boom']) {
    const out = sanitizeHealthMessage(raw);
    assert.notEqual(out, raw); assert.equal(/abc|acc-secret|server|token：|token":|usr\/|var\/log|C:\/|D:\/|raw boom/.test(out), false, `${raw} → ${out}`);
  }
  for (const raw of raws) {
    const out = sanitizeHealthMessage(raw);
    assert.equal(typeof out, 'string'); assert.ok(out.length > 0 && out.length <= 200);
    for (const leak of ['abc123', 'secretcookie', 'xyz', 'sk-xxxx', 'C:\\', '/home/', '/Users/', 'alice', 'bob', 'at run', 'at main', 'at foo', 'Error: boom', 'Error: x']) assert.equal(out.includes(leak), false, `${raw} → ${out}`);
  }
  assert.equal(sanitizeHealthMessage('QQ 桥没连上'), 'QQ 桥没连上');
  assert.equal(sanitizeHealthMessage('  QQ   桥没连上 '), 'QQ 桥没连上');
  assert.equal(sanitizeHealthMessage('字'.repeat(500)).length, 200);
  assert.notEqual(sanitizeHealthMessage('x'.repeat(60)), 'x'.repeat(60), '长 base64 串');
});

test('域2：restartChannel owner/范围/not-configured/already-running/失败安全/不碰账本设置/永不 reject', async () => {
  let calls = [];
  const h = { restart: async (c) => { calls.push(c); return { ok: true }; } };
  for (const reader of [undefined, null, {}, { viewer: 'guest', instanceId: 'i' }, { viewer: 'owner' }, { viewer: 'owner', instanceId: '' }, { viewer: 'owner', instanceId: '   ' }, { viewer: 'owner', instanceId: 7 }, { get viewer() { throw new Error('x'); } }]) {
    const r = await restartChannel({ channelId: 'qq', reader, host: h, now: MS });
    assert.equal(r.ok, false); assert.equal(r.why, 'forbidden'); assert.equal(calls.length, 0);
  }
  for (const channelId of ['qq', 'bilibili', 'douyin']) {
    calls = [];
    const r = await restartChannel({ channelId, reader: R, host: h, now: MS });
    assert.equal(r.ok, true); assert.equal(r.jobId, `restart:${channelId}:${MS}`); assert.equal(r.channelId, channelId);
    assert.equal(r.status, 'running'); assert.equal(r.startedAt, MS); assert.deepEqual(calls, [channelId]);
    assert.ok(r.message.includes(HEALTH_LABELS[channelId])); assert.ok(r.message.includes('不动账本和设置')); assert.ok(r.message.includes('正在重启'));
  }
  for (const channelId of ['discord', 'wechat', '', 'QQ', null, 7]) {
    const r = await restartChannel({ channelId, reader: R, host: h, now: MS });
    assert.equal(r.ok, false); assert.equal(r.why, 'bad-args');
  }
  assert.equal((await restartChannel({ channelId: 'qq', reader: R, host: {}, now: MS })).why, 'not-configured');
  assert.equal((await restartChannel({ channelId: 'qq', reader: R, host: { restart: null }, now: MS })).why, 'not-configured');
  const fail = { ok: false, why: 'restart-failed', message: '重启失败，稍后再试' };
  for (const restart of [() => { throw new Error('secret token=abc C:\\Users\\me\\x'); }, async () => { throw new Error('boom'); }, () => ({ ok: false, message: 'at x token=zzz' }), () => undefined, () => null]) {
    assert.deepEqual(await restartChannel({ channelId: 'qq', reader: R, host: { restart }, now: MS }), fail);
  }
  for (const st of ['running', { status: 'running' }]) {
    assert.deepEqual(await restartChannel({ channelId: 'qq', reader: R, host: { restart: h.restart, status: () => st }, now: MS }), { ok: false, why: 'already-running', message: '正在重启中' });
  }
  const ok = await restartChannel({ channelId: 'qq', reader: R, host: { restart: async () => ({ ok: true }), status: () => ({ status: 'idle' }) }, now: NOW });
  assert.equal(ok.jobId, `restart:qq:${MS}`);
  const ok2 = await restartChannel({ channelId: 'qq', reader: R, host: { restart: () => ({ ok: true }), status: () => { throw new Error('x'); } }, now: MS });
  assert.equal(ok2.ok, true);
  const touched = [];
  const guarded = new Proxy({ restart: () => ({ ok: true }), status: () => 'idle', ledger: { write() { touched.push('ledger'); } }, settings: { write() { touched.push('settings'); } } }, { get(t, k) { touched.push(String(k)); return t[k]; } });
  assert.equal((await restartChannel({ channelId: 'qq', reader: R, host: guarded, now: MS })).ok, true);
  assert.deepEqual(touched.filter((k) => k !== 'restart' && k !== 'status'), [], '只碰 restart/status，不触账本/设置/写盘');
  for (const args of [undefined, null, 'x', [], { get reader() { throw new Error('x'); } }]) {
    const p = restartChannel(args); assert.ok(p instanceof Promise);
    assert.equal((await p).ok, false);
  }
});

test('域2b：readRestartStatus 对象/数组/not-found/unknown/sanitize/坏参', () => {
  const job = { jobId: `restart:qq:${MS}`, channelId: 'qq', status: 'running', startedAt: MS, updatedAt: MS + 5, message: '正在重启' };
  const r1 = readRestartStatus({ jobId: job.jobId, jobs: { [job.jobId]: job }, now: NOW });
  assert.deepEqual(r1, { ok: true, job: { ...job } });
  assert.deepEqual(readRestartStatus({ jobId: job.jobId, jobs: [job], now: NOW }), r1);
  assert.equal(readRestartStatus({ jobId: 'nope', jobs: [job] }).why, 'not-found');
  assert.equal(readRestartStatus({ jobId: job.jobId, jobs: {} }).why, 'not-found');
  assert.equal(readRestartStatus({ jobId: job.jobId }).why, 'not-found');
  assert.equal(readRestartStatus({ jobId: job.jobId, jobs: null }).why, 'not-found');
  assert.equal(readRestartStatus({ jobId: 'toString', jobs: {} }).why, 'not-found');
  const bad = readRestartStatus({ jobId: 'j', jobs: { j: { status: 'weird', message: 'failed token=abc C:\\Users\\me\\x', updatedAt: 9 } }, now: 10 });
  assert.equal(bad.ok, true); assert.equal(bad.job.jobId, 'j'); assert.equal(bad.job.channelId, null);
  assert.equal(bad.job.status, 'unknown'); assert.equal(bad.job.startedAt, null); assert.equal(bad.job.updatedAt, 9);
  assert.equal(bad.job.message.includes('token'), false); assert.equal(bad.job.message.includes('C:\\'), false); assert.ok(bad.job.message.length > 0);
  const noUpd = readRestartStatus({ jobId: 'j', jobs: [{ jobId: 'j', channelId: 'qq', status: 'done' }], now: NOW });
  assert.equal(noUpd.job.status, 'done'); assert.equal(noUpd.job.updatedAt, NOW); assert.ok(noUpd.job.message.length > 0);
  for (const jid of [undefined, null, '', '  ', 7]) assert.equal(readRestartStatus({ jobId: jid, jobs: [job] }).why, 'bad-args');
  for (const args of [undefined, null, 'x', [], { jobId: 'j', get jobs() { throw new Error('x'); } }]) {
    const r = readRestartStatus(args); assert.equal(r.ok, false); assert.equal(r.why, 'bad-args');
  }
});

test('域3：readHelpSteps 静态步骤/冻结/常量冻结/永不抛', () => {
  const steps = readHelpSteps();
  assert.ok(Array.isArray(steps) && steps.length >= 3);
  assert.ok(Object.isFrozen(steps));
  steps.forEach((s, i) => {
    assert.ok(Object.isFrozen(s)); assert.deepEqual(Object.keys(s), ['step', 'title', 'detail']); assert.equal(s.step, i + 1);
    assert.ok(typeof s.title === 'string' && s.title !== '' && typeof s.detail === 'string' && s.detail !== '');
  });
  const all = steps.map((s) => s.title + s.detail).join('');
  for (const w of ['自检', '重启', '再试', '诊断包', '反馈']) assert.ok(all.includes(w));
  assert.equal(readHelpSteps(), steps);
  for (const c of [HEALTH_COMPONENTS, HEALTH_LABELS, HEALTH_STATUSES, RESTART_CHANNELS, RESTART_STATUSES, steps]) assert.ok(Object.isFrozen(c));
  for (const step of steps) assert.equal(JSON.stringify(step).match(/token|cookie|secret|Bearer|sk-|[A-Za-z]:\\|\/(?:home|Users)\//), null);
  assert.equal(readHealth().ok, true); assert.equal(readHealth(null).ok, true);
  assert.equal(readRestartStatus().ok, false); assert.equal(readRestartStatus(null).why, 'bad-args');
  assert.equal(typeof sanitizeHealthMessage(), 'string');
});
