/**
 * M2 · 迁移资产清单与非事件状态规则（方案 v4 §4）。
 * 纯函数清单 + 配置白名单映射 + 附件引用核对。永不抛、只读、不改入参、不吐 secret 明文。
 * 依据第 1 层 pathsFor 的冻结路径表；旧根结构以 2026-12-17 云雀副本实测为准。
 */
import { join as pathJoin } from 'node:path';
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
  'channels.qq.wsUrl': { to: 'qq.bridgeUrl', tr: (v) => (isStr(v) && /^wss?:\/\/\S+$/.test(v) ? v : null) },
  'channels.qq.accessToken': { to: 'qq.accessToken', tr: (v) => (isNonEmpty(v) ? v : null), secret: true },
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
