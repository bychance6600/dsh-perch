import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_SCHEMES, MAX_REDIRECTS, PULL_TIMEOUT_MS, PULL_MAX_RETRIES, MAX_CONCURRENCY, CANCEL_REASONS,
  CACHE_KINDS, DEGRADE_MODES, RETENTION_SCOPES, checkPullUrl, checkRedirectChain, pullVerdict,
  concurrencyGate, cancelPlan, cacheKey, degradeVerdict,
} from '../../src/pullguard.js';

function deepFreeze(v) {
  if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); }
  return v;
}
function revoked(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
const getThrow = (target = {}) => new Proxy(target, { get() { throw new Error('boom'); } });
const getterThrow = (key) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error('boom'); } });
const sparse = () => { const a = []; a.length = 3; return a; };
const noScore = (obj) => !Object.keys(obj).some((k) => /score/i.test(k));
const BAD_IN = [null, undefined, 1, 'x', [], sparse(), true];

test('常量冻结且取值固定', () => {
  assert.deepEqual([...ALLOWED_SCHEMES], ['http', 'https']);
  assert.equal(MAX_REDIRECTS, 3);
  assert.equal(PULL_TIMEOUT_MS, 15000);
  assert.equal(PULL_MAX_RETRIES, 2);
  assert.equal(MAX_CONCURRENCY, 2);
  assert.deepEqual([...CANCEL_REASONS], ['user-left', 'timeout', 'shutdown']);
  assert.deepEqual([...CACHE_KINDS], ['storyboard', 'transcript']);
  assert.deepEqual([...DEGRADE_MODES], ['normal', 'live-snapshot', 'no-audio', 'transcode-fallback', 'unavailable']);
  assert.deepEqual([...RETENTION_SCOPES], ['audio', 'transcript', 'storyboard', 'face-crop']);
  for (const c of [ALLOWED_SCHEMES, CANCEL_REASONS, CACHE_KINDS, DEGRADE_MODES, RETENTION_SCOPES]) assert.ok(Object.isFrozen(c));
});

test('checkPullUrl：公网 ok、私网/元数据/字面 IP private-host、坏 scheme 与 userinfo', () => {
  for (const u of ['https://example.com/a', 'http://example.com/', 'http://8.8.8.8/', 'http://172.32.0.1/', 'http://100.128.0.1/', 'http://[2001:4860:4860::8888]/']) {
    assert.deepEqual(checkPullUrl(u), { ok: true, reason: null }, u);
  }
  const priv = [
    'http://localhost:8080/', 'http://a.localhost/', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/', 'http://172.16.0.1/', 'http://100.64.0.1/', 'http://[::1]/',
    'http://[fe80::1]/', 'http://[febf::1]/', 'http://metadata.google.internal/', 'http://metadata/', 'http://instance-data/',
    'http://x.internal/', 'http://0.0.0.0/', 'http://172.31.255.255/', 'http://224.0.0.1/', 'http://240.0.0.1/',
    'http://255.255.255.255/', 'http://[::]/', 'http://[fc00::1]/', 'http://[fd12::1]/', 'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:10.0.0.1]/', 'http://localhost./',
  ];
  for (const u of priv) assert.deepEqual(checkPullUrl(u), { ok: false, reason: 'private-host' }, u);
  for (const u of ['file:///etc/passwd', 'ftp://x/', 'javascript:alert(1)', 'data:text/plain,hi']) {
    assert.deepEqual(checkPullUrl(u), { ok: false, reason: 'bad-scheme' }, u);
  }
  for (const u of ['https://user:pw@example.com/', 'https://user@example.com/', 'not a url', '', 'http://']) {
    assert.deepEqual(checkPullUrl(u), { ok: false, reason: 'bad-url' }, u);
  }
  for (const bad of [null, undefined, 1, {}, []]) assert.deepEqual(checkPullUrl(bad), { ok: false, reason: 'bad-url' });
  assert.deepEqual(checkPullUrl(revoked()), { ok: false, reason: 'bad-url' });
});

