// wire-perc（A14 感知/装配边界接线）：只把 perceptionhonesty 的「措辞约定」接进真实运行时——
// apply → ctx.systemPrompt.context 注册 perch:perception（dynamic context，仅她的会话求值），
// 文本全部取自 perceptionhonesty 导出（HONEST_PREFIXES / LOW_CONFIDENCE_MARK 经 replyFrame / UNOPENED_HINT）。
// 不改 recall 条目/四键形状/原文、不改任何 why 枚举、不写账本；全部合成数据、临时目录，不触模型、不联网、不连 QQ。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  apply, inject, registerPerceptionPrompt, perceptionPromptText,
  PERCEPTION_CONTEXT_NAME, PERCEPTION_CONTEXT_ORDER, TIME_CONTEXT_NAME, IDENTITY_SECTION_NAME,
} from '../../plugin/index.js';
import {
  HONEST_PREFIXES, LOW_CONFIDENCE_MARK, UNOPENED_HINT, replyFrame, LOW_CONFIDENCE_MAX,
} from '../../src/perceptionhonesty.js';
import { observe, writeNote } from '../../src/capture.js';

const off = () => {};
const PUBLIC = { kind: 'public', id: null };
const day = (d) => () => new Date(`2026-12-${d}T09:00:00.000Z`);

function makeRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'perch-perc-'));
  mkdirSync(join(root, 'rooms'), { recursive: true });
  writeFileSync(join(root, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1,
    rows: [{ scope: 'perch-main', sessionId: 'her-s1', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
    inbox: {},
  }));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const HER = { session: { id: 'her-s1' } };
const OTHER = { session: { id: 'other-s1' } };

// 真实挂载：apply → systemPrompt.section/context + tools.register；宿主形状对齐 DSH（两方法各返回 disposer）。
function mount(t) {
  const root = makeRoot(t);
  const seen = { routes: [], sections: [], contexts: [], tools: [] };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    systemPrompt: {
      section(section) { seen.sections.push(section); return off; },
      context(definition) { seen.contexts.push(definition); return off; },
    },
    tools: { register(tool) { seen.tools.push(tool); return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { return fn(); },
  };
  const file = join(root, 'events.jsonl');
  const config = { root, ledgerFile: file, indexFile: join(root, 'idem.jsonl'), workspaceRoot: root, ownerId: '900000001' };
  apply(ctx, config);
  return { root, file, seen, config };
}

test('apply 注册 perch:perception 为 dynamic context（9100/不插值/required/仅函数求值），不新增 section、不动 perch:time/身份段', (t) => {
  assert.ok(inject.includes('systemPrompt'));
  const h = mount(t);
  const defs = h.seen.contexts.filter((x) => x.name === PERCEPTION_CONTEXT_NAME);
  assert.equal(defs.length, 1, 'perch:perception 只注册一次');
  const def = defs[0];
  assert.equal(PERCEPTION_CONTEXT_NAME, 'perch:perception');
  assert.equal(def.order, PERCEPTION_CONTEXT_ORDER);
  assert.equal(def.interpolate, false);
  assert.equal(def.required, true);
  assert.equal(typeof def.text, 'function');
  // 只走 dynamic context：section 列表仍是原有的身份段/影响段，没有感知措辞这种每步文本进缓存前缀
  assert.deepEqual(h.seen.sections.map((x) => x.name), [IDENTITY_SECTION_NAME, 'perch:affect']);
  assert.equal(h.seen.sections.some((x) => x.name === PERCEPTION_CONTEXT_NAME), false);
  // 时间 context 照旧在
  assert.equal(h.seen.contexts.filter((x) => x.name === TIME_CONTEXT_NAME).length, 1);
});

test('她的会话求值出三级措辞：三个前缀 + 低置信标记（经 replyFrame）+「别猜」；其他会话/空上下文为空串；不读时钟、不写盘', (t) => {
  const h = mount(t);
  const def = h.seen.contexts.find((x) => x.name === PERCEPTION_CONTEXT_NAME);
  const text = def.text(HER);
  assert.equal(typeof text, 'string');
  assert.ok(text.length > 0);
  // 三段措辞逐字来自 perceptionhonesty 导出
  for (const level of ['in-material', 'recognized', 'inferred']) {
    assert.ok(text.includes(HONEST_PREFIXES[level]), `措辞里要有 ${level} 的前缀：${HONEST_PREFIXES[level]}`);
  }
  // 低置信写法 = replyFrame 对非素材级低置信的真实输出（LOW_CONFIDENCE_MARK + recognized 前缀）
  const low = replyFrame({ level: 'recognized', confidence: LOW_CONFIDENCE_MAX / 2 });
  assert.equal(low.ok, true);
  assert.equal(low.prefix, LOW_CONFIDENCE_MARK + HONEST_PREFIXES.recognized);
  assert.ok(text.includes(low.prefix), '低置信标记与前缀按 replyFrame 输出出现');
  assert.ok(text.includes(UNOPENED_HINT));
  // 只有她会话看得到
  assert.equal(def.text(OTHER), '');
  assert.equal(def.text({}), '');
  assert.equal(def.text(null), '');
  // 纯：连续求值逐字一致；不新建账本/不改 rooms
  const roomsBefore = readFileSync(join(h.root, 'rooms', 'rooms.json'), 'utf8');
  assert.equal(def.text(HER), text);
  assert.equal(def.text(HER), text);
  assert.equal(readFileSync(join(h.root, 'rooms', 'rooms.json'), 'utf8'), roomsBefore);
  assert.equal(existsSync(h.file), false, '求值不落账本');
});

test('措辞只在 dynamic context：真实 perch_recall 仍原样返回四键条目，不加前缀、不改原文、账本只读', async (t) => {
  const h = mount(t);
  const seenEv = observe({ file: h.file, from: { kind: 'owner', person_id: null }, body: '傍晚湖面起了一层薄雾', tags: [], audience: PUBLIC, now: day('10') });
  const note = writeNote({ file: h.file, kind: 'judgment', body: '薄雾里适合慢慢走', refs: [seenEv.id], audience: PUBLIC, now: day('11') });
  const before = readFileSync(h.file, 'utf8');
  const recall = h.seen.tools.find((x) => x.name === 'perch_recall');
  assert.ok(recall, 'apply 应注册 perch_recall');
  const r = await recall.execute({ query: '薄雾' }, { callId: 'c-perc' });
  assert.equal(r.ok, true);
  assert.ok(Array.isArray(r.items) && r.items.length > 0);
  for (const item of r.items) {
    assert.deepEqual(Object.keys(item).sort(), ['citable', 'id', 'text', 'truncated']);
    for (const prefix of Object.values(HONEST_PREFIXES)) {
      assert.equal(item.text.startsWith(prefix), false, 'recall 条目不贴感知措辞前缀');
    }
    assert.equal(item.text.startsWith(LOW_CONFIDENCE_MARK), false);
  }
  const hit = r.items.find((x) => x.id === note.id);
  assert.ok(hit, '应召回刚写的判断');
  assert.equal(hit.text, '薄雾里适合慢慢走');
  assert.equal(readFileSync(h.file, 'utf8'), before, 'recall 只读，账本逐字节不变');
});

test('降级边界：缺 systemPrompt / 缺 context 服务 / context 注册抛错 → null 不崩，且不回退到 section', () => {
  assert.equal(registerPerceptionPrompt({}), null);
  assert.equal(registerPerceptionPrompt(null), null);
  assert.equal(registerPerceptionPrompt({ systemPrompt: {} }), null);
  const sections = [];
  assert.equal(registerPerceptionPrompt({ systemPrompt: { section: (s) => { sections.push(s); return off; } } }), null);
  assert.equal(sections.length, 0, '没有 context 服务时不回退注册成缓存 section');
  assert.equal(registerPerceptionPrompt({ systemPrompt: { context() { throw new Error('duplicate name'); } } }), null);
  const text = perceptionPromptText();
  assert.equal(perceptionPromptText(), text, '措辞文本纯、稳定');
});

// ── 不接的边界（停在契约/数据源缺口，没有改契约、没有假 import）────────────────────────────────
// perceptgate（未接）：gateToolArgs 的对外语义是「深拷贝 + 逐字符串过 outgate」，downgrade 会把参数里的绝对路径/状态文件名/内部名改写成脱敏词，
//   而真实工具的参数都是语义字符串（perch_read 的 path、perch_look 的 query、perch_diary 的 text），采用改写副本就改了参数语义（core-235 G4 已因此回退）。
//   只做「block 才拦、downgrade 放原参」的额外拦截也不成立：outgate 是给她外发正文用的闸，硬禁里的机制名是常见词（workflow/subagent/send_message），
//   拿来拦参数会把 perch_look{query:'workflow'}、perch_remember{text:'…email…'} 这类合法调用变成失败（现有对外契约允许这些入参）；
//   且各工具 why 枚举不统一：LOOK_WHY 没有 denied，SAY 的 blocked-outgate 绑定外发审计事件；要统一就得新增拒绝码或改规则——等 lead 裁。
//   另：gatePerception 需 OCR/转写文字替身或 imageFindings，运行时无感知源（同 imageperceive，挂 B3/C2）。
// messageassembly（未接）：真实入站由 qqadapter/inboundflow 把消息段合为 text 后落 heard（无 media ref/description 真源）；
//   出站 hostSend/perchSay 只构造单个 text 段；插件从不构造 user 消息的 ImageBlock。没有 parts→blocks 的真实调用点，挂 B3/C2/B7。
// imageperceive（未接）：routeOcr/makeImagePerception/retentionClass/shouldEvict/stripImageMeta 是校验与记录纯函数，实际缩放/OCR/EXIF 归宿主；
//   运行时尚无图像字节/OCR/视觉产物/媒体清理流程，没有真实输入源，挂 B3/C2/B7。
// sourcehttp（未接）：createBilibiliTransport/createDouyinTransport 零真实调用方；perch_look 的 deps.look 由 config.look 外部注入（缺省 stub → collect-failed），
//   collector 装配、真实 cookie 与 fetchImpl/browserCall 均未接入且不在本卡范围；挂 B7 集成层/C2 真实渠道。
// perceptionhonesty 其余导出（classifyEvidence/evidenceGate/lookedStatus/makePerceptionResult/tombstoneDerived）未接：
//   运行时没有「这条内容是哪级证据/置信多少/是否带素材 ref」的数据、也没有链接打开器与媒体清理流程；本卡只接独立成立的措辞上下文。
