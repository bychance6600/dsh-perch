/** 集成层 · 她的家/会话 bootstrap + session 绑定（core-228）：锚= session id，只读 <root>/rooms/rooms.json 的 active 行（'perch-main'）；工作区独立于数据根（<root>-workbench）；写盘沿 roomtx bind/swap（CAS+epoch）；永不抛，失败返回 {ok:false,why}。 */
import fs from 'node:fs'; import path from 'node:path';
import { createRoomStore, planRecover } from './roomtx.js';
import { beginRoomRotation, finishRoomRotation } from './roomwire.js';

export const HER_SCOPE = 'perch-main';
export const HER_WORKSPACE_TITLE = '她的家';
export const HER_SESSION_TITLE = '跟她说话';
/** 最近一次 ensureHerHome 的结果，供入口/诊断读。 */
export const herHomeState = { result: null };

const str = (v) => typeof v === 'string' && v.trim() !== '';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** root：settingsRoot > dirname(ledgerFile) > root；都没有 → null（跳过 bootstrap）。 */
export function herRootOf(config) {
  try {
    const c = isObj(config) ? config : {};
    if (str(c.settingsRoot)) return path.resolve(c.settingsRoot);
    if (str(c.ledgerFile)) return path.resolve(path.dirname(c.ledgerFile));
    if (str(c.root)) return path.resolve(c.root);
  } catch { /* 坏 config */ }
  return null;
}

/** 她的工作台目录：数据根的兄弟目录，永不等于数据根（数据根里有账本/身份）。 */
export function herWorkspaceDir(root) {
  try {
    if (!str(root)) return null;
    const abs = path.resolve(root), dir = path.join(path.dirname(abs), path.basename(abs) + '-workbench');
    return dir === abs ? null : dir;
  } catch { return null; }
}

/** realpath（优先 native，junction/symlink 都解析），不要求整条存在：从最深的已存在祖先解析再拼回尾巴；失败回原样。 */
function realSync(p) { try { return typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch { return null; } }
function realish(p) {
  try {
    let cur = path.resolve(p); const tail = [];
    for (;;) {
      const real = realSync(cur);
      if (real !== null) return tail.length ? path.join(real, ...tail.reverse()) : real;
      const up = path.dirname(cur); if (up === cur) return path.resolve(p); tail.push(path.basename(cur)); cur = up;
    }
  } catch { return p; }
}
function pathKey(p) {
  try { const s = realish(p).replace(/\\/g, '/').replace(/\/+$/, ''); return process.platform === 'win32' ? s.toLowerCase() : s; } catch { return ''; }
}
/** target 是否在 base 之内（等于算内）。两者都是 pathKey 形状（'/' 分隔）。 */
function within(base, target) {
  const rel = path.relative(base, target);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep) && !rel.startsWith('../'));
}

/** 当前 active 绑定（scope 'perch-main'）：{ scope, sessionId, state, epoch } 或 null。 */
export function herActiveBinding(root) {
  try {
    if (!str(root)) return null;
    const row = createRoomStore({ root }).table().find((r) => isObj(r) && r.scope === HER_SCOPE && r.state === 'active');
    return row && str(row.sessionId) ? { scope: row.scope, sessionId: row.sessionId, state: row.state, epoch: row.epoch } : null;
  } catch { return null; }
}

/** 唯一判定源：id 非空且 ∈ active 绑定集合。 */
export function isHerSession(id, root) {
  try { const b = herActiveBinding(root); return str(id) && !!b && b.sessionId === id; } catch { return false; }
}