test('checkRedirectChain：逐跳复查、跳数 ≤3、坏输入 bad-input', () => {
  assert.deepEqual(checkRedirectChain(['https://example.com/']), { ok: true, hops: 0, reason: null });
  assert.deepEqual(checkRedirectChain(['https://example.com/', 'https://example.com/2']), { ok: true, hops: 1, reason: null });
  const four = ['https://example.com/', 'https://example.com/2', 'https://example.com/3', 'https://example.com/4'];
  assert.deepEqual(checkRedirectChain(four), { ok: true, hops: 3, reason: null });
  assert.deepEqual(checkRedirectChain([...four, 'https://example.com/5']), { ok: false, hops: 4, reason: 'too-many-redirects' });
  assert.deepEqual(checkRedirectChain(['https://example.com/', 'http://10.0.0.1/']), { ok: false, hops: 1, reason: 'private-host' });
  assert.deepEqual(checkRedirectChain(['file:///x', 'https://example.com/']), { ok: false, hops: 0, reason: 'bad-scheme' });
  for (const bad of [[], null, undefined, 'x', {}, 1]) {
    assert.deepEqual(checkRedirectChain(bad), { ok: false, hops: null, reason: 'bad-input' });
  }
  const sp = sparse(); sp[0] = 'https://example.com/'; assert.deepEqual(checkRedirectChain(sp), { ok: false, hops: 1, reason: 'bad-url' });
  assert.deepEqual(checkRedirectChain(revoked()), { ok: false, hops: null, reason: 'bad-input' });
  assert.deepEqual(checkRedirectChain(getThrow([])), { ok: false, hops: null, reason: 'bad-input' });
  const url = ['https://example.com/', 'https://example.com/2'];
  const r = checkRedirectChain(deepFreeze(url));
  assert.deepEqual(r, { ok: true, hops: 1, reason: null });
});

const badPull = (reason) => ({ ok: false, reason, timeoutMs: null, maxRetries: null });
const okPull = { ok: true, reason: null, timeoutMs: 15000, maxRetries: 2 };

test('pullVerdict：url→redirects→operation→budget→authorized 顺序与拒绝原因', () => {
  const base = { url: 'https://example.com/', redirects: [], authorized: true, budgetOk: false, operation: 'text' };
  assert.deepEqual(pullVerdict(base), okPull);
  assert.deepEqual(pullVerdict({ ...base, redirects: undefined }), okPull);
  assert.deepEqual(pullVerdict({ url: 'https://example.com/', authorized: true, operation: 'image' }), okPull);
  assert.deepEqual(pullVerdict({ ...base, operation: 'video', budgetOk: true }), okPull);
  assert.deepEqual(pullVerdict({ ...base, operation: 'audio', budgetOk: true }), okPull);
  assert.deepEqual(pullVerdict({ ...base, operation: 'video' }), badPull('no-budget'));
  assert.deepEqual(pullVerdict({ ...base, operation: 'audio' }), badPull('no-budget'));
  assert.deepEqual(pullVerdict({ ...base, authorized: false }), badPull('not-authorized'));
  assert.deepEqual(pullVerdict({ ...base, authorized: false, operation: 'video' }), badPull('no-budget'));
  assert.deepEqual(pullVerdict({ ...base, url: 'http://127.0.0.1/' }), badPull('private-host'));
  assert.deepEqual(pullVerdict({ ...base, url: 'file:///x' }), badPull('bad-scheme'));
  assert.deepEqual(pullVerdict({ ...base, url: 'http://127.0.0.1/', operation: 'nope' }), badPull('private-host'));
  assert.deepEqual(pullVerdict({ ...base, redirects: 'x' }), badPull('bad-input'));
  assert.deepEqual(pullVerdict({ ...base, redirects: ['https://example.com/2', 'http://10.0.0.1/'] }), badPull('private-host'));
  const redir4 = ['https://example.com/2', 'https://example.com/3', 'https://example.com/4', 'https://example.com/5'];
  assert.deepEqual(pullVerdict({ ...base, redirects: redir4 }), badPull('too-many-redirects'));
  assert.deepEqual(pullVerdict({ ...base, redirects: ['https://example.com/2'] }), okPull);
  assert.deepEqual(pullVerdict({ ...base, operation: 'x' }), badPull('bad-input'));
  assert.deepEqual(pullVerdict({ ...base, operation: 'text', authorized: false, url: 'http://169.254.169.254/' }), badPull('private-host'));
  const sp = sparse();
  assert.deepEqual(pullVerdict({ ...base, redirects: sp }), badPull('bad-url'));
  for (const bad of BAD_IN) assert.deepEqual(pullVerdict(bad), badPull('bad-input'));
  assert.deepEqual(pullVerdict(revoked()), badPull('bad-input'));
  assert.deepEqual(pullVerdict(getThrow()), badPull('bad-input'));
  for (const key of ['url', 'redirects', 'operation', 'budgetOk', 'authorized']) {
    const o = { ...base, operation: 'video', budgetOk: true };
    Object.defineProperty(o, key, { enumerable: true, get() { throw new Error('boom'); } });
    assert.deepEqual(pullVerdict(o), badPull('bad-input'), key);
  }
});

