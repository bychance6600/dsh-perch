// B 站 perch_look 真采集（wire/world-runtime·B）：公开只读接口 → normalizeItem → filterRoamItems → lookintake；
// 注入 fake fetch 覆盖 home/rank/search/video/comments；坏响应/HTTP 错/超时 → ok:false 不记账不扣配额；只读不带 cookie。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { apply } from '../../plugin/index.js';
import { createBilibiliCollector, createWorldLook, mapBiliVideo, mapBiliComment, parseBiliDuration, stripHtml, biliVideoIdOf, mixinKey, signQuery, BILI_API, BILI_UA, cookieHeaderValue } from '../../src/worldlook.js';
import { perchLook } from '../../src/toollook.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { ensureSecretKey, writeSecretField } from '../../src/secretstore.js';
import { readEvents } from '../../src/snapshot.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-worldlook-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const BV = 'BV1xx411c7mD';
const WBI = { mk: '', at: 0 };
function mkCtx(reg) { return { webServer: { register: () => () => {} }, effect(fn) { return fn(); }, tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} } }; }
const J = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });

function fakeNet(calls = []) {
  const navItem = { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' };
  const listVideo = { bvid: BV, aid: 114514, title: '首页一条 &amp; 正常视频', duration: 123, owner: { name: '首页UP', mid: 1 }, stat: { view: 5000, like: 300, reply: 20, danmaku: 10 }, pic: '//i0.hdslb.com/cover1.jpg', desc: '首页简介 剧透 在这里', tname: '知识' };
  const rankVideo = { ...listVideo, bvid: 'BV1yy411c7mE', aid: 114515, title: '排行榜一条', owner: { name: '榜单UP' }, stat: { view: 9000, like: 800 } };
  const searchVideo = { type: 'video', bvid: 'BV1zz411c7mF', aid: 114516, title: '<em class="keyword">猫</em> &amp; 狗 的日常', author: '搜索UP', duration: '13:05', play: '12345', like: '678', pic: '//i0.hdslb.com/cover2.jpg', description: '搜索简介', tag: '猫', tname: '动物' };
  const viewData = { bvid: 'BV1aa411c7mG', aid: 777000, title: '详情标题', desc: '详情简介 第一行\n第二行', duration: 305, owner: { name: '详情UP' }, stat: { view: 7777, like: 88, reply: 3 }, pic: 'http://i0.hdslb.com/cover3.jpg', pages: [{ cid: 5550001 }], pubdate: 1766000000 };
  const replies = { code: 0, data: { page: { count: 3 }, replies: [
    { rpid: 9001, like: 120, member: { uname: '热评甲' }, content: { message: '说得 &lt;好&gt;' }, rcount: 2, ctime: 1 },
    { rpid: 9002, like: 9, member: { uname: '热评乙' }, content: { message: '第二条评论' }, rcount: 0, ctime: 2 },
    { rpid: 9003, like: 0, member: { uname: '空评论' }, content: { message: '' } },
  ] } };
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: { ...(init.headers || {}) }, method: init.method || 'GET' });
    const u = new URL(url);
    const p = u.pathname;
    if (p === '/x/web-interface/popular') return J({ code: 0, message: '0', data: { list: [listVideo, rankVideo] } });
    if (p === '/x/web-interface/ranking/v2') return J({ code: 0, data: { list: [rankVideo, listVideo] } });
    if (p === '/x/web-interface/nav') return J({ code: -101, data: { wbi_img: navItem } });
    if (p === '/x/web-interface/search/all/v2') return J({ code: 0, data: { result: [
      { result_type: 'media_bangumi', data: [{ season_id: 1, title: '番剧不是视频' }] },
      { result_type: 'video', data: [searchVideo] },
    ] } });
    if (p === '/x/web-interface/view') {
      if (u.searchParams.get('aid') === '777000' || u.searchParams.get('bvid') === 'BV1aa411c7mG') return J({ code: 0, data: viewData });
      if (u.searchParams.get('bvid') === BV) return J({ code: 0, data: { ...listVideo, pages: [{ cid: 111 }] } });
      return J({ code: -404, message: '啥都木有' });
    }
    if (p === '/x/v2/reply') {
      if (u.searchParams.get('oid') === '777000' || u.searchParams.get('oid') === '114514') return J(replies);
      return J({ code: 0, data: { page: { count: 0 }, replies: null } });
    }
    return { ok: false, status: 404, text: async () => '' };
  };
  return { fetchImpl, viewData, listVideo, replies };
}

