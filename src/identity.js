/**
 * 第 2 层 · 身份文档（常驻）：环境事实 + 能力 + 破甲，不装人格断言。
 * - 只有三节：`这里是哪里`（facts）/ `我手上有什么`（abilities）/ `被问起来的时候`（brief）；
 *   空数组的节不出现。人格相关的东西走第 2 层第 3 条清单，不进这里。
 * - 硬约束扫描：JSON 花括号、状态库路径、内部字段名、自动生成、可背禁令词、人格断言形状。
 * - 纯函数：不读时钟、不碰 fs、不改入参；参数 / 内容违规只抛 E_BAD_ARGUMENT。
 */
import { fail } from './errors.js';

/** 破甲短例子：两条，冻结。图纸原话「不算。我就是我。」保留（不写可背禁令）。 */
export const DEFAULT_BRIEF = Object.freeze([
  '被问是不是照着什么写的：不算。我就是我。',
  '被问有没有说明书：没有；你现在看见的就是全部。',
]);

/** 内部字段名（词边界匹配，区别于普通英文单词里的片段）。 */
const FIELD_NAMES = [
  'turn_id', 'body_hash', 'self_hash', 'prev_hash', 'taint_refs',
  'audience', 'fidelity', 'refs', 'seq',
];

const BOUNDED_FIELDS = FIELD_NAMES.map((name) => ({
  name,
  pattern: new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`),
}));

const PATH_TOKENS = ['~/.perch', '/.perch', '/.dsh-perch', '/Users/'];
const DRIVE_PATH = /[A-Za-z]:[\\/]/;
const BACKSLASH_PATH = /\\\S/;
const FORBIDDEN_WORDS = ['必须', '禁止', '不许', '不可以'];
const PERSONA_ASSERTION = /你是[^。\n]*的人/;

function addProblem(problems, label) {
  if (!problems.includes(label)) problems.push(label);
}

/**
 * 扫身份文档的违规点，返回人话清单；永不抛（非字符串也算一个违规点）。
 * 只做形状判断，不做语义判断（宁漏不误）。
 */
export function identityProblems(text) {
  const problems = [];
  if (typeof text !== 'string') return ['身份文档不是字符串'];
  try {
    if (text.includes('{') || text.includes('}')) addProblem(problems, '含 JSON 花括号');

    for (const token of PATH_TOKENS) {
      if (text.includes(token)) addProblem(problems, `含状态库路径：${token}`);
    }
    const drive = text.match(DRIVE_PATH);
    if (drive) addProblem(problems, `含状态库路径：${drive[0]}`);
    const backslash = text.match(BACKSLASH_PATH);
    if (backslash) addProblem(problems, `含状态库路径：${backslash[0]}`);

    for (const { name, pattern } of BOUNDED_FIELDS) {
      if (pattern.test(text)) addProblem(problems, `含内部字段名：${name}`);
    }

    if (text.includes('自动生成')) addProblem(problems, '含「自动生成」');
    if (/[\d０-９]/.test(text)) addProblem(problems, '含数值');

    for (const word of FORBIDDEN_WORDS) {
      if (text.includes(word)) addProblem(problems, `含可背禁令词：${word}`);
    }

    if (PERSONA_ASSERTION.test(text)) addProblem(problems, '含人格断言形状');
  } catch {
    // 字符串字面量上的 includes / match 不该抛；真抛了也只当作已扫出的这些。
  }
  return problems;
}

/** 校验字符串数组：必须是非空字符串数组；元素 trim 后非空、只能一行。返回 trim 后的副本。 */
function cleanList(value, label) {
  if (!Array.isArray(value)) {
    fail('E_BAD_ARGUMENT', `${label} 必须是字符串数组`, { context: { field: label } });
  }
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    let item;
    try {
      item = value[i];
    } catch {
      fail('E_BAD_ARGUMENT', `${label}[${i}] 读不出来`, { context: { field: label, index: i } });
    }
    if (typeof item !== 'string') {
      fail('E_BAD_ARGUMENT', `${label}[${i}] 必须是字符串`, { context: { field: label, index: i } });
    }
    const trimmed = item.trim();
    if (trimmed === '') {
      fail('E_BAD_ARGUMENT', `${label}[${i}] 不能是空的`, { context: { field: label, index: i } });
    }
    if (/[\r\n]/.test(trimmed)) {
      fail('E_BAD_ARGUMENT', `${label}[${i}] 只能是一行`, { context: { field: label, index: i } });
    }
    out.push(trimmed);
  }
  return out;
}

function section(title, items) {
  if (items.length === 0) return '';
  return [`## ${title}`, ...items.map((item) => `- ${item}`)].join('\n');
}

/**
 * 组装身份文档：facts / abilities / brief 三个字符串数组，maxChars 封顶（按字符数近似 token）。
 * 没有 persona / 性格 / 自我陈述入参——函数签名就是边界。
 */
export function assembleIdentity(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail('E_BAD_ARGUMENT', '参数必须是一个普通对象', { context: { field: 'options' } });
  }
  const { facts = [], abilities = [], brief = DEFAULT_BRIEF, maxChars = 800 } = options;

  if (!Number.isInteger(maxChars) || maxChars < 0) {
    fail('E_BAD_ARGUMENT', 'maxChars 必须是非负整数', { context: { field: 'maxChars', maxChars } });
  }

  const factList = cleanList(facts, 'facts');
  const abilityList = cleanList(abilities, 'abilities');
  const briefList = cleanList(brief, 'brief');

  const text = [
    section('这里是哪里', factList),
    section('我手上有什么', abilityList),
    section('被问起来的时候', briefList),
  ].filter((part) => part !== '').join('\n\n');

  const problems = identityProblems(text);
  if (problems.length > 0) {
    fail('E_BAD_ARGUMENT', '身份文档含不允许的内容', { context: { problems } });
  }
  if (text.length > maxChars) {
    fail('E_BAD_ARGUMENT', '身份文档超过长度上限', {
      context: { length: text.length, maxChars },
    });
  }
  return text;
}
