import { continueEntry } from '../src/continueentry.js';
import { readEvents } from '../src/snapshot.js';
import { readToday } from '../src/dayread.js';
import { readBodies } from '../src/readbodies.js';
import { readOverview, readRevisions, readSources, readMemoryStatus } from '../src/readquery.js';
import { readCatalog, resolveCatalogRef } from '../src/catalogmap.js';
import { readGraphDisplay } from '../src/graphdisplay.js';

export const inject = ['webServer'];

const ENTRY_PATH = '/perch/api/entry', TODAY_PATH = '/perch/api/today', BODIES_PATH = '/perch/api/bodies', OVERVIEW_PATH = '/perch/api/overview';
const REVISIONS_PATH = '/perch/api/revisions', SOURCES_PATH = '/perch/api/sources', MEMORY_PATH = '/perch/api/memory-status';
const CATALOG_PATH = '/perch/api/catalog', CATALOG_REF_PATH = '/perch/api/catalog-ref', GRAPH_PATH = '/perch/api/graph';
const JSON_TYPE = 'application/json; charset=utf-8';

function fail(res) {
  try {
    res.statusCode = 500;
    res.setHeader('Content-Type', JSON_TYPE);
    res.setHeader('Cache-Control', 'no-store');
    res.end('{"ok":false,"reason":"server-error"}');
  } catch { /* handler never throws */ }
}

function send(res, data) {
  res.statusCode = 200;
  res.setHeader('Content-Type', JSON_TYPE);
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function eventsOf(config) {
  try { if (!config || typeof config.ledgerFile !== 'string' || config.ledgerFile === '') return { ok: false }; return { ok: true, events: readEvents(config.ledgerFile) }; } catch { return { ok: false }; }
}
function readerOf(config) {
  let id = 'dsh-perch';
  try { if (config && typeof config.instanceId === 'string' && config.instanceId !== '') id = config.instanceId; } catch { /* keep default */ }
  return { viewer: 'owner', instanceId: id };
}
function grantsOf(config) { try { return Array.isArray(config.grants) ? config.grants : []; } catch { return []; } }
function getOnly(run) {
  return function handler(req, res) {
    try {
      if (!req || req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); res.end(); return; }
      send(res, run(req));
    } catch { fail(res); }
  };
}
function todayHandler(config) {
  return getOnly((req) => {
    const q = new URL(req.url, 'http://x').searchParams;
    const opts = { date: q.get('date'), timeZone: q.get('tz') || 'UTC', grants: grantsOf(config), now: Date.now() };
    const ev = eventsOf(config);
    const r = readToday(ev.ok ? ev.events : [], readerOf(config), opts);
    if (ev.ok && r && r.ok === true) return r;
    const why = r && r.ok === false && (r.reason || r.state);
    if (why === 'unauthenticated' || why === 'bad-date') return { ok: false, reason: why };
    return { ok: false, reason: 'read-failed' };
  });
}
function bodiesHandler(config) {
  return getOnly((req) => {
    const q = new URL(req.url, 'http://x').searchParams;
    let maxLen;
    if (q.has('maxLen')) { maxLen = Number(q.get('maxLen')); if (!Number.isInteger(maxLen) || maxLen <= 0) return { ok: false, reason: 'bad-request' }; }
    const raw = q.get('ids');
    const ids = raw ? raw.split(',').map((s) => s.trim()).filter((s) => s !== '') : [];
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const opts = { grants: grantsOf(config), now: Date.now() };
    if (maxLen !== undefined) opts.maxLen = maxLen;
    const r = readBodies(ev.events, ids, readerOf(config), opts);
    return r && r.ok === true ? r : { ok: false, reason: 'bad-request' };
  });
}

