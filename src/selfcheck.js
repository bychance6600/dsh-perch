/**
 * 启动自检：目录能写 / 配置能读 / 日志能写，三项各试一次。
 *
 * 只报事实——哪项坏了、为什么坏，一句人话；**永不抛**（自检坏了不能拦启动）、
 * 不修、不猜。逐项 try/catch：一项失败不影响其它项跑完。
 */

import fs from 'node:fs';
import path from 'node:path';

import { PerchError, describeError } from './errors.js';
import { createLogger } from './log.js';

const DATA_DIR_WHY = '数据目录建不出来，或者写不进去。';
const LOGS_WHY = '日志写不进去，事儿还能继续，只是少了一条记录。';

/** 跑一项：body 回 null 表示通过；回一句 why 表示失败；抛错则用备好的那句 why。 */
function check(id, body, failureWhy) {
  try {
    const problem = body();
    return problem === null ? { id, ok: true, why: '' } : { id, ok: false, why: problem };
  } catch {
    return { id, ok: false, why: failureWhy };
  }
}

function probeDataDir(root) {
  fs.mkdirSync(root, { recursive: true });
  const probe = path.join(root, `.selfcheck-probe-${process.pid}`);
  fs.writeFileSync(probe, 'perch selfcheck\n', 'utf8');
  fs.rmSync(probe, { force: true });
}

function configProblem(readConfig) {
  let value;
  try {
    value = readConfig();
  } catch (cause) {
    return describeError(cause).code;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return describeError(new PerchError('E_CONFIG', 'readConfig 读出来不是一个配置对象')).code;
  }
  return null;
}

function probeLogs(root, now) {
  const logger = createLogger({ root, component: 'selfcheck', now });
  return logger.info('logs.probe', '启动自检的日志探针。');
}

/** → `{ ok, checks: [{ id, ok, why }] }`，id 固定为 data-dir / config / logs。 */
export function runSelfCheck(options) {
  const { root, readConfig = () => ({}), now = () => new Date() } = options ?? {};
  const checks = [
    check('data-dir', () => { probeDataDir(root); return null; }, DATA_DIR_WHY),
    check('config', () => configProblem(readConfig), 'E_INTERNAL'),
    check('logs', () => (probeLogs(root, now) ? null : LOGS_WHY), LOGS_WHY),
  ];
  return { checks, ok: checks.every((item) => item.ok) };
}
