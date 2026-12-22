/**
 * 新实现的错误面：一张冻结的小码表 + 一个带码的 Error。
 *
 * 码表是唯一真相：加码必须同时改 src/errors.js 与 test/rewrite/errors.test.mjs。
 * 这里不预支账本类的码——真用到时再加（core-058 加了两个 E_LEDGER_*）。
 */

const CODE_TABLE = {
  E_INTERNAL: {
    kind: 'internal',
    retryable: false,
    zh: '内部出了没料到的岔子，先看一眼日志再动手。',
  },
  E_BAD_ARGUMENT: {
    kind: 'input',
    retryable: false,
    zh: '传进来的东西不对，改对了再试。',
  },
  E_CONFIG: {
    kind: 'config',
    retryable: false,
    zh: '配置读不出来或者写不对，先去检查配置。',
  },
  E_IO: {
    kind: 'io',
    retryable: true,
    zh: '读写文件的时候出了错，等一下可以再试。',
  },
  E_LOG_WRITE: {
    kind: 'io',
    retryable: true,
    zh: '日志写不进去，事儿还能继续，只是少了一条记录。',
  },
  E_LEDGER_PARSE: {
    kind: 'io',
    retryable: false,
    zh: '账本读不出来或者末行写到一半，先修账本再往下走。',
  },
  E_LEDGER_APPEND: {
    kind: 'io',
    retryable: true,
    zh: '账本这一条没写进去，等一下可以再试。',
  },
  E_NOT_IMPLEMENTED: {
    kind: 'internal',
    retryable: false,
    zh: '这块还没做，先别在它身上花时间。',
  },
  E_CRASH: {
    kind: 'internal',
    retryable: false,
    zh: '上次没正常结束，可能丢了最后一小段。',
  },
};

/** 稳定码表。冻结，值也逐个冻结：运行期不许改码、不许改码的语义。 */
export const ERROR_CODES = Object.freeze(
  Object.fromEntries(
    Object.entries(CODE_TABLE).map(([code, spec]) => [code, Object.freeze({ ...spec })]),
  ),
);

/** 错误类。code 决定 kind / retryable，调用方不用自己编。 */
export class PerchError extends Error {
  constructor(code, message, options) {
    // 只认码表自己的键：toString / constructor / __proto__ 这些原型链上的名字不算码。
    const spec = Object.hasOwn(ERROR_CODES, code) ? ERROR_CODES[code] : undefined;
    if (!spec) throw new TypeError(`unknown error code: ${String(code)}`);
    const opts = options !== null && typeof options === 'object' ? options : {};
    const text = message === undefined ? spec.zh : String(message);
    if ('cause' in opts) super(text, { cause: opts.cause });
    else super(text);
    this.name = 'PerchError';
    this.code = code;
    this.kind = spec.kind;
    this.retryable = spec.retryable;
    this.context = opts.context ?? {};
  }
}

/** 抛一个带码的错误。未知码不兜底：直接 TypeError，让写错码的人当场看见。 */
export function fail(code, message, options) {
  throw new PerchError(code, message, options);
}

/** 判断是不是本工程自己的错误。 */
export function isPerchError(value) {
  return value instanceof PerchError;
}

/** 给日志 / 回执用的一行摘要：只有码、类别、可重试、人话，不带 stack 与 context。 */
export function describeError(error) {
  if (isPerchError(error)) {
    return {
      code: error.code,
      kind: error.kind,
      retryable: error.retryable,
      message: error.message,
    };
  }
  const message = error !== null && typeof error === 'object' && typeof error.message === 'string'
    ? error.message
    : String(error);
  return {
    code: 'E_INTERNAL',
    kind: ERROR_CODES.E_INTERNAL.kind,
    retryable: ERROR_CODES.E_INTERNAL.retryable,
    message,
  };
}
