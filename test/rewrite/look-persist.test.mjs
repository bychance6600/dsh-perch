// perch_look 配额跨重启保留：成功逛一次写 look-state.json，重新挂载后继续用当天已用次数；坏文件忽略。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { writeSettingsStore } from '../../src/settingsstore.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-lookpersist-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
function mount(dir) {
  const reg = [];
  const ctx = { webServer: { register: () => () => {} }, effect(fn) { return fn(); }, tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} } };
  apply(ctx, {
    settingsRoot: dir, ledgerFile: join(dir, 'events.jsonl'), workspaceRoot: dir,
    capabilities: { web: true, files: true }, budgetOk: true, authorized: true, conversation: { kind: 'owner', id: null },
    look: async () => ({ ok: true, items: [{ id: 'v1', url: 'https://www.bilibili.com/video/v1', title: '正常一条', author: '好UP', durationSec: 120 }] }),
  });
  return reg.find((x) => x.name === 'perch_look');
}

test('perch_look 配额落盘：重启后当天已用次数仍在；坏文件按空处理', async (t) => {
  const dir = TMP(t);
  assert.equal(writeSettingsStore({ root: dir, patch: { world: { worldEnabled: true, windowStart: '00:00', windowEnd: '00:00', dailyQuota: 6 } } }).ok, true);
  const r1 = await mount(dir).execute({ source: 'bilibili', what: 'home' }, { callId: 'look-p1' });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.state.used, 1);
  const stateFile = join(dir, 'look-state.json');
  assert.equal(existsSync(stateFile), true);
  assert.deepEqual([JSON.parse(readFileSync(stateFile, 'utf8')).state.used, JSON.parse(readFileSync(stateFile, 'utf8')).seen], [1, ['u:https://www.bilibili.com/video/v1']], '配额与已见一起落盘');
  const r2 = await mount(dir).execute({ source: 'bilibili', what: 'home' }, { callId: 'look-p2' });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(r2.state.used, 2, '重新挂载不清零');
  writeFileSync(stateFile, '{bad json');
  const r3 = await mount(dir).execute({ source: 'bilibili', what: 'home' }, { callId: 'look-p3' });
  assert.equal(r3.ok, true);
  assert.equal(r3.state.used, 1, '坏文件忽略');
});
