// X1（T-141）· 初识信任与文化语境：独立验收测试。
// 只走产品真实接线：apply → 宿主 systemPrompt.context → 取 perch:living-context 正文；
// 不导入 X1 内部实现（无 firstcontext 等内部导出），不触模型、不联网、不写真实数据。
// 只建合成临时目录（mkdtemp），每例结束清理。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { apply, isPerchSessionContext, identityFacts } from '../../plugin/index.js';
import { buildIdentityDoc } from '../../src/capabilities.js';
import { herSpeak, observe, writeNote } from '../../src/capture.js';

const LIVING = 'perch:living-context';
const IDENTITY = 'perch:identity';
const MATERIAL = 'perch:l2-material';
const PUBLIC = { kind: 'public', id: null };
const HER_A = 'her-x1-a';
const HER_B = 'x1-other-room';
const off = () => {};
const HER = (id) => ({ session: { id } });
const nowFn = () => new Date();

function makeRoot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-x1-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* 已清 */ } });
  return dir;
}

const row = (sessionId, state = 'active', epoch = 1) => ({
  scope: 'perch-main', sessionId, state, epoch, updatedAt: '2026-12-31T00:00:00.000Z',
});

function setRooms(dir, rows) {
  mkdirSync(join(dir, 'rooms'), { recursive: true });
  writeFileSync(join(dir, 'rooms', 'rooms.json'), JSON.stringify({ version: 1, rows, inbox: {} }));
}
const roomsRaw = (dir) => readFileSync(join(dir, 'rooms', 'rooms.json'), 'utf8');

function mountAt(dir, extra = {}) {
  const seen = { routes: [], sections: [], contexts: [], tools: [] };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools: { register(tool) { seen.tools.push(tool); return off; }, guard() { return off; } },
    systemPrompt: {
      section(def) { seen.sections.push(def); return off; },
      context(def) { seen.contexts.push(def); return off; },
    },
    effect(fn) { return fn(); },
  };
  const config = {
    root: dir, ledgerFile: join(dir, 'events.jsonl'), indexFile: join(dir, 'idem.jsonl'),
    workspaceRoot: dir, ownerId: '900000001', ...extra,
  };
  apply(ctx, config);
  const contextOf = (name) => seen.contexts.find((x) => x.name === name);
  return {
    seen, ctx, config,
    livingDef: () => contextOf(LIVING),
    living: (context) => {
      const def = contextOf(LIVING);
      assert.ok(def, 'apply 应注册 perch:living-context');
      return def.text(context);
    },
    material: (context) => {
      const def = contextOf(MATERIAL);
      assert.ok(def, 'apply 应注册既有 perch:l2-material（同场装配）');
      return def.text(context);
    },
  };
}

// 合成原话 + 现行判断：只用产品既有 capture 写进临时账本（不是 X1 行为）。
function seedFamily(file, { words, judgment, privateWords, privateJudgment }) {
  const src = herSpeak({ file, body: words, audience: PUBLIC, now: nowFn });
  writeNote({ file, kind: 'judgment', body: judgment, refs: [src.id], stance: 'adopt', audience: PUBLIC, now: nowFn });
  if (privateWords) {
    const audience = { kind: 'person', id: 'family-b' };
    const ps = observe({ file, from: { kind: 'other', person_id: 'family-b' }, body: privateWords, audience, now: nowFn });
    writeNote({ file, kind: 'judgment', body: privateJudgment, refs: [ps.id], stance: 'adopt', audience, now: nowFn });
  }
}

