import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as M from '../../src/toolread.js';
import { readEvents } from '../../src/snapshot.js';
import { VOICEPRINT_STATES } from '../../src/audioperceive.js';
import { FRAME_BUDGET } from '../../src/videoperceive.js';
import { TEXT_LIMIT_CHARS } from '../../src/textperceive.js';

const NOW = '2026-12-16T10:00:00Z';
const URLV = 'https://example.com/v';
function mk(t, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'trd-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'root');
  mkdirSync(join(root, 'workspace'), { recursive: true });
  const file = join(root, 'events.jsonl'), calls = [];
  const deps = {
    file, toolUseId: 'tu1', now: () => new Date(NOW), capabilities: { web: true, files: true }, workspaceRoot: root,
    budgetOk: true, authorized: true, redirects: [],
    pull: async (url, opts) => { calls.push({ url, opts }); return { text: '外部内容' }; },
    readFile: async () => '文件内容', readBytes: async () => Buffer.from('abc'),
    hear: async (input) => { calls.push(input); return { text: '转写内容', voiceprint_state: 'owner', durationSec: 60, partial: false }; },
    ...over,
  };
  return { dir, root, file, calls, deps, events: () => readEvents(file), sees: () => readEvents(file).filter((e) => e.type === 'see') };
}
const R = M.perchRead, W = M.perchWatch, H = M.perchHear;
const inWs = (h) => (p) => join(h.root, 'workspace', p);

test('perchRead：text 截断/limit/textReading/坏参数/see owner 干净', async (t) => {
  const h = mk(t);
  let r = await R({ text: '甲'.repeat(600) }, h.deps);
  assert.equal(r.ok, true); assert.equal(r.source_type, 'text'); assert.equal(r.text.length, 500); assert.equal(r.truncated, true);
  assert.match(r.seenId, /^ev-/);
  let s = h.sees().at(-1);
  assert.equal(s.type, 'see'); assert.equal(s.action, 'see'); assert.equal(s.taint, null); assert.deepEqual(s.taint_refs, []);
  assert.equal(s.source.kind, 'owner'); assert.equal(s.source.person_id, null); assert.equal(s.body, r.text);
  assert.deepEqual(s.audience, { kind: 'owner', id: null });
  r = await R({ text: '甲'.repeat(30), limit: 10 }, h.deps);
  assert.equal(r.ok, true); assert.equal(r.text.length, 10); assert.equal(r.text, '甲'.repeat(10)); assert.equal(r.truncated, true);
  r = await R({ text: '短句' }, h.deps);
  assert.equal(r.ok, true); assert.equal(r.text, '短句'); assert.equal(r.truncated, false);
  for (const limit of [501, 0, 1.5, '10', null]) assert.equal((await R({ text: 'x', limit }, h.deps)).why, 'bad-args');
  for (const a of [{ text: '' }, { text: '   ' }, {}, null, 7, { source_type: 'x', text: 'x' }]) assert.equal((await R(a, h.deps)).why, 'bad-args');
  assert.equal((await R({ get text() { throw new Error('b'); } }, h.deps)).why, 'bad-args');
  const n = h.events().length;
  assert.equal((await R({ url: 'https://example.com/a', limit: 0 }, h.deps)).why, 'bad-args');
  assert.equal(h.calls.length, 0); assert.equal(h.events().length, n);
});

