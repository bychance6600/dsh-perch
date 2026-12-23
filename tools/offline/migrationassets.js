/**
 * M2 · 迁移资产清单与非事件状态规则（方案 v4 §4）。
 * 纯函数清单 + 配置白名单映射 + 附件引用核对。永不抛、只读、不改入参、不吐 secret 明文。
 * 依据第 1 层 pathsFor 的冻结路径表；旧根结构以 2026-12-17 云雀副本实测为准。
 */
import { join as pathJoin, dirname as pathDirname, relative as pathRelative, resolve as pathResolve, isAbsolute as pathIsAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { assertCopyDir, assertCopyTarget } from '../../src/ledgerimport.js';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

export const ASSET_POLICIES = Object.freeze({
  carry: 'carry',             // 原样搬（字节级、权限继承、哈希校验）
  'carry-subset': 'carry-subset', // 白名单语义迁移（config）
  rebuild: 'rebuild',         // 不搬：由新账本重建（派生/索引/缓存/队列）
  keep: 'keep',               // 原位不动（0600 凭据、备份、参考）
  'keep-legacy': 'keep-legacy', // 旧结论：不自动进新账，按主人裁定（世界书/旧派生包另走 inherited-6.2）
});

/** 旧根资产 → 策略表（冻结）。oldName 精确匹配；bak/迁移产物按前缀规则。 */
export const ASSET_TABLE = Object.freeze({
  'events.jsonl': { policy: ASSET_POLICIES.carry, target: 'ledger/events.jsonl', reason: '迁移主体（逐条转换 + 语义哈希）' },
  media: { policy: ASSET_POLICIES.carry, target: 'media', reason: '附件原样搬，权限继承，事件引用哈希核对' },
  'config.json': { policy: ASSET_POLICIES['carry-subset'], target: 'config.json', reason: '白名单键语义映射，未知键进报告不静默丢' },
  'owner.json': { policy: ASSET_POLICIES.keep, reason: '登录态（0600），不进迁移范围' },
  'instance.json': { policy: ASSET_POLICIES.keep, reason: '实例标识，原位' },
  'worldbook.json': { policy: ASSET_POLICIES['keep-legacy'], reason: '旧知识/旧结论：不自动进「她是谁」，按主人裁定' },
  'snapshot.json': { policy: ASSET_POLICIES.rebuild, reason: '旧派生快照：新账重算，不搬' },
  'people.json': { policy: ASSET_POLICIES.rebuild, reason: '旧派生：新账重算（inherited-6.2 单独处理）' },
  'notes.json': { policy: ASSET_POLICIES.rebuild, reason: '旧派生：新账重算' },
  'home.json': { policy: ASSET_POLICIES.rebuild, reason: '旧派生：新账重算' },
  'journal.json': { policy: ASSET_POLICIES.rebuild, reason: '群流水：不搬' },
  'inbox-state.json': { policy: ASSET_POLICIES.rebuild, reason: '会话态：不搬' },
  'talk-recent.json': { policy: ASSET_POLICIES.rebuild, reason: '旧派生：不搬' },
  'stance-exclude.json': { policy: ASSET_POLICIES.rebuild, reason: '旧派生：不搬' },
  'qq-outbox.jsonl': { policy: ASSET_POLICIES.rebuild, reason: '出站队列：重来，不搬' },
  'qq-wal.jsonl': { policy: ASSET_POLICIES.rebuild, reason: 'WAL：不搬' },
  diary: { policy: ASSET_POLICIES['keep-legacy'], reason: '日记：旧派生，按 6.2 导出（inherited-6.2）单独处理' },
  home: { policy: ASSET_POLICIES['keep-legacy'], reason: '身份文档：旧派生，不自动进新账' },
  'inherited-6.2': { policy: ASSET_POLICIES.carry, target: 'inherited-6.2', reason: '6.2 继承包：迁移流程输入' },
});

/** 备份/参考/日志类：按前缀 keep。 */
const KEEP_PREFIX = ['.bak-', 'config.json.bak', 'worldbook.json.bak', 'events.jsonl.bak', 'eval-', '说明', 'migration-', '流程快照', 'seen.', 'runs.', 'inbox.'];

/** 旧根资产计划：逐条 {name, policy, target?, reason}；未知项默认 keep（不搬、不删、报告）。 */
export function assetPlan(oldRoot, newRoot) {
  try {
    const items = [];
    const add = (name, policy, target, reason) => items.push({ name, policy, target: target ?? null, reason: reason ?? null });
    for (const [name, rule] of Object.entries(ASSET_TABLE)) add(name, rule.policy, rule.target, rule.reason);
    const keepFor = (name) => {
      if (KEEP_PREFIX.some((p) => name.startsWith(p))) return true;
      if (name.endsWith('.md') || name.endsWith('.txt')) return true;
      return false;
    };
    return Object.freeze({ oldRoot: isStr(oldRoot) ? oldRoot : '', newRoot: isStr(newRoot) ? newRoot : '', items: Object.freeze(items), keepFor, unknownDefault: ASSET_POLICIES.keep });
  } catch { return null; }
}

/** 配置白名单映射（旧键路径 → 新键路径 + transform）。只搬语义明确的；其它进 unknown。 */
export const CONFIG_KEY_MAP = Object.freeze({
  wakesPerDay: { to: 'day.wakesPerDay', tr: (v) => (Number.isInteger(v) && v >= 0 && v <= 4 ? v : null) },
  window: { to: null, tr: (v) => (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x)) ? { 'day.windowStart': v[0], 'day.windowEnd': v[1] } : null) },
  // QQ 桥地址/令牌归宿主插件 config.qq 管理：不写进设置（旧令牌只计数，不搬明文）。
  'channels.qq.wsUrl': { to: null, tr: () => null, reason: 'QQ 桥配置改由宿主 config.qq 管理' },
  'channels.qq.accessToken': { to: null, tr: (v) => (isNonEmpty(v) ? true : null), secret: true },
  'channels.qq.qq': { to: null, tr: () => null, reason: '旧 QQ 号配置不搬（桥接管）' },
});

