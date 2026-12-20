// core-235 G4（A2·P0 感知与装配）：perceptgate.gateToolArgs 接进真实工具出口——apply 注册的 execute→runPerchTool 入口对非 perch_say
// 工具参数递归过闸（block 固定失败不执行/不回显原文；downgrade 用改写副本执行、原参不变、原序保留；坏参数不抛）。
// 全部合成假文本/假号/临时目录，不连网、不触模型、不连真 QQ、不真发。其余模块挂账边界见文末注释。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { readEvents } from '../../src/snapshot.js';

const off = () => {};
const PHONE = '13800138000'; // 合成假号，仅用于触发 phone 硬禁规则
const FAKE_COOKIE = 'cookie: synthetic-not-a-real-value';
const WINPATH = 'C:\\Users\\tester\\Notes\\a.txt'; // 合成假路径（不存在于磁盘，不会被读取）

// 真实挂载：apply → tools.register 的 execute 就是 runPerchTool（callId 必填）。send/QQ/pull/hear/look 全缺省或假实现。
function mount(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'c235-g4-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = [], audits = [];
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { return fn(); },
  };
  const cfg = {
    ledgerFile: join(dir, 'events.jsonl'), indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir,
    ownerId: '900000001', capabilities: { web: true, files: true, sticker: true }, onOutboundAudit: (a) => audits.push(a), ...extra,
  };
  apply(ctx, cfg);
  const tool = (n) => { const x = registered.find((y) => y.name === n); assert.ok(x, `apply 应注册 ${n}`); return x; };
  return { dir, cfg, audits, registered, call: (n, args, callId = 'c-' + n) => tool(n).execute(args, { callId }) };
}

test('真实工具入口：普通参数原样放行（记住/召回/日记/读文本），行为与账本不变', async (t) => {
  const h = mount(t);
  assert.deepEqual(await h.call('perch_remember', { text: '风的判断', kind: 'judgment' }, 'r1'), { ok: true, written: true, eventId: 'r1:result' });
  const rec = await h.call('perch_recall', { query: '风的判断' }, 'r2');
  assert.equal(rec.ok, true); assert.ok(rec.items.some((x) => x.text === '风的判断'));
  assert.deepEqual(await h.call('perch_diary', { text: '今天风很轻' }, 'd1'), { ok: true, written: true, eventId: 'd1:result' });
  const rd = await h.call('perch_read', { text: '一段普通的话' }, 'rd1');
  assert.equal(rd.ok, true); assert.equal(rd.text, '一段普通的话'); assert.equal(rd.source_type, 'text');
  const evs = readEvents(h.cfg.ledgerFile);
  assert.equal(evs.find((e) => e.id === 'd1:result').body, '今天风很轻');
  assert.ok(evs.some((e) => e.type === 'see' && e.body === '一段普通的话'), '读文本照常写 see');
});

test('硬禁参数：block 固定失败、工具不执行、账本不增、不回显原文（含嵌套深处的硬禁）', async (t) => {
  const h = mount(t);
  const before = readEvents(h.cfg.ledgerFile).length;
  for (const [args, secret, rule] of [
    [{ text: '电话 ' + PHONE }, PHONE, 'phone'],
    [{ text: FAKE_COOKIE }, 'synthetic-not-a-real-value', 'cookie'],
    [{ text: '普通的日记', extra: { deep: [{ note: FAKE_COOKIE }] } }, 'synthetic-not-a-real-value', 'cookie'],
  ]) {
    const r = await h.call('perch_diary', args, 'b-' + rule);
    assert.equal(r.ok, false); assert.equal(r.why, 'blocked-outgate'); assert.ok(r.reasons.includes(rule), rule);
    assert.equal(typeof r.message, 'string'); assert.ok(r.message.length > 0);
    assert.ok(!JSON.stringify(r).includes(secret), '失败结果不回显原文');
  }
  // 写工具被 block 后账本无任何新事件（日记/记忆不落原文）；读工具同理不写 see
  assert.equal(readEvents(h.cfg.ledgerFile).length, before);
  const rd = await h.call('perch_read', { text: '令牌 ' + FAKE_COOKIE }, 'b-read');
  assert.equal(rd.ok, false); assert.equal(rd.why, 'blocked-outgate'); assert.ok(rd.reasons.includes('cookie'));
  assert.equal(readEvents(h.cfg.ledgerFile).length, before);
  // 机制名（硬禁）在检索词里同样拦下，不读账本
  const rc = await h.call('perch_recall', { query: 'her_recall' }, 'b-recall');
  assert.equal(rc.ok, false); assert.equal(rc.why, 'blocked-outgate'); assert.ok(rc.reasons.includes('mechanism-name'));
});

