/** 集成层 · 看世界·抖音只读采集器（wire/world-runtime·C）：借鉴旧版 lib/douyinlook.js + packages/dsh-perch-douyin。
 * 思路：推荐流/评论/详情借本机 Edge/Chromium（headless + 固定 profile <root>/douyin-profile，沿用既有登录态）里的页面 fetch/DOM 读取；热榜走公开 fetch。
 * 严格只读：只 navigate + Runtime.evaluate（页面内 GET fetch / 读 DOM），不点赞、不评论、不登录、不读 cookie 值、不把 cookie 写日志。
 * 不冒充：浏览器起不来 / 没装 / 缺 profile 目录 / 验证码或未登录（返回非 JSON 或没有 aweme_list/结果）→ {ok:false, why}；永不抛。
 * 零依赖：内置 fetch + WebSocket（Node 22+）+ node:child_process/net/fs。 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const DOUYIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
export const FEED_PATH = '/aweme/v1/web/tab/feed/?device_platform=webapp&aid=6383&channel=channel_pc_web&count=';
export const FEED_HOME = 'https://www.douyin.com/?recommend=1';
export const HOT_URL = 'https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&detail_list=1';
export const HOT_BILLBOARD = 'https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/';
export const SEARCH_HOME = 'https://www.douyin.com/search/';

/** 常见浏览器安装位置（Windows/macOS/Linux）；找不到就让调用方给 browserPath。 */
export function browserCandidates(platform = process.platform) {
  if (platform === 'win32') return [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  if (platform === 'darwin') return ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
}
/** 找浏览器：显式给了只认它（不存在 → ''）；否则按候选序找存在文件。 */
/** headless Edge/Chromium 的 UA 带 HeadlessChrome，抖音会直接把页面跳到验证码中间页；采集时用普通浏览器 UA 覆盖（可见登录窗口不覆盖）。 */
export function transportUserAgent(opts = {}) {
  try { return opts && typeof opts === 'object' && opts.headless !== false ? DOUYIN_UA : ''; } catch { return DOUYIN_UA; }
}
export function findDouyinBrowser(explicit = '', platform = process.platform) {
  try {
    if (typeof explicit === 'string' && explicit !== '') return fs.existsSync(explicit) ? explicit : '';
    for (const p of browserCandidates(platform)) { try { if (fs.existsSync(p)) return p; } catch { /* 下一个 */ } }
  } catch { /* ignore */ }
  return '';
}

/** 从 id/链接里认抖音作品号（/video/<id>、/note/<id>、modal_id=<id>、纯数字 6–25 位）；认不出 → null。 */
export function awemeIdOf(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return null;
  if (/^\d{6,25}$/.test(s)) return s;
  let text = s; try { text = decodeURIComponent(s); } catch { /* 原样 */ }
  const m = /\/(?:video|note)\/(\d{6,25})/.exec(text) || /[?&](?:modal_id|vid|aweme_id)=(\d{6,25})/.exec(text);
  return m ? m[1] : null;
}
/** 推荐流接口文本 → 采集项；不是 aweme_list（验证码/登录页/空）→ null。 */
export function normalizeDouyinFeed(raw) {
  try {
    let data = raw;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return null; } }
    const list = data && typeof data === 'object' ? data.aweme_list : null;
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const a of list) {
      try {
        if (!a || typeof a !== 'object') continue;
        if (a.cell_room || a.is_ads === 1 || a.is_ads === true) continue;
        if (!a.author || typeof a.author !== 'object') continue;
        const id = String(a.aweme_id ?? '').trim();
        if (!/^\d{6,25}$/.test(id)) continue;
        const desc = String(a.desc ?? a.caption ?? a.item_title ?? '').replace(/\s+/g, ' ').trim();
        const author = String(a.author?.nickname ?? '').trim();
        if (author === '') continue;
        const dms = Number(a.video?.duration);
        const durationSec = Number.isFinite(dms) && dms > 0 ? Math.round(dms / 1000) : null;
        const likes = Number(a.statistics?.digg_count);
        const extra = { kind: 'douyin-video' };
        if (Number.isFinite(likes) && likes >= 0) extra.likes = likes;
        out.push({ id, source: 'douyin', url: `https://www.douyin.com/video/${id}`, title: desc || `${author}的视频`, author, uploader: author, durationSec, desc, cover: null, likes: Number.isFinite(likes) ? likes : null, extra });
      } catch { /* 跳过坏条 */ }
    }
    return out;
  } catch { return null; }
}
/** 从流式搜索响应文本里按花括号配平提取 JSON 对象（前面可能带十六进制块长前缀）。 */
function extractJsonObjects(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('{', i);
    if (start < 0) break;
    let depth = 0; let inStr = false; let esc = false; let end = -1;
    for (let j = start; j < text.length; j += 1) {
      const ch = text[j];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') { depth -= 1; if (depth === 0) { end = j; break; } }
    }
    if (end < 0) break;
    try { out.push(JSON.parse(text.slice(start, end + 1))); } catch { /* 跳过坏块 */ }
    i = end + 1;
  }
  return out;
}
/** 搜索接口（single JSON 或 stream 多块文本）→ 采集项；解析失败/无 data 数组 → null。 */
export function normalizeDouyinSearchApi(raw) {
  try {
    let docs = [];
    if (typeof raw === 'string') {
      const t = raw.trim();
      let direct = null;
      try { direct = JSON.parse(t); } catch { direct = null; }
      docs = direct && typeof direct === 'object' ? [direct] : extractJsonObjects(t);
    } else if (raw && typeof raw === 'object') docs = [raw];
    const awemes = [];
    for (const data of docs) {
      if (!data || typeof data !== 'object') continue;
      if (Array.isArray(data.aweme_list)) for (const a of data.aweme_list) if (a && typeof a === 'object') awemes.push(a);
      if (!Array.isArray(data.data)) continue;
      for (const it of data.data) {
        if (!it || typeof it !== 'object') continue;
        if (it.aweme_info && typeof it.aweme_info === 'object') awemes.push(it.aweme_info);
        else if (Array.isArray(it.aweme_list)) for (const a of it.aweme_list) if (a && typeof a === 'object') awemes.push(a);
      }
    }
    if (awemes.length === 0) return Array.isArray(docs) && docs.some((d) => d && Array.isArray(d.data)) ? [] : null;
    const feed = normalizeDouyinFeed({ aweme_list: awemes });
    if (feed === null) return null;
    return feed.map((it) => ({ ...it, extra: { ...(it.extra || {}), kind: 'douyin-search' } }));
  } catch { return null; }
}
/** 搜索页 DOM 结果 [{href,txt}] → 采集项；解析失败/非数组 → null。 */
export function normalizeDouyinSearch(raw) {
  try {
    let list = raw;
    if (typeof list === 'string') { try { list = JSON.parse(list); } catch { return null; } }
    if (!Array.isArray(list)) return null;
    const out = []; const seen = new Set();
    for (const it of list) {
      try {
        const href = String(it?.href ?? '');
        const m = /\/(?:video|note)\/(\d{6,25})/.exec(href);
        if (!m || seen.has(m[1])) continue;
        seen.add(m[1]);
        const txt = String(it?.txt ?? '').replace(/\s+/g, ' ').replace(/^合集\s*/, '').replace(/^\d{1,2}:\d{2}\s*/, '').replace(/^[\d.]+\s*万?\s*/, '').trim();
        out.push({ id: m[1], source: 'douyin', url: `https://www.douyin.com/video/${m[1]}`, title: txt || '（没有文案）', author: '', uploader: '', durationSec: null, desc: txt, cover: null, extra: { kind: 'douyin-search' } });
      } catch { /* 跳过 */ }
    }
    return out;
  } catch { return null; }
}
/** 热榜 JSON → 采集项；认不出 → null。 */
export function normalizeDouyinHot(raw) {
  try {
    let data = raw;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return null; } }
    const list = data?.data?.word_list ?? data?.word_list ?? data?.trending_list;
    if (!Array.isArray(list)) return null;
    const out = []; const seen = new Set();
    for (let i = 0; i < list.length; i += 1) {
      try {
        const it = list[i];
        const word = String(it?.word ?? '').replace(/\s+/g, ' ').trim();
        if (!word || seen.has(word)) continue;
        seen.add(word);
        const hot = Number(it?.hot_value) || 0; const rank = Number(it?.position) || out.length + 1;
        out.push({ id: `dy-hot:${rank}`, source: 'douyin', url: `https://www.douyin.com/search/${encodeURIComponent(word)}?type=video`, title: word, author: '抖音热榜', uploader: '抖音热榜', durationSec: null, desc: hot > 0 ? `热度 ${hot}` : '', cover: null, extra: { kind: 'douyin-hot', hot, rank } });
      } catch { /* 跳过 */ }
    }
    return out;
  } catch { return null; }
}
/** 视频详情页 DOM 读回的 {desc,author,dur,src} → 采集项；什么都没有 → null。 */
export function mapDouyinDetail(raw, id) {
  try {
    let d = raw;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return null; } }
    if (!d || typeof d !== 'object') return null;
    const desc = String(d.desc ?? '').replace(/\s+/g, ' ').trim();
    const author = String(d.author ?? '').replace(/\s+/g, ' ').trim();
    const dur = Number(d.dur);
    const src = typeof d.src === 'string' ? d.src : '';
    if (desc === '' && author === '' && src === '') return null;
    return { id, source: 'douyin', url: `https://www.douyin.com/video/${id}`, title: desc || '（没有文案）', author, uploader: author, durationSec: Number.isFinite(dur) && dur > 0 ? Math.round(dur) : null, desc, cover: null, extra: { kind: 'douyin-detail', hasVideoSrc: src !== '' } };
  } catch { return null; }
}
/** 评论页 DOM 读回的 [{txt,user}] → 采集项（id 用 user+txt 的短哈希，评论多了也不重复/不依赖顺序）。 */
export function normalizeDouyinComments(raw, videoId) {
  try {
    let list = raw;
    if (typeof list === 'string') { try { list = JSON.parse(list); } catch { return null; } }
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const it of list) {
      try {
        const txt = String(it?.txt ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (txt === '') continue;
        const user = String(it?.user ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
        const h = createHash('sha1').update(`${user}\u0000${txt}`).digest('hex').slice(0, 16);
        out.push({ id: `dy-comment:${videoId}:${h}`, source: 'douyin', title: txt, author: user, uploader: user, durationSec: null, desc: '', cover: null, extra: { kind: 'douyin-comment', videoId } });
      } catch { /* 跳过 */ }
    }
    return out;
  } catch { return null; }
}

/** 页面内脚本：站内只读推荐流（借页面登录态 GET；只读不改）。 */
export function feedScript(count = 6, refreshIndex = 1) {
  const n = Math.max(1, Math.min(24, Number(count) || 6));
  const idx = Math.max(0, Math.min(9, Math.floor(Number(refreshIndex) || 0)));
  return `fetch('${FEED_PATH}${n}&refresh_index=${idx}',{credentials:'include'}).then(function(r){return r.text()})`;
}
export function searchUrl(keyword = '') { return `${SEARCH_HOME}${encodeURIComponent(String(keyword ?? '').trim().slice(0, 30))}?type=video`; }
/** 首页搜索框聚焦脚本（界面搜索先走首页，直链常被验证码拦住）。 */
export function searchFocusScript() {
  return `(function(){var i=document.querySelector('input[data-e2e="searchbar-input"]')||document.querySelector('input[placeholder*="搜索"]');if(!i)return 'no-input';i.focus();i.click();return 'focused'})()`;
}
export function searchScript(limit = 8) {
  const n = Math.max(1, Math.min(20, Number(limit) || 8));
  return `JSON.stringify([...document.querySelectorAll('a[href*="/video/"]')].slice(0,${n}).map(function(a){return {href:a.getAttribute('href'),txt:(a.innerText||'').replace(/\\s+/g,' ').trim().slice(0,160)}}))`;
}
export function itemScript() {
  return `JSON.stringify((function(){var q=function(s){var e=document.querySelector(s);return e?(e.innerText||'').trim():''};var v=document.querySelector('video');var m=document.querySelector('meta[property="og:description"]');return {desc:(q('[data-e2e="video-desc"]')||q('h1')||(m&&m.content)||'').replace(/\\s+/g,' ').slice(0,200),author:q('[data-e2e="video-author-name"]')||q('[data-e2e="user-info"]'),src:(v&&v.currentSrc)||'',dur:(v&&Math.round(v.duration||0))||0}})())`;
}
/** 详情接口 JSON（aweme_detail）→ 视频播放信息：直链、时长、标题、作者；认不出/无可用直链 → null。不暴露给日志。 */
export function douyinMediaOf(raw, id) {
  try {
    let data = raw;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return null; } }
    if (!data || typeof data !== 'object') return null;
    const d = data.aweme_detail && typeof data.aweme_detail === 'object'
      ? data.aweme_detail
      : (data.data && typeof data.data === 'object' && data.data.aweme_detail && typeof data.data.aweme_detail === 'object'
        ? data.data.aweme_detail
        : (data.video && typeof data.video === 'object' ? data : null));
    if (!d) return null;
    const aid = String(d.aweme_id ?? '').trim();
    if (id !== undefined && id !== null && String(id) !== '' && aid !== '' && aid !== String(id)) return null;
    const video = d.video && typeof d.video === 'object' ? d.video : null;
    if (!video) return null;
    const norm = (u) => {
      const s = String(u ?? '').trim();
      if (s === '') return '';
      if (s.startsWith('//')) return `https:${s}`;
      return /^https?:\/\//i.test(s) ? s : '';
    };
    const direct = []; const generic = [];
    const addAddr = (addr) => {
      if (!addr || typeof addr !== 'object' || !Array.isArray(addr.url_list)) return;
      for (const rawU of addr.url_list) {
        const u = norm(rawU);
        if (u === '') continue;
        if (/\/aweme\/v1\/play\//i.test(u)) generic.push(u); else direct.push(u);
      }
    };
    addAddr(video.play_addr); addAddr(video.play_addr_h264); addAddr(video.play_addr_265);
    if (Array.isArray(video.bit_rate)) for (const b of video.bit_rate) addAddr(b && b.play_addr);
    addAddr(video.download_addr);
    const streamUrl = direct[0] || generic[0] || '';
    if (streamUrl === '') return null;
    const ms = Number(d.duration) > 0 ? Number(d.duration) : Number(video.duration);
    const title = String(d.desc ?? d.caption ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const author = String(d.author?.nickname ?? d.author?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    return { id: aid || String(id ?? ''), streamUrl, durationSec: Number.isFinite(ms) && ms > 0 ? ms / 1000 : null, title, author };
  } catch { return null; }
}
/** 抖音 profile cookie → ffmpeg Cookie 头值（只留抖音/字节域；绝不写日志/返回给模型）。 */
function douyinCookieHeader(cookies) {
  try {
    if (!Array.isArray(cookies)) return '';
    const map = new Map();
    for (const c of cookies) {
      if (!c || typeof c.name !== 'string' || c.name === '' || typeof c.value !== 'string') continue;
      if (!/douyin|iesdouyin|toutiao|bytedance/i.test(String(c.domain ?? ''))) continue;
      map.set(c.name, c.value.replace(/[\r\n]/g, ''));
    }
    return [...map].map(([k, v]) => `${k}=${v}`).join('; ');
  } catch { return ''; }
}
/** ffmpeg -headers 用的请求头：带页面 Referer、普通浏览器 UA 和 profile 登录态 cookie。 */
export function douyinInputHeaders(cookies) {
  const ck = douyinCookieHeader(cookies);
  return `Referer: https://www.douyin.com/\r\nUser-Agent: ${DOUYIN_UA}\r\n${ck ? `Cookie: ${ck}\r\n` : ''}`;
}
export function commentScript(count = 10) {
  const n = Math.max(1, Math.min(20, Number(count) || 10));
  return `JSON.stringify([...document.querySelectorAll('[data-e2e="comment-item"]')].slice(0,${n}).map(function(e){var c=e.querySelector('[data-e2e="comment-content"]');var u=e.querySelector('a[href*="/user/"]');return {txt:((c&&c.innerText)||e.innerText||'').replace(/\\s+/g,' ').trim().slice(0,200),user:u?(u.innerText||'').replace(/\\s+/g,' ').trim().slice(0,20):''}}))`;
}

/** 取一个本机空闲调试端口。 */
function freePort() {
  return new Promise((resolve) => {
    try {
      const srv = net.createServer();
      srv.once('error', () => resolve(0));
      srv.listen(0, '127.0.0.1', () => { const p = srv.address()?.port ?? 0; try { srv.close(() => resolve(p)); } catch { resolve(p); } });
    } catch { resolve(0); }
  });
}
const sleepMs = (ms) => new Promise((r) => setTimeout(r, Math.max(0, Number(ms) || 0)));

/** 最小 CDP 传输（headless Edge/Chromium + 指定 profile，用完 close 杀掉自己起的那个进程）。永不抛。 */
export function createDouyinTransport(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const profileDir = typeof o.profileDir === 'string' && o.profileDir !== '' ? o.profileDir : '';
  const startTimeoutMs = Number.isFinite(o.startTimeoutMs) && o.startTimeoutMs > 0 ? o.startTimeoutMs : 15000;
  let child = null; let ws = null; let port = 0; let nextId = 1; const pending = new Map(); const netResponses = [];
  const send = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
    if (!ws) { reject(new Error('cdp-not-connected')); return; }
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('cdp-timeout')); }, timeoutMs); timer?.unref?.();
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    try { ws.send(JSON.stringify({ id, method, params })); } catch (err) { pending.delete(id); clearTimeout(timer); reject(err); }
  });
  function connect(url) {
    return new Promise((resolve, reject) => {
      let sock = null;
      try { sock = new WebSocket(url); } catch (err) { reject(err); return; }
      const timer = setTimeout(() => { try { sock.close(); } catch { /* ignore */ } reject(new Error('cdp-connect-timeout')); }, 8000); timer?.unref?.();
      sock.addEventListener('open', () => { clearTimeout(timer); ws = sock; resolve(true); });
      sock.addEventListener('error', () => { clearTimeout(timer); reject(new Error('cdp-connect-failed')); });
      sock.addEventListener('close', () => { ws = null; for (const [, p] of pending) p.reject(new Error('cdp-closed')); pending.clear(); });
      sock.addEventListener('message', (ev) => {
        let msg; try { msg = JSON.parse(String(ev.data)); } catch { return; }
        if (msg.method === 'Network.responseReceived') {
          const r = msg.params?.response; const rid = msg.params?.requestId;
          if (typeof rid === 'string' && r && typeof r.url === 'string') {
            netResponses.push({ requestId: rid, url: r.url, mime: String(r.mimeType || ''), status: r.status });
            if (netResponses.length > 600) netResponses.shift();
          }
        }
        const p = pending.get(msg.id); if (!p) return; pending.delete(msg.id); if (msg.error) p.reject(new Error('cdp-error')); else p.resolve(msg.result);
      });
    });
  }
  const transport = {
    async start() {
      try {
        if (typeof WebSocket !== 'function') return { ok: false, why: 'no-websocket' };
        if (profileDir === '') return { ok: false, why: 'no-profile-dir' };
        const exe = findDouyinBrowser(o.browserPath ?? '', o.platform ?? process.platform);
        if (exe === '') return { ok: false, why: 'no-browser' };
        try { fs.mkdirSync(profileDir, { recursive: true }); } catch { return { ok: false, why: 'profile-unavailable' }; }
        port = Number.isInteger(o.debugPort) && o.debugPort > 0 ? o.debugPort : await freePort();
        if (!(port > 0)) return { ok: false, why: 'no-port' };
        const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required'];
        if (o.headless !== false) args.push('--headless=new');
        args.push('about:blank');
        try { child = spawn(exe, args, { stdio: 'ignore', windowsHide: true }); } catch { return { ok: false, why: 'browser-failed' }; }
        child.on('error', () => { /* close 时统一处理 */ });
        const started = Date.now(); let up = false;
        while (Date.now() - started < startTimeoutMs) {
          if (!child || child.exitCode !== null) break;
          try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r && r.ok) { up = true; break; } } catch { /* 还没起来 */ }
          await sleepMs(200);
        }
        if (!up) { await transport.close(); return { ok: false, why: 'browser-not-ready' }; }
        let page = null;
        try { const r = await fetch(`http://127.0.0.1:${port}/json/list`); const list = await r.json(); page = Array.isArray(list) ? list.find((t) => t && t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string') ?? null : null; } catch { page = null; }
        if (!page) { await transport.close(); return { ok: false, why: 'no-page-target' }; }
        try {
          await connect(page.webSocketDebuggerUrl); await send('Page.enable'); await send('Runtime.enable');
          netResponses.length = 0;
          try { await send('Network.enable'); } catch { /* 旧内核可能不支持，cookies() 会再试 */ }
          const ua = transportUserAgent(o);
          if (ua !== '') {
            const uaOpts = { userAgent: ua, acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8', platform: 'Win32' };
            try { await send('Network.setUserAgentOverride', uaOpts); } catch { /* 覆盖失败仍按原 UA 试 */ }
            try { await send('Emulation.setUserAgentOverride', uaOpts); } catch { /* 旧内核可能不支持 */ }
          }
        } catch { await transport.close(); return { ok: false, why: 'cdp-connect-failed' }; }
        return { ok: true };
      } catch { await transport.close(); return { ok: false, why: 'browser-failed' }; }
    },
    async navigate(url) {
      try { await send('Page.navigate', { url: String(url) }); return { ok: true }; } catch { return { ok: false, why: 'navigate-failed' }; }
    },
    async evaluate(expression, eopts = {}) {
      try {
        const r = await send('Runtime.evaluate', { expression: String(expression), returnByValue: true, awaitPromise: Boolean(eopts?.awaitPromise) });
        if (r?.exceptionDetails) return { ok: false, why: 'page-script-error' };
        return { ok: true, value: r?.result?.value };
      } catch { return { ok: false, why: 'evaluate-failed' }; }
    },
    async insertText(text) {
      try { await send('Input.insertText', { text: String(text ?? '') }); return { ok: true }; } catch { return { ok: false, why: 'input-failed' }; }
    },
    async pressEnter() {
      try {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
        await send('Input.dispatchKeyEvent', { type: 'char', text: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
        return { ok: true };
      } catch { return { ok: false, why: 'key-failed' }; }
    },
    async responseBodies(pathPart) {
      const out = []; const want = String(pathPart ?? '');
      if (want === '') return out;
      for (const r of netResponses) {
        if (!r.url.includes(want)) continue;
        try {
          const b = await send('Network.getResponseBody', { requestId: r.requestId });
          let t = typeof b?.body === 'string' ? b.body : '';
          if (b?.base64Encoded) { try { t = Buffer.from(t, 'base64').toString('utf8'); } catch { /* 原样 */ } }
          if (t !== '') out.push(t);
        } catch { /* 响应体已回收就跳过 */ }
      }
      return out;
    },
    async cookies() {
      try {
        const r = await send('Network.getAllCookies');
        const list = Array.isArray(r?.cookies) ? r.cookies : [];
        return { ok: true, cookies: list.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.expires, httpOnly: c.httpOnly, secure: c.secure })) };
      } catch { return { ok: false, why: 'cookies-failed' }; }
    },
    async close() {
      try { ws?.close?.(); } catch { /* ignore */ }
      ws = null;
      const proc = child; child = null;
      for (const [, p] of pending) { try { p.reject(new Error('cdp-closed')); } catch { /* ignore */ } }
      pending.clear();
      try { if (proc && proc.exitCode === null && proc.signalCode === null) proc.kill(); } catch { /* ignore */ }
      if (proc && proc.exitCode === null && proc.signalCode === null) {
        await new Promise((resolve) => {
          let done = false;
          const fin = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
          const timer = setTimeout(fin, 3000); timer?.unref?.();
          try { proc.once('exit', fin); } catch { fin(); }
        });
      }
    },
  };
  return transport;
}