test('concurrencyGate：active<max、坏 max 回落 2、坏 active false', () => {
  assert.equal(concurrencyGate(0), true);
  assert.equal(concurrencyGate(1), true);
  assert.equal(concurrencyGate(2), false);
  assert.equal(concurrencyGate(1, 3), true);
  assert.equal(concurrencyGate(2, 3), true);
  assert.equal(concurrencyGate(3, 3), false);
  assert.equal(concurrencyGate(0, 1), true);
  assert.equal(concurrencyGate(1, 1), false);
  assert.equal(concurrencyGate(1, 'x'), true);
  assert.equal(concurrencyGate(1, 0), true);
  assert.equal(concurrencyGate(1, -5), true);
  assert.equal(concurrencyGate(1, 1.5), true);
  assert.equal(concurrencyGate(1, Number.NaN), true);
  assert.equal(concurrencyGate(1, Number.POSITIVE_INFINITY), true);
  assert.equal(concurrencyGate(1, null), true);
  assert.equal(concurrencyGate(2, 0), false);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined, {}]) {
    assert.equal(concurrencyGate(bad), false, String(bad));
  }
  assert.equal(concurrencyGate(revoked()), false);
});

test('cancelPlan：坏输入 fail-safe 取消、bad-task、bad-reason', () => {
  for (const reason of ['user-left', 'timeout', 'shutdown']) {
    assert.deepEqual(cancelPlan({ taskId: 't1', reason }), { ok: true, cancel: true, taskId: 't1', reason });
  }
  assert.deepEqual(cancelPlan({ taskId: 't1', reason: 'boom' }), { ok: false, cancel: true, taskId: 't1', reason: 'bad-reason' });
  assert.deepEqual(cancelPlan({ taskId: 't1' }), { ok: false, cancel: true, taskId: 't1', reason: 'bad-reason' });
  assert.deepEqual(cancelPlan({ reason: 'timeout' }), { ok: false, cancel: true, taskId: null, reason: 'bad-task' });
  assert.deepEqual(cancelPlan({ taskId: '', reason: 'timeout' }), { ok: false, cancel: true, taskId: null, reason: 'bad-task' });
  assert.deepEqual(cancelPlan({ taskId: 42, reason: 'timeout' }), { ok: false, cancel: true, taskId: null, reason: 'bad-task' });
  assert.deepEqual(cancelPlan({ taskId: 't1', reason: 'boom' }).reason, 'bad-reason');
  assert.deepEqual(cancelPlan({ taskId: null, reason: 'boom' }).reason, 'bad-task');
  for (const bad of BAD_IN) assert.deepEqual(cancelPlan(bad), { ok: false, cancel: true, taskId: null, reason: 'bad-input' });
  assert.deepEqual(cancelPlan(revoked()), { ok: false, cancel: true, taskId: null, reason: 'bad-input' });
  assert.deepEqual(cancelPlan(getThrow()), { ok: false, cancel: true, taskId: null, reason: 'bad-input' });
  assert.deepEqual(cancelPlan(getterThrow('taskId')), { ok: false, cancel: true, taskId: null, reason: 'bad-input' });
  assert.deepEqual(cancelPlan(getterThrow('reason')), { ok: false, cancel: true, taskId: null, reason: 'bad-task' });
  const reasonThrow = { taskId: 't1' }; Object.defineProperty(reasonThrow, 'reason', { get() { throw new Error('boom'); } });
  assert.deepEqual(cancelPlan(reasonThrow), { ok: false, cancel: true, taskId: null, reason: 'bad-input' });
});

