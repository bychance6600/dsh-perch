import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DIAG_EXCLUDED, PACK_SECTIONS, ABOUT_FIELDS, buildDiagnosticPreview, exportDiagnosticBundle, aboutInfo, issueNewUrl } from '../../src/aboutfeedback.js';

const SRC = { version: '0.1.0', os: 'win32', arch: 'x64', node: '24', errorCode: 'E1', errorCodes: ['E1', 2], logLines: ['hello {"token":"abc"} sk-abcdef123456'], generatedAt: '2026-12-16T00:00:00.000Z' };
const EXTRA = { accountId: 'acc-998877', token: 'secret-tok', body: '私聊正文', ownerDm: [{ text: '私聊内容' }], viewRecords: [{ id: 'vr-1' }], path: 'C:\\Users\\me\\x', username: 'alice', ledger: 'LEDGER-X' };
const LEAKS = ['acc-998877', 'secret-tok', '私聊正文', '私聊内容', 'vr-1', 'C:\\Users\\me\\x', 'alice', 'LEDGER-X'];

test('域1 buildDiagnosticPreview：白名单/分类/大小/脱敏/固定排除名', () => {
  assert.deepEqual([...DIAG_EXCLUDED], ['accounts', 'credentials', 'ledger', 'body', 'transcript', 'paths', 'username', 'voiceprint', 'media', 'transcripts', 'installId', 'rawPayload', 'ownerDm', 'viewRecords']);
  assert.ok(Object.isFrozen(DIAG_EXCLUDED));
  assert.deepEqual(PACK_SECTIONS.map((s) => s.key), ['version', 'os', 'arch', 'node', 'errorCode', 'errorCodes', 'logLines', 'generatedAt']);
  assert.equal(PACK_SECTIONS.find((s) => s.key === 'logLines').category, '脱敏日志');
  assert.deepEqual([...ABOUT_FIELDS], ['version', 'system']);
  const r = buildDiagnosticPreview({ ...SRC, ...EXTRA });
  assert.equal(r.ok, true);
  const p = r.preview;
  assert.deepEqual(p.fields.map((f) => f.key), PACK_SECTIONS.map((s) => s.key));
  assert.deepEqual(p.fields.map((f) => f.category), PACK_SECTIONS.map((s) => s.category));
  assert.ok(p.fields.every((f) => f.present === true && f.sizeBytes > 0));
  assert.equal(p.fields[0].sizeBytes, Buffer.byteLength(JSON.stringify('0.1.0'), 'utf8'));
  assert.deepEqual(p.included, ['version', 'os', 'arch', 'node', 'errorCode', 'errorCodes', 'logLines', 'generatedAt']);
  assert.deepEqual(p.excluded, [...DIAG_EXCLUDED]);
  assert.equal(p.generatedAt, SRC.generatedAt);
  assert.equal(p.sizeBytes, Buffer.byteLength(JSON.stringify(p.pack), 'utf8'));
  assert.deepEqual(Object.keys(p.pack).sort(), [...p.included].sort());
  assert.ok(p.previewText.includes('logLines:'));
  assert.equal(p.previewText.includes('abc'), false, 'token 值已脱敏');
  assert.equal(p.pack.logLines.join('\n').includes('abc'), false);
  assert.equal(p.pack.logLines.join('\n').includes('sk-abcdef123456'), false);
  const all = JSON.stringify(p) + p.previewText;
  for (const v of LEAKS) assert.equal(all.includes(v), false, `泄漏 ${v}`);
  for (const k of ['accountId', 'body', 'ownerDm', 'viewRecords', 'path', 'username', 'ledger']) assert.equal(JSON.stringify(p.pack).includes(k), false, `非白名单键 ${k}`);
  // 缺省字段：present=false、sizeBytes=0、included 只列实际进包的键
  const part = buildDiagnosticPreview({ version: '1', os: 'linux' });
  assert.equal(part.ok, true);
  assert.deepEqual(part.preview.included, ['version', 'os']);
  assert.deepEqual(part.preview.fields.filter((f) => f.present).map((f) => f.key), ['version', 'os']);
  assert.ok(part.preview.fields.filter((f) => !f.present).every((f) => f.sizeBytes === 0));
  assert.deepEqual(part.preview.redactedLogs, []);
  assert.equal(part.preview.generatedAt, null);
  // 坏输入
  for (const x of [undefined, null, [], 'x', 7, { logLines: 'x' }, { errorCodes: {} }]) {
    assert.deepEqual(buildDiagnosticPreview(x), { ok: false, why: 'bad-args' });
  }
});