/** 找或建「她的家」工作区；标题对齐；宿主无 workspaceRegistry → 降级 {ok:false}。 */
export async function ensureHerWorkspace({ workspaceRegistry, root, title = HER_WORKSPACE_TITLE } = {}) {
  try {
    const dir = herWorkspaceDir(root);
    if (!dir) return { ok: false, why: 'no-root' };
    const reg = workspaceRegistry;
    if (!reg || typeof reg.create !== 'function') return { ok: false, why: 'no-workspace-registry', dir };
    if (typeof reg.list !== 'function') return { ok: false, why: 'workspace-list-failed', dir };
    let list; try { list = await reg.list(); } catch { return { ok: false, why: 'workspace-list-failed', dir }; } // 枚举失败/非数组 → 不得 create
    if (!Array.isArray(list)) return { ok: false, why: 'workspace-list-failed', dir };
    const rk = pathKey(root), wk = pathKey(dir); // 隔离：真实路径相等或互相包含 → 不 create / 不沿用
    if (!rk || !wk || within(rk, wk) || within(wk, rk)) return { ok: false, why: 'workspace-dir-unsafe', dir };
    try { fs.mkdirSync(dir, { recursive: true }); if (!fs.statSync(dir).isDirectory()) return { ok: false, why: 'workspace-dir-unusable', dir }; } catch { return { ok: false, why: 'workspace-dir-unusable', dir }; }
    const wk2 = pathKey(dir); // mkdir 后复查真实路径仍在隔离内（防被换成链接）
    if (wk2 !== wk || within(rk, wk2) || within(wk2, rk)) return { ok: false, why: 'workspace-dir-unsafe', dir };
    const key = wk2;
    // DSH 0.4：Workspace 实体不再有 path，目录在主环境 defaultEnvironmentId 指向的 resources 里；
    // 旧宿主/测试夹具仍可用 w.path。两种都要能找回既有工作区，否则 created 会被误判为 true → 每次启动误换房。
    const mainDirOf = (w) => {
      try {
        if (w && typeof w.path === 'string' && w.path !== '') return w.path;
        const envs = reg && reg.environments;
        const eid = w && typeof w.defaultEnvironmentId === 'string' ? w.defaultEnvironmentId : '';
        if (eid !== '' && envs && typeof envs.mainDirectory === 'function') return envs.mainDirectory(eid) || '';
      } catch { /* 环境表异常：当作找不到，交给 create 的按目录去重兜底 */ }
      return '';
    };
    const matchesDir = (w) => { const d = mainDirOf(w); return d !== '' && pathKey(d) === key; };
    let ws = list.find(matchesDir) || null;
    const created = !ws;
    if (!ws) { try { ws = await reg.create(dir, title); } catch { return { ok: false, why: 'workspace-create-failed', dir }; } }
    if (!ws) return { ok: false, why: 'workspace-create-failed', dir };
    if (!created && String(ws.title ?? '') !== title) { const wid = ws.id ?? ws.workspaceId, fail = { ok: false, why: 'workspace-title-failed', workspaceId: str(wid) ? String(wid) : undefined };
      try { const t = typeof ws.setTitle === 'function' ? await ws.setTitle(title) : false; if (t === false || (t && t.ok === false)) return fail; } catch { return fail; } }
    const workspaceId = ws.id ?? ws.workspaceId;
    if (!str(workspaceId)) return { ok: false, why: 'no-workspace-id', dir };
    return { ok: true, workspaceId: String(workspaceId), workspace: ws, created, dir };
  } catch { return { ok: false, why: 'workspace-failed' }; }
}

async function sessionAlive({ sessionController, workspaceRegistry, workspaceId, workspace, sessionId }) {
  let ws = workspace || null; // 归属权威优先用 ensure 时 list 得到的 ws 实体（get 可能缺失/抛错/空）
  if (!(ws && Array.isArray(ws.sessionIds))) { try { const g = workspaceRegistry && typeof workspaceRegistry.get === 'function' ? await workspaceRegistry.get(workspaceId) : null; if (g && Array.isArray(g.sessionIds)) ws = g; } catch { /* 查不到 */ } }
  if (ws && Array.isArray(ws.sessionIds)) return ws.sessionIds.includes(sessionId); // ws.sessionIds（含空）是权威
  const sc = sessionController; let absent = false;
  for (const k of ['get', 'has', 'exists']) {
    if (!sc || typeof sc[k] !== 'function') continue;
    let r; try { r = await sc[k](sessionId); } catch { continue; } // 单个接口抛错 → 继续探其它接口
    if (k === 'get' ? (r !== null && r !== undefined && r !== false) : Boolean(r)) return true;
    absent = true; // 明确不存在
  }
  return !absent; // 任一明确不存在 → false；全未知/无查询方法 → true（保守）
}