test('软规则参数：downgrade 后用改写副本执行（账本/返回是脱敏文本）、原 args 不变、非敏感词原序保留', async (t) => {
  const h = mount(t);
  const args = { text: `今天想起 ${WINPATH} 和 events.jsonl 里的记录` };
  const snap = JSON.stringify(args);
  assert.deepEqual(await h.call('perch_diary', args, 'd-soft'), { ok: true, written: true, eventId: 'd-soft:result' });
  const body = readEvents(h.cfg.ledgerFile).find((e) => e.id === 'd-soft:result').body;
  assert.equal(body, '今天想起 本地的路径 和 本地的记录 里的记录');
  assert.ok(!body.includes(WINPATH) && !body.includes('events.jsonl'));
  assert.equal(JSON.stringify(args), snap, '原入参不被闸/执行器改动');
  // 内部名 → downgrade 为「一个内部名称」；顺序保持
  const r2 = await h.call('perch_diary', { text: `先看 intake.js 再看 outgate 的说明` }, 'd-inner');
  assert.deepEqual(r2, { ok: true, written: true, eventId: 'd-inner:result' });
  assert.equal(readEvents(h.cfg.ledgerFile).find((e) => e.id === 'd-inner:result').body, '先看 一个内部名称 再看 一个内部名称 的说明');
  // 读工具返回的文本也已是闸后的副本（不把降级前内容递回模型）
  const rd = await h.call('perch_read', { text: `路径 ${WINPATH} 完` }, 'rd-soft');
  assert.equal(rd.ok, true); assert.equal(rd.text, '路径 本地的路径 完');
  assert.ok(!JSON.stringify(rd).includes(WINPATH));
});

test('坏参数/失败路径：非容器、getter 抛、循环引用、嵌套过深一律 bad-args，不抛、账簿不写', async (t) => {
  const h = mount(t);
  const before = readEvents(h.cfg.ledgerFile).length;
  const boom = Object.defineProperty({}, 'text', { enumerable: true, get() { throw new Error('boom'); } });
  const cyc = { text: '普通' }; cyc.self = cyc;
  let deep = '尾'; for (let i = 0; i < 10; i += 1) deep = { a: deep };
  for (const args of [null, undefined, 'x', 7, true, boom, cyc, { text: '普通', extra: deep }]) {
    const r = await h.call('perch_diary', args, 'bad');
    assert.equal(r.ok, false, String(args)); assert.equal(r.why, 'bad-args'); assert.equal(r.message, '参数不对');
  }
  assert.equal(readEvents(h.cfg.ledgerFile).length, before, '坏参数不写账本');
});

test('perch_say 仍只走 A1 外发闸与审计：block 不发送不回显并落（已隐去），downgrade 的审计 action/reasons 不因入口改写而丢失', async (t) => {
  const sends = [];
  const h = mount(t, { activeConversation: { audience: { kind: 'group', id: 'focus' } }, send: async (p) => { sends.push(p); return { ok: true, confirmed: true }; } });
  const r1 = await h.call('perch_say', { to: 'owner', text: '电话 ' + PHONE }, 's-block');
  assert.deepEqual(r1, { ok: false, why: 'blocked-outgate', reasons: ['phone'] });
  assert.equal(sends.length, 0);
  assert.ok(!JSON.stringify(r1).includes(PHONE) && !JSON.stringify(h.audits).includes(PHONE));
  assert.equal(h.audits.length, 1); assert.equal(h.audits[0].action, 'block'); assert.equal(h.audits[0].sample, '');
  const evs1 = readEvents(h.cfg.ledgerFile);
  assert.equal(evs1.length, 1); assert.equal(evs1[0].id, 's-block:outgate'); assert.equal(evs1[0].type, 'speech-suppressed');
  assert.equal(evs1[0].body, '（已隐去）'); assert.ok(evs1[0].tags.includes('outgate') && evs1[0].tags.includes('phone'));
  assert.ok(!JSON.stringify(evs1).includes(PHONE));
  const orig = `看 ${WINPATH} 的说明`;
  assert.deepEqual(await h.call('perch_say', { to: 'owner', text: orig }, 's-soft'), { ok: true, outcome: 'delivered' });
  assert.equal(sends.length, 1); assert.equal(sends[0].text, '看 本地的路径 的说明');
  assert.equal(h.audits.length, 2);
  assert.deepEqual({ action: h.audits[1].action, reasons: h.audits[1].reasons, sample: h.audits[1].sample }, { action: 'downgrade', reasons: ['abs-path'], sample: '看 本地的路径 的说明' });
  assert.ok(!JSON.stringify(readEvents(h.cfg.ledgerFile)).includes(WINPATH));
});

