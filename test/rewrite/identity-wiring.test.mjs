import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  apply, inject, IDENTITY_SECTION_NAME, IDENTITY_SECTION_ORDER,
  TIME_SECTION_NAME, TIME_SECTION_ORDER, isPerchSessionContext,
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
function host(config = {}) {
  const seen = { routes: [], sections: [] };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return () => {}; } },
    systemPrompt: { section(section) { seen.sections.push(section); return () => {}; } },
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



test('方案B：只在她的会话里用同名空段覆盖 harness:identity，其他会话保留宿主原句', () => {
  const seen = host({});
  const h = seen.sections.find((x) => x.name === 'harness:identity');
  assert.ok(h);
  assert.equal(h.order, -1000);
  const textOf = (context) => (typeof h.text === 'function' ? h.text(context) : h.text);
  assert.equal(textOf({}), 'You are an AI agent powered by DeepSeek Harness.');
  assert.equal(textOf(HER_CTX), '');
  assert.equal(textOf(OTHER_CTX), 'You are an AI agent powered by DeepSeek Harness.');
  // 无 session id → 非她（fail-open）：cwd 再像她家也不认
  assert.equal(textOf({ session: { header: { cwd: join(ROOT, 'home') } } }), 'You are an AI agent powered by DeepSeek Harness.');
  assert.equal(textOf({ session: { header: { cwd: 'C:\\Users\\by_ch\\.dsh-perch\\home' } } }), 'You are an AI agent powered by DeepSeek Harness.');
  assert.equal(textOf({ session: { header: { cwd: 'D:\\perch' } } }), 'You are an AI agent powered by DeepSeek Harness.');
  // rooms active 是唯一锚：旧 config.binding 不生效；rooms 无 active/读不到 → false（不回落）
  const oldCfg = { root: ROOT, binding: { sessionId: 'cfg-s', state: 'active', epoch: 1 } };
  assert.equal(isPerchSessionContext({ session: { id: 'her-s1' } }, oldCfg), true);
  assert.equal(isPerchSessionContext({ session: { id: 'cfg-s' } }, oldCfg), false);
  assert.equal(isPerchSessionContext({ session: { header: { cwd: join(ROOT, 'home') } } }, oldCfg), false);
  assert.equal(isPerchSessionContext({}, oldCfg), false);
  assert.equal(isPerchSessionContext({ session: { id: 'cfg-s' } }, { binding: oldCfg.binding }), false);
  assert.equal(isPerchSessionContext({ session: { id: 'cfg-s' } }, { root: join(ROOT, 'empty-rooms'), binding: oldCfg.binding }), false);
  const hb = host({ binding: oldCfg.binding });
  const hbText = hb.sections.find((x) => x.name === 'harness:identity').text;
  assert.equal(hbText({ session: { id: 'her-s1' } }), '');
  assert.equal(hbText({ session: { id: 'cfg-s' } }), 'You are an AI agent powered by DeepSeek Harness.');
});


test('core-226 时间节：apply 注册 perch:time（order 101），config.timeZone 生效，失败不崩', () => {
  assert.ok(inject.includes('systemPrompt'));
  const seen = host({ timeZone: 'UTC' });
  const sec = seen.sections.find((x) => x.name === TIME_SECTION_NAME);
  assert.equal(sec.name, TIME_SECTION_NAME);
  assert.equal(sec.order, TIME_SECTION_ORDER);
  assert.equal(sec.interpolate, false);
  assert.equal(typeof sec.text, 'function');
  const line = sec.text(HER_CTX);
  assert.equal(sec.text(OTHER_CTX), '');
  assert.equal(sec.text({}), '');
  assert.equal(typeof line, 'string');
  assert.match(line, /^现在是 \d{4}-\d{2}-\d{2} \d{2}:\d{2}（周[一二三四五六日]，UTC）$/);
  assert.ok(line.length <= 60);
  // 无 systemPrompt 服务 / 异常 config → 不注册、不崩
  assert.equal(registerTimePrompt({}), null);
  assert.equal(registerTimePrompt(null), null);
  assert.equal(registerTimePrompt({ systemPrompt: {} }), null);
  // 非法时区 → 整个节不注册（不是注册后每轮回空串）
  const bad = [];
  const resBad = registerTimePrompt({ systemPrompt: { section: (s) => { bad.push(s); return s; } } }, { timeZone: 'Not/AZone' });
  assert.equal(resBad, null);
  assert.equal(bad.length, 0);
});
