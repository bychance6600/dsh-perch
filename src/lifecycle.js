/**
 * 进程生命周期：启动时写一个标记文件，干净退出时删掉它。
 *
 * 标记落在 `<root>/logs/running.json`（跟日志同一个目录，不建第二处）。
 * 「上次没好好结束」只看这个文件在不在——检测永远不抛、不删文件，
 * 因为读不了自己的标记不该拦住启动；删它的责任在 markRunning / markCleanExit。
 */

import fs from 'node:fs';
import path from 'node:path';

import { ERROR_CODES, fail } from './errors.js';

function markerFile(root) {
  return path.join(root, 'logs', 'running.json');
}

/** 启动：写下 `{ pid, startedAt }`。写失败抛 E_IO（调用方可决定要不要因此不启动）。 */
export function markRunning({ root, now = () => new Date(), pid = process.pid } = {}) {
  const file = markerFile(root);
  const startedAt = now().toISOString();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ pid, startedAt })}\n`, 'utf8');
  } catch (cause) {
    fail('E_IO', `写不了进程标记：${file}`, { cause, context: { file } });
  }
  return { pid, startedAt };
}

/** 干净退出：把标记删掉。本来就不存在算成功，删失败抛 E_IO。 */
export function markCleanExit({ root } = {}) {
  const file = markerFile(root);
  try {
    fs.rmSync(file, { force: true });
  } catch (cause) {
    fail('E_IO', `删不掉进程标记：${file}`, { cause, context: { file } });
  }
  return true;
}

/**
 * 看一眼上次是不是没好好结束。**永不抛**、**不删文件**：
 * - 没有标记 → 干净（`{ unclean: false }`）
 * - 标记能解析成对象 → `{ unclean: true, pid, startedAt }`
 * - 坏内容 / 读不出 → `{ unclean: true, reason: 'unreadable' }`
 */
export function detectPreviousRun({ root } = {}) {
  const file = markerFile(root);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (cause) {
    const missing = cause !== null && typeof cause === 'object' && (cause.code === 'ENOENT' || cause.code === 'ENOTDIR');
    return missing ? { unclean: false } : { unclean: true, reason: 'unreadable' };
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return { unclean: true, reason: 'unreadable' };
  }
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    return { unclean: true, reason: 'unreadable' };
  }
  return { unclean: true, pid: record.pid, startedAt: record.startedAt };
}

/**
 * 检测一遍，只在「上次没好好结束」时用 055 的 logger 写一行 warn，然后回检测结果。
 * `now` 只跟调用方对称：日志的 ts 由 logger 自己的 now 决定。
 */
export function reportUnclean({ root, logger, now } = {}) {
  const result = detectPreviousRun({ root });
  if (!result.unclean) return result;
  const ctx = result.reason === 'unreadable'
    ? { reason: 'unreadable' }
    : { previousPid: result.pid, startedAt: result.startedAt };
  logger.warn('start.unclean', { msg: ERROR_CODES.E_CRASH.zh, code: 'E_CRASH', ctx });
  return result;
}