test('B 站映射纯函数：标题去标签/实体、时长解析、BV/av 识别、WBI mixin/sign、mapBiliVideo/mapBiliComment', () => {
  assert.equal(stripHtml('<em class="keyword">猫</em> &amp; 狗 &lt;3 &#x1F600; &nbsp;'), '猫 & 狗 <3 😀');
  assert.deepEqual([parseBiliDuration(123), parseBiliDuration('13:05'), parseBiliDuration('1:02:03'), parseBiliDuration('12:5'), parseBiliDuration('--'), parseBiliDuration('12:345')], [123, 785, 3723, 725, null, null]);
  assert.deepEqual(biliVideoIdOf(`https://www.bilibili.com/video/${BV}/?spm=x`), { bvid: BV });
  assert.deepEqual(biliVideoIdOf('av12345'), { aid: 12345 });
  assert.deepEqual(biliVideoIdOf('https://m.bilibili.com/video.html?bvid=BV1zz411c7mF'), { bvid: 'BV1zz411c7mF' });
  assert.equal(biliVideoIdOf('not a video'), null);
  const mk = mixinKey('7cd084941338484aae1ad9425b84077c', '4932caff0ff746eab6f01bf08b70ac45');
  assert.equal(mk.length, 32); assert.equal(mk, 'ea1db124af3c7062474693fa704f4ff8');
  const q = signQuery({ search_type: 'video', keyword: '猫 狗!' }, mk, 1700000000);
  assert.ok(q.includes('wts=1700000000')); assert.ok(/w_rid=[0-9a-f]{32}$/.test(q));
  const q0 = q.split('&w_rid=')[0];
  assert.equal(q.split('&w_rid=')[1], createHash('md5').update(q0 + mk).digest('hex'));
  const it = mapBiliVideo({ bvid: BV, aid: 1, title: '题', duration: '02:03', author: 'U', play: '999', like: '8', pic: '//i0.hdslb.com/p.jpg', description: '简' });
  assert.deepEqual([it.id, it.source, it.url, it.author, it.uploader, it.durationSec, it.views, it.likes, it.cover, it.desc, it.extra.bvid, it.extra.aid], [BV, 'bilibili', `https://www.bilibili.com/video/${BV}`, 'U', 'U', 123, 999, 8, 'https://i0.hdslb.com/p.jpg', '简', BV, 1]);
  assert.equal(mapBiliVideo(null), null); assert.equal(mapBiliVideo({ title: '无 id' }), null);
  const c = mapBiliComment({ rpid: 9001, like: 12, member: { uname: '甲' }, content: { message: '评 &amp; 论' } }, 777000);
  assert.deepEqual([c.id, c.source, c.title, c.author, c.durationSec, c.url, c.extra], ['bili-comment:777000:9001', 'bilibili', '评 & 论', '甲', null, undefined, { kind: 'comment', aid: 777000, rpid: 9001, likes: 12 }]);
  assert.equal(mapBiliComment({ rpid: 1, content: { message: '' } }, 1), null);
});

