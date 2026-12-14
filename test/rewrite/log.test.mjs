import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { createLogger, redactText } from '../../src/log.js';

const tmp = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-log-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};
const dirOf = (root) => path.join(root, 'logs');
const fileOf = (root) => path.join(dirOf(root), 'perch.log');
const linesOf = (file) => {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.endsWith('\n'), '每条日志都该以换行收尾');
  return text.slice(0, -1).split('\n');
};
const recordsOf = (file) => linesOf(file).map((line) => JSON.parse(line));
const historyOf = (root) => (fs.existsSync(dirOf(root))
  ? fs.readdirSync(dirOf(root)).filter((name) => /^perch\.log\.\d+$/.test(name)).length
  : 0);
const isBadArg = (error) => {
  assert.ok(isPerchError(error), `应抛 PerchError，实际 ${error}`);
  assert.equal(error.code, 'E_BAD_ARGUMENT');
  return true;
};

// 假秘密一律用 repeat/拼接现造，源码里不留像真 key 的整串（S3 密钥扫描会误伤）。
const FAKE = {
  sk: 'sk-' + 'x'.repeat(24),
  bearer: 'Bearer ' + 'y'.repeat(40),
  cookie: 'cookie: ' + 'sid=' + 'q'.repeat(16),
  token: 'token=' + 'z'.repeat(24),
  base64: 'QUJD'.repeat(60),
  digits: '7'.repeat(15),
};

test('一行一条 JSON：字段齐全、四个 level 都对、ts 由 now() 且可解析；建 logger 不碰磁盘', (t) => {
  const root = path.join(tmp(t), 'deep', 'nested', 'home'); // 深路径顺带验递归建目录
  const logger = createLogger({ root, component: 'core.log', now: () => new Date('2026-12-14T06:30:00.000Z') });
  assert.equal(fs.existsSync(dirOf(root)), false, '造 logger 本身不该建目录');
  for (const level of ['debug', 'info', 'warn', 'error']) {
    assert.equal(logger[level](`lvl.${level}`, `第 ${level} 条`), true);
  }
  const records = recordsOf(fileOf(root));
  assert.deepEqual(records.map((r) => r.level), ['debug', 'info', 'warn', 'error']);
  const [first] = records;
  assert.deepEqual(Object.keys(first).sort(), ['component', 'event', 'level', 'msg', 'ts']);
  assert.equal(first.component, 'core.log');
  assert.equal(first.event, 'lvl.debug');
  assert.equal(first.msg, '第 debug 条');
  assert.equal(first.ts, '2026-12-14T06:30:00.000Z');
  assert.ok(Number.isFinite(Date.parse(first.ts)), 'ts 必须能被 Date.parse');
});

test('六类秘密一律 mask；普通句子与非字符串不被改坏', () => {
  const cases = [
    [FAKE.sk, 'x'.repeat(24), 'sk-***'],
    [FAKE.bearer, 'y'.repeat(40), 'Bearer ***'],
    [FAKE.cookie, 'q'.repeat(16), 'cookie=***'],
    [FAKE.token, 'z'.repeat(24), 'token=***'],
    [FAKE.base64, FAKE.base64, '***'],
    [FAKE.digits, FAKE.digits, '***'],
  ];
  for (const [secret, gone, kept] of cases) {
    const out = redactText(secret);
    assert.ok(!out.includes(gone), `${secret} 脱敏后仍残留 ${gone}`);
    assert.ok(out.includes(kept), `应留下占位 ${kept}，实际 ${out}`);
  }
  for (const plain of ['她在 2026 年冬天学会了煮粥。', 'group: 42 members']) {
    assert.equal(redactText(plain), plain);
  }
  assert.equal(redactText('1'.repeat(8)), '1'.repeat(8), '8 位还没到脱敏阈值');
  assert.equal(redactText('长'.repeat(200), { max: 20 }).length, 20);
  assert.equal(redactText(42), 42);
  assert.equal(redactText(null), null);
});