test('域2 exportDiagnosticBundle：未确认不写/确认写本地/坏 preview/坏 io', async () => {
  const { preview } = buildDiagnosticPreview({ ...SRC, ...EXTRA });
  let calls = 0, written = '';
  const wf = async (c) => { calls++; written = c; };
  assert.deepEqual(await exportDiagnosticBundle({ preview, confirm: false, writeFile: wf }), { ok: false, why: 'not-confirmed' });
  assert.deepEqual(await exportDiagnosticBundle({ preview, writeFile: wf }), { ok: false, why: 'not-confirmed' });
  assert.deepEqual(await exportDiagnosticBundle({ preview, confirm: 'true', writeFile: wf }), { ok: false, why: 'not-confirmed' });
  assert.equal(calls, 0);
  const ok = await exportDiagnosticBundle({ preview, confirm: true, writeFile: wf, now: 'x' });
  assert.equal(ok.ok, true); assert.equal(ok.saved, true); assert.equal(ok.sizeBytes, Buffer.byteLength(written, 'utf8'));
  assert.equal(calls, 1);
  const parsed = JSON.parse(written);
  assert.deepEqual(Object.keys(parsed).sort(), [...preview.included].sort());
  for (const v of LEAKS) assert.equal(written.includes(v), false, `导出泄漏 ${v}`);
  assert.equal(written.includes('ownerDm'), false); assert.equal(written.includes('viewRecords'), false);
  // writeFile 收到的是包 JSON，不是 preview JSON
  assert.equal('fields' in parsed, false); assert.equal('excluded' in parsed, false);
  // preview 坏 → not-preview，且不调 writeFile
  const forged = { ...preview, pack: { ...preview.pack, body: '伪造正文', token: 'fake-tok' } };
  let forgedOut = '';
  const fok = await exportDiagnosticBundle({ preview: forged, confirm: true, writeFile: ((c) => { forgedOut = c; }) });
  assert.equal(fok.ok, true);
  assert.equal(forgedOut.includes('伪造正文'), false); assert.equal(forgedOut.includes('fake-tok'), false, '写出前按白名单再清洗');
  calls = 0;
  for (const badPreview of [undefined, null, {}, { pack: {} }, 'x', { ...preview, fields: 'x' }, { ...preview, pack: [] }]) {
    assert.deepEqual(await exportDiagnosticBundle({ preview: badPreview, confirm: true, writeFile: wf }), { ok: false, why: 'not-preview' });
  }
  assert.equal(calls, 0);
  assert.deepEqual(await exportDiagnosticBundle({ preview, confirm: true }), { ok: false, why: 'io' });
  assert.deepEqual(await exportDiagnosticBundle({ preview, confirm: true, writeFile: () => { throw new Error('disk'); } }), { ok: false, why: 'io' });
  assert.deepEqual(await exportDiagnosticBundle({ preview, confirm: true, writeFile: async () => { throw new Error('disk'); } }), { ok: false, why: 'io' });
  assert.deepEqual(await exportDiagnosticBundle(null), { ok: false, why: 'bad-args' });
});

test('域2 aboutInfo：白名单/链接合法才出现/坏输入不抛', () => {
  const r = aboutInfo({ version: 'v'.repeat(60), system: { os: 'win32', arch: 'x64', node: '24', extra: 'secret' }, links: { qqGroup: 'https://qm.qq.com/q/abc', githubIssue: 'https://github.com/me/perch/issues', repo: 'https://github.com/me/perch', evil: 'https://x.example' }, now: 'x' });
  assert.equal(r.ok, true);
  assert.equal(r.info.version.length, 40);
  assert.deepEqual(r.info.system, { os: 'win32', arch: 'x64', node: '24' });
  assert.deepEqual(r.info.links, { githubIssue: 'https://github.com/me/perch/issues', qqGroup: 'https://qm.qq.com/q/abc', repo: 'https://github.com/me/perch' });
  assert.equal(r.info.versionLabel, '版本 ' + r.info.version);
  assert.equal(r.info.updateMode, 'link-only');
  for (const links of [{}, { qqGroup: 'javascript:alert(1)', githubIssue: 'https://gitlab.com/a/b' }, { qqGroup: 'ftp://x', githubIssue: 'javascript:x' }, { githubIssue: 'https://github.com.evil.com/a', qqGroup: '' }, { githubIssue: 'https://user@github.com/a/b' }, null, 'x']) {
    assert.deepEqual(aboutInfo({ version: '1', links }).info.links, {});
  }
  const q = aboutInfo({ version: '1', links: { qqGroup: 'http://example.com/q' } });
  assert.deepEqual(q.info.links, { qqGroup: 'http://example.com/q' });
  assert.equal('githubIssue' in q.info.links, false, '没配就不装成功');
  const s = aboutInfo({ version: 7, system: { os: 1, arch: null }, links: { repo: 'https://github.com/me/perch' } });
  assert.deepEqual(s.info.system, { os: '', arch: '', node: '' });
  assert.equal(s.info.links.repo, 'https://github.com/me/perch');
  for (const x of [undefined, null, 'x', [], 7, { get version() { throw new Error('x'); } }, { links: { get qqGroup() { throw new Error('x'); } } }]) {
    const b = aboutInfo(x); assert.equal(b.ok, true); assert.equal(b.info.updateMode, 'link-only'); assert.equal(typeof b.info.version, 'string');
  }
});

