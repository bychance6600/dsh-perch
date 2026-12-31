// 印象接线回归：perch_remember(kind=impression) 按称呼解析人物 → think 事件 → 提示词 perch:impressions + perch_recall(kind=impression) + 改口。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, presentL2RestPrompt } from '../../plugin/index.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { impressions } from '../../src/impression.js';

const off = () => {};
const HER_ID = 'her-impressions';
const HER = { session: { id: HER_ID } };
const OTHER = { session: { id: 'other-impressions' } };

function mount(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-impressions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'rooms'), { recursive: true });
  writeFileSync(join(dir, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1,
    rows: [{ scope: 'perch-main', sessionId: HER_ID, state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
    inbox: {},
  }));
  const file = join(dir, 'events.jsonl');
  const seen = { contexts: [], tools: [] };
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { seen.tools.push(tool); return off; }, guard() { return off; } },
    systemPrompt: { section() { return off; }, context(def) { seen.contexts.push(def); return off; } },
    effect(fn) { return fn(); },
  };
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001' };
  apply(ctx, config);
  let n = 0;
  const call = (name, args) => {
    const def = seen.tools.find((x) => x.name === name);
    assert.ok(def, `应注册 ${name}`);
    return def.execute(args, { callId: `imp-${++n}` });
  };
  return { dir, file, config, seen, call };
}

test('印象完整链路：按昵称写入并归到 person_id、think 不进对话层、提示词与 recall 可读、可改口', async (t) => {
  const h = mount(t);
  openLedger({ file: h.file }).append({
    id: 'ev-seed', turn_id: 'seed', type: 'utterance', action: 'say', ts: '2026-12-20T09:00:00.000Z',
    body: '果子说自己喜欢喝茶', refs: [], tags: [], fidelity: 'original',
    source: { kind: 'other', person_id: 'qq:1001', nickname: '果子', card: '果子' }, audience: { kind: 'public', id: null },
  });
  const made = await h.call('perch_remember', { text: '果子说话很直接', kind: 'impression', about: '果子', refs: ['ev-seed'] });
  assert.equal(made.ok, true, JSON.stringify(made));
  const ev = readEvents(h.file).find((e) => e.id === made.eventId);
  assert.equal(ev.type, 'think');
  assert.equal(ev.action, 'think');
  assert.deepEqual(ev.source, { kind: 'her', person_id: 'qq:1001' });
  assert.ok(ev.tags.includes('impression:qq:1001'));
  assert.equal(readEvents(h.file).filter((e) => e.type === 'utterance' && e.source && e.source.kind === 'her').length, 0, '印象不再冒充发言');

  const def = h.seen.contexts.find((c) => c.name === 'perch:impressions');
  assert.ok(def, 'apply 应注册 perch:impressions');
  assert.equal(def.order, 129);
  const shown = def.text(HER);
  assert.match(shown, /## 我对人的印象/);
  assert.ok(shown.includes('果子') && shown.includes('果子说话很直接'));
  assert.equal(def.text(OTHER), '', '别的会话看不到');
  assert.equal(presentL2RestPrompt('impressions', h.config), shown);

  const recalled = await h.call('perch_recall', { kind: 'impression', query: '果子' });
  assert.equal(recalled.ok, true, JSON.stringify(recalled));
  assert.equal(recalled.items.length, 1);
  assert.ok(recalled.items[0].text.includes('对果子') && recalled.items[0].text.includes('果子说话很直接'));

  const revised = await h.call('perch_remember', { text: '熟了以后发现其实很细心', kind: 'revise', verdict: 'refined', refs: [made.eventId] });
  assert.equal(revised.ok, true, JSON.stringify(revised));
  // P3 现行性：refined 改口保留现行、用修订正文；旧原话仍在账本里可作历史回查。
  assert.equal(impressions(readEvents(h.file)).items.find((x) => x.id === made.eventId).status, 'stated');
  assert.ok(def.text(HER).includes('熟了以后发现其实很细心') && !def.text(HER).includes('果子说话很直接'), '改口后当前印象显示修订正文');
  const history = await h.call('perch_recall', { kind: 'impression' });
  assert.ok(history.items[0].text.includes('熟了以后发现其实很细心'), '回忆列出修订后的现行印象');

  const next = await h.call('perch_remember', { text: '熟了以后发现其实很细心', kind: 'impression', about: 'qq:1001', refs: ['ev-seed'] });
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.ok(def.text(HER).includes('熟了以后发现其实很细心') && !def.text(HER).includes('果子说话很直接'));
});