const nextEpoch = (cur) => (typeof cur === 'number' && Number.isFinite(cur) ? cur + 1 : 1);
const inflight = new Map();
export function ensureTalkSession(opts = {}) {
  try {
    const key = str(opts.root) ? pathKey(opts.root) : '';
    if (!key) return Promise.resolve({ ok: false, why: 'no-root' });
    if (inflight.has(key)) {
      const prev = inflight.get(key);
      // 强制换房必须等上一次 ensure/换房收尾后再按最新绑定做，不能复用旧 promise 的结果。
      if (opts && opts.forceRotate === true) return prev.then(() => ensureTalkSession(opts), () => ensureTalkSession(opts));
      return prev;
    }
    const p = ensureTalkOnce(opts).catch(() => ({ ok: false, why: 'failed' })).finally(() => { inflight.delete(key); });
    inflight.set(key, p);
    return p;
  } catch { return Promise.resolve({ ok: false, why: 'failed' }); }
}

const pendFile = (root) => path.join(root, 'rooms', 'pending-session.json'), rebindFile = (root) => path.join(root, 'rooms', 'rebind.json');
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const writeJson = (file, p) => { try { const t = file + '.tmp-' + process.pid; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(t, JSON.stringify(p)); fs.renameSync(t, file); return true; } catch { return false; } };
const rebindFallback = new Map();
const delJson = (file) => { try { fs.unlinkSync(file); } catch { /* 无 */ } };

async function ensureTalkOnce({ workspaceRegistry, sessionController, root, title = HER_SESSION_TITLE, rotation, ledgerFile, forceRotate = false } = {}) {
  if (!workspaceRegistry || typeof workspaceRegistry.create !== 'function') return { ok: false, why: 'no-workspace-registry', dir: herWorkspaceDir(root) };
  if (!sessionController || typeof sessionController.create !== 'function') return { ok: false, why: 'no-session-controller' };
  if (typeof sessionController.rename !== 'function') return { ok: false, why: 'no-session-rename' }; // 缺失 rename → 不 create（会话/工作区都不建）
  const ws = await ensureHerWorkspace({ workspaceRegistry, root });
  if (ws.ok !== true) return ws;
  const store = createRoomStore({ root }), wsId = ws.workspaceId;
  // 启动/挂载恢复：把超时未完成的 provisioning/retiring 推进到一致状态（无 active 的 provisioning 恢复成 active）。
  try {
    const rows0 = store.table();
    const rp = planRecover({ rows: rows0, now: Date.now() });
    if (rp && rp.ok === true && rp.recover.length > 0) await store.recover();
  } catch { /* 恢复失败不拦 ensure */ }
  const active = store.table().find((x) => isObj(x) && x.scope === HER_SCOPE && x.state === 'active');
  const fbKey = pathKey(root); if (ws.created && active && writeJson(rebindFile(root), { scope: HER_SCOPE, workspaceId: wsId, oldSessionId: active.sessionId, oldEpoch: active.epoch }) !== true) rebindFallback.set(fbKey, { workspaceId: wsId, oldSessionId: active.sessionId, oldEpoch: active.epoch }); // 写失败内存兜底（带旧绑定版本）
  const rb = readJson(rebindFile(root)); const rbStale = !!(rb && active && (rb.oldSessionId === undefined || rb.oldSessionId !== active.sessionId || (rb.oldEpoch !== undefined && String(rb.oldEpoch) !== String(active.epoch)))); if (rbStale) delJson(rebindFile(root));
  const fb = rebindFallback.get(fbKey); const fbStale = !!(fb && active && (fb.oldSessionId !== active.sessionId || String(fb.oldEpoch) !== String(active.epoch))); if (fbStale) rebindFallback.delete(fbKey);
  const forceRebind = !!(fb && !fbStale) || !!(rb && !rbStale && (rb.workspaceId === wsId || rb.scope === HER_SCOPE));
  if (!forceRotate && active && !ws.created && !forceRebind && str(active.sessionId) && await sessionAlive({ sessionController, workspaceRegistry, workspaceId: wsId, workspace: ws.workspace, sessionId: active.sessionId })) { delJson(pendFile(root)); return { ok: true, workspaceId: wsId, sessionId: active.sessionId, reused: true }; }
  let pend = readJson(pendFile(root)); if (!(pend && str(pend.sessionId))) pend = null;
  if (pend && (ws.created || pend.scope !== HER_SCOPE || pend.workspaceId !== wsId)) { delJson(pendFile(root)); pend = null; } // 归属不符/新工作区：清掉、不用旧 session
  if (pend && !(await sessionAlive({ sessionController, workspaceRegistry, workspaceId: wsId, workspace: ws.workspace, sessionId: pend.sessionId }))) { delJson(pendFile(root)); pend = null; }
  let sessionId = pend && pend.sessionId;
  if (!sessionId) {
    let created; try { created = await sessionController.create({ workspaceId: wsId }); } catch { return { ok: false, why: 'session-create-failed' }; }
    sessionId = created && (created.sessionId ?? created.id);
    if (!str(sessionId)) return { ok: false, why: 'no-session-id' };
  }
  const sid = String(sessionId), rnFail = { ok: false, why: 'rename-failed', sessionId: sid, workspaceId: wsId };
  const savePend = () => writeJson(pendFile(root), { sessionId: sid, workspaceId: wsId, scope: HER_SCOPE });
  try { const rn = await sessionController.rename({ sessionId: sid, title }); if (rn === false || (rn && rn.ok === false)) { savePend(); return rnFail; } } catch { savePend(); return rnFail; } // rename 失败：存 pending、不写绑定
  if (active && str(active.sessionId)) {
    // 第 8 层换房交接：swap 前做策略/携带包/体温层判定（写 rotation-started），成功后落 carryover/常驻层/拆层视图/rotation-completed；
    // 失败写 rotation-failed。roomwire 永不抛，返回值/换房语义与原先完全一致。
    const epoch = nextEpoch(active.epoch);
    const rot = beginRoomRotation({ root, rows: store.table(), scope: HER_SCOPE, fromSessionId: active.sessionId, toSessionId: sid, epoch, ledgerFile, rotation });
    const sw = await store.swap(HER_SCOPE, active.sessionId, sid, epoch);
    if (!(sw && sw.ok === true)) { finishRoomRotation(rot, { ok: false, why: (sw && sw.why) || 'swap-failed' }); return { ok: false, why: (sw && sw.why) || 'swap-failed', workspaceId: wsId, sessionId: sid }; }
    finishRoomRotation(rot, { ok: true });
    delJson(pendFile(root)); delJson(rebindFile(root)); rebindFallback.delete(fbKey); return { ok: true, workspaceId: wsId, sessionId: sid, created: !pend, swapped: true };
  }
  const b = await store.bind(HER_SCOPE, sid, 1); if (!(b && b.ok === true)) return { ok: false, why: (b && b.why) || 'bind-failed', workspaceId: wsId, sessionId: sid };
  delJson(pendFile(root)); delJson(rebindFile(root)); rebindFallback.delete(fbKey); return { ok: true, workspaceId: wsId, sessionId: sid, created: !pend };
}

