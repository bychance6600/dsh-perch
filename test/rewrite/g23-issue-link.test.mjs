// G23：只改 links.githubIssue 时，/perch/api/issue-url 生成的新建 issue 链接应指向该仓库，不被默认 links.repo 抢走。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-g23-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const off = () => {};
function mount(t, links) {
  const routes = [];
  const dir = TMP(t);
  const ctx = {
    webServer: { register(r) { routes.push(r); return off; } },
    tools: { register() { return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { const d = fn(); return d; },
  };
  apply(ctx, { settingsRoot: dir, ledgerFile: join(dir, 'events.jsonl'), workspaceRoot: dir, capabilities: {}, links });
  return routes.find((r) => r.path === '/perch/api/issue-url');
}
async function call(route, body = { title: 'Bug', body: '详情描述' }) {
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(v) { if (v !== undefined) this.body = String(v); } };
  await route.handler({ method: 'POST', url: '/perch/api/issue-url', body }, res, { authenticated: true, viewer: 'owner', instanceId: 'o1' });
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
}
const ownerRepo = (url) => { const u = new URL(url); return u.pathname.split('/').slice(1, 3).join('/'); };

test('G23 issue 生成仓库：显式 githubIssue 优先；无效回落 repo；只配 repo/默认仍正常', async (t) => {
  // 只改 githubIssue（含 /issues、尾斜杠、/issues/new）：生成链接指向自定义仓库，不是默认 repo
  for (const issueLink of ['https://github.com/me/perch/issues', 'https://github.com/me/perch/issues/', 'https://github.com/me/perch/issues/new?template=bug.md']) {
    const r = await call(mount(t, { githubIssue: issueLink }));
    assert.equal(r.status, 200, `${issueLink} ${JSON.stringify(r.json)}`);
    assert.equal(ownerRepo(r.json.url), 'me/perch', issueLink);
    assert.ok(r.json.url.startsWith('https://github.com/me/perch/issues/new?title='));
  }
  // 同时改 repo 与 githubIssue：issue 仍按 githubIssue 走
  const both = await call(mount(t, { repo: 'https://github.com/other/update-repo', githubIssue: 'https://github.com/me/perch/issues' }));
  assert.equal(ownerRepo(both.json.url), 'me/perch');
  // 只改 repo：沿用 repo
  const onlyRepo = await call(mount(t, { repo: 'https://github.com/other/update-repo' }));
  assert.equal(ownerRepo(onlyRepo.json.url), 'other/update-repo');
  // githubIssue 不是 GitHub 链接 → 回落显式 repo，再回落默认 repo
  const badWithRepo = await call(mount(t, { repo: 'https://github.com/other/update-repo', githubIssue: 'https://example.com/not-github/issues' }));
  assert.equal(ownerRepo(badWithRepo.json.url), 'other/update-repo');
  const badOnly = await call(mount(t, { githubIssue: 'javascript:alert(1)' }));
  assert.equal(ownerRepo(badOnly.json.url), 'bychance6600/dsh-perch');
  // 完全没配置：默认仓库
  const none = await call(mount(t, undefined));
  assert.equal(ownerRepo(none.json.url), 'bychance6600/dsh-perch');
});