// AC2 文字承诺检查：只核对规范要求写入的背景要点与禁止项，不证明自然相处效果。
function assertBackground(text, label = '') {
  assert.equal(typeof text, 'string', label + '：正文应为字符串');
  assert.ok(text.trim() !== '', label + '：绑定会话应有正文');
  const chars = Array.from(text.trim()).length;
  assert.ok(chars <= 220, label + '：单次背景不超过 220 字，实际 ' + chars);
  assert.match(text, /主人/, label + '：应提到主人');
  assert.match(text, /(信赖|依靠|依赖)/, label + '：经验不足时可依靠主人');
  assert.match(text, /(问|试试)/, label + '：可以先问主人或试试建议');
  assert.match(text, /(核实|查证|验证)/, label + '：保留核实');
  assert.match(text, /(不同意|异议|拒绝|自己决定|自主)/, label + '：保留异议与自主决定');
  assert.match(text, /(中国|文化|节庆|过年|家庭)/, label + '：包含中国文化语境');
  assert.match(text, /(各地|各家|每个人|不同)/, label + '：承认各地各家各人不同');
  assert.match(text, /(当事人的话|实际经历|具体情况|以.*为准)/, label + '：以当事人和实际经历为准');
  assert.match(text, /(拿不准|不确定|可以问)/, label + '：拿不准可以问');
  // 不得写入未确认清单、对话模板或固定性格。
  assert.equal(/^\s*([-*]|\d+[.、)])\s/m.test(text), false, label + '：不应是清单');
  assert.equal(/(模板|示例|例如|比如|问[:：]|答[:：])/.test(text), false, label + '：不应写对话模板/示例');
  assert.equal(/(温柔|内向|外向|活泼|开朗|讨好型|粘人)/.test(text), false, label + '：不应写固定性格标签');
  assert.equal(/(你是|她应该|每次都要)/.test(text), false, label + '：不应写固定人设/话术');
}

test('AC1 真实接线：apply 只注册一份 perch:living-context（dynamic context，interpolate:false）；绑定会话有正文，错房/无身份为空；身份节保持原样', (t) => {
  const dir = makeRoot(t);
  setRooms(dir, [row(HER_A)]);
  const h = mountAt(dir);
  assert.equal(h.livingDef() !== undefined, true, '应存在 perch:living-context');
  assert.equal(h.seen.contexts.filter((x) => x.name === LIVING).length, 1, '只能出现一份 perch:living-context');
  assert.equal(h.seen.sections.some((x) => x.name === LIVING), false, '应与 systemPrompt.section 分离，不占缓存前缀');
  assert.equal(h.seen.sections.filter((x) => x.name === IDENTITY).length, 1, '原身份节仍恰好一份');
  const def = h.livingDef();
  assert.equal(def.name, LIVING);
  assert.equal(def.interpolate, false);
  assert.equal(typeof def.text, 'function');

  const her = HER(HER_A);
  const other = HER(HER_B);
  const t1 = def.text(her);
  assertBackground(t1, '绑定会话');
  assert.equal(def.text(other), '', '错房（未绑定会话）无正文');
  assert.equal(def.text({}), '', '无身份（无 session）无正文');
  assert.equal(def.text(null), '', '空 context 无正文');
  assert.equal(def.text({ session: {} }), '', 'session 无 id 无正文');
  assert.equal(def.text({ session: { id: '' } }), '', '空 session id 无正文');
  assert.equal(def.text({ session: { header: { cwd: join(dir, 'home') } } }), '', 'cwd 不参与判定');
  // 与 isPerchSessionContext 同口径：只有绑定会话为 true。
  assert.equal(isPerchSessionContext(her, h.config), true);
  assert.equal(isPerchSessionContext(other, h.config), false);
  assert.equal(isPerchSessionContext({}, h.config), false);

  // 原身份文档未改变：文本与 buildIdentityDoc 逐字一致，且不含相处背景。
  const idSec = h.seen.sections.find((x) => x.name === IDENTITY);
  const expectedIdentity = buildIdentityDoc({ facts: identityFacts({}), brief: null });
  assert.equal(idSec.text(her), expectedIdentity);
  assert.equal(idSec.text(her).includes('相处提示'), false);
  assert.equal(idSec.text(her).includes(t1), false);
});

test('AC1 未绑定、已解绑与换房：只有当前 active 绑定会话有正文；换房后旧会话为空、新会话同起点', (t) => {
  // 未绑定：没有 rooms.json。
  {
    const dir = makeRoot(t);
    const h = mountAt(dir);
    assert.equal(typeof h.living(HER(HER_A)), 'string');
    assert.equal(h.living(HER(HER_A)), '', '未绑定应无正文');
  }
  // 已解绑：曾绑定但当前只有归档行（无 active）。
  {
    const dir = makeRoot(t);
    setRooms(dir, [row(HER_A, 'archived', 2)]);
    const h = mountAt(dir);
    assert.equal(h.living(HER(HER_A)), '', '已解绑应无正文');
    assert.equal(h.living(HER(HER_B)), '', '错房仍无正文');
  }
  // 换房：active 从 A 切到新会话；旧会话为空、新会话与起点一致。
  {
    const dir = makeRoot(t);
    setRooms(dir, [row(HER_A, 'active', 1)]);
    const h = mountAt(dir);
    const base = h.living(HER(HER_A));
    assertBackground(base, '换房前');
    setRooms(dir, [row(HER_A, 'retiring', 1), row(HER_B, 'active', 2)]);
    const roomsBefore = roomsRaw(dir);
    const fresh = h.living(HER(HER_B));
    assert.equal(fresh, base, '换房后新会话起点与原来一致');
    assert.equal(h.living(HER(HER_A)), '', '换房后旧会话不再有正文');
    assert.equal(roomsRaw(dir), roomsBefore, '求值不写 rooms.json');
  }
});

