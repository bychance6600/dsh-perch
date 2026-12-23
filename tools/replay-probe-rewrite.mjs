#!/usr/bin/env node
/**
 * tools/replay-probe-rewrite.mjs —— S3 隔离回放台的冷恢复探针（重写版）。
 *
 * 契约（《新协作流程设计》S3 第 2 项 + core-065 卡 §二）：
 *   - 目录取 PERCH_REPLAY_DIR，没有则 process.cwd()；
 *   - 调 src/replay.js 的 coldStart，stdout 只打一个 JSON + 换行，退出码 0；
 *   - 失败把 { error: code, message } 打到 stdout、退出码 1（不打异常栈）；
 *   - 只读：不写盘、不建目录。
 */
import { describeError } from '../src/errors.js';
import { coldStart } from './offline/replay.js';

const dir = process.env.PERCH_REPLAY_DIR || process.cwd();

try {
  process.stdout.write(`${JSON.stringify(coldStart({ dir }))}\n`);
} catch (error) {
  const { code, message } = describeError(error);
  process.stdout.write(`${JSON.stringify({ error: code, message })}\n`);
  process.exitCode = 1;
}
