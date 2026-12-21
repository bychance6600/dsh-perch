// 名字机制回归：主人侧命名/爱称证据、她的回应、旧账 named 兼容、工具读写与 owner-only 旧版参考。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseOwnerNaming, deriveNameState, nameEvidenceIds, NAME_RESPONSE_KINDS, cleanName } from '../../src/names.js';
import { observe } from '../../src/capture.js';
import { perchRemember, perchRecall } from '../../src/toolnotes.js';
import { readEvents } from '../../src/snapshot.js';
import { convertOldEvent } from '../../src/migrator.js';
import { buildLegacyView, legacyViewItems, writeLegacyView, LEGACY_VIEW_WARNING } from '../../src/legacyview.js';

const TS = '2026-12-21T02:00:00.000Z';
const NOW = () => new Date(TS);
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-names-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const ev = (id, type, body, source, audience, extra = {}) => ({
  seq: 1, id, turn_id: 't', type, action: type === 'see' ? 'see' : 'think', ts: TS, recorded_at: TS,
  body, refs: [], tags: [], fidelity: 'original', source, audience, inferred: false, taint: null, taint_refs: [],
  ...extra,
});
const ownerSee = (id, body, extra = {}) => ev(id, 'see', body, { kind: 'owner', person_id: null }, { kind: 'owner', id: null }, extra);
const herSay = (id, body, extra = {}) => ev(id, 'utterance', body, { kind: 'her', person_id: null }, { kind: 'owner', id: null }, { action: 'say', ...extra });

test('parseOwnerNaming：严格整句认命名和爱称，不抓普通话', () => {
  assert.deepEqual(parseOwnerNaming('你就叫阿星'), [{ kind: 'name', name: '阿星', via: '你就叫阿星' }]);
  assert.deepEqual(parseOwnerNaming('你以后就叫阿星吧'), [{ kind: 'name', name: '阿星', via: '你以后就叫阿星吧' }]);
  assert.deepEqual(parseOwnerNaming('阿星是你的名字'), [{ kind: 'name', name: '阿星', via: '阿星是你的名字' }]);
  assert.deepEqual(parseOwnerNaming('星儿是爱称'), [{ kind: 'alias', name: '星儿', via: '星儿是爱称' }]);
  assert.deepEqual(parseOwnerNaming('以后我叫你星儿'), [{ kind: 'alias', name: '星儿', via: '以后我叫你星儿' }]);
  assert.deepEqual(parseOwnerNaming('我刚才说「你就叫阿星」是想试试'), []);
  assert.deepEqual(parseOwnerNaming('今天天气真好 你就走吧'), []);
  for (const s of ['你就叫名字', '你就叫什么', '你就叫我', '你就叫走吧', '这不是你的名字', '']) assert.deepEqual(parseOwnerNaming(s), [], s);
  assert.equal(cleanName('阿星。'), '阿星');
  assert.equal(NAME_RESPONSE_KINDS.length, 3);
});