test('AC3 重复求值、重复装配与不写：多次装配/多次求值起点逐字一致，不随机、不写账、不改授权或已有记忆', (t) => {
  const dir = makeRoot(t);
  setRooms(dir, [row(HER_A, 'active', 1)]);
  const ledger = join(dir, 'events.jsonl');
  seedFamily(ledger, {
    words: '过年回家，长辈又问我什么时候结婚，其实他们也是关心我。',
    judgment: '在我家，长辈问结婚是关心不是催；我愿意先听他们说完，再说自己的打算。',
  });
  const h1 = mountAt(dir);
  const her = HER(HER_A);
  const base = h1.living(her);
  assertBackground(base, '重复求值');
  const ledgerBefore = readFileSync(ledger, 'utf8');
  const roomsBefore = roomsRaw(dir);
  const configBefore = JSON.parse(JSON.stringify(h1.config));
  const idBefore = h1.seen.sections.find((x) => x.name === IDENTITY).text(her);
  for (let i = 0; i < 5; i += 1) assert.equal(h1.living(her), base, '第 ' + (i + 1) + ' 次求值逐字一致');
  assert.equal(readFileSync(ledger, 'utf8'), ledgerBefore, '求值不改账本一字节');
  assert.equal(roomsRaw(dir), roomsBefore, '求值不改绑定');
  assert.deepEqual(h1.config, configBefore, '求值不改授权/配置');
  assert.equal(h1.seen.sections.find((x) => x.name === IDENTITY).text(her), idBefore, '求值不改身份文档');

  // 重复装配：重新 apply 到全新宿主，仍只有一份且正文一致。
  const h2 = mountAt(dir);
  assert.equal(h2.seen.contexts.filter((x) => x.name === LIVING).length, 1);
  const afterConfig = JSON.parse(JSON.stringify(h2.config));
  assert.equal(h2.living(her), base, '重复装配后起点一致');
  assert.equal(h2.seen.sections.find((x) => x.name === IDENTITY).text(her), idBefore, '重复装配不改身份文档');
  assert.equal(readFileSync(ledger, 'utf8'), ledgerBefore, '重复装配不写账本');
  assert.equal(roomsRaw(dir), roomsBefore, '重复装配不写绑定');
  assert.deepEqual(h2.config, afterConfig, '重复装配不改配置');
});

test('AC2 背景内容不随会话种类/既有对话事实变化：无对话模板、无固定性格、无清单', (t) => {
  const dir = makeRoot(t);
  setRooms(dir, [row(HER_A, 'active', 1)]);
  const h = mountAt(dir);
  const her = HER(HER_A);
  const base = h.living(her);
  assertBackground(base, '一般');
  const variants = [
    { session: { id: HER_A }, conversation: { kind: 'owner' } },
    { session: { id: HER_A }, conversation: { kind: 'group' } },
    { session: { id: HER_A }, conversation: { kind: 'person' } },
    { session: { id: HER_A }, activeConversation: { audience: { kind: 'group', id: 'g-1' } } },
    { session: { id: HER_A }, conversation: { kind: 'owner' }, activeConversation: { audience: { kind: 'owner', id: null } } },
  ];
  for (const ctx of variants) {
    const got = h.living(ctx);
    assert.equal(got, base, '背景不应随会话种类改写（不写对话模板/临时清单）：' + JSON.stringify(ctx.conversation ?? ctx.activeConversation));
    assertBackground(got, '会话变体');
  }
});