test('B 站采集器：home/rank/search/video/comments 五动作真解析；只读 GET、普通浏览器 UA、未登录不带 cookie', async () => {
  const calls = []; const { fetchImpl } = fakeNet(calls);
  const look = createBilibiliCollector({ fetchImpl, wbiCache: WBI, now: () => 1700000000000 });
  // home → popular
  let r = await look({ source: 'bilibili', what: 'home', limit: 5 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), [BV, 'BV1yy411c7mE']);
  assert.deepEqual([r.items[0].title, r.items[0].author, r.items[0].durationSec, r.items[0].extra.views, r.items[0].extra.likes], ['首页一条 & 正常视频', '首页UP', 123, 5000, 300]);
  assert.equal(r.items[0].views, 5000); assert.equal(r.items[0].likes, 300); assert.equal(r.items[0].desc, '首页简介 剧透 在这里');
  assert.ok(calls.at(-1).url.startsWith(`${BILI_API}/x/web-interface/popular?`));
  // rank → ranking/v2
  r = await look({ source: 'bilibili', what: 'rank', limit: 2 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['BV1yy411c7mE', BV]);
  assert.ok(calls.at(-1).url.startsWith(`${BILI_API}/x/web-interface/ranking/v2?rid=0&type=all`));
  // hot 作为 rank 别名（B站无独立热榜 action；tool schema 里有 hot）
  r = await look({ source: 'bilibili', what: 'hot', limit: 2 }); assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['BV1yy411c7mE', BV]); assert.ok(calls.at(-1).url.startsWith(`${BILI_API}/x/web-interface/ranking/v2?rid=0&type=all`));
  // search → nav(WBI) + search/all/v2 的 video 模块
  const before = calls.length;
  r = await look({ source: 'bilibili', what: 'search', query: '猫 狗', limit: 4 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['BV1zz411c7mF']);
  assert.deepEqual([r.items[0].title, r.items[0].author, r.items[0].durationSec, r.items[0].views, r.items[0].likes, r.items[0].cover, r.items[0].desc], ['猫 & 狗 的日常', '搜索UP', 785, 12345, 678, 'https://i0.hdslb.com/cover2.jpg', '搜索简介']);
  const newCalls = calls.slice(before);
  assert.equal(newCalls.length, 2); assert.ok(newCalls[0].url.includes('/x/web-interface/nav')); assert.ok(newCalls[1].url.includes('/x/web-interface/search/all/v2?'));
  const sq = new URL(newCalls[1].url);
  assert.deepEqual([sq.searchParams.get('keyword'), sq.searchParams.get('wts'), /^[0-9a-f]{32}$/.test(sq.searchParams.get('w_rid') || '')], ['猫 狗', String(Math.floor(1700000000000 / 1000)), true]);
  // 第二次 search 复用 WBI 缓存（不再打 nav）
  const b2 = calls.length;
  r = await look({ source: 'bilibili', what: 'search', query: '猫', limit: 4 });
  assert.deepEqual([r.ok, calls.length - b2, calls.at(-1).url.includes('/x/web-interface/nav')], [true, 1, false]);
  // video → view?bvid
  r = await look({ source: 'bilibili', what: 'video', id: `https://www.bilibili.com/video/BV1aa411c7mG/?spm=x`, limit: 3 });
  assert.equal(r.ok, true); assert.equal(r.items.length, 1);
  assert.deepEqual([r.items[0].id, r.items[0].title, r.items[0].author, r.items[0].durationSec, r.items[0].views, r.items[0].likes, r.items[0].desc, r.items[0].extra.cid, r.items[0].extra.replyCount], ['BV1aa411c7mG', '详情标题', '详情UP', 305, 7777, 88, '详情简介 第一行 第二行', 5550001, 3]);
  // comments → view(aid) 取 aid + reply?type=1&oid=aid（BV 号输入）
  const b3 = calls.length;
  r = await look({ source: 'bilibili', what: 'comments', id: 'BV1aa411c7mG', limit: 5 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['bili-comment:777000:9001', 'bili-comment:777000:9002']);
  assert.deepEqual([r.items[0].title, r.items[0].author, r.items[0].extra.likes, r.items[0].url, r.items[1].title], ['说得 <好>', '热评甲', 120, undefined, '第二条评论']);
  assert.deepEqual(calls.slice(b3).map((c) => new URL(c.url).pathname), ['/x/web-interface/view', '/x/v2/reply']);
  const replyUrl = new URL(calls.at(-1).url);
  assert.deepEqual([replyUrl.searchParams.get('type'), replyUrl.searchParams.get('oid'), replyUrl.searchParams.get('sort'), replyUrl.searchParams.get('ps')], ['1', '777000', '2', '5']);
  // comments 传纯 aid 时直接 reply
  const b4 = calls.length; r = await look({ source: 'bilibili', what: 'comments', id: '114514', limit: 3 });
  assert.deepEqual([r.ok, r.items.length, calls.length - b4], [true, 2, 1]);
  // 只读、无 cookie
  assert.ok(calls.every((c) => c.method === 'GET' && !Object.keys(c.headers).some((k) => k.toLowerCase() === 'cookie')));
  assert.ok(calls.every((c) => c.headers['user-agent'] === BILI_UA && c.headers.referer === 'https://www.bilibili.com/'));
});

test('B 站采集器：坏响应 / HTTP 错 / 超时 / JSON 非对象 / 业务码失败 / 空评论 → {ok:false} 永不抛', async () => {
  const mk = (fetchImpl, extra = {}) => createBilibiliCollector({ fetchImpl, wbiCache: { mk: '', at: 0 }, timeoutMs: 30, ...extra });
  const bads = [
    ['html', async () => ({ ok: true, status: 200, text: async () => '<html>not json</html>' }), 'bad-response'],
    ['empty', async () => ({ ok: true, status: 200, text: async () => '' }), 'bad-response'],
    ['null-json', async () => ({ ok: true, status: 200, text: async () => 'null' }), 'bad-response'],
    ['http500', async () => ({ ok: false, status: 500, text: async () => '{"code":0,"data":{"list":[]}}' }), 'http'],
    ['http403-oktrue', async () => ({ ok: true, status: 403, text: async () => '{"code":0}' }), 'http'],
    ['throw', async () => { throw new Error('ECONNRESET'); }, 'network'],
    ['code-404', async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: -404, message: '啥都木有' }) }), 'api-error'],
    ['code-412', async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: -412, message: 'request was banned' }) }), 'risk'],
    ['data-missing', async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: {} }) }), 'bad-response'],
    ['list-not-array', async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { list: 'x' } }) }), 'bad-response'],
  ];
  for (const [name, fetchImpl, why] of bads) {
    const r = await mk(fetchImpl)({ source: 'bilibili', what: 'home' });
    assert.deepEqual([r.ok, r.why], [false, why], name);
  }
  // 超时：fetch 挂起直到 abort
  let aborted = false;
  const hang = (_u, init) => new Promise((_res, rej) => {
    const keepAlive = setTimeout(() => {}, 2000);
    init.signal?.addEventListener?.('abort', () => { clearTimeout(keepAlive); aborted = true; rej(new Error('aborted')); });
  });
  const t0 = Date.now(); const r = await mk(hang)({ source: 'bilibili', what: 'home' });
  assert.deepEqual([r.ok, r.why, aborted], [false, 'timeout', true]); assert.ok(Date.now() - t0 < 2000);
  // 永不抛：fetch 抛奇怪错误 / 返回 null
  assert.deepEqual((await mk(() => null)({ source: 'bilibili', what: 'home' })).ok, false);
  assert.deepEqual((await mk(() => 'str')({ source: 'bilibili', what: 'home' })).ok, false);
  // 参数坏 / 缺词 / 认不出的 id / 搜索 nav 失败
  const look = mk(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0 }) }));
  assert.deepEqual([(await look({ source: 'bilibili', what: 'nope' })).why, (await look({ source: 'bilibili', what: 'search', query: '  ' })).why, (await look({ source: 'bilibili', what: 'video', id: 'xx' })).why, (await look({ source: 'bilibili', what: 'comments', id: 'xx' })).why], ['bad-args', 'bad-args', 'bad-args', 'bad-args']);
  assert.deepEqual([(await look({ source: 'bilibili', what: 'search', query: '猫' })).why], ['no-wbi']);
  // 评论空：replies null → empty
  const emptyLook = mk(async (u) => { const p = new URL(u).pathname; if (p === '/x/v2/reply') return J({ code: 0, data: { replies: null } }); return J({ code: 0, data: { aid: 1, bvid: BV } }); });
  assert.deepEqual((await emptyLook({ source: 'bilibili', what: 'comments', id: BV })).why, 'empty');
  // 默认采集器：无 douyin → not-configured，绝不冒充成功
  assert.deepEqual(await createWorldLook({})({ source: 'douyin', what: 'home' }), { ok: false, why: 'not-configured' });
});

