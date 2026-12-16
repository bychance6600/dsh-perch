import test from 'node:test';
import assert from 'node:assert/strict';
import { OPERATOR_MODES, isOwnerHost, confirmOk, switchMode, resetPrecheck, deletionAuditCall } from '../../src/authorityops.js';
import { DELETION_SCOPES } from '../../src/identitygate.js';
import { DATA_SCOPES, DELETION_AUDIT_KEYS, DELETION_AUDIT_RESULT, isMinimalAudit } from '../../src/deletionmap.js';
import { isProxyActive } from '../../src/writeguard.js';

const NOW = 1000000;
const host = () => ({ authenticated: true, viewer: 'owner', instanceId: 'inst-1' });
const req = (over = {}) => ({ grantedBy: 'owner', explicit: true, scopes: ['ledger'], purpose: '迁移', expiresAt: NOW + 60000, ...over });
const rev = () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; };
const boom = () => ({ get host() { throw new Error('boom'); } });

test('辅助：常量/owner/二次确认', () => {
  assert.deepEqual(OPERATOR_MODES, ['personal', 'proxy']); assert.equal(Object.isFrozen(OPERATOR_MODES), true);
  assert.equal(isOwnerHost(host()), true);
  for (const h of [{ ...host(), authenticated: false }, { ...host(), authenticated: 'true' }, { ...host(), viewer: 'guest' }, { ...host(), instanceId: '' }, { ...host(), instanceId: '   ' }, { ...host(), instanceId: 1 }, null, undefined, rev(), boom()]) assert.equal(isOwnerHost(h), false);
  assert.equal(confirmOk(true, NOW), true); assert.equal(confirmOk({ confirmed: true, at: NOW }, NOW), true);
  assert.equal(confirmOk({ confirmed: true, at: new Date(NOW + 300000).toISOString() }, NOW), true);
  assert.equal(confirmOk({ confirmed: true, at: NOW - 300000 }, NOW), true);
  assert.equal(confirmOk({ confirmed: true, at: NOW - 300001 }, NOW), false); assert.equal(confirmOk({ confirmed: true, at: NOW + 300001 }, NOW), false);
  for (const c of [undefined, null, false, 'true', { confirmed: false, at: NOW }, { confirmed: true }, { confirmed: true, at: 'bad' }, { confirmed: true, at: new Date('x') }, rev()]) assert.equal(confirmOk(c, NOW), false);
  assert.equal(confirmOk({ confirmed: true, at: NOW }, 'bad-now'), false);
});

test('switchMode：owner/确认/target/personal', () => {
  for (const hostBad of [{ ...host(), viewer: 'guest' }, { ...host(), authenticated: false }, { ...host(), instanceId: '' }]) assert.deepEqual(switchMode({ host: hostBad, target: 'personal', confirm: true, now: NOW }), { ok: false, why: 'forbidden' });
  assert.deepEqual(switchMode({ host: host(), target: 'personal', confirm: true, now: NOW }), { ok: true, mode: 'personal', grant: null });
  assert.deepEqual(switchMode({ host: host(), target: 'personal', confirm: { confirmed: true, at: NOW }, now: NOW }), { ok: true, mode: 'personal', grant: null });
  assert.deepEqual(switchMode({ host: host(), target: 'admin', confirm: true, now: NOW }), { ok: false, why: 'bad-args' });
  assert.deepEqual(switchMode({ host: host(), target: 'personal', confirm: true, now: 'bad' }), { ok: false, why: 'bad-args' });
  for (const confirm of [undefined, false, { confirmed: true, at: NOW - 300001 }, { confirmed: true, at: 'x' }]) assert.deepEqual(switchMode({ host: host(), target: 'personal', confirm, now: NOW }), { ok: false, why: 'not-confirmed' });
});

test('switchMode：proxy 须显式合法 grant', () => {
  assert.deepEqual(switchMode({ host: host(), target: 'proxy', confirm: true, now: NOW }), { ok: false, why: 'invalid-grant' });
  const badReqs = [null, {}, 'req', { ...req(), grantedBy: 'guest' }, { ...req(), explicit: false }, { ...req(), scopes: [] }, { ...req(), purpose: '' }, { ...req(), expiresAt: 'bad' }, rev()];
  for (const grantRequest of badReqs) assert.deepEqual(switchMode({ host: host(), target: 'proxy', confirm: true, now: NOW, grantRequest }), { ok: false, why: 'invalid-grant' });
  assert.deepEqual(switchMode({ host: host(), target: 'proxy', confirm: true, now: NOW, grantRequest: req({ expiresAt: NOW - 1 }) }), { ok: false, why: 'expired' });
  const ok = switchMode({ host: host(), target: 'proxy', confirm: { confirmed: true, at: NOW }, now: NOW, grantRequest: req() });
  assert.equal(ok.ok, true); assert.equal(ok.mode, 'proxy'); assert.equal(isProxyActive(ok.grant, { now: NOW }), true); assert.deepEqual(ok.grant.scopes, ['ledger']);
});

