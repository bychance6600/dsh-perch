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
  perch_remember: ['主人教你的道理、定下的规矩、跟你约好的事，或者你自己想明白、认同的重要判断，当场用这个写下来，别只回一句记住了就过去；光在对话里说一声，账本里不留痕迹。记下此刻的想法：判断（可带 stance/refs/contradicts）、自述（必须带非空 refs）、改口（必须带非空 refs）、拒绝或重逢；对某人的印象（kind=impression 带 about（填你看到的称呼或人物 id）和非空 refs，改印象用 kind=revise 指回旧印象）；承诺/问题（kind=promise/question）及了结（promise-fulfilled/promise-dropped/question-answered/question-dropped，带 refs）；和某人的关系线索（kind=relation 带 about（称呼或人物 id）与 scope/permit/survived 至少一项）；里程碑（kind=milestone）；回应主人给的名字/爱称（kind=name-accept/name-reject/name-change，refs 指回主人命名或叫法那条）；也记下自己的意愿、兴趣或计划（review_after 仅 plan-proposed）。对人有了新印象（kind=impression）、关系里有新变化（kind=relation），或心里冒出想做的事、兴趣和打算，也主动记下来别等被问。答应过的做完了、问过的问题想明白了，用 promise-fulfilled / question-answered / question-dropped 指回原条目收尾，别让旧事一直挂着。成长闭环：照着某个判断做了什么用 kind=action-observed（refs 指那条 judgment 的 id），后来结果或反馈用 kind=outcome-observed（refs 指判断或它的 action-observed）。judgment 可带 evidence_refs（支持这条判断的账本事件 id）和 counterevidence_refs（反证的账本事件 id），也可写 uncertainty 记下有多不确定。要改一条判断用 kind=revise 并给 verdict——confirmed 表示回头看过仍成立、refined 表示修正说法、refuted 表示推翻它——refs 指回被改的那条 judgment（旧的 revision / judgment-revised 仍可读，新写用 revise + verdict）。判断只能由你本人这样落账，系统不会替你写判断、也不会替你下 confirmed / refined / refuted 的结论。', {
    text: STR, kind: ENUM(
      'judgment', 'self', 'revise', 'refusal', 'reunion',
      'impression', 'promise', 'question', 'relation', 'milestone',
      'promise-fulfilled', 'promise-dropped', 'question-answered', 'question-dropped',
      'name-accept', 'name-reject', 'name-change',
      'intention-created', 'intention-updated', 'intention-suspended', 'intention-resumed', 'intention-withdrawn',
      'interest-noted', 'interest-revisited', 'interest-paused', 'interest-ended',
      'plan-proposed', 'plan-step-observed', 'plan-revised', 'plan-abandoned',
      'action-observed', 'outcome-observed', 'revision', 'judgment-revised',
    ), refs: ARR, unsure: BOOL,
    verdict: ENUM('refuted', 'refined', 'confirmed'), stance: ENUM('hold', 'adopt', 'doubt', 'reject', 'withdraw'),
    scope: STR, about: STR, permit: STR, survived: STR, contradicts: BOOL,
    evidence_refs: ARR, counterevidence_refs: ARR, uncertainty: STR, happened_at: STR,
    review_after: STR, hazards: ARR,
  }],
  perch_reflect: ['回头想一想最近的事，想明白了就写下来（text/refs）。', { text: STR, refs: ARR }],
  perch_replay: ['用现在的话重新讲以前的一件事（text/refs）。', { text: STR, refs: ARR }],
  perch_recall: ['翻翻以前的事，找原话和细节（query/limit/kind/since/until）；kind=impression 看你对某人的印象（query 可留空，也可填称呼或关键词）；kind=names 看自己现在的名字/爱称和主人叫过的证据；查旧版整理的旧看法必须用 kind=legacy（不是 kind=judgment；kind=judgment 只查新账里的判断且要 query）；kind=legacy 可加 category（如 category=judgment）并用 offset 分页（从 0 起，返回 total/nextOffset，nextOffset 为 null 表示翻完），每条带出处编号；旧判断按原时间从早到晚排，条目带旧版判断时间和旧版曾取代的原话；认不认、怎么改由你自己用 perch_remember 写 judgment，refs 填该条出处编号。kind=review 看她自己的经验与关系回看（只读，不写账、不占定时提示）。只有主人会话能看，只读。', {
    query: STR, limit: INT, kind: ENUM('judgment', 'revise', 'refusal', 'reunion', 'see', 'self', 'diary', 'reflect', 'replay', 'names', 'legacy', 'impression', 'review'),
    since: STR, until: STR, offset: INT, category: ENUM('judgment', 'impression', 'note', 'boundary', 'self', 'initial', 'identity', 'name'),
  }],
  perch_diary: ['写想写的日记（text/date）。', { text: STR, date: STR }],
  perch_say: ['主动找谁说话；没在聊天时对主人说（to=owner）会经 QQ 发给主人，QQ 没连上时留话（text/to/target/channel/refs）。refs 是说过的事的出处（账本里的事件 id）。', {
    text: STR, to: ENUM('owner', 'person', 'group'), target: STR, channel: STR, refs: ARR,
  }],
  perch_read: ['读一段文字：网页、文件或原文（source_type/url/path/text/limit）。', {
    source_type: ENUM('url', 'path', 'text'), url: STR, path: STR, text: STR, limit: INT,
  }],
  perch_watch: ['看视频（url 或 path 二选一）。默认先粗看：按视频长短自动抽少量关键画面拼成带格号/时间码的故事板，同时读公开字幕或语音转写；没看清的段落可以再调一次，用 from/to（秒数或 mm:ss，如 30 或 "00:30"）只细看那一段，时间码仍标整条视频里的时间，细看不再重复转写声音。url 支持 B 站、抖音和公网直链；path 直接看本机视频文件（桌面等路径，也认 file://）。frames 可选 1–12 控制格数（粗看默认按长短 4–8 格，细看默认 8 格）；max_minutes 1–30；transcript_only=true 只听不看（不能配 from/to）。', {
    url: STR, path: STR, from: { type: ['number', 'string'] }, to: { type: ['number', 'string'] }, frames: INT, max_minutes: INT, transcript_only: BOOL,
  }],
  perch_sticker: ['表情包归你自己管，发到哪都不按来源或群限制。name 可填表情名或 id；不传就从库里挑一张发；不要手写文件路径。collect=true 把当前 QQ 消息里刚收到的图片收进表情库（可带 label 命名，不发送）；remove=true 从表情库删掉 name 指定的那张（不发送）。', { name: STR, collect: BOOL, label: STR, remove: BOOL }],
  perch_hear: ['听一段声音，转成文字（path/url/max_minutes）。', { path: STR, url: STR, max_minutes: INT }],
  perch_look: ['看看网上有什么：逛一圈列表、搜一下，或点开某条看详情和评论（source/what/query/id/limit）。bilibili 支持 home/rank/search/video/comments（hot 等同 rank）；douyin 支持 home/search/video/comments/hot。', {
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
