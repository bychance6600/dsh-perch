/**
 * 第 2 层 · 只读查询·第二批 A：今天页 + 成长事实。
 * 先过滤再筛日期；未授权 / 坏日期 / 读取失败分开报状态，不拿空清单冒充。
 * 不输出 seq/reason/why/aliases/refs，无分数键；纯函数、永不抛、不改入参、不读时钟。
 */
import { filterVisible, sanitizeItem } from './visibility.js';
import { readOverview, visibleEvents } from './readquery.js';
import { graphView } from './graph.js';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
function isArray(value) { try { return Array.isArray(value); } catch { return false; } }
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function readProp(obj, key) { try { return obj[key]; } catch { return undefined; } }
/** reader 合法 = 普通对象 && viewer ∈ owner/guest && instanceId 非空白字符串。 */
function validReader(reader) {
  if (!isPlainObject(reader)) return false;
  const viewer = readProp(reader, 'viewer'); const instanceId = readProp(reader, 'instanceId');
  return (viewer === 'owner' || viewer === 'guest') && nonEmptyString(instanceId);
}
function readOption(options, key) {
  try { if (options !== null && typeof options === 'object') return options[key]; } catch { /* 坏 options 按缺省 */ }
  return undefined;
}
/** 浅拷贝普通对象自身可枚举字符串键；非普通对象 / 读取抛错 → null。 */
function shallowCopyPlain(item) {
  try {
    if (!isPlainObject(item)) return null;
    const copy = {}; const keys = Object.keys(item);
    for (let i = 0; i < keys.length; i += 1) Object.defineProperty(copy, keys[i], { value: item[keys[i]], enumerable: true, writable: true, configurable: true });
    return copy;
  } catch { return null; }
}

/* dayRange：本地日 00:00 → 次日 00:00 的 UTC ISO（Intl 偏移迭代收敛）。 */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function utcMs(y, mo, d) {
  const dt = new Date(0); dt.setUTCFullYear(y, mo - 1, d); dt.setUTCHours(0, 0, 0, 0); return dt.getTime();
}
function parseDay(date) {
  if (typeof date !== 'string') return null;
  const m = DATE_RE.exec(date); if (m === null) return null;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(utcMs(y, mo, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, mo, d };
}
function zoneFormatter(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.trim() === '') return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', era: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch { return null; }
}
/** 某 UTC 毫秒时刻在该时区的偏移（本地墙钟 - UTC 毫秒）；按秒精度。 */
function offsetAt(fmt, ms) {
  const parts = fmt.formatToParts(new Date(ms)); const v = {};
  for (let i = 0; i < parts.length; i += 1) v[parts[i].type] = parts[i].value;
  // BC 纪元：Intl 的 year 是「公元前 N 年」，天文年 = 1 - N（0000 年 → 1 BC → 0）。
  const yearNum = Number(v.year); const y = v.era === 'BC' ? 1 - yearNum : yearNum;
  const wall = utcMs(y, Number(v.month), Number(v.day)) + (Number(v.hour) * 3600 + Number(v.minute) * 60 + Number(v.second)) * 1000;
  return wall - Math.floor(ms / 1000) * 1000;
}
/** 标称零点 → UTC 毫秒；不收敛（零点被 DST 跳过：两候选震荡）取较大者 = 进入该日的首个有效时刻。 */
function localMidnightUtc(fmt, target) {
  let prev = target; let next = target - offsetAt(fmt, prev);
  for (let i = 0; i < 3 && next !== prev; i += 1) { prev = next; next = target - offsetAt(fmt, prev); }
  return next === prev ? next : (prev > next ? prev : next);
}
/** 本地日 [start, end) 的 UTC ISO；坏日期 / 坏时区 → ok:false 且 date/start/end 为 null。永不抛。 */
export function dayRange(date, timeZone = 'UTC') {
  const failed = { ok: false, date: null, timeZone, start: null, end: null };
  try {
    const day = parseDay(date); if (day === null) return failed;
    const fmt = zoneFormatter(timeZone); if (fmt === null) return failed;
    const nominal = utcMs(day.y, day.mo, day.d);
    const startMs = localMidnightUtc(fmt, nominal); const endMs = localMidnightUtc(fmt, nominal + 86400000);
    if (!(startMs < endMs)) return failed;
    const start = new Date(startMs).toISOString(); const end = new Date(endMs).toISOString();
    if (start.length !== 24 || end.length !== 24) return failed;
    return { ok: true, date, timeZone, start, end };
  } catch { return failed; }
}

/* readToday：先过滤再筛本地日；state 分清 ready / visible-no-speech / no-visible / 失败态。 */
function readTs(event) {
  const ts = readProp(event, 'ts');
  if (typeof ts !== 'string') return undefined;
  const ms = Date.parse(ts);
  return Number.isNaN(ms) ? undefined : { ts, ms };
}
function dayItem(event, ts) {
  const id = readProp(event, 'id'); const type = readProp(event, 'type'); const action = readProp(event, 'action'); const source = readProp(event, 'source');
  return {
    id: nonEmptyString(id) ? id : null, ts,
    type: typeof type === 'string' ? type : null, action: typeof action === 'string' ? action : null,
    source: isPlainObject(source) ? shallowCopyPlain(source) : null,
  };
}
const failToday = (state) => ({ ok: false, state, range: null, items: null, coverage: null });

