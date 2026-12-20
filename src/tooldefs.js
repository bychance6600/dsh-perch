/**
 * 第 3 层 · 自有工具 manifest（core-181）：11 个 perch_* 的静态 ToolDefinition 部分。
 * 名字只来自 toolsurface.PERCH_TOOLS（不另存名字数组）；parameters 只做说明，语义校验在执行器。
 * wire/7a：perch_remember 的 kind 增加 13 个 will 事件类型（直观别名+复审时间 review_after）；工具数仍 11。
 */
import { PERCH_TOOLS } from './toolsurface.js';

const STR = { type: 'string' };
const ARR = { type: 'array', items: { type: 'string' } };
const BOOL = { type: 'boolean' };
const INT = { type: 'integer' };
const ENUM = (...v) => ({ type: 'string', enum: v });

const SPEC = {
  perch_remember: ['记下此刻的想法：判断、自述、改口、拒绝或重逢；也记下自己的意愿、兴趣或计划（text/kind/refs/verdict/stance/review_after/hazards）。', {
    text: STR, kind: ENUM(
      'judgment', 'self', 'revise', 'refusal', 'reunion',
      'intention-created', 'intention-updated', 'intention-suspended', 'intention-resumed', 'intention-withdrawn',
      'interest-noted', 'interest-revisited', 'interest-paused', 'interest-ended',
      'plan-proposed', 'plan-step-observed', 'plan-revised', 'plan-abandoned',
    ), refs: ARR, unsure: BOOL,
    verdict: ENUM('refuted', 'refined', 'confirmed'), stance: ENUM('hold', 'adopt', 'doubt', 'reject', 'withdraw'),
    scope: STR, evidence_refs: ARR, counterevidence_refs: ARR, uncertainty: STR, happened_at: STR,
    review_after: STR, hazards: ARR,
  }],
  perch_reflect: ['回头想一想最近的事，想明白了就写下来（text/refs）。', { text: STR, refs: ARR }],
  perch_replay: ['用现在的话重新讲以前的一件事（text/refs）。', { text: STR, refs: ARR }],
  perch_recall: ['翻翻以前的事，找原话和细节（query/limit/kind/since/until）。', {
    query: STR, limit: INT, kind: ENUM('judgment', 'revise', 'refusal', 'reunion', 'see', 'self', 'diary', 'reflect', 'replay'),
    since: STR, until: STR,
  }],
  perch_diary: ['写想写的日记（text/date）。', { text: STR, date: STR }],
  perch_say: ['主动找谁说话；没在聊时对主人说（to=owner）就是留话（text/to/target/channel/refs）。refs 是说过的事的出处（账本里的事件 id）。', {
    text: STR, to: ENUM('owner', 'person', 'group'), target: STR, channel: STR, refs: ARR,
  }],
  perch_read: ['读一段文字：网页、文件或原文（source_type/url/path/text/limit）。', {
    source_type: ENUM('url', 'path', 'text'), url: STR, path: STR, text: STR, limit: INT,
  }],
  perch_watch: ['看一段视频：关键画面和字幕（url/frames/max_minutes/transcript_only）。', {
    url: STR, frames: INT, max_minutes: INT, transcript_only: BOOL,
  }],
  perch_sticker: ['在聊天回复里发一个表情（name）。', { name: STR }],
  perch_hear: ['听一段声音，转成文字（path/url/max_minutes）。', { path: STR, url: STR, max_minutes: INT }],
  perch_look: ['看看网上有什么：逛一圈列表、搜一下，或点开某条看详情和评论（source/what/query/id/limit）。', {
    source: ENUM('bilibili', 'douyin'), what: ENUM('home', 'rank', 'search', 'video', 'comments', 'hot'),
    query: STR, id: STR, limit: INT,
  }],
};

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
};

export const TOOL_DEFINITIONS = Object.freeze(PERCH_TOOLS.map((name) => {
  const [description, properties] = SPEC[name];
  return deepFreeze({ name, description, parameters: { type: 'object', properties, additionalProperties: true } });
}));