function getPath(o, dotted) {
  let cur = o;
  for (const seg of dotted.split('.')) { if (!isObj(cur) || !(seg in cur)) return undefined; cur = cur[seg]; }
  return cur;
}
/**
 * 旧 config → 新 settings 白名单迁移。返回 { ok, settings, migrated, unknown, dropped, secrets:count }；永不抛；secret 不进日志/不回显。
 */
export function configMigrate(oldConfig) {
  const empty = { ok: false, settings: {}, migrated: [], unknown: [], dropped: [], secrets: 0 };
  try {
    if (!isObj(oldConfig)) return empty;
    const settings = {}, migrated = [], unknown = [], dropped = [];
    let secrets = 0;
    for (const [key, rule] of Object.entries(CONFIG_KEY_MAP)) {
      const v = getPath(oldConfig, key);
      if (v === undefined) continue;
      const out = rule.tr(v);
      if (out === null || out === undefined) { dropped.push(key); continue; }
      if (rule.secret) secrets += 1;
      if (rule.to) { settings[rule.to] = out; migrated.push(key); }
      else if (isObj(out)) { Object.assign(settings, out); migrated.push(key); }
    }
    for (const k of Object.keys(oldConfig)) if (!(k in CONFIG_KEY_MAP)) unknown.push(k);
    return { ok: true, settings, migrated, unknown, dropped, secrets };
  } catch { return empty; }
}

