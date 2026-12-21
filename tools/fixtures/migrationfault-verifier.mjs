// M5 校验器子进程：独立进程做链校验；mode=crash 模拟校验器崩溃（在输出任何结论前非 0 退出）。
import { openLedger } from '../../src/ledger.js';
const [target, mode] = process.argv.slice(2);
if (mode === 'crash') process.exit(139);
try {
  const r = openLedger({ file: target }).verifyChain();
  process.stdout.write(JSON.stringify({ ok: r.ok === true }) + '\n');
  process.exit(r.ok === true ? 0 : 1);
} catch { process.exit(1); }
