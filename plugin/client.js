window.__ModuleLoader__.load({
  id: 'dsh-perch',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    const CSS = '.perch-app{box-sizing:border-box;height:100%;overflow:auto;padding:28px 24px;background:linear-gradient(165deg,#081729 0%,#071727 58%,#081729 100%);color:#FFF3DC;font-family:"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei UI",sans-serif;line-height:1.78}' +
      '.perch-app .perch-title{font-family:"Noto Serif SC","Source Han Serif SC",SimSun,serif;font-weight:500;letter-spacing:.045em;font-size:28px;margin:0 0 8px;color:#FFF3DC} .perch-app .perch-date{margin:0;color:#C1D6E1;font-size:13px} .perch-app .perch-art{max-width:360px;margin:10px 0 12px} .perch-app .perch-art svg{display:block;width:100%;height:auto}' +
      '.perch-app .perch-note{margin:8px 0;color:#C1D6E1;font-size:14px} .perch-app .perch-error{color:#FFDA9E} .perch-app .perch-btn{font:inherit;line-height:1.78;margin-top:8px;padding:8px 22px;border:0;border-radius:10px;background:#FFDA9E;color:#081729;cursor:pointer} .perch-app .perch-btn:disabled{opacity:.6;cursor:default}' +
      ' .perch-app .perch-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0} .perch-app .perch-entry{font:inherit;text-align:left;margin:8px 0;padding:14px 16px;border:1px solid #FFDA9E;border-radius:10px;background:rgba(255,218,158,.06);color:#FFF3DC;cursor:pointer} .perch-app .perch-stats{list-style:none;padding:0;margin:12px 0;display:flex;flex-wrap:wrap;gap:10px} .perch-app .perch-stat{padding:8px 14px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-stat b{margin-left:8px;color:#FFDA9E;font-weight:600}' +
      ' .perch-app .perch-nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0} .perch-app .perch-day-date{font-family:"Noto Serif SC","Source Han Serif SC",SimSun,serif;font-size:20px} .perch-app .perch-day-list{list-style:none;padding:0;margin:12px 0} .perch-app .perch-day-item{margin:0 0 12px;padding:12px 14px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-day-ts{color:#C1D6E1;font-size:12px;margin-right:8px} .perch-app .perch-day-ep{color:#FFDA9E;font-size:12px} .perch-app .perch-day-body{margin:6px 0 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-warn{color:#FFDA9E}' +
      ' .perch-app .perch-rel-item{margin:0 0 14px;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-rel-title{font-size:18px;margin:0 0 6px;font-weight:500} .perch-app .perch-rel-label{margin:8px 0 2px;font-size:13px;color:#FFDA9E;font-weight:600} .perch-app .perch-rel-body{margin:4px 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-rel-src{color:#C1D6E1;font-size:12px;margin:4px 0} .perch-app .perch-rel-pair{display:flex;gap:12px;flex-wrap:wrap;margin:0 0 12px} .perch-app .perch-rel-side{flex:1 1 220px;min-width:0;padding:10px 12px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-rel-side-title{margin:0 0 4px;font-size:13px;color:#FFDA9E}' +
      ' .perch-app .perch-status-group{margin:16px 0} .perch-app .perch-status-count{margin-left:6px;color:#FFDA9E;font-size:14px;font-weight:400} .perch-app .perch-status-item{margin:0 0 12px;padding:10px 12px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-status-src-btn{margin:6px 0 0}' +
      ' .perch-app .perch-cat-sec{margin:16px 0} .perch-app .perch-cat-h{font-size:18px;margin:0 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-cat-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-cat-row{margin:0 0 10px} .perch-app .perch-cat-item{font:inherit;display:block;width:100%;text-align:left;padding:10px 12px;border:1px solid rgba(255,218,158,.35);border-radius:10px;background:transparent;color:#FFF3DC;cursor:pointer} .perch-app .perch-cat-name{color:#FFDA9E;margin-right:8px} .perch-app .perch-cat-ts{color:#C1D6E1;font-size:12px;margin-right:8px} .perch-app .perch-cat-body{display:block;white-space:pre-wrap;word-break:break-word;margin:4px 0} .perch-app .perch-cat-refs{display:block;color:#C1D6E1;font-size:12px} .perch-app .perch-cat-detail{margin:16px 0;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-cat-field{margin:4px 0;white-space:pre-wrap;word-break:break-word}' +
      ' .perch-app .perch-graph-h{font-size:18px;margin:12px 0 6px;font-weight:500;color:#FFDA9E} .perch-app .perch-graph-list{list-style:none;padding:0;margin:8px 0} .perch-app .perch-graph-row{margin:0 0 8px} .perch-app .perch-graph-item{font:inherit;display:block;width:100%;text-align:left;padding:10px 12px;border:1px solid rgba(255,218,158,.35);border-radius:10px;background:transparent;color:#FFF3DC;cursor:pointer} .perch-app .perch-graph-field{display:block;margin:2px 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-graph-edge{margin:0 0 6px;padding:6px 10px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-graph-edge-kind{color:#FFDA9E;margin-left:8px;font-size:13px} .perch-app .perch-graph-detail{margin:16px 0;padding:12px 14px;border:1px solid rgba(255,218,158,.35);border-radius:10px} .perch-app .perch-graph-body{white-space:pre-wrap;word-break:break-word;margin:6px 0 0} .perch-app .perch-graph-date{font-family:"Noto Serif SC","Source Han Serif SC",SimSun,serif;font-size:20px}';

    const STOP_TEXT = {
      'swap-incomplete': '换个地方还没收拾好', 'stale-epoch': '会话状态变了，需要刷新',
      forbidden: '现在没权限打开', 'no-host-support': '这个宿主不支持打开会话',
    };

    async function getJson(url) {
      try {
        if (typeof fetch !== 'function') return null;
        const res = await fetch(url, { cache: 'no-store' });
        if (!res || res.ok === false || (typeof res.status === 'number' && res.status !== 200)) return null;
        const data = await res.json();
        return data && typeof data === 'object' ? data : null;
      } catch { return null; }
    }
    async function fetchEntry() { const data = await getJson('/perch/api/entry'); return data && data.ok === true ? data : { ok: false }; }
    async function fetchToday(date, tz) {
      const data = await getJson('/perch/api/today?date=' + encodeURIComponent(date == null ? '' : date) + '&tz=' + encodeURIComponent(tz == null ? '' : tz));
      if (data && data.ok === true) return data;
      return { ok: false, reason: data && typeof data.reason === 'string' ? data.reason : '' };
    }
    async function fetchGraph(date, tz) {
      const data = await getJson('/perch/api/graph?date=' + encodeURIComponent(date == null ? '' : date) + '&tz=' + encodeURIComponent(tz == null ? '' : tz));
      return data && data.ok === true ? data : { ok: false };
    }
    async function fetchOverview() {
      const data = await getJson('/perch/api/overview');
      return data && data.ok === true ? data : { ok: false };
    }
    async function fetchBodies(ids) {
      const list = []; const seen = new Set();
      try {
        if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string' && id.trim() !== '' && !seen.has(id)) { seen.add(id); list.push(id); }
        const byId = {};
        for (let i = 0; i < list.length; i += 50) {
          const batch = list.slice(i, i + 50);
          const data = await getJson('/perch/api/bodies?ids=' + encodeURIComponent(batch.join(',')));
          if (!data || data.ok !== true || !Array.isArray(data.items)) return { ok: false };
          for (const item of data.items) if (item && typeof item.id === 'string') byId[item.id] = item;
        }
        return { ok: true, byId };
      } catch { return { ok: false }; }
    }
    async function fetchRevisions() { const data = await getJson('/perch/api/revisions'); return data && data.ok === true ? data : { ok: false }; }
    async function fetchMemoryStatus() { const data = await getJson('/perch/api/memory-status'); return data && data.ok === true ? data : { ok: false }; }
    async function fetchCatalog() { const data = await getJson('/perch/api/catalog'); return data && data.ok === true ? data : { ok: false }; }
    async function fetchCatalogRef(id) {
      const data = await getJson('/perch/api/catalog-ref?ref=' + encodeURIComponent(id == null ? '' : String(id)));
      return data && (data.ok === true || (data.kind === null && data.id === null && data.entry === null)) ? data : { ok: false };
    }
    async function fetchSources(ids) {
      const list = []; const seen = new Set();
      try { if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string' && id.trim() !== '' && !seen.has(id)) { seen.add(id); list.push(id); } } catch { return { ok: false }; }
      if (list.length === 0) return { ok: true, items: [], missing: [] };
      try {
        const items = [];
        for (let i = 0; i < list.length; i += 50) {
          const data = await getJson('/perch/api/sources?ids=' + encodeURIComponent(list.slice(i, i + 50).join(',')));
          if (!data || data.ok !== true || !Array.isArray(data.items)) return { ok: false };
          for (const item of data.items) items.push(item);
        }
        return { ok: true, items, missing: [] };
      } catch { return { ok: false }; }
    }

    function greet(d) { const hr = d.getHours(); return hr < 6 ? '夜深了' : hr < 12 ? '早上好' : hr < 18 ? '下午好' : '晚上好'; }

    function PerchArt() {
      return h('div', { className: 'perch-art', 'aria-hidden': true },
        h('svg', { viewBox: '0 0 320 200', role: 'presentation' },
          h('circle', { cx: 258, cy: 52, r: 42, fill: '#FFDA9E', opacity: 0.1 }),
          h('circle', { cx: 258, cy: 52, r: 18, fill: '#FFDA9E', opacity: 0.85 }),
          h('path', { d: 'M36 152 C80 96 156 62 238 68 C210 128 128 164 36 152 Z', fill: '#BCE6DD', opacity: 0.62 }),
          h('path', { d: 'M50 148 C112 120 170 94 230 72', fill: 'none', stroke: '#081729', strokeWidth: 2, opacity: 0.5 })));
    }

    const EP = { fact: '事实', relay: '转述', inference: '推测' };
    const FAIL_TEXT = '今天的记录没读出来，稍后再试';
    function two(n) { return (n < 10 ? '0' : '') + n; }
    function ymd(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
    function localTz() { try { return (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC'; } catch { return 'UTC'; } }
    function moveDay(date, delta) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
      return m ? ymd(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta)) : ymd(new Date());
    }
    function TodayView(props) {
      const api = props.api || {};
      const [date, setDate] = useState(() => ymd(new Date()));
      const [view, setView] = useState({ busy: true });
      const seq = useRef(0);
      useEffect(() => {
        let alive = true;
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true });
        (async () => {
          let r;
          try { r = await api.fetchToday(date, localTz()); } catch { r = { ok: false }; }
          if (!alive || seq.current !== mine) return;
          if (!r || r.ok !== true) { setView({ busy: false, fail: true }); return; }
          const ids = [];
          for (const it of (Array.isArray(r.items) ? r.items : [])) if (it && typeof it.id === 'string' && it.id !== '' && ids.indexOf(it.id) < 0) ids.push(it.id);
          let b = { ok: true, byId: {} };
          if (ids.length > 0) {
            try { b = await api.fetchBodies(ids); } catch { b = { ok: false }; }
            if (!alive || seq.current !== mine) return;
          }
          if (!b || b.ok !== true) { setView({ busy: false, fail: true }); return; }
          setView({ busy: false, today: r, bodies: b.byId || {} });
        })();
        return () => { alive = false; };
      }, [date]);
      const t = view.today;
      const shownDate = (t && t.range && t.range.date) || date;
      let content;
      if (view.busy) content = h('p', { className: 'perch-note' }, '正在翻今天的记录…');
      else if (view.fail || !t) content = h('p', { className: 'perch-note perch-error', role: 'alert' }, FAIL_TEXT);
      else if (t.state === 'no-visible') content = h('p', { className: 'perch-note' }, '今天没有可看的记录');
      else if (t.state === 'visible-no-speech' && t.coverage === 'complete') content = h('p', { className: 'perch-note' }, '今天有活动，但她没开口');
      else {
        const rows = [];
        for (const it of (Array.isArray(t.items) ? t.items : [])) {
          if (!it || typeof it.id !== 'string') continue;
          const b = view.bodies[it.id];
          if (!b) continue;
          const ep = EP[b.epistemic] || '';
          rows.push(h('li', { key: it.id, className: 'perch-day-item' },
            h('span', { className: 'perch-day-ts' }, String(it.ts || b.ts || '')),
            ep ? h('span', { className: 'perch-day-ep' }, ep) : null,
            h('p', { className: 'perch-day-body' }, typeof b.body === 'string' ? b.body : ''),
            b.truncated === true ? h('p', { className: 'perch-note' }, '仅显示部分原文') : null));
        }
        content = rows.length > 0 ? h('ul', { className: 'perch-day-list' }, rows) : null;
      }
      return h('div', { className: 'perch-app' },
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onBack }, '返回首页'),
          h('button', { type: 'button', className: 'perch-btn perch-map-btn', onClick: props.onMap }, '记忆图谱')),
        h('h1', { className: 'perch-title' }, '今天'),
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn perch-day-prev', onClick: () => setDate((d) => moveDay(d, -1)) }, '前一天'),
          h('span', { className: 'perch-day-date' }, shownDate),
          h('button', { type: 'button', className: 'perch-btn perch-day-next', onClick: () => setDate((d) => moveDay(d, 1)) }, '后一天')),
        t && t.coverage === 'partial' ? h('p', { className: 'perch-note perch-warn' }, '记录不完整，可能遗漏') : null,
        content);
    }

    const OV_ACTIONS = [['say', '说'], ['see', '看见'], ['think', '想'], ['do', '做']];
    const OV_FAIL = '总览读不出来，稍后再试';
    const OV_EMPTY = '还没有可看的记录';
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const tsText = (v) => (typeof v === 'string' && v !== '' ? v : '—');

    function MapView(props) {
      return h('div', { className: 'perch-app' },
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onHome }, '返回首页')),
        h('h1', { className: 'perch-title' }, '记忆图谱'),
        h('p', { className: 'perch-note' }, '这里是她留下的痕迹，挑一处慢慢看。'),
        h('button', { type: 'button', className: 'perch-entry perch-map-overview', onClick: props.onOverview }, '总览'),
        h('button', { type: 'button', className: 'perch-entry perch-map-relations', onClick: props.onRelations }, '关系'),
        h('button', { type: 'button', className: 'perch-entry perch-map-status', onClick: props.onStatus }, '记忆状态'),
        h('button', { type: 'button', className: 'perch-entry perch-map-entities', onClick: props.onEntities }, '实体'),
        h('button', { type: 'button', className: 'perch-entry perch-map-graph', onClick: props.onGraph }, '星图'));
    }

    const REL_FAIL = '关系读不出来，稍后再试';
    const REL_EMPTY = '还没有改口记录';
    const relVal = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
    function relSrcLine(src) {
      const kind = src && src.source && typeof src.source === 'object' ? src.source.kind : null;
      return '出处：kind=' + relVal(kind) + ' ts=' + relVal(src && src.ts) + ' type=' + relVal(src && src.type) + ' action=' + relVal(src && src.action);
    }
    function relBlock(id, view) {
      const b = view.bodies[id];
      if (!b || typeof b !== 'object') return null;
      const src = view.sources[id];
      return h('div', { className: 'perch-rel-block', key: id },
        h('p', { className: 'perch-rel-body' }, typeof b.body === 'string' ? b.body : ''),
        b.truncated === true ? h('p', { className: 'perch-note' }, '仅显示部分原文') : null,
        src ? h('p', { className: 'perch-rel-src' }, relSrcLine(src)) : null);
    }
    function RelationsView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true });
      const seq = useRef(0);
      function load() {
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true });
        (async () => {
          let r, m;
          try { [r, m] = await Promise.all([api.fetchRevisions(), api.fetchMemoryStatus()]); } catch { r = null; m = null; }
          if (seq.current !== mine) return;
          if (!r || r.ok !== true || !m || m.ok !== true) { setView({ busy: false, fail: true }); return; }
          const revisions = Array.isArray(r.revisions) ? r.revisions : [];
          const st = m.status && typeof m.status === 'object' ? m.status : {};
          const pairs = Array.isArray(st.contradictions) ? st.contradictions : [];
          const ids = []; const seen = new Set();
          const add = (id) => { if (typeof id === 'string' && id !== '' && !seen.has(id)) { seen.add(id); ids.push(id); } };
          for (const rev of revisions) if (rev && typeof rev === 'object') { add(rev.id); for (const id of (Array.isArray(rev.refs) ? rev.refs : [])) add(id); }
          for (const p of pairs) { if (p && typeof p === 'object') { add(p.a); add(p.b); } }
          let b = { ok: true, byId: {} }, s = { ok: true, items: [] };
          if (ids.length > 0) {
            try { [b, s] = await Promise.all([api.fetchBodies(ids), api.fetchSources(ids)]); } catch { b = null; s = null; }
            if (seq.current !== mine) return;
          }
          if (!b || b.ok !== true || !s || s.ok !== true) { setView({ busy: false, fail: true }); return; }
          const src = {};
          if (Array.isArray(s.items)) for (const item of s.items) if (item && typeof item.id === 'string') src[item.id] = item;
          setView({ busy: false, revisions, contradictions: pairs, bodies: b.byId || {}, sources: src });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; }; }, []);
      let content;
      if (view.busy) content = h('p', { className: 'perch-note' }, '正在读…');
      else if (view.fail) content = h('p', { className: 'perch-note perch-error', role: 'alert' }, REL_FAIL);
      else {
        const rows = [];
        for (const rev of (Array.isArray(view.revisions) ? view.revisions : [])) {
          if (!rev || typeof rev !== 'object') continue;
          const refs = Array.isArray(rev.refs) ? rev.refs : [];
          const orig = [];
          for (const id of refs) { const blk = relBlock(id, view); if (blk) orig.push(blk); }
          rows.push(h('section', { className: 'perch-rel-item', key: String(rev.id) },
            h('h2', { className: 'perch-rel-title' }, '原先 → 后来'), h('h3', { className: 'perch-rel-label' }, '原先'),
            refs.length === 0 ? h('p', { className: 'perch-note' }, '没有指向原先的记录') : h('div', { className: 'perch-rel-orig' }, orig),
            h('h3', { className: 'perch-rel-label' }, '后来'), relBlock(rev.id, view)));
        }
        const pairs = [];
        for (let i = 0; i < (Array.isArray(view.contradictions) ? view.contradictions.length : 0); i += 1) {
          const p = view.contradictions[i];
          if (!p || typeof p.a !== 'string' || typeof p.b !== 'string') continue;
          if (!view.bodies[p.a] || !view.bodies[p.b]) continue;
          pairs.push(h('div', { className: 'perch-rel-pair', key: 'pair-' + i },
            h('h3', { className: 'perch-rel-label' }, '矛盾 ' + p.a + ' 与 ' + p.b),
            h('div', { className: 'perch-rel-side perch-rel-a' }, relBlock(p.a, view)), h('div', { className: 'perch-rel-side perch-rel-b' }, relBlock(p.b, view))));
        }
        content = h('div', null,
          rows.length > 0 ? h('div', { className: 'perch-rel-list' }, rows) : h('p', { className: 'perch-note perch-empty' }, REL_EMPTY),
          pairs.length > 0 ? h('div', { className: 'perch-rel-contra' }, pairs) : null);
      }
      return h('div', { className: 'perch-app' },
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onBack }, '返回图谱入口'),
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onHome }, '返回首页')),
        h('h1', { className: 'perch-title' }, '关系'),
        view.busy || view.fail ? h('button', { type: 'button', className: 'perch-btn', onClick: load }, '再试一次') : null,
        content);
    }

    const MS_FAIL = '记忆状态读不出来，稍后再试';
    const MS_EMPTY_GROUP = '这一组没有记录';
    const MS_BODIES_FAIL = '正文没取到，只看得到分组';
    const MS_SRC_FAIL = '出处没取到';
    function statusBlock(id, view, toggleSrc) {
      const b = view.bodies[id];
      if (!b || typeof b !== 'object') return null;
      const ep = EP[b.epistemic] || '';
      const exp = !!view.expanded[id];
      const src = view.sourcesById[id];
      let srcNode = null;
      if (exp) {
        if (!src) srcNode = h('p', { className: 'perch-rel-src' }, '正在找出处…');
        else if (src.fail) srcNode = h('p', { className: 'perch-rel-src' }, MS_SRC_FAIL);
        else srcNode = src.items.map((it) => h('p', { className: 'perch-rel-src', key: String(it.id) }, relSrcLine(it)));
      }
      return h('div', { className: 'perch-status-item', key: id },
        typeof b.ts === 'string' && b.ts !== '' ? h('p', { className: 'perch-rel-src perch-status-ts' }, b.ts) : null,
        ep ? h('p', { className: 'perch-rel-label' }, ep) : null,
        h('p', { className: 'perch-rel-body' }, typeof b.body === 'string' ? b.body : ''),
        b.truncated === true ? h('p', { className: 'perch-note' }, '仅显示部分原文') : null,
        h('button', { type: 'button', className: 'perch-btn perch-status-src-btn', 'aria-expanded': exp, onClick: () => toggleSrc(id, exp) }, '看出处'),
        srcNode);
    }
    function MemoryStatusView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true, expanded: {}, sourcesById: {} });
      const seq = useRef(0);
      function load() {
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true, expanded: {}, sourcesById: {} });
        (async () => {
          let m;
          try { m = await api.fetchMemoryStatus(); } catch { m = null; }
          if (seq.current !== mine) return;
          if (!m || m.ok !== true || !m.status || typeof m.status !== 'object') { setView({ busy: false, fail: true, expanded: {}, sourcesById: {} }); return; }
          const st = m.status;
          const cold = Array.isArray(st.cold) ? st.cold : [];
          const almost = Array.isArray(st.almostSolidified) ? st.almostSolidified : [];
          const pairs = Array.isArray(st.contradictions) ? st.contradictions : [];
          const ids = []; const seen = new Set();
          const add = (id) => { if (typeof id === 'string' && id !== '' && !seen.has(id)) { seen.add(id); ids.push(id); } };
          for (const id of cold) add(id);
          for (const id of almost) add(id);
          for (const p of pairs) if (p && typeof p === 'object') { add(p.a); add(p.b); }
          let b = { ok: true, byId: {} };
          if (ids.length > 0) {
            try { b = await api.fetchBodies(ids); } catch { b = { ok: false }; }
            if (seq.current !== mine) return;
          }
          const okB = !!(b && b.ok === true && b.byId && typeof b.byId === 'object');
          setView({ busy: false, status: { cold, almost, pairs }, bodies: okB ? b.byId : {}, bodiesFail: !okB, expanded: {}, sourcesById: {} });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; }; }, []);
      function toggleSrc(id, isOpen) {
        if (isOpen) { setView((v) => { const e = Object.assign({}, v.expanded); delete e[id]; return Object.assign({}, v, { expanded: e }); }); return; }
        setView((v) => Object.assign({}, v, { expanded: Object.assign({}, v.expanded, { [id]: true }) }));
        if (view.sourcesById[id]) return;
        const mine = seq.current;
        (async () => {
          let r;
          try { r = await api.fetchSources([id]); } catch { r = { ok: false }; }
          if (seq.current !== mine) return;
          const items = r && r.ok === true && Array.isArray(r.items) ? r.items.filter((it) => it && it.id === id) : null;
          const rec = items && items.length > 0 ? { items } : { fail: true };
          setView((v) => Object.assign({}, v, { sourcesById: Object.assign({}, v.sourcesById, { [id]: rec }) }));
        })();
      }
      let content;
      if (view.busy) content = h('p', { className: 'perch-note' }, '正在读…');
      else if (view.fail) content = h('p', { className: 'perch-note perch-error', role: 'alert' }, MS_FAIL);
      else {
        const st = view.status || { cold: [], almost: [], pairs: [] };
        const blockOf = (id) => (typeof id === 'string' && id !== '' ? statusBlock(id, view, toggleSrc) : null);
        const grp = (key, title, ids) => {
          const rows = [];
          for (const id of ids) { const blk = blockOf(id); if (blk) rows.push(blk); }
          return h('section', { className: 'perch-status-group perch-status-' + key, key },
            h('h2', { className: 'perch-rel-title' }, title, h('span', { className: 'perch-status-count' }, '（' + ids.length + '）')),
            ids.length === 0 ? h('p', { className: 'perch-note perch-status-empty' }, MS_EMPTY_GROUP) : rows.length > 0 ? h('div', { className: 'perch-status-list' }, rows) : null);
        };
        const pairRows = [];
        for (let i = 0; i < st.pairs.length; i += 1) {
          const p = st.pairs[i];
          if (!p || typeof p.a !== 'string' || typeof p.b !== 'string') continue;
          const ba = blockOf(p.a), bb = blockOf(p.b);
          if (!ba || !bb) continue;
          pairRows.push(h('div', { className: 'perch-rel-pair', key: 'pair-' + i },
            h('div', { className: 'perch-rel-side perch-rel-a' }, ba),
            h('div', { className: 'perch-rel-side perch-rel-b' }, bb)));
        }
        content = h('div', { className: 'perch-status-groups' },
          view.bodiesFail ? h('p', { className: 'perch-note perch-warn' }, MS_BODIES_FAIL) : null,
          grp('cold', '冷', st.cold), grp('almost-solidified', '快固化', st.almost),
          h('section', { className: 'perch-status-group perch-status-contradictions' },
            h('h2', { className: 'perch-rel-title' }, '矛盾', h('span', { className: 'perch-status-count' }, '（' + st.pairs.length + '）')),
            st.pairs.length === 0 ? h('p', { className: 'perch-note perch-status-empty' }, MS_EMPTY_GROUP) : pairRows.length > 0 ? h('div', { className: 'perch-status-list' }, pairRows) : null));
      }
      return h('div', { className: 'perch-app' },
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onBack }, '返回图谱入口'),
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onHome }, '返回首页')),
        h('h1', { className: 'perch-title' }, '记忆状态'),
        view.busy || view.fail ? h('button', { type: 'button', className: 'perch-btn', onClick: load }, '再试一次') : null,
        content);
    }

    function OverviewView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true });
      const seq = useRef(0);
      function load() {
        const mine = seq.current + 1;
        seq.current = mine;
        setView({ busy: true });
        (async () => {
          let r;
          try { r = await api.fetchOverview(); } catch { r = { ok: false }; }
          if (seq.current !== mine) return;
          if (!r || r.ok !== true) { setView({ busy: false, fail: true }); return; }
          setView({ busy: false, data: r.overview && typeof r.overview === 'object' ? r.overview : {} });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; }; }, []);
      const o = view.data;
      let content;
      if (view.busy) content = h('p', { className: 'perch-note' }, '正在读…');
      else if (view.fail || !o) content = h('p', { className: 'perch-note perch-error', role: 'alert' }, OV_FAIL);
      else if (num(o.events) <= 0) content = h('p', { className: 'perch-note perch-empty' }, OV_EMPTY);
      else {
        const by = o.byAction && typeof o.byAction === 'object' ? o.byAction : {};
        const stats = OV_ACTIONS.map(([k, label]) => h('li', { key: k, className: 'perch-stat perch-stat-' + k },
          label + '（' + k + '）', h('b', null, String(num(by[k])))));
        const noAction = num(o.noAction);
        if (noAction > 0) stats.push(h('li', { key: 'noAction', className: 'perch-stat' }, '未分类', h('b', null, String(noAction))));
        content = h('div', null,
          h('p', { className: 'perch-note perch-overview-range' }, '日期范围：' + tsText(o.firstTs) + ' – ' + tsText(o.lastTs)),
          h('p', { className: 'perch-note perch-overview-total' }, '事件：', h('b', null, String(num(o.events)))),
          h('ul', { className: 'perch-stats' }, stats));
      }
      return h('div', { className: 'perch-app' },
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onBack }, '返回图谱入口'),
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onHome }, '返回首页')),
        h('h1', { className: 'perch-title' }, '总览'),
        view.busy || view.fail || !o ? h('button', { type: 'button', className: 'perch-btn', onClick: load }, '再试一次') : null,
        content);
    }

    const ENT_FAIL = '实体目录读不出来，稍后再试';
    const ENT_OPEN_FAIL = '这条记录打不开';
    const KIND_LABEL = { person: '人物', alias: '别名', impression: '印象', statement: '陈述', boundary: '边界', milestone: '节点' };
    function displayName(personId, aliases) {
      const names = []; try { if (aliases && typeof aliases === 'object') for (const k of Object.keys(aliases)) if (k.trim() !== '' && aliases[k] === personId) names.push(k); } catch { /* keep */ }
      return names.length > 0 ? names.join('/') : '未命名人物';
    }
    function catRefs(refs) {
      const ids = Array.isArray(refs) ? refs.filter((id) => typeof id === 'string' && id !== '') : [];
      return ids.length > 0 ? '引用：' + ids.join(', ') : '';
    }
    function catField(k, v) {
      if (v === undefined || v === null || (typeof v === 'object' && !Array.isArray(v))) return null;
      return h('p', { className: 'perch-cat-field', key: 'f-' + k }, k + '：' + (Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : String(v)));
    }
    function catDetail(detail, cat, aliases) {
      if (!detail) return null;
      let body;
      if (detail.busy) body = h('p', { className: 'perch-note' }, '正在读…');
      else if (detail.fail) body = h('p', { className: 'perch-note perch-error', role: 'alert' }, ENT_OPEN_FAIL);
      else {
        const d = detail.data || {}, entry = d.entry && typeof d.entry === 'object' ? d.entry : {}, kind = typeof d.kind === 'string' ? d.kind : '';
        const fields = [];
        for (const k of ['personId', 'lastTs', 'alias', 'canonical', 'subject', 'body', 'ts', 'refs', 'status']) { const f = catField(k, entry[k]); if (f) fields.push(f); }
        const related = [];
        if (kind === 'person' && Array.isArray(cat.impressions)) for (const imp of cat.impressions) {
          if (!imp || imp.subject !== entry.personId || typeof imp.id !== 'string') continue;
          const rl = catRefs(imp.refs);
          related.push(h('li', { className: 'perch-cat-row', key: 'rel-' + imp.id }, h('span', { className: 'perch-cat-name' }, displayName(imp.subject, aliases)), h('span', { className: 'perch-cat-body' }, typeof imp.body === 'string' ? imp.body : ''), rl ? h('span', { className: 'perch-cat-refs' }, rl) : null));
        }
        const label = KIND_LABEL[kind] ? KIND_LABEL[kind] + '（' + kind + '）' : (kind || '—');
        body = h('div', null, h('p', { className: 'perch-cat-kind' }, '类型：' + label), fields,
          kind === 'person' ? h('div', { className: 'perch-cat-related' }, h('h3', { className: 'perch-cat-h' }, '关联印象'), related.length > 0 ? h('ul', { className: 'perch-cat-list' }, related) : h('p', { className: 'perch-note' }, '还没有印象')) : null);
      }
      return h('section', { className: 'perch-cat-detail' }, h('h2', { className: 'perch-cat-h' }, '详情'), body);
    }
    function EntitiesView(props) {
      const api = props.api || {};
      const [view, setView] = useState({ busy: true });
      const [detail, setDetail] = useState(null);
      const seq = useRef(0), dseq = useRef(0);
      function load() {
        const mine = seq.current + 1; seq.current = mine; dseq.current += 1; setView({ busy: true }); setDetail(null);
        (async () => {
          let r; try { r = await api.fetchCatalog(); } catch { r = null; }
          if (seq.current !== mine) return;
          setView(r && r.ok === true ? { busy: false, catalog: r } : { busy: false, fail: true });
        })();
      }
      useEffect(() => { load(); return () => { seq.current += 1; dseq.current += 1; }; }, []);
      function open(id) {
        const mine = dseq.current + 1; dseq.current = mine; setDetail({ busy: true });
        (async () => {
          let r; try { r = await api.fetchCatalogRef(id); } catch { r = null; }
          if (dseq.current !== mine) return;
          setDetail(r && r.ok === true ? { busy: false, data: r } : { busy: false, fail: true });
        })();
      }
      let content;
      if (view.busy) content = h('p', { className: 'perch-note' }, '正在读…');
      else if (view.fail) content = h('p', { className: 'perch-note perch-error', role: 'alert' }, ENT_FAIL);
      else {
        const cat = view.catalog || {}, aliases = cat.aliases && typeof cat.aliases === 'object' ? cat.aliases : {}, people = Array.isArray(cat.people) ? cat.people : [], impressions = Array.isArray(cat.impressions) ? cat.impressions : [], self = cat.self && typeof cat.self === 'object' ? cat.self : {};
        const section = (key, title, emptyText, rows) => h('section', { className: 'perch-cat-sec perch-cat-' + key, key }, h('h2', { className: 'perch-cat-h' }, title), rows.length > 0 ? h('ul', { className: 'perch-cat-list' }, rows) : h('p', { className: 'perch-note perch-cat-empty' }, emptyText));
        const personRows = [], impressionRows = [];
        for (const p of people) {
          if (!p || typeof p.personId !== 'string' || p.personId === '') continue;
          personRows.push(h('li', { key: 'p-' + p.personId, className: 'perch-cat-row' }, h('button', { type: 'button', className: 'perch-cat-item perch-cat-person', onClick: () => open(p.personId) }, h('span', { className: 'perch-cat-name' }, displayName(p.personId, aliases)), typeof p.lastTs === 'string' && p.lastTs !== '' ? h('span', { className: 'perch-cat-ts' }, p.lastTs) : null)));
        }
        for (const im of impressions) {
          if (!im || typeof im.id !== 'string' || im.id === '') continue;
          const rl = catRefs(im.refs);
          impressionRows.push(h('li', { key: 'i-' + im.id, className: 'perch-cat-row' }, h('button', { type: 'button', className: 'perch-cat-item perch-cat-impression', onClick: () => open(im.id) }, h('span', { className: 'perch-cat-name' }, displayName(im.subject, aliases)), h('span', { className: 'perch-cat-body' }, typeof im.body === 'string' ? im.body : ''), rl ? h('span', { className: 'perch-cat-refs' }, rl) : null)));
        }
        const group = (key, title, list) => {
          const rows = [];
          for (const it of (Array.isArray(list) ? list : [])) {
            if (!it || typeof it.id !== 'string' || it.id === '') continue;
            const rl = catRefs(it.refs);
            rows.push(h('li', { key: key + '-' + it.id, className: 'perch-cat-row' }, h('button', { type: 'button', className: 'perch-cat-item perch-cat-' + key, onClick: () => open(it.id) }, typeof it.ts === 'string' && it.ts !== '' ? h('span', { className: 'perch-cat-ts' }, it.ts) : null, h('span', { className: 'perch-cat-body' }, typeof it.body === 'string' ? it.body : ''), rl ? h('span', { className: 'perch-cat-refs' }, rl) : null)));
          }
          return section('self-' + key, title, '这一组没有记录', rows);
        };
        content = h('div', null,
          section('people', '人物', '还没有人物', personRows),
          section('impressions', '实体', '还没有印象', impressionRows),
          h('div', { className: 'perch-cat-self' }, h('h2', { className: 'perch-cat-h' }, '她自己'), group('statements', '陈述', self.statements), group('boundaries', '边界', self.boundaries), group('milestones', '节点', self.milestones)),
          catDetail(detail, cat, aliases));
      }
      return h('div', { className: 'perch-app' },
        h('div', { className: 'perch-nav' }, h('button', { type: 'button', className: 'perch-btn', onClick: props.onBack }, '返回图谱入口'), h('button', { type: 'button', className: 'perch-btn', onClick: props.onHome }, '返回首页')),
        h('h1', { className: 'perch-title' }, '实体'),
        view.busy || view.fail ? h('button', { type: 'button', className: 'perch-btn', onClick: load }, '再试一次') : null,
        content);
    }

    const GR_FAIL = '星图读不出来，稍后再试';
    const GR_EMPTY = '这一天还没有可看的记录';
    const GR_MORE = '只显示了部分节点，下面是稳定的展示选集';
    const GR_OPEN_FAIL = '这条记录打不开';
    const GR_KIND = { memory: '记忆', person: '人物', entity: '实体' };
    const GR_EDGE = { revision: '改口', contradiction: '矛盾', source: '出处' };
    function graphVal(v) {
      if (v === undefined || v === null) return '—';
      if (Array.isArray(v)) return v.filter((x) => typeof x === 'string').join(', ') || '—';
      if (typeof v === 'object') return null;
      return String(v);
    }
    function graphNodeKeys(n) {
      if (n.kind === 'memory') return ['id', 'ts', 'type', 'action'];
      if (n.kind === 'person') return ['personId', 'lastTs'];
      return Object.keys(n);
    }
    function graphFields(n, keys) {
      const out = [];
      for (const k of (keys || graphNodeKeys(n))) {
        const s = graphVal(n ? n[k] : undefined);
        if (s !== null) out.push(h('span', { className: 'perch-graph-field', key: 'f-' + k }, k + '：' + s));
      }
      return out;
    }
    function graphDetail(detail, onClose) {
      if (!detail) return null;
      const n = detail.node || {};
      let body;
      if (detail.busy) body = h('p', { className: 'perch-note' }, '正在读…');
      else if (n.kind === 'memory') {
        const b = detail.body;
        if (detail.fail || !b) body = h('p', { className: 'perch-note perch-error', role: 'alert' }, GR_OPEN_FAIL);
        else body = h('div', null,
          EP[b.epistemic] ? h('p', { className: 'perch-rel-label' }, EP[b.epistemic]) : null,
          h('p', { className: 'perch-graph-body' }, typeof b.body === 'string' ? b.body : ''),
          b.truncated === true ? h('p', { className: 'perch-note' }, '仅显示部分原文') : null);
      } else body = null;
      return h('section', { className: 'perch-graph-detail' },
        h('h2', { className: 'perch-graph-h' }, '详情'),
        graphFields(n, graphNodeKeys(n)), body,
        h('button', { type: 'button', className: 'perch-btn perch-graph-close', onClick: onClose }, '关闭详情'));
    }
    function GraphView(props) {
      const api = props.api || {};
      const tz = localTz();
      const [date, setDate] = useState(() => ymd(new Date()));
      const [tick, setTick] = useState(0);
      const [view, setView] = useState({ busy: true });
      const [detail, setDetail] = useState(null);
      const seq = useRef(0), dseq = useRef(0);
      useEffect(() => {
        let alive = true;
        const mine = seq.current + 1;
        seq.current = mine; dseq.current += 1; setDetail(null); setView({ busy: true });
        (async () => {
          let r;
          try { r = await api.fetchGraph(date, tz); } catch { r = null; }
          if (!alive || seq.current !== mine) return;
          if (!r || r.ok !== true) { setView({ busy: false, fail: true }); return; }
          setView({ busy: false, data: r });
        })();
        return () => { alive = false; dseq.current += 1; };
      }, [date, tick]);
      function openNode(n) {
        const mine = dseq.current + 1; dseq.current = mine;
        if (n.kind !== 'memory') { setDetail({ node: n }); return; }
        setDetail({ node: n, busy: true });
        (async () => {
          let r;
          try { r = await api.fetchBodies([n.id]); } catch { r = null; }
          if (dseq.current !== mine) return;
          const item = r && r.ok === true && r.byId && typeof r.byId === 'object' ? r.byId[n.id] : null;
          setDetail({ node: n, body: item, fail: !item });
        })();
      }
      function closeDetail() { dseq.current += 1; setDetail(null); }
      const g = view.data;
      const shownDate = (g && g.range && g.range.date) || date;
      let content;
      if (view.busy) content = h('p', { className: 'perch-note' }, '正在读…');
      else if (view.fail || !g) content = h('p', { className: 'perch-note perch-error', role: 'alert' }, GR_FAIL);
      else {
        const nodes = Array.isArray(g.nodes) ? g.nodes : [];
        if (nodes.length === 0) content = h('p', { className: 'perch-note perch-graph-empty' }, GR_EMPTY);
        else {
          const st = g.stats && typeof g.stats === 'object' ? g.stats : {};
          const bk = st.byKind && typeof st.byKind === 'object' ? st.byKind : {};
          const be = st.byEdgeKind && typeof st.byEdgeKind === 'object' ? st.byEdgeKind : {};
          const stat = (key, label, v) => h('li', { key, className: 'perch-stat perch-graph-stat-' + key }, label, h('b', null, String(num(v))));
          const stats = [
            stat('nodes', '总节点', st.totalNodes), stat('edges', '总边', st.totalEdges),
            stat('memory', '记忆', bk.memory), stat('person', '人物', bk.person), stat('entity', '实体', bk.entity),
            stat('revision', '改口', be.revision), stat('contradiction', '矛盾', be.contradiction), stat('source', '出处', be.source),
          ];
          const group = (kind) => {
            const rows = [];
            for (const n of nodes) if (n && n.kind === kind && typeof n.id === 'string' && n.id !== '') {
              rows.push(h('li', { key: kind + '-' + n.id, className: 'perch-graph-row' },
                h('button', { type: 'button', className: 'perch-graph-item perch-graph-' + kind, onClick: () => openNode(n) }, graphFields(n, graphNodeKeys(n)))));
            }
            return rows.length === 0 ? null : h('section', { key: kind, className: 'perch-graph-sec perch-graph-sec-' + kind },
              h('h2', { className: 'perch-graph-h' }, GR_KIND[kind]), h('ul', { className: 'perch-graph-list' }, rows));
          };
          const edgeRows = [];
          const edges = Array.isArray(g.edges) ? g.edges : [];
          for (let i = 0; i < edges.length; i += 1) {
            const e = edges[i];
            if (!e || typeof e.from !== 'string' || typeof e.to !== 'string') continue;
            const kind = String(e.kind);
            edgeRows.push(h('li', { key: 'e-' + i, className: 'perch-graph-edge' },
              h('span', { className: 'perch-graph-edge-ends' }, e.from + ' → ' + e.to),
              h('span', { className: 'perch-graph-edge-kind' }, (GR_EDGE[kind] || kind) + '（' + kind + '）')));
          }
          content = h('div', null,
            g.truncated === true ? h('p', { className: 'perch-note perch-graph-more' }, GR_MORE) : null,
            h('ul', { className: 'perch-stats perch-graph-stats' }, stats),
            group('memory'), group('person'), group('entity'),
            h('section', { className: 'perch-graph-sec perch-graph-sec-edges' },
              h('h2', { className: 'perch-graph-h' }, '连线'),
              edgeRows.length > 0 ? h('ul', { className: 'perch-graph-list perch-graph-edges' }, edgeRows) : h('p', { className: 'perch-note' }, '这一天没有连线')),
            graphDetail(detail, closeDetail));
        }
      }
      return h('div', { className: 'perch-app' },
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onBack }, '返回图谱入口'),
          h('button', { type: 'button', className: 'perch-btn', onClick: props.onHome }, '返回首页')),
        h('h1', { className: 'perch-title' }, '星图'),
        h('div', { className: 'perch-nav' },
          h('button', { type: 'button', className: 'perch-btn perch-graph-prev', onClick: () => setDate((d) => moveDay(d, -1)) }, '前一天'),
          h('span', { className: 'perch-graph-date' }, shownDate),
          h('button', { type: 'button', className: 'perch-btn perch-graph-next', onClick: () => setDate((d) => moveDay(d, 1)) }, '后一天')),
        view.fail && !view.busy ? h('button', { type: 'button', className: 'perch-btn', onClick: () => setTick((x) => x + 1) }, '再试一次') : null,
        content);
    }

    function PerchApp(props) {
      const api = (props && props.api) || {};
      const [page, setPage] = useState('home');
      const [entry, setEntry] = useState(null);
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);

      useEffect(() => {
        let alive = true;
        Promise.resolve(api.fetchEntry ? api.fetchEntry() : null).then((r) => { if (alive) setEntry(r || { ok: false }); }, () => { if (alive) setEntry({ ok: false }); });
        return () => { alive = false; };
      }, []);

      async function onContinue() {
        setBusy(true); setError('');
        try {
          const r = await api.fetchEntry();
          setEntry(r || { ok: false });
          const ok = r && r.ok === true && r.mode === 'continue' && r.target && r.target.sessionId && api.openSession(r.target.sessionId);
          if (!ok) setError('现在没法继续，稍后再试');
        } catch { setEntry({ ok: false }); setError('现在没法继续，稍后再试'); }
        setBusy(false);
      }

      if (page === 'today') return h(TodayView, { api, onBack: () => setPage('home'), onMap: () => setPage('map') });
      if (page === 'map') return h(MapView, { onHome: () => setPage('home'), onOverview: () => setPage('overview'), onRelations: () => setPage('relations'), onStatus: () => setPage('status'), onEntities: () => setPage('entities'), onGraph: () => setPage('graph') });
      if (page === 'entities') return h(EntitiesView, { api, onBack: () => setPage('map'), onHome: () => setPage('home') });
      if (page === 'overview') return h(OverviewView, { api, onBack: () => setPage('map'), onHome: () => setPage('home') });
      if (page === 'relations') return h(RelationsView, { api, onBack: () => setPage('map'), onHome: () => setPage('home') });
      if (page === 'status') return h(MemoryStatusView, { api, onBack: () => setPage('map'), onHome: () => setPage('home') });
      if (page === 'graph') return h(GraphView, { api, onBack: () => setPage('map'), onHome: () => setPage('home') });

      const now = new Date();
      const dateText = now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日 周' + '日一二三四五六'.charAt(now.getDay());
      const note = (text) => h('p', { className: 'perch-note' }, text);
      let action;
      if (entry && entry.ok === true && entry.mode === 'continue') action = h('button', { type: 'button', className: 'perch-btn', onClick: onContinue, disabled: busy }, busy ? '正在看看…' : '继续聊天');
      else if (entry && entry.ok === true && entry.mode === 'first') action = note('还没有会话');
      else action = note(entry ? STOP_TEXT[entry.reason] || '暂时打不开' : '正在看看…');

      return h('div', { className: 'perch-app' },
        h('p', { className: 'perch-date' }, dateText),
        h('h1', { className: 'perch-title' }, greet(now)),
        h(PerchArt),
        action,
        error ? h('p', { className: 'perch-note perch-error', role: 'alert' }, error) : null,
        h('button', { type: 'button', className: 'perch-btn perch-today-btn', onClick: () => setPage('today') }, '看看今天'),
        h('button', { type: 'button', className: 'perch-btn perch-map-btn', onClick: () => setPage('map') }, '记忆图谱'));
    }

    function PerchIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
        h('path', { d: 'M4 19 Q11 16 19 5 Q17 15 4 19 Z' }),
        h('path', { d: 'M6 17 Q11 12 17 8' }));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const api = {
          fetchEntry, fetchToday, fetchBodies, fetchGraph, fetchOverview, fetchRevisions, fetchMemoryStatus, fetchSources, fetchCatalog, fetchCatalogRef,
          openSession(id) {
            try {
              const svc = ctx.get('uiWorkspace');
              if (!svc || typeof svc.openSession !== 'function') return false;
              svc.openSession(id);
              return true;
            } catch { return false; }
          },
        };
        ctx.effect(() => {
          const st = document.createElement('style');
          st.setAttribute('data-perch-ui', '');
          st.textContent = CSS;
          document.head.appendChild(st);
          return () => st.remove();
        }, 'perch: ui style');
        ctx.effect(() => {
          const offMain = ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-perch', inject: () => ({ api }) }, PerchApp));
          const offIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'dsh-perch', order: 900, label: 'perch' }, PerchIcon));
          return () => { offMain(); offIcon(); };
        }, 'perch: slots');
      },
    };
  },
});
