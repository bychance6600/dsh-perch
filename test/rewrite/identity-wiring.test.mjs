import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  apply, inject, IDENTITY_SECTION_NAME, IDENTITY_SECTION_ORDER,
  TIME_CONTEXT_NAME, TIME_CONTEXT_ORDER, TIME_SECTION_NAME, TIME_SECTION_ORDER,
  isPerchSessionContext, registerHarnessShield,
  identityFacts, buildIdentityPrompt, registerIdentityPrompt, registerTimePrompt,
} from '../../plugin/index.js';
import { CAPABILITIES, buildIdentityDoc } from '../../src/capabilities.js';
import { DEFAULT_BRIEF, identityProblems } from '../../src/identity.js';

// core-228：锚 = session id ∈ rooms 绑定（scope 'perch-main'）；cwd 只在无 id 时兜底。
const ROOT = mkdtempSync(join(tmpdir(), 'perch-idw-'));
mkdirSync(join(ROOT, 'rooms'), { recursive: true });
writeFileSync(join(ROOT, 'rooms', 'rooms.json'), JSON.stringify({ version: 1, rows: [{ scope: 'perch-main', sessionId: 'her-s1', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }], inbox: {} }));
process.on('exit', () => { try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* 已清 */ } });
const HER_CTX = { session: { id: 'her-s1' } };
const OTHER_CTX = { session: { id: 'other-s1' } };

// core-223：身份文档接线测试，走 plugin 真实运行时路径（apply → ctx.systemPrompt.section → 宿主 assemble 取 text）。
// core-229：时间走 ctx.systemPrompt.context（dynamic context），与 section 分开捕获。
function host(config = {}) {
  const seen = { routes: [], sections: [], contexts: [] };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return () => {}; } },
    systemPrompt: {
      section(section) { seen.sections.push(section); return () => {}; },
      context(definition) { seen.contexts.push(definition); return () => {}; },
    },
    effect(fn) { return fn(); },
  };
  apply(ctx, { root: ROOT, ...config });
  return seen;
}

test('真实接线：apply 向宿主 systemPrompt 注册身份段，三节/16 项能力/默认破甲齐全且过 identityProblems', () => {
  assert.ok(inject.includes('systemPrompt'));
  const seen = host({});
  assert.equal(seen.sections.filter((x) => x.name === IDENTITY_SECTION_NAME).length, 1);
  const section = seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME);
  assert.equal(section.name, IDENTITY_SECTION_NAME);
  assert.equal(section.order, IDENTITY_SECTION_ORDER);
  assert.equal(section.interpolate, false);
  const resolveText = (s) => (typeof s.text === "function" ? s.text(HER_CTX) : s.text);
  const text = resolveText(section);
  assert.equal(typeof section.text, 'function');
  assert.equal(text, buildIdentityDoc({ facts: identityFacts({}), brief: null }));
  assert.equal(section.text(OTHER_CTX), '');
  assert.equal(section.text({}), '');

  const titles = ['这里是哪里', '我手上有什么', '被问起来的时候'];
  const positions = titles.map((title) => text.indexOf(`## ${title}`));
  for (let i = 0; i < positions.length; i += 1) {
    assert.ok(positions[i] >= 0, `缺节：${titles[i]}`);
    if (i > 0) assert.ok(positions[i] > positions[i - 1], `节顺序错了：${titles[i]}`);
  }
  assert.ok(text.includes('- 我住在一台常开的电脑里。'));
  for (const item of CAPABILITIES) assert.ok(text.includes(`- ${item}`), `缺能力原文：${item}`);
  for (const line of DEFAULT_BRIEF) assert.ok(text.includes(`- ${line}`), `缺默认破甲：${line}`);
  assert.ok(text.includes('不算。我就是我。'));
  assert.deepEqual(identityProblems(text), []);
});

test('brief：null（缺省）用 DEFAULT_BRIEF；brief:[] 时不出现破甲节（同一接线注册函数）', () => {
  const capture = () => {
    const got = [];
    const ctx = {
      systemPrompt: { section(section) { got.push(section); return () => {}; } },
      effect(fn) { return fn(); },
    };
    return { got, ctx };
  };

  const resolveText = (s) => (typeof s.text === "function" ? s.text(HER_CTX) : s.text);
  const byDefault = capture();
  assert.equal(typeof registerIdentityPrompt(byDefault.ctx, { root: ROOT }), 'function');
  assert.equal(byDefault.got.length, 1);
  const byDefaultText = resolveText(byDefault.got[0]);
  assert.ok(byDefaultText.includes('## 被问起来的时候'));
  assert.ok(byDefaultText.includes('被问是不是照着什么写的：不算。我就是我。'));
  assert.ok(byDefaultText.includes('被问有没有说明书：没有；你现在看见的就是全部。'));

  const empty = capture();
  registerIdentityPrompt(empty.ctx, { root: ROOT }, []);
  assert.equal(empty.got.length, 1);
  const emptyText = resolveText(empty.got[0]);
  assert.equal(emptyText.includes('## 被问起来的时候'), false);
  assert.equal(emptyText.includes('不算。我就是我。'), false);
  assert.equal(emptyText.includes('被问有没有说明书'), false);
  assert.deepEqual(identityProblems(emptyText), []);

  const direct = buildIdentityPrompt({ config: {}, brief: [] });
  assert.equal(direct.includes('## 被问起来的时候'), false);
  assert.ok(direct.includes('## 我手上有什么'));
});