test('只追加：连写三条，前两条逐字节不变', (t) => {
  const root = tmp(t);
  const logger = createLogger({ root, component: 'core.append' });
  const file = fileOf(root);
  logger.info('append.one', '第一条');
  const first = fs.readFileSync(file, 'utf8');
  logger.info('append.two', '第二条');
  logger.warn('append.three', '第三条');
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.startsWith(first), '后写的行必须接在前面');
  const lines = linesOf(file);
  assert.equal(lines.length, 3);
  assert.equal(`${lines[0]}\n`, first);
  assert.deepEqual(recordsOf(file).map((r) => r.event), ['append.one', 'append.two', 'append.three']);
});

test('非法 component / event / code 抛 E_BAD_ARGUMENT 且不落盘；合法 code 与 Error 落库', (t) => {
  const root = tmp(t);
  for (const component of ['Bad', '', 'A.B', 'a'.repeat(65), null, 42]) {
    assert.throws(() => createLogger({ root, component }), isBadArg, `component=${String(component)}`);
  }
  assert.equal(fs.existsSync(dirOf(root)), false, '非法 component 不许建目录');
  const logger = createLogger({ root, component: 'core.test' });
  for (const event of ['Bad Event', '', 'UPPER', 'a'.repeat(65), null]) {
    assert.throws(() => logger.info(event), isBadArg, `event=${String(event)}`);
  }
  assert.throws(() => logger.error('code.unknown', { code: 'E_NOT_YET' }), isBadArg);
  assert.equal(fs.existsSync(fileOf(root)), false, '抛错的那几条不许落盘');

  assert.equal(logger.error('code.io', { code: 'E_IO', msg: '写不进去', ctx: { path: 'a.log' } }), true);
  assert.equal(logger.error('code.error', new Error('底下炸了')), true);
  const records = recordsOf(fileOf(root));
  assert.equal(records[0].code, 'E_IO');
  assert.equal(records[0].msg, '写不进去');
  assert.equal(records[0].ctx.path, 'a.log');
  assert.equal(records[1].msg, '底下炸了');
  assert.equal('code' in records[1], false);
});

test('msg 与 ctx（含嵌套）里的秘密都不落盘', (t) => {
  const root = tmp(t);
  const logger = createLogger({ root, component: 'core.redact' });
  const secrets = [FAKE.sk, FAKE.bearer, FAKE.cookie, FAKE.token, FAKE.base64, FAKE.digits];
  secrets.forEach((secret, index) => {
    logger.error(`leak.msg.${index}`, secret);
    logger.error(`leak.ctx.${index}`, '带上下文', { value: secret, nested: { deep: secret } });
  });
  const raw = fs.readFileSync(fileOf(root), 'utf8');
  for (const secret of secrets) assert.ok(!raw.includes(secret), `日志里残留了秘密：${secret}`);
  assert.equal(recordsOf(fileOf(root)).length, secrets.length * 2);
});

test('ctx 只留一层：嵌套压 k.v、数组转字符串、长串截断，序列化封顶 2KB', (t) => {
  const root = tmp(t);
  const logger = createLogger({ root, component: 'core.ctx' });
  const file = fileOf(root);
  logger.info('ctx.shape', '短', { note: '长'.repeat(500), user: { qq: '8'.repeat(9), scope: 'group' }, tags: ['a', 'b'], n: 3, flag: true });
  const [shape] = recordsOf(file);
  assert.equal(shape.ctx.note.length, 120);
  assert.ok(shape.ctx.note.endsWith('…'));
  assert.equal(shape.ctx.user, undefined);
  assert.equal(shape.ctx['user.qq'], '***');
  assert.equal(shape.ctx['user.scope'], 'group');
  assert.equal(shape.ctx.tags, 'a, b');
  assert.equal(shape.ctx.n, 3);
  assert.equal(shape.ctx.flag, true);

  const wide = {};
  for (let index = 0; index < 80; index += 1) wide[`k${index}`] = '字'.repeat(30);
  logger.info('ctx.wide', '很宽', wide);
  const [, big] = recordsOf(file);
  assert.equal(big.ctx.ctxTruncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(big.ctx), 'utf8') <= 2048, 'ctx 序列化后超过 2KB');
});

