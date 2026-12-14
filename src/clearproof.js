/**
 * 第 2 层 · 补丁 8：taint 消解与证明（core-109）。
 * - `taint-cleared` 的 proof 放在 body（JSON 字符串）里：target_refs / review_refs / stance / scope /
 *   cleared_by / evidence_refs；没有反证资料（evidence_refs 为 []）时必须显式写 no_counterevidence: true。
 * - 缺任一项 → problems（拒绝清除）；只有 cleared_by === 'her' 的合规证明才算判断层消解（rejudged），
 *   owner / system 只改审阅状态（review-only），不等于她已重新判断。
 * - 经过时间、换会话、重复表述都不清除 taint；本文件不看时间、不删事件、不打分。
 * 纯函数：不读时钟、不碰 fs、不改入参；坏条目 / getter 抛错 / 撤销 Proxy 永不抛。
 */
export const CLEARED_BY = Object.freeze(['her', 'owner', 'system']);
export const CLEAR_REQUIRED_KEYS = Object.freeze([
  'target_refs', 'review_refs', 'stance', 'scope', 'cleared_by', 'evidence_refs',
]);

const BODY_WHY = 'taint-cleared 的 body 必须是 proof JSON';

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

const readField = (obj, key) => { try { return obj[key]; } catch { return undefined; } };
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function isStringArray(value) {
  if (!safeIsArray(value)) return false;
  try {
    const { length } = value;
    if (!Number.isInteger(length) || length < 0) return false;
    for (let i = 0; i < length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
}

function isNonEmptyStringArray(value) {
  if (!safeIsArray(value)) return false;
  try {
    const { length } = value;
    if (!Number.isInteger(length) || length <= 0) return false;
    for (let i = 0; i < length; i += 1) if (!nonEmptyString(value[i])) return false;
    return true;
  } catch { return false; }
}

const copyStrings = (value) => { const out = []; for (let i = 0; i < value.length; i += 1) out.push(value[i]); return out; };

/** 读 body 并 JSON.parse 成普通对象；读不出 / 不是 JSON / 不是普通对象 → proof: null。 */
function readProof(event) {
  let body;
  try { body = event.body; } catch { return { proof: null, why: BODY_WHY }; }
  if (typeof body !== 'string') return { proof: null, why: BODY_WHY };
  let parsed;
  try { parsed = JSON.parse(body); } catch { return { proof: null, why: BODY_WHY }; }
  if (!isPlainObject(parsed)) return { proof: null, why: BODY_WHY };
  return { proof: parsed, why: null };
}

/** taint-cleared 的 proof 问题清单（空数组 = 可以清除）；不是 taint-cleared 的事件返回 []。永不抛。 */
export function clearProofProblems(event) {
  try {
    if (!isPlainObject(event)) return [];
    if (readField(event, 'type') !== 'taint-cleared') return [];
    const read = readProof(event);
    if (read.proof === null) return [BODY_WHY];
    const proof = read.proof;
    const problems = [];
    const targetRefs = readField(proof, 'target_refs');
    if (targetRefs === undefined) problems.push('缺 target_refs');
    else if (!isNonEmptyStringArray(targetRefs)) problems.push('target_refs 必须是非空字符串数组（元素非空）');
    const reviewRefs = readField(proof, 'review_refs');
    if (reviewRefs === undefined) problems.push('缺 review_refs');
    else if (!isNonEmptyStringArray(reviewRefs)) problems.push('review_refs 必须是非空字符串数组（元素非空）');
    const stance = readField(proof, 'stance');
    if (stance === undefined) problems.push('缺 stance');
    else if (!nonEmptyString(stance)) problems.push('stance 必须是非空字符串');
    const scope = readField(proof, 'scope');
    if (scope === undefined) problems.push('缺 scope');
    else if (!nonEmptyString(scope)) problems.push('scope 必须是非空字符串');
    const clearedBy = readField(proof, 'cleared_by');
    if (clearedBy === undefined) problems.push('缺 cleared_by');
    else if (!CLEARED_BY.includes(clearedBy)) problems.push('cleared_by 必须是 her / owner / system 之一');
    const evidenceRefs = readField(proof, 'evidence_refs');
    if (evidenceRefs === undefined) problems.push('缺 evidence_refs');
    else if (!isStringArray(evidenceRefs)) problems.push('evidence_refs 必须是字符串数组');
    else if (evidenceRefs.length === 0 && readField(proof, 'no_counterevidence') !== true) {
      problems.push('缺 no_counterevidence 说明');
    }
    return problems;
  } catch { return []; }
}

/** 消解效果：'rejudged'（her 合规）/ 'review-only'（owner/system 合规）/ null（不合规或不归本条管）。永不抛。 */
export function clearEffect(event) {
  try {
    if (clearProofProblems(event).length !== 0) return null;
    const read = readProof(event);
    if (read.proof === null) return null;
    const clearedBy = readField(read.proof, 'cleared_by');
    if (clearedBy === 'her') return 'rejudged';
    if (clearedBy === 'owner' || clearedBy === 'system') return 'review-only';
    return null;
  } catch { return null; }
}

/** 只有 her 的合规显式事件才算判断层消解。永不抛。 */
export function isRejudgedClear(event) {
  try { return clearEffect(event) === 'rejudged'; } catch { return false; }
}

/**
 * 重审目标清单：扫 events 里 clearEffect === 'rejudged' 的事件，收集 target_refs（保序去重）。
 * 按 seq 升序、同 seq 输入顺序；seq 不是有限数字的排在后面（同按输入顺序）。坏条目跳过，永不抛。
 */
export function rejudgedTargets(events) {
  const targets = [];
  try {
    if (!safeIsArray(events)) return targets;
    let length;
    try { length = events.length; } catch { return targets; }
    if (!Number.isInteger(length) || length < 0) return targets;
    const entries = [];
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch { continue; }
      try {
        if (clearEffect(event) !== 'rejudged') continue;
        const read = readProof(event);
        if (read.proof === null) continue;
        const refs = readField(read.proof, 'target_refs');
        if (!isNonEmptyStringArray(refs)) continue;
        entries.push({ seq: readField(event, 'seq'), index: i, refs: copyStrings(refs) });
      } catch { /* 坏条目跳过 */ }
    }
    const seqOf = (entry) => (typeof entry.seq === 'number' && Number.isFinite(entry.seq) ? entry.seq : null);
    entries.sort((a, b) => {
      const sa = seqOf(a);
      const sb = seqOf(b);
      if (sa !== null && sb !== null && sa !== sb) return sa < sb ? -1 : 1;
      if ((sa === null) !== (sb === null)) return sa !== null ? -1 : 1;
      return a.index - b.index;
    });
    const seen = new Set();
    for (const entry of entries) {
      for (const ref of entry.refs) {
        if (seen.has(ref)) continue;
        seen.add(ref);
        targets.push(ref);
      }
    }
    return targets;
  } catch { return targets; }
}
