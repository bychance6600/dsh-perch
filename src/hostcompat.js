/** 运行时能力自检：只读宿主 ctx，探测异常按「缺失」处理，永不抛。 */

export const REQUIRED_HOST_APIS = Object.freeze([
  Object.freeze({ api: 'webServer.register', label: '网页服务注册能力', critical: true }),
  Object.freeze({ api: 'effect', label: '生命周期挂载能力', critical: false }),
  Object.freeze({ api: 'tools.register', label: '工具注册能力', critical: false }),
  Object.freeze({ api: 'tools.list', label: '工具清单能力', critical: false }),
  Object.freeze({ api: 'tools.guard', label: '工具守卫能力', critical: false }),
  Object.freeze({ api: 'tools.restrict', label: '工具白名单能力', critical: false }),
  Object.freeze({ api: 'on', label: '事件监听能力', critical: false }),
]);

function probe(ctx, dotted) {
  let cur = ctx;
  try {
    for (const key of dotted.split('.')) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[key];
    }
    return cur;
  } catch { return undefined; }
}

export function checkHostCompatibility(ctx) {
  try {
    const missing = [];
    for (const item of REQUIRED_HOST_APIS) {
      let ok = false;
      try { ok = typeof probe(ctx, item.api) === 'function'; } catch { ok = false; }
      if (!ok) missing.push({ api: item.api, label: item.label, critical: item.critical === true });
    }
    const ok = missing.length === 0;
    const criticalMissing = missing.some((m) => m.critical);
    const message = ok ? '' : '宿主版本不兼容/缺某能力：' + missing.map((m) => m.label).join('、');
    return { ok, missing, message, criticalMissing, degraded: !ok && !criticalMissing };
  } catch {
    const missing = REQUIRED_HOST_APIS.map((item) => ({ api: item.api, label: item.label, critical: item.critical === true }));
    return { ok: false, missing, message: '宿主版本不兼容/缺某能力：' + missing.map((m) => m.label).join('、'), criticalMissing: true, degraded: false };
  }
}

/** 路由用报告：只带能力结论与缺失标签，不带 ctx 内部信息。 */
export function hostCompatReport(ctx) {
  const r = checkHostCompatibility(ctx);
  return { ok: r.ok, compatible: r.ok, missing: r.missing, message: r.message };
}
