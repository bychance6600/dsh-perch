/**
 * memory-page.js —— 只读记忆面板（core-039，块 B-3）
 *
 * 这一页只做「看」：
 *   - 顶部是最新一条反思：正文 + 出处（refs 指回的原句摘录）；
 *   - 下面是反思 / 重述的摘要列表，按时间倒序，默认每次 10 条，点「更多」再取下一页；
 *   - 重述点开以后，左边是重述、右边是原句，并排对照；
 *   - 重述和原句的字符相似度低于阈值时标红，只提示「可能对不上」，不替任何人下结论；
 *   - 没有删、没有改、没有把一条藏起来的入口；不画 3D，也不预载整本账。
 *
 * 这个文件里没有任何写盘路径：页面只 fetch 一个只读接口，数据侧只有纯函数 `panelPage`。
 * 页面是纯 HTML 字符串（内联 CSS/JS），断网也能打开外壳，不引外部脚本。
 */

/** 列表默认每页 10 条（主人 2026-12-12 拍板）。 */
export const PANEL_PAGE_SIZE = 10
/** 单页上限：接口被别的调用方传大数时也不一次吐出整本账。 */
export const PANEL_PAGE_SIZE_MAX = 50
/** 摘要上限 120 字（含省略号）。 */
export const PANEL_EXCERPT_MAX = 120
/** 字符相似度低于这个值才标红；阈值只用来提示，不是判定。 */
/** mismatch 阈值（相邻二字组 Dice）：正常换说法 ~0.27–0.5，同前缀不同事 ~0.17。 */
export const PANEL_MISMATCH_THRESHOLD = 0.25
/** 面板只收这两种事件；别的类型（判断、听见的话等）不在这里出现。 */
export const PANEL_KINDS = Object.freeze(['reflect', 'replay'])

function charsOf(value) {
  return Array.from(String(value == null ? '' : value))
}

/** 去掉空白与标点再做比较：标点不该把两句话的相似度抬高或压低。 */
function contentChars(value) {
  const out = []
  for (const ch of charsOf(value)) {
    if (/\s/.test(ch) || /\p{P}/u.test(ch)) continue
    out.push(ch)
  }
  return out
}

/** 摘要：最多 `max` 个字（含省略号），按字符数而不是字节数截。 */
export function excerptOf(value, max = PANEL_EXCERPT_MAX) {
  const chars = charsOf(value)
  const limit = Math.max(1, Math.floor(Number(max) || PANEL_EXCERPT_MAX))
  if (chars.length <= limit) return chars.join('')
  return chars.slice(0, limit - 1).join('') + '…'
}

function charsetDice(a, b) {
  const sa = new Set(a)
  const sb = new Set(b)
  if (!sa.size || !sb.size) return 0
  let hit = 0
  for (const ch of sa) if (sb.has(ch)) hit += 1
  return (2 * hit) / (sa.size + sb.size)
}

function bigramCounts(chars) {
  const out = new Map()
  for (let i = 0; i + 1 < chars.length; i += 1) {
    const key = chars[i] + chars[i + 1]
    out.set(key, (out.get(key) || 0) + 1)
  }
  return out
}

function bigramDice(a, b) {
  const ca = bigramCounts(a)
  const cb = bigramCounts(b)
  let na = 0
  let nb = 0
  let hit = 0
  for (const [key, n] of ca) {
    na += n
    const other = cb.get(key)
    if (other) hit += Math.min(n, other)
  }
  for (const n of cb.values()) nb += n
  if (!na || !nb) return 0
  return (2 * hit) / (na + nb)
}

/**
 * 字符级相似度：以相邻二字组 Dice 为准。
 *
 * 为什么不用字符集合 Dice（r3 B2 反例）：「今天食堂的排骨太咸了，我不太想吃。」
 * 和「我今天不想吃饭，想早点睡。」字面共享「我/今/天/不/想」几个高频字，
 * 字符集合 Dice 能到 0.5——但两句话说的不是一件事，恰恰是 mismatch 该标红的地方。
 * 二字组只认「连着出现的词」，这种情况会掉到 0.2 左右。
 */