test('perchRead：source_type 推断 + 能力闸 + url/path 闸 + see', async (t) => {
  const h = mk(t);
  let r = await R({ url: 'https://example.com/a' }, h.deps);
  assert.equal(r.ok, true); assert.equal(r.source_type, 'url'); assert.equal(r.text, '外部内容'); assert.equal(r.truncated, false);
  assert.deepEqual(h.calls[0], { url: 'https://example.com/a', opts: { operation: 'text' } });
  let s = h.sees().at(-1);
  assert.equal(s.taint, 'untrusted'); assert.deepEqual(s.taint_refs, ['tu1:source']); assert.equal(s.source.kind, 'world'); assert.equal(s.body, '外部内容');
  const rp = { ...h.deps, resolvePath: inWs(h) };
  r = await R({ path: 'notes/a.txt' }, rp); // 相对路径经 resolvePath 落进 workspace
  assert.equal(r.ok, true); assert.equal(r.source_type, 'path'); assert.equal(r.text, '文件内容');
  s = h.sees().at(-1);
  assert.equal(s.taint, null); assert.deepEqual(s.taint_refs, []); assert.equal(s.source.kind, 'world'); assert.equal(s.body, '文件内容');
  r = await R({ path: 'workspace/z.txt' }, h.deps); // resolvePath 缺省：path.resolve(workspaceRoot, p)
  assert.equal(r.ok, true); assert.equal(r.source_type, 'path'); assert.equal(r.text, '文件内容');
  assert.equal((await R({ url: 'https://example.com/a' }, { ...h.deps, capabilities: { web: false, files: true } })).why, 'capability-off');
  assert.equal((await R({ path: 'notes/a.txt' }, { ...rp, capabilities: { web: true, files: false } })).why, 'capability-off');
  assert.equal((await R({ url: 'https://example.com/a' }, { ...h.deps, capabilities: undefined })).why, 'capability-off');
  for (const u of ['ftp://x', 'http://127.0.0.1/']) assert.equal((await R({ url: u }, h.deps)).why, 'bad-url');
  assert.equal((await R({ url: 'https://example.com/a' }, { ...h.deps, authorized: false })).why, 'bad-url');
  const before = h.calls.length;
  await R({ url: 'https://example.com/a' }, { ...h.deps, capabilities: {} });
  assert.equal(h.calls.length, before);
  assert.equal((await R({ url: 'https://example.com/a' }, { ...h.deps, pull: async () => { throw new Error('x'); } })).why, 'pull-failed');
  assert.equal((await R({ url: 'https://example.com/a' }, { ...h.deps, pull: async () => ({ ok: false }) })).why, 'pull-failed');
  assert.equal((await R({ url: 'https://example.com/a' }, { ...h.deps, pull: async () => ({ text: '' }) })).why, 'unreadable');
  assert.equal((await R({ url: 'https://example.com/a' }, { ...h.deps, pull: async () => ({ text: '\uFFFD\uFFFD' }) })).why, 'unreadable');
  assert.equal((await R({ source_type: 'path', path: '../x.txt' }, rp)).why, 'denied');
  assert.equal((await R({ source_type: 'path', path: join(h.dir, 'abs.txt') }, { ...h.deps, resolvePath: (p) => p })).why, 'denied');
  assert.equal((await R({ path: '../x.txt' }, rp)).why, 'denied'); // 只有 path：按 path 走
  assert.equal((await R({ path: '../x.txt', text: '非空' }, rp)).why, 'bad-args'); // 越界又有 text：不猜
  assert.equal((await R({ path: 'notes/a.txt', text: '\uFFFD\uFFFD' }, { ...h.deps, resolvePath() { throw new Error('r'); } })).why, 'bad-args');
  assert.equal((await R({ source_type: 'path', path: 'a.txt' }, { ...rp, readFile: async () => { throw new Error('x'); } })).why, 'unreadable');
  assert.equal((await R({ source_type: 'path', path: 'a.txt' }, { ...rp, readFile: async () => 7 })).why, 'unreadable');
  assert.equal((await R({ source_type: 'path', path: 'a.txt' }, { ...rp, capabilities: undefined })).why, 'capability-off');
});

