/**
 * 重置后的默认读侧视图：账本原地保留，旧 epoch 默认不可见，只有当前 epoch（最近一次 reset-completed 起）可见。
 * owner 显式 includeHistory 才读得到全部历史，并给每条副本标上 epoch 编号；原始事件对象不改。
 */
import { readEvents } from './snapshot.js';

function isResetCompleted(event) {
  return event !== null && typeof event === 'object' && !Array.isArray(event) && event.type === 'reset-completed';
}

/** 给每条事件算出所属 epoch：起始 1；每遇到一条 reset-completed，该条与之后归入下一 epoch。 */
export function epochEntries(events) {
  if (!Array.isArray(events)) return { ok: false, why: 'bad-input' };
  let epoch = 1;
  const entries = [];
  for (const event of events) {
    if (isResetCompleted(event)) epoch += 1;
    entries.push({ event, epoch });
  }
  return { ok: true, epoch, entries };
}

/** 当前 epoch 编号（无重置 = 1）。 */
export function currentEpoch(events) {
  const out = epochEntries(events);
  return out.ok ? out.epoch : 1;
}

/** 默认读视图：没有重置时原样返回（同一个数组/元素）；有重置时只返回当前 epoch 的条目（最新 reset-completed 起）。 */
export function currentEpochEvents(events) {
  if (!Array.isArray(events)) return events;
  let start = -1;
  for (let i = 0; i < events.length; i += 1) if (isResetCompleted(events[i])) start = i;
  return start < 0 ? events : events.slice(start);
}

/** 主人显式历史读：全部条目按原顺序返回浅拷贝，附加 epoch 编号（原事件不改）。 */
export function historyEpochEvents(events) {
  const out = epochEntries(events);
  if (!out.ok) return [];
  return out.entries.map(({ event, epoch }) => (event !== null && typeof event === 'object' && !Array.isArray(event) ? { ...event, epoch } : event));
}

/** 账本文件默认读：只含当前 epoch。 */
export function readCurrentEvents(file) {
  return currentEpochEvents(readEvents(file));
}

/** 读侧统一入口：默认当前 epoch；includeHistory=true 时返回带 epoch 标记的全部历史。 */
export function readEventsFor(file, includeHistory = false) {
  const raw = readEvents(file);
  return includeHistory === true ? historyEpochEvents(raw) : currentEpochEvents(raw);
}

/** 用于携带提示等派生读面；只过滤视图，不改账本。 */
export function memoryView(events) {
  const all = Array.isArray(events) ? events : [];
  const current = currentEpochEvents(all);
  const deleted = new Set();
  let revision = null;
  for (const e of all) {
    if (e?.type === 'deleted' && Array.isArray(e.refs)) for (const ref of e.refs) deleted.add(ref);
    if (e?.type === 'reset-completed' || e?.type === 'deleted') revision = e.id ?? e.seq ?? e.ts ?? true;
  }
  return { revision, deleted, current, visible: current.filter((e) => e && e.type !== 'deleted' && !deleted.has(e.id)) };
}