test('域2/3 issueNewUrl：只预填 URL；截断与 encode；不附包；坏参', () => {
  const title = '标题 & bug ' + 'x'.repeat(200), body = '正文 "quote" & ' + 'y'.repeat(2500);
  const r = issueNewUrl({ repoUrl: 'https://github.com/me/perch/', title, body, labels: ['bug', 'help wanted', ''] });
  assert.equal(r.ok, true);
  assert.ok(r.url.startsWith('https://github.com/me/perch/issues/new?title='));
  const u = new URL(r.url);
  assert.equal(u.origin + u.pathname, 'https://github.com/me/perch/issues/new');
  assert.equal(u.searchParams.get('title'), title.slice(0, 120));
  assert.equal(u.searchParams.get('body'), body.slice(0, 2000));
  assert.equal(u.searchParams.get('labels'), 'bug,help wanted');
  assert.equal(r.url.includes('"'), false);
  const git = issueNewUrl({ repoUrl: 'https://github.com/me/perch.git', title: 't', body: 'b' });
  assert.ok(git.ok && git.url.startsWith('https://github.com/me/perch/issues/new?'));
  assert.equal(git.url.includes('labels='), false);
  const packed = issueNewUrl({ repoUrl: 'https://github.com/me/perch', title: 't', body: 'b', pack: { logLines: ['LOG-LINE'] }, preview: { x: 'LOG-LINE' } });
  assert.equal(decodeURIComponent(packed.url).includes('LOG-LINE'), false, 'URL 只含传入 title/body');
  for (const repoUrl of ['https://gitlab.com/me/perch', 'http://github.com/me/perch', 'https://github.com/me', 'https://github.com/me/perch/extra', 'https://github.com/me/perch/issues', 'javascript:alert(1)', '', null, 7]) {
    assert.deepEqual(issueNewUrl({ repoUrl, title: 't', body: 'b' }), { ok: false, why: 'bad-args' });
  }
  for (const [t, b] of [[undefined, 'b'], ['t', undefined], ['', 'b'], ['   ', 'b'], ['t', '  '], [7, 'b'], ['t', {}]]) {
    assert.deepEqual(issueNewUrl({ repoUrl: 'https://github.com/me/perch', title: t, body: b }), { ok: false, why: 'bad-args' });
  }
  const emoji = String.fromCodePoint(0x1F600);
  const te = issueNewUrl({ repoUrl: 'https://github.com/me/perch', title: 'a'.repeat(119) + emoji + 'z', body: 'b' });
  assert.equal(te.ok, true); assert.equal(new URL(te.url).searchParams.get('title'), 'a'.repeat(119) + emoji, '119 ASCII + emoji 完整保留');
  const te2 = issueNewUrl({ repoUrl: 'https://github.com/me/perch', title: 'a'.repeat(119) + emoji, body: 'b' });
  assert.equal(te2.ok, true);
  const be = issueNewUrl({ repoUrl: 'https://github.com/me/perch', title: 't', body: 'c'.repeat(1999) + emoji + 'x' });
  assert.equal(be.ok, true); assert.equal(new URL(be.url).searchParams.get('body'), 'c'.repeat(1999) + emoji, 'body 边界 emoji 完整保留');
  for (const x of [undefined, null, 'x', [], 7]) assert.deepEqual(issueNewUrl(x), { ok: false, why: 'bad-args' });
  const th = issueNewUrl({ repoUrl: 'https://github.com/me/perch', title: 't', body: 'b', get labels() { throw new Error('x'); } });
  assert.equal(th.ok, false);
});

test('域3 静态隔离：无网络调用、不碰 lib、导出只写注入 writeFile', () => {
  const src = readFileSync(new URL('../../src/aboutfeedback.js', import.meta.url), 'utf8');
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|WebSocket|https?\.request|net\.connect|child_process|node:http|node:https|node:net/.test(src), false);
  assert.equal(/\blib\//.test(src), false);
  assert.equal(/writeFileSync|appendFile|createWriteStream/.test(src), false);
  const api = readFileSync(new URL('../../src/diagpack.js', import.meta.url), 'utf8');
  assert.ok(api.includes('DIAG_ALLOWED_FIELDS'));
  for (const name of ['buildDiagnosticPreview', 'exportDiagnosticBundle', 'aboutInfo', 'issueNewUrl']) assert.ok(src.includes('export ' + (name === 'aboutInfo' || name === 'issueNewUrl' ? 'function ' : 'async function ') + name) || src.includes('export function ' + name));
});