test('resetPrecheck：owner/确认/署理中拒/过期可/scope/impact/steps', () => {
  const base = { host: host(), confirm: true, now: NOW, state: { mode: 'personal' } };
  assert.equal(resetPrecheck({ ...base, host: { ...host(), viewer: 'guest' } }).why, 'forbidden');
  assert.equal(resetPrecheck({ ...base, host: { ...host(), instanceId: '' } }).why, 'forbidden');
  assert.equal(resetPrecheck({ ...base, confirm: undefined }).why, 'not-confirmed');
  assert.equal(resetPrecheck({ ...base, confirm: { confirmed: true, at: NOW - 300001 } }).why, 'not-confirmed');
  const activeGrant = switchMode({ host: host(), target: 'proxy', confirm: true, now: NOW, grantRequest: req() }).grant;
  const blocked = resetPrecheck({ ...base, state: { grant: activeGrant } });
  assert.equal(blocked.ok, false); assert.equal(blocked.why, 'proxy-active'); assert.equal(blocked.message, '当前在署理模式，先回到个人模式');
  assert.equal(resetPrecheck({ ...base, state: { mode: 'proxy', expiresAt: NOW + 1000 } }).why, 'proxy-active');
  assert.equal(resetPrecheck({ ...base, state: { modeFor: 'proxy' } }).why, 'proxy-active');
  assert.equal(resetPrecheck({ ...base, state: { mode: 'proxy', expiresAt: NOW + 60000, grant: {} } }).why, 'proxy-active');
  assert.equal(resetPrecheck({ ...base, state: { mode: 'proxy', expiresAt: NOW - 1, grant: {} } }).ok, true);
  assert.equal(resetPrecheck({ ...base, state: { mode: 'proxy' } }).why, 'proxy-active');
  assert.equal(resetPrecheck({ ...base, state: { grant: req({ expiresAt: NOW - 1 }) } }).ok, true);
  assert.equal(resetPrecheck({ ...base, state: { mode: 'proxy', expiresAt: NOW - 1 } }).ok, true);
  const good = resetPrecheck(base);
  assert.equal(good.ok, true); assert.equal(good.allowed, true); assert.deepEqual(good.scope, [...DATA_SCOPES]);
  assert.deepEqual(good.impact, ['ledger', 'derived', 'media', 'workspace', 'logs', 'backups', 'keys', 'channel-residue']);
  assert.equal(good.steps.length, 5); const stepText = good.steps.join('|');
  for (const t of ['调度', '渠道', '感知', '封存', 'reset-started', 'reset-completed']) assert.match(stepText, new RegExp(t));
  for (const scope of ['ledger', ['ledger', 'channels'], 'channel-residue', [...DELETION_SCOPES]]) assert.equal(resetPrecheck({ ...base, state: {}, scope }).ok, true, String(scope));
  for (const scope of ['nope', [], ['ledger', 'nope'], [1], {}, rev()]) assert.equal(resetPrecheck({ ...base, state: {}, scope }).why, 'invalid-scope');
  assert.equal(resetPrecheck({ ...base, now: 'bad', state: {} }).why, 'bad-args');
  const withPlan = resetPrecheck({ ...base, state: {}, plan: { ownerVerified: true, newEpoch: 'ep-2', reason: '重置', operator: 'owner' } });
  assert.equal(withPlan.ok, true); assert.equal(withPlan.plan.newEpoch, 'ep-2');
  for (const bad of [null, undefined, 1, rev(), boom()]) assert.equal(resetPrecheck(bad).ok, false);
});

test('deletionAuditCall：范围/时间/结果/索引与三键最小审计', () => {
  const base = { host: host(), at: NOW, scopes: ['ledger', 'media'], result: DELETION_AUDIT_RESULT };
  for (const hostBad of [{ ...host(), viewer: 'guest' }, { ...host(), authenticated: false }, { ...host(), instanceId: '' }, null]) assert.deepEqual(deletionAuditCall({ ...base, host: hostBad }), { ok: false, why: 'forbidden' });
  for (const scopes of [[], undefined, 'ledger', ['ledger', 'nope'], [1], rev()]) assert.deepEqual(deletionAuditCall({ ...base, scopes }), { ok: false, why: 'invalid-scope' });
  for (const at of [undefined, null, 'bad', NaN, Infinity, new Date('x'), {}]) assert.deepEqual(deletionAuditCall({ ...base, at }), { ok: false, why: 'invalid-at' });
  for (const result of [undefined, 'irrecoverable', 'ok', 'no-recoverable-content ']) assert.deepEqual(deletionAuditCall({ ...base, result }), { ok: false, why: 'invalid-audit' });
  for (const index of [-1, 1.5, '0', null, NaN]) assert.deepEqual(deletionAuditCall({ ...base, index }), { ok: false, why: 'bad-args' });
  const ok = deletionAuditCall({ ...base, index: 0, body: '正文', path: '/secret', digest: 'abc', extra: true });
  assert.equal(ok.ok, true); assert.deepEqual(Object.keys(ok.audit).sort(), [...DELETION_AUDIT_KEYS].sort());
  assert.deepEqual(ok.audit, { deletedAt: NOW, scopes: ['ledger', 'media'], result: DELETION_AUDIT_RESULT });
  assert.equal(isMinimalAudit(ok.audit), true); assert.equal('body' in ok.audit || 'path' in ok.audit || 'digest' in ok.audit, false);
  const iso = new Date(NOW).toISOString();
  const isoRes = deletionAuditCall({ ...base, at: iso, scopes: ['channels', 'channel-residue'] });
  assert.equal(isoRes.ok, true); assert.deepEqual(isoRes.audit, { deletedAt: iso, scopes: ['channels', 'channel-residue'], result: DELETION_AUDIT_RESULT });
  assert.equal(isMinimalAudit(isoRes.audit), true);
  assert.equal(deletionAuditCall({ ...base, at: new Date(NOW) }).audit.deletedAt, iso);
  assert.equal(deletionAuditCall({ ...base, at: NOW - 1, scopes: DATA_SCOPES, index: 7 }).ok, true);
  for (const bad of [null, undefined, 1, rev(), boom()]) assert.equal(deletionAuditCall(bad).ok, false);
});
