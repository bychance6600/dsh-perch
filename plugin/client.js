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
      ' .perch-app .perch-nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0} .perch-app .perch-day-date{font-family:"Noto Serif SC","Source Han Serif SC",SimSun,serif;font-size:20px} .perch-app .perch-day-list{list-style:none;padding:0;margin:12px 0} .perch-app .perch-day-item{margin:0 0 12px;padding:12px 14px;border-left:2px solid #FFDA9E;background:rgba(255,218,158,.06);border-radius:8px} .perch-app .perch-day-ts{color:#C1D6E1;font-size:12px;margin-right:8px} .perch-app .perch-day-ep{color:#FFDA9E;font-size:12px} .perch-app .perch-day-body{margin:6px 0 0;white-space:pre-wrap;word-break:break-word} .perch-app .perch-warn{color:#FFDA9E}';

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
        h('button', { type: 'button', className: 'perch-entry perch-map-overview', onClick: props.onOverview }, '总览'));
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
      if (page === 'map') return h(MapView, { onHome: () => setPage('home'), onOverview: () => setPage('overview') });
      if (page === 'overview') return h(OverviewView, { api, onBack: () => setPage('map'), onHome: () => setPage('home') });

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
          fetchEntry, fetchToday, fetchBodies, fetchOverview,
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