function overviewHandler(config) {
  return getOnly((req) => {
    void req.url; // 本路由不收查询参数；坏请求在这里进 500
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readOverview(ev.events, readerOf(config), { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function revisionsHandler(config) {
  return getOnly((req) => {
    void req.url;
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readRevisions(ev.events, readerOf(config), { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function sourcesHandler(config) {
  return getOnly((req) => {
    const q = new URL(req.url, 'http://x').searchParams;
    const raw = q.get('ids');
    const ids = []; const seen = new Set();
    if (raw) for (const part of raw.split(',')) { const s = part.trim(); if (s !== '' && !seen.has(s)) { seen.add(s); ids.push(s); } }
    if (ids.length > 50) return { ok: false, reason: 'bad-request' };
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readSources(ev.events, ids, readerOf(config), { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function memoryStatusHandler(config) {
  return getOnly((req) => {
    void req.url;
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readMemoryStatus(ev.events, readerOf(config), { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function catalogHandler(config) {
  return getOnly((req) => {
    void req.url;
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readCatalog(ev.events, readerOf(config), { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function catalogRefHandler(config) {
  return getOnly((req) => {
    const q = new URL(req.url, 'http://x').searchParams;
    const ref = (q.get('ref') || '').trim();
    if (ref === '') return { ok: false, reason: 'bad-request' };
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const cat = readCatalog(ev.events, readerOf(config), { grants: grantsOf(config), now: Date.now() });
    if (!cat || cat.ok !== true) return { ok: false, reason: 'read-failed' };
    return resolveCatalogRef(cat, ref);
  });
}

function graphHandler(config) {
  return getOnly((req) => {
    const q = new URL(req.url, 'http://x').searchParams;
    const date = (q.get('date') || '').trim();
    if (date === '') return { ok: false, reason: 'bad-request' };
    const tz = q.get('tz') || 'UTC';
    const ev = eventsOf(config);
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readGraphDisplay(ev.events, readerOf(config), { date, timeZone: tz, grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

export function apply(ctx, config = {}) {
  let server;
  try { server = ctx && ctx.webServer; } catch { return; }
  if (!server || typeof server.register !== 'function') return;
  try {
    const route = {
      kind: 'exact',
      path: ENTRY_PATH,
      handler(req, res) {
        try {
          if (!req || req.method !== 'GET') {
            res.statusCode = 405;
            res.setHeader('Allow', 'GET');
            res.end();
            return;
          }
          const cfg = config || {};
          const binding = cfg != null && 'binding' in cfg ? cfg.binding : null;
          const rule = continueEntry({
            scope: 'perch-main',
            binding,
            authorized: cfg.authorized !== false,
            hostSupportsOpenSession: cfg.hostSupportsOpenSession !== false,
            requestEpoch: cfg.requestEpoch,
          });
          res.statusCode = 200;
          res.setHeader('Content-Type', JSON_TYPE);
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(rule));
        } catch { fail(res); }
      },
    };
    ctx.effect(() => server.register(route), 'perch: entry route');
  } catch { /* registration failure never propagates */ }
  try {
    ctx.effect(() => server.register({ kind: 'exact', path: TODAY_PATH, handler: todayHandler(config) }), 'perch: today route');
    ctx.effect(() => server.register({ kind: 'exact', path: BODIES_PATH, handler: bodiesHandler(config) }), 'perch: bodies route');
    ctx.effect(() => server.register({ kind: 'exact', path: OVERVIEW_PATH, handler: overviewHandler(config) }), 'perch: overview route');
    ctx.effect(() => server.register({ kind: 'exact', path: REVISIONS_PATH, handler: revisionsHandler(config) }), 'perch: revisions route');
    ctx.effect(() => server.register({ kind: 'exact', path: SOURCES_PATH, handler: sourcesHandler(config) }), 'perch: sources route');
    ctx.effect(() => server.register({ kind: 'exact', path: MEMORY_PATH, handler: memoryStatusHandler(config) }), 'perch: memory-status route');
    ctx.effect(() => server.register({ kind: 'exact', path: CATALOG_PATH, handler: catalogHandler(config) }), 'perch: catalog route');
    ctx.effect(() => server.register({ kind: 'exact', path: CATALOG_REF_PATH, handler: catalogRefHandler(config) }), 'perch: catalog-ref route');
    ctx.effect(() => server.register({ kind: 'exact', path: GRAPH_PATH, handler: graphHandler(config) }), 'perch: graph route');
  } catch { /* registration failure never propagates */ }
}