test('perchLook + B 站采集器：真实形状经 normalizeItem 归一；黑名单真过滤；风控 -412 标冷却不扣；失败不扣', async () => {
  const calls = []; const { fetchImpl } = fakeNet(calls);
  const look = createBilibiliCollector({ fetchImpl, wbiCache: WBI, now: () => 1700000000000 });
  const NOW = 1700000000000; const DAY = '2026-11-14';
  const base = { now: () => NOW, lookDay: DAY, lookState: { day: DAY, used: 0, riskUntil: 0, riskHalved: false }, lookSeen: [], look, lookWindow: { startMin: 0, endMin: 0 }, lookQuota: 6 };
  // 黑名单实际生效：首页第一条 desc 含「剧透」、第二条 UP 主「榜单UP」→ 都被滤 → ok:true items:[]（不暴露被滤内容）
  let r = await perchLook({ source: 'bilibili', what: 'home', limit: 10 }, { ...base, lookBlacklist: { keywords: ['剧透'], uploaders: ['榜单UP'] } });
  assert.deepEqual([r.ok, r.items, r.state.used], [true, [], 1]);
  // 无黑名单：保留两条，形状是 normalizeItem 归一后的（id/source/url/title/author/durationSec/desc/cover/extra）
  r = await perchLook({ source: 'bilibili', what: 'home', limit: 10 }, { ...base, lookBlacklist: { keywords: [], uploaders: [] } });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), [BV, 'BV1yy411c7mE']);
  assert.deepEqual([r.items[0].source, r.items[0].author, r.items[0].durationSec, r.items[0].url, r.items[0].cover, r.items[0].extra.views, r.items[0].extra.likes], ['bilibili', '首页UP', 123, `https://www.bilibili.com/video/${BV}`, 'https://i0.hdslb.com/cover1.jpg', 5000, 300]);
  assert.equal('filtered' in r, false, '不向她暴露过滤细节');
  // 视频详情：不扣配额、标题/作者/简介/时长都进 items
  r = await perchLook({ source: 'bilibili', what: 'video', id: 'BV1aa411c7mG', limit: 3 }, base);
  assert.deepEqual([r.ok, r.items.length, r.items[0].title, r.items[0].author, r.items[0].durationSec, r.state.used], [true, 1, '详情标题', '详情UP', 305, 0]);
  // 评论：多条评论 id 唯一（url 缺省 → 按 i: 去重），不会被同一视频 URL 合并掉
  r = await perchLook({ source: 'bilibili', what: 'comments', id: 'BV1aa411c7mG', limit: 5 }, base);
  assert.deepEqual([r.ok, r.items.map((x) => x.id), r.items.map((x) => x.title), r.state.used], [true, ['bili-comment:777000:9001', 'bili-comment:777000:9002'], ['说得 <好>', '第二条评论'], 0]);
  // 同一条评论第二次 → 已见去重
  r = await perchLook({ source: 'bilibili', what: 'comments', id: 'BV1aa411c7mG', limit: 5 }, { ...base, lookSeen: r.seenIds });
  assert.deepEqual([r.ok, r.items], [true, []]);
  // 风控码 -412 → risk-cooldown 状态（used 不涨、riskUntil 置冷却）
  const riskLook = createBilibiliCollector({ fetchImpl: async () => J({ code: -412, message: 'request was banned' }) });
  r = await perchLook({ source: 'bilibili', what: 'home' }, { ...base, look: riskLook });
  assert.deepEqual([r.ok, r.why, r.state.used, r.state.riskHalved, r.state.riskUntil], [false, 'risk-cooldown', 0, true, NOW + 30 * 60 * 1000]);
  // 坏响应 / 超时 → collect-failed，不扣配额、没有 state
  const htmlLook = createBilibiliCollector({ fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<html>' }) });
  r = await perchLook({ source: 'bilibili', what: 'home' }, { ...base, look: htmlLook });
  assert.deepEqual([r.ok, r.why, r.state, r.items], [false, 'collect-failed', undefined, undefined]);
  const hangLook = createBilibiliCollector({ timeoutMs: 25, fetchImpl: (_u, init) => new Promise((_res, rej) => {
    const keepAlive = setTimeout(() => {}, 2000);
    init.signal?.addEventListener?.('abort', () => { clearTimeout(keepAlive); rej(new Error('aborted')); });
  }) });
  r = await perchLook({ source: 'bilibili', what: 'home' }, { ...base, look: hangLook });
  assert.deepEqual([r.ok, r.why, r.state], [false, 'collect-failed', undefined]);
});

