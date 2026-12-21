// M5 故障注入子进程：用注入的 fsImpl 在真实 applyLegacyImport 上制造 OS 级故障（仅合成副本）。
import fs from 'node:fs';
import { applyLegacyImport } from '../../src/ledgerimport.js';
const [scenario, src, target, root, evalFile] = process.argv.slice(2);
const evaluations = JSON.parse(fs.readFileSync(evalFile, 'utf8'));
let fsImpl = fs;
if (scenario === 'fsync-fail') {
  fsImpl = { ...fs, fsyncSync: () => { const e = new Error('EIO: injected fsync failure'); e.code = 'EIO'; throw e; } };
} else if (scenario === 'power-loss') {
  // 断电：候选账与 manifest 已写并 fsync，在「rename(tmp → target)」提交动作前进程瞬间死亡。
  fsImpl = { ...fs, renameSync: (from, to) => { if (String(to) === target) process.exit(137); return fs.renameSync(from, to); } };
} else if (scenario === 'oom') {
  // OOM：在提交动作前 V8 堆耗尽（--max-old-space-size=32 由父进程传入），进程被终止。
  let armed = true;
  fsImpl = { ...fs, renameSync: (from, to) => {
    if (armed && String(to) === target) { armed = false; const hog = []; for (;;) hog.push(new Array(200000).fill('x'.repeat(32))); }
    return fs.renameSync(from, to);
  } };
}
const res = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations, fsImpl });
process.stdout.write(JSON.stringify(res) + '\n');
process.exit(0);