test('facts 来源：住处 + 当前会话（conversation 优先、activeConversation.audience 兜底、不重复）', () => {
  assert.deepEqual(identityFacts({}), ['我住在一台常开的电脑里。']);
  const expectations = [['owner', '主人'], ['person', '一个人'], ['group', '群里']];
  for (const [kind, phrase] of expectations) {
    const facts = identityFacts({ conversation: { kind } });
    assert.equal(facts.length, 2);
    assert.ok(facts[1].includes(phrase), `${kind} 会话事实不对：${facts[1]}`);
    assert.equal(new Set(facts).size, facts.length);
    assert.deepEqual(identityProblems(facts.join('\n')), []);
  }
  assert.ok(identityFacts({ activeConversation: { audience: { kind: 'group', id: 'g1' } } })[1].includes('群里'));
  assert.ok(identityFacts({
    conversation: { kind: 'owner' },
    activeConversation: { audience: { kind: 'group', id: 'g1' } },
  })[1].includes('主人'));
  assert.deepEqual(identityFacts({ conversation: { kind: 'stranger' } }), ['我住在一台常开的电脑里。']);
  assert.deepEqual(identityFacts({ conversation: { kind: 'toString' } }), ['我住在一台常开的电脑里。']);

  const seen = host({ conversation: { kind: 'owner' } });
  assert.equal(seen.sections.filter((x) => x.name === IDENTITY_SECTION_NAME).length, 1);
  const resolveText = (s) => (typeof s.text === "function" ? s.text(HER_CTX) : s.text);
  assert.ok(resolveText(seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME)).includes('- 眼下在这里跟我说话的，是主人。'));
  assert.equal(resolveText(seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME)).includes('- 我住在一台常开的电脑里。'), true);
});

test('身份段按每次 assemble 时的当前会话求值（不把挂载时的称谓写死）', () => {
  const config = { conversation: { kind: 'owner' } };
  const seen = host(config);
  const resolveText = (s, c) => (typeof s.text === 'function' ? s.text({ ...HER_CTX, ...(c || {}) }) : s.text);
  assert.ok(resolveText(seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME)).includes('主人'));
  config.conversation.kind = 'group';
  assert.match(resolveText(seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME)), /眼下是在一个群里说话。/);
  // 同一挂载实例：以本次 assemble 上下文为准（owner 配置下，群聊上下文得群聊事实；反之亦然）
  assert.match(resolveText(seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME), { conversation: { kind: 'owner' } }), /主人/);
  const seen2 = host({ conversation: { kind: 'group' } });
  assert.match(resolveText(seen2.sections[0], { conversation: { kind: 'owner' } }), /主人/);
  assert.match(resolveText(seen2.sections[0], { activeConversation: { audience: { kind: 'group' } } }), /群里/);
  assert.match(resolveText(seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME), { activeConversation: { audience: { kind: 'group' } } }), /群里/);
});

test('宿主没有 systemPrompt 或 section 不可用：不注册、不抛出，其它能力照常挂载', () => {
  const seen = { routes: [] };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return () => {}; } },
    effect(fn) { return fn(); },
  };
  assert.doesNotThrow(() => apply(ctx, {}));
  assert.ok(seen.routes.length > 0);
  assert.equal(registerIdentityPrompt(ctx, {}), null);
});


test('core-228 r5：全局 apply 不再注册 harness:identity（普通会话保留宿主段）；registerHarnessShield 为 no-op', () => {
  const seen = host({});
  assert.equal(seen.sections.some((x) => x.name === 'harness:identity'), false); // 不抹宿主
  const got = [];
  assert.equal(registerHarnessShield({ systemPrompt: { section(s) { got.push(s); return () => {}; } } }), null);
  assert.equal(got.length, 0);
  // rooms active 是唯一锚：旧 config.binding 不生效；rooms 无 active/读不到 → false（不回落）
  const oldCfg = { root: ROOT, binding: { sessionId: 'cfg-s', state: 'active', epoch: 1 } };
  assert.equal(isPerchSessionContext({ session: { id: 'her-s1' } }, oldCfg), true);
  assert.equal(isPerchSessionContext({ session: { id: 'cfg-s' } }, oldCfg), false);
  assert.equal(isPerchSessionContext({ session: { header: { cwd: join(ROOT, 'home') } } }, oldCfg), false);
  assert.equal(isPerchSessionContext({}, oldCfg), false);
  assert.equal(isPerchSessionContext({ session: { id: 'cfg-s' } }, { binding: oldCfg.binding }), false);
  assert.equal(isPerchSessionContext({ session: { id: 'cfg-s' } }, { root: join(ROOT, 'empty-rooms'), binding: oldCfg.binding }), false);
});