export function textSimilarity(a, b) {
  const ca = contentChars(a)
  const cb = contentChars(b)
  if (!ca.length || !cb.length) return 0
  return bigramDice(ca, cb)
}

function normalizePage(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.floor(n))
}

function normalizeSize(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 1) return PANEL_PAGE_SIZE
  return Math.min(PANEL_PAGE_SIZE_MAX, Math.floor(n))
}

function timeOf(value) {
  const t = Date.parse(String(value == null ? '' : value))
  return Number.isFinite(t) ? t : 0
}

function indexById(events) {
  const byId = new Map()
  for (const ev of Array.isArray(events) ? events : []) {
    const id = String(ev?.id ?? '')
    if (id && !byId.has(id)) byId.set(id, ev)
  }
  return byId
}

/**
 * 一条事件 → 面板条目。
 *
 * refs 只交出真正找得到、且不是私聊的原句（私聊内容连主人也不展示，见 AGENTS §9）；
 * 找不到的 id 不进 refs，避免把一条不存在的出处当成事实摆出来。
 */
function buildItem(ev, byId) {
  const kind = ev.type === 'replay' ? 'replay' : 'reflect'
  const refs = []
  let compared = 0
  let best = 0
  for (const raw of Array.isArray(ev.refs) ? ev.refs : []) {
    const id = String(raw ?? '').trim()
    if (!id) continue
    const orig = byId.get(id)
    if (!orig) continue
    // visibility 由渠道适配器写入（QQ 私聊/群聊，见 AGENTS §9）：私聊原句不上面板。
    if (String(orig.visibility ?? '') === 'private') continue
    refs.push({ id, text: String(orig.text ?? '').trim() })
    const original = String(orig.text ?? '').trim()
    if (!original) continue
    compared += 1
    best = Math.max(best, textSimilarity(ev.text, orig.text))
  }
  const item = {
    kind,
    text: String(ev.text ?? ''),
    ts: String(ev.ts ?? ''),
    refs,
    excerpt: excerptOf(ev.text),
  }
  if (kind === 'replay') {
    // 没有可对照的原句时不标红：没有依据就不该说「对不上」。
    item.mismatch = compared > 0 && best < PANEL_MISMATCH_THRESHOLD
  }
  return item
}

/** 面板候选：只收 reflect / replay，跳过私聊，按时间倒序（同一时刻后写的在前）。 */
function candidatesOf(events) {
  const rows = []
  const list = Array.isArray(events) ? events : []
  for (let i = 0; i < list.length; i += 1) {
    const ev = list[i]
    if (!ev) continue
    if (!PANEL_KINDS.includes(ev.type)) continue
    if (String(ev.visibility ?? '') === 'private') continue
    rows.push({ ev, index: i, time: timeOf(ev.ts) })
  }
  rows.sort((a, b) => (b.time - a.time) || (b.index - a.index))
  return rows
}

/**
 * 只读面板的分页数据。
 *
 * @param {Array<object>} events 账本事件（只读，不会改它）
 * @param {{page?: number, size?: number}} [opts]
 * @returns {{ok: true, page: number, size: number, total: number, latestReflect: object|null, items: object[]}}
 *
 * `latestReflect` 是单独给的：顶部要显示最新一条反思，而它不一定落在当前页里；
 * 这样不用为了顶部多翻几页，也不需要把整本账预载到页面上。
 */
export function panelPage(events, opts = {}) {
  const page = normalizePage(opts?.page)
  const size = normalizeSize(opts?.size)
  const byId = indexById(events)
  const rows = candidatesOf(events)
  const start = page * size
  const items = rows.slice(start, start + size).map((row) => buildItem(row.ev, byId))
  const latest = rows.find((row) => row.ev.type === 'reflect')
  return {
    ok: true,
    page,
    size,
    total: rows.length,
    latestReflect: latest ? buildItem(latest.ev, byId) : null,
    items,
  }
}

