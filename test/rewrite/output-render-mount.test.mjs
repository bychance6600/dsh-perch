// harden-th（TH-259-02 / TH-259-03）：perch_recall 的 output.render 挂载点集成测试（真实 apply + tools.register 捕获），
// 以及同一挂载 config 下 execute 与 render 的 ACL 口径一致性。全部合成账本 / 假发送，不联网、不触模型、不写真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { PERCH_TOOLS } from '../../src/toolsurface.js';
import { openLedger } from '../../src/ledger.js';
import { queryPeriodFromConfig } from '../../src/queryperiod.js';

const off = () => {};
function mount(t, cfg = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-render-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledgerFile = join(dir, 'events.jsonl');
  const indexFile = join(dir, 'idem.jsonl');
  const registered = {};
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered[tool.name] = tool; return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { return fn(); },
  };
  const full = {
    ledgerFile, indexFile, workspaceRoot: dir, ownerId: '900000001',
    conversation: { kind: 'owner', id: null }, activeConversation: { audience: { kind: 'owner', id: null } },
    send: async () => ({ ok: true, confirmed: true }),
    ...cfg,
  };
  apply(ctx, full);
  return { dir, ledgerFile, indexFile, registered, cfg: full };
}
function seed(file) {
  const l = openLedger({ file });
  const base = { turn_id: 'turn-render', type: 'utterance', tags: [] };
  l.append({ ...base, id: 'ev-owner-secret', ts: '2026-12-20T08:00:00.000Z', body: '林檎的主人私房话：只给主人听', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  l.append({ ...base, id: 'ev-public', ts: '2026-12-20T08:01:00.000Z', body: '林檎在公开场合晒太阳', source: { kind: 'her', person_id: null }, audience: { kind: 'public', id: null } });
  l.append({ ...base, id: 'ev-owner-claim', ts: '2026-12-20T08:02:00.000Z', body: '林檎的事儿我一向记得牢', source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null } });
}

test('TH-259-02 output.render 挂载点集成：真实注册捕获；perch_recall 且 ok:true 且有非空字符串 query 才追加 queryperiod 第二段 text block；非 recall / ok!==true / 空或非字符串 query / 异常 args 一律只回第一段', async (t) => {
  const m = mount(t, { conversation: { kind: 'owner', id: null } });
  seed(m.ledgerFile);
  assert.deepEqual(Object.keys(m.registered).sort(), [...PERCH_TOOLS].sort(), '挂载注册的工具名与工具面一一对应');
  for (const name of PERCH_TOOLS) {
    const def = m.registered[name];
    assert.equal(typeof def.output?.render, 'function', `${name} 注册了 output.render`);
    assert.equal(def.output.schema.type, 'object', `${name} 的 output.schema 仍在`);
  }

  const recall = m.registered.perch_recall;
  const args = { query: '林檎', limit: 10 };
  const value = await recall.execute(args, { callId: 'r-1', agent: { id: 'her-render' } });
  assert.equal(value.ok, true);
  assert.ok(value.items.some((i) => i.id === 'ev-owner-secret') && value.items.some((i) => i.id === 'ev-public'), '真实召回命中合成事件');
  const snapshot = JSON.stringify(value);
  const blocks = recall.output.render(args, value);
  assert.ok(Array.isArray(blocks));
  assert.equal(blocks.length, 2, 'perch_recall + ok:true + 非空 query → 两段 text block');
  assert.deepEqual(blocks[0], { type: 'text', text: snapshot }, '第一段是原样 JSON.stringify(value)');
  assert.equal(blocks[1].type, 'text');
  assert.deepEqual(Object.keys(blocks[1]).sort(), ['text', 'type'], '第二段只有 text/type 两个键，不夹带别的 block 形状');
  const qp = queryPeriodFromConfig(m.cfg, '林檎');
  assert.equal(qp.ok, true);
  assert.equal(blocks[1].text, qp.text, '第二段内容就是 queryPeriodFromConfig 的只读汇总 text');
  assert.match(blocks[1].text, /^## 这一轮翻到的东西（「林檎」）/);
  assert.equal(blocks[1].text.includes(snapshot), false, '第二段不是第一段的复制');
  // 不污染 value/args：仍是原快照，items 仍是 recall 四键；反复 render 幂等。
  assert.equal(JSON.stringify(value), snapshot, 'render 不改 value');
  assert.equal(JSON.stringify(args), JSON.stringify({ query: '林檎', limit: 10 }), 'render 不改 args');
  for (const item of value.items) assert.deepEqual(Object.keys(item).sort(), ['citable', 'id', 'text', 'truncated']);
  assert.deepEqual(recall.output.render(args, value), blocks, '同样输入重复 render 结果一致');

  // 只有 perch_recall 追加：其余 10 个工具即使拿到 ok:true + query 也只回一段。
  for (const name of PERCH_TOOLS) {
    if (name === 'perch_recall') continue;
    const b = m.registered[name].output.render({ query: '林檎' }, { ok: true, ids: ['x'] });
    assert.equal(b.length, 1, `${name} 不追加第二段`);
    assert.deepEqual(b[0], { type: 'text', text: JSON.stringify({ ok: true, ids: ['x'] }) });
  }
  // value.ok !== true：不追加（无论 query 是否有效）。
  for (const badValue of [{ ok: false, why: 'bad-args' }, { ok: 'true', items: [] }, { items: [] }, null, undefined, 0, 'ok']) {
    const b = recall.output.render({ query: '林檎' }, badValue);
    assert.equal(b.length, 1, `value=${JSON.stringify(badValue)} 不追加`);
    assert.deepEqual(b[0], { type: 'text', text: JSON.stringify(badValue) });
  }
  // 空 / 非字符串 / 缺失 query：queryPeriod 判 bad-term 或取不到 term → 不追加。
  for (const badArgs of [{ query: '' }, { query: '   ' }, { query: null }, { query: 42 }, { query: ['林檎'] }, { query: { q: '林檎' } }, {}, null, undefined, '林檎', 7]) {
    const b = recall.output.render(badArgs, value);
    assert.equal(b.length, 1, `args=${JSON.stringify(badArgs)} 不追加`);
    assert.deepEqual(b[0], { type: 'text', text: snapshot });
  }
  // query getter 抛：render 自己的 try/catch 兜住，仍回第一段、不抛。
  const throwingArgs = { get query() { throw new Error('合成 getter 故障'); } };
  const b = recall.output.render(throwingArgs, value);
  assert.equal(b.length, 1);
  assert.deepEqual(b[0], { type: 'text', text: snapshot });
});

test('TH-259-03 同一挂载 config 下 execute 与 render 同口径：guest 视角挂载 → 第一段 items 与第二段 queryperiod 都只见 public；owner 视角才见 owner 私域（不存在 execute 按 guest 过滤而 render 按挂载期 owner 读盘的双口径）', async (t) => {
  const guest = mount(t, { conversation: { kind: 'owner', id: null }, viewer: 'guest' });
  seed(guest.ledgerFile);
  const gv = await guest.registered.perch_recall.execute({ query: '林檎' }, { callId: 'g-1', agent: { id: 'her-guest' } });
  assert.equal(gv.ok, true);
  assert.deepEqual(gv.items.map((i) => i.id), ['ev-public'], 'guest 挂载视角下 execute 只见 public');
  const gb = guest.registered.perch_recall.output.render({ query: '林檎' }, gv);
  assert.equal(gb.length, 2, 'guest 视角同样追加 queryperiod 附注');
  for (const leaked of ['主人私房话', '只给主人听', '我一向记得牢']) {
    assert.equal(gb[0].text.includes(leaked), false, `第一段不含 owner 私域：${leaked}`);
    assert.equal(gb[1].text.includes(leaked), false, `第二段（render 读盘）同样不含 owner 私域：${leaked}`);
  }
  assert.equal(gb[1].text.includes('林檎在公开场合晒太阳'), true, '第二段按 guest 的 public 白名单汇总到了公开原话');

  // 对照：同样合成账本，owner 视角挂载 → 两段都看得到 owner 事件（证明上面的「不含 owner」是 ACL 生效，不是附注没内容）。
  const owner = mount(t, { conversation: { kind: 'owner', id: null }, viewer: 'owner' });
  seed(owner.ledgerFile);
  const ov = await owner.registered.perch_recall.execute({ query: '林檎' }, { callId: 'o-1', agent: { id: 'her-owner' } });
  assert.equal(ov.ok, true);
  assert.ok(ov.items.some((i) => i.id === 'ev-owner-secret'), 'owner 视角 execute 可见 owner 事件');
  const ob = owner.registered.perch_recall.output.render({ query: '林檎' }, ov);
  assert.equal(ob.length, 2);
  assert.equal(ob[1].text.includes('主人私房话'), true, 'owner 视角 render 第二段可见 owner 原话');
});