// 挂账边界（评估结论：无真实感知源/调用方；不硬造宿主 API、不改契约与数据口径。详见 core-235 回报）：
// - gatePerception（同文件另一导出，未接）：多模态感知输入需 OCR 文字替身/转写文本/图像 findings；真实运行时 QQ 入站(inboundflow)只落 text，
//   adapter 的 image/audio/video 段无任何描述/OCR/转写提供者；宿主 read_image 只经 tools/result 被 hostsee 以文本观察，插件侧无图像字节、
//   无 findings 产生者；perch_watch/perch_hear 的 pull/hear 依赖调用方注入 config.host（缺省是 stub → 工具层 pull-failed/hear-failed）。挂「真实感知执行层」：
//   B3（入站收图/媒体落盘/索引）或感知执行件（perceiveexec 批次 3d）落地时，在 OCR/ASR/链接预览产物进模型前接 gatePerception/gateToolArgs。
// - imageperceive（未接）：routeOcr/makeImagePerception/retentionClass/shouldEvict/stripImageMeta 是校验与记录纯函数，实际缩放/OCR/EXIF 归宿主；
//   运行时尚无图像输入管道（QQ 图片段无媒体落盘/无 OCR/无视觉模型调用，插件无看图工具；插件侧未接 ffmpeg/OCR/browserCall 执行者）。挂 B3/C2。
// - messageassembly（未接）：真实入站 event.segments 由 qqadapter.inbound 合并为 text，inboundflow.buildUtteranceEvent 的账本 body 口径即 text；
//   入站媒体段没有文字替身（assembleMessage 对无 description 的媒体块按契约 no-standin 整条失败），出站 hostSend/perchSay 仅构造单个 text 段。
//   套进入站/出站会改账本/信封数据口径或把失败当常态（假接线）。挂入站/出站多模态真源（B3）；届时在媒体段→parts 处调用并保原序/原子失败。
// - perceptionhonesty（未接）：classifyEvidence/evidenceGate/replyFrame 的措辞前缀需「这条回复基于哪级证据/哪个原素材」的输入，perch_say 工具
//   schema 无 refs/证据等级（A11 refs 贯通后批；可选内部输入现无真实调用方、属新增契约）；lookedStatus 需链接打开器（真实运行时无 dylink/预览；
//   perch_look 只有注入的 deps.look，缺省 collect-failed）；makePerceptionResult/tombstoneDerived 需 perception-result 写入方与媒体清理流程，均不存在。挂 A11 + B3/C2。
// - sourcehttp（未接）：createBilibiliTransport/createDouyinTransport 在仓库内零真实调用方（grep 仅本模块与 sourcehttp209.test）；采集器装配
//   sourcecollect.createCollector 只在测试里被调用，plugin 不创建 collector/transport，perch_look 的 deps.look 由 config.look 外部注入且缺省
//   collect-failed；真实 cookie / browserCall / fetch 宿主未接入，且真抓 B 站/抖音、真网络不在本卡范围。挂 B7 集成层/C2 真实渠道（采集器
//   装配 + 注入 fetchImpl/browserCall 后，用 fake 传输的联调应由上层提供调用方）。