test('字符串 / 数组 ctx 整体当叶子：拆不成逐字符，秘密照样脱掉', (t) => {
  const root = tmp(t);
  const logger = createLogger({ root, component: 'core.ctx.raw' });
  logger.info('ctx.string', '字符串 ctx', '7'.repeat(15));
  logger.info('ctx.array', '数组 ctx', [FAKE.sk, '7'.repeat(15)]);
  const [asString, asArray] = recordsOf(fileOf(root));
  assert.equal(asString.ctx['0'], undefined, '字符串 ctx 不许拆成逐字符');
  assert.equal(asString.ctx.value, '***');
  assert.ok(!JSON.stringify(asString.ctx).includes('7'.repeat(15)));
  assert.equal(asArray.ctx['0'], undefined, '数组 ctx 不许展开成逐项');
  assert.ok(!JSON.stringify(asArray.ctx).includes(FAKE.sk));
  assert.ok(!JSON.stringify(asArray.ctx).includes('7'.repeat(15)));
});

test('ctx 的键名也要脱敏（含嵌套压平拼出的 k.v）', (t) => {
  const root = tmp(t);
  const logger = createLogger({ root, component: 'core.ctx.key' });
  logger.info('ctx.key', '键名', { [FAKE.sk]: 'v', outer: { ['token=' + 'z'.repeat(24)]: 'v' } });
  const raw = fs.readFileSync(fileOf(root), 'utf8');
  assert.ok(!raw.includes('x'.repeat(24)), '键名里的 sk 原文落盘了');
  assert.ok(!raw.includes('z'.repeat(24)), '嵌套键名里的 token 原文落盘了');
  const [record] = recordsOf(fileOf(root));
  assert.ok(Object.keys(record.ctx).includes('sk-***'));
  assert.ok(Object.keys(record.ctx).includes('outer.token=***'));
});

test('滚动：只 rename、保新行、keep 守上限；maxBytes 够大就不滚', (t) => {
  const root = tmp(t);
  const file = fileOf(root);
  const logger = createLogger({ root, component: 'core.rotate', maxBytes: 10, keep: 2 });
  let before = '';
  for (let index = 1; index <= 6; index += 1) {
    before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    assert.equal(logger.info('rotate.step', `第 ${index} 条`), true);
    assert.ok(historyOf(root) <= 2, '历史份数超过 keep');
  }
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), before, '滚动前那份应原样出现在 .1');
  assert.equal(fs.existsSync(`${file}.3`), false, 'keep=2 时不该有 .3');
  assert.equal(recordsOf(file)[0].msg, '第 6 条');
  assert.equal(recordsOf(`${file}.1`)[0].msg, '第 5 条');
  assert.equal(recordsOf(`${file}.2`)[0].msg, '第 4 条');

  const quiet = tmp(t);
  const big = createLogger({ root: quiet, component: 'core.norotate', maxBytes: 1024 * 1024 });
  for (let index = 0; index < 3; index += 1) big.info('no.rotate', `第 ${index} 条`);
  assert.equal(recordsOf(fileOf(quiet)).length, 3);
  assert.equal(historyOf(quiet), 0);
});

test('child 换 component、同 root 同参数，写进同一个文件', (t) => {
  const root = tmp(t);
  const parent = createLogger({ root, component: 'core.parent' });
  assert.equal(parent.child('core.child.deep').info('child.event', '子'), true);
  assert.equal(parent.info('parent.event', '父'), true);
  assert.deepEqual(recordsOf(fileOf(root)).map((r) => r.component), ['core.child.deep', 'core.parent']);
  assert.throws(() => parent.child('Bad Child'), isBadArg);
});

test('写失败不抛：返回 false、stderr 一行，调用方照常往下走', (t) => {
  const root = tmp(t);
  const target = dirOf(root);
  fs.writeFileSync(target, '同名文件，不是目录');
  const logger = createLogger({ root, component: 'core.broken' });
  const chunks = [];
  const original = process.stderr.write;
  process.stderr.write = (...args) => {
    chunks.push(String(args[0]));
    return true;
  };
  let result;
  try {
    result = logger.error('write.failed', '写不进去', { path: target });
  } finally {
    process.stderr.write = original;
  }
  assert.equal(result, false);
  assert.ok(chunks.join('').includes('[log] write failed'), `stderr 没留话：${chunks.join('')}`);
  assert.equal(fs.statSync(target).isFile(), true, '同名文件不该被删掉');
});
