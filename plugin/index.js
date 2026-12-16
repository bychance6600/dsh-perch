import { continueEntry } from '../src/continueentry.js';

export const inject = ['webServer'];

const ENTRY_PATH = '/perch/api/entry';
const JSON_TYPE = 'application/json; charset=utf-8';

function fail(res) {
  try {
    res.statusCode = 500;
    res.setHeader('Content-Type', JSON_TYPE);
    res.setHeader('Cache-Control', 'no-store');
    res.end('{"ok":false,"reason":"server-error"}');
  } catch { /* handler never throws */ }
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
}
