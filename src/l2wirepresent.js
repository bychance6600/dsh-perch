/**
 * 第 2 层 · 挂账模块接线（wire/7a）的只读呈现适配：will。
 * - 只读派生：不改入参、不写账本、不触模型、不出分；坏输入一律 ''。
 * - 每个 present* 只吃已经按可信 reader 过滤过的 visible 事件；没有数据就回 ''，不造数据。
 * - 与 l2restpresent.L2_REST_SECTIONS 分开列（不改那 6 节的既有清单、名字、order）；
 *   由 plugin/index.js 的 presentL2RestPrompt / registerL2RestPrompt 一并注册成 dynamic context。
 */
import { willState, openWills } from './will.js';

const LINE_MAX = 100;
const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  try { const p = Object.getPrototypeOf(value); return p === Object.prototype || p === null; } catch { return false; }
};
/** 单行化 + 截断：正文里的换行折成空格，避免拆开列表/伪造标题；与 l2restpresent.clip 同口径。 */
const clip = (text, max = LINE_MAX) => {
  const flat = String(text).replace(/\r\n|\r|\n/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const WILL_KIND_LABEL = Object.freeze({ intention: '意愿', interest: '兴趣', plan: '计划' });
const WILL_STATUS_LABEL = Object.freeze({
  open: '还愿意', suspended: '先搁着', proposed: '打算着', active: '在做了', 'pending-reconfirm': '到期了，待重新确认',
});
const WILL_MAX_ITEMS = 12;

/**
 * will.willState → 「我还放在心上的意愿、兴趣和计划」：只列未结束的条目（含到期 pending-reconfirm）；
 * 正文取创建事件 body（经单行化截断）；options.now 合法时按 now 判计划逾期（不读时钟）。
 */
export function presentWill(visible, options = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const now = isPlainObject(options) && options.now !== undefined ? options.now : null;
    const state = willState(visible, now === null ? {} : { now });
    const items = openWills(state);
    if (!Array.isArray(items) || items.length === 0) return '';
    const byId = new Map();
    for (const event of visible) {
      if (isPlainObject(event) && typeof event.id === 'string' && !byId.has(event.id)) byId.set(event.id, event);
    }
    const lines = [];
    for (const item of items.slice(-WILL_MAX_ITEMS)) {
      const source = byId.get(item.id);
      if (!source || typeof source.body !== 'string') continue;
      const text = source.body.replace(/\r\n|\r|\n/g, ' ').trim();
      if (text === '') continue;
      const kindLabel = Object.prototype.hasOwnProperty.call(WILL_KIND_LABEL, item.kind) ? WILL_KIND_LABEL[item.kind] : item.kind;
      const statusLabel = Object.prototype.hasOwnProperty.call(WILL_STATUS_LABEL, item.status) ? WILL_STATUS_LABEL[item.status] : item.status;
      lines.push(`- ${kindLabel}·${statusLabel}：「${clip(text)}」（${dateOf(source.ts)}，${item.id}）`);
    }
    if (lines.length === 0) return '';
    return ['## 我还放在心上的意愿、兴趣和计划', ...lines].join('\n');
  } catch { return ''; }
}

/** 真正接进运行时（plugin/index.js registerL2RestPrompt）的挂账接线 dynamic context：一节一模块，只读派生。 */
export const L2_WIRE_SECTIONS = Object.freeze([
  Object.freeze({ id: 'will', name: 'perch:will', order: 126, present: presentWill }),
]);
