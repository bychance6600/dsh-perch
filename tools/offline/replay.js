/**
 * 第 1 层 · 冷恢复读法（回放台契约）：从一个目录里把账本读回来——条目数、最后一条时间戳、身份字段。
 * 这是回放台要的证据，不是产品读记忆的接口（产品读记忆归第 8 层）；本模块只读，不写任何文件。
 *
 * 目录约定：<dir>/events.jsonl（可缺，缺 = 空账本）+ <dir>/identity.json（可缺，缺 = 空身份）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fail } from '../../src/errors.js';
import { readEvents } from '../../src/snapshot.js';

const EVENTS_FILE_NAME = 'events.jsonl';
const IDENTITY_FILE_NAME = 'identity.json';
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** 读身份文件：不存在 → {}、坏 JSON / 不是对象 → E_LEDGER_PARSE、读不出来 → E_LEDGER_PARSE。 */
function readIdentity(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (cause) {
    if (cause?.code === 'ENOENT') return {};
    fail('E_LEDGER_PARSE', `身份文件打不开：${file}`, { cause, context: { file } });
  }
  let identity;
  try {
    identity = JSON.parse(raw);
  } catch (cause) {
    fail('E_LEDGER_PARSE', `身份文件不是合法 JSON（${file}）：${cause.message}`, { cause, context: { file } });
  }
  if (!isPlainObject(identity)) fail('E_LEDGER_PARSE', `身份文件不是 JSON 对象：${file}`, { context: { file } });
  return identity;
}

/**
 * 冷恢复一次，返回回放台要校验的三项：{ entries, lastTimestamp, identity }。
 * entries = 事件条数；lastTimestamp = 最后一条事件的 ts（空账本 → null）；identity = identity.json 原样（缺 → {}）。
 * 只读：不写盘、不建目录。dir 不是非空字符串 → E_BAD_ARGUMENT。
 */
export function coldStart({ dir } = {}) {
  if (typeof dir !== 'string' || dir === '') {
    fail('E_BAD_ARGUMENT', 'coldStart：dir 必须是样本目录的路径', { context: { dir: typeof dir === 'string' ? dir : null } });
  }
  const events = readEvents(path.join(dir, EVENTS_FILE_NAME)); // 坏行 → E_LEDGER_PARSE
  const identity = readIdentity(path.join(dir, IDENTITY_FILE_NAME));
  const last = events.length === 0 ? null : events[events.length - 1];
  return { entries: events.length, lastTimestamp: last === null ? null : (last.ts ?? null), identity };
}