test('cacheKey：kind:contentHash、非法与坏输入 null', () => {
  assert.equal(cacheKey({ kind: 'storyboard', contentHash: 'abc123' }), 'storyboard:abc123');
  assert.equal(cacheKey({ kind: 'transcript', contentHash: 'abc123' }), 'transcript:abc123');
  assert.equal(cacheKey({ kind: 'x', contentHash: 'abc123' }), null);
  assert.equal(cacheKey({ kind: 'storyboard', contentHash: '' }), null);
  assert.equal(cacheKey({ kind: 'storyboard', contentHash: 1 }), null);
  assert.equal(cacheKey({ kind: 'storyboard' }), null);
  assert.equal(cacheKey({ kind: 'constructor', contentHash: 'x' }), null);
  for (const bad of BAD_IN) assert.equal(cacheKey(bad), null);
  assert.equal(cacheKey(revoked()), null);
  assert.equal(cacheKey(getThrow()), null);
  assert.equal(cacheKey(getterThrow('kind')), null);
  assert.equal(cacheKey(getterThrow('contentHash')), null);
  const input = deepFreeze({ kind: 'transcript', contentHash: 'h1' });
  assert.equal(cacheKey(input), 'transcript:h1');
});

test('degradeVerdict：drm→live→noAudio→weirdCodec→normal 与坏输入', () => {
  const bad = { mode: 'unavailable', reason: 'bad-input', ok: false };
  assert.deepEqual(degradeVerdict({ drm: true }), { mode: 'unavailable', reason: 'drm', ok: false });
  assert.deepEqual(degradeVerdict({ isLive: true }), { mode: 'live-snapshot', reason: 'live', ok: true });
  assert.deepEqual(degradeVerdict({ noAudio: true }), { mode: 'no-audio', reason: 'no-audio', ok: true });
  assert.deepEqual(degradeVerdict({ weirdCodec: true }), { mode: 'transcode-fallback', reason: 'weird-codec', ok: true });
  assert.deepEqual(degradeVerdict({}), { mode: 'normal', reason: null, ok: true });
  assert.deepEqual(degradeVerdict({ drm: false, isLive: false, noAudio: false, weirdCodec: false }), { mode: 'normal', reason: null, ok: true });
  assert.deepEqual(degradeVerdict({ isLive: true, noAudio: true }), { mode: 'live-snapshot', reason: 'live', ok: true });
  assert.deepEqual(degradeVerdict({ noAudio: true, weirdCodec: true }), { mode: 'no-audio', reason: 'no-audio', ok: true });
  assert.deepEqual(degradeVerdict({ drm: true, isLive: true, noAudio: true, weirdCodec: true }), { mode: 'unavailable', reason: 'drm', ok: false });
  assert.deepEqual(degradeVerdict({ isLive: true, weirdCodec: true }), { mode: 'live-snapshot', reason: 'live', ok: true });
  for (const badFlag of [1, 'true', {}, [true]]) assert.deepEqual(degradeVerdict({ drm: badFlag }), { mode: 'normal', reason: null, ok: true });
  for (const b of BAD_IN) assert.deepEqual(degradeVerdict(b), bad);
  assert.deepEqual(degradeVerdict(revoked()), bad);
  assert.deepEqual(degradeVerdict(getThrow()), bad);
  for (const key of ['drm', 'isLive', 'noAudio', 'weirdCodec']) {
    assert.deepEqual(degradeVerdict(getterThrow(key)), bad, key);
  }
});

test('通用：深冻结不抛、不改入参、两次一致、无 score、清理范围齐全', () => {
  const input = deepFreeze({
    url: 'https://example.com/', redirects: ['https://example.com/2'], authorized: true, budgetOk: true, operation: 'video',
  });
  const snapshot = JSON.stringify(input);
  assert.deepEqual(pullVerdict(input), okPull);
  assert.deepEqual(pullVerdict(input), pullVerdict(input));
  assert.equal(JSON.stringify(input), snapshot);
  const frozen = deepFreeze({ taskId: 't1', reason: 'user-left', kind: 'storyboard', contentHash: 'h', isLive: true });
  const cancel1 = cancelPlan(frozen); assert.deepEqual(cancelPlan(frozen), cancel1);
  assert.equal(JSON.stringify(frozen), JSON.stringify({ taskId: 't1', reason: 'user-left', kind: 'storyboard', contentHash: 'h', isLive: true }));
  const outputs = [checkPullUrl('https://example.com/'), checkRedirectChain(['https://example.com/']),
    pullVerdict({ url: 'https://example.com/', authorized: true, operation: 'text' }),
    cancelPlan({ taskId: 't1', reason: 'timeout' }), degradeVerdict({}), degradeVerdict({ drm: true })];
  for (const o of outputs) assert.ok(noScore(o));
  assert.equal(typeof concurrencyGate(0), 'boolean'); assert.equal(noScore(pullVerdict(input)), true);
  for (const scope of ['audio', 'transcript', 'storyboard', 'face-crop']) assert.ok(RETENTION_SCOPES.includes(scope));
});
