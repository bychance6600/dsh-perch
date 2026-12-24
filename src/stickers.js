/**
 * 第 5 层 · 表情库（core-186）：按内容指纹去重、上限 300、30 天未动淘汰、每张配一句话（≤200 字）、
 * 来源可见范围（public→public 全场；owner→owner 主人导入共享；private:<id>→person:<id> 仅同私聊；group:<id>→group:<id> 仅同群；
 * 无/坏 scope→none 不可用）、按范围挑一张、渠道降级判定。纯函数、零依赖、永不抛、不改入参、不碰 fs、不读时钟（now 传入）。
 */
export const STICKER_LIBRARY_LIMIT = 300;
export const STICKER_IDLE_DAYS = 30;
export const STICKER_CAPTION_MAX = 200;
export const STICKER_VISIBILITY_KINDS = Object.freeze(['public', 'owner', 'person', 'group', 'none']);
export const STICKER_DEGRADE = Object.freeze(['sticker', 'image', 'unsupported']);
const BAD = Object.freeze({ ok: false, why: 'bad-input' });
const BAD_STICKER = Object.freeze({ ok: false, why: 'bad-input', sticker: null });
const isPlain = (v) => { try { if (v === null || typeof v !== 'object') return false; const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const strOrNull = (v) => (typeof v === 'string' && v.length > 0 ? v : null);
const countOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
function validNow(now) {
  try { if (typeof now === 'number') return Number.isFinite(now) ? now : null; if (now instanceof Date) { const t = now.getTime(); return Number.isFinite(t) ? t : null; } } catch { /* 坏 now 视非法 */ }
  return null;
}
function touchTime(s) {
  try { const l = s.lastUsedAt, a = s.addedAt; if (typeof l === 'number' && Number.isFinite(l)) return l; if (typeof a === 'number' && Number.isFinite(a)) return a; } catch { /* 读抛当无时间 */ }
  return null;
}
function mapById(library, id, fn) {
  const out = [];
  let hit = null;
  for (let i = 0; i < library.length; i += 1) {
    let item;
    try { item = library[i]; } catch { item = undefined; }
    if (hit === null && isPlain(item) && item.id === id) { hit = fn(item); out.push(hit); } else out.push(item);
  }
  return { out, hit };
}
/** 来源 scope → 可见范围：public→public；owner→owner（主人导入共享）；private:<id>→person:<id>；group:<id>→group:<id>；其它/缺/坏→none。永不抛。 */
export function visibilityForScope(scope) {
  try {
    if (scope === 'public' || scope === 'owner') return scope;
    if (typeof scope !== 'string') return 'none';
    const m = /^(private|group):(.+)$/.exec(scope);
    if (m === null || m[2].trim() === '') return 'none';
    return (m[1] === 'private' ? 'person:' : 'group:') + m[2];
  } catch { return 'none'; }
}
/** fingerprint → 'st_' + 过滤后的前 16 位字母数字；无字母数字/坏 → null。永不抛。 */
export function stickerKey(fingerprint) {
  try {
    if (typeof fingerprint !== 'string') return null;
    const alnum = fingerprint.replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
    return alnum.length === 0 ? null : `st_${alnum}`;
  } catch { return null; }
}
/** 表情来源（scope/channel）与推导的 visibility；坏输入 null。永不抛。 */
export function stickerSource(sticker) {
  try {
    if (!isPlain(sticker)) return null;
    const scope = strOrNull(sticker.scope);
    return { scope, channel: strOrNull(sticker.channel), visibility: visibilityForScope(scope) };
  } catch { return null; }
}
/** 校验并产出标准条目（新对象，未知字段丢弃）：fingerprint 必填；scope 必填且合法（public/owner/private:<id>/group:<id>）；坏 → bad-input。永不抛。 */
export function normalizeSticker(input, now) {
  try {
    if (!isPlain(input)) return { ...BAD_STICKER };
    const fp = input.fingerprint;
    if (typeof fp !== 'string' || fp.trim().length === 0 || !/[A-Za-z0-9]/.test(fp)) return { ...BAD_STICKER };
    const scope = strOrNull(input.scope);
    if (visibilityForScope(scope) === 'none') return { ...BAD_STICKER };
    return {
      ok: true,
      sticker: {
        id: stickerKey(fp), fingerprint: fp, channel: strOrNull(input.channel), scope,
        visibility: visibilityForScope(scope), mime: strOrNull(input.mime), label: strOrNull(input.label),
        caption: '', addedAt: validNow(now) ?? 0, lastUsedAt: null, usedCount: 0,
      },
    };
  } catch { return { ...BAD_STICKER }; }
}
/** 淘汰：先 idleDays 天未动（默认 30，now - (lastUsedAt ?? addedAt) >= idleDays*DAY），再超 limit（默认 300）淘汰最久未动（并列靠前先淘汰）；返回 {library, evicted}
 * （evicted 为被淘汰条目，新数组，不改入参）；坏 library → 空库；坏条目丢弃（返回库只含合法 plain 条目）；now 非法 → 只去坏条目 + 上限裁剪，不做闲置判定。永不抛。 */
export function evictStickers(library, now, options) {
  try {
    if (!Array.isArray(library)) return { library: [], evicted: [] };
    const o = options && typeof options === 'object' ? options : {};
    const limit = Number.isInteger(o.limit) && o.limit >= 1 ? o.limit : STICKER_LIBRARY_LIMIT;
    const idleDays = typeof o.idleDays === 'number' && Number.isFinite(o.idleDays) && o.idleDays >= 0 ? o.idleDays : STICKER_IDLE_DAYS;
    const idleMs = idleDays * 24 * 60 * 60 * 1000;
    const at = validNow(now);
    const items = [], entries = [];
    for (let i = 0; i < library.length; i += 1) {
      let item;
      try { item = library[i]; } catch { item = undefined; }
      if (!isPlain(item)) continue;
      items.push(item);
      entries.push({ i: items.length - 1, t: touchTime(item) });
    }
    const drop = new Set();
    if (at !== null) for (const e of entries) if (e.t !== null && at - e.t >= idleMs) drop.add(e.i);
    const alive = entries.filter((e) => !drop.has(e.i));
    if (alive.length > limit) {
      const ordered = alive.sort((a, b) => (a.t ?? 0) - (b.t ?? 0) || a.i - b.i);
      for (const e of ordered.slice(0, alive.length - limit)) drop.add(e.i);
    }
    const kept = [], evicted = [];
    items.forEach((item, i) => (drop.has(i) ? evicted : kept).push(item));
    return { library: kept, evicted };
  } catch { return { library: [], evicted: [] }; }
}
/** 收集：同 fingerprint 已存在 → deduped 不新建；新 → 加入后立即淘汰；有淘汰 status='replaced'，否则 'added'；坏条目丢弃；now 非法 → bad-input 不新增。永不抛。 */
export function collectSticker(library, input, now, options) {
  try {
    if (!Array.isArray(library)) return { ...BAD };
    if (validNow(now) === null) return { ...BAD };
    const made = normalizeSticker(input, now);
    if (!made.ok) return { ...BAD };
    const copy = [];
    for (let i = 0; i < library.length; i += 1) {
      let item;
      try { item = library[i]; } catch { item = undefined; }
      if (isPlain(item)) copy.push(item);
    }
    for (const item of copy) {
      try {
        if (item.fingerprint === made.sticker.fingerprint) {
          return { ok: true, library: copy, status: 'deduped', sticker: item };
        }
      } catch { /* 坏条目跳过 */ }
    }
    const ev = evictStickers(copy.concat([made.sticker]), now, options);
    return { ok: true, library: ev.library, status: ev.evicted.length > 0 ? 'replaced' : 'added', sticker: made.sticker, evicted: ev.evicted };
  } catch { return { ...BAD }; }
}
/** 使用：now 非法 → bad-input；找到 → 新条目 lastUsedAt=now、usedCount+1，返回 {ok, library, sticker}；找不到 not-found。永不抛。 */
export function useSticker(library, id, now) {
  try {
    const at = validNow(now);
    if (at === null || !Array.isArray(library) || typeof id !== 'string' || id.length === 0) return { ...BAD };
    const { out, hit } = mapById(library, id, (item) => ({ ...item, lastUsedAt: at, usedCount: countOf(item.usedCount) + 1 }));
    if (hit === null) return { ok: false, why: 'not-found' };
    return { ok: true, library: out, sticker: hit };
  } catch { return { ...BAD }; }
}
/** 配一句话：≤200 码点；超长 too-long；空串清除 caption；返回新 library。永不抛。 */
export function captionSticker(library, id, text) {
  try {
    if (!Array.isArray(library) || typeof id !== 'string' || id.length === 0 || typeof text !== 'string') return { ...BAD };
    if (Array.from(text).length > STICKER_CAPTION_MAX) return { ok: false, why: 'too-long' };
    const { out, hit } = mapById(library, id, (item) => ({ ...item, caption: text }));
    if (hit === null) return { ok: false, why: 'not-found' };
    return { ok: true, library: out, sticker: hit };
  } catch { return { ...BAD }; }
}
/** 合法目标 scope：owner / private:<非空白 id> / group:<非空白 id>。永不抛。 */
function legalTarget(s) {
  if (s === 'owner') return true;
  if (typeof s !== 'string') return false;
  const m = /^(private|group):(.+)$/.exec(s);
  return m !== null && m[2].trim() !== '';
}
/** 当前 targetScope 能不能发/挑：一律按 sticker.scope 现推可见性（不信任存储的 visibility 字段）：public/owner 任意合法 targetScope；person:<id> 仅 private:<id>；group:<id> 仅 group:<id>；无/未知 scope → false。永不抛。 */
export function stickerUsable(sticker, targetScope) {
  try {
    if (!isPlain(sticker) || !legalTarget(targetScope)) return false;
    const v = visibilityForScope(typeof sticker.scope === 'string' ? sticker.scope : null);
    if (v === 'public' || v === 'owner') return true;
    const m = /^(person|group):(.+)$/.exec(v);
    if (m === null) return false;
    return m[1] === 'person' ? targetScope === `private:${m[2]}` : targetScope === `group:${m[2]}`;
  } catch { return false; }
}
/** 挑一张：只在 usable 里；query 按 caption/label 包含（忽略大小写）；lastUsedAt 最旧（null 视 0）优先、并列保序靠前。
 * 返回 {ok:true, sticker:{id, caption, visibility, path?}} 或 {ok:true, sticker:null}；坏入参 bad-input。永不抛。 */
export function pickSticker(library, opts, now) {
  try {
    if (!Array.isArray(library) || !isPlain(opts)) return { ...BAD };
    const targetScope = opts.targetScope;
    if (typeof targetScope !== 'string' || targetScope.length === 0) return { ...BAD };
    const rawQuery = opts.query;
    if (rawQuery !== undefined && rawQuery !== null && typeof rawQuery !== 'string') return { ...BAD };
    const q = rawQuery ? rawQuery.toLowerCase() : null;
    let best = null, bestT = Infinity;
    for (let i = 0; i < library.length; i += 1) {
      let item;
      try { item = library[i]; } catch { continue; }
      if (!stickerUsable(item, targetScope)) continue;
      if (q !== null) {
        const hay = `${typeof item.caption === 'string' ? item.caption : ''}\n${typeof item.label === 'string' ? item.label : ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const l = item.lastUsedAt;
      const t = typeof l === 'number' && Number.isFinite(l) ? l : 0;
      if (best === null || t < bestT) { best = item; bestT = t; }
    }
    if (best === null) return { ok: true, sticker: null };
    const picked = { id: best.id, caption: typeof best.caption === 'string' ? best.caption : '', visibility: visibilityForScope(typeof best.scope === 'string' ? best.scope : null) };
    if (strOrNull(best.path) !== null) picked.path = best.path;
    return { ok: true, sticker: picked };
  } catch { return { ...BAD }; }
}
/** 渠道降级：sticker → 'sticker'；仅 image → 'image'；都不支持/未声明/坏 → 'unsupported'。
 * 能力兼容 {send:[...]} 与旧 {sticker:boolean,image:boolean}：给了 send 数组就以数组为准（sticker:boolean 只作“支持表情”开关/旧形态），
 * 没有 send 数组才回落到旧布尔字段。sticker 参数只校验不参与判定。永不抛。 */
export function stickerUseVerdict(sticker, capabilities) {
  try {
    if (!isPlain(capabilities)) return 'unsupported';
    const list = Array.isArray(capabilities.send) ? capabilities.send : null;
    const has = (name) => {
      try {
        if (list !== null) return list.includes(name);
        return capabilities[name] === true;
      } catch { return false; }
    };
    if (has('sticker')) return 'sticker';
    if (has('image')) return 'image';
    return 'unsupported';
  } catch { return 'unsupported'; }
}