/** 创建抖音只读采集器：opts {fetchImpl, transport?, transportFactory?, profileDir, browserPath, waitMs, searchRetryMs, sleep}。
 * hot 走公开 fetch（不带 cookie）；home/search/video/comments 走本机浏览器（页面 fetch/DOM，只读）。
 * 返回 async look(req) → {ok:true, items}|{ok:false, why}（为什么失败只说安全码，不外泄页面/凭据）。 */
export function createDouyinCollector(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : globalThis.fetch;
  const nap = typeof o.sleep === 'function' ? o.sleep : sleepMs;
  const waitMs = Number.isFinite(o.waitMs) && o.waitMs >= 0 ? o.waitMs : 2600;
  const searchRetryMs = Number.isFinite(o.searchRetryMs) && o.searchRetryMs >= 0 ? o.searchRetryMs : 1800;
  const headers = { referer: 'https://www.douyin.com/', 'user-agent': DOUYIN_UA, accept: 'application/json, text/plain, */*' };
  async function lookHot(want) {
    if (typeof fetchImpl !== 'function') return { ok: false, why: 'empty' };
    for (const url of [HOT_URL, HOT_BILLBOARD]) {
      try {
        const res = await fetchImpl(url, { method: 'GET', headers });
        if (!res || typeof res !== 'object' || res.ok === false || (typeof res.status === 'number' && res.status >= 400)) continue;
        let text;
        if (typeof res.text === 'function') text = await res.text(); else if (typeof res.json === 'function') text = await res.json(); else continue;
        const items = normalizeDouyinHot(text);
        if (Array.isArray(items) && items.length > 0) return { ok: true, items: items.slice(0, Math.max(want * 2, want)) };
      } catch { /* 换下一个口 */ }
    }
    return { ok: false, why: 'empty' };
  }
  return async function lookDouyin(req) {
    let transport = null;
    try {
      const what = req && typeof req === 'object' ? req.what : '';
      const want = Number.isInteger(req?.limit) && req.limit >= 1 && req.limit <= 10 ? req.limit : 10;
      if (what === 'hot') return await lookHot(want);
      if (what !== 'home' && what !== 'search' && what !== 'video' && what !== 'comments') return { ok: false, why: 'bad-args' };
      const kw = String(req?.query ?? '').trim().slice(0, 30);
      if (what === 'search' && kw === '') return { ok: false, why: 'bad-args' };
      const rawId = what === 'video' || what === 'comments' ? String(req?.id ?? '') : '';
      const id = what === 'video' || what === 'comments' ? awemeIdOf(rawId) : null;
      if ((what === 'video' || what === 'comments') && id === null) return { ok: false, why: 'bad-args' };
      if (typeof o.transport === 'object' && o.transport !== null) transport = o.transport;
      else {
        if (typeof o.profileDir !== 'string' || o.profileDir === '') return { ok: false, why: 'no-profile-dir' };
        const factory = typeof o.transportFactory === 'function' ? o.transportFactory : createDouyinTransport;
        transport = factory({ browserPath: o.browserPath ?? '', profileDir: o.profileDir, platform: o.platform, startTimeoutMs: o.startTimeoutMs });
      }
      if (!transport || typeof transport.navigate !== 'function' || typeof transport.evaluate !== 'function') return { ok: false, why: 'no-transport' };
      if (typeof transport.start === 'function') { let st; try { st = await transport.start(); } catch { st = null; } if (!st || st.ok !== true) return { ok: false, why: typeof st?.why === 'string' && st.why !== '' ? st.why : 'browser-failed' }; }
      const navSafe = async (url) => { try { const nv = await transport.navigate(url); return !!(nv && nv.ok !== false); } catch { return false; } };
      const evalSafe = async (expr) => { try { const g = await transport.evaluate(expr, { awaitPromise: true }); return g && g.ok === true ? g : null; } catch { return null; } };
      if (what === 'home') {
        if (!(await navSafe(FEED_HOME))) return { ok: false, why: 'navigate-failed' };
        if (waitMs > 0) await nap(waitMs);
        const seenIds = new Set(); const merged = []; let firstGot = null; let sawNull = false;
        for (let batch = 1; batch <= 3 && merged.length < want; batch += 1) {
          if (batch > 1) await nap(300);
          const got = await evalSafe(feedScript(want * 2, batch));
          if (!got) continue;
          if (firstGot === null) firstGot = got;
          const items = normalizeDouyinFeed(got.value);
          if (items === null) { sawNull = true; continue; }
          for (const it of items) { if (seenIds.has(it.id)) continue; seenIds.add(it.id); merged.push(it); if (merged.length >= want) break; }
        }
        if (firstGot === null) return { ok: false, why: 'page-failed' };
        if (merged.length === 0 && sawNull) return { ok: false, why: 'verify-or-login' };
        return merged.length > 0 ? { ok: true, items: merged.slice(0, want) } : { ok: false, why: 'empty' };
      }
      if (what === 'search') {
        // 2026-12-27：直开 /search/ 现在会落到「验证码中间页」；首页推荐还能开。
        // 改走首页搜索框：等首页水合（实测 <5s 时输入框在但回车不提交）→ 聚焦 → 输入 → 回车 → 落 /root/search/ → 抓 general/search 响应；
        // 没有输入/回车能力的旧 transport 仍走原来的直开搜索页路线（兼容测试夹具）。
        const readSearchApi = async () => {
          const seen = new Set(); const out = []; let sawBody = false;
          if (typeof transport.responseBodies === 'function') {
            for (const part of ['/aweme/v1/web/search/item/', '/aweme/v1/web/general/search/']) {
              let bodies = [];
              try { bodies = await transport.responseBodies(part); } catch { bodies = []; }
              for (const b of bodies) {
                const parsed = normalizeDouyinSearchApi(b);
                if (!Array.isArray(parsed)) continue;
                sawBody = true;
                for (const it of parsed) { if (seen.has(it.id)) continue; seen.add(it.id); out.push(it); }
              }
            }
          }
          return { items: out, sawBody };
        };
        const readSearchDom = async () => {
          const got = await evalSafe(searchScript(want * 2));
          return got ? { ok: true, items: normalizeDouyinSearch(got.value) } : { ok: false, items: null };
        };
        const collectSearch = async () => {
          const api = await readSearchApi();
          if (api.items.length > 0) return { items: api.items, apiSawBody: api.sawBody, domOk: true, domItems: null };
          const dom = await readSearchDom();
          if (dom.ok && Array.isArray(dom.items) && dom.items.length > 0) return { items: dom.items, apiSawBody: api.sawBody, domOk: true, domItems: dom.items };
          return { items: [], apiSawBody: api.sawBody, domOk: dom.ok, domItems: dom.items };
        };
        const canUiSearch = typeof transport.insertText === 'function' && typeof transport.pressEnter === 'function';
        let enteredSearch = false;
        if (canUiSearch) {
          if (!(await navSafe(FEED_HOME))) return { ok: false, why: 'navigate-failed' };
          await nap(Math.max(waitMs, 5000));
          let focused = '';
          for (let i = 0; i < 3; i += 1) {
            const f = await evalSafe(searchFocusScript());
            focused = f && typeof f.value === 'string' ? f.value : '';
            if (focused === 'focused') break;
            await nap(800);
          }
          if (focused === 'focused') {
            try {
              const ins = await transport.insertText(kw);
              if (ins && ins.ok !== false) {
                await nap(700);
                const ent = await transport.pressEnter();
                if (ent && ent.ok !== false) enteredSearch = true;
              }
            } catch { /* 走直开兜底 */ }
          }
        }
        if (enteredSearch) {
          let landed = false;
          for (let i = 0; i < 10; i += 1) {
            await nap(500);
            const h = await evalSafe('location.href');
            if (h && typeof h.value === 'string' && h.value.includes('/search/')) { landed = true; break; }
          }
          if (landed) {
            await nap(3500);
            let res = await collectSearch();
            if (res.items.length === 0 && searchRetryMs > 0) { await nap(searchRetryMs); res = await collectSearch(); }
            if (res.items.length > 0) return { ok: true, items: res.items.slice(0, want) };
          }
        }
        if (!(await navSafe(searchUrl(kw)))) return { ok: false, why: 'navigate-failed' };
        if (waitMs > 0) await nap(waitMs);
        let res = await collectSearch();
        if (res.items.length === 0 && searchRetryMs > 0) {
          await nap(searchRetryMs);
          res = await collectSearch();
        }
        if (res.items.length > 0) return { ok: true, items: res.items.slice(0, want) };
        if (!res.domOk && !res.apiSawBody) return { ok: false, why: 'page-failed' };
        if (res.domItems === null && !res.apiSawBody) return { ok: false, why: 'bad-response' };
        return { ok: false, why: 'empty' };
      }

      if (what === 'video') {
        if (!(await navSafe(`https://www.douyin.com/video/${id}`))) return { ok: false, why: 'navigate-failed' };
        if (waitMs > 0) await nap(waitMs);
        const got = await evalSafe(itemScript());
        if (!got) return { ok: false, why: 'page-failed' };
        const item = mapDouyinDetail(got.value, id);
        return item ? { ok: true, items: [item] } : { ok: false, why: 'empty' };
      }
      // comments
      if (!(await navSafe(`https://www.douyin.com/video/${id}`))) return { ok: false, why: 'navigate-failed' };
      if (waitMs > 0) await nap(waitMs);
      const got = await evalSafe(commentScript(want));
      if (!got) return { ok: false, why: 'page-failed' };
      const items = normalizeDouyinComments(got.value, id);
      if (items === null) return { ok: false, why: 'bad-response' };
      return items.length > 0 ? { ok: true, items } : { ok: false, why: 'empty' };
    } catch { return { ok: false, why: 'collector-error' }; }
    finally { if (transport && typeof transport.close === 'function') { try { await transport.close(); } catch { /* ignore */ } transport = null; } }
  };
}