/** 从事件 body 抽 media 引用（media/ 相对路径）。 */
export function mediaRefsIn(events) {
  try {
    const out = new Set();
    for (const e of Array.isArray(events) ? events : []) {
      if (!isObj(e)) continue;
      const body = isStr(e.body) ? e.body : isStr(e.text) ? e.text : '';
      for (const m of body.matchAll(/media\/[^\s"'`)\]]+/g)) { const p = m[0]; if (isNonEmpty(p) && p.length < 512) out.add(p); }
    }
    return [...out].sort();
  } catch { return []; }
}
/** 附件存在性核对：missing = 引用里在 mediaDir 下不存在的路径；fail-closed 只报告不删改。 */
export function checkMediaAssets(events, mediaDir, fsImpl) {
  try {
    const refs = mediaRefsIn(events), missing = [], checked = [];
    for (const r of refs) {
      const full = pathJoin(mediaDir, r.replace(/^media[/\\]/, ''));
      let exists = false;
      try { exists = fsImpl.existsSync(full); } catch { exists = false; }
      if (exists) checked.push(r); else missing.push(r);
    }
    return { ok: true, total: refs.length, checked, checkedCount: checked.length, missing };
  } catch { return { ok: false, total: 0, checked: 0, missing: [] }; }
}

/**
 * M2 · 非事件状态六类清单（方案 v4 §4）：每类对应 ASSET_TABLE 的确定性处理策略。
 * 只为补证与接线声明；策略本身仍以 ASSET_TABLE / assetPlan 为准。
 */
export const NON_EVENT_CLASSES = Object.freeze([
  Object.freeze({ cls: 'attachments', policy: 'carry', items: ['media'], note: '附件原样搬 + 逐文件 sha256 校验 + 权限继承；事件引用 existence 核对' }),
  Object.freeze({ cls: 'config-preferences', policy: 'carry-subset', items: ['config.json'], note: '白名单语义映射；未知键/非法值进报告不静默丢；secret 只计数' }),
  Object.freeze({ cls: 'indexes-caches', policy: 'rebuild', items: ['snapshot.json', 'people.json', 'notes.json', 'home.json', 'journal.json', 'talk-recent.json', 'stance-exclude.json', 'inbox-state.json'], note: '不搬，由新账重算' }),
  Object.freeze({ cls: 'audit-logs', policy: 'keep', items: ['eval-*', 'runs.*', 'migration-*', '*.bak*'], note: '旧根内运行/评估/迁移产物原位保留，不搬不删，进报告' }),
  Object.freeze({ cls: 'scheduled-tasks-notifications', policy: 'rebuild', items: ['qq-outbox.jsonl', 'qq-wal.jsonl'], note: '出站队列/WAL 不搬。旧根实测清单里没有独立的定时任务/通知文件；若有未知名称的独立文件，按 unknown 默认 keep 并报告（见 migrateAssets 的 unknown 列表）' }),
  Object.freeze({ cls: 'credentials-keys', policy: 'keep', items: ['owner.json'], note: '登录态/凭据原位保留；config 内 secret 键只计数不进报告' }),
]);

function sha256File(file, fsImpl) {
  return `sha256:${createHash('sha256').update(fsImpl.readFileSync(file)).digest('hex')}`;
}
function unlinkQuiet(fsImpl, file) { try { fsImpl.unlinkSync(file); } catch { /* 忽略 */ } }
function isInsideOrSame(parent, child) {
  const rel = pathRelative(pathResolve(parent), pathResolve(child));
  return rel === '' || (!rel.startsWith('..') && !pathIsAbsolute(rel));
}
function setDotted(obj, dotted, value) {
  const segs = dotted.split('.');
  let cur = obj;
  for (let i = 0; i < segs.length - 1; i += 1) {
    if (!isObj(cur[segs[i]])) cur[segs[i]] = {};
    cur = cur[segs[i]];
  }
  cur[segs[segs.length - 1]] = value;
}
/** 新建 settings 对象：把 configMigrate 的扁平点号键还原成嵌套对象。 */
export function settingsFromConfig(settings) {
  const out = {};
  for (const [k, v] of Object.entries(isObj(settings) ? settings : {})) setDotted(out, k, v);
  return out;
}

/**
 * M2 执行器（接线）：把旧根的非事件资产按 ASSET_TABLE 落到 newRoot。
 * - 仅副本内（copyRoot 守卫；oldRoot/newRoot 互不为同一或嵌套目录）。
 * - events.jsonl 不在此搬：由 ledgerimport.applyLegacyImport 负责逐条转换，这里只报 delegated。
 * - 附件逐文件字节一致 + sha256；权限（POSIX mode）继承；事件引用缺附件 → fail-closed（不写任何新文件）。
 * - config 白名单写新 settings（嵌套）；报告不吐 secret 明文。
 * - 重跑幂等：tmp + rename 覆盖同名目标。
 * 返回 { ok, why?, copied, rebuilt, kept, legacy, unknown, absent, delegated, config, media }；永不抛。
 */
export function migrateAssets({ oldRoot, newRoot, copyRoot, events, fsImpl = fs } = {}) {
  try {
    if (!isNonEmpty(oldRoot) || !isNonEmpty(newRoot) || !isNonEmpty(copyRoot)) return { ok: false, why: 'bad-args' };
    if (!assertCopyDir({ dir: oldRoot, copyRoot }).ok || !assertCopyDir({ dir: newRoot, copyRoot }).ok) return { ok: false, why: 'outside-copy' };
    if (isInsideOrSame(oldRoot, newRoot) || isInsideOrSame(newRoot, oldRoot)) return { ok: false, why: 'bad-roots' };
    let srcEvents = events;
    if (!Array.isArray(srcEvents)) {
      const ef = pathJoin(oldRoot, 'events.jsonl');
      srcEvents = [];
      try {
        if (fsImpl.existsSync(ef)) {
          for (const line of fsImpl.readFileSync(ef, 'utf8').split('\n')) {
            if (!line.trim()) continue;
            try { srcEvents.push(JSON.parse(line)); } catch { /* 坏行留给 ledgerimport 报告 */ }
          }
        }
      } catch { srcEvents = []; }
    }
    const media = checkMediaAssets(srcEvents, pathJoin(oldRoot, 'media'), fsImpl);
    const withMissing = Array.isArray(media.missing) ? media.missing : [];
    if (withMissing.length > 0 || media.ok !== true) return { ok: false, why: 'missing-media', missing: withMissing, media };
    if (!fsImpl.existsSync(oldRoot) || typeof fsImpl.readdirSync !== 'function') return { ok: false, why: 'no-old-root' };
    let entries;
    try { entries = fsImpl.readdirSync(oldRoot, { withFileTypes: true }); } catch { return { ok: false, why: 'no-old-root' }; }
    const plan = assetPlan(oldRoot, newRoot);
    const copied = [], rebuilt = [], kept = [], legacy = [], unknown = [], absent = [];
    const delegated = ['events.jsonl'];
    let config = null;
    const present = new Set();
    const copyFileChecked = (src, dst) => {
      const tmp = `${dst}.tmp-asset-${process.pid}`;
      try {
        fsImpl.mkdirSync(pathDirname(dst), { recursive: true });
        fsImpl.copyFileSync(src, tmp);
        let mode = null;
        try { mode = fsImpl.statSync(src).mode & 0o777; if (typeof fsImpl.chmodSync === 'function') fsImpl.chmodSync(tmp, mode); } catch { mode = null; }
        fsImpl.renameSync(tmp, dst);
        const hash = sha256File(src, fsImpl);
        if (sha256File(dst, fsImpl) !== hash) throw new Error('hash-mismatch');
        return { hash, mode };
      } catch (e) { unlinkQuiet(fsImpl, tmp); throw e; }
    };
    const copyTree = (srcDir, dstDir) => {
      const stack = [['', srcDir]]; const files = []; let bytes = 0;
      while (stack.length > 0) {
        const [rel, dir] = stack.pop();
        for (const ent of fsImpl.readdirSync(dir, { withFileTypes: true })) {
          const r = rel ? `${rel}/${ent.name}` : ent.name;
          const abs = pathJoin(dir, ent.name);
          if (ent.isDirectory()) stack.push([r, abs]);
          else if (ent.isFile()) {
            const out = copyFileChecked(abs, pathJoin(dstDir, ...r.split('/')));
            const size = fsImpl.statSync(abs).size;
            bytes += size;
            files.push({ rel: r, size, hash: out.hash });
          } else {
            return null; // 符号链接等特殊文件不搬（fail-closed）
          }
        }
      }
      files.sort((a, b) => a.rel.localeCompare(b.rel));
      return { files: files.length, bytes, manifest: files };
    };
    const targets = [];
    for (const ent of entries) {
      const name = ent.name, from = pathJoin(oldRoot, name);
      const rule = Object.hasOwn(ASSET_TABLE, name) ? ASSET_TABLE[name] : null;
      if (rule || plan.keepFor(name)) present.add(name);
      if (!rule) {
        const item = { name };
        if (plan.keepFor(name)) kept.push(item); else unknown.push(item);
        continue;
      }
      if (rule.policy === ASSET_POLICIES['carry']) {
        if (name === 'events.jsonl') continue; // 转换器负责；原账本不动
        const to = pathJoin(newRoot, rule.target);
        targets.push(to);
        if (ent.isDirectory()) {
          const r = copyTree(from, to);
          if (!r) return { ok: false, why: 'unsupported-entry', name };
          copied.push({ name, target: rule.target, policy: rule.policy, ...r });
        } else if (ent.isFile()) {
          const out = copyFileChecked(from, to);
          copied.push({ name, target: rule.target, policy: rule.policy, files: 1, bytes: fsImpl.statSync(from).size, manifest: [{ rel: name, size: fsImpl.statSync(from).size, hash: out.hash }] });
        } else return { ok: false, why: 'unsupported-entry', name };
      } else if (rule.policy === ASSET_POLICIES['carry-subset']) {
        let raw;
        try { raw = JSON.parse(fsImpl.readFileSync(from, 'utf8')); } catch { return { ok: false, why: 'bad-config', name }; }
        const r = configMigrate(raw);
        if (!r.ok) return { ok: false, why: 'bad-config', name };
        const to = pathJoin(newRoot, rule.target);
        if (assertCopyTarget({ targetFile: to, copyRoot }).ok !== true) return { ok: false, why: 'outside-copy' };
        targets.push(to);
        let mode = null;
        try { mode = fsImpl.statSync(from).mode & 0o777; } catch { mode = null; }
        const tmp = `${to}.tmp-asset-${process.pid}`;
        try {
          fsImpl.mkdirSync(pathDirname(to), { recursive: true });
          fsImpl.writeFileSync(tmp, JSON.stringify(settingsFromConfig(r.settings), null, 2), { encoding: 'utf8', mode: mode ?? 0o600 });
          if (mode !== null && typeof fsImpl.chmodSync === 'function') fsImpl.chmodSync(tmp, mode);
          fsImpl.renameSync(tmp, to);
        } catch { unlinkQuiet(fsImpl, tmp); return { ok: false, why: 'io-error' }; }
        config = { migrated: r.migrated, unknown: r.unknown, dropped: r.dropped, secrets: r.secrets, target: rule.target };
        copied.push({ name, target: rule.target, policy: rule.policy, files: 1, secretsRedacted: r.secrets });
      } else if (rule.policy === ASSET_POLICIES.rebuild) rebuilt.push({ name, reason: rule.reason });
      else if (rule.policy === ASSET_POLICIES.keep) kept.push({ name, reason: rule.reason });
      else if (rule.policy === ASSET_POLICIES['keep-legacy']) legacy.push({ name, reason: rule.reason });
    }
    for (const name of Object.keys(ASSET_TABLE)) if (!present.has(name)) absent.push(name);
    return { ok: true, oldRoot, newRoot, copied, rebuilt, kept, legacy, unknown, absent, delegated, config: config ?? { migrated: [], unknown: [], dropped: [], secrets: 0, target: null }, media };
  } catch { return { ok: false, why: 'io-error' }; }
}
