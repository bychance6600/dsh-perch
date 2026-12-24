/**
 * 第 4 层 · 群聊规则（core-138）：点名归属 / 参与度三档 / AI 链刹车 / 有序规则表。
 * 纯函数：零依赖、不改入参、无分数、永不抛；点名只看结构化 QQ 号，不从正文猜。
 */

export const PARTICIPATION_LEVELS = Object.freeze(['quiet', 'balanced', 'lively']);
export const PARTICIPATION_P = Object.freeze({ quiet: 0, balanced: 0.5, lively: 0.8 });
export const GROUP_ACCESS = Object.freeze(['ignore', 'mention-only', 'active']);
export const AI_STREAK_LIMIT = Object.freeze({ sisters: 10, others: 3 });
export const GROUP_RULES = Object.freeze(['whitelist', 'ai-chain', 'addressed', 'participation']);
export const GROUP_WHY = Object.freeze([
  'addressed', 'participation', 'mention-only', 'participation-declined',
  'group-not-allowed', 'ai-chain-limit', 'bad-input',
]);

const isObject = (v) => v !== null && typeof v === 'object';
function isPlainObject(v) {
  if (!isObject(v)) return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;

/**
 * 结构化点名对象：只认 msg.addressedTo（字符串/数字 id 数组）中的 QQ 号，
 * 保序去重转字符串；坏输入 → []。永不抛。
 */
export function addressedTo(msg) {
  try {
    if (!isPlainObject(msg)) return [];
    let list;
    try { list = msg.addressedTo; } catch { return []; }
    if (!Array.isArray(list)) return [];
    const out = [], seen = new Set();
    const n = list.length;
    for (let i = 0; i < n; i += 1) {
      let id = list[i];
      if (typeof id === 'number' && Number.isFinite(id)) id = String(id);
      if (!isNonEmptyString(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  } catch { return []; }
}

/** mentionedSelf 派生：addressedTo 是否含 String(accountId)；accountId 缺 → false。永不抛。 */
export function mentionedSelfOf(msg, accountId) {
  try {
    let id = accountId;
    if (id === undefined && isPlainObject(msg)) id = msg.accountId;
    if (typeof id === 'number' && Number.isFinite(id)) id = String(id);
    if (!isNonEmptyString(id)) return false;
    return addressedTo(msg).includes(id);
  } catch { return false; }
}

/** selfIds 可字符串或字符串数组（非空）；任一 selfId ∈ addressedTo(msg) → true；否则 false。永不抛。 */
export function isAddressedTo(msg, selfIds) {
  try {
    let ids;
    if (typeof selfIds === 'string') ids = isNonEmptyString(selfIds) ? [selfIds] : [];
    else if (Array.isArray(selfIds)) {
      ids = [];
      const n = selfIds.length;
      for (let i = 0; i < n; i += 1) { const id = selfIds[i]; if (isNonEmptyString(id)) ids.push(id); }
    } else return false;
    if (ids.length === 0) return false;
    const list = addressedTo(msg);
    for (const id of ids) if (list.includes(id)) return true;
    return false;
  } catch { return false; }
}

/**
 * 群消息归一：{ sender, addressedTo, replyTo, topic, segment } | null。
 * sender = fromId 优先，其次 sender（非空字符串）；replyTo = replyIds 首个非空字符串，否则 replyTo；
 * topic = 非空字符串或 null；segment = segments 数组拷贝，否则 text 字符串，否则 null。
 * sender 缺/坏 → null；不改入参；永不抛。
 */
export function groupMessage(msg) {
  try {
    if (!isPlainObject(msg)) return null;
    let sender = null;
    const fromId = msg.fromId;
    if (isNonEmptyString(fromId)) sender = fromId;
    else {
      let alt;
      try { alt = msg.sender; } catch { alt = undefined; }
      if (isNonEmptyString(alt)) sender = alt;
      else if (alt !== null && typeof alt === 'object') {
        let id;
        try { id = alt.id; } catch { id = undefined; }
        if (typeof id === 'number' && Number.isFinite(id)) sender = String(id);
        else if (isNonEmptyString(id)) sender = id;
      }
    }
    if (sender === null) return null;
    let replyTo = null;
    const replyIds = msg.replyIds;
    if (Array.isArray(replyIds)) {
      const n = replyIds.length;
      for (let i = 0; i < n; i += 1) {
        const id = replyIds[i];
        if (isNonEmptyString(id)) { replyTo = id; break; }
      }
    }
    if (replyTo === null && isNonEmptyString(msg.replyTo)) replyTo = msg.replyTo;
    const topicRaw = msg.topic;
    const topic = isNonEmptyString(topicRaw) ? topicRaw : null;
    let segment = null;
    const segments = msg.segments;
    if (Array.isArray(segments)) segment = segments.slice();
    else { const text = msg.text; if (typeof text === 'string') segment = text; }
    return { sender, addressedTo: addressedTo(msg), mentionedSelf: mentionedSelfOf(msg), replyTo, topic, segment };
  } catch { return null; }
}

/**
 * AI 链刹车：humanAnchor === true 人类消息锚点重置；姐妹（sisters === true）上限 10，外人 3；
 * streak 非有限或负数按 0；坏 input → {allowed:false, why:'bad-input'}。永不抛。
 */
export function aiChainAllowed(input) {
  try {
    if (!isPlainObject(input)) return { allowed: false, why: 'bad-input' };
    if (input.humanAnchor === true) return { allowed: true, why: null };
    let streak = input.streak;
    if (typeof streak !== 'number' || !Number.isFinite(streak) || streak < 0) streak = 0;
    const limit = input.sisters === true ? AI_STREAK_LIMIT.sisters : AI_STREAK_LIMIT.others;
    if (streak >= limit) return { allowed: false, why: 'ai-chain-limit' };
    return { allowed: true, why: null };
  } catch { return { allowed: false, why: 'bad-input' }; }
}

/**
 * 参与度闸：addressed === true → true；level 不在枚举 / roll 非有限或不在 [0,1) → false；
 * roll < PARTICIPATION_P[level] → true（quiet 的 p=0 → 恒 false）。永不抛。
 */
export function participationGate(input) {
  try {
    if (!isPlainObject(input)) return false;
    if (input.addressed === true) return true;
    const level = input.level;
    if (!PARTICIPATION_LEVELS.includes(level)) return false;
    const roll = input.roll;
    if (typeof roll !== 'number' || !Number.isFinite(roll) || roll < 0 || roll >= 1) return false;
    return roll < PARTICIPATION_P[level];
  } catch { return false; }
}

/** 内部规则函数表：由 GROUP_RULES 按序驱动，返回 null 表示本条不命中（继续下一条规则）。 */
const GROUP_RULE_FNS = Object.freeze({
  whitelist: (input) => (input.access === 'ignore' ? { allowed: false, why: 'group-not-allowed' } : null),
  'ai-chain': (input) => {
    const chain = aiChainAllowed({ streak: input.aiStreak, sisters: input.sisters, humanAnchor: input.humanAnchor });
    return chain.allowed ? null : { allowed: false, why: 'ai-chain-limit' };
  },
  addressed: (input) => (input.addressed === true ? { allowed: true, why: 'addressed' } : null),
  participation: (input) => {
    if (input.access === 'mention-only') return { allowed: false, why: 'mention-only' };
    // 点名了别人（没点自己）时不随机搭话；姐妹 bot 的消息没明确叫她时也不随机参与。
    if (input.addressedElsewhere === true || input.sisterSender === true) return { allowed: false, why: 'participation-declined' };
    if (participationGate({ level: input.level, addressed: false, roll: input.roll })) {
      return { allowed: true, why: 'participation' };
    }
    return { allowed: false, why: 'participation-declined' };
  },
});

/**
 * 数据驱动有序群规则：严格按 GROUP_RULES 顺序查表逐条执行，命中即返回：
 * ① whitelist：access==='ignore' → group-not-allowed；② ai-chain：AI 链不通过 → ai-chain-limit；
 * ③ addressed：addressed === true → allowed/addressed；④ participation：access==='mention-only' → mention-only，
 * 否则 participationGate({level, addressed:false, roll}) → participation / participation-declined。
 * 坏 input / access 非法 → bad-input。永不抛。
 */
export function evaluateGroup(input) {
  try {
    if (!isPlainObject(input)) return { allowed: false, why: 'bad-input' };
    const access = input.access;
    if (!GROUP_ACCESS.includes(access)) return { allowed: false, why: 'bad-input' };
    for (const rule of GROUP_RULES) {
      const decide = GROUP_RULE_FNS[rule];
      if (typeof decide !== 'function') continue;
      const out = decide(input);
      if (out !== null) return out;
    }
    return { allowed: false, why: 'bad-input' };
  } catch { return { allowed: false, why: 'bad-input' }; }
}
