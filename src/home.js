/**
 * 第 1 层 · 数据目录 provisioning（图纸第 15 条）：<root> 的目录结构、默认 config、workspace 边界。
 *
 * - 只预建目录 + 缺才写 config.json；profile / commitments / derived/state / events 不预建（没内容就是没有）。
 * - 账本、配置、memory 都在 workspace 之外：她的读写（第 3 层工具）只能落在 workspace/ 里。
 * - 本文件不提供读写文件的工具；建目录 / 写 config 失败一律 E_IO，参数不对 E_BAD_ARGUMENT。
 */
import fs from 'node:fs';
import path from 'node:path';

import { fail } from './errors.js';

/** 要预建的目录（键名对应 pathsFor 的返回；顺序即 created 里的顺序）。 */
const DIR_KEYS = ['ledger', 'derived', 'index', 'snapshots', 'memory', 'workspace', 'media', 'logs', 'backups'];

function assertRoot(root, who) {
  if (typeof root !== 'string' || root.trim() === '') {
    const got = typeof root === 'string' ? JSON.stringify(root) : String(root);
    fail('E_BAD_ARGUMENT', `${who}：root 必须是非空字符串，收到 ${got}`);
  }
}

/** 数据根的绝对路径表（冻结）。 */
export function pathsFor(root) {
  assertRoot(root, 'pathsFor');
  const base = path.resolve(root);
  return Object.freeze({
    root: base,
    ledger: path.join(base, 'ledger'),
    events: path.join(base, 'ledger', 'events.jsonl'),
    anchor: path.join(base, 'ledger', 'anchor.json'),
    derived: path.join(base, 'derived'),
    derivedState: path.join(base, 'derived', 'state.json'),
    index: path.join(base, 'derived', 'index'),
    snapshots: path.join(base, 'derived', 'snapshots'),
    config: path.join(base, 'config.json'),
    memory: path.join(base, 'memory'),
    profile: path.join(base, 'memory', 'profile.json'),
    commitments: path.join(base, 'memory', 'commitments.json'),
    workspace: path.join(base, 'workspace'),
    media: path.join(base, 'media'),
    logs: path.join(base, 'logs'),
    backups: path.join(base, 'backups'),
  });
}

function ensureDir(dir, created) {
  // 先记存在性再建：mkdirSync(recursive) 新建多级时只返回「最上层新建目录」，不能拿返回值判 dir 本身。
  const existed = fs.existsSync(dir);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (cause) {
    fail('E_IO', `数据目录建不出来：${dir}`, { cause, context: { dir } });
  }
  if (!existed) created.push(dir);
}

/** now() 给出的时间转成 ISO 串；给不出合法时间就拒（和 anchor.js 的 createdAtOf 同一口径）。 */
function isoOf(now) {
  let raw;
  try { raw = now(); } catch (cause) { fail('E_BAD_ARGUMENT', 'provisionHome：now() 没给出时间，config 的 createdAt 补不出来', { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', 'provisionHome：now() 给出的不是能用的时间，config 的 createdAt 补不出来');
  return time.toISOString();
}

/** 已有 config 原样读回来（只读不写）。读不出来 E_IO，坏 JSON E_CONFIG。 */
function readExistingConfig(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (cause) {
    fail('E_IO', `config 读不出来：${file}`, { cause, context: { file } });
  }
  try {
    return JSON.parse(raw);
  } catch (cause) {
    fail('E_CONFIG', `已有 config 不是合法 JSON，先检查配置：${file}`, { cause, context: { file } });
  }
}

/**
 * 建好新家：递归建全部目录；config.json 不存在才写 `{ version: 1, createdAt }`（已有文件原样不动）。
 * 幂等：第二次调用 created 为空数组、不重写 config、不调用 now()。
 */
export function provisionHome({ root, now = () => new Date() } = {}) {
  assertRoot(root, 'provisionHome');
  const paths = pathsFor(root);
  const created = [];

  ensureDir(paths.root, created);
  for (const key of DIR_KEYS) ensureDir(paths[key], created);

  let config;
  if (fs.existsSync(paths.config)) {
    config = readExistingConfig(paths.config);
  } else {
    const payload = { version: 1, createdAt: isoOf(now) };
    let wrote = false;
    try {
      // wx：只有文件不存在才创建，已有文件绝不覆盖（并发抢写时落到 EEXIST 分支去读现有的）。
      fs.writeFileSync(paths.config, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
      wrote = true;
    } catch (cause) {
      if (cause?.code !== 'EEXIST') fail('E_IO', `config 写不进去：${paths.config}`, { cause, context: { file: paths.config } });
    }
    if (wrote) {
      created.push(paths.config);
      config = payload;
    } else {
      config = readExistingConfig(paths.config);
    }
  }

  return { root: paths.root, paths, created, config };
}

/** realpath，但不要求整条路径都存在：从最深的已存在祖先 realpath 再拼回不存在的尾巴。解析不了就回原样。 */
function realPathOrResolved(target) {
  let current = target;
  const tail = [];
  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return tail.length === 0 ? real : path.join(real, ...tail.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

/** target 是否在 base 之内（等于 base 算 true；`..` 前缀与别的盘符都算外）。两边都应是已解析的绝对路径。 */
function isWithin(base, target) {
  const rel = path.relative(base, target);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

/**
 * target 是否落在 `<root>/workspace` 之内。先 path.resolve 判一遍，再对「已有 / 最深的已存在祖先」做 realpath
 * 后判一遍，防软链逃逸（workspace 里指向 ledger 的链接，以及经它往下的路径，都不算界内）。
 * 参数不是字符串一律返回 false（不抛）。
 */
export function isInsideWorkspace(root, target) {
  if (typeof root !== 'string' || root.trim() === '') return false;
  if (typeof target !== 'string' || target.trim() === '') return false;
  const workspace = path.resolve(root, 'workspace');
  const resolvedTarget = path.resolve(target);
  return isWithin(realPathOrResolved(workspace), realPathOrResolved(resolvedTarget));
}

/** 越界抛 PerchError(E_BAD_ARGUMENT)；界内返回 true。 */
export function assertInsideWorkspace(root, target) {
  if (isInsideWorkspace(root, target)) return true;
  const workspace = typeof root === 'string' && root.trim() !== '' ? path.resolve(root, 'workspace') : 'workspace';
  fail('E_BAD_ARGUMENT', `只能落在 workspace 内：目标不在 ${workspace} 里`, {
    context: { workspace, target: typeof target === 'string' ? target : null },
  });
}