test('deriveNameState：主人命名/爱称/叫法证据、她的回应、拒绝与换名；不从她自己的话里抓名字', () => {
  const e1 = ownerSee('o1', '你就叫阿星');
  const e2 = ownerSee('o2', '星儿是爱称');
  const e3 = ownerSee('o3', '星儿过来看看');
  const her1 = herSay('h1', '你就叫小月');
  const her2 = herSay('h2', '我叫小月');
  const before = deriveNameState([her1, her2]);
  assert.equal(before.names.length, 0, '她自己的句子不算命名证据');
  assert.equal(before.currentName, null);
  const st = deriveNameState([e1, her1, e2, e3, her2]);
  assert.equal(st.currentName, '阿星');
  assert.deepEqual(st.currentAliases, ['星儿']);
  const name = st.names.find((n) => n.kind === 'name' && n.name === '阿星');
  assert.equal(name.givenBy, 'owner');
  assert.equal(name.status, 'given');
  assert.equal(name.evidence.length, 1);
  const alias = st.names.find((n) => n.kind === 'alias' && n.name === '星儿');
  assert.equal(alias.evidence.length, 2, '定义那句 + 后来叫到那句都算证据');
  assert.equal(nameEvidenceIds([e1, e2, e3, her1]).has('o3'), true);
  assert.equal(nameEvidenceIds([e1, e2, e3, her1]).has('h1'), false, '她自己的话不能当命名证据');
  // 接受 / 拒绝 / 换名
  const acc = herSay('r1', '好，我叫阿星', { refs: ['o1'], tags: ['name-accept'] });
  assert.equal(deriveNameState([e1, acc]).names[0].status, 'accepted');
  const rej = herSay('r2', '我不想叫这个', { refs: ['o1'], tags: ['name-reject'] });
  assert.equal(deriveNameState([e1, rej]).names[0].status, 'rejected');
  assert.equal(deriveNameState([e1, rej]).currentName, null, '被拒绝的名字不算现在名字');
  const chg = herSay('r3', '想换个名字', { refs: ['o1'], tags: ['name-change'] });
  assert.equal(deriveNameState([e1, chg]).names[0].status, 'change-requested');
  const noRef = herSay('r4', '好', { refs: [], tags: ['name-accept'] });
  assert.equal(deriveNameState([e1, noRef]).names[0].status, 'given', '没指回证据的回应不算');
  const later = ownerSee('o4', '从今天起你就叫阿月');
  assert.equal(deriveNameState([e1, later]).currentName, '阿月', '后来的命名成为现在的名字');
  assert.equal(deriveNameState([]).current, null);
  assert.equal(deriveNameState(null).names.length, 0);
});

test('旧账 named 兼容：raw named 与迁移事件都进 legacyNames，标旧账来源，不顶替主人新命名', () => {
  const raw = { id: 'n0', ts: TS, type: 'named', text: '旧名', named: { name: '旧名', source: 'owner', via: '你就叫旧名' }, seq: 1 };
  const raw2 = { id: 'n0b', ts: TS, type: 'named', text: '平铺旧名', name: '平铺旧名', source: 'self', seq: 2 };
  const st0 = deriveNameState([raw, raw2]);
  assert.deepEqual(st0.legacyNames.map((x) => x.name).sort(), ['平铺旧名', '旧名'].sort());
  assert.equal(st0.names.every((n) => n.givenBy === 'legacy' && n.legacy === true), true);
  assert.equal(st0.currentName, '平铺旧名');
  const conv = { ...convertOldEvent({ ...raw, visibility: 'owner' }, { at: TS }).event, seq: 1 };
  const conv2 = { ...convertOldEvent({ ...raw2, visibility: 'owner' }, { at: TS }).event, seq: 2 };
  const st1 = deriveNameState([conv2, conv, { ...ownerSee('o1', '你就叫新星'), seq: 3 }]);
  assert.deepEqual(st1.legacyNames.map((x) => x.name).sort(), ['平铺旧名', '旧名'].sort());
  assert.equal(st1.currentName, '新星', '主人新给的名字排在旧记录之后');
  assert.equal(st1.names.find((n) => n.name === '旧名').legacy, true);
  assert.equal(nameEvidenceIds([conv, conv2]).has('n0'), true, '旧记录本身也能作为回应证据');
});