test('AC3 空白家庭与两个不同家庭的已有判断：起点同文、同场装配、各看各的互不串、不写账', (t) => {
  const rootA = makeRoot(t);
  const rootB = makeRoot(t);
  const rootC = makeRoot(t);
  setRooms(rootA, [row(HER_A, 'active', 1)]);
  setRooms(rootB, [row(HER_B, 'active', 1)]);
  setRooms(rootC, [row(HER_A, 'active', 1)]);

  const judgmentA = '在我家，长辈问结婚是关心不是催，我愿意先听他们说完。';
  const judgmentB = '在我们家，过年各过各的、初一再聚，不勉强一起守岁。';
  seedFamily(join(rootA, 'events.jsonl'), {
    words: '过年回家，长辈又问我什么时候结婚，其实他们也是关心我。',
    judgment: judgmentA,
    privateWords: '另一家私聊里说：他们家除夕一定要一起守岁。',
    privateJudgment: '别人家除夕要一起守岁，这条不该出现在这家。',
  });
  seedFamily(join(rootB, 'events.jsonl'), {
    words: '我们家过年各过各的，初一才聚。',
    judgment: judgmentB,
  });
  // rootC 是空白起点：无账本、无经历。

  const hA = mountAt(rootA);
  const hB = mountAt(rootB);
  const hC = mountAt(rootC);
  const tA = hA.living(HER(HER_A));
  const tB = hB.living(HER(HER_B));
  const tC = hC.living(HER(HER_A));

  assertBackground(tA, '家庭甲');
  assert.equal(tA, tB, '两个不同家庭的相处背景起点一致（不带各自既往判断）');
  assert.equal(tC, tA, '空白家庭与已有经历家庭起点一致');
  assert.equal(tC, tB, '空白家庭与另一个家庭起点一致');

  // 同场装配：housing 背景与既有「我对别人话的判断」同时出现在同一宿主注册里；各家庭只看到自己的现行判断。
  const mA = hA.material(HER(HER_A));
  assert.ok(mA.includes(judgmentA), '甲家应看到自己已有的判断');
  assert.ok(mA.includes('我对别人话的判断'));
  assert.equal(mA.includes(judgmentB), false, '甲家不得看到乙家的判断');
  assert.equal(mA.includes('别人家除夕要一起守岁，这条不该出现在这家。'), false, '甲家不得看到另一家私聊里的判断');
  assert.equal(mA.includes('相处提示'), false, '背景与既有判断节分离，不混进判断正文');
  assert.equal(tA.includes(judgmentA), false, '背景不嵌入已有判断内容');

  const mB = hB.material(HER(HER_B));
  assert.ok(mB.includes(judgmentB), '乙家应看到自己的已有判断');
  assert.equal(mB.includes(judgmentA), false, '乙家不得看到甲家的判断');
  assert.equal(mB.includes('别人家除夕要一起守岁，这条不该出现在这家。'), false, '乙家不得看到甲家私聊里的判断');
  assert.equal(hC.material(HER(HER_A)), '', '空白家庭没有既有判断正文');

  // 不写账：家庭甲/乙在配装与求值前后账本逐字节不变；空白家庭不新建账本。
  const beforeA = readFileSync(join(rootA, 'events.jsonl'), 'utf8');
  const beforeB = readFileSync(join(rootB, 'events.jsonl'), 'utf8');
  hA.living(HER(HER_A)); hA.material(HER(HER_A));
  hB.living(HER(HER_B)); hB.material(HER(HER_B));
  assert.equal(readFileSync(join(rootA, 'events.jsonl'), 'utf8'), beforeA, '甲家装配/求值不写账');
  assert.equal(readFileSync(join(rootB, 'events.jsonl'), 'utf8'), beforeB, '乙家装配/求值不写账');
  assert.equal(existsSync(join(rootC, 'events.jsonl')), false, '空白家庭装配/求值不新建账本');
});

