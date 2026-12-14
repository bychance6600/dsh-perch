/**
 * 第 2 层 · 旧账搬家契约（封闭清单 + 旧账标记工具）。
 * - 三层规则 MIGRATION_RULES：原始事件全量搬 / 旧派生不搬 / 旧账标记。
 * - 纸的取舍 PAPER_RULES：7 种旧纸各自去留（旧账快照 snapshots 是搬之前旧算法导出）。
 * - 覆盖面对账 COVERAGE_ROWS：旧算法四类结论各有新版对应物。
 * - 验收单 ACCEPTANCE_ITEMS：8 条 id。
 * - markLegacy / isLegacy：给搬进来的事件打 old-account 标记、认得出它；纯函数，永不抛。
 * 本模块不写搬家脚本、不读文件、无分数。
 */

export const OLD_ACCOUNT_TAG = 'old-account';

export const MIGRATION_RULES = Object.freeze([
  Object.freeze({ item: 'raw-events', action: 'move' }),
  Object.freeze({ item: 'old-derived', action: 'drop' }),
  Object.freeze({ item: 'legacy-tag', action: 'tag' }),
]);

export const PAPER_RULES = Object.freeze([
  Object.freeze({ item: 'debts', action: 'move' }),
  Object.freeze({ item: 'worldbook', action: 'move' }),
  Object.freeze({ item: 'identity-doc', action: 'snapshot' }),
  Object.freeze({ item: 'seed', action: 'move' }),
  Object.freeze({ item: 'diary', action: 'move' }),
  Object.freeze({ item: 'old-prompt', action: 'drop' }),
  Object.freeze({ item: 'project-docs', action: 'drop' }),
]);

export const COVERAGE_ROWS = Object.freeze([
  Object.freeze({ old: 'judgment', newPath: 'judgment 事件（补丁 1）+ 反思/她是谁' }),
  Object.freeze({ old: 'self-statement', newPath: 'selfpage.selfStatements' }),
  Object.freeze({ old: 'milestone', newPath: 'selfpage.milestones' }),
  Object.freeze({ old: 'relationship', newPath: 'relation.relationSignals' }),
]);

export const ACCEPTANCE_ITEMS = Object.freeze([
  'no-loss',
  'old-understanding-archived',
  'no-arbitration',
  'coverage-four-rows',
  'she-judges',
  'run-then-sign',
  'revision-has-seat',
  'debts-view',
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function tagsOf(event) {
  if (!isPlainObject(event)) return null;
  const tags = event.tags;
  if (!Array.isArray(tags)) return null;
  return tags;
}

/**
 * 给搬进来的旧事件打 OLD_ACCOUNT_TAG 标记：返回新对象，tags 新拷贝，不改入参。
 * 不是普通对象或 tags 不是数组 → null；任何异常（getter 抛错、撤销 Proxy 等）→ null。
 */
export function markLegacy(event) {
  try {
    const tags = tagsOf(event);
    if (tags === null) return null;
    const copy = [];
    for (const tag of tags) {
      if (typeof tag !== 'string') return null;
      copy.push(tag);
    }
    if (!copy.includes(OLD_ACCOUNT_TAG)) copy.push(OLD_ACCOUNT_TAG);
    const out = { ...event, tags: copy };
    return out;
  } catch {
    return null;
  }
}

/** 普通对象且 tags 字符串数组含 OLD_ACCOUNT_TAG → true；否则 false；永不抛。 */
export function isLegacy(event) {
  try {
    const tags = tagsOf(event);
    if (tags === null) return false;
    for (const tag of tags) {
      if (tag === OLD_ACCOUNT_TAG) return true;
    }
    return false;
  } catch {
    return false;
  }
}
