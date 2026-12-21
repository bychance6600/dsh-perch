window.__ModuleLoader__.load({
  id: 'perch-host-probe',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;
    const KEY = 'perch-host-probe';
    const CSS = [
      '.perch-probe{--perch-probe-accent:var(--dsw-alias-label-primary);box-sizing:border-box;width:100%;height:100%;overflow:auto;padding:16px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:13px/1.6 system-ui,sans-serif}',
      '.perch-probe h1{font-size:18px;margin:0 0 12px}',
      '.perch-probe-card{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:8px;padding:10px 12px;margin:0 0 10px;max-width:100%}',
      '.perch-probe-card h2{font-size:13px;margin:0 0 6px}',
      '.perch-probe p{margin:2px 0;overflow-wrap:anywhere}',
      '.perch-probe .pv-row{display:flex;flex-wrap:wrap;gap:4px 16px}',
      '.perch-probe canvas{display:block;width:100%;height:120px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px}',
      '.perch-probe button{font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:5px 10px;margin:6px 0}',
    ].join('');

    function Card({ n, title, children }) {
      return h('div', { className: 'perch-probe-card' }, h('h2', null, n + '. ' + title), children);
    }

    function useMetrics(ref) {
      const [m, setM] = useState({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1, bw: 0, bh: 0, of: false, n: 0, ro: typeof ResizeObserver === 'function' });
      useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        let n = 0;
        const read = () => {
          const r = el.getBoundingClientRect();
          n += 1;
          setM({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1, bw: r.width, bh: r.height, of: el.scrollWidth > el.clientWidth + 1, n, ro: typeof ResizeObserver === 'function' });
        };
        read();
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : null;
        if (ro) ro.observe(el);
        window.addEventListener('resize', read);
        return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', read); };
      }, []);
      return m;
    }

    function CanvasBlock() {
      const cref = useRef(null), fref = useRef(null), sref = useRef(null);
      const [err, setErr] = useState('');
      useEffect(() => {
        const c = cref.current;
        const g = c && c.getContext ? c.getContext('2d') : null;
        if (!g) { setErr('降级：canvas.getContext("2d") 为 null（低配/无 Canvas）'); return undefined; }
        const accent = getComputedStyle(c).getPropertyValue('--perch-probe-accent').trim() || '#4f86c6';
        let raf = 0, n = 0, on = false;
        const tick = () => {
          const dpr = window.devicePixelRatio || 1;
          const w = c.clientWidth || 260, hh = c.clientHeight || 120;
          const pw = Math.round(w * dpr), ph = Math.round(hh * dpr);
          if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.clearRect(0, 0, w, hh);
          const a = n * 0.025, cx = w / 2, cy = hh / 2, R = Math.min(w, hh) * 0.34, pts = [];
          for (let xi = 0; xi < 2; xi++) for (let yi = 0; yi < 2; yi++) for (let zi = 0; zi < 2; zi++) {
            const x = xi * 2 - 1, y = yi * 2 - 1, z = zi * 2 - 1;
            const X = x * Math.cos(a) - z * Math.sin(a), Z0 = x * Math.sin(a) + z * Math.cos(a);
            const Y = y * Math.cos(a * 0.6) - Z0 * Math.sin(a * 0.6), Z = y * Math.sin(a * 0.6) + Z0 * Math.cos(a * 0.6);
            const k = 6 / (4 + Z);
            pts.push([cx + X * R * k, cy + Y * R * k]);
          }
          g.strokeStyle = accent; g.fillStyle = accent; g.lineWidth = 1.4;
          g.beginPath();
          for (const [i, j] of [[0,1],[0,2],[0,4],[1,3],[1,5],[2,3],[2,6],[3,7],[4,5],[4,6],[5,7],[6,7]]) { g.moveTo(pts[i][0], pts[i][1]); g.lineTo(pts[j][0], pts[j][1]); }
          g.stroke();
          for (const p of pts) { g.beginPath(); g.arc(p[0], p[1], 1.7, 0, 6.283); g.fill(); }
          n += 1;
          if (fref.current) fref.current.textContent = '帧 ' + n;
          raf = requestAnimationFrame(tick);
        };
        const start = () => { if (on) return; on = true; if (sref.current) sref.current.textContent = '运行中'; raf = requestAnimationFrame(tick); };
        const stop = () => { on = false; cancelAnimationFrame(raf); if (sref.current) sref.current.textContent = '已停（页签隐藏）'; };
        const onVis = () => { if (document.visibilityState === 'hidden') stop(); else start(); };
        document.addEventListener('visibilitychange', onVis);
        if (document.visibilityState === 'hidden') stop(); else start();
        return () => { on = false; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis); };
      }, []);
      return h('div', null,
        err ? h('p', null, err) : h('div', null,
          h('p', null, '状态：', h('span', { ref: sref }, '运行中'), ' · ', h('span', { ref: fref }, '帧 0'), ' · 结论：可用（Canvas 2D + requestAnimationFrame；隐藏即停）'),
          h('canvas', { ref: cref, 'aria-label': '3D 探针立方体动画' }),
        ),
      );
    }

    function ResourceBlock({ rootRef }) {
      const [res, setRes] = useState(null);
      const [vars, setVars] = useState(null);
      useEffect(() => {
        let alive = true;
        const load = (name, url) => new Promise((resolve) => {
          const t0 = performance.now();
          const img = new Image();
          img.onload = () => resolve({ ok: true, name, w: img.naturalWidth, h: img.naturalHeight, ms: Math.round(performance.now() - t0) });
          img.onerror = () => resolve({ ok: false, name, ms: Math.round(performance.now() - t0) });
          img.src = url;
        });
        Promise.all([
          load('probe.svg', require.asset('plugins/perch-host-probe/assets/probe.svg')),
          load('probe.webp', require.asset('plugins/perch-host-probe/assets/probe.webp')),
        ]).then(([a, b]) => { if (alive) setRes({ a, b }); });
        const el = rootRef.current;
        const cs = el ? getComputedStyle(el) : null;
        const val = (name) => (cs && cs.getPropertyValue(name).trim()) || '空';
        if (alive) setVars({ host: val('--dsw-alias-label-primary'), bg: val('--dsw-alias-bg-layer-1'), local: val('--perch-probe-accent') });
        return () => { alive = false; };
      }, []);
      const fmt = (r) => r ? r.name + '：' + (r.ok ? '成功' : '失败') + ' ' + (r.ok ? r.w + '×' + r.h : '—') + ' ' + r.ms + 'ms' : '加载中…';
      const allOk = res && res.a.ok && res.b.ok;
      const varsOk = vars && vars.host !== '空' && vars.bg !== '空' && vars.local !== '空';
      return h('div', null,
        h('p', null, fmt(res && res.a)),
        h('p', null, fmt(res && res.b)),
        h('p', null, res ? '结论：' + (allOk ? '可用（bundle 本地资源加载成功）' : '受限/不可用（部分资源失败，见上）') : '结论：加载中…'),
        h('p', null, 'CSS 变量：' + (vars ? `host label=${vars.host}；host bg=${vars.bg}；本地 accent=${vars.local}` : '读取中…')),
        h('p', null, vars ? '结论：' + (varsOk ? '可用（host token 与本地变量均读取到）' : '受限（变量为空）') : '结论：读取中…'),
        h('p', null, '观测限制：仅测 Web 端 /plugins 本地路由（require.asset）；部署 CSP/离线壳未验证。'),
      );
    }

    function SessionBlock({ useSessions, api }) {
      const id = useSessions((s) => {
        for (const k in s.byId) {
          const r = s.byId[k];
          if (r && r.retainedBy && (r.retainedBy.mainView || 0) > 0) return k;
        }
        return undefined;
      });
      const [apiText, setApiText] = useState('检测中…');
      const [result, setResult] = useState('未调用');
      useEffect(() => { setApiText(api.check()); }, []);
      const jump = () => {
        setApiText(api.check());
        if (!id) { setResult('无目标：没有 mainView 保留的当前会话'); return; }
        setResult(api.open(id));
      };
      return h(Card, { n: 3, title: '会话跳转' },
        h('p', null, 'API：' + apiText),
        h('p', null, '目标：' + (id || '无目标')),
        h('button', { type: 'button', onClick: jump, disabled: !id }, '尝试会话跳转'),
        h('p', null, '结果：' + result),
        h('p', null, '不代发消息。返回：重新点击左侧栏探针图标「perch host probe」（浏览器后退不保证切回）。'),
      );
    }

    function Probe(props) {
      const rootRef = useRef(null);
      const m = useMetrics(rootRef);
      const narrow = m.w <= 420;
      const sx = (m.bw / 1440).toFixed(3), sy = (m.bh / 900).toFixed(3);
      return h('section', { ref: rootRef, className: 'perch-probe' },
        h('h1', null, 'perch host probe'),
        h(Card, { n: 1, title: '主面板' },
          h('p', null, '已显示：main 槽位 key = ' + KEY),
          h('p', null, '未占用 conversation（保留会话主面板）；结论：可用（main keyed 槽位已挂载）'),
        ),
        h(Card, { n: 2, title: '尺寸与缩放' },
          h('p', null, `window ${m.w}×${m.h} · devicePixelRatio ${m.dpr} · 缩放比宽 ${sx} / 高 ${sy}（1440×900 设计坐标）`),
          h('p', null, `面板 rect ${Math.round(m.bw)}×${Math.round(m.bh)} · 更新 ${m.n} 次`),
          h('p', null, '结论：' + (m.ro ? '可用（ResizeObserver 实时更新）' : '受限（无 ResizeObserver，仅 window resize 更新）')),
        ),
        h(SessionBlock, { useSessions: props.useSessions, api: props.api }),
        h(Card, { n: 4, title: 'Canvas 3D' }, h(CanvasBlock)),
        h(Card, { n: 5, title: '本地资源' }, h(ResourceBlock, { rootRef })),
        h(Card, { n: 6, title: '移动端（窄窗）' },
          h('p', null, `当前窗口宽 ${m.w}px；≤420px：${narrow ? '是' : '否'}；横向溢出：${m.of ? '是' : '否'}；换行：flex-wrap 已启用`),
          h('p', null, '结论：' + (narrow ? (m.of ? '受限（≤420px 出现横向溢出）' : '窄窗可用（≤420px 无横向溢出）') : '未验证（需缩到 ≤420px 再读）')),
          h('p', null, '手机真机/原生：另测，未验证'),
        ),
      );
    }

    function ProbeIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 36 36', 'aria-hidden': true },
        h('circle', { cx: 15, cy: 15, r: 8, fill: 'none', stroke: 'currentColor', strokeWidth: 2.6 }),
        h('path', { d: 'M21.2 21.2 L29.5 29.5', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round' }),
        h('circle', { cx: 15, cy: 15, r: 2.4, fill: '#e0a33a' }),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const api = {
          check() {
            try {
              const svc = ctx.get('uiWorkspace');
              return svc && typeof svc.openSession === 'function' ? '可用：ctx.uiWorkspace.openSession' : '不可用：未注入 ctx.uiWorkspace';
            } catch (e) { return '不可用：' + ((e && e.message) || String(e)); }
          },
          open(id) {
            try {
              const svc = ctx.get('uiWorkspace');
              if (!svc || typeof svc.openSession !== 'function') return '不可用：ctx.uiWorkspace.openSession 未提供';
              svc.openSession(id);
              return '已调用 UiWorkspace.openSession(' + id + ')';
            } catch (e) { return '错误：' + ((e && e.message) || String(e)); }
          },
        };
        ctx.effect(() => {
          const st = document.createElement('style');
          st.setAttribute('data-perch-host-probe', '');
          st.textContent = CSS;
          document.head.appendChild(st);
          return () => st.remove();
        }, 'perch-host-probe: style');
        ctx.effect(() => {
          const offMain = ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main', key: KEY, inject: () => ({ api }),
          }, Probe));
          const offIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist', id: KEY, order: 900, label: 'perch host probe',
          }, ProbeIcon));
          return () => { offMain(); offIcon(); };
        }, 'perch-host-probe: slots');
      },
    };
  },
});