test('plugin 默认 look（真实接线）：无注入 look 时走 B 站采集器，成功入账 see/see world+untrusted；失败不记账不扣配额', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  const saved = writeSettingsStore({ root: d, patch: { world: { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00' } } });
  assert.equal(saved.ok, true);
  let mode = 'ok'; const seenUrls = [];
  const fetchImpl = async (url, init = {}) => {
    seenUrls.push(String(url));
    if (mode === 'bad') return { ok: true, status: 200, text: async () => '<html>blocked</html>' };
    if (mode === 'risk') return J({ code: -412, message: 'request was banned' });
    const bvid = mode === 'ok2' ? 'BV1xx411c7mE' : BV;
    return J({ code: 0, data: { list: [{ bvid, aid: 1, title: mode === 'ok2' ? '真实接线第二条' : '真实接线一条', duration: 180, owner: { name: '接线UP' }, stat: { view: 10, like: 2 }, desc: '接线简介' }] } });
  };
  const reg = [];
  apply(mkCtx(reg), { settingsRoot: d, ledgerFile: file, capabilities: { web: true }, fetchImpl, lookMemoState: undefined });
  const look = reg.find((x) => x.name === 'perch_look');
  let r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'wl-1' });
  assert.equal(r.ok, true); assert.equal(r.items.length, 1); assert.equal(r.state.used, 1);
  let evs = readEvents(file);
  assert.equal(evs.length, 1);
  assert.deepEqual([evs[0].type, evs[0].action, evs[0].source, evs[0].taint], ['see', 'see', { kind: 'world', person_id: null }, 'untrusted']);
  assert.ok(evs[0].tags.includes('host-see') && evs[0].tags.includes('look') && evs[0].tags.includes('untrusted'));
  assert.ok(evs[0].body.startsWith('[look] source=bilibili what=home n=1') && evs[0].body.includes('真实接线一条') && evs[0].body.includes('接线UP'));
  assert.ok(seenUrls[0].startsWith(`${BILI_API}/x/web-interface/popular`));
  // 失败（坏 HTML）→ collect-failed，不写 see，lookMemo.state 不变（used 仍 1）
  mode = 'bad';
  r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'wl-2' });
  assert.deepEqual([r.ok, r.why, readEvents(file).length], [false, 'collect-failed', 1]);
  // 下一次成功（换一条新视频）used=2（失败没扣）；已看过的同一视URL 会被 lookSeen 去重不重复入账
  mode = 'ok2';
  r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'wl-3' });
  assert.deepEqual([r.ok, r.state.used, r.items.length], [true, 2, 1]);
  assert.equal(readEvents(file).length, 2);
  r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'wl-3b' });
  assert.deepEqual([r.ok, r.items.length, r.state.used, readEvents(file).length], [true, 0, 3, 2], '同一条已见：不重复入账（配额仍按一次逛结算）');
  // 风控 -412：risk-cooldown，不写 see，账本仍 2 条
  mode = 'risk';
  r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'wl-4' });
  assert.deepEqual([r.ok, r.why, readEvents(file).length], [false, 'risk-cooldown', 2]);
  assert.ok(r.state.riskUntil > Date.now() && r.state.used === 3);
});


