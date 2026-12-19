// core-229 · perch:time 从 systemPrompt 缓存段挪到 dynamic context（ctx.systemPrompt.context）专项回归。
// 覆盖：只调 context 不调 section；同一 her 会话跨分钟分钟变化；已注册段文本逐字不变；非她空串；坏时区/缺服务返回 null；求值不写盘。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  registerTimePrompt, registerIdentityPrompt,
  TIME_CONTEXT_NAME, TIME_CONTEXT_ORDER, TIME_SECTION_NAME, TIME_SECTION_ORDER,
  IDENTITY_SECTION_NAME,
} from '../../plugin/index.js';

const ROOT = mkdtempSync(join(tmpdir(), 'perch-tn229-'));
mkdirSync(join(ROOT, 'rooms'), { recursive: true });
writeFileSync(join(ROOT, 'rooms', 'rooms.json'), JSON.stringify({ version: 1, rows: [{ scope: 'perch-main', sessionId: 'her-229', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }], inbox: {} }));
process.on('exit', () => { try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* 已清 */ } });

const HER_ID = 'her-229';
const HER = { session: { id: HER_ID } };
const OTHER = { session: { id: 'other-229' } };
const TIME_RE = /^现在是 \d{4}-\d{2}-\d{2} \d{2}:\d{2}（周[一二三四五六日]，UTC）$/;

// 同时捕获 section 与 context 两组注册的 mock systemPrompt（形状对齐 DSH SystemPrompt：两方法各自返回 disposer）。
function mockSp() {
  const calls = { section: [], context: [] };
  const sp = {
    section(def) { calls.section.push(def); return () => {}; },
    context(def) { calls.context.push(def); return () => {}; },
  };
  return { sp, calls };
}

test('core-229 ①：registerTimePrompt 只注册 dynamic context（perch:time / 9000 / 不插值 / required），不触碰 section', () => {
  const { sp, calls } = mockSp();
  const dispose = registerTimePrompt({ systemPrompt: sp }, { root: ROOT, timeZone: 'UTC' });
  assert.equal(typeof dispose, 'function', '返回宿主 disposer');
  assert.equal(calls.context.length, 1);
  assert.equal(calls.section.length, 0, '绝不能同时或回退注册成 section');
  const def = calls.context[0];
  assert.equal(def.name, TIME_CONTEXT_NAME);
  assert.equal(def.name, 'perch:time');
  assert.equal(def.order, TIME_CONTEXT_ORDER);
  assert.equal(def.order, 9000);
  assert.equal(def.interpolate, false);
  assert.equal(def.required, true);
  assert.equal(typeof def.text, 'function');
  // 旧导出名保留为别名，值与新常量一致（不再是 101）
  assert.equal(TIME_SECTION_NAME, TIME_CONTEXT_NAME);
  assert.equal(TIME_SECTION_ORDER, TIME_CONTEXT_ORDER);
  assert.notEqual(TIME_CONTEXT_ORDER, 101);
  assert.doesNotThrow(() => dispose());
});

test('core-229 ②：同一 her 会话 04:20 → 04:21 UTC，时间行分钟变化且格式/精度保持', (t) => {
  const { sp, calls } = mockSp();
  registerTimePrompt({ systemPrompt: sp }, { root: ROOT, timeZone: 'UTC' });
  const def = calls.context[0];
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T04:20:00Z') });
  try {
    const a = def.text(HER);
    assert.equal(a, '现在是 2026-12-18 04:20（周五，UTC）');
    assert.match(a, TIME_RE);
    t.mock.timers.tick(59_000); // 04:20:59 —— 同一分钟，行不变（分钟精度）
    assert.equal(def.text(HER), a);
    t.mock.timers.tick(1_000); // 04:21:00 —— 跨分钟
    const b = def.text(HER);
    assert.equal(b, '现在是 2026-12-18 04:21（周五，UTC）');
    assert.match(b, TIME_RE);
    assert.notEqual(a, b);
    assert.ok(b.length <= 60);
    // 每次求值按当下算：不缓存旧分钟；也不需要重新注册
    assert.equal(calls.context.length, 1);
    assert.equal(calls.section.length, 0);
    // 跨日也稳（依旧分钟精度 UTC）
    t.mock.timers.setTime(Date.parse('2026-12-19T00:05:00Z'));
    const c = def.text(HER);
    assert.equal(c, '现在是 2026-12-19 00:05（周六，UTC）');
    assert.match(c, TIME_RE);
  } finally {
    t.mock.timers.reset();
  }
});

