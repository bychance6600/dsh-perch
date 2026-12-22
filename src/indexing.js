/**
 * 第 2 层 · 翻旧事 · 索引契约：封闭词表标签 + 内容哈希 + 实体别名表。
 *
 * - 情绪 / 场景标签只认封闭词表（8 + 8），命名空间 `emotion:<值>` / `scene:<值>`；
 *   其它标签（promise / milestone / diary …）不归这里管。
 * - 内容哈希 normalizedTextHash：NFKC → trim → 空白折叠为单空格 → 小写，再 sha256，带 `sha256:` 前缀。
 *   与 materialunit.contentHash（素材短摘要：不规范化、取 sha256 前 16 位、无前缀、不抛）同名旧称不同义，已改名区分。
 * - 实体别名表：只从账本事件里的 entity-alias-confirmed / rejected 确定性拼出来，
 *   按 seq 升序，后写覆盖、rejected 删除；坏 body 进 problems 不抛。
 * - 纯函数：不读时钟、不碰 fs、不调模型、不改入参；同输入同输出。
 */
import { createHash } from 'node:crypto';
import { fail } from './errors.js';

export const EMOTION_TAGS = Object.freeze([
  'calm', 'happy', 'sad', 'angry', 'afraid', 'tired', 'relieved', 'confused',
]);
export const SCENE_TAGS = Object.freeze([
  'talk', 'work', 'rest', 'out', 'meal', 'travel', 'online', 'group',
]);

const EMOTION_SET = new Set(EMOTION_TAGS);
const SCENE_SET = new Set(SCENE_TAGS);
const EMOTION_PREFIX = 'emotion:';
const SCENE_PREFIX = 'scene:';

/** 非字符串标签的安全文本视图（不因奇怪的 toString 抛错）。 */
function tagText(value) {
  if (typeof value === 'string') return value;
  try {
    return String(value);
  } catch {
    return `(非字符串 ${typeof value})`;
  }
}

/**
 * 标签校验：返回 problem 数组 `[{ tag, why }]`，永不抛。
 * 非数组 → 一条 `(tags)`；非字符串元素 → 一条；emotion:/scene: 值越界（含空值）→ 一条；
 * 其它标签原样放过。
 */
export function indexTagProblems(tags) {
  if (!Array.isArray(tags)) {
    return [{ tag: '(tags)', why: 'tags 必须是数组' }];
  }
  const problems = [];
  for (const tag of tags) {
    if (typeof tag !== 'string') {
      problems.push({ tag: tagText(tag), why: '标签必须是字符串' });
      continue;
    }
    if (tag.startsWith(EMOTION_PREFIX)) {
      if (!EMOTION_SET.has(tag.slice(EMOTION_PREFIX.length))) {
        problems.push({ tag, why: '情绪标签不在封闭词表内' });
      }
    } else if (tag.startsWith(SCENE_PREFIX)) {
      if (!SCENE_SET.has(tag.slice(SCENE_PREFIX.length))) {
        problems.push({ tag, why: '场景标签不在封闭词表内' });
      }
    }
  }
  return problems;
}

/**
 * 规范化文本的内容哈希（完整摘要）：对规范化文本（NFKC → trim → 空白折叠为单空格 → 小写）求 sha256。
 * 返回 `'sha256:' + 64 位小写十六进制`；body 非字符串 → E_BAD_ARGUMENT。
 * 只用于 episode 去重等「文本内容寻址」，与 materialunit.contentHash 不同义：那个不规范化、对任意值原样取
 * sha256 前 16 位、无前缀、永不抛，只服务于素材去重键（material.contentHash / dedupeKey）与短引用。
 */
export function normalizedTextHash(body) {
  if (typeof body !== 'string') {
    fail('E_BAD_ARGUMENT', `normalizedTextHash：body 必须是字符串，收到 ${typeof body}`);
  }
  const normalized = body
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase();
  const hex = createHash('sha256').update(normalized, 'utf8').digest('hex');
  return `sha256:${hex}`;
}

/** 解析事件 body 成 JSON 对象；不是字符串 / 不合法 JSON / 不是对象都返回原因。 */
function parseBody(body) {
  if (typeof body !== 'string') return { ok: false, why: 'body 必须是 JSON 字符串' };
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, why: 'body 不是合法 JSON' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, why: 'body 必须是 JSON 对象' };
  }
  return { ok: true, value: parsed };
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

/** 事件的排序键：有限数字 seq 用原值，缺失 / 非数字排最后（稳定按原顺序）。 */
function seqKey(event) {
  const { seq } = event;
  return typeof seq === 'number' && Number.isFinite(seq) ? seq : Number.POSITIVE_INFINITY;
}

/** 安全写自有属性（alias 为 `__proto__` 之类时不改原型）。 */
function setAlias(aliases, alias, canonical) {
  Object.defineProperty(aliases, alias, {
    value: canonical,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * 从账本事件拼实体别名表：`{ aliases: { alias: canonical }, problems: [{ seq, why }] }`，永不抛。
 * - 按 seq 升序扫（不改入参）；
 * - entity-alias-confirmed：body JSON `{ alias, canonical }` 两值非空且不等 → 后写覆盖；
 * - entity-alias-rejected：body JSON `{ alias }` 非空 → delete；
 * - 坏 body / 缺字段进 problems 跳过；其它类型与非对象事件跳过。
 */
export function aliasTable(events) {
  const aliases = {};
  const problems = [];
  if (!Array.isArray(events)) return { aliases, problems };

  const list = [];
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    if (event !== null && typeof event === 'object' && !Array.isArray(event)) list.push({ event, index: i });
  }
  list.sort((a, b) => {
    const sa = seqKey(a.event);
    const sb = seqKey(b.event);
    if (sa !== sb) return sa < sb ? -1 : 1;
    return a.index - b.index;
  });

  for (const { event } of list) {
    const { type, body, seq } = event;
    if (type === 'entity-alias-confirmed') {
      const parsed = parseBody(body);
      if (!parsed.ok) {
        problems.push({ seq, why: parsed.why });
        continue;
      }
      const { alias, canonical } = parsed.value;
      if (!nonEmptyString(alias) || !nonEmptyString(canonical)) {
        problems.push({ seq, why: 'confirmed 需要非空的 alias 与 canonical 字符串' });
        continue;
      }
      if (alias === canonical) {
        problems.push({ seq, why: 'alias 与 canonical 不能相同' });
        continue;
      }
      setAlias(aliases, alias, canonical);
    } else if (type === 'entity-alias-rejected') {
      const parsed = parseBody(body);
      if (!parsed.ok) {
        problems.push({ seq, why: parsed.why });
        continue;
      }
      const { alias } = parsed.value;
      if (!nonEmptyString(alias)) {
        problems.push({ seq, why: 'rejected 需要非空的 alias 字符串' });
        continue;
      }
      delete aliases[alias];
    }
  }
  return { aliases, problems };
}

/**
 * 别名展开：返回 text 里 `includes` 到的 alias 对应的 canonical（字符串数组）。
 * 去重；按 alias 普通字符串字典序（< / >，不用 localeCompare）；text 非字符串 → []。
 */
export function expandAliases(text, aliases) {
  if (typeof text !== 'string') return [];
  if (aliases === null || typeof aliases !== 'object' || Array.isArray(aliases)) return [];
  const matched = Object.keys(aliases)
    .filter((alias) => alias !== '' && text.includes(alias))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const out = [];
  const seen = new Set();
  for (const alias of matched) {
    const canonical = aliases[alias];
    if (typeof canonical !== 'string' || seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
  }
  return out;
}