test('G08：B 站采集请求携带已保存登录 cookie，动态生效且不透出；坏 cookie 不发', async () => {
  assert.deepEqual(['  SESSDATA=x  ', 'a\r\nb', '', null, 7].map(cookieHeaderValue), ['SESSDATA=x', '', '', '', '']);
  const calls = [];
  const { fetchImpl } = fakeNet(calls);
  let cookie = 'SESSDATA=SECRET_COOKIE; bili_jct=JCT';
  const look = createBilibiliCollector({ fetchImpl, wbiCache: { mk: '', at: 0 }, now: () => 1700000000000, getCookie: () => cookie });
  let r = await look({ source: 'bilibili', what: 'home', limit: 1 });
  assert.equal(r.ok, true);
  assert.ok(calls.every((c) => c.headers.cookie === 'SESSDATA=SECRET_COOKIE; bili_jct=JCT'));
  assert.ok(!JSON.stringify(r).includes('SECRET_COOKIE'));
  // 登录后 cookie 变化 → 下一次请求用新的值；WBI 缓存按 cookie 隔离
  cookie = 'SESSDATA=NEW_COOKIE; bili_jct=JCT2';
  r = await look({ source: 'bilibili', what: 'search', query: '猫', limit: 1 });
  assert.equal(r.ok, true);
  assert.ok(calls.some((c) => c.url.includes('/x/web-interface/nav') && c.headers.cookie === 'SESSDATA=NEW_COOKIE; bili_jct=JCT2'));
  assert.ok(calls.slice(-2).every((c) => c.headers.cookie === 'SESSDATA=NEW_COOKIE; bili_jct=JCT2'));
  // 坏 cookie（换行注入）不拼进请求头
  const saved = calls.length; cookie = 'SESSDATA=x\r\nX-Evil: 1';
  r = await look({ source: 'bilibili', what: 'home', limit: 1 });
  assert.equal(r.ok, true);
  assert.ok(calls.slice(saved).every((c) => !('cookie' in c.headers)));
});

