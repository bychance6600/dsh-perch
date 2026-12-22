/**
 * 第 2 层 · 翻旧事 · L1 向量层：只重排 L0 已经找到的候选。
 *
 * - 向量只是辅助，不是主排序器：只改 hits 的既有顺序，绝不新增、绝不删除候选，hits 空就是空。
 * - embed 由调用方注入（同步 text => number[]）；本模块不调模型、不碰网络/fs、不读时钟。
 * - embed 缺失 / 抛错 / 返回非法向量 → 返回原 hits 的拷贝（原顺序）并标 degraded，绝不抛。
 * - 纯函数：不改入参；同分（或 cosine 为 null）保持 hits 原相对顺序；无分候选排在有分之后。
 */

/** 合法向量：非空、每个分量都是有限数字的数组。 */
function isVector(value) {
  if (!Array.isArray(value) || value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const x = value[i];
    if (typeof x !== 'number' || !Number.isFinite(x)) return false;
  }
  return true;
}

/**
 * 余弦相似度：两个非空有限数字数组、等长、非零 → dot / (|a||b|)；否则 null；永不抛。
 */
export function cosine(a, b) {
  try {
    if (!isVector(a) || !isVector(b) || a.length !== b.length) return null;
    // 先按各自最大绝对值缩放，避免大数平方溢出 / 小数平方下溢把非零向量误判成零。
    let ma = 0;
    let mb = 0;
    for (let i = 0; i < a.length; i += 1) {
      const ax = Math.abs(a[i]);
      const bx = Math.abs(b[i]);
      if (ax > ma) ma = ax;
      if (bx > mb) mb = bx;
    }
    if (ma === 0 || mb === 0) return null;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i += 1) {
      const x = a[i] / ma;
      const y = b[i] / mb;
      dot += x * y;
      na += x * x;
      nb += y * y;
    }
    if (na === 0 || nb === 0) return null;
    const value = dot / Math.sqrt(na * nb);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** 原 hits 的逐条浅拷贝（数组与对象都是新的，原顺序不变）。 */
function copyHits(hits) {
  if (!Array.isArray(hits)) return [];
  const out = [];
  for (const hit of hits) {
    try {
      out.push(hit !== null && typeof hit === 'object' ? { ...hit } : hit);
    } catch {
      out.push(hit);
    }
  }
  return out;
}

/**
 * L1 重排：只动 hits 的顺序。
 * → { results, degraded, reason }；每条结果保留原字段 + vectorScore(number|null) + rerankedBy:'L1'。
 * 失败降级时返回原 hits 的拷贝（原顺序）、degraded:true、reason 一句话；永不抛。
 */
export function rerankL1(input) {
  try {
    if (input === null || typeof input !== 'object') {
      return { results: [], degraded: true, reason: '参数不是对象' };
    }
    const events = input.events;
    const hits = input.hits;
    const query = input.query;
    const embed = input.embed;
    const fallback = (reason) => ({ results: copyHits(hits), degraded: true, reason });
    if (!Array.isArray(events) || !Array.isArray(hits)) {
      return { results: [], degraded: true, reason: 'events 或 hits 不是数组' };
    }
    if (hits.length === 0) return { results: [], degraded: false, reason: null };
    if (typeof embed !== 'function') return fallback('embed 不是函数');

    let queryVec;
    try {
      queryVec = embed(query);
    } catch {
      return fallback('query 的 embed 抛错');
    }
    if (!isVector(queryVec)) return fallback('query 的向量非法');

    // seq → 第一条 body 非空字符串的事件的 body（同一 seq 只认第一条带正文的）。
    const bodyBySeq = new Map();
    for (const event of events) {
      if (event === null || typeof event !== 'object') continue;
      if (typeof event.body !== 'string' || event.body === '') continue;
      if (!bodyBySeq.has(event.seq)) bodyBySeq.set(event.seq, event.body);
    }

    const decorated = [];
    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i];
      const isObject = hit !== null && typeof hit === 'object';
      const body = isObject ? bodyBySeq.get(hit.seq) : undefined;
      let vectorScore = null;
      if (typeof body === 'string') {
        let bodyVec;
        try {
          bodyVec = embed(body);
        } catch {
          return fallback('body 的 embed 抛错');
        }
        if (!isVector(bodyVec)) return fallback('body 的向量非法');
        vectorScore = cosine(queryVec, bodyVec);
      }
      const result = isObject ? { ...hit, vectorScore, rerankedBy: 'L1' } : hit;
      decorated.push({ result, score: vectorScore, index: i });
    }

    // 有分在前（降序）；无分在后；同分/无分都按 hits 原相对顺序（稳定）。
    decorated.sort((x, y) => {
      if (x.score === null && y.score === null) return x.index - y.index;
      if (x.score === null) return 1;
      if (y.score === null) return -1;
      if (y.score !== x.score) return y.score - x.score;
      return x.index - y.index;
    });
    return { results: decorated.map((d) => d.result), degraded: false, reason: null };
  } catch {
    return { results: [], degraded: true, reason: '处理入参时出错' };
  }
}