test('perchWatch：参数/能力/预算/授权闸 + ASR 截 10 分钟 + partial + see', async (t) => {
  const h = mk(t);
  assert.equal((await W({}, h.deps)).why, 'bad-args');
  assert.equal((await W({ url: URLV, frames: 13 }, h.deps)).why, 'bad-args');
  for (const m of [0, 31, 1.5]) assert.equal((await W({ url: URLV, max_minutes: m }, h.deps)).why, 'bad-args');
  assert.equal((await W({ url: URLV, frames: 0 }, h.deps)).why, 'bad-args');
  assert.equal((await W({ url: URLV, transcript_only: 'yes' }, h.deps)).why, 'bad-args');
  assert.equal(h.calls.length, 0); // bad-args 不拉
  assert.equal((await W({ url: 'ftp://x' }, h.deps)).why, 'bad-url');
  assert.equal((await W({ url: 'http://127.0.0.1/' }, h.deps)).why, 'bad-url');
  assert.equal((await W({ url: URLV }, { ...h.deps, capabilities: { web: false } })).why, 'capability-off');
  assert.equal((await W({ url: URLV }, { ...h.deps, capabilities: undefined })).why, 'capability-off');
  assert.equal((await W({ url: URLV }, { ...h.deps, budgetOk: undefined })).why, 'denied');
  assert.equal((await W({ url: URLV }, { ...h.deps, budgetOk: false })).why, 'denied');
  assert.equal((await W({ url: URLV }, { ...h.deps, authorized: false })).why, 'denied');
  let r = await W({ url: URLV, max_minutes: 20, transcript_only: true, frames: 8 }, h.deps);
  assert.deepEqual(h.calls.at(-1), { url: URLV, opts: { operation: 'video', frames: 8, maxMinutes: 10, transcriptOnly: true } });
  assert.equal(r.ok, true); assert.equal(r.text, '外部内容'); assert.equal(r.partial, false); assert.equal(r.truncated, false); assert.match(r.seenId, /^ev-/);
  let s = h.sees().at(-1);
  assert.equal(s.action, 'see'); assert.equal(s.taint, 'untrusted'); assert.deepEqual(s.taint_refs, ['tu1:source']); assert.equal(s.source.kind, 'world'); assert.equal(s.body, '外部内容');
  const long = '甲'.repeat(600);
  r = await W({ url: URLV }, { ...h.deps, pull: async () => ({ text: long, partial: true }) });
  assert.equal(r.ok, true); assert.equal(r.text, long); assert.equal(r.text.length, 600); assert.equal(r.truncated, false); assert.equal(r.partial, true);
  assert.equal(h.sees().at(-1).body.length, 600); // 不截 500
  r = await W({ url: URLV }, { ...h.deps, pull: async () => ({ text: '字幕…', truncated: true }) });
  assert.equal(r.ok, true); assert.equal(r.truncated, true);
  assert.equal((await W({ url: URLV }, { ...h.deps, pull: async () => ({ text: '' }) })).why, 'unreadable');
  assert.equal((await W({ url: URLV }, { ...h.deps, pull: async () => { throw new Error('x'); } })).why, 'pull-failed');
  assert.equal((await W({ url: URLV }, { ...h.deps, pull: async () => ({ ok: false }) })).why, 'pull-failed');
});