export const MEMORY_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>记忆 · dsh-perch</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;background:#0a0e14;color:#d9e0ea;font:14px/1.6 "Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif}
header{padding:16px 20px 12px;border-bottom:1px solid #1a2432;background:#080d15}
h1{margin:0;font-size:17px;font-weight:600;letter-spacing:.5px}
.sub{color:#7b8a9e;font-size:12px;margin-top:4px;min-height:18px}
.sub b{color:#b8c7da;font-weight:500}
main{max-width:920px;margin:0 auto;padding:18px 20px 48px}
.latest{border:1px solid #24344a;background:#0e1621;border-radius:10px;padding:14px 16px;margin-bottom:18px}
.latest h2{font-size:13px;color:#8fb7dd;margin:0 0 8px;font-weight:600}
.latest-text{white-space:pre-wrap;word-break:break-word;color:#eef6ff}
.refs{margin-top:10px;display:flex;flex-direction:column;gap:6px}
.ref{font-size:12px;color:#9fb0c4;border-left:2px solid #2a4058;padding-left:8px;word-break:break-word}
.ref b{color:#6f879f;font-weight:500;margin-right:6px}
.list{display:flex;flex-direction:column;gap:8px}
.item{border:1px solid #1d2a3a;background:#0c141d;border-radius:9px;overflow:hidden}
.item.bad{border-color:#7a2f35;background:#160e11}
.item-head{cursor:pointer;list-style:none;padding:10px 12px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
.item-head::-webkit-details-marker{display:none}
.item[open] .item-head{border-bottom:1px solid #16202c}
.kind{font-size:11px;line-height:1.6;padding:1px 6px;border-radius:4px;background:#16263a;color:#9fc9ee;white-space:nowrap}
.kind.replay{background:#2a1c3e;color:#c9b3ff}
.when{font-size:11px;color:#64748b;white-space:nowrap}
.excerpt{flex:1 1 240px;min-width:0;color:#c9d6e6;word-break:break-word}
.flag{font-size:11px;line-height:1.6;color:#ff9aa2;border:1px solid #7a2f35;border-radius:4px;padding:0 5px;white-space:nowrap}
.item-body{padding:2px 12px 14px}
.bad-note{color:#ff9aa2;font-size:12px;margin:10px 0 0}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}
.col-h{font-size:11px;color:#7b8a9e;margin-bottom:6px}
.col-text{white-space:pre-wrap;word-break:break-word;color:#e7f0fa;background:#101a26;border:1px solid #1c2a3a;border-radius:7px;padding:10px}
.col-text.orig{color:#c8d4e2}
.full{white-space:pre-wrap;word-break:break-word;margin-top:12px;color:#eef6ff}
.more-wrap{text-align:center;margin-top:16px}
#more{background:#16263a;color:#d9e6f6;border:1px solid #2b3d55;border-radius:7px;padding:7px 18px;cursor:pointer;font:13px/1.4 "Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif}
#more:hover{background:#1d324b;color:#fff}
.empty{text-align:center;color:#8b99ad;padding:40px 10px}
.empty strong{display:block;color:#d9e0ea;margin-bottom:6px}
footer{text-align:center;color:#5f6c7d;font-size:11px;padding:14px}
@media(max-width:640px){.pair{grid-template-columns:1fr}header{padding:12px 14px 10px}main{padding:14px 12px 40px}}
</style></head><body>
<header><h1>记忆</h1><div class="sub" id="sub">反思与重述 · 只读</div></header>
<main>
  <section class="latest" id="latest" hidden>
    <h2>最新反思</h2>
    <div class="latest-text" id="latestText"></div>
    <div class="refs" id="latestRefs"></div>
  </section>
  <section class="list" id="list" aria-label="反思与重述"></section>
  <div class="more-wrap" id="moreWrap" hidden><button type="button" id="more">更多</button></div>
  <div class="empty" id="empty" hidden><strong>读不到记忆</strong><div id="emptyWhy">插件没开、页面被挡，或者这会儿还没有数据。</div></div>
</main>
<footer>只看不写 · 数据来自 /dsh-perch/memory-panel</footer>
<script>
(function(){
  "use strict";
  var API = "/dsh-perch/memory-panel";
  var SIZE = 10;
  var page = 0;
  var total = 0;
  var loaded = 0;
  var busy = false;
  var list = document.getElementById("list");
  var latest = document.getElementById("latest");
  var latestText = document.getElementById("latestText");
  var latestRefs = document.getElementById("latestRefs");
  var moreWrap = document.getElementById("moreWrap");
  var empty = document.getElementById("empty");
  var emptyWhy = document.getElementById("emptyWhy");
  var sub = document.getElementById("sub");

  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"]/g, function(c){
      return c === "&" ? "&amp;" : (c === "<" ? "&lt;" : (c === ">" ? "&gt;" : "&quot;"));
    });
  }

  function fmt(ts){
    if(!ts) return "";
    var d = new Date(ts);
    if(isNaN(d.getTime())) return String(ts).slice(0, 16);
    function p(n){ return n < 10 ? "0" + n : String(n) }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function refRows(refs){
    if(!refs || !refs.length) return '<div class="ref">（没有可对照的原句）</div>';
    var out = "";
    for(var i = 0; i < refs.length; i += 1){
      out += '<div class="ref"><b>原句</b>' + esc(refs[i].text) + '</div>';
    }
    return out;
  }

  function renderLatest(item){
    if(!item) return;
    latest.hidden = false;
    latestText.textContent = item.text;
    latestRefs.innerHTML = refRows(item.refs);
  }

  function itemHtml(it){
    var isReplay = it.kind === "replay";
    var body = "";
    if(isReplay){
      body += it.mismatch ? '<div class="bad-note">这条重述和原句对不上，看看是不是记岔了</div>' : '';
      body += '<div class="pair"><div><div class="col-h">重述</div><div class="col-text">' + esc(it.text) + '</div></div>'
        + '<div><div class="col-h">原句</div>'
        + (it.refs && it.refs.length ? it.refs.map(function(r){ return '<div class="col-text orig">' + esc(r.text) + '</div>' }).join("") : '<div class="col-text orig">（没有可对照的原句）</div>')
        + '</div></div>';
    }else{
      body += '<div class="full">' + esc(it.text) + '</div>';
      body += '<div class="refs">' + refRows(it.refs) + '</div>';
    }
    return '<details class="item' + (it.mismatch ? ' bad' : '') + '">'
      + '<summary class="item-head"><span class="kind' + (isReplay ? ' replay' : '') + '">' + (isReplay ? '重述' : '反思') + '</span>'
      + '<span class="when">' + esc(fmt(it.ts)) + '</span>'
      + '<span class="excerpt">' + esc(it.excerpt) + '</span>'
      + (it.mismatch ? '<span class="flag">对不上</span>' : '')
      + '</summary><div class="item-body">' + body + '</div></details>';
  }

  function load(){
    if(busy) return;
    busy = true;
    fetch(API + "?page=" + page + "&size=" + SIZE, { cache: "no-store" }).then(function(r){
      if(!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function(data){
      if(!data || data.ok !== true) throw new Error("数据不对");
      total = Number(data.total) || 0;
      if(page === 0) renderLatest(data.latestReflect || null);
      var items = Array.isArray(data.items) ? data.items : [];
      for(var i = 0; i < items.length; i += 1) list.insertAdjacentHTML("beforeend", itemHtml(items[i]));
      loaded += items.length;
      page += 1;
      sub.textContent = total ? "共 " + total + " 条 · 每次 10 条" : "还没有反思或重述";
      if(total === 0){
        empty.hidden = false;
        emptyWhy.textContent = "账本里还没有反思或重述。";
      }else{
        empty.hidden = true;
      }
      moreWrap.hidden = items.length === 0 || loaded >= total;
      busy = false;
    }).catch(function(err){
      empty.hidden = false;
      emptyWhy.textContent = "插件没开、页面被挡，或者网络断了。（" + (err && err.message ? err.message : "读不到") + "）";
      busy = false;
    });
  }

  document.getElementById("more").addEventListener("click", load);
  load();
})();
</script></body></html>`
