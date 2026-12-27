import test from 'node:test';
import assert from 'node:assert/strict';
import { eventVisible } from '../../src/visibility.js';
import { filterAccessible } from '../../src/hostaccess.js';
const owner = { viewer: 'owner', instanceId: 'i1' };
const guest = { viewer: 'guest', instanceId: 'i1' };
const own = { audience: { kind: 'person', id: 'p1' }, source: { kind: 'owner' } };
const other = { audience: { kind: 'person', id: 'p1' }, source: { kind: 'other' } };
test('T-111 owner sees own person messages; guest/others do not', () => {
  assert.equal(eventVisible(owner, own), true);
  assert.equal(eventVisible(guest, own), false);
  assert.equal(eventVisible(owner, other), false);
  assert.equal(eventVisible(owner, { audience: { kind: 'group', id: 'g1' }, source: { kind: 'owner' } }), true);
  assert.equal(eventVisible(owner, { audience: { kind: 'person', id: 'p1' }, source: { kind: 'her' } }), false);
});
test('T-111 owner allowedScopes 工具路径也可见自己原话；其他 scope 不放宽', () => {
  assert.equal(filterAccessible([own, other], ['public', 'owner']).length, 1);
  assert.equal(filterAccessible([own, other], ['public']).length, 0);
  assert.equal(filterAccessible([own, other], ['public', 'owner', 'person:p1']).length, 2);
});