test('core-229 ③：跨分钟 systemPrompt 已注册段（身份段）文本逐字不变，时间只出现在 dynamic context', (t) => {
  const { sp, calls } = mockSp();
  registerIdentityPrompt({ systemPrompt: sp }, { root: ROOT });
  registerTimePrompt({ systemPrompt: sp }, { root: ROOT, timeZone: 'UTC' });
  assert.equal(calls.section.length, 1);
  assert.equal(calls.section[0].name, IDENTITY_SECTION_NAME);
  assert.equal(calls.section.some((x) => x.name === TIME_CONTEXT_NAME), false, '时间不得出现在 section 注册里');
  assert.equal(calls.context.length, 1);
  assert.equal(calls.context[0].name, TIME_CONTEXT_NAME);
  const sectionDef = calls.section[0];
  const ctxDef = calls.context[0];
  const textFn = sectionDef.text;
  // 宿主 assembled section 的 text 求值（与 DSH assemble 同样的调用：typeof text === 'function' ? text(context) : text）
  const renderSections = () => calls.section.map((s) => (typeof s.text === 'function' ? s.text(HER) : s.text)).join('\n\n');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T04:20:00Z') });
  try {
    const prefix1 = renderSections();
    const ctx1 = ctxDef.text(HER);
    assert.ok(prefix1.length > 0);
    assert.equal(prefix1.includes('现在是 '), false, '缓存前缀里没有时间行');
    assert.equal(prefix1.includes(ctx1), false);
    const lines = new Set([ctx1]);
    for (const expected of ['现在是 2026-12-18 04:21（周五，UTC）', '现在是 2026-12-18 04:22（周五，UTC）', '现在是 2026-12-18 04:23（周五，UTC）']) {
      t.mock.timers.tick(60_000);
      assert.equal(renderSections(), prefix1, '跨分钟：已注册段文本逐字不变（前缀稳定）');
      assert.equal(sectionDef.text, textFn, 'section 定义对象未被替换/重注册');
      assert.equal(calls.section.length, 1);
      assert.equal(calls.context.length, 1);
      const line = ctxDef.text(HER);
      assert.equal(line, expected);
      assert.match(line, TIME_RE);
      lines.add(line);
    }
    assert.equal(lines.size, 4, 'dynamic context 四个分钟四个值');
    assert.equal(renderSections(), prefix1, '多轮之后前缀仍逐字相同');
  } finally {
    t.mock.timers.reset();
  }
});

test('core-229 ④：非她 / 无 session id / 仅 cwd / rooms 无绑定 → 空串（不泄露给她人）', (t) => {
  const { sp, calls } = mockSp();
  registerTimePrompt({ systemPrompt: sp }, { root: ROOT, timeZone: 'UTC' });
  const def = calls.context[0];
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T04:20:00Z') });
  try {
    assert.equal(def.text(OTHER), '');
    assert.equal(def.text({ session: { id: '' } }), '');
    assert.equal(def.text({ session: { id: '   ' } }), '');
    assert.equal(def.text({ session: { header: { cwd: join(ROOT, 'home') } } }), '', '无 id 时 cwd 不兜底');
    assert.equal(def.text({ session: { id: 'x', header: { cwd: join(ROOT, 'home') } } }), '', 'cwd 不参与判定');
    assert.equal(def.text({}), '');
    assert.equal(def.text(null), '');
    assert.equal(def.text(undefined), '');
    assert.equal(def.text(HER), '现在是 2026-12-18 04:20（周五，UTC）', '同实例对她的会话照常给时间');
    // 旧 config.binding 不生效、rooms 无 active → 即使 id 相同也是空串
    const empty = mockSp();
    registerTimePrompt({ systemPrompt: empty.sp }, { root: join(ROOT, 'no-rooms'), binding: { sessionId: HER_ID, state: 'active', epoch: 1 }, timeZone: 'UTC' });
    assert.equal(empty.calls.context[0].text(HER), '');
  } finally {
    t.mock.timers.reset();
  }
});