test('工具：perch_remember 名字回应写账并需指回主人证据；perch_recall kind=names 只读；kind=legacy 仅主人可见', (t) => {
  const dir = tmp(t), file = path.join(dir, 'events.jsonl');
  const deps = (extra = {}) => ({ file, now: NOW, reader: { viewer: 'owner', instanceId: 'o1' }, ...extra });
  const see = observe({ file, from: { kind: 'owner', person_id: null }, body: '你就叫阿星', audience: { kind: 'owner', id: null }, now: NOW });
  const alias = observe({ file, from: { kind: 'owner', person_id: null }, body: '星儿是爱称', audience: { kind: 'owner', id: null }, now: NOW });
  const herTalk = observe({ file, from: { kind: 'world', person_id: null }, body: '你就叫小月', audience: { kind: 'owner', id: null }, now: NOW });
  // 未带证据或指向非主人命名 → 拒
  assert.equal(perchRemember({ kind: 'name-accept', text: '好', refs: [] }, deps({ toolUseId: 'n0' })).ok, false);
  assert.equal(perchRemember({ kind: 'name-accept', text: '好', refs: [herTalk.id] }, deps({ toolUseId: 'n1' })).why, 'bad-refs');
  // 接受名字
  const r1 = perchRemember({ kind: 'name-accept', text: '好，我叫阿星', refs: [see.id] }, deps({ toolUseId: 'n2' }));
  assert.deepEqual(r1, { ok: true, written: true, eventId: 'n2:result' });
  const evs = readEvents(file);
  const acc = evs.find((e) => e.id === 'n2:result');
  assert.equal(acc.type, 'utterance'); assert.equal(acc.action, 'say'); assert.equal(acc.source.kind, 'her');
  assert.ok(acc.tags.includes('name-accept') && acc.tags.includes('old-account') === false);
  assert.deepEqual(acc.refs, [see.id]);
  const rec = perchRecall({ kind: 'names' }, deps());
  assert.equal(rec.ok, true);
  assert.equal(rec.items.some((x) => x.text.includes('阿星') && x.text.includes('accepted')), true);
  assert.equal(rec.items.some((x) => x.text.includes('星儿')), true);
  assert.equal(rec.items.every((x) => x.citable === false), true);
  // 要求换名
  const r2 = perchRemember({ kind: 'name-change', text: '想换一个', refs: [see.id] }, deps({ toolUseId: 'n3' }));
  assert.equal(r2.ok, true);
  assert.equal(perchRecall({ kind: 'names' }, deps()).items.some((x) => x.text.includes('change-requested')), true);
  // 旧版参考：没文件 → 空；写了文件 owner 可见、guest 空；citable:false 且带警示与原话
  assert.deepEqual(perchRecall({ kind: 'legacy' }, deps()), { ok: true, items: [] });
  const view = buildLegacyView({
    snapshot: { model: { name: 'WRONG_SNAPSHOT_NAME', beliefs: [{ id: 'b1', text: '旧看法', refs: ['o1'] }] } },
    oldEvents: [{ id: 'o1', ts: TS, type: 'heard', text: '原话在这里' }],
    now: NOW,
  });
  assert.equal(JSON.stringify(view).includes('WRONG_SNAPSHOT_NAME'), false);
  const w = writeLegacyView({ root: dir, view, now: NOW });
  assert.equal(w.ok, true);
  const legacyFile = w.file;
  const lo = perchRecall({ kind: 'legacy' }, deps({ legacyViewFile: legacyFile }));
  assert.equal(lo.ok, true);
  assert.ok(lo.items.length >= 1);
  assert.ok(lo.items[0].text.includes('旧版整理，可能不准'));
  assert.ok(lo.items[0].text.includes('旧看法'));
  assert.ok(lo.items.some((x) => x.text.includes('原话在这里')));
  assert.equal(lo.items.every((x) => x.citable === false), true);
  const lg = perchRecall({ kind: 'legacy' }, deps({ legacyViewFile: legacyFile, reader: { viewer: 'guest', instanceId: 'g1' } }));
  assert.deepEqual(lg, { ok: true, items: [] }, 'guest 看不到旧版参考');
  assert.ok(legacyViewItems({ ...view, warning: LEGACY_VIEW_WARNING }, { limit: 1 }).length === 1);
});

test('names 模块是纯函数：不改入参、坏输入不抛', () => {
  const arr = [ownerSee('o1', '你就叫阿星')];
  const snap = JSON.stringify(arr);
  deriveNameState(arr);
  nameEvidenceIds(arr);
  assert.equal(JSON.stringify(arr), snap);
  assert.deepEqual(deriveNameState('bad'), { names: [], currentName: null, currentAliases: [], legacyNames: [], current: null });
  assert.equal(nameEvidenceIds(null).size, 0);
  assert.deepEqual(parseOwnerNaming(123), []);
  assert.equal(cleanName(null), null);
});