test('perchHear：互斥/能力/大小/时长/声纹 + url/path see + 失败', async (t) => {
  const h = mk(t);
  const good = 'notes/a.mp3';
  const dw = (over = {}) => ({ ...h.deps, resolvePath: inWs(h), ...over });
  assert.equal((await H({}, h.deps)).why, 'bad-args');
  assert.equal((await H({ path: good, url: 'https://example.com/a' }, dw())).why, 'bad-args');
  assert.equal((await H({ path: good, max_minutes: 11 }, dw())).why, 'bad-args');
  assert.equal((await H({ path: good, max_minutes: 0 }, dw())).why, 'bad-args');
  assert.equal((await H({ path: good }, dw({ capabilities: { web: true, files: false } }))).why, 'capability-off');
  assert.equal((await H({ url: 'https://example.com/a' }, dw({ capabilities: { web: false, files: true } }))).why, 'capability-off');
  assert.equal((await H({ path: 'x.mp3' }, { ...h.deps, capabilities: undefined })).why, 'capability-off');
  assert.equal((await H({ path: 'x.mp3' }, dw({ resolvePath: (p) => join(h.dir, p) }))).why, 'denied');
  assert.equal((await H({ url: 'ftp://x' }, dw())).why, 'bad-url');
  assert.equal((await H({ url: 'http://127.0.0.1/' }, dw())).why, 'bad-url');
  assert.equal((await H({ url: 'https://example.com/a' }, dw({ budgetOk: undefined }))).why, 'denied');
  assert.equal((await H({ url: 'https://example.com/a' }, dw({ budgetOk: false }))).why, 'denied');
  assert.equal((await H({ url: 'https://example.com/a' }, dw({ authorized: false }))).why, 'denied');
  const big = async () => Buffer.alloc(25 * 1024 * 1024 + 1);
  assert.equal((await H({ path: good }, dw({ readBytes: big }))).why, 'too-large');
  assert.equal((await H({ path: good }, dw({ readBytes: async () => ({ byteLength: 25 * 1024 * 1024 + 1 }) }))).why, 'too-large'); // ArrayBuffer 口径
  assert.equal((await H({ url: 'https://example.com/a' }, dw({ hear: async () => ({ ok: true, text: 'x', sizeBytes: 25 * 1024 * 1024 + 1 }) }))).why, 'too-large');
  assert.equal((await H({ path: good }, dw({ hear: async () => ({ ok: true, text: 'x', durationSec: 601 }) }))).why, 'too-large');
  assert.equal((await H({ path: good }, dw({ hear: async () => ({ ok: true, text: 'x', voiceprint_state: 'x' }) }))).why, 'internal');
  assert.equal((await H({ path: good }, dw({ hear: async () => ({ ok: false }) }))).why, 'pull-failed');
  assert.equal((await H({ path: good }, dw({ hear: async () => { throw new Error('x'); } }))).why, 'pull-failed');
  assert.equal((await H({ path: good }, dw({ readBytes: async () => { throw new Error('x'); } }))).why, 'unreadable');
  h.calls.length = 0;
  let r = await H({ path: good, max_minutes: 5 }, dw());
  assert.equal(r.ok, true); assert.equal(r.text, '转写内容'); assert.equal(r.voiceprint_state, 'owner'); assert.equal(r.partial, false); assert.equal(r.truncated, false);
  assert.deepEqual(h.calls.at(-1), { kind: 'path', path: join(h.root, 'workspace', good), maxMinutes: 5 });
  let s = h.sees().at(-1);
  assert.equal(s.type, 'see'); assert.equal(s.action, 'see'); assert.equal(s.taint, null); assert.deepEqual(s.taint_refs, []); assert.equal(s.source.kind, 'world'); assert.equal(s.body, '转写内容');
  const long = '甲'.repeat(600);
  r = await H({ path: good }, dw({ hear: async () => ({ ok: true, text: long }) }));
  assert.equal(r.ok, true); assert.equal(r.text, long); assert.equal(r.text.length, 600); assert.equal(r.truncated, false); assert.equal(h.sees().at(-1).body.length, 600); // 转写不截 500
  r = await H({ url: 'https://example.com/a.mp3' }, dw({ hear: async (input) => { h.calls.push(input); return { ok: true, text: '转写内容', voiceprint_state: 'other', partial: true, truncated: true }; } }));
  assert.equal(r.ok, true); assert.equal(r.voiceprint_state, 'other'); assert.equal(r.partial, true); assert.equal(r.truncated, true);
  assert.deepEqual(h.calls.at(-1), { kind: 'url', url: 'https://example.com/a.mp3', maxMinutes: 10 });
  s = h.sees().at(-1);
  assert.equal(s.taint, 'untrusted'); assert.deepEqual(s.taint_refs, ['tu1:source']); assert.equal(s.source.kind, 'world');
  r = await H({ path: good }, dw({ hear: async () => ({ ok: true, text: '转写内容' }) }));
  assert.equal(r.ok, true); assert.equal(r.voiceprint_state, null);
  r = await H({ path: 'escape.txt' }, dw({ hear: async () => ({ ok: true, text: '' }) }));
  assert.equal(r.why, 'unreadable');
});