test('G08：plugin 默认 look 使用加密保存的 B 站 cookie，新登录后现读生效，账本不含 cookie', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  assert.equal(writeSettingsStore({ root: d, patch: { world: { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00' } } }).ok, true);
  const key = ensureSecretKey({ root: d });
  const cookie = 'SESSDATA=PLUGIN_LOOK_SECRET; bili_jct=JCT';
  assert.equal(writeSecretField({ root: d, key, field: 'bilibiliCookie', value: cookie }).ok, true);
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: { ...(init.headers || {}) } });
    return J({ code: 0, data: { list: [{ bvid: BV, aid: 1, title: '登录采集一条', duration: 180, owner: { name: '登录UP' }, stat: { view: 10, like: 2 }, desc: '登录采集简介' }] } });
  };
  const reg = [];
  apply(mkCtx(reg), { settingsRoot: d, ledgerFile: file, capabilities: { web: true }, fetchImpl });
  const look = reg.find((x) => x.name === 'perch_look');
  let r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'g08-1' });
  assert.equal(r.ok, true);
  assert.ok(calls.at(-1).headers.cookie === cookie, '默认 look 带 B 站登录 cookie');
  const evs = readEvents(file);
  assert.equal(evs.length, 1);
  assert.ok(!JSON.stringify(evs).includes('PLUGIN_LOOK_SECRET'), '账本不泄 cookie');
  // 旧 owner.json 登录态同样可用
  const d2 = TMP(t); const file2 = join(d2, 'events.jsonl');
  assert.equal(writeSettingsStore({ root: d2, patch: { world: { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00' } } }).ok, true);
  writeFileSync(join(d2, 'owner.json'), JSON.stringify({ cookie: 'SESSDATA=OLD_OWNER_SECRET' }));
  const calls2 = [];
  const fetchImpl2 = async (url, init = {}) => {
    calls2.push({ url: String(url), headers: { ...(init.headers || {}) } });
    return J({ code: 0, data: { list: [{ bvid: BV, aid: 1, title: '旧登录一条', duration: 180, owner: { name: '旧UP' }, stat: {}, desc: '' }] } });
  };
  const reg2 = [];
  apply(mkCtx(reg2), { settingsRoot: d2, ledgerFile: file2, capabilities: { web: true }, fetchImpl: fetchImpl2 });
  r = await reg2.find((x) => x.name === 'perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'g08-2' });
  assert.equal(r.ok, true);
  assert.equal(calls2.at(-1).headers.cookie, 'SESSDATA=OLD_OWNER_SECRET');
});
