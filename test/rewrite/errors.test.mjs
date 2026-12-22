import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ERROR_CODES,
  PerchError,
  describeError,
  fail,
  isPerchError,
} from '../../src/errors.js';

const KINDS = new Set(['input', 'config', 'io', 'internal', 'external']);

const EXPECTED = {
  E_INTERNAL: { kind: 'internal', retryable: false },
  E_BAD_ARGUMENT: { kind: 'input', retryable: false },
  E_CONFIG: { kind: 'config', retryable: false },
  E_IO: { kind: 'io', retryable: true },
  E_LOG_WRITE: { kind: 'io', retryable: true },
  E_NOT_IMPLEMENTED: { kind: 'internal', retryable: false },
  E_CRASH: { kind: 'internal', retryable: false },
  E_LEDGER_PARSE: { kind: 'io', retryable: false },
  E_LEDGER_APPEND: { kind: 'io', retryable: true },
};

test('码表只放本卡定的 9 个码，键名合规且不重复', () => {
  const codes = Object.keys(ERROR_CODES);
  assert.deepEqual(codes.sort(), Object.keys(EXPECTED).sort());
  assert.equal(new Set(codes).size, codes.length);
  for (const code of codes) {
    assert.match(code, /^E_[A-Z][A-Z0-9_]*$/, `码名 ${code} 不合规`);
  }
});

test('每个码的 kind / retryable / zh 都齐全且合格', () => {
  for (const [code, expected] of Object.entries(EXPECTED)) {
    const spec = ERROR_CODES[code];
    assert.ok(spec, `${code} 不该缺席`);
    assert.equal(spec.kind, expected.kind, `${code}.kind`);
    assert.equal(spec.retryable, expected.retryable, `${code}.retryable`);
    assert.ok(KINDS.has(spec.kind), `${code}.kind 不在枚举里`);
    assert.equal(typeof spec.retryable, 'boolean');
    assert.equal(typeof spec.zh, 'string', `${code}.zh 必须是字符串`);
    assert.ok(spec.zh.length > 0 && spec.zh.length <= 60, `${code}.zh 应是一句人话（收到 ${spec.zh}）`);
    assert.ok(!spec.zh.includes('\n'), `${code}.zh 不该换行`);
    assert.ok(spec.zh.trim().endsWith('。'), `${code}.zh 应是一句收尾的句子`);
  }
});

test('码表与每个码都真的被冻结', () => {
  assert.equal(Object.isFrozen(ERROR_CODES), true);
  for (const code of Object.keys(ERROR_CODES)) {
    assert.equal(Object.isFrozen(ERROR_CODES[code]), true, `${code} 没冻结`);
  }
  assert.throws(() => {
    ERROR_CODES.E_NEW_ONE = { kind: 'internal', retryable: false, zh: '不该能加进来。' };
  }, TypeError);
  assert.throws(() => {
    ERROR_CODES.E_IO.retryable = false;
  }, TypeError);
  assert.equal(ERROR_CODES.E_NEW_ONE, undefined);
  assert.equal(ERROR_CODES.E_IO.retryable, true);
});

test('PerchError 是 Error 子类，字段来自码表', () => {
  const error = new PerchError('E_BAD_ARGUMENT', '参数不对');
  assert.ok(error instanceof PerchError);
  assert.ok(error instanceof Error);
  assert.equal(error.name, 'PerchError');
  assert.equal(error.code, 'E_BAD_ARGUMENT');
  assert.equal(error.kind, 'input');
  assert.equal(error.retryable, false);
  assert.deepEqual(error.context, {});
  assert.equal(error.message, '参数不对');
  assert.equal(typeof error.stack, 'string');
});

test('PerchError 支持 cause 与 context，也支持不传 message 时回落到 zh', () => {
  const root = new Error('底下的错');
  const error = new PerchError('E_IO', '写不进去', { cause: root, context: { path: 'a.log' } });
  assert.equal(error.cause, root);
  assert.deepEqual(error.context, { path: 'a.log' });
  assert.equal(error.retryable, true);
  assert.equal(error.kind, 'io');

  const bare = new PerchError('E_CONFIG');
  assert.equal(bare.message, ERROR_CODES.E_CONFIG.zh);
  assert.equal('cause' in bare, false);
});

test('fail 抛 PerchError', () => {
  for (const code of Object.keys(EXPECTED)) {
    assert.throws(
      () => fail(code, '出事了', { context: { where: code } }),
      (error) => {
        assert.ok(isPerchError(error), `${code} 抛出来的不是 PerchError`);
        assert.equal(error.code, code);
        assert.equal(error.kind, ERROR_CODES[code].kind);
        assert.equal(error.retryable, ERROR_CODES[code].retryable);
        assert.equal(error.message, '出事了');
        assert.deepEqual(error.context, { where: code });
        return true;
      },
    );
  }
});

test('未知码直接 TypeError，不兜底成 E_INTERNAL', () => {
  // 原型链上的名字不是码：码表是普通对象，按码查表必须用「自有键」判据。
  const unknowns = ['E_LEDGER', 'E_io', '', 'NOPE', undefined, 42, 'toString', 'constructor', '__proto__', 'hasOwnProperty'];
  for (const bad of unknowns) {
    assert.throws(
      () => fail(bad, '不该静默'),
      (error) => {
        assert.ok(error instanceof TypeError, `未知码 ${String(bad)} 应抛 TypeError`);
        assert.equal(isPerchError(error), false);
        return true;
      },
    );
  }
});

test('isPerchError 只认自家的错误', () => {
  assert.equal(isPerchError(new PerchError('E_INTERNAL')), true);
  assert.equal(isPerchError(new Error('E_INTERNAL')), false);
  assert.equal(isPerchError({ code: 'E_INTERNAL', kind: 'internal' }), false);
  assert.equal(isPerchError(null), false);
  assert.equal(isPerchError(undefined), false);
});

test('describeError 给 PerchError 只回四件套，不带 stack 与 context', () => {
  // 用不会触发密钥扫描的假值（真 key 形态的串留给 core-055 的脱敏测试）。
  const error = new PerchError('E_LOG_WRITE', '日志写不进去', { context: { secret: 'not-a-real-key' } });
  const info = describeError(error);
  assert.deepEqual(Object.keys(info).sort(), ['code', 'kind', 'message', 'retryable']);
  assert.equal(info.code, 'E_LOG_WRITE');
  assert.equal(info.kind, 'io');
  assert.equal(info.retryable, true);
  assert.equal(info.message, '日志写不进去');
  assert.equal('stack' in info, false);
  assert.equal('context' in info, false);
  assert.ok(!JSON.stringify(info).includes('not-a-real-key'));
});

test('describeError 对普通错误兜底 E_INTERNAL，且不漏 stack', () => {
  const plain = new Error('底下的实现炸了');
  const info = describeError(plain);
  assert.deepEqual(Object.keys(info).sort(), ['code', 'kind', 'message', 'retryable']);
  assert.equal(info.code, 'E_INTERNAL');
  assert.equal(info.kind, 'internal');
  assert.equal(info.retryable, false);
  assert.equal(info.message, '底下的实现炸了');
  assert.equal('stack' in info, false);
  assert.equal('context' in info, false);

  const notError = describeError('就是一句话');
  assert.equal(notError.code, 'E_INTERNAL');
  assert.equal(notError.message, '就是一句话');

  const emptyError = new Error('');
  const emptyInfo = describeError(emptyError);
  assert.equal(emptyInfo.code, 'E_INTERNAL');
  assert.equal(emptyInfo.message, '', '非 PerchError 时 message 就取 e.message，空着也不编');
});
