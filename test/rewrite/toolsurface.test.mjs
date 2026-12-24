import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_HOST_TOOLS, DENIED_HOST_TOOLS, DEFAULT_CAPABILITIES, TOOL_CAPABILITY,
  KNOWN_TOOL_NAMES, PERCH_TOOLS, OWN_TOOLS_ALWAYS_VISIBLE,
  isDeniedTool, isKnownHostTool, visibleHostTools, narrowTools, webGateOpen, promptToolsMatch,
  visibleOwnTools, ownToolVerdict, promptToolList, extraHostToolAllowed, sanitizeExtraHostTools,
} from '../../src/toolsurface.js';

const ALLOWED_14 = ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch', 'comfy_draw', 'comfy_edit', 'comfy_refs', 'comfy_status', 'search_meme_wiki', 'present', 'read_image'];
const SCHEDULE_4 = ['schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view']; // 已收起：不再是已知宿主工具
const DENIED_13 = ['pwsh', 'subagent', 'subagent_fork', 'workflow', 'send_message', 'list_agents', 'skill', 'skill_search', 'plugin_manager', 'create_goal', 'enter_worktree', 'ask_user_question', 'load_workspace_dependencies'];
const FILES_6 = ['read', 'write', 'edit', 'glob', 'grep', 'read_image'];
const PERCH_11 = ['perch_remember', 'perch_reflect', 'perch_replay', 'perch_recall', 'perch_diary', 'perch_say', 'perch_read', 'perch_watch', 'perch_sticker', 'perch_hear', 'perch_look'];
const FULL = [...ALLOWED_14];
const cap = (patch = {}) => ({ ...DEFAULT_CAPABILITIES, ...patch });
const errOf = (res, tool) => res.errors.find((e) => e.tool === tool);
const deepFreeze = (v) => { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; };
const revoked = (target = {}) => { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; };
const boom = (keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true, configurable: true }); return o; };
test('冻结常量：白名单 14 / 不给 13 / 能力映射齐全（schedule_* 已收起）', () => {
  assert.deepEqual([...ALLOWED_HOST_TOOLS], ALLOWED_14);
  assert.deepEqual([...DENIED_HOST_TOOLS], DENIED_13);
  assert.deepEqual([...KNOWN_TOOL_NAMES], FULL);
  for (const arr of [ALLOWED_HOST_TOOLS, DENIED_HOST_TOOLS, KNOWN_TOOL_NAMES]) assert.ok(Object.isFrozen(arr));
  assert.deepEqual(DEFAULT_CAPABILITIES, { web: true, files: true, draw: true, meme: true, present: true, stickers: true });
  assert.equal(Object.prototype.hasOwnProperty.call(DEFAULT_CAPABILITIES, 'schedule'), false);
  assert.ok(Object.isFrozen(DEFAULT_CAPABILITIES) && Object.isFrozen(TOOL_CAPABILITY));
  assert.deepEqual(Object.keys(TOOL_CAPABILITY).sort(), [...FULL].sort());
  for (const n of FILES_6) assert.equal(TOOL_CAPABILITY[n], 'files');
  for (const n of ['web_search', 'web_fetch']) assert.equal(TOOL_CAPABILITY[n], 'web');
  for (const n of ['comfy_draw', 'comfy_edit', 'comfy_refs', 'comfy_status']) assert.equal(TOOL_CAPABILITY[n], 'draw');
  assert.equal(TOOL_CAPABILITY.search_meme_wiki, 'meme'); assert.equal(TOOL_CAPABILITY.present, 'present');
  assert.equal(TOOL_CAPABILITY.send_sticker, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(TOOL_CAPABILITY, 'send_sticker'), false);
  assert.ok(!ALLOWED_HOST_TOOLS.includes('send_sticker'));
  assert.ok(!KNOWN_TOOL_NAMES.includes('send_sticker'));
  assert.ok(KNOWN_TOOL_NAMES.includes('read_image'));
  assert.equal(Object.prototype.hasOwnProperty.call(DEFAULT_CAPABILITIES, 'image'), false);
  for (const n of PERCH_11) {
    assert.equal(Object.prototype.hasOwnProperty.call(TOOL_CAPABILITY, n), false);
    assert.ok(!KNOWN_TOOL_NAMES.includes(n));
    assert.equal(isKnownHostTool(n), false);
  }
  for (const n of SCHEDULE_4) {
    assert.equal(Object.prototype.hasOwnProperty.call(TOOL_CAPABILITY, n), false);
    assert.ok(!KNOWN_TOOL_NAMES.includes(n));
    assert.equal(isKnownHostTool(n), false);
  }
  for (const v of Object.values(DEFAULT_CAPABILITIES)) assert.equal(typeof v, 'boolean');
});
test('能力开关：默认（web 等开）、web 总闸、files、其余各类；schedule_* 不再出现', () => {
  const def = visibleHostTools();
  assert.deepEqual(def, ALLOWED_14);
  assert.ok(!def.some((n) => n.startsWith('schedule_')));
  for (const n of DENIED_13) assert.ok(!def.includes(n));
  assert.ok(!def.includes('job_anything'));
  assert.ok(def.includes('web_search') && def.includes('web_fetch'));
  const noWeb = visibleHostTools({ capabilities: cap({ web: false }) });
  assert.ok(!noWeb.some((n) => n.startsWith('web_')));
  assert.equal(noWeb.length, 12);
  assert.equal(webGateOpen(), true);
  assert.equal(webGateOpen(cap({ web: false })), false);
  assert.equal(webGateOpen({ web: 'true' }), false);
  assert.equal(webGateOpen(null), false);
  assert.equal(webGateOpen(boom(['web'])), false);
  assert.equal(webGateOpen(revoked({ web: true })), false);
  assert.deepEqual(visibleHostTools({ capabilities: cap({ schedule: true }) }), ALLOWED_14, 'schedule=true 是未知能力键，不会放出任何 schedule_*');
  const noFiles = visibleHostTools({ capabilities: cap({ files: false }) });
  for (const n of FILES_6) assert.ok(!noFiles.includes(n));
  assert.equal(noFiles.length, 8);
  assert.ok(!noFiles.includes('read_image'));
  assert.ok(visibleHostTools().includes('read_image'));
  assert.deepEqual(visibleHostTools({ capabilities: cap({ draw: false }) }).filter((n) => n.startsWith('comfy_')), []);
  assert.ok(!visibleHostTools({ capabilities: cap({ meme: false }) }).includes('search_meme_wiki'));
  assert.ok(!visibleHostTools({ capabilities: cap({ present: false }) }).includes('present'));
  assert.ok(!visibleHostTools({ capabilities: cap({ stickers: false }) }).includes('send_sticker'));
  assert.ok(visibleHostTools({ capabilities: cap({ stickers: false }) }).includes('read_image'));
  assert.deepEqual(visibleHostTools({ capabilities: cap({ hack: true }) }), ALLOWED_14);
  assert.deepEqual(visibleHostTools({ capabilities: cap({ web: false, files: false, draw: false, meme: false, present: false, stickers: false }) }), []);
  assert.deepEqual(visibleHostTools({ capabilities: null }), []);
});
test('visibleHostTools：baseTools 只能减、保序去重；bad/稀疏/getter/Proxy 不抛', () => {
  assert.deepEqual(visibleHostTools({ capabilities: cap({ web: false }), baseTools: ['read', 'pwsh', 'web_search', 'unknown_x'] }), ['read']);
  assert.deepEqual(visibleHostTools({ baseTools: ['present', 'read', 'present', 'read'] }), ['present', 'read']);
  assert.deepEqual(visibleHostTools({ baseTools: ['write'] }), ['write']); assert.deepEqual(visibleHostTools({ baseTools: [] }), []);
  assert.deepEqual(visibleHostTools({ baseTools: ['read', 'pwsh', 'subagent', 'job_x', 'write', 'bogus', 'toString', '__proto__', 'constructor'] }), ['read', 'write']);
  assert.deepEqual(visibleHostTools({ baseTools: ['schedule_list', 'read'], capabilities: cap({ schedule: true }) }), ['read'], '已收起的 schedule_* 在 baseTools 里也被滤掉');
  for (const bad of [undefined, null, 'read', 7, {}, revoked(['read'])]) assert.deepEqual(visibleHostTools({ baseTools: bad }), ALLOWED_14);
  // 混合数组（含非串 / 稀疏洞 / 索引 getter 抛错）不是字符串数组 → 当没给 base，回退 ALLOWED
  const sparse = ['read', , 7, 'write', null];
  assert.deepEqual(visibleHostTools({ baseTools: ['read', 7] }), ALLOWED_14);
  assert.deepEqual(visibleHostTools({ baseTools: sparse }), ALLOWED_14);
  const withGetter = ['read'];
  Object.defineProperty(withGetter, '1', { get() { throw new Error('entry'); }, enumerable: true, configurable: true });
  withGetter.push('write');
  assert.deepEqual(visibleHostTools({ baseTools: withGetter }), ALLOWED_14);
  for (const bad of [null, undefined, 5, 'x']) assert.deepEqual(visibleHostTools(bad), ALLOWED_14);
  // fail-closed：options 属性读取失败 → []（能力读不到算关；baseTools 读不到不给工具）
  for (const bad of [revoked({ baseTools: ['read'] }), boom(['capabilities', 'baseTools'])]) assert.deepEqual(visibleHostTools(bad), []);
  const capThrow = boom(['capabilities']); capThrow.baseTools = ['read', 'web_search'];
  assert.deepEqual(visibleHostTools(capThrow), []);
  const baseThrow = boom(['baseTools']); baseThrow.capabilities = cap();
  assert.deepEqual(visibleHostTools(baseThrow), []);
  const webBoom = { ...DEFAULT_CAPABILITIES };
  Object.defineProperty(webBoom, 'web', { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  assert.deepEqual(visibleHostTools({ capabilities: webBoom }).filter((n) => n.startsWith('web_')), []);
  assert.ok(visibleHostTools({ capabilities: webBoom }).includes('read'));
  assert.deepEqual(visibleHostTools({ capabilities: revoked({ web: true, files: true }) }), []);
  const frozen = deepFreeze({ capabilities: cap({ web: false }), baseTools: ['read', 'web_search', 'pwsh'] });
  assert.deepEqual(visibleHostTools(frozen), ['read']);
  const first = visibleHostTools();
  first.push('pwsh');
  assert.deepEqual(visibleHostTools(), ALLOWED_14);
  const opts = { capabilities: cap({ web: true }), baseTools: ['present', 'read'] };
  assert.deepEqual(visibleHostTools(opts), visibleHostTools(opts));
});
test('isDeniedTool / isKnownHostTool：清单、job_ 前缀、非串不抛', () => {
  for (const n of DENIED_13) assert.equal(isDeniedTool(n), true);
  for (const n of ['job_list', 'job_x', 'job_']) assert.ok(isDeniedTool(n) && isKnownHostTool(n));
  for (const n of ALLOWED_14) assert.ok(!isDeniedTool(n) && isKnownHostTool(n));
  for (const n of SCHEDULE_4) assert.ok(!isDeniedTool(n) && !isKnownHostTool(n), n + ' 已收起');
  for (const n of ['bogus', 'toString', '__proto__', 'constructor', '']) assert.ok(!isDeniedTool(n) && !isKnownHostTool(n));
  for (const bad of [null, undefined, 7, {}, [], Symbol('x'), revoked({})]) {
    assert.equal(isDeniedTool(bad), false);
    assert.equal(isKnownHostTool(bad), false);
  }
});
test('narrowTools：正常收窄（含默认能力）——只减、报错不静默', () => {
  const base = ['read', 'pwsh', 'subagent', 'web_search', 'schedule_list', 'bogus'];
  const res = narrowTools(base, { registry: FULL });
  assert.deepEqual(res.tools, ['read', 'web_search']);
  assert.equal(res.deferred, false);
  assert.equal(res.errors.length, 4);
  assert.deepEqual(errOf(res, 'pwsh'), { tool: 'pwsh', why: 'denied' });
  assert.deepEqual(errOf(res, 'subagent'), { tool: 'subagent', why: 'denied' });
  assert.deepEqual(errOf(res, 'bogus'), { tool: 'bogus', why: 'unknown-name' });
  assert.deepEqual(errOf(res, 'schedule_list'), { tool: 'schedule_list', why: 'unknown-name' });
  for (const e of res.errors) assert.deepEqual(Object.keys(e).sort(), ['tool', 'why']);
  for (const t of res.tools) assert.ok(base.includes(t));
  const schedOff = narrowTools(['schedule_create', 'web_fetch'], { capabilities: cap({ schedule: true }), registry: FULL });
  assert.deepEqual(schedOff.tools, ['web_fetch']);
  assert.deepEqual(errOf(schedOff, 'schedule_create'), { tool: 'schedule_create', why: 'unknown-name' });
  assert.deepEqual(narrowTools(['schedule_list', 'web_search', 'read'], { capabilities: cap({ schedule: true, web: false }), registry: FULL }).tools, ['read']);
  assert.deepEqual(errOf(narrowTools(['web_search'], { capabilities: cap({ web: false }), registry: FULL }), 'web_search'), { tool: 'web_search', why: 'capability-off' });
  const jobRes = narrowTools(['job_x', 'job_', 'whatever'], { registry: FULL });
  assert.deepEqual(jobRes.tools, []);
  assert.deepEqual(errOf(jobRes, 'job_x'), { tool: 'job_x', why: 'denied' });
  assert.deepEqual(errOf(jobRes, 'job_'), { tool: 'job_', why: 'denied' });
  assert.deepEqual(errOf(jobRes, 'whatever'), { tool: 'whatever', why: 'unknown-name' });
  assert.deepEqual(narrowTools(['read', 'pwsh'], { registry: null }), narrowTools(['read', 'pwsh'], { registry: FULL }));
  for (const o of [{ registry: undefined }, undefined]) assert.equal(narrowTools(['read'], o).deferred, false);
  const dupRes = narrowTools(['read', 'read', 'bogus', 'bogus', 'read', 9, null], { registry: FULL });
  assert.deepEqual(dupRes.tools, ['read']);
  assert.deepEqual(dupRes.errors, [{ tool: 'bogus', why: 'unknown-name' }]);
  for (const bad of [null, undefined, 'read', 7, {}, revoked(['read'])]) assert.deepEqual(narrowTools(bad, { registry: FULL }), { tools: [], errors: [], deferred: false });
  const hostile = narrowTools(['read', 'bogus'], { capabilities: boom(['files']), registry: FULL });
  assert.deepEqual(hostile.tools, []);
  assert.deepEqual(errOf(hostile, 'read'), { tool: 'read', why: 'capability-off' });
  assert.deepEqual(errOf(hostile, 'bogus'), { tool: 'bogus', why: 'unknown-name' });
  assert.deepEqual(narrowTools(['read'], { capabilities: revoked({ files: true }), registry: FULL }).tools, []);
  for (const bad of [null, 5, 'x', revoked({ capabilities: cap(), registry: FULL }), boom(['capabilities', 'registry'])]) assert.doesNotThrow(() => narrowTools(['read', 'pwsh'], bad));
  const frozenBase = deepFreeze(['read', 'pwsh', 'web_search']);
  const frozenOpts = deepFreeze({ capabilities: cap({ web: false }), registry: FULL });
  const before = JSON.stringify([frozenBase, frozenOpts]);
  assert.deepEqual(narrowTools(frozenBase, frozenOpts).tools, ['read']);
  assert.equal(JSON.stringify([frozenBase, frozenOpts]), before);
});
test('narrowTools：登记没齐整批延后（不半收窄）', () => {
  const base = ['read', 'pwsh', 'web_search', 'bogus'];
  const incomplete = narrowTools(base, { registry: ['read'] });
  assert.equal(incomplete.deferred, true);
  assert.deepEqual(incomplete.tools, base);
  assert.notEqual(incomplete.tools, base);
  assert.deepEqual(incomplete.errors, []);
  const missingOne = FULL.filter((n) => n !== 'present');
  const r1 = narrowTools(base, { registry: missingOne });
  assert.equal(r1.deferred, true);
  assert.deepEqual(r1.tools, base);
  assert.deepEqual(r1.errors, []);
  const weirdBase = ['read', 'read', 7, 'pwsh', null, 'bogus'];
  const r2 = narrowTools(weirdBase, { registry: ['read'] });
  assert.equal(r2.deferred, true);
  assert.deepEqual(r2.tools, ['read', 'read', 'pwsh', 'bogus']);
  assert.deepEqual(r2.errors, []);
  const badRegs = ['read', 5, {}, true, ['read', 7], ['read', , 'write'], revoked(['read']), boom(['0'])];
  for (const [i, reg] of badRegs.entries()) {
    const r = narrowTools(['read', 'pwsh'], { registry: reg });
    assert.equal(r.deferred, true, `bad registry #${i}`);
    assert.deepEqual(r.tools, ['read', 'pwsh']);
    assert.deepEqual(r.errors, []);
  }
  const r3 = narrowTools(['read', 'pwsh'], boom(['registry']));
  assert.equal(r3.deferred, true);
  assert.deepEqual(r3.tools, ['read', 'pwsh']);
  assert.deepEqual(r3.errors, []);
  const ok = narrowTools(base, { registry: [...FULL].reverse().concat(['read', 'read']) });
  assert.equal(ok.deferred, false);
  assert.deepEqual(ok.tools, ['read', 'web_search']);
  assert.equal(ok.errors.length, 2);
  assert.equal(narrowTools(base, { registry: null }).deferred, false);
  for (const t of incomplete.tools) assert.ok(base.includes(t));
  assert.equal(narrowTools(deepFreeze(['read', 'pwsh']), deepFreeze({ registry: ['read'] })).deferred, true);
});
test('promptToolsMatch：集合相等（不计序/重复）；非数组/坏输入 false', () => {
  assert.equal(promptToolsMatch(['read', 'write'], ['write', 'read']), true);
  assert.equal(promptToolsMatch(['read', 'read', 'write'], ['write', 'read']), true);
  assert.equal(promptToolsMatch(['read'], ['read', 'write']), false);
  assert.equal(promptToolsMatch(['read', 'write'], ['read']), false);
  assert.equal(promptToolsMatch(['read'], ['read', 'read']), true);
  assert.equal(promptToolsMatch([], []), true);
  assert.equal(promptToolsMatch([], ['read']), false);
  assert.equal(promptToolsMatch(['read'], ['write']), false);
  for (const bad of [null, undefined, 'read', 7, {}, revoked(['read'])]) { assert.equal(promptToolsMatch(bad, ['read']), false); assert.equal(promptToolsMatch(['read'], bad), false); }
  assert.equal(promptToolsMatch(['read', 1], ['read']), false);
  assert.equal(promptToolsMatch(['read'], [undefined]), false);
  assert.equal(promptToolsMatch(['read', , 'write'], ['read', 'write']), false);
  const withGetter = ['read'];
  Object.defineProperty(withGetter, '1', { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  withGetter.push('write');
  assert.equal(promptToolsMatch(withGetter, ['read', 'write']), false);
  assert.equal(promptToolsMatch(revoked(['read']), revoked(['read'])), false);
  const a = deepFreeze(['read', 'write']);
  const b = deepFreeze(['write', 'read']);
  assert.equal(promptToolsMatch(a, b), true);
  assert.deepEqual(a, ['read', 'write']);
  assert.deepEqual(b, ['write', 'read']);
  const visible = visibleHostTools();
  assert.equal(promptToolsMatch([...visible].reverse(), visible), true);
  assert.equal(promptToolsMatch([...visible, 'pwsh'], visible), false);
});
test('纯函数：两次一致、无 score、永不抛', () => {
  const opts = { capabilities: cap({ web: false }), baseTools: ['read', 'web_search', 'pwsh'] };
  const one = visibleHostTools(opts);
  assert.deepEqual(one, visibleHostTools(opts));
  assert.equal(JSON.stringify(one).includes('score'), false);
  const n1 = narrowTools(opts.baseTools, { capabilities: opts.capabilities, registry: FULL });
  assert.deepEqual(n1, narrowTools(opts.baseTools, { capabilities: opts.capabilities, registry: FULL }));
  assert.deepEqual(Object.keys(n1).sort(), ['deferred', 'errors', 'tools']);
  for (const e of n1.errors) assert.deepEqual(Object.keys(e).sort(), ['tool', 'why']);
  assert.equal(JSON.stringify(n1).includes('score'), false);
  const bads = [null, undefined, 0, 'x', [], {}, boom(['capabilities', 'baseTools', 'registry']), revoked({ capabilities: {}, baseTools: [], registry: [] })];
  for (const bad of bads) {
    assert.doesNotThrow(() => visibleHostTools(bad));
    assert.doesNotThrow(() => narrowTools(bad));
    assert.doesNotThrow(() => narrowTools(['read'], bad));
    assert.doesNotThrow(() => webGateOpen(bad));
    assert.doesNotThrow(() => promptToolsMatch(bad, bad));
    assert.doesNotThrow(() => isDeniedTool(bad));
    assert.doesNotThrow(() => isKnownHostTool(bad));
  }
  assert.equal(JSON.stringify([visibleHostTools(), narrowTools(['read'], { registry: FULL }), webGateOpen(), promptToolsMatch([], [])]).includes('score'), false);
});
test('宿主白名单变更：read_image 归 files、send_sticker 已从 KNOWN 移除；narrowTools 随之判断', () => {
  assert.deepEqual(narrowTools(['read_image', 'write'], { registry: FULL }).tools, ['read_image', 'write']);
  const noFiles = narrowTools(['read_image'], { capabilities: cap({ files: false }), registry: FULL });
  assert.deepEqual(noFiles.tools, []);
  assert.deepEqual(errOf(noFiles, 'read_image'), { tool: 'read_image', why: 'capability-off' });
  const noStickerHost = narrowTools(['send_sticker'], { registry: FULL });
  assert.deepEqual(noStickerHost.tools, []);
  assert.deepEqual(errOf(noStickerHost, 'send_sticker'), { tool: 'send_sticker', why: 'unknown-name' });
  const ownRes = narrowTools(['perch_read', 'perch_say'], { registry: FULL });
  assert.deepEqual(ownRes.tools, []);
  assert.deepEqual(errOf(ownRes, 'perch_read'), { tool: 'perch_read', why: 'unknown-name' });
  assert.deepEqual(errOf(ownRes, 'perch_say'), { tool: 'perch_say', why: 'unknown-name' });
  // FULL 已随白名单更新：registry 里含 read_image 才算齐
  const oldReg = [...ALLOWED_14.filter((n) => n !== 'read_image').concat(['send_sticker']), ...SCHEDULE_4];
  assert.equal(narrowTools(['read'], { registry: oldReg }).deferred, true);
});
test('PERCH_TOOLS / OWN_TOOLS_ALWAYS_VISIBLE / visibleOwnTools：11 项恒可见', () => {
  assert.deepEqual([...PERCH_TOOLS], PERCH_11);
  assert.ok(Object.isFrozen(PERCH_TOOLS));
  assert.equal(OWN_TOOLS_ALWAYS_VISIBLE, true);
  const own = visibleOwnTools();
  assert.deepEqual(own, PERCH_11);
  assert.notEqual(own, PERCH_TOOLS);
  own.push('pwsh');
  assert.deepEqual(visibleOwnTools(), PERCH_11);
  for (const n of PERCH_11) assert.equal(isDeniedTool(n), false);
});
test('ownToolVerdict：能力闸、sourceType、未知名字、失败闭合', () => {
  const ok = { ok: true, why: null };
  const off = { ok: false, why: 'capability-off' };
  for (const n of ['perch_remember', 'perch_reflect', 'perch_replay', 'perch_recall', 'perch_diary', 'perch_say']) {
    assert.deepEqual(ownToolVerdict(n, {}), ok, n);
    assert.deepEqual(ownToolVerdict(n, {}), { ok: true, why: null });
  }
  assert.deepEqual(ownToolVerdict('perch_sticker', DEFAULT_CAPABILITIES), ok);
  assert.deepEqual(ownToolVerdict('perch_sticker', cap({ stickers: false })), off);
  assert.equal(ownToolVerdict('perch_sticker', { stickers: 'true' }).ok, false);
  assert.equal(ownToolVerdict('perch_sticker', { stickers: true }).ok, true);
  assert.deepEqual(ownToolVerdict('perch_sticker'), ok);
  assert.deepEqual(ownToolVerdict('perch_watch', cap({ web: false })), off);
  assert.deepEqual(ownToolVerdict('perch_watch', cap({ web: true })), ok);
  assert.deepEqual(ownToolVerdict('perch_watch', { web: false }), off);
  assert.deepEqual(ownToolVerdict('perch_read', cap({ web: false }), { sourceType: 'url' }), off);
  assert.deepEqual(ownToolVerdict('perch_read', cap({ web: true }), { sourceType: 'url' }), ok);
  assert.deepEqual(ownToolVerdict('perch_read', cap({ files: false }), { sourceType: 'path' }), off);
  assert.deepEqual(ownToolVerdict('perch_read', cap({ files: true }), { sourceType: 'path' }), ok);
  assert.deepEqual(ownToolVerdict('perch_read', cap({ files: false, web: false }), { sourceType: 'text' }), ok);
  assert.deepEqual(ownToolVerdict('perch_read', cap({ files: false, web: false })), ok);
  assert.deepEqual(ownToolVerdict('perch_read', {}, {}), ok);
  assert.deepEqual(ownToolVerdict('perch_read', DEFAULT_CAPABILITIES, { sourceType: 'other' }), off);
  assert.deepEqual(ownToolVerdict('perch_read', DEFAULT_CAPABILITIES, { sourceType: 'url' }), ok);
  assert.deepEqual(ownToolVerdict('perch_hear', cap({ files: true }), { sourceType: 'path' }), ok);
  assert.deepEqual(ownToolVerdict('perch_hear', cap({ files: false }), { sourceType: 'path' }), off);
  assert.deepEqual(ownToolVerdict('perch_hear', cap({ web: true }), { sourceType: 'url' }), ok);
  assert.deepEqual(ownToolVerdict('perch_hear', cap({ web: false }), { sourceType: 'url' }), off);
  assert.deepEqual(ownToolVerdict('perch_hear', DEFAULT_CAPABILITIES), off);
  assert.deepEqual(ownToolVerdict('perch_hear', DEFAULT_CAPABILITIES, {}), off);
  assert.deepEqual(ownToolVerdict('perch_hear', DEFAULT_CAPABILITIES, { sourceType: 'text' }), off);
  assert.deepEqual(ownToolVerdict('perch_hear', DEFAULT_CAPABILITIES, { sourceType: 'other' }), off);
  assert.deepEqual(ownToolVerdict('perch_x', DEFAULT_CAPABILITIES), { ok: false, why: 'unknown-name' });
  for (const bad of ['her_say', 'read_image', 'send_sticker', '', null, undefined, 7, {}, Symbol('x')]) {
    assert.deepEqual(ownToolVerdict(bad, DEFAULT_CAPABILITIES), { ok: false, why: 'unknown-name' });
  }
  // 能力缺省 → DEFAULT；读抛/坏 → 全关（仅 === true 开）
  assert.deepEqual(ownToolVerdict('perch_sticker'), ok);
  const revCaps = revoked(DEFAULT_CAPABILITIES);
  assert.deepEqual(ownToolVerdict('perch_sticker', revCaps), off);
  assert.deepEqual(ownToolVerdict('perch_watch', revCaps), off);
  assert.deepEqual(ownToolVerdict('perch_read', revCaps, { sourceType: 'url' }), off);
  assert.deepEqual(ownToolVerdict('perch_read', revCaps, { sourceType: 'path' }), off);
  assert.deepEqual(ownToolVerdict('perch_read', revCaps, { sourceType: 'text' }), ok);
  assert.deepEqual(ownToolVerdict('perch_remember', revCaps), ok);
  assert.deepEqual(ownToolVerdict('perch_watch', boom(['web'])), off);
  assert.deepEqual(ownToolVerdict('perch_watch', null), off);
  assert.deepEqual(ownToolVerdict('perch_watch', 'x'), off);
  const big = { ...DEFAULT_CAPABILITIES, stickers: true };
  assert.deepEqual(ownToolVerdict('perch_sticker', big), ok);
  assert.deepEqual(ownToolVerdict('perch_sticker', cap({ stickers: false })), off);
  // options 坏 / 冻结不改入参 / 永不抛
  assert.deepEqual(ownToolVerdict('perch_read', DEFAULT_CAPABILITIES, boom(['sourceType'])), off);
  assert.deepEqual(ownToolVerdict('perch_hear', DEFAULT_CAPABILITIES, boom(['sourceType'])), off);
  assert.deepEqual(ownToolVerdict('perch_read', DEFAULT_CAPABILITIES, revoked({ sourceType: 'url' })), off);
  assert.deepEqual(ownToolVerdict('perch_read', DEFAULT_CAPABILITIES, null), ok);
  const frozenCaps = deepFreeze(cap({ web: false, files: false, stickers: false }));
  const frozenOpts = deepFreeze({ sourceType: 'url' });
  const before = JSON.stringify([frozenCaps, frozenOpts]);
  assert.deepEqual(ownToolVerdict('perch_read', frozenCaps, frozenOpts), off);
  assert.equal(JSON.stringify([frozenCaps, frozenOpts]), before);
  for (const bad of [null, undefined, 0, 'x', [], boom(['web'])]) {
    assert.doesNotThrow(() => ownToolVerdict('perch_watch', bad, bad));
    assert.doesNotThrow(() => ownToolVerdict('perch_read', bad, bad));
  }
});
test('promptToolList：自有 11 项在前 + visibleHostTools 同源；坏输入仍保自有 11 项', () => {
  assert.deepEqual(promptToolList(), [...PERCH_TOOLS, ...visibleHostTools()]);
  assert.deepEqual(promptToolList(), [...PERCH_11, ...ALLOWED_14]);
  assert.equal(promptToolsMatch(promptToolList(), [...visibleOwnTools(), ...visibleHostTools()]), true);
  const noFiles = promptToolList({ capabilities: cap({ files: false }) });
  assert.deepEqual(noFiles.slice(0, 11), PERCH_11);
  assert.ok(!noFiles.includes('read_image'));
  assert.ok(noFiles.includes('perch_read'));
  assert.equal(promptToolsMatch(noFiles, [...visibleOwnTools(), ...visibleHostTools({ capabilities: cap({ files: false }) })]), true);
  const noOwn = [...visibleOwnTools()];
  assert.equal(promptToolsMatch(promptToolList(), noOwn), false);
  for (const bad of [null, undefined, 0, 'x', boom(['capabilities', 'baseTools']), revoked({ capabilities: {} })]) {
    assert.doesNotThrow(() => promptToolList(bad));
    assert.deepEqual(promptToolList(bad), [...PERCH_11, ...visibleHostTools(bad)]);
  }
  assert.deepEqual(promptToolList(boom(['capabilities', 'baseTools'])), PERCH_11);
  const l1 = promptToolList();
  l1.push('pwsh');
  assert.deepEqual(promptToolList(), [...PERCH_11, ...ALLOWED_14]);
  assert.equal(JSON.stringify(promptToolList()).includes('score'), false);
});

test('额外工具授权：只接插件/宿主工具名；危险工具、内置能力工具、job_/schedule_、自有工具一律不接', () => {
  for (const ok of ['weather_query', 'mcp__demo__search', 'my-tool.v2', '_x']) assert.equal(extraHostToolAllowed(ok), true, ok);
  for (const bad of ['', 'bad name', '1tool', 'x'.repeat(81), 'pwsh', 'subagent', 'workflow', 'send_message', 'skill', 'plugin_manager', 'job_x', 'schedule_list', 'read', 'web_search', 'comfy_draw', 'perch_recall', 'run_code', null, 7, {}]) assert.equal(extraHostToolAllowed(bad), false, String(bad));
  assert.deepEqual(sanitizeExtraHostTools(['weather_query', 'pwsh', 'read', 'weather_query', 'mcp__demo__search', 'job_1', null]), ['weather_query', 'mcp__demo__search']);
  for (const bad of [null, undefined, 'x', {}, 7, revoked(['weather_query'])]) assert.deepEqual(sanitizeExtraHostTools(bad), []);
  const many = Array.from({ length: 130 }, (_, i) => 'plugin_tool_' + i);
  assert.equal(sanitizeExtraHostTools(many).length, 100);
  assert.deepEqual(visibleHostTools(), ALLOWED_14, '默认可见宿主工具不被额外授权改变');
});