/** 今天页；coverage：可见事件 ts 全部可解析 → complete，否则 partial。永不抛、不改入参。 */
export function readToday(events, reader, options = {}) {
  try {
    if (!validReader(reader)) return failToday('unauthenticated');
    const date = readOption(options, 'date');
    const tzRaw = readOption(options, 'timeZone'); const timeZone = tzRaw === undefined ? 'UTC' : tzRaw;
    const range = dayRange(date, timeZone); if (!range.ok) return failToday('bad-date');
    const grantsRaw = readOption(options, 'grants'); const grants = grantsRaw === undefined ? [] : grantsRaw;
    const nowRaw = readOption(options, 'now'); const now = nowRaw === undefined ? null : nowRaw;
    if (!isArray(events)) return failToday('read-failed');
    let length = 0;
    try { length = events.length; } catch { return failToday('read-failed'); }
    for (let i = 0; i < length; i += 1) { try { events[i]; } catch { return failToday('read-failed'); } }
    let visible;
    try { visible = filterVisible(reader, events, { grants, now }); } catch { return failToday('read-failed'); }
    if (!isArray(visible)) return failToday('read-failed');
    const startMs = Date.parse(range.start); const endMs = Date.parse(range.end);
    let vlen = 0;
    try { vlen = visible.length; } catch { return failToday('read-failed'); }
    const rows = []; let complete = true;
    for (let i = 0; i < vlen; i += 1) {
      const event = readProp(visible, i); const got = readTs(event);
      if (got === undefined) { complete = false; continue; }
      if (got.ms >= startMs && got.ms < endMs) rows.push({ event, ts: got.ts, ms: got.ms, idx: i });
    }
    rows.sort((a, b) => (a.ms !== b.ms ? (a.ms < b.ms ? -1 : 1) : a.idx - b.idx));
    const items = rows.map((row) => dayItem(row.event, row.ts));
    let state = 'no-visible';
    if (items.length !== 0) state = items.some((item) => item.action === 'say') ? 'ready' : 'visible-no-speech';
    return {
      ok: true, state,
      range: { date: range.date, timeZone: range.timeZone, start: range.start, end: range.end },
      items, coverage: complete ? 'complete' : 'partial',
    };
  } catch { return failToday('read-failed'); }
}

/* readGrowth：可见 overview 的 events/firstTs/lastTs/byAction + self.milestones（经 sanitizeItem）。 */
const failGrowth = () => ({ ok: false, events: null, firstTs: null, lastTs: null, byAction: null, milestones: null });

/** 成长事实；失败 → ok:false 全 null；不造反思数/相识时间/分数等派生名。永不抛、不改入参。 */
export function readGrowth(events, reader, options = {}) {
  try {
    if (!isArray(events)) return failGrowth();
    // B3 offer 隔离：growth-review-offer 只是系统提醒状态，不得进入任何判断计数/统计（events / byAction 等）。
    // 元素读取抛错不外吞，交给外层 catch 走 read-failed（与旧语义一致）。
    const scoped = [];
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      if (isPlainObject(event) && event.type === 'growth-review-offer') continue;
      scoped.push(event);
    }
    const grantsRaw = readOption(options, 'grants'); const grants = grantsRaw === undefined ? [] : grantsRaw;
    const nowRaw = readOption(options, 'now'); const now = nowRaw === undefined ? null : nowRaw;
    const sub = { grants, now };
    const ov = readOverview(scoped, reader, sub);
    if (!isPlainObject(ov) || ov.ok !== true || !isPlainObject(ov.overview)) return failGrowth();
    const overview = ov.overview;
    const visible = visibleEvents(scoped, reader, sub);
    if (!isArray(visible)) return failGrowth();
    let view;
    try { view = graphView(visible); } catch { return failGrowth(); }
    if (!isPlainObject(view) || !isPlainObject(view.self) || !isArray(view.self.milestones)) return failGrowth();
    const visibleIds = [];
    let vlen = 0;
    try { vlen = visible.length; } catch { return failGrowth(); }
    for (let i = 0; i < vlen; i += 1) {
      const event = readProp(visible, i); if (!isPlainObject(event)) continue;
      const id = readProp(event, 'id'); if (nonEmptyString(id)) visibleIds.push(id);
    }
    const rawMarks = view.self.milestones; const milestones = [];
    for (let i = 0; i < rawMarks.length; i += 1) {
      const clean = sanitizeItem(rawMarks[i], visibleIds);
      if (clean !== null) milestones.push(clean);
    }
    const ba = isPlainObject(overview.byAction) ? overview.byAction : {};
    return {
      ok: true, events: overview.events, firstTs: overview.firstTs, lastTs: overview.lastTs,
      byAction: { say: readProp(ba, 'say') ?? 0, see: readProp(ba, 'see') ?? 0, think: readProp(ba, 'think') ?? 0, do: readProp(ba, 'do') ?? 0 },
      milestones,
    };
  } catch { return failGrowth(); }
}
