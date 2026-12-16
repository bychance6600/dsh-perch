import { continueEntry } from '../src/continueentry.js';
import { readEvents } from '../src/snapshot.js';
import { readToday } from '../src/dayread.js';
import { readBodies } from '../src/readbodies.js';
import { readOverview, readRevisions, readSources, readMemoryStatus } from '../src/readquery.js';
import { readCatalog, resolveCatalogRef } from '../src/catalogmap.js';
import { readGraphDisplay } from '../src/graphdisplay.js';
import path from 'node:path';
import { ALLOWED_HOST_TOOLS, PERCH_TOOLS } from '../src/toolsurface.js';
import { TOOL_DEFINITIONS } from '../src/tooldefs.js';
import { perchRemember, perchReflect, perchReplay, perchRecall, perchDiary } from '../src/toolnotes.js';
import { perchSay, perchSticker } from '../src/toolsay.js';
import { perchRead, perchWatch, perchHear } from '../src/toolread.js';
import { hostSeeRecord } from '../src/hostsee.js';

export const inject = ['webServer', 'tools'];

const TOOL_DEF_BY_NAME = new Map(TOOL_DEFINITIONS.map((def) => [def.name, def]));
const OWN_TOOL_SET = new Set(PERCH_TOOLS), HOST_TOOL_SET = new Set(ALLOWED_HOST_TOOLS);
const TOOL_INTERNAL = '刚才没处理好，等下再试';

function toolGuard(execution) {
  const name = execution?.name;
  if (typeof name !== 'string') return undefined;
  if (OWN_TOOL_SET.has(name) || HOST_TOOL_SET.has(name)) return undefined;
  return { reason: '这个工具现在不能用' };
}

function toolDeps(config, exec) {
  const c = config || {};
  const ws = c.workspaceRoot ?? '.';
  const fn = (key, fallback) => (typeof c[key] === 'function' ? c[key] : fallback);
  return {
    file: c.ledgerFile,
    indexFile: c.indexFile ?? (c.ledgerFile ? c.ledgerFile + '.idem.jsonl' : ''),
    toolUseId: String(exec?.callId ?? ''),
    now: () => new Date(),
    reader: readerOf(c),
    workspaceRoot: ws,
    capabilities: { web: c.capabilities?.web === true, files: c.capabilities?.files === true },
    authorized: c.authorized !== false,
    budgetOk: c.budgetOk === true,
    send: fn('send', async () => ({ ok: false })),
    pull: fn('pull', async () => ({ ok: false })),
    hear: fn('hear', async () => ({ ok: false })),
    readFile: fn('readFile', () => { throw new Error('no fs'); }),
    readBytes: fn('readBytes', () => { throw new Error('no fs'); }),
    resolvePath: fn('resolvePath', (p) => path.resolve(ws, p)),
    ownerId: c.ownerId ?? null,
    channel: c.channel ?? 'default',
    accountId: c.accountId,
    activeConversation: null,
    speech: {},
    contact: null,
    stickerCatalog: Array.isArray(c.stickerCatalog) ? c.stickerCatalog : [],
    stickerLibrary: Array.isArray(c.stickerLibrary) ? c.stickerLibrary : undefined,
    stickerScope: typeof c.stickerScope === 'string' ? c.stickerScope : undefined,
    onStickerUsed: typeof c.onStickerUsed === 'function' ? c.onStickerUsed : undefined,
    channelCaps: { sticker: c.capabilities?.sticker === true },
    recallTaintRefs: [],
  };
}

async function runPerchTool(name, args, exec, config) {
  try {
    const callId = exec?.callId;
    if (typeof callId !== 'string' || callId.trim() === '') return { ok: false, why: 'internal', message: '现在不能这样做' };
    const deps = toolDeps(config, exec);
    switch (name) {
      case 'perch_remember': return await perchRemember(args, deps);
      case 'perch_reflect': return await perchReflect(args, deps);
      case 'perch_replay': return await perchReplay(args, deps);
      case 'perch_recall': return await perchRecall(args, deps);
      case 'perch_diary': return await perchDiary(args, deps);
      case 'perch_say': return await perchSay(args, deps);
      case 'perch_sticker': return await perchSticker(args, deps);
      case 'perch_read': return await perchRead(args, deps);
      case 'perch_watch': return await perchWatch(args, deps);
      case 'perch_hear': return await perchHear(args, deps);
      default: return { ok: false, why: 'internal', message: '这个工具还没接好' };
    }
  } catch { return { ok: false, why: 'internal', message: TOOL_INTERNAL }; }
}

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
  let tools = null;
  try { tools = ctx && ctx.tools; } catch { /* no tools surface */ }
  if (!tools || typeof tools.register !== 'function') return;
  ctx.effect(() => {
    const offs = [];
    const add = (off) => { if (typeof off === 'function') offs.push(off); };
    add(tools.guard(toolGuard)); // fail-closed：守卫装不上就中止工具初始化，异常向外抛
    try { add(tools.restrict({ allow: [...ALLOWED_HOST_TOOLS] })); } catch { /* 宿主没有某些继承工具时忽略，guard 兜底 */ }
    for (const name of PERCH_TOOLS) {
      const def = TOOL_DEF_BY_NAME.get(name);
      if (!def) continue;
      try {
        add(tools.register({
          name,
          description: def.description,
          parameters: def.parameters,
          output: { schema: { type: 'object', additionalProperties: true }, render: (args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
          execute: async (args, exec) => runPerchTool(name, args, exec, config),
        }));
      } catch { /* 单个注册失败不挡其它 */ }
    }
    if (typeof ctx.on === 'function') {
      try {
        add(ctx.on('tools/result', (exec, result) => {
          try {
            const c = config || {};
            hostSeeRecord(exec, result, { file: c.ledgerFile, toolUseId: String(exec?.callId ?? ''), now: () => new Date() });
          } catch { /* 观察者失败不抛 */ }
        }));
      } catch { /* 宿主没有该事件时忽略 */ }
    }
    return () => { for (const off of offs) { try { off(); } catch { /* 清理不抛 */ } } };
  }, 'perch: tools');
}