test('失败形状、internal、坏账本、永不 reject、常量冻结', async (t) => {
  const h = mk(t);
  const bads = [null, 7, 'x', [], { get url() { throw new Error('g'); } }, { get text() { throw new Error('g'); } }];
  for (const a of bads) for (const f of [R, W, H]) {
    const r = await f(a, h.deps);
    assert.equal(r.ok, false); assert.equal(typeof r.message, 'string'); assert.ok(M.READ_TOOL_WHY.includes(r.why));
  }
  const argsOf = { [R]: { text: 'x' }, [W]: { url: URLV }, [H]: { path: 'x' } };
  for (const f of [R, W, H]) {
    for (const ds of [{ ...h.deps, file: '' }, { ...h.deps, toolUseId: undefined }, { ...h.deps, toolUseId: '' }, null]) {
      const r = await f(argsOf[f], ds);
      assert.equal(r.ok, false); assert.equal(r.why, 'internal');
    }
  }
  const h2 = mk(t);
  writeFileSync(h2.file, '{bad\n');
  assert.equal((await R({ text: 'x' }, h2.deps)).why, 'internal');
  assert.equal((await R({ text: 'x' }, { ...h.deps, now: 5 })).why, 'internal');
  assert.ok(Object.isFrozen(M.READ_TOOL_WHY));
  for (const why of ['bad-args', 'denied', 'capability-off', 'bad-url', 'pull-failed', 'unreadable', 'too-large', 'internal',
    'not-configured', 'no-ffmpeg', 'no-asr', 'no-image-channel', 'no-image-model', 'no-service', 'prepare-failed', 'empty-audio',
    'transcribe-failed', 'download-failed', 'hear-failed', 'decode-failed', 'save-failed', 'extract-failed', 'network', 'timeout',
    'http', 'bad-response', 'no-stream', 'unsupported', 'transcript-only', 'no-wbi', 'risk', 'api-error', 'no-duration', 'empty-text']) assert.ok(M.READ_TOOL_WHY.includes(why), why);
  assert.equal(new Set(M.READ_TOOL_WHY).size, M.READ_TOOL_WHY.length);
  assert.equal(M.READ_LIMIT_DEFAULT, 500); assert.equal(M.READ_LIMIT_MAX, 500); assert.equal(M.READ_LIMIT_MAX, TEXT_LIMIT_CHARS);
  assert.equal(M.WATCH_FRAMES_MAX, 12); assert.equal(M.WATCH_FRAMES_MAX, FRAME_BUDGET.storyboardCells);
  assert.equal(M.WATCH_MINUTES_DEFAULT, 10); assert.equal(M.WATCH_MINUTES_MAX, 30); assert.equal(M.WATCH_ASR_CUT_MIN, 10);
  assert.equal(M.HEAR_MINUTES_MAX, 10); assert.equal(M.HEAR_BYTES_MAX, 25 * 1024 * 1024);
  assert.equal(M.HEAR_VOICEPRINT_STATES, VOICEPRINT_STATES); assert.ok(Object.isFrozen(VOICEPRINT_STATES));
  assert.deepEqual([...M.HEAR_VOICEPRINT_STATES], ['owner', 'other', 'uncertain']);
  const f = await R({ text: '' }, h.deps);
  assert.deepEqual(Object.keys(f).sort(), ['message', 'ok', 'why']); assert.equal(f.ok, false);
});

test('perchWatch：透传图片附件引用（过滤坏项）；没有图片时不加 images 字段', async (t) => {
  const h = mk(t);
  const ref = { attachmentId: 'att-1', mediaType: 'image/jpeg', bytes: 10 };
  let r = await W({ url: URLV, frames: 4 }, { ...h.deps, pull: async () => ({ text: '看了画面', partial: false, images: [ref, null, 'x', { attachmentId: 'att-2' }] }) });
  assert.equal(r.ok, true); assert.equal(r.partial, false);
  assert.deepEqual(r.images, [ref, { attachmentId: 'att-2' }]);
  assert.equal(h.sees().at(-1).body, '看了画面');
  r = await W({ url: URLV }, { ...h.deps, pull: async () => ({ text: '只有字', partial: true, images: [] }) });
  assert.equal(r.ok, true); assert.equal('images' in r, false);
});