/** 抖音媒体翻译器（只给 perch_watch 用）：作品链接 → 详情接口响应里的视频直链 + 时长 + 标题/作者 + 请求头。
 * 复用本机 headless Edge/Chromium + <root>/douyin-profile 登录态，只读导航并读 /aweme/v1/web/aweme/detail/ 响应；
 * 不下载、不点赞、不评论；流地址/cookie 只在内存里交给 ffmpeg，不进文本/日志。
 * opts {transport?, transportFactory?, profileDir, browserPath, platform, startTimeoutMs, waitMs=8000, pollMs=250, sleep?}。
 * 返回 async resolve(url) → {ok:true, label, id, streamUrl, durationSec, title, author, inputHeaders} 或 {ok:false, why, message?}；永不抛。 */
export function createDouyinMediaResolver(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const nap = typeof o.sleep === 'function' ? o.sleep : sleepMs;
  const waitMs = Number.isFinite(o.waitMs) && o.waitMs >= 0 ? o.waitMs : 8000;
  const pollMs = Number.isFinite(o.pollMs) && o.pollMs > 0 ? o.pollMs : 250;
  const unreachable = (why) => ({ ok: false, why, message: '抖音这条没打开（没拿到视频流）' });
  return async function resolveDouyinMedia(rawUrl) {
    let transport = null;
    try {
      const id = awemeIdOf(rawUrl);
      if (id === null) return { ok: false, why: 'unsupported' };
      if (typeof o.transport === 'object' && o.transport !== null) transport = o.transport;
      else {
        if (typeof o.profileDir !== 'string' || o.profileDir === '') return unreachable('no-profile-dir');
        const factory = typeof o.transportFactory === 'function' ? o.transportFactory : createDouyinTransport;
        transport = factory({ browserPath: o.browserPath ?? '', profileDir: o.profileDir, platform: o.platform, startTimeoutMs: o.startTimeoutMs });
      }
      if (!transport || typeof transport.navigate !== 'function' || typeof transport.responseBodies !== 'function') return unreachable('no-transport');
      if (typeof transport.start === 'function') {
        let st; try { st = await transport.start(); } catch { st = null; }
        if (!st || st.ok !== true) return unreachable(typeof st?.why === 'string' && st.why !== '' ? st.why : 'browser-failed');
      }
      let nv; try { nv = await transport.navigate(`https://www.douyin.com/video/${id}`); } catch { nv = null; }
      if (!nv || nv.ok === false) return unreachable('navigate-failed');
      let media = null; let sawBody = false;
      const read = async () => {
        let bodies = [];
        try { bodies = await transport.responseBodies('/aweme/v1/web/aweme/detail/'); } catch { bodies = []; }
        if (Array.isArray(bodies) && bodies.length > 0) sawBody = true;
        for (const b of bodies) { const m = douyinMediaOf(b, id); if (m) return m; }
        return null;
      };
      media = await read();
      if (!media && waitMs > 0) {
        const deadline = Date.now() + waitMs;
        while (!media && Date.now() < deadline) {
          await nap(Math.min(pollMs, Math.max(0, deadline - Date.now())));
          media = await read();
        }
      }
      if (!media) return unreachable(sawBody ? 'no-stream' : 'empty');
      let cookies = [];
      if (typeof transport.cookies === 'function') {
        try { const ck = await transport.cookies(); if (ck && ck.ok === true && Array.isArray(ck.cookies)) cookies = ck.cookies; } catch { cookies = []; }
      }
      return {
        ok: true, label: '抖音视频', id: media.id,
        streamUrl: media.streamUrl, durationSec: media.durationSec, title: media.title, author: media.author,
        inputHeaders: douyinInputHeaders(cookies),
      };
    } catch { return unreachable('resolver-error'); }
    finally { if (transport && typeof transport.close === 'function') { try { await transport.close(); } catch { /* ignore */ } transport = null; } }
  };
}
