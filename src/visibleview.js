/**
 * 每轮 L2 呈现的共享「可见视图」辅助（T-105 返工）：
 * - 一张 visible 数组（由 growthindex 的账本视图构建/增量维护）通过 WeakMap 关联到它的派生索引，
 *   供 l2restpresent 的 quoteOf / presentMaterial 等用 O(1) 索引读替代每次全表扫描；
 * - 关联不改变数组本身，数组与元数据都只驻内存、可丢；不同账本/视图各用各的数组，不会串。
 * 纯辅助，不读时钟、不碰 fs、不写盘、永不抛。
 */
import { envelopeOf } from './envelope.js';

const metaByVisible = new WeakMap();

/** 给 visible 数组关联元数据（构建/取到视图时调用；同一数组覆盖写）。永不抛。 */
export function setVisibleMeta(visible, meta) {
  try {
    if (visible !== null && (typeof visible === 'object' || typeof visible === 'function')) metaByVisible.set(visible, meta);
  } catch { /* ignore */ }
}

/** 取 visible 的元数据；没有/读不动 → null。永不抛。 */
export function visibleMetaOf(visible) {
  try { return visible === null || typeof visible !== 'object' ? null : (metaByVisible.get(visible) || null); } catch { return null; }
}

/**
 * 与 l2restpresent.quoteOf 的 envelopeView 同一口径的索引版：返回 envelope.text 原文（不折行），
 * 拿不到 → null。索引需带 `bySeq`（第一个该 seq 且 body 非空的事件）与 `corrections`（superseded/invalidated 事件表）。
 * 语义：envelopeView(visible, {seq}) 的命中事件 = 第一个 seq 相同且 body 非空的事件；isCorrected 由后续（seq 更大）
 * 带 superseded/invalidated 且 refs 指回它的事件决定。这里用 [命中事件, ...它的更正事件] 调同一个 envelopeOf，结果等价。
 * 永不抛。
 */
export function indexedEnvelopeText(index, event) {
  try {
    if (!index || index.bySeq === undefined || !event) return null;
    const seq = event.seq;
    if (typeof seq !== 'number' || !Number.isFinite(seq) || !Number.isInteger(seq)) return null;
    const ev = index.bySeq.get(seq);
    if (ev === undefined) return null;
    const corrections = (index.corrections && index.corrections.get(ev.id)) || [];
    const env = envelopeOf([ev, ...corrections], { seq });
    if (env === null || typeof env !== 'object' || typeof env.text !== 'string' || env.text === '') return null;
    return env.text;
  } catch { return null; }
}