test('perchWatch：画面元信息（storyboard/coverage/transcriptSource/hasVisual）一并透传', async (t) => {
  const h = mk(t);
  const ref = { attachmentId: 'att-9', mediaType: 'image/jpeg', bytes: 12 };
  const storyboard = { cells: [{ cell: 1, frameNo: 1, t: 5, timecode: '00:05' }], grid: { cols: 1, rows: 1 }, width: 332, height: 252, missingCells: [] };
  const r = await W({ url: URLV, frames: 1 }, { ...h.deps, pull: async () => ({ text: '画面与字幕', partial: false, images: [ref], hasVisual: true, transcriptSource: 'subtitle', storyboard, coverage: { minutes: 10, cells: 1 } }) });
  assert.equal(r.ok, true); assert.deepEqual(r.images, [ref]); assert.equal(r.hasVisual, true);
  assert.equal(r.transcriptSource, 'subtitle'); assert.deepEqual(r.storyboard, storyboard); assert.deepEqual(r.coverage, { minutes: 10, cells: 1 });
});


test('G16：pull/hear 的真实失败原因与消息透传；readFile/readBytes 的对象错误区分 too-large/denied/not-configured', async (t) => {
  const h = mk(t);
  let r = await R({ url: 'https://example.com/a' }, { ...h.deps, pull: async () => ({ ok: false, why: 'network', message: '网络断了' }) });
  assert.deepEqual(r, { ok: false, why: 'network', message: '网络断了' });
  r = await R({ url: 'https://example.com/a' }, { ...h.deps, pull: async () => ({ ok: false, why: 'not-a-known-why', message: '细节' }) });
  assert.deepEqual(r, { ok: false, why: 'pull-failed', message: '细节' });
  for (const why of ['no-asr', 'transcribe-failed', 'download-failed', 'timeout', 'http', 'bad-response']) {
    r = await R({ url: 'https://example.com/a' }, { ...h.deps, pull: async () => ({ ok: false, why, message: '拉取失败' }) });
    assert.deepEqual(r, { ok: false, why, message: '拉取失败' }, why);
    r = await W({ url: URLV }, { ...h.deps, pull: async () => ({ ok: false, why, message: '拉取失败' }) });
    assert.deepEqual(r, { ok: false, why, message: '拉取失败' }, 'watch ' + why);
  }
  const rp = { ...h.deps, resolvePath: inWs(h) };
  for (const why of ['too-large', 'denied', 'not-configured']) {
    r = await R({ path: 'notes/a.txt' }, { ...rp, readFile: async () => ({ ok: false, why, message: '读文件失败' }) });
    assert.deepEqual(r, { ok: false, why, message: '读文件失败' }, 'read ' + why);
    r = await H({ path: 'notes/a.mp3' }, { ...rp, readBytes: async () => ({ ok: false, why, message: '读音频失败' }) });
    assert.deepEqual(r, { ok: false, why, message: '读音频失败' }, 'hear ' + why);
  }
  r = await R({ path: 'notes/a.txt' }, { ...rp, readFile: async () => ({ ok: false, why: 'too-large' }) });
  assert.deepEqual(r, { ok: false, why: 'too-large', message: '文件太大了，读不了' });
  r = await H({ path: 'notes/a.mp3' }, { ...rp, readBytes: async () => ({ ok: false, why: 'too-large' }) });
  assert.deepEqual(r, { ok: false, why: 'too-large', message: '文件太大了，听不了' });
  r = await H({ path: 'notes/a.mp3' }, { ...rp, hear: async () => ({ ok: false, why: 'no-asr', message: '没有转写服务' }) });
  assert.deepEqual(r, { ok: false, why: 'no-asr', message: '没有转写服务' });
  r = await H({ url: 'https://example.com/a.mp3' }, { ...rp, hear: async () => ({ ok: false, why: 'hear-failed', message: '转写失败' }) });
  assert.deepEqual(r, { ok: false, why: 'hear-failed', message: '转写失败' });
});