export async function ensureHerHome(ctx = {}, config = {}) {
  const svc = (k) => {
    try { const g = ctx && typeof ctx.get === 'function' ? ctx.get(k) : undefined; if (g !== undefined && g !== null) return g; } catch { /* 回落属性 */ }
    try { return ctx ? ctx[k] : undefined; } catch { return undefined; }
  };
  try {
    const root = herRootOf(config);
    if (!root) { const out = { ok: false, why: 'no-root' }; herHomeState.result = out; return out; }
    // 第 8 层换房交接的可注入输入：config.rotation（见 roomwire.beginRoomRotation 注释）；缺省时仍走账本推导（体温层/拆层视图）。
    let rotation, ledgerFile; try { rotation = isObj(config) ? config.rotation : undefined; ledgerFile = isObj(config) && str(config.ledgerFile) ? config.ledgerFile : undefined; } catch { rotation = undefined; ledgerFile = undefined; }
    const talkOpts = { workspaceRegistry: svc('workspaceRegistry'), sessionController: svc('sessionController'), root };
    if (rotation !== undefined) talkOpts.rotation = rotation;
    if (ledgerFile !== undefined) talkOpts.ledgerFile = ledgerFile;
    const out = await ensureTalkSession(talkOpts);
    herHomeState.result = out;
    return out;
  } catch { const out = { ok: false, why: 'bootstrap-failed' }; herHomeState.result = out; return out; }
}