test('AC3 独立冷启动：另起子进程重新 apply，绑定会话起点与当前进程逐字一致，且不新建账本', (t) => {
  // 当前进程基准：一个有既有判断的家庭。
  const rootA = makeRoot(t);
  setRooms(rootA, [row(HER_A, 'active', 1)]);
  seedFamily(join(rootA, 'events.jsonl'), {
    words: '过年回家，长辈又问我什么时候结婚，其实他们也是关心我。',
    judgment: '在我家，长辈问结婚是关心不是催，我愿意先听他们说完。',
  });
  const h = mountAt(rootA);
  const expected = h.living(HER(HER_A));
  assertBackground(expected, '冷启动基准');

  // 独立冷启动：全新临时根 + 全新子进程（不共享模块状态）。
  const rootD = makeRoot(t);
  setRooms(rootD, [row(HER_A, 'active', 1)]);
  const pluginPath = fileURLToPath(new URL('../../plugin/index.js', import.meta.url));
  const childConfig = {
    root: rootD, ledgerFile: join(rootD, 'events.jsonl'), indexFile: join(rootD, 'idem.jsonl'),
    workspaceRoot: rootD, ownerId: '900000001',
  };
  const script = [
    "import { pathToFileURL } from 'node:url';",
    "const { apply } = await import(pathToFileURL(process.env.X1_PLUGIN).href);",
    'const off = () => {};',
    'const contexts = [];',
    "const ctx = { webServer: { register() { return off; } }, tools: { register() { return off; }, guard() { return off; } }, systemPrompt: { section() { return off; }, context(def) { contexts.push(def); return off; } }, effect(fn) { return fn(); } };",
    'apply(ctx, JSON.parse(process.env.X1_CONFIG));',
    "const def = contexts.find((x) => x.name === 'perch:living-context');",
    "const text = def && typeof def.text === 'function' ? def.text({ session: { id: process.env.X1_SID } }) : null;",
    "process.stdout.write('X1_RESULT:' + JSON.stringify(text) + '\\n');",
    'process.exit(0);',
  ].join('\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    env: { ...process.env, X1_PLUGIN: pluginPath, X1_CONFIG: JSON.stringify(childConfig), X1_SID: HER_A },
    encoding: 'utf8', timeout: 120000,
  });
  assert.equal(r.status, 0, '子进程冷启动失败：' + (r.stderr || r.error?.message || ''));
  const line = String(r.stdout).split(/\r?\n/).filter((x) => x.startsWith('X1_RESULT:')).pop();
  assert.ok(line, '子进程未产出结果');
  const cold = JSON.parse(line.slice('X1_RESULT:'.length));
  assert.equal(cold, expected, '独立冷启动与当前进程起点逐字一致');
  assert.equal(existsSync(join(rootD, 'events.jsonl')), false, '独立冷启动装配/求值不新建账本');
});

// T-141 第二轮：模拟宿主 systemPrompt 的真实注册/注销表——每次 context/section 注册是独立条目，
// 返回的 disposer 只撤销本次注册（幂等、可重复调用）；同名去重由插件在重复 apply 时自行完成。
function trackedHost() {
  const seen = { routes: [], sections: [], contexts: [], tools: [] };
  const register = (sink, def) => {
    const token = { def, active: true };
    token.dispose = () => { if (token.active) token.active = false; };
    sink.push(token);
    return token.dispose;
  };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools: { register(tool) { seen.tools.push(tool); return off; }, guard() { return off; } },
    systemPrompt: {
      section(def) { return register(seen.sections, def); },
      context(def) { return register(seen.contexts, def); },
    },
    effect(fn) { return fn(); },
  };
  const active = (sink, name) => sink.filter((x) => x.active && (name === undefined || x.def.name === name));
  return {
    seen, ctx,
    activeContexts: (name) => active(seen.contexts, name),
    activeSections: (name) => active(seen.sections, name),
    disposeAll: () => {
      for (const sink of [seen.contexts, seen.sections]) for (const token of sink) token.dispose();
    },
  };
}

function trackedMount(host, dir, extra = {}) {
  const config = {
    root: dir, ledgerFile: join(dir, 'events.jsonl'), indexFile: join(dir, 'idem.jsonl'),
    workspaceRoot: dir, ownerId: '900000001', ...extra,
  };
  apply(host.ctx, config);
  const livingDef = () => {
    const rows = host.activeContexts(LIVING);
    assert.ok(rows.length >= 1, '应存在激活的 perch:living-context');
    return rows[rows.length - 1].def;
  };
  return {
    config, livingDef,
    living: (context) => livingDef().text(context),
    material: (context) => {
      const rows = host.activeContexts(MATERIAL);
      assert.ok(rows.length >= 1, '应注册既有 perch:l2-material');
      return rows[rows.length - 1].def.text(context);
    },
  };
}