test('G15：see 事件受众跟随依赖注入的当前受众，坏受众回落 owner', async (t) => {
  const h = mk(t);
  let r = await R({ text: '群里的内容' }, { ...h.deps, audience: { kind: 'group', id: ' g1 ' } });
  assert.equal(r.ok, true);
  assert.deepEqual(h.sees().at(-1).audience, { kind: 'group', id: 'g1' });
  r = await R({ text: '私聊内容' }, { ...h.deps, audience: { kind: 'person', id: 'p1' } });
  assert.equal(r.ok, true);
  assert.deepEqual(h.sees().at(-1).audience, { kind: 'person', id: 'p1' });
  for (const bad of [null, { kind: 'group', id: '' }, { kind: 'person', id: '  ' }, { kind: 'other', id: 'x' }]) {
    r = await R({ text: '兜底内容' }, { ...h.deps, audience: bad });
    assert.equal(r.ok, true);
    assert.deepEqual(h.sees().at(-1).audience, { kind: 'owner', id: null });
  }
  r = await H({ path: 'notes/a.mp3' }, { ...h.deps, audience: { kind: 'group', id: 'g2' }, resolvePath: inWs(h) });
  assert.equal(r.ok, true);
  assert.deepEqual(h.sees().at(-1).audience, { kind: 'group', id: 'g2' });
});

test('perchWatch：本地 path / file:// 可看视频（不占上网总闸、不标 untrusted），不存在/关 files/同时给两个都拒', async (t) => {
  const h = mk(t);
  const vid = join(h.dir, 'demo.mp4');
  writeFileSync(vid, 'fake-video');
  let r = await W({ path: vid, frames: 2, max_minutes: 3 }, { ...h.deps, worldEnabled: false });
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls.at(-1), { url: vid, opts: { operation: 'video', frames: 2, maxMinutes: 3, transcriptOnly: false } });
  assert.equal(h.sees().at(-1).taint, null);
  assert.deepEqual(h.sees().at(-1).taint_refs, []);
  const fileUrl = pathToFileURL(vid).href;
  r = await W({ url: fileUrl }, h.deps);
  assert.equal(r.ok, true);
  assert.equal(h.calls.at(-1).url, vid);
  r = await W({ url: vid }, h.deps); // 本机路径直接塞 url 也认
  assert.equal(r.ok, true);
  assert.equal(h.calls.at(-1).url, vid);
  assert.equal((await W({ path: join(h.dir, 'missing.mp4') }, h.deps)).why, 'unreadable');
  assert.equal((await W({ path: vid }, { ...h.deps, capabilities: { web: true, files: false } })).why, 'capability-off');
  assert.equal((await W({ path: vid, url: URLV }, h.deps)).why, 'bad-args');
  assert.equal((await W({ path: 123 }, h.deps)).why, 'bad-args');
});

test('perchWatch：粗看默认不固定 12 格（不传 frames）；from/to 细看某段默认 8 格、只带范围', async (t) => {
  const h = mk(t);
  let r = await W({ url: URLV }, h.deps);
  assert.equal(r.ok, true);
  assert.equal('frames' in h.calls.at(-1).opts, false, '粗看不传固定 frames，由运行时按时长挑');
  r = await W({ url: URLV, from: 30, to: 45 }, h.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls.at(-1).opts, { operation: 'video', maxMinutes: 10, transcriptOnly: false, frames: 8, fromSec: 30, toSec: 45 });
  r = await W({ url: URLV, from: '00:30', to: '01:15', frames: 4 }, h.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls.at(-1).opts, { operation: 'video', maxMinutes: 10, transcriptOnly: false, frames: 4, fromSec: 30, toSec: 75 });
  r = await W({ url: URLV, from: '1:02:03', to: '1:02:10' }, h.deps);
  assert.equal(r.ok, true);
  assert.equal(h.calls.at(-1).opts.fromSec, 3723);
  assert.equal(h.calls.at(-1).opts.toSec, 3730);
  assert.equal((await W({ url: URLV, from: 10 }, h.deps)).why, 'bad-args');
  assert.equal((await W({ url: URLV, from: 20, to: 10 }, h.deps)).why, 'bad-args');
  assert.equal((await W({ url: URLV, from: 'xx', to: 10 }, h.deps)).why, 'bad-args');
  assert.equal((await W({ url: URLV, from: 0, to: 10, transcript_only: true }, h.deps)).why, 'bad-args');
  assert.equal((await W({ url: URLV, from: 0, to: 10, frames: 13 }, h.deps)).why, 'bad-args');
});