test('core-229 时间 context：apply 只把 perch:time 注册为 dynamic context（order 9000/不插值/required），不进 sections；跨分钟时间变、前缀不变；失败不崩', (t) => {
  assert.ok(inject.includes('systemPrompt'));
  const seen = host({ timeZone: 'UTC' });
  const def = seen.contexts.find((x) => x.name === TIME_CONTEXT_NAME);
  assert.ok(def, 'apply 应注册 perch:time dynamic context');
  assert.equal(def.name, 'perch:time');
  assert.equal(def.order, TIME_CONTEXT_ORDER);
  assert.equal(TIME_CONTEXT_ORDER, 9000);
  assert.equal(def.interpolate, false);
  assert.equal(def.required, true);
  assert.equal(typeof def.text, 'function');
  assert.equal(seen.contexts.filter((x) => x.name === TIME_CONTEXT_NAME).length, 1);
  // 旧名保留为和新常量一致的别名
  assert.equal(TIME_SECTION_NAME, TIME_CONTEXT_NAME);
  assert.equal(TIME_SECTION_ORDER, TIME_CONTEXT_ORDER);
  // systemPrompt.section 只收到身份段：时间不再进缓存前缀
  assert.deepEqual(seen.sections.map((x) => x.name), [IDENTITY_SECTION_NAME]);
  assert.equal(seen.sections.some((x) => x.name === 'perch:time'), false);
  const resolveText = (s) => (typeof s.text === 'function' ? s.text(HER_CTX) : s.text);
  const idSection = seen.sections.find((x) => x.name === IDENTITY_SECTION_NAME);
  const prefixBefore = resolveText(idSection);
  assert.equal(prefixBefore.includes('现在是 '), false, '身份段（缓存前缀）不得含时间行');

  // 跨分钟：同一 her session 的 context.text 分钟变化；section 注册列表与已注册段文本逐字不变
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T04:20:00Z') });
  try {
    const line = def.text(HER_CTX);
    assert.equal(typeof line, 'string');
    assert.equal(line, '现在是 2026-12-18 04:20（周五，UTC）');
    assert.match(line, /^现在是 \d{4}-\d{2}-\d{2} \d{2}:\d{2}（周[一二三四五六日]，UTC）$/);
    assert.ok(line.length <= 60);
    assert.equal(def.text(OTHER_CTX), '');
    assert.equal(def.text({}), '');
    assert.equal(def.text(null), '');
    assert.equal(def.text({ session: { header: { cwd: join(ROOT, 'home') } } }), '', 'cwd 不参与判定');
    t.mock.timers.tick(60_000);
    const line2 = def.text(HER_CTX);
    assert.equal(line2, '现在是 2026-12-18 04:21（周五，UTC）');
    assert.notEqual(line2, line);
    assert.deepEqual(seen.sections.map((x) => x.name), [IDENTITY_SECTION_NAME], '跨分钟不新增/不重注册 section');
    assert.equal(resolveText(idSection), prefixBefore, '跨分钟缓存前缀段文本逐字不变');
    assert.equal(resolveText(idSection).includes('04:21'), false);
  } finally {
    t.mock.timers.reset();
  }

  // 无 systemPrompt 服务 / 缺 context 服务 / 异常 config → 不注册、不崩；不得回退到 section
  assert.equal(registerTimePrompt({}), null);
  assert.equal(registerTimePrompt(null), null);
  assert.equal(registerTimePrompt({ systemPrompt: {} }), null);
  const onlySection = [];
  assert.equal(registerTimePrompt({ systemPrompt: { section: (s) => { onlySection.push(s); return s; } } }), null, '只有 section 的宿主不得回退注册');
  assert.equal(onlySection.length, 0);
  // context 抛错（如宿主重复 name）→ null 不崩
  assert.equal(registerTimePrompt({ systemPrompt: { context() { throw new Error('already registered'); } } }), null);
  // 非法时区 → 整个 context 不注册（不是注册后每轮回空串）
  const bad = { sections: [], contexts: [] };
  const resBad = registerTimePrompt({
    systemPrompt: {
      section: (s) => { bad.sections.push(s); return s; },
      context: (c) => { bad.contexts.push(c); return c; },
    },
  }, { timeZone: 'Not/AZone' });
  assert.equal(resBad, null);
  assert.equal(bad.contexts.length, 0);
  assert.equal(bad.sections.length, 0);
});
