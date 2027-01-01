/**
 * 第 2 层 · 她是谁算法①：自我陈述清单 + 边界 + 里程碑（只有清单，不出分）。
 * 纯派生逻辑已抽到 selfview.js；此文件保留原有导出 API，并保留 selfPageFull（动态 import inheritedview.js）。
 */
export { SELF_TAG, UNSURE_TAG, selfStatements, boundaries, milestones, selfPage } from './selfview.js';
export async function selfPageFull(input = {}) {
  const { buildHerStoryView } = await import('./inheritedview.js');
  return buildHerStoryView(input);
}