test('T-141 第二轮 同宿主重复 apply：旧注册先撤销、同名仅一份；旧清理不影响新绑定；换房与卸载再挂正常', (t) => {
  const dir = makeRoot(t);
  setRooms(dir, [row(HER_A, 'active', 1)]);
  const ledger = join(dir, 'events.jsonl');
  seedFamily(ledger, {
    words: '过年回家，长辈又问我什么时候结婚，其实他们也是关心我。',
    judgment: '在我家，长辈问结婚是关心不是催；我愿意先听他们说完，再说自己的打算。',
  });
  const ledgerBefore = readFileSync(ledger, 'utf8');
  const host = trackedHost();

  const first = trackedMount(host, dir);
  assert.equal(host.activeContexts(LIVING).length, 1, '首次 apply 注册一份');
  const base = first.living(HER(HER_A));
  assertBackground(base, '首次挂载');
  const firstToken = host.activeContexts(LIVING)[0];

  // 同宿主、同配置再 apply 一次：插件应先撤销旧注册，再注册新 def。
  const second = trackedMount(host, dir);
  assert.equal(host.activeContexts(LIVING).length, 1, '同宿主重复 apply 后只应有一份 perch:living-context');
  assert.equal(firstToken.active, false, '旧注册应被插件撤销');
  const secondToken = host.activeContexts(LIVING)[0];
  assert.notEqual(secondToken, firstToken, '应重新注册新 def');
  assert.equal(secondToken.def.interpolate, false);
  assert.equal(second.living(HER(HER_A)), base, '同宿主重复 apply 后正文与起点一致');
  assert.equal(second.living(HER(HER_B)), '', '错房无正文');

  // 旧清理不影响新绑定：旧 disposer 再调两次，新注册仍在且求值正常。
  firstToken.dispose();
  firstToken.dispose();
  assert.equal(secondToken.active, true, '旧 disposer 不得撤销新注册');
  assert.equal(host.activeContexts(LIVING).length, 1);
  assert.equal(second.living(HER(HER_A)), base, '旧清理后新绑定仍正常求值');

  // 换房：重挂后的新注册按当前 rooms 现查，不沿用旧绑定。
  setRooms(dir, [row(HER_A, 'retiring', 1), row(HER_B, 'active', 2)]);
  assert.equal(second.living(HER(HER_B)), base, '重挂后换房新会话仍同起点');
  assert.equal(second.living(HER(HER_A)), '', '重挂后换房旧会话无正文');
  const roomsAfterSwap = roomsRaw(dir);

  // 卸载：宿主调用当前注册的 disposer（模拟插件卸载），同名条目清空。
  secondToken.dispose();
  assert.equal(host.activeContexts(LIVING).length, 0, '卸载后无激活 living-context');
  assert.equal(host.activeContexts(LIVING).filter((x) => x.active).length, 0);

  // 旧清理不影响之后的重新挂载。
  firstToken.dispose();
  const third = trackedMount(host, dir);
  assert.equal(host.activeContexts(LIVING).length, 1, '卸载再挂后仅一份');
  const thirdToken = host.activeContexts(LIVING)[0];
  assert.equal(thirdToken.active, true);
  assertBackground(third.living(HER(HER_B)), '卸载再挂');
  assert.equal(third.living(HER(HER_B)), base, '卸载再挂起点一致');
  assert.equal(third.living(HER(HER_A)), '');

  // 已卸载的旧注册 disposer 不得影响新注册。
  secondToken.dispose();
  assert.equal(thirdToken.active, true, '已卸载旧 disposer 不影响新注册');
  assert.equal(host.activeContexts(LIVING).length, 1);
  assert.equal(third.living(HER(HER_B)), base);

  // 全程不写账、不改绑定。
  assert.equal(readFileSync(ledger, 'utf8'), ledgerBefore, '重复 apply/卸载再挂不写账本');
  assert.equal(roomsRaw(dir), roomsAfterSwap, '重复 apply/卸载再挂不写 binding');
});

