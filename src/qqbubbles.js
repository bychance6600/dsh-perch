/** QQ 文字气泡拆分：只按空行（连续两个及以上换行，允许空白行）拆成多条；段落里的单个换行原样保留。
 * 纯文字才拆；带图片的消息由调用方保持单条。默认每条之间停 800ms。 */
export const QQ_BUBBLE_DELAY_MS = 800;
const BLANK_LINE = /\n(?:[ \t]*\n)+/;

/** 返回气泡数组；无法拆成多条时返回 [text]（保留原文不做裁剪）；全空白返回 []。 */
export function splitQqBubbles(text) {
  if (typeof text !== 'string' || text.trim() === '') return [];
  const normalized = text.replace(/\r\n?/g, '\n');
  const parts = normalized.split(BLANK_LINE).map((part) => part.trim()).filter((part) => part !== '');
  if (parts.length <= 1) return [text];
  return parts;
}
