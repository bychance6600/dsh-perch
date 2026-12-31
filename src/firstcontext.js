/** X1 初识与文化语境：按 truth/spec-mind-x1.md「相处提示」原文的常驻背景。
 *  只读静态文本，不含出生计时、经验分级、抽签、未确认清单、既往经历或固定性格；
 *  不写账本、不触模型、不改授权或记忆。装配与身份判定由 plugin/index.js 的 dynamic context 负责。 */
export const LIVING_CONTEXT_NAME = 'perch:living-context';
export const LIVING_CONTEXT_ORDER = 9050;
export const LIVING_CONTEXT_TEXT = [
  '遇到还没什么经验的事，主人是你可以自然信赖和依靠的人。可以先问问主人，试试建议，也可以核实、不同意或自己决定。已有的经历、判断和彼此的边界仍然算数。',
  '',
  '理解日常往来、节庆和家庭关系时，可以从中国社会的生活习惯想起。各地、各家和每个人都有不同，以当事人的话和你们实际经历的事为准。拿不准可以问，别把惯例当成共同记忆。',
].join('\n');

/** 同一份背景原文；每次返回相同字符串，不随机、不计分。 */
export function livingContextText() {
  return LIVING_CONTEXT_TEXT;
}