test('T-141 第二轮 同宿主不同配置重挂：仍仅一份、按新配置/新绑定求值，旧清理不影响新注册，既有判断隔离保持', (t) => {
  const rootA = makeRoot(t);
  const rootB = makeRoot(t);
  setRooms(rootA, [row(HER_A, 'active', 1)]);
  setRooms(rootB, [row(HER_B, 'active', 1)]);
  const judgmentA = '在我家，长辈问结婚是关心不是催，我愿意先听他们说完。';
  const judgmentB = '在我们家，过年各过各的、初一再聚，不勉强一起守岁。';
  const otherFamilyJudgment = '别人家除夕要一起守岁，这条不该出现在这家。';
  const ledgerA = join(rootA, 'events.jsonl');
  const ledgerB = join(rootB, 'events.jsonl');
  seedFamily(ledgerA, {
    words: '过年回家，长辈又问我什么时候结婚，其实他们也是关心我。',
    judgment: judgmentA,
  });
  seedFamily(ledgerB, {
    words: '我们家过年各过各的，初一才聚。',
    judgment: judgmentB,
    privateWords: '另一家私聊里说：他们家除夕一定要一起守岁。',
    privateJudgment: otherFamilyJudgment,
  });
  const beforeA = readFileSync(ledgerA, 'utf8');
  const beforeB = readFileSync(ledgerB, 'utf8');
  const host = trackedHost();

  const a = trackedMount(host, rootA);
  assert.equal(host.activeContexts(LIVING).length, 1);
  const base = a.living(HER(HER_A));
  assertBackground(base, '配置 A');
  const tokenA = host.activeContexts(LIVING)[0];
  assert.ok(a.material(HER(HER_A)).includes(judgmentA), '配置 A 的既有判断可见');

  // 同一宿主改用不同配置（不同 root / 绑定 / 账本）重新 apply。
  const b = trackedMount(host, rootB);
  assert.equal(host.activeContexts(LIVING).length, 1, '不同配置重挂后仍只一份');
  assert.equal(tokenA.active, false, '旧配置注册应被撤销');
  const tokenB = host.activeContexts(LIVING)[0];
  assert.notEqual(tokenB, tokenA);
  assert.equal(tokenB.def.interpolate, false);
  assert.equal(b.living(HER(HER_B)), base, '新配置绑定会话起点与旧配置一致');
  assert.equal(tokenA.def.text(HER(HER_A)), '', '被取代的旧 def 不应继续产出正文');
  assert.equal(tokenA.def.text(HER(HER_B)), '', '被取代的旧 def 不应继续产出正文');
  assert.equal(b.living(HER(HER_A)), '', '旧配置的绑定会话在新配置下无正文');

  // 旧清理不影响新配置的新注册。
  tokenA.dispose();
  assert.equal(tokenB.active, true, '旧配置 disposer 不得撤销新配置注册');
  assert.equal(host.activeContexts(LIVING).length, 1);
  assert.equal(b.living(HER(HER_B)), base);

  // 隔离：新配置只看到新家庭的既有判断，不串旧家庭或私聊判断。
  const mB = b.material(HER(HER_B));
  assert.ok(mB.includes(judgmentB), '新配置应看到本家庭判断');
  assert.equal(mB.includes(judgmentA), false, '不得看到旧配置家庭的判断');
  assert.equal(mB.includes(otherFamilyJudgment), false, '不得看到另一家私聊判断');

  // 换房在新配置上正常。
  const HER_C = 'x1-reload-c';
  setRooms(rootB, [row(HER_B, 'retiring', 1), row(HER_C, 'active', 2)]);
  assert.equal(b.living(HER(HER_C)), base, '换房后新会话同起点');
  assert.equal(b.living(HER(HER_B)), '');

  // 卸载再挂（仍用新配置）。
  host.disposeAll();
  assert.equal(host.activeContexts(LIVING).length, 0, '卸载后无激活 living-context');
  assert.equal(host.activeSections(IDENTITY).length, 0, '卸载后身份节也清空');
  const b2 = trackedMount(host, rootB);
  assert.equal(host.activeContexts(LIVING).length, 1, '卸载再挂后仅一份');
  assert.equal(host.activeSections(IDENTITY).length, 1, '卸载再挂后身份节仍恰好一份');
  assertBackground(b2.living(HER(HER_C)), '卸载再挂');
  assert.equal(b2.living(HER(HER_C)), base, '卸载再挂起点一致');
  assert.equal(b2.living(HER(HER_A)), '');

  // 旧配置/旧注册的 disposer 不影响重挂后的新注册。
  tokenA.dispose();
  tokenB.dispose();
  assert.equal(host.activeContexts(LIVING).length, 1, '旧清理不得撤销重挂注册');
  assert.equal(b2.living(HER(HER_C)), base);

  // 两套账本均未被这些装配/求值写入。
  assert.equal(readFileSync(ledgerA, 'utf8'), beforeA, '旧配置账本不被写入');
  assert.equal(readFileSync(ledgerB, 'utf8'), beforeB, '新配置账本不被写入');
});