test('core-229 ⑤：坏时区 / 缺 context 服务 / 宿主抛错 / 缺 config → 返回 null 不崩，不回退 section', () => {
  // 缺服务 / 缺 ctx / 异常 config
  assert.equal(registerTimePrompt({}), null);
  assert.equal(registerTimePrompt(null), null);
  assert.equal(registerTimePrompt(undefined), null);
  assert.equal(registerTimePrompt({ systemPrompt: {} }), null);
  assert.equal(registerTimePrompt({ systemPrompt: { context: 'not-a-function', section() { throw new Error('不得回退到 section'); } } }, { timeZone: 'UTC' }), null);
  // 只有 section 的宿主（旧形态）：不得回退注册
  const secOnly = [];
  assert.equal(registerTimePrompt({ systemPrompt: { section: (s) => { secOnly.push(s); return () => {}; } } }, { root: ROOT, timeZone: 'UTC' }), null);
  assert.equal(secOnly.length, 0);
  // 非法时区 → 整个 context 不注册（不是注册后每轮回空串），也不碰 section
  const bad = mockSp();
  assert.equal(registerTimePrompt({ systemPrompt: bad.sp }, { root: ROOT, timeZone: 'Not/AZone' }), null);
  assert.equal(bad.calls.context.length, 0);
  assert.equal(bad.calls.section.length, 0);
  // 宿主 context 抛错（如重复 name）→ 吞掉返回 null，不崩
  const thrown = [];
  assert.equal(registerTimePrompt({ systemPrompt: { context(def) { thrown.push(def); throw new Error('prompt context "perch:time" is already registered'); }, section() { throw new Error('不得回退'); } } }, { timeZone: 'UTC' }), null);
  assert.equal(thrown.length, 1);
  // ctx.systemPrompt getter 抛 → null
  assert.equal(registerTimePrompt({ get systemPrompt() { throw new Error('bad host'); } }, { timeZone: 'UTC' }), null);
  // 坏 config（timeZone getter 抛）→ 时区走兜底（系统本地），不崩
  const evil = { get timeZone() { throw new Error('bad config'); } };
  const m1 = mockSp();
  assert.equal(typeof registerTimePrompt({ systemPrompt: m1.sp }, evil), 'function');
  assert.equal(m1.calls.context.length, 1);
  assert.equal(m1.calls.section.length, 0);
  // 缺省 timeZone（不传）→ 正常注册，text 仍给本地时区的分钟行
  const m2 = mockSp();
  assert.equal(typeof registerTimePrompt({ systemPrompt: m2.sp }, { root: ROOT }), 'function');
  const line = m2.calls.context[0].text(HER);
  assert.match(line, /^现在是 \d{4}-\d{2}-\d{2} \d{2}:\d{2}（周[一二三四五六日]，[^）]+）$/);
  // 合法时区（含非 UTC）照常注册
  const m3 = mockSp();
  assert.equal(typeof registerTimePrompt({ systemPrompt: m3.sp }, { timeZone: 'Asia/Shanghai' }), 'function');
  assert.equal(m3.calls.context.length, 1);
});

test('core-229 ⑥：求值时间不写盘——跨分钟前后 ROOT 目录快照逐字节相同（不写账本/事件/派生）', (t) => {
  const snapshot = () => {
    const out = [];
    const walk = (dir, rel) => {
      for (const name of readdirSync(dir).sort()) {
        const abs = join(dir, name);
        const r = rel ? `${rel}/${name}` : name;
        if (statSync(abs).isDirectory()) { out.push(`${r}/`); walk(abs, r); } else out.push(`${r}:${readFileSync(abs).toString('base64')}`);
      }
    };
    walk(ROOT, '');
    return out.join('\n');
  };
  const { sp, calls } = mockSp();
  registerIdentityPrompt({ systemPrompt: sp }, { root: ROOT });
  registerTimePrompt({ systemPrompt: sp }, { root: ROOT, timeZone: 'UTC' });
  const sectionDef = calls.section[0];
  const ctxDef = calls.context[0];
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T04:20:00Z') });
  try {
    const before = snapshot();
    const a = ctxDef.text(HER);
    if (typeof sectionDef.text === 'function') sectionDef.text(HER);
    t.mock.timers.tick(60_000);
    const b = ctxDef.text(HER);
    assert.notEqual(a, b);
    assert.equal(snapshot(), before, '时间求值不新增/不改写任何文件（无事件、无派生）');
  } finally {
    t.mock.timers.reset();
  }
});
