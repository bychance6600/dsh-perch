import { continueEntry } from '../src/continueentry.js';
import { readEvents } from '../src/snapshot.js';
import { readEvents as readEventsCached, clearReadEventsFileCache } from '../src/ledgerread.js';
import { currentEpochEvents, historyEpochEvents } from '../src/epochview.js';
import { readToday } from '../src/dayread.js';
import { readBodies } from '../src/readbodies.js';
import { readDiaries, DIARY_READ_MAX_LIMIT } from '../src/diaryread.js';
import { readOverview, readOverviewSearch, readRevisions, readSources, readMemoryStatus } from '../src/readquery.js';
import { readCatalog, resolveCatalogRef } from '../src/catalogmap.js';
import { readGraphDisplay } from '../src/graphdisplay.js';
import path from 'node:path';
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync, renameSync, unlinkSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { ALLOWED_HOST_TOOLS, PERCH_TOOLS, DEFAULT_CAPABILITIES, visibleHostTools, ownToolVerdict, sanitizeExtraHostTools } from '../src/toolsurface.js';
import { TOOL_DEFINITIONS } from '../src/tooldefs.js';
import { perchRemember, perchReflect, perchReplay, perchRecall, perchDiary } from '../src/toolnotes.js';
import { perchSay, perchSticker, guardOutgoingText, reportOutboundAudit } from '../src/toolsay.js';
import { advanceOutgoing, audienceKeyOf, isCrossAudienceExempt, outboundPoolOf, targetOfAudience } from '../src/outboundwire.js';
import { perchRead, perchWatch, perchHear } from '../src/toolread.js';
import { perchLook } from '../src/toollook.js';
import { hostSeeRecord } from '../src/hostsee.js';
import { writeGrowthReviewOffer } from '../src/capture.js';
import { growthReviewStats } from '../src/growthreview.js';
import { integrationStats } from '../src/integration.js';
import { dshMessageOf, recordDshMessage } from '../src/dshcapture.js';
import { createOneBotClient } from '../src/qqclient.js';
import { ingestInbound } from '../src/inboundflow.js';
import { createQqWaker, QQ_BUBBLE_MERGE_MS } from '../src/qqwake.js';
import { qqImageUrlsOf, prepareQqImageBlocks, sniffImageMediaType } from '../src/qqimages.js';
import { prepareOutboundImages } from '../src/qqoutimages.js';
import { splitQqBubbles, QQ_BUBBLE_DELAY_MS } from '../src/qqbubbles.js';
import { mentionSegments } from '../src/qqmentions.js';
import { QQ_CAPABILITIES } from '../src/qqadapter.js';
import { scanHotEntities } from '../src/hot.js';
import { PARTICIPATION_LEVELS } from '../src/groupgate.js';
import { groupCards } from '../src/groupstate.js';
import { openLedger, setLifecycleWriteFence } from '../src/ledger.js';
import { validateEvent } from '../src/event.js';
import { createToolRuntime } from '../src/toolruntime.js';
import { interruptedClaims, schedulePolicyFromSettings } from '../src/schedulehost.js';
import { buildWakeContextInput, buildSituationText, buildWorldSituation } from '../src/wakecontext.js';
import { createWakeRuntime, createFallbackUserMessage, deliverOwnTurnMessage, TICK_INTERVAL_MS } from '../src/wakeruntime.js';
import { buildOwnTurnContent } from '../src/ownturn.js';
import { buildLookEvents, ingestLookSeen } from '../src/lookintake.js';
import { filterRoamItems, normalizeItem, dedupeSeen, windowAllowsAt, LOOK_SEEN_MAX } from '../src/sourcepolicy.js';
import { speechOutcomeOfDelivery } from '../src/adaptercontract.js';
import { readerForRequest, toolScopesForConversation } from '../src/hostaccess.js';
import { getSettingsSchema, readSettings } from '../src/settingsschema.js';
import { readSettingsStore, writeSettingsStore, settingsFile } from '../src/settingsstore.js';
import { loadSecretKey, ensureSecretKey, readSecretField, writeSecretField } from '../src/secretstore.js';
import { backupRoll } from '../src/ledgerstore.js';
import { previewMigration, applyMigration, rollbackMigration } from '../src/migrator.js';
import { legacyViewFile as legacyViewFileOf, readLegacyViewFile } from '../src/legacyview.js';
import { legacyReviewProgress, createLegacyReviewRunner, legacyReviewReasonText } from '../src/legacyreview.js';
import { readOwnerNotes, markNoteRead, listReadNoteIds, notesReadFile } from '../src/ownernotes.js';
import { readOwnerDm, filtersForAudit } from '../src/ownerdm.js';
import { appendOwnerReadAudit, readOwnerReadAudit, deleteOwnerReadAudit, viewRecordsFile } from '../src/readaudit.js';
import { readHealth, restartChannel, readRestartStatus, readHelpSteps } from '../src/maintenance.js';
import { aboutInfo, buildDiagnosticPreview, exportDiagnosticBundle, issueNewUrl } from '../src/aboutfeedback.js';
import { createLoginManager } from '../src/loginmanager.js';
import { redactUrl } from '../src/sourcecollect.js';
import { createBiliRequest, createDouyinRequest } from '../src/logintransport.js';
import { renderSVG as renderQrSvg } from '../src/vendor/uqr.mjs';
import { assetsStatus, speechAssetAction, listStickers, importSticker, deleteSticker, STICKER_RULES } from '../src/settingsapi.js';
import { loadStickerLibrary, markStickerUsed, removeSticker, saveSticker, pruneStickerLibrary, rebuildStickerLibrary, STICKER_BYTES_MAX } from '../src/stickerstore.js';
import { checkHostCompatibility, hostCompatReport } from '../src/hostcompat.js';
import { buildIdentityDoc } from '../src/capabilities.js';
import { formatTimeLine } from '../src/timenow.js';
import { LIVING_CONTEXT_NAME, LIVING_CONTEXT_ORDER, LIVING_CONTEXT_TEXT, livingContextText } from '../src/firstcontext.js';
import { createRoomStore } from '../src/roomtx.js';
import { contactRecordsOf, canContact } from '../src/contactgate.js';
import { createRotationRuntime } from '../src/rotationruntime.js';
import { rotationInputsFromRoot } from '../src/roomwire.js';
import { pairDeliveries, claimDelivery, finishDelivery } from '../src/deliverysemantics.js';
import { registerContinuityPrompt, markContinuityConsumed } from '../src/rotationprompt.js';
import { ownerIdsOf, primaryOwnerIdOf } from '../src/ownerids.js';
import { createLateRoomBridge, isDirectRoomOwner } from '../src/roomlate.js';
import { herRootOf, herWorkspaceDir, herActiveBinding, ensureHerHome, HER_SCOPE } from '../src/herhome.js';
import { affectPresentation, presentLine, deletionClosure } from '../src/affectpresent.js';
import { replyFrame, HONEST_PREFIXES, LOW_CONFIDENCE_MAX, UNOPENED_HINT } from '../src/perceptionhonesty.js';
// 运行治理接线（wire-gov）：只写自己的进程标记/日志/账本旁证锚点，只读报告自检与日志策略；不改路由/ACL/账本口径。
import { markRunning, reportUnclean, markCleanExit } from '../src/lifecycle.js';
import { createLifecycleManager } from '../src/lifecyclemanager.js';
import { createLogger, LOG_ACTUALS, readDiagnosticLogTail } from '../src/log.js';
import { runSelfCheck } from '../src/selfcheck.js';
import { resolveLogPolicy } from '../src/logpolicy.js';
import { verifyLedger, writeAnchor } from '../src/anchor.js';
import { describeFfmpegAsset } from '../src/perceiveexec.js';
import { resolveFfmpeg } from '../src/executor.js';
import { PerchError } from '../src/errors.js';
import { L2_REST_SECTIONS } from '../src/l2restpresent.js';
import { L2_WIRE_SECTIONS } from '../src/l2wirepresent.js';
import { queryPeriodFromConfig } from '../src/queryperiod.js';
import { worldSettingsOf, dayAtOffset, worldDataRootOf } from '../src/worldsettings.js';
import { createWorldAutoCollector } from '../src/worldauto.js';
import { createWorldLook } from '../src/worldlook.js';
import { createWorldHear, createWorldPull } from '../src/worldmedia.js';
import { createDouyinCollector, createDouyinMediaResolver } from '../src/worlddouyin.js';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { pathsFor, provisionHome } from '../src/home.js';
export { runQueryPeriod, queryPeriodFromConfig } from '../src/queryperiod.js';
export { loadVectorAsset } from '../src/vectorasset.js';
// B1：恢复预检也从发布包根入口导出（与 src/recoverycheck.js 同一实现；离线只读、显式路径、不自动切换）。
export { preflightRecovery } from '../src/recoverycheck.js';
import { AFFECT_TYPES } from '../src/affect.js';
import { growthViewOf, presentIndexedGrowthSection, clearGrowthIndexCache, readLedgerJsonlRange } from '../src/growthindex.js';
import { setVisibleMeta } from '../src/visibleview.js';
import { cachedSectionOutput } from '../src/l2outputcache.js';

/** 插件包根目录：随包 ffmpeg 在 <PLUGIN_ROOT>/bin/<platform>-<arch>/ffmpeg(.exe)。 */
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// core-229：挂载期 bootstrap 要用 workspaceRegistry/sessionController，必须声明依赖让 cordis 等到服务就绪再 apply
// （真机 rc.4 实测：不写进 inject 时 apply 瞬间 ctx.get 两者皆 undefined，ensureHerHome 以 no-workspace-registry 静默降级）。
export const inject = ['webServer', 'tools', 'systemPrompt', 'workspaceRegistry', 'sessionController'];

/** 身份文档（常驻）走宿主系统提示词段（core-223）：宿主组装 prompt 时纳入，不进对话历史。 */
export const IDENTITY_SECTION_NAME = 'perch:identity';
export const IDENTITY_SECTION_ORDER = 100;
/** core-226/229：时间只是环境信息（不写账本、不是经历）。core-229 起从 systemPrompt 缓存段挪到 dynamic context
 *  （消息侧每 step 可刷新的 runtime context 快照），不进缓存前缀。 */
export const TIME_CONTEXT_NAME = 'perch:time';
export const TIME_CONTEXT_ORDER = 9000;
/** 旧名兼容别名：自 core-229 起指向 dynamic context 的 name/order，不再注册成 systemPrompt section。 */
export const TIME_SECTION_NAME = TIME_CONTEXT_NAME;
export const TIME_SECTION_ORDER = TIME_CONTEXT_ORDER;

/** 住处事实：只有能过 identityProblems 的自然语句才进文档（不写路径/数字/字段名/禁令）。 */
const IDENTITY_PLACE_FACT = '我住在一台常开的电脑里。';
/** 当前会话事实：只由已有环境来源 config.conversation / config.activeConversation 映射，不另设人格入口。 */
const CONVERSATION_FACTS = Object.freeze({
  owner: '眼下在这里跟我说话的，是主人。',
  person: '眼下在这里跟我说话的，是一个人。',
  group: '眼下是在一个群里说话。',
});

function conversationKindOf(config) {
  try {
    const c = config && typeof config === 'object' ? config : {};
    const conv = c.conversation;
    if (conv && typeof conv === 'object' && Object.prototype.hasOwnProperty.call(CONVERSATION_FACTS, conv.kind)) return conv.kind;
    const aud = c.activeConversation && typeof c.activeConversation === 'object' ? c.activeConversation.audience : null;
    if (aud && typeof aud === 'object' && Object.prototype.hasOwnProperty.call(CONVERSATION_FACTS, aud.kind)) return aud.kind;
  } catch { /* 读不到按无会话事实处理 */ }
  return null;
}

/** 现有环境事实：住处 + 当前会话（owner/person/group），同句不重复堆叠。 */
export function identityFacts(config = {}) {
  const facts = [IDENTITY_PLACE_FACT];
  const kind = conversationKindOf(config);
  if (kind !== null) facts.push(CONVERSATION_FACTS[kind]);
  return facts;
}

/**
 * 运行时身份段组装（core-223）：buildIdentityDoc 的运行时调用点。
 * brief 缺省 null → DEFAULT_BRIEF（6.2 破甲两条短例）；brief:[] → 不出现破甲节。
 */
export function buildIdentityPrompt({ config = {}, brief = null } = {}) {
  return buildIdentityDoc({ facts: identityFacts(config), brief });
}

/** core-229：把「现在是」注册进宿主 dynamic context（ctx.systemPrompt.context，每次 assemble/refreshContext 以当时时间求值，
 *  作为消息侧的 durable user-role runtime context 快照），不进缓存 system 前缀。
 *  仅在宿主提供 systemPrompt.context 时注册，永不回退 sp.section；宿主缺服务 / 时区非法 / 任何异常 → 返回 null，不崩。
 *  时区按 config.timeZone 取（缺省回落系统本地时区，取不到回落 Asia/Shanghai）；分钟精度（formatTimeLine 输出不变）。
 *  非她的会话（或无 session id）返回空串；required:true 让它在 optional runtime context 被 suppress 时仍保留。 */
export function registerTimePrompt(ctx, config = {}) {
  try {
    const sp = ctx && ctx.systemPrompt;
    if (!sp || typeof sp.context !== 'function') return null;
    const timeZone = (() => { try { const t = config && config.timeZone; return typeof t === 'string' && t !== '' ? t : undefined; } catch { return undefined; } })();
    // 时区非法 / 格式算不出 → 整个 context 不注册（不是注册后每轮回空串）
    if (timeZone !== undefined && formatTimeLine({ now: new Date(0), timeZone }) === null) return null;
    return sp.context({
      name: TIME_CONTEXT_NAME, order: TIME_CONTEXT_ORDER,
      text: (context) => (isPerchSessionContext(context, config) ? (formatTimeLine({ timeZone }) ?? '') : ''),
      interpolate: false, required: true,
    });
  } catch { return null; }
}

/** wire-perc（A14）：感知诚实只说「怎么措辞」——三级证据的措辞前缀与「没打开不算看过」。
 *  走 dynamic context（ctx.systemPrompt.context，消息侧每步可刷新的 runtime context 快照），与 perch:time 同一形态；
 *  不进缓存 system 前缀、不进 recall 条目、不改 recall 四键形状、不写账本。数据级证据门/看过分档/感知记录因缺输入源未接（见 test/rewrite/core-perc.test.mjs 文末边界）。 */
export const PERCEPTION_CONTEXT_NAME = 'perch:perception';
export const PERCEPTION_CONTEXT_ORDER = 9100;
/** 措辞文本全部取自 perceptionhonesty 的导出（低置信那例直接取 replyFrame 的输出），不在插件里另写一套前缀。 */
export function perceptionPromptText() {
  try {
    const low = replyFrame({ level: 'recognized', confidence: LOW_CONFIDENCE_MAX / 2 });
    if (!low || low.ok !== true || typeof low.prefix !== 'string') return '';
    return [
      '说到看过、听过或认出来的东西时，措辞分开些：',
      `- 素材里直接看见、听见的：${HONEST_PREFIXES['in-material']}……`,
      `- 系统识别或转写出来的：${HONEST_PREFIXES.recognized}……；把握低的时候写成：${low.prefix}……`,
      `- 自己根据内容猜的：${HONEST_PREFIXES.inferred}……`,
      `- 没打开的、或者只有分享卡片的，不算看过，只用「${UNOPENED_HINT}」。`,
    ].join('\n');
  } catch { return ''; }
}
/** 仅她对会话求值；宿主缺 dynamic context 服务 / 注册抛错 → null，不回退到缓存 section、不崩。 */
export function registerPerceptionPrompt(ctx, config = {}) {
  try {
    const sp = ctx && ctx.systemPrompt;
    if (!sp || typeof sp.context !== 'function') return null;
    const text = perceptionPromptText();
    if (text === '') return null;
    return sp.context({
      name: PERCEPTION_CONTEXT_NAME, order: PERCEPTION_CONTEXT_ORDER,
      text: (context) => (isPerchSessionContext(context, config) ? text : ''),
      interpolate: false, required: true,
    });
  } catch { return null; }
}

/** X1（T-141）初识与文化语境：按规格原文注册独立 dynamic context perch:living-context。
 *  只读静态背景，每次 assemble 求值才用 isPerchSessionContext 判定当前绑定会话；
 *  未绑定 / 已解绑 / 无身份的会话返回空串。不写账本、不改授权或记忆、不进缓存 section、不改身份节。 */
export { LIVING_CONTEXT_NAME, LIVING_CONTEXT_ORDER, LIVING_CONTEXT_TEXT, livingContextText };
/** 按宿主 systemPrompt 实例记录当前有效的 living-context 注册（WeakMap，不跨宿主/不泄漏）。 */
const livingContextHosts = new WeakMap();
export function registerLivingContextPrompt(ctx, config = {}) {
  let sp;
  try {
    sp = ctx && ctx.systemPrompt;
    if (!sp || typeof sp.context !== 'function') return null;
  } catch { return null; }
  // 同一宿主重入：先撤销旧注册（旧 disposer 随旧记录失效，不能再清掉新注册）。
  try {
    const prev = livingContextHosts.get(sp);
    if (prev) { livingContextHosts.delete(sp); try { prev.dispose(); } catch { /* 旧清理失败不挡新注册 */ } }
  } catch { /* 读不到旧记录按无旧注册处理 */ }
  const state = { active: true, off: null };
  const dispose = () => {
    if (!state.active) return;
    state.active = false;
    try { if (typeof state.off === 'function') state.off(); } catch { /* 清理不抛 */ }
    try { if (livingContextHosts.get(sp) === state) livingContextHosts.delete(sp); } catch { /* 清理不抛 */ }
  };
  state.dispose = dispose;
  try {
    state.off = sp.context({
      name: LIVING_CONTEXT_NAME, order: LIVING_CONTEXT_ORDER,
      text: (context) => (state.active && isPerchSessionContext(context, config) ? LIVING_CONTEXT_TEXT : ''),
      interpolate: false, required: true,
    });
    livingContextHosts.set(sp, state);
    return dispose;
  } catch {
    // 异常不留死标志：撤销可能已半挂的返回 disposer，并保证宿主记录不残留。
    state.active = false;
    try { if (typeof state.off === 'function') state.off(); } catch { /* 清理不抛 */ }
    try { if (livingContextHosts.get(sp) === state) livingContextHosts.delete(sp); } catch { /* 清理不抛 */ }
    return null;
  }
}

/** 把身份段注册进宿主 systemPrompt（实际组装入口）；组装失败/宿主没有该服务时不注册、不崩。 */
export function registerIdentityPrompt(ctx, config = {}, brief = null) {
  try {
    const sp = ctx && ctx.systemPrompt;
    if (!sp || typeof sp.section !== 'function') return null;
    const text = buildIdentityPrompt({ config, brief });
    if (typeof text !== 'string' || text === '') return null;
    // DSH PromptSection.text 支持 (context) => string：优先取本次 assemble 上下文里的会话事实；取不到才回落配置。
    return sp.section({
      name: IDENTITY_SECTION_NAME, order: IDENTITY_SECTION_ORDER,
      text: (context) => {
        // core-228：锚 = session id（context.session?.id 在 rooms 绑定 active 集合内）；无 id 才 cwd 兜底；其余会话空串。
        if (!isPerchSessionContext(context, config)) return '';
        let c = config;
        try {
          const a = context && typeof context === 'object' ? context : {};
          const hc = a.conversation && typeof a.conversation === 'object' ? a.conversation : null;
          const ha = a.activeConversation && typeof a.activeConversation === 'object' ? a.activeConversation : null;
          if (hc || ha) c = { ...config };
          if (hc) c.conversation = hc; else if (hc || ha) delete c.conversation;
          if (ha) c.activeConversation = ha;
        } catch { c = config; }
        return buildIdentityPrompt({ config: c, brief });
      }, interpolate: false,
    });
  } catch { return null; }
}

/** 补丁 4 · 情绪呈现接线：经可信 reader 过滤后只呈现她自己的证词与时间（不标签、不推算当前）。
 *  无账本配置 / 无 reader / 呈现失败 → ''；有证词才返回节。 */
export const AFFECT_SECTION_NAME = 'perch:affect';
export const AFFECT_SECTION_ORDER = 110;
/** 证词缓存（core-237 加固）：只存派生所需的「她的情绪证词」子集，不驻留整本账；LRU 容量硬上限，写入后超限即淘汰；
 *  mount 的 dispose 清理自己账本对应的条目；独立调用 presentAffectPrompt 也受同一上限约束。 */
export const AFFECT_EVENTS_CACHE_MAX = 8;
const affectEventsCache = new Map();
/** 只留 affectView 会看的类型且来源是 her 的事件（保序）；非 her / 其他类型在原始路径里也被 affectView 静默忽略。 */
function affectSubsetOf(events) {
  const out = [];
  if (!Array.isArray(events)) return out;
  for (const e of events) {
    try {
      if (e !== null && typeof e === 'object' && AFFECT_TYPES.includes(e.type) && e.source !== null && typeof e.source === 'object' && e.source.kind === 'her') out.push(e);
    } catch { /* 坏条目跳过 */ }
  }
  return out;
}
function affectCacheSet(file, entry) {
  if (affectEventsCache.has(file)) affectEventsCache.delete(file);
  affectEventsCache.set(file, entry);
  while (affectEventsCache.size > AFFECT_EVENTS_CACHE_MAX) {
    const oldest = affectEventsCache.keys().next().value;
    affectEventsCache.delete(oldest);
  }
}
/** 清理缓存：给 file → 只清该账本；不给 → 全清。 */
export function clearAffectEventsCache(file) {
  try {
    if (typeof file === 'string' && file !== '') { affectEventsCache.delete(file); l2EventsCache.delete(file); clearGrowthIndexCache(file); }
    else if (file === undefined) { affectEventsCache.clear(); l2EventsCache.clear(); clearGrowthIndexCache(); }
  } catch { /* 清理不抛 */ }
}
/** 只读观测（测试用）：当前缓存条数、上限、缓存的事件总条数（缓存的是证词子集而非整本账）。 */
export function affectEventsCacheStats() {
  let events = 0;
  for (const v of affectEventsCache.values()) events += Array.isArray(v.events) ? v.events.length : 0;
  return { size: affectEventsCache.size, max: AFFECT_EVENTS_CACHE_MAX, events };
}
/** 每轮 assemble 都要读证词：按账本尾巴（字节数 + self_hash）判鲜，不每次全量重读；读不动返回 null。 */
function affectEventsOf(file) {
  try {
    const tail = openLedger({ file }).tail();
    if (tail.partial) return null;
    const hit = affectEventsCache.get(file);
    if (hit && hit.bytes === tail.bytes && hit.hash === tail.self_hash) {
      affectEventsCache.delete(file); affectEventsCache.set(file, hit); // 命中即移到最近使用端
      return hit.events;
    }
    // T-105 返工：追加时只读新增字节并增量并入证词子集（不整本 readEvents）；连续性/格式不符或 reset 之外的情况回退整本重读。
    if (hit && tail.bytes > hit.bytes && typeof hit.lastSeq === 'number') {
      const appended = readLedgerJsonlRange(file, hit.bytes, tail.bytes);
      if (Array.isArray(appended) && appended.length > 0) {
        const first = appended[0];
        const okSeq = first.seq === hit.lastSeq + 1;
        const okHash = first.prev_hash === undefined || first.prev_hash === hit.hash;
        // T-119 G0 返工：追加含 deleted、或任一追加事件（不论类型/来源）refs 命中已删 id 使闭包变化时，
        // 都必须回退全量重读，按当前 epoch 用 deletionClosure 重算，保证热读=冷读（隐藏引用链不截断）。
        const hasDeletion = appended.some((e) => e !== null && typeof e === 'object' && e.type === 'deleted');
        const hitDeleted = hit.deleted instanceof Set ? hit.deleted : new Set();
        let closureChanged = false;
        if (!hasDeletion) {
          let lastReset = -1;
          for (let i = 0; i < appended.length; i += 1) { if (appended[i] && appended[i].type === 'reset-completed') lastReset = i; }
          if (lastReset >= 0 && hitDeleted.size > 0) closureChanged = true;
          const trial = new Set(lastReset >= 0 ? [] : hitDeleted);
          let changed = true;
          while (changed) {
            changed = false;
            for (let i = Math.max(0, lastReset + 1); i < appended.length; i += 1) {
              const e = appended[i];
              if (e === null || typeof e !== 'object') continue;
              if (typeof e.id !== 'string' || e.id === '' || trial.has(e.id)) continue;
              if (Array.isArray(e.refs) && e.refs.some((r) => trial.has(r))) { trial.add(e.id); changed = true; closureChanged = true; }
            }
          }
        }
        if (okSeq && okHash && !hasDeletion && !closureChanged) {
          const events = hit.events;
          const deleted = new Set(hitDeleted);
          for (const e of appended) {
            if (e && e.type === 'reset-completed') { events.length = 0; deleted.clear(); }
            if (e !== null && typeof e === 'object' && AFFECT_TYPES.includes(e.type) && e.source !== null && typeof e.source === 'object' && e.source.kind === 'her') events.push(e);
          }
          affectCacheSet(file, { bytes: tail.bytes, hash: tail.self_hash, lastSeq: tail.seq, events, deleted });
          return events;
        }
      }
    }
    // 全量路径：先定当前 epoch 与删除闭包（含反向依赖），再切 her 证词子集。
    const current = currentEpochEvents(readEvents(file));
    const deleted = deletionClosure(current, null);
    const events = affectSubsetOf(current).filter((e) => !deleted.has(e && e.id));
    affectCacheSet(file, { bytes: tail.bytes, hash: tail.self_hash, lastSeq: tail.seq, events, deleted });
    return events;
  } catch { return null; }
}
/** core-243 x core-244 兼容：L2 余下呈现需读全量事件（非 her 的 see/heard 等），不能复用 affect 的 her 子集缓存。
 * 尾巴（bytes+self_hash）判鲜，LRU 上限 4；与 affect 缓存同生命周期（clearAffectEventsCache/卸载清理一并删）。 */
const l2EventsCache = new Map();
const L2_EVENTS_CACHE_MAX = 4;
function l2EventsOf(file) {
  try {
    const tail = openLedger({ file }).tail();
    if (tail.partial) return null;
    const hit = l2EventsCache.get(file);
    if (hit && hit.bytes === tail.bytes && hit.hash === tail.self_hash) { l2EventsCache.delete(file); l2EventsCache.set(file, hit); return hit.events; }
    const events = currentEpochEvents(readEvents(file));
    if (!Array.isArray(events)) return null;
    l2EventsCache.delete(file);
    l2EventsCache.set(file, { bytes: tail.bytes, hash: tail.self_hash, events });
    while (l2EventsCache.size > L2_EVENTS_CACHE_MAX) l2EventsCache.delete(l2EventsCache.keys().next().value);
    return events;
  } catch { return null; }
}
/** T-125 P4-B：有出处的感受进入真实提示的呈现边界。最多两组、总计 480 字（含标题与换行，不增总预算）。 */
export const AFFECT_PROMPT_MAX_GROUPS = 2;
export const AFFECT_PROMPT_MAX_CHARS = 480;
export const AFFECT_PROMPT_HEADER = '## 我说过的心里话';
const AFFECT_DELIVERY_SESSIONS_MAX = 16;
/** 已交付回合状态（仅内存）：按 账本+会话 记录已呈现的证词 id 与同回合 assembly 的待确认文本。
 *  assemble(toolStep) 只算并挂起；下一回合 assembly 先把上一回合登记为已交付（不因 refresh 次数重复计数）；
 *  refresh 同回合复用挂起文本；直接调用/预览不读写交付状态（无法确认是否交付时不主动变更或重推）。 */
const affectDeliveryStates = new Map();
export function clearAffectPromptDeliveryState(file) {
  try {
    if (typeof file === 'string' && file !== '') {
      for (const key of [...affectDeliveryStates.keys()]) if (key.startsWith(file + '|')) affectDeliveryStates.delete(key);
    } else if (file === undefined) affectDeliveryStates.clear();
  } catch { /* 清理不抛 */ }
}
function affectDeliveryKey(file, context) {
  try {
    const session = context && context.session;
    const sid = session && typeof session.id === 'string' ? session.id : '';
    if (sid === '') return null;
    return file + '|' + sid;
  } catch { return null; }
}
function affectDeliveryStateOf(key) {
  let state = affectDeliveryStates.get(key);
  if (state === undefined) {
    state = { delivered: new Set(), pending: null, cold: true };
    affectDeliveryStates.set(key, state);
    while (affectDeliveryStates.size > AFFECT_DELIVERY_SESSIONS_MAX) affectDeliveryStates.delete(affectDeliveryStates.keys().next().value);
  } else {
    affectDeliveryStates.delete(key); affectDeliveryStates.set(key, state); // 命中即移到最近使用端
  }
  return state;
}
function affectTurnIdOf(context) {
  try {
    const ts = context && context.toolStep;
    if (ts !== null && typeof ts === 'object') {
      if (typeof ts.id === 'string' && ts.id !== '') return 'id:' + ts.id;
      return ts;
    }
    if (ts !== undefined && ts !== null) return 'v:' + String(ts);
  } catch { /* 坏 context */ }
  return null;
}
/** 事件 id → 顺序（seq；缺 seq 用出现下标）。仅用于组内/组间最近相关排序。 */
function affectOrderMap(events) {
  const map = new Map();
  try {
    if (!Array.isArray(events)) return map;
    for (let i = 0; i < events.length; i += 1) {
      try {
        const event = events[i];
        if (event !== null && typeof event === 'object' && typeof event.id === 'string' && event.id !== '') {
          map.set(event.id, Number.isInteger(event.seq) ? event.seq : i);
        }
      } catch { /* 坏条目跳过 */ }
    }
  } catch { /* 读不动按空序 */ }
  return map;
}
/** 按根聚合：report 为根；revisited/revised 归其 target；regulation-action 归其 refs 中第一个可见根（无根则自成组）。
 *  组内保留原句、最近一条回看/更正、最近一条调节；组间按最新证据顺序降序。 */
function buildAffectGroups(pres, events) {
  const orderMap = affectOrderMap(events);
  const orderOf = (id) => (orderMap.has(id) ? orderMap.get(id) : -1);
  const groups = new Map();
  for (const item of pres.then) {
    groups.set(item.id, { key: 'root:' + item.id, root: item, rootOrder: orderOf(item.id), laters: [], regs: [], order: orderOf(item.id) });
  }
  for (const item of pres.later) {
    if (typeof item.target === 'string' && groups.has(item.target)) {
      const group = groups.get(item.target);
      group.laters.push(item);
      group.order = Math.max(group.order, orderOf(item.id));
    }
  }
  for (const item of pres.regulation) {
    let target = null;
    if (Array.isArray(item.refs)) {
      for (const ref of item.refs) { if (groups.has(ref)) { target = ref; break; } }
    }
    if (target !== null) {
      const group = groups.get(target);
      group.regs.push(item);
      group.order = Math.max(group.order, orderOf(item.id));
    } else {
      groups.set('reg:' + item.id, { key: 'reg:' + item.id, root: null, rootOrder: -1, laters: [], regs: [item], order: orderOf(item.id) });
    }
  }
  const latestOf = (items) => {
    let best = null;
    for (const item of items) if (best === null || orderOf(item.id) >= orderOf(best.id)) best = item;
    return best;
  };
  const out = [];
  for (const group of groups.values()) {
    const latestLater = latestOf(group.laters);
    const latestReg = latestOf(group.regs);
    const evidence = [];
    // 证据身份带顺序：#id@seq；reset 后即使复用 id 也视为新依据，不被旧交付状态压住。
    if (group.root !== null) evidence.push(group.root.id + '@' + orderOf(group.root.id));
    if (latestLater !== null) evidence.push(latestLater.id + '@' + orderOf(latestLater.id));
    if (latestReg !== null) evidence.push(latestReg.id + '@' + orderOf(latestReg.id));
    out.push({ key: group.key, order: group.order, root: group.root, rootOrder: group.rootOrder, latestLater, latestReg, evidence });
  }
  out.sort((a, b) => (b.order !== a.order ? b.order - a.order : (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)));
  return out;
}
function affectLineText(item) {
  try {
    const line = presentLine(item);
    return line && line.ok === true && typeof line.text === 'string' && line.text !== '' ? '- ' + line.text : null;
  } catch { return null; }
}
/** 渲染选中的组：最多两组、总长 ≤480（含标题/换行）；预算不足先删调节背景，仍放不下整组就不呈现，绝不截断原句。
 *  保证最新出现的新经历根不被旧句挤出两组（如果它在候选里）。 */
function renderAffectGroups(groups) {
  const picked = [];
  let text = AFFECT_PROMPT_HEADER;
  const tryAdd = (group, core, optional) => {
    if (picked.length >= AFFECT_PROMPT_MAX_GROUPS) return false;
    const sep = picked.length === 0 ? '\n' : '\n\n';
    let lines = optional.length > 0 ? core.concat(optional) : core.slice();
    let candidate = text + sep + lines.join('\n');
    if (candidate.length > AFFECT_PROMPT_MAX_CHARS && optional.length > 0) {
      lines = core.slice();
      candidate = text + sep + lines.join('\n');
    }
    if (candidate.length > AFFECT_PROMPT_MAX_CHARS) return false;
    text = candidate;
    picked.push({ evidence: group.evidence.slice(), lines });
    return true;
  };
  for (const group of groups) {
    if (picked.length >= AFFECT_PROMPT_MAX_GROUPS) break;
    const rootLine = group.root !== null ? affectLineText(group.root) : null;
    if (group.root !== null && rootLine === null) continue;
    const laterLine = group.latestLater !== null ? affectLineText(group.latestLater) : null;
    if (group.latestLater !== null && laterLine === null) continue;
    const regLine = group.latestReg !== null ? affectLineText(group.latestReg) : null;
    const core = [];
    if (rootLine !== null) core.push(rootLine);
    if (laterLine !== null) core.push(laterLine);
    if (group.root === null && regLine !== null) core.push(regLine);
    if (core.length === 0) continue;
    const optional = (group.root !== null && regLine !== null) ? [regLine] : [];
    tryAdd(group, core, optional);
  }
  // 新近根保护：候选组里最新根若因旧根新回看被挤出，替换掉第二组，避免后续新经历被旧句压住。
  const newestRoot = groups.filter((g) => g.root !== null).sort((a, b) => b.rootOrder - a.rootOrder)[0];
  if (newestRoot !== undefined && picked.length >= AFFECT_PROMPT_MAX_GROUPS) {
    const hasNewest = picked.some((p) => p.evidence.includes(newestRoot.root.id + '@' + newestRoot.rootOrder));
    if (!hasNewest) {
      const keep = picked.slice(0, AFFECT_PROMPT_MAX_GROUPS - 1).map((p) => p.evidence.join('|'));
      picked.length = 0; text = AFFECT_PROMPT_HEADER;
      const retry = groups.filter((g) => keep.includes(g.evidence.join('|')) || g === newestRoot);
      retry.sort((a, b) => b.order - a.order);
      for (const group of retry) {
        if (picked.length >= AFFECT_PROMPT_MAX_GROUPS) break;
        const rootLine = group.root !== null ? affectLineText(group.root) : null;
        const laterLine = group.latestLater !== null ? affectLineText(group.latestLater) : null;
        const regLine = group.latestReg !== null ? affectLineText(group.latestReg) : null;
        const core = [];
        if (rootLine !== null) core.push(rootLine);
        if (laterLine !== null) core.push(laterLine);
        if (core.length === 0) continue;
        const optional = regLine !== null ? [regLine] : [];
        tryAdd(group, core, optional);
      }
    }
  }
  return { text: picked.length === 0 ? '' : text, picked };
}
export function presentAffectPrompt(config = {}, context = undefined) {
  try {
    const c = plainObj(config) ? config : {};
    if (typeof c.ledgerFile !== 'string' || c.ledgerFile === '') return '';
    const acc = readerForRequest(null, c);
    if (!acc || !acc.reader) return '';
    const events = affectEventsOf(c.ledgerFile);
    if (!Array.isArray(events)) return '';
    const pres = affectPresentation(events, acc.reader, { grants: Array.isArray(c.grants) ? c.grants : [], now: Date.now() });
    if (!pres || pres.ok !== true) return '';
    const groups = buildAffectGroups(pres, events);
    const key = affectDeliveryKey(c.ledgerFile, context);
    if (key === null) return renderAffectGroups(groups).text; // 直接读取/预览：不改交付状态（无法确认是否已给过）
    const state = affectDeliveryStateOf(key);
    if (!contextIsAssemble(context)) {
      if (state.pending !== null) return state.pending.text; // 同回合 refresh/准入：复用文本，不再算一次交付
      // 没有同回合 assembly 标记（或缺少回合标识）：无法确认这是已交付回合，不登记交付、保持读取可见（旧读取契约）。
      return renderAffectGroups(groups).text;
    }
    const turnId = affectTurnIdOf(context);
    if (state.cold === true) {
      // 新进程/新会话首次 assembly：不知道既有感受是否已交付过 → 不主动重推；登记为未知基线，只等新依据。
      state.cold = false;
      for (const g of groups) for (const id of g.evidence) state.delivered.add(id);
      state.pending = { turnId, text: '', evidence: [] };
      return '';
    }
    if (state.pending !== null && state.pending.turnId === turnId) return state.pending.text;
    if (state.pending !== null) {
      // 上一回合已 assembly 过：无论它有没有走到 refresh，都不主动重推；只在下一回合开始时登记为已交付。
      for (const id of state.pending.evidence) state.delivered.add(id);
      state.pending = null;
    }
    const eligible = groups.filter((g) => g.evidence.some((id) => !state.delivered.has(id)));
    const rendered = renderAffectGroups(eligible);
    // 即使本轮无新依据也挂起空文本：同回合 refresh 不会把旧证词重新当成可推送内容。
    state.pending = { turnId, text: rendered.text, evidence: rendered.picked.flatMap((p) => p.evidence) };
    return rendered.text;
  } catch { return ''; }
}
/** 仅当配置了账本才向宿主 systemPrompt 注册此节（无账本时保持既有 section 列表不变）。 */
export function registerAffectPrompt(ctx, config = {}) {
  try {
    const sp = ctx && ctx.systemPrompt;
    if (!sp || typeof sp.section !== 'function') return null;
    if (typeof config.ledgerFile !== 'string' || config.ledgerFile === '') return null;
    return sp.section({
      name: AFFECT_SECTION_NAME, order: AFFECT_SECTION_ORDER, interpolate: false,
      text: (context) => (isPerchSessionContext(context, config) ? presentAffectPrompt(config, context) : ''),
    });
  } catch { return null; }
}

/** core-240 · L2 余下心智模块只读呈现（lead 裁决）：走宿主 dynamic context（ctx.systemPrompt.context），与 perch:time 同形；
 *  一节一模块（见 L2_REST_SECTIONS）——knowledge / claims / material / absorb / narrative / relation；
 *  wire/7a 起并注册 L2_WIRE_SECTIONS（l2wirepresent.js）——perch:will（order 126）、perch:hazards、perch:hot、perch:impressions（order 129）。
 *  只在配置了账本时提供；只对她的会话（isPerchSessionContext）；先 readerForRequest 取可信 reader 再 filterVisible（与 perch:affect 同口径）；
 *  账本读法沿用 affectEventsOf 的尾巴判鲜缓存；任何失败回 ''；不改账本、不触模型、不新增路由/工具/事件。 */
/** B-AC8：DSH 一步里动态 context text 会求值两次——assemble 阶段 context 带 toolStep，refresh/准入阶段不带。
 *  以 context 是否自有 toolStep 区分这两个阶段（坏 context → 非 assemble，保持旧语义）。永不抛。 */
function contextIsAssemble(context) {
  try { return context !== null && typeof context === 'object' && Object.prototype.hasOwnProperty.call(context, 'toolStep'); } catch { return false; }
}
export function presentL2RestPrompt(sectionId, config = {}, context = undefined) {
  try {
    const c = plainObj(config) ? config : {};
    if (typeof c.ledgerFile !== 'string' || c.ledgerFile === '') return '';
    const spec = L2_REST_SECTIONS.find((x) => x.id === sectionId) ?? L2_WIRE_SECTIONS.find((x) => x.id === sectionId);
    if (!spec) return '';
    const acc = readerForRequest(null, c);
    if (!acc || !acc.reader) return '';
    // B3 offer 隔离：只有 review scheduler（growth-nudge）、C 的整合回看 scheduler（integration）与要看 offer 轮转/协调的
    // growth 轨迹读 offer 状态；其它只读内容节一律拿不到 growth-review-offer（filterVisible 默认剔除）。
    const includeOffers = spec.id === 'growth' || spec.id === 'growth-nudge' || spec.id === 'integration';
    const grants = Array.isArray(c.grants) ? c.grants : [];
    const now = Date.now();
    const cur = currentSettingsOf(c);
    const settings = cur && cur.ok === true ? cur.settings : undefined;
    const timeZone = typeof c.timeZone === 'string' && c.timeZone !== '' ? c.timeZone : undefined;
    // T-105 返工：全部 14 节共用同一份按账本版本判鲜的可见视图（与 growth 索引同一账本状态；warm 只 tail 判鲜，
    // 追加只读新增字节并增量更新 visible / 索引；不再每节各自 filterVisible 全量重扫或整本重读账本）。
    const view = growthViewOf(c.ledgerFile, acc.reader, grants, includeOffers, now);
    if (view === null || !Array.isArray(view.events)) return '';
    const visible = view.events;
    setVisibleMeta(visible, { index: view });
    let result;
    if (spec.id === 'growth' || spec.id === 'growth-nudge' || spec.id === 'growth-relevant' || spec.id === 'integration') {
      // T-105：成长三节共用一份按账本版本判鲜、增量维护的派生索引；C 的 integration 也走这份共享索引 + 按版本缓存。
      result = presentIndexedGrowthSection(spec.id, view, { now, settings, timeZone });
    } else {
      // 其余 11 节：与时间/settings 无关的 9 节走「输出缓存 + 追加依赖判定」；material/will 每次现算（用共享索引 O(1) 读）。
      result = cachedSectionOutput(view, spec.id, () => spec.present(visible, { now, settings, timeZone }));
    }
    if (typeof result === 'string') return result;
    // B3：growth-nudge 复盘卡返回 { text, offers }；offer 只由 review scheduler 经这里写（幂等 appendUnique）。
    // B-AC8：assemble（context 带 toolStep）只算文本、不写 offer；refresh/准入（不带 toolStep）用同一 scheduleReview
    // 结果再算一次（此时 ledger 仍无本步 offer → 同一张卡），文本定稿后再写 offer。无 context 的直接调用保持旧语义（写）。
    if (result && typeof result === 'object' && Array.isArray(result.offers)) {
      const text = typeof result.text === 'string' ? result.text : '';
      const assemblePhase = (spec.id === 'growth-nudge' || spec.id === 'integration') && contextIsAssemble(context);
      if (assemblePhase) return text;
      for (const offer of result.offers) {
        if (!offer || typeof offer.key !== 'string' || offer.key === '') continue;
        try {
          writeGrowthReviewOffer({
            file: c.ledgerFile, key: offer.key, refs: Array.isArray(offer.refs) ? offer.refs : [],
            body: typeof offer.body === 'string' ? offer.body : '', cardId: offer.cardId, day: offer.day,
          });
        } catch { /* 写 offer 失败不影响返回文本 */ }
      }
      return text;
    }
    return '';
  } catch { return ''; }
}
/** 无账本配置 → 不注册（既有 context 数量/断言不变）；宿主无 systemPrompt.context → 返回 null。返回合并 disposer。 */
export function registerL2RestPrompt(ctx, config = {}) {
  try {
    const sp = ctx && ctx.systemPrompt;
    if (!sp || typeof sp.context !== 'function') return null;
    let ledgerFile = null;
    try { ledgerFile = config && typeof config.ledgerFile === 'string' ? config.ledgerFile : ''; } catch { ledgerFile = ''; }
    if (typeof ledgerFile !== 'string' || ledgerFile === '') return null;
    const offs = [];
    for (const spec of [...L2_REST_SECTIONS, ...L2_WIRE_SECTIONS]) {
      try {
        const off = sp.context({
          name: spec.name, order: spec.order, interpolate: false,
          text: (context) => (isPerchSessionContext(context, config) ? presentL2RestPrompt(spec.id, config, context) : ''),
        });
        if (typeof off === 'function') offs.push(off);
      } catch { /* 单节注册失败不挡其它节与挂载 */ }
    }
    if (offs.length === 0) return null;
    return () => { for (const off of offs) { try { off(); } catch { /* 清理不抛 */ } } };
  } catch { return null; }
}

/** core-228：锚 = session id（唯一判定源）= rooms 当前 active 绑定（scope 'perch-main'）；rooms 无 active/读不到 → false，不回落 config.binding。 */
function isHerId(id, config) {
  try {
    if (typeof id !== 'string' || id.trim() === '') return false;
    const cur = herActiveBinding(herRootOf(config));
    return !!cur && cur.sessionId === id;
  } catch { return false; }
}

/** 能力规范化：缺省（undefined）用 DEFAULT_CAPABILITIES（web/files/draw/meme/present/stickers 开，schedule 关）；显式给对象/空对象则只认严格 true。 */
function capabilitiesOf(config) {
  try {
    const c = plainObj(config) ? config : {};
    if (c.capabilities === undefined) return DEFAULT_CAPABILITIES;
    return plainObj(c.capabilities) ? c.capabilities : {};
  } catch { return {}; }
}
/** 设置里明确授权的额外工具（插件工具）；危险工具/内置能力工具/job_/schedule_ 一律过滤掉。
 *  每次从当前设置读取，保存后即生效；坏配置/读不到当空。永不抛。 */
function extraHostToolsOf(config) {
  try {
    const cur = currentSettingsOf(config);
    const raw = cur && cur.ok === true && cur.settings && cur.settings.other ? cur.settings.other.extraTools : [];
    return sanitizeExtraHostTools(raw);
  } catch { return []; }
}
/** 按能力收窄后的可见宿主工具清单（只减不加）+ 显式授权的插件工具。 */
function allowedHostToolsOf(config) {
  try {
    const base = visibleHostTools({ capabilities: capabilitiesOf(config) });
    const extras = extraHostToolsOf(config).filter((name) => !base.includes(name));
    return [...base, ...extras];
  } catch { return []; }
}
/** 她当前的 allow 收窄 disposer：DSH 的 restrict 多层取交集，保存设置后要重收窄必须先撤旧层，不能直接再叠一层。 */
const activeHerAllowOff = new WeakMap();
/** 只对她的 agent：收窄工具面（能力可见宿主工具 ∪ 显式授权插件工具 ∪ PERCH_TOOLS）+ 在 agent scoped context 注册 harness:identity 空段；不碰全局、不碰别的 agent。
 *  返回 true 仅表示 allow 收窄真的调用成功（宿主没提供 tools.restrict 或调用抛错都算 false）。
 *  注意：false 只表示 allow 掩码没生效，不代表“不是她的 agent”；调用方不得据此 hide/deny 她的 perch_*。 */
function restrictAgent(agent, config) {
  if (!agent || !isHerId(agent.id, config)) return false;
  let masked = false;
  const allowedHost = allowedHostToolsOf(config);
  let allow = [...allowedHost, ...PERCH_TOOLS];
  let lastErr = null;
  let newOff = null;
  try {
    const t = agent.ctx && agent.ctx.tools;
    if (t && typeof t.restrict === 'function') {
      for (let attempt = 0; attempt < 8 && allow.length > 0; attempt += 1) {
        try {
          const off = t.restrict({ allow });
          newOff = typeof off === 'function' ? off : null;
          masked = true;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          // 宿主 tools.restrict 的 allow 只接受该 agent 真正继承到的工具名；本机没装的可选宿主工具/插件工具会让整批 allow 抛错。
          // 只从 allow 里剔除宿主清单内的未知项（线索来自宿主报错），PERCH_TOOLS 绝不在重试中剔除，避免之后继承到也被掩掉。
          const msg = String(err && err.message || err);
          const m = msg.match(/unknown inherited tools? ([^;]+);/i);
          const unknown = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).filter((name) => allowedHost.includes(name)) : [];
          const next = allow.filter((name) => !unknown.includes(name));
          if (unknown.length === 0 || next.length === allow.length) break;
          allow = next;
        }
      }
    }
  } catch (err) { lastErr = err; masked = false; }
  if (masked && typeof newOff === 'function') {
    const prev = activeHerAllowOff.get(agent);
    try { activeHerAllowOff.set(agent, newOff); } catch { /* 记录失败不影响本次掩码 */ }
    if (typeof prev === 'function') { try { prev(); } catch { /* 旧层撤不掉也不抛 */ } }
  }
  if (lastErr) {
    try { console.warn(`perch: restrictAgent 收窄失败（agent=${String(agent && agent.id || '')}）：${String(lastErr && lastErr.message || lastErr)}`); } catch { /* 无 console 也不抛 */ }
  }
  try {
    const sp = agent.ctx && agent.ctx.systemPrompt; // 仅 agent scoped context；无则跳过，不改全局
    if (sp && typeof sp.section === 'function') sp.section({ name: 'harness:identity', order: -1000, interpolate: false, text: '' });
  } catch { /* 无 scoped systemPrompt 跳过 */ }
  return masked;
}

/** G01：非她的 agent 只从自己的 scoped context 隐藏 11 个 perch_* 工具（host 文档：agent.ctx.tools.restrict 保持 schema/查找/执行一致）；不碰全局、不碰宿主工具面。 */
function hidePerchToolsFromAgent(agent) {
  if (!agent || typeof agent !== 'object') return false;
  try {
    const t = agent.ctx && agent.ctx.tools;
    if (t && typeof t.restrict === 'function') { t.restrict({ deny: [...PERCH_TOOLS] }); return true; }
  } catch { /* 单个 agent 隐藏失败不影响；执行仍由 toolGuard 拒绝 */ }
  return false;
}

/** 从宿主工具注册表取当前工具名（getAll 返回定义数组或字符串数组；取不到/抛错当空）。永不抛。 */
function toolNamesFromRegistry(reg) {
  const out = [];
  try {
    if (!reg || typeof reg.getAll !== 'function') return out;
    const list = reg.getAll();
    if (!Array.isArray(list)) return out;
    for (const item of list) {
      if (typeof item === 'string') out.push(item);
      else if (item && typeof item.name === 'string') out.push(item.name);
    }
  } catch { /* 取不到当空 */ }
  return out;
}
/** 设置页可勾选的额外工具候选：只列插件/宿主额外工具（内置能力工具和危险工具不列），最多 200 个；永不抛。 */
function extraToolCandidatesOf(ctx) {
  try {
    const names = [];
    const add = (reg) => { for (const name of toolNamesFromRegistry(reg)) names.push(name); };
    add(ctx && ctx.tools);
    try { if (ctx && typeof ctx.get === 'function') add(ctx.get('tools')); } catch { /* 取不到忽略 */ }
    // 插件 ctx 可能没有选中的 root；在线 agent 的 scoped tools 能给出宿主/插件工具清单（坏一个跳过）。
    for (const agent of liveAgentsOf(ctx)) {
      try { if (agent && agent.ctx && agent.ctx.tools) add(agent.ctx.tools); } catch { /* 单个 agent 读不到忽略 */ }
    }
    return sanitizeExtraHostTools(names).slice(0, 200);
  } catch { return []; }
}
/** 列出已在线 agent（宿主 ctx.agents.list()；取不到当空），用于给插件挂载前已存在的 agent 补工具面掩码。 */
function liveAgentsOf(ctx) {
  try {
    const reg = (ctx && ctx.agents) || (ctx && typeof ctx.get === 'function' ? ctx.get('agents') : null);
    if (!reg || typeof reg.list !== 'function') return [];
    const list = reg.list();
    if (Array.isArray(list)) return list;
    if (list && typeof list[Symbol.iterator] === 'function') { try { return Array.from(list); } catch { return []; } }
    return [];
  } catch { return []; }
}
function sessionIdOf(context) {
  try { const s = context && context.session; return s && typeof s.id === 'string' ? s.id : ''; } catch { return ''; }
}

/** 是她的会话：必须 session id 存在且 ∈ 绑定；缺 id → 非她（fail-open，不锁宿主）；cwd 不参与判定。 */
export function isPerchSessionContext(context, config = {}) {
  const id = sessionIdOf(context);
  return id !== '' && isHerId(id, config);
}

/** core-228 r5：全局不再注册 harness:identity（会抹掉非她会话）；改为 agent/created 对她的 scoped context 注册（见 restrictAgent）。保留导出兼容，no-op。 */
export function registerHarnessShield() { return null; }

let PLUGIN_VERSION = '';
try { const pv = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')); if (typeof pv.version === 'string') PLUGIN_VERSION = pv.version; } catch { /* 取不到就留空 */ }
function versionOf(c) {
  try { const v = c && c.version; return typeof v === 'string' && v.trim() !== '' ? v : PLUGIN_VERSION; } catch { return PLUGIN_VERSION; }
}

const TOOL_DEF_BY_NAME = new Map(TOOL_DEFINITIONS.map((def) => [def.name, def]));
const OWN_TOOL_SET = new Set(PERCH_TOOLS), HOST_TOOL_SET = new Set(ALLOWED_HOST_TOOLS);
const TOOL_INTERNAL = '刚才没处理好，等下再试';

/** core-228：guard 锚 = execution.agent?.id（与 systemPrompt 的 context.session?.id 同一个 SessionId）；缺 id → 非她（fail-open，不锁宿主）；cwd 不参与判定。 */
function isHerToolGuardScope(execution, config = {}) {
  let id = '';
  try { id = execution && execution.agent && typeof execution.agent.id === 'string' ? execution.agent.id : ''; } catch { id = ''; }
  return id !== '' && isHerId(id, config);
}

function toolGuard(execution, config = {}) {
  const name = execution?.name;
  if (typeof name !== 'string') return undefined;
  // G01：自有工具只属于她——必须锚定她的绑定点会话；非她或拿不到 session id 一律拒绝（fail-closed）。
  // 她的会话里 capability-off 仍由工具执行器按既有口径处理。
  if (OWN_TOOL_SET.has(name)) {
    if (isHerToolGuardScope(execution, config)) return undefined;
    try { if (!(execution && execution.agent && execution.agent.id)) console.warn('perch: 自有工具守卫缺少 session id，按非她的会话拒绝'); } catch { /* 无 console 也不抛 */ }
    return { reason: '这个工具现在不能用' };
  }
  if (allowedHostToolsOf(config).includes(name)) return undefined; // 清单内且能力开启，或设置里显式授权的插件工具
  // 宿主/调度工具只对她的会话收紧（fail-closed 拒清单外/能力关闭工具）；其余会话（lead/主人）用宿主自己的工具面（fail-open）。
  if (!isHerToolGuardScope(execution, config)) {
    try { if (!(execution && execution.agent && execution.agent.id)) console.warn('perch: 工具守卫缺少 session id，按非她的会话放行'); } catch { /* 无 console 也不抛 */ }
    return undefined;
  }
  return { reason: '这个工具现在不能用' };
}

/** 取 UserMessage 工厂：显式注入的 config.createUserMessage 或宿主 ctx.createUserMessage 优先；
 *  DSH 0.3.0-rc.4 真机 ctx 未暴露该工厂 → 用与宿主 createUserMessage 同形的冻结消息兜底（叫醒/QQ 共用）。
 *  调用宿主方法时保留其 this；任何探测异常按缺失处理，永不抛。 */
function hostCreateUserMessageOf(config, ctx) {
  for (const owner of [config, ctx]) {
    try {
      const fn = owner && owner.createUserMessage;
      if (typeof fn === 'function') return (input) => fn.call(owner, input);
    } catch { /* 试下一个来源 */ }
  }
  return createFallbackUserMessage;
}

/** 取她绑定会话的活 agent：先在 agents 注册表里找在线的；会话不在线（DSH 重启后常见）时，
 *  经宿主 sessionController.commands.resolveAgent 恢复持久会话并拿回 agent。可返回 Promise；失败返回 null。 */
function hostAgentOf(ctx, sessionId) {
  try {
    const sid = typeof sessionId === 'string' ? sessionId : '';
    if (sid === '') return null;
    const agents = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : null;
    const live = agents && typeof agents.get === 'function' ? agents.get(sid) : null;
    if (live) return live;
    if (!ctx || typeof ctx.get !== 'function') return null;
    const sc = ctx.get('sessionController');
    let resolver = null;
    try {
      if (sc && sc.commands && typeof sc.commands.resolveAgent === 'function') resolver = () => sc.commands.resolveAgent(sid);
      else if (sc && sc.agents && typeof sc.agents.resolveAgent === 'function') resolver = () => sc.agents.resolveAgent(sid);
    } catch { resolver = null; }
    if (resolver === null) return null;
    return Promise.resolve().then(resolver).then((found) => {
      if (found && typeof found === 'object') {
        if (typeof found.followup === 'function') return found;
        if (found.agent && typeof found.agent.followup === 'function') return found.agent;
      }
      try { return agents && typeof agents.get === 'function' ? agents.get(sid) ?? null : null; } catch { return null; }
    }, () => {
      try { return agents && typeof agents.get === 'function' ? agents.get(sid) ?? null : null; } catch { return null; }
    });
  } catch { return null; }
}

/** QQ 回发目标 → 账本受众：群回复记 group，陌生人私聊记 person，主人/缺省记 owner。 */
function dshAudienceOfQqTarget(target) {
  try {
    if (target && typeof target === 'object') {
      if (target.kind === 'group' && typeof target.id === 'string' && target.id.trim() !== '') return { kind: 'group', id: target.id.trim() };
      if (target.kind === 'person' && typeof target.id === 'string' && target.id.trim() !== '') return { kind: 'person', id: target.id.trim() };
    }
  } catch { /* 回落 owner */ }
  return { kind: 'owner', id: null };
}

/** 设置根（config.json / secrets.json 所在目录），没有则空串。 */
/** 表情库根：config.stickersRoot → config.settingsRoot → herRootOf。 */
function stickerRootOf(config) {
  try {
    const c = plainObj(config) ? config : {};
    if (typeof c.stickersRoot === 'string' && c.stickersRoot.trim() !== '') return c.stickersRoot.trim();
    if (typeof c.settingsRoot === 'string' && c.settingsRoot.trim() !== '') return c.settingsRoot.trim();
    return herRootOf(c);
  } catch { return null; }
}
/** 表情库规则从真实设置读取（settings.stickers.libraryLimit/idleDays），读不到才回落 STICKER_RULES。 */
function stickerRulesOf(config) {
  try {
    const cur = currentSettingsOf(config);
    const st = cur && cur.ok === true && cur.settings && plainObj(cur.settings.stickers) ? cur.settings.stickers : null;
    const limit = st && Number.isInteger(st.libraryLimit) ? st.libraryLimit : STICKER_RULES.limit;
    const idleDays = st && Number.isInteger(st.idleDays) ? st.idleDays : STICKER_RULES.idleDays;
    return { limit, idleDays };
  } catch { return { limit: STICKER_RULES.limit, idleDays: STICKER_RULES.idleDays }; }
}
/** 下载她指定的 QQ 图片并收进表情库（只有她调用 perch_sticker collect=true 时才收，不再自动收所有入站图）；
 * ≤5MB，按内容嗅探格式，scope 统一记 owner（库是她的，发送不按来源限制）；失败静默返回原因，永不抛。 */
async function collectImageUrlsAsStickers(config, urls, opts = {}) {
  try {
    const c = plainObj(config) ? config : {};
    const root = stickerRootOf(c);
    if (!root) return { ok: false, why: 'no-root', message: '现在收不了表情' };
    const list = Array.isArray(urls) ? urls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)) : [];
    if (list.length === 0) return { ok: false, why: 'no-image', message: '这条消息里没有能收的图片' };
    const fetchImpl = typeof c.fetchImpl === 'function' ? c.fetchImpl : (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
    if (!fetchImpl) return { ok: false, why: 'no-fetch', message: '现在收不了表情' };
    const rawLabel = opts && typeof opts.label === 'string' && opts.label.trim() !== '' ? opts.label.trim().slice(0, 80) : null;
    const rules = stickerRulesOf(c);
    const ids = []; let missed = 0;
    for (const src of list.slice(0, 4)) {
      try {
        const inp = AbortSignal && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(8000) } : {};
        const res = await fetchImpl(src, inp);
        if (!res || res.ok === false || (typeof res.status === 'number' && res.status >= 400) || typeof res.arrayBuffer !== 'function') { missed += 1; continue; }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length === 0 || buf.length > STICKER_BYTES_MAX) { missed += 1; continue; }
        const sniffed = sniffImageMediaType(buf);
        const ct = res.headers && typeof res.headers.get === 'function' ? String(res.headers.get('content-type') || '') : '';
        const ctMime = /^image\/(png|jpeg|jpg|gif|webp)/i.test(ct) ? ct.split(';')[0].trim().toLowerCase().replace('image/jpg', 'image/jpeg') : null;
        const mime = sniffed || ctMime;
        if (!mime) { missed += 1; continue; }
        const saved = saveSticker({ root, input: { scope: 'owner', mime, channel: 'qq', source: 'inbound', label: rawLabel, caption: '' }, bytes: buf, now: Date.now(), fsImpl: c.fsImpl, limit: rules.limit, idleDays: rules.idleDays });
        if (saved && saved.ok === true && saved.sticker && typeof saved.sticker.id === 'string' && saved.sticker.id !== '') ids.push(saved.sticker.id);
        else missed += 1;
      } catch { missed += 1; }
    }
    if (ids.length === 0) return { ok: false, why: 'no-image', message: '图片没读下来，没收成' };
    const uniq = [...new Set(ids)];
    return { ok: true, collected: uniq.length, stickerIds: uniq, ...(missed > 0 ? { missed } : {}), message: `收进表情库 ${uniq.length} 张${rawLabel ? `（${rawLabel}）` : ''}` };
  } catch { return { ok: false, why: 'internal', message: '现在收不了表情' }; }
}
function settingsRootOf(config) {
  try {
    const c = plainObj(config) ? config : {};
    if (typeof c.settingsRoot === 'string' && c.settingsRoot.trim() !== '') return c.settingsRoot;
    if (typeof c.root === 'string' && c.root.trim() !== '') return c.root;
  } catch { /* ignore */ }
  return '';
}
/** G08：读取已保存的 B 站登录 cookie（只给看世界/看视频请求用；绝不进日志、账本或响应）。动态现读，登录后立即生效。 */
function savedBiliCookieOf(config) {
  try {
    const c = plainObj(config) ? config : {};
    const root = settingsRootOf(c) || (typeof c.ledgerFile === 'string' && c.ledgerFile !== '' ? path.dirname(c.ledgerFile) : '');
    if (root !== '') {
      const key = loadSecretKey({ root, explicitKey: c.secretKey, fsImpl: c.fsImpl });
      if (key !== undefined) {
        const v = readSecretField({ root, key, field: 'bilibiliCookie', fsImpl: c.fsImpl });
        if (typeof v === 'string' && v.trim() !== '') return v;
      }
      try {
        const oj = JSON.parse(readFileSync(path.join(root, 'owner.json'), 'utf8'));
        if (oj && typeof oj.cookie === 'string' && oj.cookie.trim() !== '') return oj.cookie;
      } catch { /* 无旧登录态 */ }
    }
    try {
      if (c.loginManager && typeof c.loginManager.biliCookie === 'function') {
        const v = c.loginManager.biliCookie();
        if (typeof v === 'string' && v.trim() !== '') return v;
      }
    } catch { /* 登录管理器不可用 */ }
  } catch { /* fail-closed：读不到 cookie 就按未登录采集 */ }
  return '';
}
/** ownerId 口径：一个字段可写多个主人号（逗号/空白/分号分隔）；列表解析走 ownerids.ownerIdsOf，primary 取第一个。 */
function primaryOwnerId(v) { return primaryOwnerIdOf(v); }
/** 设置文件里 qq.ownerId（含旧 channels.qq.ownerId 初值）的兜底读取；返回主人号数组，坏文件/无文件 → []。 */
function settingsQqOwnerIdsOf(c) {
  try {
    const root = settingsRootOf(c);
    if (root === '') return [];
    const fsi = plainObj(c.fsImpl) ? c.fsImpl : null;
    const raw = fsi && typeof fsi.readFileSync === 'function' ? fsi.readFileSync(settingsFile(root), 'utf8') : readFileSync(settingsFile(root), 'utf8');
    const obj = JSON.parse(raw);
    if (!plainObj(obj)) return [];
    if (plainObj(obj.qq) && obj.qq.ownerId !== undefined) return ownerIdsOf(obj.qq.ownerId);
    if (plainObj(obj.channels) && plainObj(obj.channels.qq) && obj.channels.qq.ownerId !== undefined) return ownerIdsOf(obj.channels.qq.ownerId);
  } catch { /* ignore */ }
  return [];
}
/** 渠道全关（缺 qq / enabled 非 true / wsUrl 空）→ null，调用方不得碰连接。
 * 显式 config.qq（宿主注入/测试）优先；否则从设置存储的 qq 组（含加密令牌）解析；旧 channels.qq 由 readSettingsStore 提供非秘密初值。
 * 注意：此处的凭据（accessToken）绝不外带进 deps、HTTP 响应或错误文案。 */
function qqConfig(config, opts = {}) {
  try {
    const c = plainObj(config) ? config : {};
    const explicit = plainObj(c.qq) ? c.qq : null;
    if (explicit && (Object.prototype.hasOwnProperty.call(explicit, 'enabled') || Object.prototype.hasOwnProperty.call(explicit, 'wsUrl') || Object.prototype.hasOwnProperty.call(explicit, 'WebSocket') || Object.prototype.hasOwnProperty.call(explicit, 'timers'))) {
      if (explicit.enabled !== true) return null;
      const wsUrl = explicit.wsUrl;
      if (typeof wsUrl !== 'string' || wsUrl.trim() === '') return null;
      return explicit;
    }
    const root = settingsRootOf(c);
    if (root !== '') {
      const key = typeof opts.secretKey === 'string' && opts.secretKey !== '' ? opts.secretKey : loadSecretKey({ root, explicitKey: c.secretKey, fsImpl: c.fsImpl });
      const r = readSettingsStore({ root, fsImpl: c.fsImpl, secretKey: key });
      if (r.ok) {
        const q = r.settings.qq;
        if (q.enabled === true && typeof q.bridgeUrl === 'string' && q.bridgeUrl.trim() !== '') {
          const token = key ? (readSecretField({ root, key, field: 'accessToken', fsImpl: c.fsImpl }) || '') : '';
          const ownerIds = ownerIdsOf(q.ownerId);
          const owner = ownerIds[0];
          const accountId = typeof q.accountId === 'string' && q.accountId.trim() !== '' ? q.accountId.trim() : undefined;
          return { enabled: true, wsUrl: q.bridgeUrl.trim(), accessToken: token, ownerId: owner, ownerIds, accountId };
        }
      }
    }
    const legacy = plainObj(c.channels) && plainObj(c.channels.qq) ? c.channels.qq : null;
    if (legacy && legacy.enabled === true && typeof legacy.wsUrl === 'string' && legacy.wsUrl.trim() !== '') {
      const out = { ...legacy, enabled: true, wsUrl: legacy.wsUrl.trim() };
      const ownerIds = ownerIdsOf(legacy.ownerId);
      const owner = ownerIds[0];
      if (owner !== undefined) { out.ownerId = owner; out.ownerIds = ownerIds; }
      return out;
    }
    return null;
  } catch { return null; }
}

/** core-235 G0（A10，2026-12-20 裁决）：QQ 入站策略由哪来。真实真机 config 带 settingsRoot → 读 <root>/config.json 的 speech；
 * 无 settingsRoot 才看内存 config.settings.speech。读不到/文件缺失/坏 JSON/读异常/settings 或 speech 结构坏 → null（安全默认 drop）。
 * settings 有效时 strangerPrivate 按 settingsschema 归一化（复用 readSettings）：缺省/undefined/坏值 → 默认 false（完全不认识的陌生私聊不理），显式 true 才放行
 * ——与设置页显示一致。其它字段（groupWhitelist/groupLevels/sisterIds）原样返回，映射不变。不回传 secret；不放宽 qqConfig。 */
function settingsSpeechOf(c) {
  try {
    const root = c.settingsRoot;
    let sp;
    if (typeof root === 'string' && root.trim() !== '') {
      const fsi = plainObj(c.fsImpl) ? c.fsImpl : null;
      const raw = fsi && typeof fsi.readFileSync === 'function' ? fsi.readFileSync(settingsFile(root), 'utf8') : readFileSync(settingsFile(root), 'utf8');
      const obj = JSON.parse(raw);
      if (!plainObj(obj) || (obj.speech !== undefined && !plainObj(obj.speech))) return null;
      sp = obj.speech ?? {};
    } else {
      if (!plainObj(c.settings) || (c.settings.speech !== undefined && !plainObj(c.settings.speech))) return null;
      sp = c.settings.speech ?? {};
    }
    const strangerPrivate = readSettings({ speech: { strangerPrivate: sp.strangerPrivate } }).settings.speech.strangerPrivate;
    return { ...sp, strangerPrivate };
  } catch { return null; }
}
/** settings.speech → speechpolicy/groupDeliveryVerdict 可用的 policy 覆盖（冷却/静默/群每日上限/熟人开关/每轮上限）。 */
export function speechPolicyFromSettings(settings) {
  const sp = plainObj(settings) && plainObj(settings.speech) ? settings.speech : null;
  if (sp === null) return {};
  // G14：HH:MM 换算成分钟并同时保留整点字段；静默判定优先用 quietStartMin/quietEndMin。
  const minuteOf = (hhmm) => {
    const m = /^(\d{2}):(\d{2})$/.exec(typeof hhmm === 'string' ? hhmm : '');
    if (!m) return undefined;
    const h = Number(m[1]), mi = Number(m[2]);
    return h >= 0 && h <= 23 && mi >= 0 && mi <= 59 ? h * 60 + mi : undefined;
  };
  const out = {};
  if (Number.isInteger(sp.ownerCooldownMin)) out.ownerCooldownMin = sp.ownerCooldownMin;
  if (Number.isInteger(sp.othersCooldownMin)) out.othersCooldownMin = sp.othersCooldownMin;
  if (Number.isInteger(sp.groupDailyLimit)) out.groupDailyMax = sp.groupDailyLimit;
  if (Number.isInteger(sp.perRoundMax)) out.perRoundMax = sp.perRoundMax;
  const qs = minuteOf(sp.quietStart), qe = minuteOf(sp.quietEnd);
  if (qs !== undefined) { out.quietStartHour = Math.floor(qs / 60); out.quietStartMin = qs; }
  if (qe !== undefined) { out.quietEndHour = Math.floor(qe / 60); out.quietEndMin = qe; }
  if (typeof sp.acquaintanceEnabled === 'boolean') out.acquaintanceEnabled = sp.acquaintanceEnabled;
  if (typeof sp.neverProactiveStrangers === 'boolean') out.strangerProactive = sp.neverProactiveStrangers !== true;
  return out;
}
/** core-235 G0（A10）：settings.speech → createQqInboundHandler 的 deps 字段（纯读取、每次入站现算，保存设置后即生效）。
 * groupWhitelist 是唯一群准入名单：每个白名单群 → groupAccess[gid]={access,level}（quiet=只应 @ → mention-only；
 * balanced/lively → active）。总开关 groupRandom 默认关：所有白名单群只接点名；打开后按每群参与度随机，level 缺省/非法回落 balanced。
 * 非白名单群即使 groupLevels 有值也不放行。
 * sisterIds → sisterIds；strangerPrivate 经 settingsSpeechOf 按 schema 归一（缺省 false、显式 true 才放行陌生私聊）。
 * config 顶层显式同名字段（allowStrangerPrivate/sisterIds/groupAccess）优先于设置映射；allowedPersons/ownAccountIds/groupPolicy/ownerId
 * 无设置对应项，仍原样取 config 顶层（qq.ownerId 兜底）；占位 ownerId 仍是 other/drop 口径，不做真假 QQ 号校验或改写。 */
export function qqInboundPolicy(config) {
  let c = {};
  try { c = plainObj(config) ? config : {}; } catch { c = {}; }
  const sp = settingsSpeechOf(c);
  let mapped = {};
  if (sp) {
    const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim() !== '') : []);
    const levels = plainObj(sp.groupLevels) ? sp.groupLevels : {}, groupAccess = {}, randomOn = sp.groupRandom === true;
    for (const gid of list(sp.groupWhitelist)) {
      if (['__proto__', 'constructor', 'prototype'].includes(gid)) continue;
      const raw = Object.prototype.hasOwnProperty.call(levels, gid) ? levels[gid] : null;
      const level = randomOn ? (PARTICIPATION_LEVELS.includes(raw) ? raw : 'balanced') : 'quiet';
      groupAccess[gid] = { access: level === 'quiet' ? 'mention-only' : 'active', level };
    }
    mapped = { allowStrangerPrivate: sp.strangerPrivate === true, sisterIds: list(sp.sisterIds), groupAccess };
  }
  const pick = (k) => (c[k] !== undefined ? c[k] : mapped[k]);
  const ownerIds = (() => {
    const topAll = ownerIdsOf(c.ownerIds);
    if (topAll.length > 0) return topAll;
    const topOne = ownerIdsOf(c.ownerId);
    if (topOne.length > 0) return topOne;
    const qq = plainObj(c.qq) ? c.qq : null;
    if (qq) {
      const qqAll = ownerIdsOf(qq.ownerIds);
      if (qqAll.length > 0) return qqAll;
      const qqOne = ownerIdsOf(qq.ownerId);
      if (qqOne.length > 0) return qqOne;
    }
    return settingsQqOwnerIdsOf(c);
  })();
  return {
    ownerId: ownerIds[0] ?? null, ownerIds,
    allowedPersons: c.allowedPersons, allowStrangerPrivate: pick('allowStrangerPrivate'),
    sisterIds: pick('sisterIds'), ownAccountIds: c.ownAccountIds,
    groupAccess: pick('groupAccess'), groupPolicy: c.groupPolicy,
  };
}

/** wire/7a hot：入站消息落账成功后，对这条入站正文跑 scanHotEntities（实体来自账本 entity:<名> 标签）。
 *  命中则在账本只追加一条 hot 记录（每个命中实体一条，id 稳定可幂等）：type think / action think / source system /
 *  audience 继承该入站事件（同一 ACL，不把群聊或别人私聊的内容抄进 owner scope）/ taint untrusted；
 *  tags 带 hot-entity 与 hot-entity:<实体>，refs = [入站事件 id, ...该实体的相关旧事 id]。
 *  不触模型、不回发、不叫醒；后续由 perch:hot 只读动态上下文（按 reader 可见集）消费。永不抛。 */
function appendHotRecords(ledger, view, writtenRecords) {
  const isRec = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  let wrote = false;
  try {
    for (const rec of writtenRecords) {
      if (!isRec(rec) || rec.type !== 'utterance' || typeof rec.body !== 'string' || rec.body.trim() === '') continue;
      if (!isRec(rec.source) || rec.source.kind === 'her') continue; // 自回流是她自己说的，不算入站热线索
      let scan = null;
      try {
        // S4 BLOCK 修复：① 扫描集排除本次入站事件自身（避免自引用旧事）；② 只看「同受众或 public」的事件，
        // 不把 owner 私有 / 别的私聊的事件 id、实体名、标签带进低权限或异域 audience 的 hot 记录。
        let audKey = null;
        try { audKey = JSON.stringify(rec.audience); } catch { audKey = null; }
        const scoped = view.events.filter((e) => {
          if (!isRec(e) || e.id === rec.id) return false;
          if (isRec(e.audience) && e.audience.kind === 'public') return true;
          try { return audKey !== null && JSON.stringify(e.audience) === audKey; } catch { return false; }
        });
        scan = scanHotEntities(scoped, rec.body);
      } catch { scan = null; }
      const hits = scan && Array.isArray(scan.hits) ? scan.hits : [];
      for (let i = 0; i < hits.length; i += 1) {
        const hit = hits[i];
        if (!isRec(hit) || typeof hit.entity !== 'string' || hit.entity === '') continue;
        const id = `hot:${rec.id}:${i}`;
        if (view.ids.has(id)) continue;
        const refs = [rec.id];
        for (const rel of Array.isArray(hit.events) ? hit.events : []) {
          if (isRec(rel) && typeof rel.id === 'string' && rel.id !== '' && !refs.includes(rel.id)) refs.push(rel.id);
        }
        const tags = ['hot-entity', `hot-for:${rec.id}`, `hot-entity:${hit.entity}`];
        for (const name of Array.isArray(hit.names) ? hit.names : []) {
          if (typeof name === 'string' && name !== '' && !tags.includes(`hot-name:${name}`)) tags.push(`hot-name:${name}`);
        }
        try {
          const written = ledger.append({
            id, turn_id: 'hot', type: 'think', action: 'think', ts: rec.ts, recorded_at: rec.ts,
            body: '入站消息提到一个熟名字，相关的旧事见这条记录引用的条目。', refs, tags, fidelity: 'summary',
            source: { kind: 'system', person_id: null }, audience: rec.audience, taint: 'untrusted', taint_refs: [rec.id],
          });
          view.ids.add(written.id); view.events.push(written); wrote = true;
        } catch { /* 单条 hot 记录写失败不影响入站落账与其他命中 */ }
      }
    }
  } catch { /* hot 扫描任何异常都不进 WS 回调 */ }
  return wrote;
}

/** G09：当前是否在她的醒着时段（day.windowStart/windowEnd，缺省/坏值回落默认 08:00–23:00）。 */
function awakeNowOfSettings(config) {
  try {
    const cur = currentSettingsOf(config);
    const settings = cur && cur.ok === true ? cur.settings : readSettings({}).settings;
    const win = schedulePolicyFromSettings(settings).window;
    if (!win || !Number.isInteger(win.start) || !Number.isInteger(win.end)) return true;
    const nd = new Date();
    const endMin = win.end === 1440 ? 0 : win.end; // G13：跨夜/相等窗口；24:00 视为 0 点边界
    return windowAllowsAt('home', nd.getHours() * 60 + nd.getMinutes(), { startMin: win.start, endMin });
  } catch { return true; }
}
function autoReplyStatusOf(res) {
  try {
    if (!res || typeof res !== 'object') return 'unknown';
    if (res.selfLoop === true) return 'unknown';
    if (res.status === 'sent' || res.status === 'failed' || res.status === 'unknown') return res.status;
    if (res.ok === false) return 'failed';
    if (res.ok === true) return res.confirmed === true ? 'sent' : 'unknown';
    return 'unknown';
  } catch { return 'unknown'; }
}
/** G09：QQ 自动回复也写投递账（speech-intent / delivery-attempt / delivery-result，tag auto-reply），
 *  记录对象优先认领原来的入站 recordId，每次实际发送生成一对唯一 toolUseId（重试各自结算）。永不抛。 */
export function autoReplyDeliveryRecorder(file, now = () => new Date(), opts = {}) {
  const o = opts !== null && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  // P4-F1：可信接线给了实例 id（或显式 f1）→ 共同业务键 + 锁内领取；旧调用（无 opts）保持原口径。
  const f1On = o.f1 === true || (typeof o.instanceId === 'string' && o.instanceId !== '');
  const latest = new Map();
  const stamp = () => {
    try {
      const v = typeof now === 'function' ? now() : new Date();
      const d = v instanceof Date ? v : new Date(v);
      return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString();
    } catch { return new Date().toISOString(); }
  };
  const append = (id, type, body, tags, audience, ts) => {
    try {
      if (typeof file !== 'string' || file === '') return;
      openLedger({ file }).append({
        id, turn_id: 'auto-reply', type, action: 'say', ts, recorded_at: ts, body, refs: [],
        tags, fidelity: 'original', source: { kind: 'her', person_id: null }, audience,
        taint: null, taint_refs: [],
      });
    } catch { /* 单条投递账写失败不影响发送 */ }
  };
  const safeAutoText = (text) => {
    try {
      const guarded = guardOutgoingText(text);
      return guarded && guarded.blocked !== true && typeof guarded.text === 'string' ? guarded.text : '[blocked]';
    } catch { return '[blocked]'; }
  };
  return function onAutoReplyDelivery(evt) {
    try {
      if (evt === null || typeof evt !== 'object' || Array.isArray(evt)) return;
      const recordId = typeof evt.recordId === 'string' && evt.recordId !== '' ? evt.recordId : null;
      const target = evt.target;
      if (recordId === null || target === null || typeof target !== 'object' || Array.isArray(target)) return;
      let audience = null;
      if (target.kind === 'owner' && target.id === null) audience = { kind: 'owner', id: null };
      else if ((target.kind === 'person' || target.kind === 'group') && typeof target.id === 'string' && target.id.trim() !== '') audience = { kind: target.kind, id: target.id.trim() };
      if (audience === null) return;
      const text = typeof evt.text === 'string' ? evt.text : '';
      if (f1On) {
        if (evt.phase === 'attempt') {
          const safe = safeAutoText(text);
          const claim = claimDelivery({
            file, instanceId: o.instanceId, channel: typeof evt.channel === 'string' && evt.channel !== '' ? evt.channel : (typeof o.channel === 'string' && o.channel !== '' ? o.channel : 'qq'),
            accountId: evt.accountId ?? o.accountId ?? null, target: audience,
            inboundKey: typeof evt.inboundKey === 'string' && evt.inboundKey !== '' ? evt.inboundKey : null,
            inboundKeys: Array.isArray(evt.inboundKeys) ? evt.inboundKeys : [],
            sourceIds: Array.isArray(evt.sourceIds) && evt.sourceIds.length > 0 ? evt.sourceIds : [recordId],
            purpose: 'reply', text: safe, turnId: 'auto-reply', now: stamp(), audience, tags: ['auto-reply'],
            lockOptions: o.lockOptions,
            // P4-F2：自动回复是新的决定，可重新审视“仅登记未尝试”的根；停止/撤权在账本锁内复验（目标交给回调）。
            reexamine: true,
            isStopped: typeof o.isStopped === 'function' ? (events) => { try { return o.isStopped(events, { target: audience, recordId, accountId: evt.accountId ?? o.accountId ?? null }) === true; } catch { return true; } } : undefined,
          });
          if (!claim.ok || claim.action !== 'send') { latest.delete(recordId); return { send: false, f1: true, why: claim.why ?? 'not-claimed', outcome: claim.outcome }; }
          latest.set(recordId, { claim, audience });
          if (latest.size > 500) { const k = latest.keys().next().value; if (k !== undefined) latest.delete(k); }
          return { send: true, f1: true };
        }
        if (evt.phase === 'result') {
          const cur = latest.get(recordId);
          if (!cur || !cur.claim) return;
          const status = autoReplyStatusOf(evt.result);
          let retcode = null;
          try { if (status === 'failed' && evt.result && evt.result.retcode !== undefined && evt.result.retcode !== null) retcode = evt.result.retcode; } catch { /* 忽略 */ }
          const fin = finishDelivery({ file, claim: cur.claim, status, retcode, now: stamp(), accountId: evt.accountId ?? o.accountId ?? null, audience: cur.audience });
          if (status === 'sent') latest.delete(recordId);
          return { f1: true, recorded: fin.ok === true, outcome: fin.ok === true && typeof fin.outcome === 'string' ? fin.outcome : 'delivery_unknown', ...(fin.duplicate === true ? { duplicate: true } : {}) };
        }
        return;
      }
      if (evt.phase === 'attempt') {
        // 投递账同样不落未过出站闸的原始文本（秘密硬禁会 block，软规则降级/打码）。
        const safeText = safeAutoText(text);
        const base = `auto-reply:${recordId}:${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        latest.set(recordId, { base, audience });
        if (latest.size > 500) { const k = latest.keys().next().value; if (k !== undefined) latest.delete(k); }
        const ts = stamp();
        append(`${base}:intent`, 'speech-intent', safeText, ['auto-reply'], audience, ts);
        append(`${base}:attempt`, 'delivery-attempt', safeText, ['auto-reply'], audience, ts);
      } else if (evt.phase === 'result') {
        const cur = latest.get(recordId);
        if (!cur || !cur.base) return;
        const status = autoReplyStatusOf(evt.result);
        const outcome = speechOutcomeOfDelivery(status) ?? 'delivery_unknown';
        const tags = ['auto-reply'];
        try { if (status === 'failed' && evt.result && evt.result.retcode !== undefined && evt.result.retcode !== null) tags.push(`retcode:${evt.result.retcode}`); } catch { /* 忽略 */ }
        append(`${cur.base}:result`, 'delivery-result', `outcome:${outcome}`, tags, cur.audience, stamp());
        if (status === 'sent') latest.delete(recordId);
      }
    } catch { /* 自动回复投递账永不外抛；F1 已启用时回明确拒绝/未落账，避免 qqwake 回落旧重试 */ return f1On ? { f1: true, send: false, recorded: false, why: 'recorder-failed' } : undefined; }
  };
}
/** core-234（A3）：QQ 入站只落账的 onEvent。事件原样交 inboundflow.ingestInbound（准入/notice/自回流全按既有口径），
 * 只把返回的合法 events 经账本追加；落账前按事件 id（由 messageDedupeKey / noticeDedupeKey 派生）对照账本已有 id 保证幂等。
 * 账本只追加，缓存以 tail().bytes / self_hash 判鲜，重启或别的实例写入后自动重读账本。
 * wire/7a：落账成功后对入站消息调 scanHotEntities，命中再追加 hot 记录（appendHotRecords；见上）。
 * 永不抛（异常全吞）、不触发模型、不回发、不添加昵称/群名片字段（source 等字段原样保留，交给 B8）。 */
export function createQqInboundHandler(config, qqState = null) {
  let cache = null;
  const isRec = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const ledgerView = (file) => {
    const tail = openLedger({ file }).tail();
    if (tail.partial) throw new Error('ledger-partial');
    if (cache !== null && cache.bytes === tail.bytes && cache.hash === tail.self_hash) return cache;
    const events = readEventsCached(file), ids = new Set();
    for (const ev of events) if (isRec(ev) && typeof ev.id === 'string') ids.add(ev.id);
    cache = { bytes: tail.bytes, hash: tail.self_hash, ids, events };
    return cache;
  };
  return function onQqInbound(event) {
    try {
      const c = isRec(config) ? config : {};
      const file = typeof c.ledgerFile === 'string' && c.ledgerFile !== '' ? c.ledgerFile : null;
      if (file === null || !isRec(event)) return null;
      const state = isRec(qqState) ? qqState : {};
      const before = ledgerView(file);
      // 键里的账号以消息实际所属账号（adapter 的 self_id）为准，缺了才用配置账号：同一 messageId 两个账号仍是两条。
      const rawAcc = event.accountId;
      const accountId = typeof rawAcc === 'string' && rawAcc !== '' ? rawAcc
        : (typeof rawAcc === 'number' && Number.isFinite(rawAcc) ? String(rawAcc) : (state.accountId ?? null));
      // G10：显式期望账号与入站事件的 self_id/accountId 不符时直接丢弃，不落账不唤醒。
      const expectedRaw = (() => {
        try {
          const qq = isRec(c.qq) ? c.qq : {};
          const v = c.expectedAccountId ?? qq.expectedAccountId ?? c.accountId ?? qq.accountId;
          if (typeof v === 'string' && v.trim() !== '') return v.trim();
          if (typeof v === 'number' && Number.isFinite(v)) return String(v);
        } catch { /* 忽略 */ }
        return null;
      })();
      if (expectedRaw !== null && (accountId === null || String(accountId).trim() !== expectedRaw)) return null;
      // G02：每条入站消息生成一个 0≤roll<1 的随机数，供群参与度闸（balanced/lively）使用；state.random 仅测试可注入。
      const rollNow = (() => {
        try { if (typeof state.random === 'function') { const v = state.random(); if (typeof v === 'number' && Number.isFinite(v)) return v; } } catch { /* 回退真随机 */ }
        return Math.random();
      })();
      const deps = {
        channel: 'qq', accountId,
        ...qqInboundPolicy(c), // A10：settings.speech → allowStrangerPrivate/sisterIds/groupAccess（顶层显式优先）
        events: before.events, now: () => new Date(), roll: rollNow,
        // G09：半熟人/名单内非主人私聊按她的醒着时段判断；测试可注入 state.awakeNow。
        awakeNow: typeof state.awakeNow === 'function' ? state.awakeNow : () => awakeNowOfSettings(c),
      };
      const r = ingestInbound({ msg: event, deps });
      const records = r && Array.isArray(r.events) ? r.events : [];
      if (records.length === 0) return null;
      const ledger = openLedger({ file });
      const writtenNow = [];
      for (const rec of records) {
        try {
          if (!isRec(rec) || typeof rec.id !== 'string' || rec.id === '' || before.ids.has(rec.id)) continue;
          if (!validateEvent(rec).ok) continue;
          // G24：跨进程按事件 id 只写一次；别的实例已写同 id 时返回 null，按重复处理不重复扫热实体/唤醒。
          const written = ledger.appendUnique(rec);
          if (written === null) { before.ids.add(rec.id); continue; }
          before.ids.add(rec.id); before.events.push(written); writtenNow.push(written);
        } catch { /* 单条写失败不回滚、不外抛 */ }
      }
      if (writtenNow.length > 0) {
        // 只对这次真的落进账本的入站消息扫热实体；重复投递（没写新东西）不重复扫。
        try { appendHotRecords(ledger, before, writtenNow); } catch { /* hot 失败不影响入站落账 */ }
        const after = ledger.tail();
        cache = { bytes: after.bytes, hash: after.self_hash, ids: before.ids, events: before.events };
        // QQ 唤醒：只在这次真落了入站话音（wake:true）且宿主注入了 onWake 时叫醒她；不 await、失败不影响落账。
        if (r && r.wake === true && typeof state.onWake === 'function') {
          try {
            const out = state.onWake({ records: writtenNow, result: r, event });
            if (out && typeof out.catch === 'function') out.catch(() => {});
          } catch { /* 唤醒失败不影响入站落账 */ }
        }
      }
    } catch { /* 入站记账任何异常都不进 WS 回调 */ }
    return null;
  };
}

/** A15：叫醒调度用的本地时区偏移（相对 UTC 的分钟，东八区 480）。config.timeZone（IANA）优先，缺失/无效回落系统本地时区；永不抛。 */
function wakeTzOffsetMin(config) {
  try {
    const tz = plainObj(config) && typeof config.timeZone === 'string' && config.timeZone.trim() !== '' ? config.timeZone.trim() : null;
    if (tz !== null) {
      const whole = Math.floor(Date.now() / 1000) * 1000;
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(whole));
      const p = {}; for (const x of parts) if (x.type !== 'literal') p[x.type] = Number(x.value);
      if ([p.year, p.month, p.day, p.hour, p.minute, p.second].every(Number.isFinite)) {
        const off = Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole) / 60000);
        if (off >= -720 && off <= 840) return off;
      }
    }
  } catch { /* 回落系统时区 */ }
  try { const o = -new Date().getTimezoneOffset(); return Number.isFinite(o) ? o : 0; } catch { return 0; }
}

/** core-235 G2（A4）：启动补写中断的 wake 领取（schedulehost.interruptedClaims）——挂载时从真实账本只读扫描本实例
 * （config.ledgerFile + config.instanceId）的 wake-opportunity，没有 wake-outcome 的领取按日补写 outcome:interrupted。
 * 已有 outcome 的不重写（重复 apply 幂等）；别的实例/日期不动；坏账本/写失败吞掉、不阻断挂载。返回补写条数。
 * A15：mount 在其后挂 createWakeRuntime（60s tick，清理并进既有 disposer）；createUserMessage 只认显式注入，拿不到由 runtime 自己 skip host-unavailable。 */
export function recoverInterruptedWakes(config) {
  let written = 0;
  try {
    const c = plainObj(config) ? config : {};
    const file = typeof c.ledgerFile === 'string' && c.ledgerFile !== '' ? c.ledgerFile : null;
    const instanceId = typeof c.instanceId === 'string' && c.instanceId !== '' ? c.instanceId : null;
    if (file === null || instanceId === null) return 0;
    const events = readEvents(file);
    if (!Array.isArray(events) || events.length === 0) return 0;
    const tag = `instance:${instanceId}`, dates = new Set();
    for (const e of events) {
      try {
        if (plainObj(e) && e.type === 'wake-opportunity' && Array.isArray(e.tags) && e.tags.includes(tag)) {
          for (const t of e.tags) if (typeof t === 'string' && t.startsWith('date:')) dates.add(t.slice(5));
        }
      } catch { /* 跳过坏项 */ }
    }
    if (dates.size === 0) return 0;
    const ledger = openLedger({ file });
    for (const date of dates) {
      for (const { event } of interruptedClaims(events, { date, instanceId })) {
        try {
          if (!plainObj(event) || !validateEvent(event).ok) continue;
          ledger.append(event);
          written += 1;
        } catch { /* 单条写失败不阻断其它 */ }
      }
    }
  } catch { return written; }
  return written;
}

/** 工具外发统一入口：perch_say 的 payload → qqclient envelope → delivery result。
 * client.sendEnvelope 返回 {ok:true, result:{status,...}} 或 {ok:false, why}；
 * 只有 r.ok && r.result 才把 result 原样交回 toolsay（deliveryStatusOf 读 status）。 */
/** 群聊出站 @：从当前账本取该群已知成员的名字/群名片与 QQ 号映射；不读不到就退回纯文本。 */
function groupMentionMembersOf(config, groupId) {
  try {
    const file = config && typeof config.ledgerFile === "string" ? config.ledgerFile : "";
    const gid = typeof groupId === "string" ? groupId.trim() : "";
    if (file === "" || gid === "") return [];
    const cards = groupCards(currentEpochEvents(readEventsCached(file)), gid);
    if (!cards || cards.ok !== true || !Array.isArray(cards.cards)) return [];
    return cards.cards.map((c) => ({ id: c.personId, names: [c.nickname, c.card].filter((x) => typeof x === "string" && x.trim() !== "") }));
  } catch { return []; }
}

/** 把只有 @ 段、没有正文的气泡并到相邻气泡，避免整条 @ 变成无正文消息而被入站丢弃。 */
function mergeMentionOnlyPlans(plans) {
  for (let i = 0; i < plans.length; i += 1) {
    const p = plans[i];
    if (!p) continue;
    const hasText = p.some((s) => s.type === "text" && typeof s.data?.text === "string" && s.data.text.trim() !== "");
    const hasAt = p.some((s) => s.type === "at");
    if (hasText || !hasAt) continue;
    if (i + 1 < plans.length && plans[i + 1]) { plans[i + 1] = [...p, ...plans[i + 1]]; plans[i] = null; }
    else if (i > 0 && plans[i - 1]) { plans[i - 1] = [...plans[i - 1], ...p]; plans[i] = null; }
  }
  return plans.filter(Boolean);
}

export async function hostSend(qqState, config, payload) {
  try {
    const client = qqState && qqState.client;
    if (!client || typeof client.sendEnvelope !== 'function') return { ok: false, why: 'no-transport' };
    const c = config || {};
    const aud = payload && typeof payload === 'object' ? payload.audience : null;
    const kind = aud && typeof aud === 'object' ? aud.kind : null;
    const audId = aud && typeof aud === 'object' ? aud.id : null;
    let scope = null;
    if (kind === 'group' || kind === 'person') {
      const id = audId === null || audId === undefined ? '' : String(audId).trim();
      if (id !== '') scope = (kind === 'group' ? 'group:' : 'private:') + id;
    } else if (kind === 'owner') {
      const oid = c.ownerId ?? (qqState && qqState.ownerId) ?? 'owner';
      const id = oid === null || oid === undefined ? '' : String(oid).trim();
      if (id !== '') scope = 'private:' + id;
    }
    if (scope === null) return { ok: false, why: 'bad-target' };
    const groupId = kind === 'group' ? String(audId ?? '').trim() : '';
    const rawText = payload && typeof payload === 'object' ? payload.text : undefined;
    if (typeof rawText !== 'string') return { ok: false, why: 'empty' };
    const mentionMembers = groupId !== '' && rawText.includes('@') ? groupMentionMembersOf(c, groupId) : [];
    // 出站图片标记（独占一行的 `[图片]media/...`）先拆出来读成 OneBot image 段；剩余文字再过隐私闸/出站链。
    // 图可能在数据根 media/（旧位置），也可能在她的工作台 media/（comfy 按会话 cwd 落盘）；两处都按同一套 media 边界校验。
    const outRoot = herRootOf(c);
    const outRoots = [outRoot, outRoot ? herWorkspaceDir(outRoot) : null].filter((x) => typeof x === 'string' && x !== '');
    const media = prepareOutboundImages(rawText, { roots: outRoots });
    const text = media.text;
    const hasCaption = text.trim() !== '';
    if (!hasCaption && media.images.length === 0) return { ok: false, why: media.issues.length > 0 ? (media.issues[0].why || 'image-missing') : 'empty' };
    let outgoingText = '';
    if (hasCaption) {
      // A1：hostSend 是最后兜底——任何绕过 perch_say 的直连云 client 也先过成品闸：硬禁 block（不发）、软规则降级、提示词回声打码。
      // 提示词片段只认调用方随 payload 带来的可选 promptFragments（兼容别名 echoFragments）；非数组/坏项由 scrubEcho 忽略。
      let guarded;
      try {
        const fragments = payload.promptFragments !== undefined ? payload.promptFragments : payload.echoFragments;
        guarded = guardOutgoingText(text, { fragments });
      } catch {
        guarded = { blocked: true, action: 'block', reasons: ['internal-error'], text: '', audit: { kind: 'outgate', action: 'block', reasons: ['internal-error'], chars: typeof text === 'string' ? text.length : 0, sample: '' } };
      }
      if (guarded.blocked) {
        reportOutboundAudit(c.onOutboundAudit, guarded.audit);
        return { ok: false, why: 'outgate-blocked', reasons: guarded.reasons.slice() };
      }
      // core-235 G1：A1 放行后接出站链增量（跨人检测默认生效；payload 带了 refs 时走 outboundflow 全链）。失败关闭不发。
      let ledgerEvents = [];
      try { if (typeof c.ledgerFile === 'string' && c.ledgerFile !== '') ledgerEvents = currentEpochEvents(readEventsCached(c.ledgerFile)); } catch { reportOutboundAudit(c.onOutboundAudit, guarded.audit); return { ok: false, why: 'outbound-pool-unavailable' }; }
      let nowMs = NaN; try { nowMs = typeof c.now === 'function' ? c.now() : Date.now(); } catch { nowMs = NaN; }
      const ownerId = c.ownerId ?? (qqState && qqState.ownerId);
      // 仅主人私聊与姐妹名单私聊豁免跨人隐私检测；熟人/陌生人私聊和群聊仍检测（outgate 秘密硬禁/脱敏/回声打码保留）。
      let sisterIds = [];
      try { sisterIds = qqInboundPolicy(c).sisterIds; } catch { sisterIds = []; }
      const exempt = isCrossAudienceExempt(aud, sisterIds, ownerId);
      const pool = exempt ? [] : outboundPoolOf(ledgerEvents, { now: nowMs, ownerId });
      const adv = advanceOutgoing({
        text: guarded.text,
        audienceKey: exempt ? null : audienceKeyOf(aud, ownerId),
        pool, events: ledgerEvents, refs: payload.refs, target: targetOfAudience(aud, ownerId),
      });
      if (adv.ok !== true) { reportOutboundAudit(c.onOutboundAudit, guarded.audit); return { ok: false, why: 'send-failed' }; }
      reportOutboundAudit(c.onOutboundAudit, adv.text === guarded.text ? guarded.audit : { ...guarded.audit, sample: adv.text.slice(0, 40) });
      outgoingText = adv.text;
    }
    // 纯文字按空行拆成多条气泡发送；带图片的回复保持单条，避免打乱图文顺序。
    let singleSegments = null;
    if (media.images.length === 0 && outgoingText.trim() !== '') {
      const bubbles = splitQqBubbles(outgoingText);
      const plans = mentionMembers.length > 0
        ? mergeMentionOnlyPlans(bubbles.map((b) => mentionSegments(b, mentionMembers)))
        : bubbles.map((b) => [{ type: 'text', data: { text: b } }]);
      if (plans.length > 1) {
        const rawDelay = Number(c.qqBubbleDelayMs);
        const delayMs = Number.isFinite(rawDelay) && rawDelay >= 0 ? rawDelay : QQ_BUBBLE_DELAY_MS;
        const sleep = typeof c.qqBubbleSleep === 'function' ? c.qqBubbleSleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        let lastResult = null;
        for (let i = 0; i < plans.length; i += 1) {
          if (i > 0 && delayMs > 0) {
            try { await sleep(delayMs); }
            catch { return { ok: false, why: 'send-failed', partial: true, sent: i, total: plans.length }; }
          }
          const envelope = { accountId: String(qqState.accountId ?? ''), scope, segments: plans[i] };
          let r;
          try { r = await client.sendEnvelope(envelope); } catch { r = { ok: false, why: 'send-failed' }; }
          if (r && r.ok === true && r.result) {
            if (r.result.status === 'sent') { lastResult = r.result; continue; }
            if (i === 0) return r.result;
            return { ...r.result, partial: true, sent: i, total: plans.length };
          }
          const why = r && typeof r.why === 'string' && r.why !== '' ? r.why : 'send-failed';
          if (i === 0) return { ok: false, why };
          return { ok: false, why, partial: true, sent: i, total: plans.length };
        }
        return lastResult;
      }
      if (plans.length === 1) singleSegments = plans[0];
    }
    const segments = [];
    if (outgoingText.trim() !== '') {
      if (singleSegments !== null) segments.push(...singleSegments);
      else if (mentionMembers.length > 0) segments.push(...mentionSegments(outgoingText, mentionMembers));
      else segments.push({ type: 'text', data: { text: outgoingText } });
    }
    for (const img of media.images) segments.push({ type: 'image', data: { file: img.file } });
    if (segments.length === 0) return { ok: false, why: 'empty' };
    const envelope = { accountId: String(qqState.accountId ?? ''), scope, segments };
    const r = await client.sendEnvelope(envelope);
    if (r && r.ok === true && r.result) return media.issues.length > 0 ? { ...r.result, imageIssues: media.issues.map((x) => x.why) } : r.result;
    return { ok: false, why: r && typeof r.why === 'string' && r.why !== '' ? r.why : 'send-failed' };
  } catch { return { ok: false, why: 'send-failed' }; }
}

/** qq-status 只吐五项布尔：绝不带 accessToken/wsUrl/连接 URL。client.status() 抛则交 getOnly 的 500。 */
function qqStatusOf(qqState) {
  const client = qqState && qqState.client;
  const s = client ? client.status() : null;
  const flag = (k) => !!(s && s[k] === true);
  return { ok: true, status: { connected: flag('connected'), bridge: flag('bridge'), accountOnline: flag('accountOnline'), identityMatch: flag('identityMatch'), canSend: flag('canSend') } };
}

function lookAudienceOf(c) {
  try {
    const conv = c.conversation, aud = c.activeConversation && c.activeConversation.audience;
    if (conv && typeof conv === 'object' && ['owner', 'person', 'group'].includes(conv.kind)) {
      if (conv.kind === 'owner') return { kind: 'owner', id: typeof conv.id === 'string' ? conv.id : null };
      if (typeof conv.id === 'string' && conv.id !== '') return { kind: conv.kind, id: conv.id };
    }
    if (aud && typeof aud === 'object' && ['owner', 'person', 'group', 'public'].includes(aud.kind) && (typeof aud.id === 'string' || aud.id === null)) return { kind: aud.kind, id: aud.id };
  } catch { /* default */ }
  return { kind: 'owner', id: null };
}

/** 看世界默认运行时：真实安装没有注入 look → 用只读采集器（B 站公开只读接口走全局 fetch；抖音走本机 headless Edge/Chromium + <root>/douyin-profile）。
 * 抖音起不来/无 profile/未登录/验证码 → 采集器返回 {ok:false}（toollook → collect-failed），绝不冒充成功。构造时不联网、不拉浏览器。 */
function defaultWorldLookOf(c) {
  const cfg = plainObj(c) ? c : {};
  const fetchImpl = typeof cfg.fetchImpl === 'function' ? cfg.fetchImpl : (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
  const douyinRoot = herRootOf(cfg);
  // 抖音真采集只在真实世界设置（settingsRoot/config.json 或 settings.world）下启用：无设置的嵌入调用/旧单测保持旧口径（douyin → 采集失败），不意外拉本机浏览器。
  let realSettings = false;
  try { const w = worldSettingsOf(cfg); realSettings = w.source === 'file' || w.source === 'memory'; } catch { realSettings = false; }
  return createWorldLook({
    fetchImpl,
    getCookie: () => savedBiliCookieOf(cfg),
    douyin: realSettings ? createDouyinCollector({
      fetchImpl,
      profileDir: douyinRoot ? path.join(douyinRoot, 'douyin-profile') : null,
      browserPath: typeof cfg.douyinBrowserPath === 'string' ? cfg.douyinBrowserPath : '',
      transportFactory: typeof cfg.douyinTransportFactory === 'function' ? cfg.douyinTransportFactory : undefined,
    }) : undefined,
  });
}

/** QQ 当前正在回复的受众 → activeConversation.audience（无 pending 返回 null）。 */
function qqActiveAudienceOf(qqState, exec) {
  try {
    const sid = execSessionKey(exec);
    if (sid === null || !qqState || !qqState.waker || typeof qqState.waker.currentTarget !== 'function') return null;
    const t = qqState.waker.currentTarget(sid);
    if (!t || typeof t !== 'object') return null;
    if (t.kind === 'group' && typeof t.id === 'string' && t.id.trim() !== '') return { kind: 'group', id: t.id.trim() };
    if (t.kind === 'owner') return { kind: 'owner', id: null };
    if (t.kind === 'person' && typeof t.id === 'string' && t.id.trim() !== '') return { kind: 'person', id: t.id.trim() };
  } catch { /* 无当前 QQ 受众 */ }
  return null;
}
/** 真实说话策略输入：小时 + 最近一次她说话/投递距今分钟（账本现读；无记录则不给冷却分钟）。 */
function speechInputOf(c, events, nowMs) {
  try {
    if (plainObj(c.speech) && Object.keys(c.speech).length > 0) return c.speech;
    const nowD = new Date(nowMs);
    const out = { hour: nowD.getHours(), minute: nowD.getHours() * 60 + nowD.getMinutes() };
    let lastMs = null;
    for (const e of Array.isArray(events) ? events : []) {
      try {
        if (!e || typeof e.ts !== 'string') continue;
        const src = e.source;
        const herSpeak = (e.type === 'utterance' && src && src.kind === 'her') || e.type === 'speech-intent';
        if (!herSpeak) continue;
        const tags = Array.isArray(e.tags) ? e.tags : [];
        if (tags.includes('sticker') || tags.includes('suppressed') || tags.includes('deferred')) continue;
        const t = Date.parse(e.ts);
        if (Number.isFinite(t) && t <= nowMs && (lastMs === null || t > lastMs)) lastMs = t;
      } catch { /* 单条跳过 */ }
    }
    if (lastMs !== null) out.sinceLastContactMin = Math.max(0, (nowMs - lastMs) / 60000);
    return out;
  } catch { const d = new Date(nowMs); return { hour: d.getHours(), minute: d.getHours() * 60 + d.getMinutes() }; }
}
/** 群聊策略实时输入：白名单/参与度来自设置映射（groupAccess），冷却与今日已发从账本现读。 */
function groupInputOf(c, audience, events, nowMs, light = false) {
  try {
    const gid = audience && audience.kind === 'group' && audience.id !== null && audience.id !== undefined ? String(audience.id).trim() : '';
    if (gid === '') return undefined;
    const policy = qqInboundPolicy(c);
    const gaMap = plainObj(policy.groupAccess) ? policy.groupAccess : {};
    const hasGa = Object.prototype.hasOwnProperty.call(gaMap, gid) ? gaMap[gid] : (plainObj(gaMap) && (typeof gaMap.access === 'string' || typeof gaMap.level === 'string') ? gaMap : undefined);
    let whitelisted = hasGa !== undefined && hasGa !== null;
    let participation;
    if (typeof hasGa === 'string') participation = hasGa === 'quiet' || hasGa === 'mention-only' ? 'quiet' : 'balanced';
    else if (plainObj(hasGa)) {
      if (hasGa.access === 'ignore') whitelisted = false;
      participation = typeof hasGa.level === 'string' ? hasGa.level : (hasGa.access === 'mention-only' ? 'quiet' : 'balanced');
    }
    const dayStart = new Date(nowMs); dayStart.setHours(0, 0, 0, 0);
    const dayStartMs = dayStart.getTime();
    let lastMs = null, sentToday = 0;
    const delivered = pairDeliveries(events);
    for (const d of delivered) {
      try {
        if (d.outcome !== 'delivered') continue;
        const base = d.attempt ?? d.intent;
        const aud = base && base.audience;
        if (!aud || aud.kind !== 'group' || String(aud.id) !== gid) continue;
        const t = base && typeof base.ts === 'string' ? Date.parse(base.ts) : NaN;
        if (!Number.isFinite(t) || t > nowMs) continue;
        if (lastMs === null || t > lastMs) lastMs = t;
        if (t >= dayStartMs) sentToday += 1;
      } catch { /* 单条跳过 */ }
    }
    for (const e of Array.isArray(events) ? events : []) {
      try {
        if (!e || e.type !== 'utterance' || !e.source || e.source.kind !== 'her' || !e.audience || e.audience.kind !== 'group' || String(e.audience.id) !== gid) continue;
        const t = typeof e.ts === 'string' ? Date.parse(e.ts) : NaN;
        if (!Number.isFinite(t) || t > nowMs) continue;
        if (lastMs === null || t > lastMs) lastMs = t;
        if (t >= dayStartMs) sentToday += 1;
      } catch { /* 单条跳过 */ }
    }
    if (light) return { whitelisted, participation };
    return {
      whitelisted, participation,
      ...(lastMs !== null ? { sinceLastGroupMin: Math.max(0, (nowMs - lastMs) / 60000) } : {}),
      groupSentToday: sentToday,
      hour: new Date(nowMs).getHours(),
      minute: new Date(nowMs).getHours() * 60 + new Date(nowMs).getMinutes(),
    };
  } catch { return undefined; }
}
function toolDeps(config, exec, qqState, lookMemo, refsMemo, hostMedia = null) {
  const c = config || {};
  // workspaceRoot 兼容两种约定：数据根（工具按 <root>/workspace 判断越界，单测用）与真实配置里直接给 <root>/workspace 叶子目录。
  const rawWs = c.workspaceRoot ?? '.';
  const wsAbs = typeof rawWs === 'string' && rawWs !== '' ? path.resolve(rawWs) : null;
  const wsLeaf = wsAbs !== null && path.basename(wsAbs) === 'workspace';
  const ws = wsLeaf ? path.dirname(wsAbs) : rawWs; // 给 isInsideWorkspace / cursor 的根（其下应有 workspace/）
  const wsBase = wsLeaf ? wsAbs : rawWs; // 相对路径基准：真实配置直接落在 workspace 叶子内
  const fn = (key, fallback) => (typeof c[key] === 'function' ? c[key] : fallback);
  // 看世界·读文字/读文件默认运行时：真实安装的 config 通常只有 capabilities/workspaceRoot，没有显式 host。
  // 这里用宿主全局 fetch + workspaceRoot 兜底（显式 c.host 优先）；视频/音频拉取仍只走显式注入，避免把网页 HTML 当视频字幕记成「看过」。
  const hostIn = plainObj(c.host) ? c.host : {};
  const defaultHost = {};
  if (typeof hostIn.workspaceRoot !== 'string' && typeof c.workspaceRoot === 'string' && c.workspaceRoot !== '') defaultHost.workspaceRoot = ws;
  // perch_hear 允许最多 25MB 的音频；默认 runtime 的 256KB 上限会把正常语音文件误判成读不出来。
  if (typeof hostIn.maxBytes !== 'number' || !Number.isFinite(hostIn.maxBytes)) defaultHost.maxBytes = 25 * 1024 * 1024;
  if (typeof hostIn.fetchImpl !== 'function' && (capabilitiesOf(c).web === true || typeof c.fetchImpl === 'function') && typeof (c.fetchImpl ?? globalThis.fetch) === 'function') defaultHost.fetchImpl = c.fetchImpl ?? globalThis.fetch;
  const rt = createToolRuntime({ host: { ...defaultHost, ...hostIn } });
  const pullForTool = async (url, opts) => {
    try {
      const op = opts && typeof opts.operation === 'string' ? opts.operation : 'text';
      if (op === 'video') {
        // world-runtime D：视频默认运行时只认真实 B 站视频（公开字幕轨 / 公开音轨转写）；其它来源明确失败，不拿 HTML 冒充看过。
        if (hostMedia && typeof hostMedia.pullVideo === 'function') return await hostMedia.pullVideo(url, { ...(opts && typeof opts === 'object' ? opts : {}), exec });
        return { ok: false, why: 'not-configured', message: '视频拉取还没有接入' };
      }
      if (op !== 'text') return { ok: false, why: 'not-configured', message: '视频和音频拉取还没有接入' };
      return await rt.pull(url, opts);
    } catch { return { ok: false, why: 'pull-failed', message: '现在拉不了' }; }
  };
  const reader = readerForRequest(null, c)?.reader ?? { viewer: 'guest', instanceId: 'dsh-perch' };
  // 说话策略：settings.speech（config.json / config.settings）映射成 speechpolicy/groupDeliveryVerdict 字段；显式 config.policy / groupPolicy 覆盖之。
  let settingsSpeech = {};
  try { const cur = currentSettingsOf(c); settingsSpeech = cur && cur.ok === true ? speechPolicyFromSettings(cur.settings) : {}; } catch { settingsSpeech = {}; }
  const explicitPolicy = plainObj(c.policy) ? c.policy : null;
  const speechPolicy = explicitPolicy !== null ? { ...settingsSpeech, ...explicitPolicy } : (Object.keys(settingsSpeech).length > 0 ? settingsSpeech : undefined);
  const explicitGroupPolicy = plainObj(c.groupPolicy) ? c.groupPolicy : null;
  const groupPolicy = explicitGroupPolicy !== null ? { ...settingsSpeech, ...explicitGroupPolicy } : (Object.keys(settingsSpeech).length > 0 ? settingsSpeech : undefined);
  // 看世界设置：真实安装读数据根（settingsRoot → root → ledgerFile 所在目录）config.json 的 world 组（每次调用现读 → 保存后下一次调用生效；坏文件 fail-closed）。
  // 无 settingsRoot / settings.world 且推断根里没有 config.json 时保持旧口径：只有显式 c.worldEnabled === false 才关总闸，配额/时段/黑名单沿用调用方注入。
  let world;
  try { world = worldSettingsOf(c); } catch { world = { ok: false, source: 'file', worldEnabled: false, lookQuota: 0, lookWindow: undefined, lookBlacklist: { keywords: [], uploaders: [] }, lookDayLocal: false }; }
  const worldFromSettings = world.source === 'file' || world.source === 'memory';
  // 日期口径与叫醒运行时一致：按 config.timeZone（wakeTzOffsetMin）切日；无设置时保持旧 UTC 口径。
  const lookDay = typeof c.lookDay === 'string' ? c.lookDay : (worldFromSettings ? dayAtOffset(Date.now(), wakeTzOffsetMin(c)) : new Date().toISOString().slice(0, 10));
  let defaultLook = null;
  try {
    if (typeof c.look !== 'function') defaultLook = defaultWorldLookOf(c);
  } catch { defaultLook = async () => ({ ok: false, why: 'not-configured' }); }
  let legacyViewFile;
  try {
    const sroot = typeof c.settingsRoot === 'string' && c.settingsRoot.trim() !== '' ? c.settingsRoot : (typeof c.ledgerFile === 'string' && c.ledgerFile !== '' && path.basename(path.dirname(c.ledgerFile)) === 'ledger' ? path.dirname(path.dirname(c.ledgerFile)) : '');
    if (sroot !== '') legacyViewFile = legacyViewFileOf(sroot);
  } catch { legacyViewFile = undefined; }
  // 表情库：真实安装从 <settingsRoot|stickersRoot>/media/stickers/index.json 现读（导入后即可用）；配置显式注入 stickerLibrary 优先（测试/嵌入）。
  const toolCaps = capabilitiesOf(c);
  const stickerCap = toolCaps.stickers === true || toolCaps.sticker === true;
  const stickerRoot = stickerRootOf(c);
  let stickerLibrary;
  try {
    if (Array.isArray(c.stickerLibrary)) stickerLibrary = c.stickerLibrary;
    else if (typeof stickerRoot === 'string' && stickerRoot !== '') stickerLibrary = loadStickerLibrary({ root: stickerRoot, fsImpl: c.fsImpl });
  } catch { stickerLibrary = undefined; }
  const onStickerUsed = typeof c.onStickerUsed === 'function' ? c.onStickerUsed
    : (typeof stickerRoot === 'string' && stickerRoot !== '' ? (id) => markStickerUsed({ root: stickerRoot, id, now: Date.now(), fsImpl: c.fsImpl }) : undefined);
  const removeStickerById = typeof c.removeSticker === 'function' ? c.removeSticker
    : (typeof stickerRoot === 'string' && stickerRoot !== '' ? (id) => removeSticker({ root: stickerRoot, id, fsImpl: c.fsImpl }) : undefined);
  const collectStickerFromLast = typeof c.collectSticker === 'function' ? c.collectSticker : async ({ label } = {}) => {
    try {
      const sid = execSessionKey(exec);
      const urls = sid !== null && qqState && qqState.inboundImageUrls && typeof qqState.inboundImageUrls.get === 'function' ? (qqState.inboundImageUrls.get(sid) || []) : [];
      return await collectImageUrlsAsStickers(c, urls, { label });
    } catch { return { ok: false, why: 'internal', message: '现在收不了表情' }; }
  };
  const realQq = !!(qqState && qqState.waker && typeof qqState.waker.currentTarget === 'function');
  const hasAgentExec = !!(exec && exec.agent && typeof exec.agent.id === 'string' && exec.agent.id !== '');
  const liveQq = realQq && hasAgentExec;
  const pendingAud = liveQq ? qqActiveAudienceOf(qqState, exec) : null;
  const liveEventsOf = () => { try { return typeof c.ledgerFile === 'string' && c.ledgerFile !== '' ? cachedReadEvents(c.ledgerFile) : []; } catch { return []; } };
  const activeConversation = plainObj(c.activeConversation) ? c.activeConversation : (pendingAud ? { audience: pendingAud } : null);
  // G03：真实 QQ 回合的 pending 受众优先；其次静态 config.conversation；最后 c.activeConversation.audience 兜底。
  const convNow = (() => {
    const pick = (aud) => {
      if (!plainObj(aud)) return null;
      if (aud.kind === 'owner') return { kind: 'owner', id: null };
      if ((aud.kind === 'group' || aud.kind === 'person') && typeof aud.id === 'string' && aud.id.trim() !== '') return { kind: aud.kind, id: aud.id.trim() };
      return null;
    };
    const fromPending = pick(pendingAud);
    if (fromPending) return fromPending;
    if (c.conversation !== undefined && c.conversation !== null) { const fromConv = pick(c.conversation); if (fromConv) return fromConv; }
    const ac = plainObj(c.activeConversation) ? (plainObj(c.activeConversation.audience) ? c.activeConversation.audience : c.activeConversation) : null;
    return pick(ac) || c.conversation;
  })();
  const audienceNow = (() => {
    if (convNow && typeof convNow === 'object') {
      if (convNow.kind === 'owner') return { kind: 'owner', id: null };
      if ((convNow.kind === 'group' || convNow.kind === 'person') && typeof convNow.id === 'string' && convNow.id.trim() !== '') return { kind: convNow.kind, id: convNow.id.trim() };
    }
    return lookAudienceOf(c);
  })();
  const execSid = execSessionKey(exec);
  const ownerInteractive = (() => { try { return execSid !== null && qqState && typeof qqState.ownerTurnActive === 'function' && qqState.ownerTurnActive(execSid) === true; } catch { return false; } })();
  const qqCanSend = (() => { try { if (!qqState || !qqState.client || typeof qqState.client.status !== 'function') return false; const st = qqState.client.status(); return !!(st && st.canSend === true); } catch { return false; } })();
  const qqOwnerId = c.ownerId ?? qqState?.ownerId ?? null;
  const ownerQqReady = qqCanSend && qqOwnerId !== null && qqOwnerId !== undefined && String(qqOwnerId).trim() !== '';
  // 真实 QQ 回复轮（有 pending 目标）只带群白名单/参与度，冷却/配额/静默时段留给主动回合，避免卡住正常对话。
  const speechInput = plainObj(c.speech) ? c.speech : (liveQq && pendingAud === null ? speechInputOf(c, liveEventsOf(), Date.now()) : {});
  const groupInput = c.groupInput !== undefined ? c.groupInput : (liveQq
    ? (pendingAud === null
      ? groupInputOf(c, activeConversation ? activeConversation.audience : null, liveEventsOf(), Date.now())
      : groupInputOf(c, activeConversation ? activeConversation.audience : null, [], Date.now(), true))
    : undefined);
  // B2：contact 惰性构造——只有真正读 deps.contact 的工具（perch_say / perch_sticker）才读账本，
  // 其余工具（如 perch_recall 的非法入参）不新增账本读取。显式 c.contact 优先；缺 contact 且有 ledgerFile 时从账本现算停止/恢复记录。
  let contactMemo;
  const contactForTool = () => {
    if (contactMemo !== undefined) return contactMemo;
    if (plainObj(c.contact)) contactMemo = c.contact;
    else if (liveQq || (typeof c.ledgerFile === 'string' && c.ledgerFile !== '')) contactMemo = { records: contactRecordsOf(liveEventsOf()) };
    else contactMemo = null;
    return contactMemo;
  };
  return {
    settings: (() => { try { const curS = currentSettingsOf(c); return curS && curS.ok === true ? curS.settings : undefined; } catch { return undefined; } })(),
    file: c.ledgerFile,
    indexFile: c.indexFile ?? (c.ledgerFile ? c.ledgerFile + '.idem.jsonl' : ''),
    legacyViewFile,
    // 只有她本人所在的绑定会话里调她自己的工具才算「本人」写账（旧判断复核按它加本人标记；其它会话不冒充）。
    herSelf: (() => { try { const sid = execSessionKey(exec); return sid !== null && isHerId(sid, c); } catch { return false; } })(),
    toolUseId: String(exec?.callId ?? ''),
    now: () => new Date(),
    allowedScopes: toolScopesForConversation(convNow, reader.viewer),
    reader,
    workspaceRoot: ws,
    capabilities: (() => { const caps = capabilitiesOf(c); return { web: caps.web === true, files: caps.files === true }; })(),
    authorized: c.authorized !== false,
    // 看/听属高成本操作：真实安装里由世界设置的总闸作为预算许可；嵌入调用仍须显式 c.budgetOk===true。
    budgetOk: c.budgetOk === true || (worldFromSettings && world.worldEnabled === true),
    send: typeof c.send === 'function' ? c.send : (payload) => hostSend(qqState, c, payload),
    pull: fn('pull', pullForTool),
    hear: fn('hear', (hostMedia && typeof hostMedia.hear === 'function') ? hostMedia.hear : rt.hear),
    readFile: fn('readFile', rt.readFile),
    readBytes: fn('readBytes', rt.readBytes),
    turnId: typeof c.turnId === 'string' ? c.turnId : undefined,
    audience: audienceNow,
    resolvePath: fn('resolvePath', (p) => path.resolve(wsBase, p)),
    ownerId: c.ownerId ?? qqState?.ownerId ?? null,
    channel: c.channel ?? 'default',
    accountId: c.accountId ?? qqState?.accountId,
    activeConversation,
    ownerQqReady,
    ownerInteractive,
    // P4-F1：真实 QQ 回合的入站业务上下文（可信接线：来自 waker 的 pending 入站）；缺稳定键时领取层拒绝，不再靠 toolUseId/正文去重。
    business: (() => {
      try {
        if (!liveQq || pendingAud === null || !qqState || !qqState.waker || typeof qqState.waker.currentInbound !== 'function') return undefined;
        const inbound = qqState.waker.currentInbound(execSid) || {};
        return {
          instanceId: typeof c.instanceId === 'string' && c.instanceId !== '' ? c.instanceId : 'dsh-perch',
          channel: typeof inbound.channel === 'string' && inbound.channel !== '' ? inbound.channel : 'qq',
          accountId: inbound.accountId ?? c.accountId ?? qqState.accountId,
          inboundKey: typeof inbound.inboundKey === 'string' && inbound.inboundKey !== '' ? inbound.inboundKey : null,
          inboundKeys: Array.isArray(inbound.inboundKeys) ? inbound.inboundKeys : [], sourceIds: Array.isArray(inbound.sourceIds) ? inbound.sourceIds : [],
          target: convNow, purpose: 'reply',
        };
      } catch { return undefined; }
    })(),
    speech: speechInput,
    get contact() { return contactForTool(); },
    // core-235 G2（A4）：deliveryflow/speechgate 的可选内部输入直通（同 refs，工具 schema 不改）：调用方已持有会话信号时原样交给
    // toolsay→planDelivery/proactiveVerdict；缺省 undefined 仍走原口径（群 bad-input、熟人 switch-off → deferred）。
    // settings.speech→speechpolicy/群的按目标快照映射与真实会话态不在此硬造，挂 A4/B7。
    groupInput,
    groupPolicy,
    policy: speechPolicy,
    // 姐妹私聊名单（动态读设置页 speech.sisterIds；顶层显式优先），供 perch_say 豁免跨人隐私检测。
    sisterIds: (() => { try { return qqInboundPolicy(c).sisterIds; } catch { return []; } })(),
    stickerCatalog: Array.isArray(c.stickerCatalog) ? c.stickerCatalog : [],
    stickerLibrary,
    stickerScope: typeof c.stickerScope === 'string' ? c.stickerScope : undefined,
    onStickerUsed,
    removeSticker: removeStickerById,
    collectSticker: collectStickerFromLast,
    // G04：按真实渠道能力声明（QQ 出站无 sticker 段，走 image 降级）；stickers 能力关则什么都发不了。
    channelCaps: stickerCap ? { sticker: true, send: [...QQ_CAPABILITIES.send] } : { send: [] },
    recallTaintRefs: [],
    look: fn('look', defaultLook ?? (async () => ({ ok: false, why: 'not-configured' }))),
    lookState: lookMemo ? lookMemo.state : c.lookState,
    lookDay,
    worldEnabled: world.worldEnabled === false ? false : undefined,
    lookQuota: worldFromSettings ? world.lookQuota : (Number.isInteger(c.lookQuota) ? c.lookQuota : undefined),
    lookWindow: worldFromSettings ? world.lookWindow : c.lookWindow,
    lookBlacklist: worldFromSettings ? world.lookBlacklist : c.lookBlacklist,
    lookSeen: lookMemo ? lookMemo.seen : (Array.isArray(c.lookSeen) ? c.lookSeen : []),
    lookShortVideoSeconds: worldFromSettings ? world.shortVideoSeconds : (Number.isFinite(c.lookShortVideoSeconds) && c.lookShortVideoSeconds >= 0 ? c.lookShortVideoSeconds : undefined),
    // A1：调用方可选注入提示词片段与脱敏审计回调（perch_say 出站闸用；无则行为不变）。
    promptFragments: c.promptFragments,
    onOutboundAudit: typeof c.onOutboundAudit === 'function' ? c.onOutboundAudit : undefined,
    // core-235 G1：调用方可选给出输出校验 refs；缺省 undefined → 只走 A1+crossAudience（不改变无 refs 调用的原文）。
    refs: c.refs,
    // A11：上下文 refs（见 contextRefsOf）——只在 args.refs / config.refs 都没给时由 perchSay 采用；宿主未给 exec.agent → undefined（旧口径）。
    contextRefs: contextRefsOf(exec, refsMemo),
  };
}

/** A11（refs 贯通）：上下文 refs 快照。按她的会话记「流经她上下文、已落账的事件 id」：
 *  perch_recall 的命中条目（可引用的）、写类工具返回的 eventId、读/看/听返回的 seenId（不含留话自己的 intentId）。
 *  只是上下文的派生快照（有界、可丢、不落盘、丢了不影响账本），不是第二份真相；outputCheck 仍逐条核对账本存在性。
 *  键 = 宿主给的 agent 会话（exec.agent.id，缺则 exec.agent.session.id）。宿主没给 agent（直调/旧单测）→ undefined，维持 core-235 口径；
 *  给了 agent → 数组（可能为空）：本次外发一律走 outboundflow→outputCheck，上下文里没有可引用的出处就按 outputCheck 加「（我不确定）」。 */
const CONTEXT_REFS_MAX = 50;
const CONTEXT_REFS_SESSIONS_MAX = 16;
function execSessionKey(exec) {
  try {
    const agent = exec && exec.agent;
    if (!agent || typeof agent !== 'object') return null;
    if (typeof agent.id === 'string' && agent.id.trim() !== '') return agent.id;
    const sid = agent.session && typeof agent.session === 'object' ? agent.session.id : '';
    return typeof sid === 'string' && sid.trim() !== '' ? sid : null;
  } catch { return null; }
}
function contextRefsOf(exec, refsMemo) {
  try {
    const key = execSessionKey(exec);
    if (key === null) return undefined;
    const list = refsMemo instanceof Map ? refsMemo.get(key) : null;
    return Array.isArray(list) ? list.slice() : [];
  } catch { return undefined; }
}
function rememberContextRefs(name, result, exec, refsMemo) {
  try {
    if (!(refsMemo instanceof Map) || !result || typeof result !== 'object' || result.ok !== true) return;
    const key = execSessionKey(exec);
    if (key === null) return;
    const add = [];
    if (name === 'perch_recall' && Array.isArray(result.items)) {
      for (const item of result.items) {
        if (!item || typeof item !== 'object' || item.citable === false) continue;
        if (typeof item.id === 'string' && item.id !== '') add.push(item.id);
      }
    } else if (name === 'perch_remember' || name === 'perch_reflect' || name === 'perch_replay' || name === 'perch_diary') {
      if (typeof result.eventId === 'string' && result.eventId !== '') add.push(result.eventId);
    } else if (name === 'perch_read' || name === 'perch_watch' || name === 'perch_hear') {
      if (typeof result.seenId === 'string' && result.seenId !== '') add.push(result.seenId);
    }
    // 注意：perch_say 留话返回的 intentId 不回填进上下文——否则一条「（我不确定）」的留话会给自己颁发引用，
    // 下一句凭它通过 outputCheck 不再加不确定前缀（自举效应）。只能引用别人/别处已落账的材料。
    if (add.length === 0) return;
    const prev = Array.isArray(refsMemo.get(key)) ? refsMemo.get(key) : [];
    const next = prev.slice();
    for (const id of add) {
      const at = next.indexOf(id);
      if (at !== -1) next.splice(at, 1);
      next.push(id);
    }
    while (next.length > CONTEXT_REFS_MAX) next.shift();
    refsMemo.delete(key); refsMemo.set(key, next); // LRU：最近用过的会话放最后
    while (refsMemo.size > CONTEXT_REFS_SESSIONS_MAX) refsMemo.delete(refsMemo.keys().next().value);
  } catch { /* 上下文快照失败不影响工具结果 */ }
}

/** 看世界配额/已见状态的落盘文件：数据根下的 look-state.json（优先 settingsRoot → root → ledgerFile 所在根）。 */
function lookRootOf(config) {
  try {
    const root = worldDataRootOf(config);
    return root === null ? null : path.resolve(root);
  } catch { return null; }
}
function lookStateFileOf(config) {
  const root = lookRootOf(config);
  return root === null ? null : path.join(root, 'look-state.json');
}
function normalizeLookSeen(v) {
  const out = [], seen = new Set();
  try {
    if (!Array.isArray(v)) return out;
    for (const e of v) { if (typeof e === 'string' && e !== '' && !seen.has(e)) { seen.add(e); out.push(e); } }
  } catch { /* 忽略 */ }
  return out.slice(-LOOK_SEEN_MAX);
}
/** 读 look-state.json：新格式 {state, seen}；旧格式（裸配额状态 {day,used,...}）兼容按 seen=[] 处理；坏文件忽略。 */
function readLookStateFile(file) {
  try {
    if (typeof file !== 'string' || file === '') return undefined;
    const o = JSON.parse(readFileSync(file, 'utf8'));
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return undefined;
    if (Array.isArray(o.seen) || (o.state !== null && typeof o.state === 'object' && !Array.isArray(o.state))) {
      return { state: o.state !== null && typeof o.state === 'object' && !Array.isArray(o.state) ? o.state : undefined, seen: normalizeLookSeen(o.seen) };
    }
    return { state: o, seen: [] };
  } catch { return undefined; }
}
/** 写 look-state.json（原子 0600）：state 与 seen 一起落盘；state 缺失时仅保存 seen（自动看世界先推进已见、配额稍后结算）。 */
function saveLookStateFile(file, state, seen) {
  try {
    if (typeof file !== 'string' || file === '') return;
    const stateOk = state !== null && typeof state === 'object' && !Array.isArray(state);
    const seenList = normalizeLookSeen(seen);
    if (!stateOk && seenList.length === 0 && !Array.isArray(seen)) return;
    const payload = stateOk ? { state, seen: seenList } : { seen: seenList };
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, file);
  } catch { try { if (typeof file === 'string' && file !== '') unlinkSync(`${file}.tmp-${process.pid}`); } catch { /* 忽略 */ } }
}

async function runPerchTool(name, args, exec, config, qqState, lookMemo, refsMemo, hostMedia = null) {
  try {
    const callId = exec?.callId;
    if (typeof callId !== 'string' || callId.trim() === '') return { ok: false, why: 'internal', message: '现在不能这样做' };
    const capsNow = capabilitiesOf(config);
    if (name === 'perch_look' && plainObj(capsNow) && capsNow.web === false) return { ok: false, why: 'capability-off', message: '这个能力现在是关着的' };
    let srcType;
    if (name === 'perch_read' || name === 'perch_hear') {
      const a = args && typeof args === 'object' ? args : {};
      if (a.source_type !== undefined) srcType = a.source_type;
      else if (typeof a.url === 'string' && a.url !== '') srcType = 'url';
      else if (typeof a.path === 'string' && a.path !== '') srcType = 'path';
      else if (name === 'perch_read' && typeof a.text === 'string') srcType = 'text';
    }
    const needVerdict = !(name === 'perch_read' || name === 'perch_hear') || (name === 'perch_read' ? ['text', 'url', 'path'] : ['url', 'path']).includes(srcType);
    const verdict = needVerdict ? ownToolVerdict(name, capsNow, srcType === undefined ? {} : { sourceType: srcType }) : { ok: true, why: null };
    if (verdict.ok !== true && name !== 'perch_sticker') return { ok: false, why: verdict.why || 'capability-off', message: '这个能力现在是关着的' };
    const deps = toolDeps(config, exec, qqState, lookMemo, refsMemo, hostMedia);
    let result;
    switch (name) {
      case 'perch_remember': result = await perchRemember(args, deps); break;
      case 'perch_reflect': result = await perchReflect(args, deps); break;
      case 'perch_replay': result = await perchReplay(args, deps); break;
      case 'perch_recall': result = await perchRecall(args, deps); break;
      case 'perch_diary': result = await perchDiary(args, deps); break;
      case 'perch_say': result = await perchSay(args, deps); break;
      case 'perch_sticker': result = await perchSticker(args, deps); break;
      case 'perch_read': result = await perchRead(args, deps); break;
      case 'perch_watch': result = await perchWatch(args, deps); break;
      case 'perch_hear': result = await perchHear(args, deps); break;
      case 'perch_look': {
        const r = await perchLook(args, deps);
        if (lookMemo && r && typeof r === 'object') {
          let dirty = false;
          if (r.state && typeof r.state === 'object') { lookMemo.state = r.state; dirty = true; }
          if (Array.isArray(r.seenIds)) { lookMemo.seen = normalizeLookSeen(r.seenIds); dirty = true; }
          if (dirty) saveLookStateFile(lookMemo.stateFile, lookMemo.state, lookMemo.seen);
        }
        try {
          const c = config || {};
          if (c.lookIntake !== false && r && r.ok === true && Array.isArray(r.items)) ingestLookSeen({ items: r.items, source: r.source, what: r.what, deps, toolUseId: deps.toolUseId });
        } catch { /* 素材入账失败不破坏工具结果 */ }
        result = r; break;
      }
      default: return { ok: false, why: 'internal', message: '这个工具还没接好' };
    }
    rememberContextRefs(name, result, exec, refsMemo);
    return result;
  } catch { return { ok: false, why: 'internal', message: TOOL_INTERNAL }; }
}

const ENTRY_PATH = '/perch/api/entry', TODAY_PATH = '/perch/api/today', BODIES_PATH = '/perch/api/bodies', OVERVIEW_PATH = '/perch/api/overview', DIARIES_PATH = '/perch/api/diaries';
const REVISIONS_PATH = '/perch/api/revisions', SOURCES_PATH = '/perch/api/sources', MEMORY_PATH = '/perch/api/memory-status';
const CATALOG_PATH = '/perch/api/catalog', CATALOG_REF_PATH = '/perch/api/catalog-ref', GRAPH_PATH = '/perch/api/graph';
const QQ_STATUS_PATH = '/perch/api/qq-status';
const ASSETS_PATH = '/perch/assets';
const SETTINGS_PATH = '/perch/api/settings';
const OWNER_NOTES_PATH = '/perch/api/owner-notes', OWNER_NOTES_READ_PATH = '/perch/api/owner-notes/read';
const OWNER_DM_PATH = '/perch/api/owner-dm', OWNER_DM_AUDIT_PATH = '/perch/api/owner-dm/audit';
const HEALTH_PATH = '/perch/api/health', RESTART_PATH = '/perch/api/restart', RESTART_STATUS_PATH = '/perch/api/restart-status';
/** 项目公开链接默认值（README 同源）；宿主 config.links 中合法值会覆盖同名项。 */
export const DEFAULT_LINKS = Object.freeze({ repo: 'https://github.com/bychance6600/dsh-perch', githubIssue: 'https://github.com/bychance6600/dsh-perch/issues', qqGroup: 'https://qm.qq.com/q/6oaKwUtwis' });
function linksOf(config) { const c = cfgOf(config); return { ...DEFAULT_LINKS, ...(plainObj(c.links) ? c.links : {}) }; }
const HELP_PATH = '/perch/api/help', ABOUT_PATH = '/perch/api/about', HOST_COMPAT_PATH = '/perch/api/host-compat';
const DIAG_PREVIEW_PATH = '/perch/api/diagnostic-preview', DIAG_EXPORT_PATH = '/perch/api/diagnostic-export', ISSUE_URL_PATH = '/perch/api/issue-url';
const LOGIN_STATUS_PATH = '/perch/api/login/status', BILI_BEGIN_PATH = '/perch/api/login/bilibili/begin', BILI_CANCEL_PATH = '/perch/api/login/bilibili/cancel', DOUYIN_OPEN_PATH = '/perch/api/login/douyin/open';
const STICKERS_PATH = '/perch/api/stickers', STICKER_IMPORT_PATH = '/perch/api/stickers/import', STICKER_DELETE_PATH = '/perch/api/stickers/delete', ASSETS_STATUS_PATH = '/perch/api/assets-status';
const LIFECYCLE_PATH = '/perch/api/lifecycle';
const MIGRATE_PATH = '/perch/api/migrate';
const ROTATE_PATH = '/perch/api/rotate';
const WORLD_PUSH_PATH = '/perch/api/world/push';
const MAX_BODY = 64 * 1024;
// 表情导入是 base64 字节 JSON（原图上限 5MB → base64 约 6.67MB + JSON 头）；单独放宽，其余路由仍 64KB。
const STICKER_IMPORT_BODY_MAX = Math.ceil(STICKER_BYTES_MAX / 3) * 4 + 128 * 1024;
const ASSET_NAMES = new Set(['dawn.webp', 'day.webp', 'dusk.webp', 'lake.webp', 'wordmark.svg', 'feather.webp']);
const ASSET_TYPES = { webp: 'image/webp', svg: 'image/svg+xml' };
const JSON_TYPE = 'application/json; charset=utf-8';

/** 独立视觉素材：exact GET /perch/assets?name=<完整文件名白名单>；只读随包文件，未知/缺失 name → 400 bad-asset，读文件失败 → 404。 */
function assetHandler() {
  return function handler(req, res) {
    try {
      if (!req || req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); res.end(); return; }
      const name = new URL(req.url, 'http://x').searchParams.get('name');
      if (typeof name !== 'string' || !ASSET_NAMES.has(name)) {
        res.statusCode = 400; res.setHeader('Content-Type', JSON_TYPE); res.setHeader('Cache-Control', 'no-store');
        res.end('{"ok":false,"reason":"bad-asset"}'); return;
      }
      let data;
      try { data = readFileSync(new URL('./assets/' + name, import.meta.url)); } catch { res.statusCode = 404; res.end(); return; }
      res.statusCode = 200;
      res.setHeader('Content-Type', ASSET_TYPES[name.slice(name.lastIndexOf('.') + 1)] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(data);
    } catch { fail(res); }
  };
}

function fail(res) {
  try {
    res.statusCode = 500;
    res.setHeader('Content-Type', JSON_TYPE);
    res.setHeader('Cache-Control', 'no-store');
    res.end('{"ok":false,"reason":"server-error"}');
  } catch { /* handler never throws */ }
}

function send(res, data) {
  res.statusCode = 200;
  res.setHeader('Content-Type', JSON_TYPE);
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

/** A5（读路径缓存）：eventsOf / ledgerEvents 共用的全量事件缓存。
 *  账本只追加：以账本尾（字节数 + 末条 self_hash）加 stat（size + mtimeMs）判鲜；任一不符即整份重读并换新条目。
 *  LRU 上限 READ_EVENTS_CACHE_MAX；只驻留内存，丢了/重启后从账本重建，不是第二份真相。
 *  末行不完整（partial）时不走缓存、按 readEvents 原口径读/报错；读失败不写缓存，旧条目不会被当成结果返回。
 *  返回的事件数组只读（下游 read* 纯函数不改入参）；测试经 clearReadEventsCache / readEventsCacheStats 观测。 */
export const READ_EVENTS_CACHE_MAX = 8;
const readEventsCache = new Map();
let readEventsCacheHits = 0, readEventsCacheMisses = 0;
export function clearReadEventsCache(file) {
  try {
    if (typeof file === 'string' && file !== '') readEventsCache.delete(file);
    else if (file === undefined) readEventsCache.clear();
    clearReadEventsFileCache(file);
  } catch { /* 清理不抛 */ }
}
export function readEventsCacheStats() {
  return { size: readEventsCache.size, max: READ_EVENTS_CACHE_MAX, hits: readEventsCacheHits, misses: readEventsCacheMisses };
}
function cachedReadEvents(file, includeHistory = false) {
  let stat = null, usable = true;
  try { stat = statSync(file); } catch (cause) { if (!cause || cause.code !== 'ENOENT') usable = false; stat = null; }
  let tail = null;
  if (usable) { try { tail = openLedger({ file }).tail(); } catch { usable = false; } }
  if (usable && tail !== null && !tail.partial) { // 末行不完整：不命中旧缓存，交给 readEvents 原口径
    const hit = readEventsCache.get(file);
    const hitStat = hit ? hit.stat : null;
    const statSame = stat === null ? hitStat === null : hitStat !== null && hitStat.size === stat.size && hitStat.mtimeMs === stat.mtimeMs;
    if (hit && hit.bytes === tail.bytes && hit.hash === tail.self_hash && statSame) {
      readEventsCacheHits += 1;
      readEventsCache.delete(file); readEventsCache.set(file, hit); // 命中即移到最近使用端
      return includeHistory ? historyEpochEvents(hit.events) : hit.visible;
    }
  }
  // v2：缓存未命中时走 ledgerread 的共享读缓存（warm 命中；纯追加只读新增字节；失配才整本原口径）。
  const events = readEventsCached(file);
  if (!usable || tail === null || tail.partial || !Array.isArray(events)) return includeHistory ? historyEpochEvents(events) : currentEpochEvents(events); // 失败或半截状态不入缓存
  readEventsCacheMisses += 1;
  readEventsCache.delete(file);
  readEventsCache.set(file, { bytes: tail.bytes, hash: tail.self_hash, stat: stat === null ? null : { size: stat.size, mtimeMs: stat.mtimeMs }, events, visible: currentEpochEvents(events) });
  while (readEventsCache.size > READ_EVENTS_CACHE_MAX) readEventsCache.delete(readEventsCache.keys().next().value);
  return includeHistory ? historyEpochEvents(events) : currentEpochEvents(events);
}
function eventsOf(config, includeHistory = false) {
  try { if (!config || typeof config.ledgerFile !== 'string' || config.ledgerFile === '') return { ok: false }; return { ok: true, events: cachedReadEvents(config.ledgerFile, includeHistory) }; } catch { return { ok: false }; }
}
/** owner 显式历史读开关：只有 owner 带 includeHistory=1/true 才读旧 epoch（带 epoch 标记）。 */
function historyOf(q, reader) { try { const v = q.get('includeHistory'); return !!(reader && reader.viewer === 'owner' && (v === '1' || v === 'true')); } catch { return false; } }
function grantsOf(config) { try { return Array.isArray(config.grants) ? config.grants : []; } catch { return []; } }
function getOnly(run) {
  return function handler(req, res, peer) {
    try {
      if (!req || req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); res.end(); return; }
      send(res, run(req, peer));
    } catch { fail(res); }
  };
}
const UNAUTH = { ok: false, reason: 'unauthenticated' };
function todayHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const q = new URL(req.url, 'http://x').searchParams;
    const opts = { date: q.get('date'), timeZone: q.get('tz') || 'UTC', grants: grantsOf(config), now: Date.now() };
    const ev = eventsOf(config, historyOf(q, acc.reader));
    const r = readToday(ev.ok ? ev.events : [], acc.reader, opts);
    if (ev.ok && r && r.ok === true) return r;
    const why = r && r.ok === false && (r.reason || r.state);
    if (why === 'unauthenticated' || why === 'bad-date') return { ok: false, reason: why };
    return { ok: false, reason: 'read-failed' };
  });
}
function bodiesHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const q = new URL(req.url, 'http://x').searchParams;
    let maxLen;
    if (q.has('maxLen')) { maxLen = Number(q.get('maxLen')); if (!Number.isInteger(maxLen) || maxLen <= 0) return { ok: false, reason: 'bad-request' }; }
    const raw = q.get('ids');
    const ids = raw ? raw.split(',').map((s) => s.trim()).filter((s) => s !== '') : [];
    const ev = eventsOf(config, historyOf(q, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const opts = { grants: grantsOf(config), now: Date.now() };
    if (maxLen !== undefined) opts.maxLen = maxLen;
    const r = readBodies(ev.events, ids, acc.reader, opts);
    return r && r.ok === true ? r : { ok: false, reason: 'bad-request' };
  });
}

/** R1：她的日记（owner-only 只读清单）；limit 只收 1..200 整数，坏参 400 bad-request；坏账本/未配账本 500 read-failed。 */
function diariesHandler(x) {
  const c = cfgOf(x.config); const q = x.url.searchParams;
  let limit;
  if (q.has('limit')) {
    const raw = q.get('limit');
    if (!/^\d+$/.test(raw)) return reply(400, { ok: false, reason: 'bad-request' });
    limit = Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > DIARY_READ_MAX_LIMIT) return reply(400, { ok: false, reason: 'bad-request' });
  }
  const ev = eventsOf(c, historyOf(q, x.reader));
  if (!ev.ok) return reply(500, { ok: false, reason: 'read-failed' });
  const opts = { grants: grantsOf(c), now: Date.now() };
  if (limit !== undefined) opts.limit = limit;
  const r = readDiaries(ev.events, x.reader, opts);
  if (r && r.ok === true) return reply(200, { ok: true, items: r.items });
  return reply(r && r.why === 'forbidden' ? 403 : 400, { ok: false, reason: r && r.why === 'forbidden' ? 'forbidden' : 'bad-request' });
}

function overviewHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const url = new URL(req.url, 'http://x');
    const ev = eventsOf(config, historyOf(url.searchParams, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const opts = { grants: grantsOf(config), now: Date.now() };
    if (url.searchParams.has('q')) {
      const r = readOverviewSearch(ev.events, url.searchParams.get('q'), acc.reader, opts);
      return r && r.ok === true ? r : { ok: false, reason: 'bad-request' };
    }
    const r = readOverview(ev.events, acc.reader, opts);
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function revisionsHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const ev = eventsOf(config, historyOf(new URL(req.url, 'http://x').searchParams, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readRevisions(ev.events, acc.reader, { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function sourcesHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const q = new URL(req.url, 'http://x').searchParams;
    const raw = q.get('ids');
    const ids = []; const seen = new Set();
    if (raw) for (const part of raw.split(',')) { const s = part.trim(); if (s !== '' && !seen.has(s)) { seen.add(s); ids.push(s); } }
    if (ids.length > 50) return { ok: false, reason: 'bad-request' };
    const ev = eventsOf(config, historyOf(q, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readSources(ev.events, ids, acc.reader, { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function memoryStatusHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const ev = eventsOf(config, historyOf(new URL(req.url, 'http://x').searchParams, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readMemoryStatus(ev.events, acc.reader, { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function catalogHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const ev = eventsOf(config, historyOf(new URL(req.url, 'http://x').searchParams, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readCatalog(ev.events, acc.reader, { grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function catalogRefHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const q = new URL(req.url, 'http://x').searchParams;
    const ref = (q.get('ref') || '').trim();
    if (ref === '') return { ok: false, reason: 'bad-request' };
    const ev = eventsOf(config, historyOf(q, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const cat = readCatalog(ev.events, acc.reader, { grants: grantsOf(config), now: Date.now() });
    if (!cat || cat.ok !== true) return { ok: false, reason: 'read-failed' };
    return resolveCatalogRef(cat, ref);
  });
}

function graphHandler(config) {
  return getOnly((req, peer) => {
    const acc = readerForRequest(peer, config);
    if (!acc) return UNAUTH;
    const q = new URL(req.url, 'http://x').searchParams;
    const date = (q.get('date') || '').trim();
    if (date === '') return { ok: false, reason: 'bad-request' };
    const tz = q.get('tz') || 'UTC';
    const ev = eventsOf(config, historyOf(q, acc.reader));
    if (!ev.ok) return { ok: false, reason: 'read-failed' };
    const r = readGraphDisplay(ev.events, acc.reader, { date, timeZone: tz, grants: grantsOf(config), now: Date.now() });
    return r && r.ok === true ? r : { ok: false, reason: 'read-failed' };
  });
}

function sendJson(res, status, data) { res.statusCode = status; res.setHeader('Content-Type', JSON_TYPE); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(data)); }
const plainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function readBody(req, maxBytes = MAX_BODY) {
  return new Promise((resolve) => {
    try {
      if (req && (typeof req.body === 'string' || Buffer.isBuffer(req.body))) { const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body, 'utf8'); resolve(raw.length > maxBytes ? { ok: false, why: 'too-large' } : { ok: true, raw: raw.toString('utf8') }); return; }
      if (!req || typeof req.on !== 'function') { resolve({ ok: true, raw: '' }); return; }
      let size = 0, done = false; const chunks = []; const finish = (r) => { if (!done) { done = true; resolve(r); } };
      req.on('data', (c) => { if (done) return; const b = Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8'); size += b.length; if (size > maxBytes) finish({ ok: false, why: 'too-large' }); else chunks.push(b); });
      req.on('end', () => finish({ ok: true, raw: Buffer.concat(chunks).toString('utf8') }));
      req.on('error', () => finish({ ok: false, why: 'io' }));
    } catch { resolve({ ok: false, why: 'io' }); }
  });
}
/** 读 JSON 请求体：宿主可能预解析成对象（req.body），也可能是字符串/Buffer/可读流。
 *  对象路径与流路径同口径：UTF-8 序列化后按 maxBytes 限长，序列化/解析失败 → bad-json；空体默认 bad-json（allowEmpty 时给 {}）。 */
async function readJsonBody(req, maxBytes = MAX_BODY, { allowEmpty = false } = {}) {
  try {
    const rb = req ? req.body : undefined;
    if (rb !== undefined && rb !== null && typeof rb !== 'string' && !Buffer.isBuffer(rb)) {
      let raw;
      try { raw = JSON.stringify(rb); } catch { return { ok: false, reason: 'bad-json' }; }
      if (typeof raw !== 'string') return { ok: false, reason: 'bad-json' };
      if (Buffer.byteLength(raw, 'utf8') > maxBytes) return { ok: false, reason: 'too-large' };
      try { return { ok: true, body: JSON.parse(raw) }; } catch { return { ok: false, reason: 'bad-json' }; }
    }
    const b = await readBody(req, maxBytes);
    if (!b.ok) return { ok: false, reason: b.why === 'too-large' ? 'too-large' : 'bad-request' };
    if (b.raw.trim() === '') return allowEmpty ? { ok: true, body: {} } : { ok: false, reason: 'bad-json' };
    try { return { ok: true, body: JSON.parse(b.raw) }; } catch { return { ok: false, reason: 'bad-json' }; }
  } catch { return { ok: false, reason: 'bad-request' }; }
}
function currentSettingsOf(config, secretKey) {
  try {
    const c = plainObj(config) ? config : {};
    if (typeof c.settingsRoot === 'string' && c.settingsRoot.trim() !== '') {
      const key = typeof secretKey === 'string' && secretKey !== '' ? secretKey : loadSecretKey({ root: c.settingsRoot, explicitKey: c.secretKey, fsImpl: c.fsImpl });
      const r = readSettingsStore({ root: c.settingsRoot, fsImpl: c.fsImpl, secretKey: key });
      return r.ok ? { ok: true, settings: r.settings, hasAccessToken: r.hasAccessToken === true } : { ok: false, why: r.why === 'corrupt' ? 'corrupt' : 'io' };
    }
    let src = plainObj(c.settings) ? c.settings : {};
    if (c.hasAccessToken === true) src = { ...src, qq: { ...(plainObj(src.qq) ? src.qq : {}), hasAccessToken: true } };
    const s = readSettings(src).settings; return { ok: true, settings: s, hasAccessToken: s.qq.hasAccessToken === true };
  } catch { return { ok: false, why: 'io' }; }
}
function settingsHandler(config, hooks = {}) {
  return async function handler(req, res, peer) {
    try {
      const c = plainObj(config) ? config : {};
      const acc = readerForRequest(peer, config);
      if (!acc) { sendJson(res, 401, { ok: false, reason: 'unauthenticated' }); return; }
      if (!acc.reader || acc.reader.viewer !== 'owner') { sendJson(res, 403, { ok: false, reason: 'forbidden' }); return; }
      const method = req && req.method;
      if (method === 'GET') {
        const key = hooks.secretKeyFor ? hooks.secretKeyFor(false) : loadSecretKey({ root: settingsRootOf(config), explicitKey: config.secretKey, fsImpl: config.fsImpl });
        const cur = currentSettingsOf(config, key);
        if (!cur.ok) { sendJson(res, 500, { ok: false, why: cur.why }); return; }
        let toolCandidates = [];
        try { if (typeof hooks.listToolCandidates === 'function') toolCandidates = hooks.listToolCandidates(); } catch { toolCandidates = []; }
        if (!Array.isArray(toolCandidates)) toolCandidates = [];
        // B5：今日复盘成本（只读对账，来自 offer 事件；不回显用户内容）。
        let reviewCost = null;
        try {
          reviewCost = growthReviewStats(ledgerEvents(c, false), {
            nowMs: Date.now(), timeZone: typeof config.timeZone === 'string' && config.timeZone !== '' ? config.timeZone : undefined, settings: cur.settings,
          });
        } catch { reviewCost = null; }
        // C5：今日经验回看成本（只读对账，只算 integration 前缀的 offer；不回显用户内容）。
        let integrationCost = null;
        try {
          integrationCost = integrationStats(ledgerEvents(c, false), {
            nowMs: Date.now(), timeZone: typeof config.timeZone === 'string' && config.timeZone !== '' ? config.timeZone : undefined, settings: cur.settings,
          });
        } catch { integrationCost = null; }
        sendJson(res, 200, { ok: true, schema: getSettingsSchema(), settings: cur.settings, hasAccessToken: cur.hasAccessToken === true, toolCandidates, reviewCost, integrationCost }); return;
      }
      if (method === 'POST') {
        const b = await readJsonBody(req);
        if (!b.ok) { sendJson(res, b.reason === 'too-large' ? 413 : 400, { ok: false, reason: b.reason }); return; }
        const body = b.body;
        const c = plainObj(config) ? config : {};
        if (typeof c.settingsRoot !== 'string' || c.settingsRoot.trim() === '') { sendJson(res, 400, { ok: false, reason: 'no-store' }); return; }
        const needsKey = plainObj(body) && ((typeof body['qq.accessToken'] === 'string' && body['qq.accessToken'] !== '') || (plainObj(body.qq) && typeof body.qq.accessToken === 'string' && body.qq.accessToken !== '') || (typeof body.accessToken === 'string' && body.accessToken !== ''));
        const key = hooks.secretKeyFor ? hooks.secretKeyFor(needsKey) : loadSecretKey({ root: c.settingsRoot, explicitKey: c.secretKey, fsImpl: c.fsImpl });
        const r = writeSettingsStore({ root: c.settingsRoot, patch: body, fsImpl: c.fsImpl, secretKey: key });
        if (r.ok) {
          if (typeof hooks.onSaved === 'function') { try { hooks.onSaved(r); } catch { /* 保存后回调失败不影响响应 */ } }
          sendJson(res, 200, { ok: true, settings: r.settings, hasAccessToken: r.hasAccessToken === true }); return;
        }
        const why = r.why;
        if (['invalid', 'unknown-field', 'fixed-field', 'read-only', 'bad-args'].includes(why)) sendJson(res, 400, { ok: false, why, errors: Array.isArray(r.errors) ? r.errors : [] });
        else if (why === 'no-key' || why === 'secret-locked') sendJson(res, why === 'no-key' ? 400 : 409, { ok: false, why });
        else sendJson(res, 500, { ok: false, why: why === 'corrupt' ? 'corrupt' : 'io' });
        return;
      }
      res.statusCode = 405; res.setHeader('Allow', 'GET, POST'); res.setHeader('Content-Type', JSON_TYPE); res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ ok: false, reason: 'method-not-allowed' }));
    } catch { fail(res); }
  };
}
const reply = (status, body) => ({ status, body });
const rootOf = (c) => {
  try {
    if (typeof c.settingsRoot === 'string' && c.settingsRoot.trim() !== '') return c.settingsRoot;
    if (typeof c.root === 'string' && c.root.trim() !== '') return c.root;
  } catch { /* ignore */ }
  return '';
};
const ledgerEvents = (c, includeHistory = false) => (typeof c.ledgerFile === 'string' && c.ledgerFile !== '' ? cachedReadEvents(c.ledgerFile, includeHistory) : []);
/** owner-only 路由统一壳：先鉴权（401/403）再判方法（405+Allow），POST/DELETE 走 readBody ≤64KB；响应 no-store。
 * guard 可选：路由自带的身份校验（如 lifecycle 的 owner-only 校验），在方法与 body 解析之前执行，
 * 不满足时由它直接返回 { status, body } 拒绝；通过后才会走方法/body 解析并进入 run。 */
function ownerRoute(config, allow, run, emptyBody = false, guard = null, bodyLimit = MAX_BODY) {
  const methods = allow.split(', ');
  return async function handler(req, res, peer) {
    try {
      const acc = readerForRequest(peer, config);
      const identity = acc && acc.reader ? { authenticated: true, viewer: acc.reader.viewer, instanceId: acc.reader.instanceId } : null;
      if (typeof guard === 'function') {
        const denied = await guard({ identity, reader: acc ? acc.reader : null, peer, config });
        if (denied) { sendJson(res, denied.status, denied.body); return; }
      } else {
        if (!acc) { sendJson(res, 401, { ok: false, reason: 'unauthenticated' }); return; }
        if (!acc.reader || acc.reader.viewer !== 'owner') { sendJson(res, 403, { ok: false, reason: 'forbidden' }); return; }
      }
      const method = req && req.method;
      if (!methods.includes(method)) { res.statusCode = 405; res.setHeader('Allow', allow); res.setHeader('Content-Type', JSON_TYPE); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ ok: false, reason: 'method-not-allowed' })); return; }
      let body = {};
      if (method === 'POST' || method === 'DELETE') {
        const b = await readJsonBody(req, bodyLimit, { allowEmpty: method !== 'POST' || emptyBody });
        if (!b.ok) { sendJson(res, b.reason === 'too-large' ? 413 : 400, { ok: false, reason: b.reason }); return; }
        body = b.body;
      }
      const out = await run({ req, url: new URL(req.url, 'http://x'), reader: acc ? acc.reader : null, identity, peer, body, config });
      if (out) sendJson(res, out.status, out.body); else fail(res);
    } catch { fail(res); }
  };
}
const cfgOf = (c) => (plainObj(c) ? c : {});
function notesHandler(x) {
  const c = cfgOf(x.config); const q = x.url.searchParams;
  const limit = q.has('limit') ? Number(q.get('limit')) : undefined;
  const r = readOwnerNotes({ events: ledgerEvents(c, historyOf(q, x.reader)), reader: x.reader, allowedScopes: ['public', 'owner'], limit });
  if (!r || r.ok !== true) return reply(r && r.why === 'forbidden' ? 403 : 400, { ok: false, reason: r && r.why === 'forbidden' ? 'forbidden' : 'bad-args' });
  const root = rootOf(c);
  return reply(200, { ok: true, notes: r.items, read: root ? listReadNoteIds({ file: notesReadFile(root), fsImpl: c.fsImpl }) : [] });
}
function noteReadHandler(x) {
  const c = cfgOf(x.config); const root = rootOf(c);
  if (!root) return reply(400, { ok: false, reason: 'no-store' });
  const r = markNoteRead({ file: notesReadFile(root), id: plainObj(x.body) ? x.body.id : undefined, now: Date.now, fsImpl: c.fsImpl });
  if (r && r.ok === true) return reply(200, { ok: true, read: r.read });
  return reply(r && r.why === 'bad-args' ? 400 : 500, { ok: false, reason: r && r.why === 'bad-args' ? 'bad-args' : 'io' });
}
function ownerDmHandler(x) {
  const c = cfgOf(x.config); const q = x.url.searchParams; const filters = {};
  for (const k of ['from', 'to', 'person', 'keyword']) if (q.has(k)) filters[k] = q.get(k);
  if (q.has('limit')) filters.limit = Number(q.get('limit'));
  const cur = q.get('cursor');
  if (cur !== null && cur !== '') filters.cursor = cur;
  const now = new Date().toISOString();
  const r = readOwnerDm({ events: ledgerEvents(c, historyOf(q, x.reader)), reader: x.reader, filters, opts: { now } });
  if (!r || r.ok !== true) { const why = r && typeof r.why === 'string' ? r.why : 'forbidden'; return reply(why === 'forbidden' ? 403 : 400, { ok: false, reason: why }); }
  if (!filters.cursor) {
    const root = rootOf(c);
    if (!root) return reply(500, { ok: false, reason: 'audit-failed' });
    const a = appendOwnerReadAudit({ file: viewRecordsFile(root), at: now, filters: filtersForAudit(filters), resultCount: r.count, fsImpl: c.fsImpl });
    if (!a || a.ok !== true) return reply(500, { ok: false, reason: 'audit-failed' });
  }
  return reply(200, { ok: true, items: r.items, count: r.count, cursor: r.cursor });
}
function ownerDmAuditHandler(x) {
  const c = cfgOf(x.config); const root = rootOf(c); const now = new Date().toISOString();
  if (!root) return reply(200, { ok: true, records: [], total: 0 });
  const r = readOwnerReadAudit({ file: viewRecordsFile(root), now, fsImpl: c.fsImpl });
  if (!r || r.ok !== true) return reply(500, { ok: false, reason: 'io' });
  return reply(200, { ok: true, records: r.records, total: r.total });
}
function ownerDmAuditDeleteHandler(x) {
  const c = cfgOf(x.config); const root = rootOf(c); const b = plainObj(x.body) ? x.body : {};
  const all = b.all === true; const indexes = b.indexes;
  if (!all && (!Array.isArray(indexes) || indexes.length === 0)) return reply(400, { ok: false, reason: 'bad-args' });
  if (!root) return reply(500, { ok: false, reason: 'io' });
  const r = deleteOwnerReadAudit({ file: viewRecordsFile(root), all, indexes, now: new Date().toISOString(), fsImpl: c.fsImpl });
  if (r && r.ok === true) return reply(200, { ok: true, removed: r.removed, kept: r.kept });
  return reply(r && r.why === 'bad-args' ? 400 : 500, { ok: false, reason: r && r.why === 'bad-args' ? 'bad-args' : 'io' });
}
/** 数据生命周期备份入口（owner-only）：只负责备份 ledgerstore.backupRoll（滚动保留最近 3 份，不复制 secrets）。
 *  重置/完全删除改走 /perch/api/lifecycle/{reset,delete}/prepare 与 execute（需要 confirmToken）；此旧入口 GET 如实只报 backup 可用，reset/delete 均 false，POST reset/delete 返回 400 bad-args，不假装成功。响应不回绝对路径。 */
function lifecycleHandler(x) {
  try {
    const c = cfgOf(x.config);
    if (x.req && x.req.method === 'GET') return reply(200, { ok: true, actions: { backup: true, reset: false, delete: false } });
    const b = plainObj(x.body) ? x.body : {};
    if (b.action === 'backup') {
      const root = rootOf(c);
      if (!root) return reply(400, { ok: false, reason: 'no-store' });
      const r = backupRoll({ root, now: () => new Date(), keep: 3, fsImpl: c.fsImpl });
      if (r && r.ok === true) return reply(200, { ok: true, action: 'backup', kept: Array.isArray(r.backups) ? r.backups.length : 0, pruned: Array.isArray(r.pruned) ? r.pruned.length : 0 });
      return reply(500, { ok: false, reason: 'backup-failed' });
    }
    if (b.action === 'reset' || b.action === 'delete') return reply(400, { ok: false, reason: 'bad-args' });
    return reply(400, { ok: false, reason: 'bad-args' });
  } catch { return reply(500, { ok: false, reason: 'backup-failed' }); }
}
/** 旧账迁移路由（owner-only）：GET 预览/状态；POST preview / migrate / rollback。真实入口走这里，不在副本里演练。 */
function migrationRootsOf(c) {
  const roots = plainObj(c.migrationRoots) ? c.migrationRoots : {};
  let root = typeof roots.root === 'string' && roots.root.trim() !== '' ? roots.root : rootOf(c);
  if (!root && typeof c.ledgerFile === 'string' && c.ledgerFile !== '') {
    const dir = path.dirname(path.resolve(c.ledgerFile));
    root = path.basename(dir) === 'ledger' ? path.dirname(dir) : dir;
  }
  if (!root) return null;
  return {
    root,
    oldRoot: typeof roots.oldRoot === 'string' && roots.oldRoot.trim() !== '' ? roots.oldRoot : undefined,
    newRoot: typeof roots.newRoot === 'string' && roots.newRoot.trim() !== '' ? roots.newRoot : undefined,
  };
}
function legacyReviewProgressOf(c) {
  try {
    const roots = migrationRootsOf(c);
    if (!roots) return { ok: false, why: 'no-store' };
    const view = readLegacyViewFile(legacyViewFileOf(roots.root));
    if (!view) return { ok: false, why: 'no-legacy-view' };
    let events = [];
    if (typeof c.ledgerFile === 'string' && c.ledgerFile !== '') {
      try { events = currentEpochEvents(readEvents(c.ledgerFile)); } catch { events = []; }
    }
    return { ok: true, ...legacyReviewProgress(view, events) };
  } catch { return { ok: false, why: 'read-failed' }; }
}

async function legacyReviewSessionListOf(ctx, c) {
  try {
    // 旧判断复核只由她本人处理：只列绑定会话（跟她说话），不再列/选其它未绑定会话。
    let bound = null;
    try { bound = herActiveBinding(herRootOf(c))?.sessionId ?? null; } catch { bound = null; }
    if (typeof bound !== 'string' || bound === '') return [];
    let title = '跟她说话';
    let updatedAt = null;
    let running = false;
    try {
      const sc = ctx && typeof ctx.get === 'function' ? ctx.get('sessionController') : null;
      if (sc && typeof sc.list === 'function') {
        const r = await sc.list({}, new AbortController().signal);
        const items = r && Array.isArray(r.items) ? r.items : Array.isArray(r) ? r : [];
        const it = items.find((x) => plainObj(x) && (x.sessionId === bound || x.id === bound));
        if (it) {
          const rawTitle = plainObj(it.projections) && plainObj(it.projections.values) ? it.projections.values.title : it.title;
          if (typeof rawTitle === 'string' && rawTitle.trim() !== '') title = rawTitle.trim().slice(0, 120);
          updatedAt = typeof it.updatedAt === 'number' ? it.updatedAt : null;
          running = it.running === true;
        }
      }
    } catch { /* 列表拿不到也按绑定 id 返回 */ }
    return [{ id: bound, title, updatedAt, running }];
  } catch { return []; }
}

function legacyReviewView(progress, runner, sessions) {
  const p = progress && progress.ok === true ? progress : null;
  let st = {};
  try { if (runner && typeof runner.status === 'function') st = runner.status(p || undefined) || {}; } catch { st = {}; }
  const status = typeof st.status === 'string' ? st.status : 'idle';
  return {
    available: p !== null,
    ...(p ? { total: p.total, processed: p.processed, remaining: p.remaining, offset: p.offset } : {}),
    done: p ? p.done === true : false,
    status,
    stopping: st.stopping === true,
    sessionId: typeof st.sessionId === 'string' ? st.sessionId : null,
    batch: Number.isInteger(st.batch) ? st.batch : 0,
    startedAt: st.startedAt ?? null,
    updatedAt: st.updatedAt ?? null,
    message: typeof st.message === 'string' ? st.message : '',
    sessions: Array.isArray(sessions) ? sessions : [],
  };
}

export function waitHostReviewIdle(ctx, sessionId) {
  return new Promise((resolve) => {
    let done = false; let timer = null; let tries = 0;
    const timeoutMs = 15 * 60 * 1000, pollMs = 250;
    const deadline = Date.now() + timeoutMs;
    const finish = (r) => { if (done) return; done = true; if (timer !== null) { clearTimeout(timer); timer = null; } resolve(r); };
    const step = async () => {
      if (done) return;
      let agent = null;
      try { agent = await hostAgentOf(ctx, sessionId); } catch { agent = null; }
      if (!agent || typeof agent.whenIdle !== 'function') {
        tries += 1;
        if (tries >= 20 || Date.now() >= deadline) { finish({ ok: false, why: 'no-agent' }); return; }
        timer = setTimeout(step, pollMs);
        return;
      }
      let waitPromise;
      try {
        waitPromise = Promise.resolve(agent.whenIdle()).then(() => ({ ok: true }), () => ({ ok: false, why: 'wait-failed' }));
      } catch { finish({ ok: false, why: 'wait-failed' }); return; }
      const left = deadline - Date.now();
      if (left <= 0) { finish({ ok: false, why: 'timeout' }); return; }
      timer = setTimeout(() => finish({ ok: false, why: 'timeout' }), left);
      const r = await waitPromise;
      finish(r);
    };
    step();
  });
}

/** 自动续批的提示词与她的汇报不进她的账本：发送前登记 requestId / 提示词原文，
 *  绑定会话自动入账监听在 user/message 命中时把这一轮标静默，回复与宿主工具读取都不入账；只留她自己用 `perch_remember` 写的 judgment。 */
function rememberReviewPrompt(reviewQuiet, requestId, sessionId, text) {
  try {
    if (!reviewQuiet || typeof requestId !== 'string' || requestId === '') return;
    const now = Date.now();
    for (const [k, v] of reviewQuiet.prompts) if (!v || now - v.at > 30 * 60 * 1000) reviewQuiet.prompts.delete(k);
    if (reviewQuiet.prompts.size >= 200) { const first = reviewQuiet.prompts.keys().next().value; if (first !== undefined) reviewQuiet.prompts.delete(first); }
    reviewQuiet.prompts.set(requestId, { sessionId, text, at: now });
  } catch { /* 登记失败不挡发送 */ }
}
function forgetReviewPrompt(reviewQuiet, requestId) {
  try { if (reviewQuiet && typeof requestId === 'string') reviewQuiet.prompts.delete(requestId); } catch { /* 清理不抛 */ }
}
function isQuietReviewPrompt(reviewQuiet, sid, sessionEvent, m) {
  try {
    if (!reviewQuiet || !sessionEvent || sessionEvent.type !== 'user/message' || !m || m.role !== 'owner') return false;
    const data = plainObj(sessionEvent.data) ? sessionEvent.data : {};
    const src = plainObj(data.source) ? data.source : {};
    const rpcId = typeof src.rpcId === 'string' ? src.rpcId : '';
    if (rpcId !== '' && reviewQuiet.prompts.has(rpcId)) {
      const it = reviewQuiet.prompts.get(rpcId);
      if (it && it.sessionId === sid) { reviewQuiet.prompts.delete(rpcId); return true; }
    }
    for (const [k, it] of reviewQuiet.prompts) {
      if (it && it.sessionId === sid && typeof it.text === 'string' && it.text.trim() === m.body) { reviewQuiet.prompts.delete(k); return true; }
    }
  } catch { /* 匹配失败按普通消息处理 */ }
  return false;
}

async function sendHostReviewPrompt(ctx, c, sessionId, text, requestId, reviewQuiet) {
  let bound = null;
  try { bound = herActiveBinding(herRootOf(c))?.sessionId ?? null; } catch { bound = null; }
  if (typeof bound !== 'string' || bound === '') return { ok: false, why: 'no-bound' };
  if (bound !== sessionId) return { ok: false, why: 'not-bound' };
  let sc = null;
  try { sc = ctx && typeof ctx.get === 'function' ? ctx.get('sessionController') : null; } catch { sc = null; }
  if (!sc || typeof sc.prompt !== 'function') return { ok: false, why: 'no-session-controller' };
  rememberReviewPrompt(reviewQuiet, requestId, sessionId, text);
  try {
    const r = await sc.prompt({
      requestId, sessionId, mode: 'queue', content: [{ type: 'text', text }],
    }, new AbortController().signal);
    if (r && r.accepted === true) return { ok: true };
    forgetReviewPrompt(reviewQuiet, requestId);
    return { ok: false, why: 'not-accepted' };
  } catch { forgetReviewPrompt(reviewQuiet, requestId); return { ok: false, why: 'send-failed' }; }
}

async function migrateHandler(x) {
  try {
    const c = cfgOf(x.config);
    const roots = migrationRootsOf(c);
    if (!roots) return reply(400, { ok: false, reason: 'no-store' });
    const opts = { ...roots, fsImpl: c.fsImpl, now: new Date() };
    if (x.req && x.req.method === 'GET') {
      const reviewOnly = x.url && x.url.searchParams && x.url.searchParams.get('review') === '1';
      if (reviewOnly) {
        const progress = legacyReviewProgressOf(c);
        if (!progress.ok) return reply(400, { ok: false, reason: 'no-legacy-view' });
        return reply(200, { ok: true, legacyReview: legacyReviewView(progress, x.reviewRunner, []) });
      }
      const p = previewMigration(opts);
      if (!p || p.ok !== true) return reply(400, { ok: false, reason: (p && p.why) || 'bad-request' });
      const progress = legacyReviewProgressOf(c);
      const sessions = progress.ok ? await legacyReviewSessionListOf(x.ctx, c) : [];
      return reply(200, { ...p, legacyReview: legacyReviewView(progress, x.reviewRunner, sessions) });
    }
    const b = plainObj(x.body) ? x.body : {};
    if (b.action === 'legacy-review/start' || b.action === 'legacy-review/stop') {
      const runner = x.reviewRunner;
      if (!runner) return reply(500, { ok: false, reason: 'no-review-runner' });
      const progress = legacyReviewProgressOf(c);
      if (!progress.ok) return reply(400, { ok: false, reason: 'no-legacy-view' });
      const sessions = await legacyReviewSessionListOf(x.ctx, c);
      if (b.action === 'legacy-review/stop') {
        runner.stop();
        return reply(200, { ok: true, legacyReview: legacyReviewView(progress, runner, sessions) });
      }
      const sessionId = typeof b.sessionId === 'string' ? b.sessionId.trim() : '';
      if (sessionId === '' || sessionId.length > 200) return reply(400, { ok: false, reason: 'bad-args' });
      let bound = null;
      try { bound = herActiveBinding(herRootOf(c))?.sessionId ?? null; } catch { bound = null; }
      if (typeof bound !== 'string' || bound === '') return reply(400, { ok: false, reason: 'no-bound' });
      if (bound !== sessionId) return reply(400, { ok: false, reason: 'not-bound' });
      if (!sessions.some((s) => s.id === sessionId)) return reply(400, { ok: false, reason: 'not-bound' });
      const r = runner.start({ sessionId });
      if (r && r.ok === true) return reply(200, { ok: true, legacyReview: legacyReviewView(progress, runner, sessions) });
      const why = (r && r.why) || 'start-failed';
      const status = why === 'already-running' ? 409 : (why === 'bad-args' || why === 'no-legacy-view') ? 400 : 500;
      return reply(status, { ok: false, reason: why, legacyReview: legacyReviewView(progress, runner, sessions) });
    }
    if (b.action === 'preview') {
      const p = previewMigration(opts);
      if (!p || p.ok !== true) return reply(400, { ok: false, reason: (p && p.why) || 'bad-request' });
      return reply(200, p);
    }
    if (b.action === 'migrate') {
      const discard = b.discardBadLines === undefined ? [] : b.discardBadLines;
      if (!Array.isArray(discard) || !discard.every((n) => Number.isInteger(n) && n > 0)) return reply(400, { ok: false, reason: 'bad-args' });
      const res = applyMigration({ ...opts, discardBadLines: discard });
      if (res && res.ok === true) return reply(200, res);
      const why = (res && res.why) || 'migrate-failed';
      const status = ['bad-lines-unconfirmed', 'unsupported-types', 'selfcheck-failed', 'target-exists', 'already-migrated', 'source-changed'].includes(why) ? 409 : (['bad-args', 'no-legacy-ledger'].includes(why) ? 400 : 500);
      return reply(status, { ok: false, reason: why, badLines: res && res.badLines, unknownTypes: res && res.unknownTypes, selfCheck: res && res.selfCheck, counts: res && res.counts });
    }
    if (b.action === 'rollback') {
      const res = rollbackMigration(opts);
      if (res && res.ok === true) return reply(200, res);
      const why = (res && res.why) || 'rollback-failed';
      const status = why === 'new-events-exist' ? 409 : (why === 'bad-args' ? 400 : 409);
      return reply(status, { ok: false, reason: why, phase: res && res.phase });
    }
    return reply(400, { ok: false, reason: 'bad-args' });
  } catch { return reply(500, { ok: false, reason: 'migrate-failed' }); }
}
function healthHandler(x, liveChecks) {
  const c = cfgOf(x.config);
  let base = {};
  if (typeof liveChecks === 'function') { try { const b = liveChecks(); if (plainObj(b)) base = b; } catch { base = {}; } }
  const explicit = plainObj(c.healthChecks) ? c.healthChecks : {};
  const r = readHealth({ checks: { ...base, ...explicit }, now: new Date().toISOString() });
  return reply(200, { ok: true, items: r.items, checkedAt: r.checkedAt });
}
async function restartHandler(x, liveHost) {
  const c = cfgOf(x.config); const h = plainObj(c.host) ? c.host : {};
  const lh = plainObj(liveHost) ? liveHost : {};
  const host = { restart: c.restartFn ?? h.restart ?? lh.restart, status: c.restartStatusFn ?? h.status ?? lh.status };
  const r = await restartChannel({ channelId: plainObj(x.body) ? x.body.channelId : undefined, reader: x.reader, host, now: Date.now() });
  if (r && r.ok === true) { if (typeof lh.onRestarted === 'function') { try { lh.onRestarted(r); } catch { /* 重启回调失败不影响响应 */ } } return reply(200, { ok: true, jobId: r.jobId, channelId: r.channelId, status: r.status, startedAt: r.startedAt, message: r.message }); }
  const why = r && typeof r.why === 'string' ? r.why : 'restart-failed';
  if (why === 'restart-failed') return reply(500, { ok: false, why: 'restart-failed', message: '重启失败，稍后再试' });
  return reply(why === 'forbidden' ? 403 : why === 'already-running' ? 409 : 400, { ok: false, reason: why });
}
function restartStatusHandler(x, liveJobs) {
  const c = cfgOf(x.config);
  const live = typeof liveJobs === 'function' ? liveJobs() : liveJobs;
  const jobs = { ...(plainObj(live) ? live : {}), ...(plainObj(c.restartJobs) ? c.restartJobs : {}) };
  const r = readRestartStatus({ jobId: x.url.searchParams.get('jobId'), jobs, now: new Date().toISOString() });
  if (r && r.ok === true) return reply(200, { ok: true, job: r.job });
  const why = r && r.why === 'not-found' ? 'not-found' : 'bad-args';
  return reply(why === 'not-found' ? 404 : 400, { ok: false, reason: why });
}
function aboutHandler(x) {
  const c = cfgOf(x.config);
  let updateMode = 'link-only';
  try { const cur = currentSettingsOf(c); if (cur && cur.ok === true && cur.settings && cur.settings.other) updateMode = cur.settings.other.updateMode; } catch { /* 回退 link-only */ }
  const r = aboutInfo({ version: versionOf(c), system: c.system ?? { os: process.platform, arch: process.arch, node: process.version }, links: linksOf(c), updateMode, now: new Date().toISOString() });
  return reply(200, { ok: true, info: r.info });
}
function diagInputOf(c) {
  if (c.diagnosticInput != null) return c.diagnosticInput;
  const local = c.errorCodes == null || c.logLines == null ? readDiagnosticLogTail(herRootOf(c), c.fsImpl) : null;
  return { version: versionOf(c), os: process.platform, arch: process.arch, node: process.version, errorCodes: c.errorCodes ?? local.errorCodes, logLines: c.logLines ?? local.logLines, generatedAt: new Date().toISOString() };
}
function diagPreviewHandler(x) {
  const c = cfgOf(x.config); const r = buildDiagnosticPreview(diagInputOf(c));
  if (r && r.ok === true) return reply(200, { ok: true, preview: r.preview });
  return reply(400, { ok: false, reason: 'bad-args' });
}
/** 诊断包默认本地落盘：写到 <root>/diagnostics/perch-diagnostic-<时间>.json（0600 原子写）；无 root → undefined（导出报 io）。 */
function defaultDiagnosticWriter(root) {
  if (typeof root !== 'string' || root.trim() === '') return undefined;
  const base = path.resolve(root);
  return async (content) => {
    const dir = path.join(base, 'diagnostics');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(dir, `perch-diagnostic-${stamp}-${process.pid}.json`);
    const tmp = `${file}.tmp-${Math.random().toString(36).slice(2, 8)}`;
    try { writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 }); renameSync(tmp, file); }
    catch (e) { try { unlinkSync(tmp); } catch { /* 清理失败忽略 */ } throw e; }
  };
}
async function diagExportHandler(x) {
  const c = cfgOf(x.config); const p = buildDiagnosticPreview(diagInputOf(c));
  const writer = typeof c.writeDiagnostic === 'function' ? c.writeDiagnostic : defaultDiagnosticWriter(settingsRootOf(c) || herRootOf(c));
  const ex = await exportDiagnosticBundle({ preview: p && p.ok === true ? p.preview : undefined, confirm: plainObj(x.body) ? x.body.confirm : undefined, writeFile: writer, now: new Date().toISOString() });
  if (ex && ex.ok === true) return reply(200, { ok: true, saved: true, sizeBytes: ex.sizeBytes });
  const why = ex && typeof ex.why === 'string' ? ex.why : 'bad-args';
  return reply(why === 'io' ? 500 : 400, { ok: false, reason: why });
}
/** 生成 issue 的目标仓库：显式配置的 links.githubIssue 优先（从 GitHub 链接解析 owner/repo），否则用 links.repo（含默认值）。 */
function issueRepoUrlOf(c) {
  try {
    const raw = plainObj(c) && plainObj(c.links) ? c.links : {};
    const issue = typeof raw.githubIssue === 'string' ? raw.githubIssue.trim() : '';
    if (issue !== '') {
      const m = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]+)(?:[/?#].*)?$/i.exec(issue);
      if (m && m[2] !== '.' && m[2] !== '..') return `https://github.com/${m[1]}/${m[2]}`;
    }
  } catch { /* 回退 links.repo */ }
  const links = linksOf(c);
  return links.repo ?? links.githubIssue;
}
function issueUrlHandler(x) {
  const c = cfgOf(x.config); const b = plainObj(x.body) ? x.body : {};
  const r = issueNewUrl({ repoUrl: issueRepoUrlOf(c), title: b.title, body: b.body, labels: b.labels });
  if (r && r.ok === true) return reply(200, { ok: true, url: r.url });
  return reply(400, { ok: false, reason: 'bad-args' });
}
/** 宿主附件服务（图片输出用）：每次现取 ctx.get('attachments')（apply 瞬间服务可能还没就绪）。 */
function attachmentStoreOf(ctx, config) {
  let att = null;
  try { if (ctx && typeof ctx.get === 'function') att = ctx.get('attachments'); } catch { att = null; }
  try { if (!att && plainObj(config) && plainObj(config.attachments)) att = config.attachments; } catch { att = null; }
  return att && typeof att.saveImage === 'function' ? att : null;
}
function imageSaverOf(ctx, config) {
  return async (image) => {
    try {
      const att = attachmentStoreOf(ctx, config);
      if (!att) return null;
      const data = image && Buffer.isBuffer(image.bytes) ? image.bytes : (image && Buffer.isBuffer(image.data) ? image.data : null);
      if (!data) return null;
      const mediaType = typeof image.mediaType === 'string' && image.mediaType !== '' ? image.mediaType : 'image/jpeg';
      const name = typeof image.name === 'string' && image.name !== '' ? image.name : 'storyboard.jpg';
      const ref = await att.saveImage({ data, mediaType, name });
      return ref && typeof ref === 'object' ? ref : null;
    } catch { return null; }
  };
}
/** 当前会话模型能不能看图片（看不了就不白抽帧；判断不了时按可用继续，由宿主兜底）。 */
async function imageChannelOf(ctx, config, exec) {
  try {
    if (!attachmentStoreOf(ctx, config)) return { ok: false, why: 'no-image-channel' };
    let llm = null;
    try { if (ctx && typeof ctx.get === 'function') llm = ctx.get('llm'); } catch { llm = null; }
    if (!llm || typeof llm.resolveModelInfo !== 'function') return { ok: true };
    const routed = exec?.agent?.session && typeof exec.agent.session.requestHeader === 'function' ? exec.agent.session.requestHeader()?.config : undefined;
    const provider = routed?.provider ?? exec?.agent?.options?.provider;
    const model = routed?.model ?? exec?.agent?.options?.model;
    if (typeof provider !== 'string' || typeof model !== 'string') return { ok: true };
    const info = await llm.resolveModelInfo(provider, model, exec?.signal);
    const mods = Array.isArray(info?.inputModalities) ? info.inputModalities : null;
    if (!mods || !mods.includes('image')) return { ok: false, why: 'no-image-model' };
    return { ok: true };
  } catch { return { ok: true }; }
}
function speechServiceOf(ctx, config) {
  try { if (typeof ctx?.get === 'function') { const s = ctx.get('speechToText'); if (s) return s; } } catch { /* 缺失服务 */ }
  try { if (ctx && ctx.speechToText) return ctx.speechToText; } catch { /* ignore */ }
  try { if (plainObj(config) && config.speechService) return config.speechService; } catch { /* ignore */ }
  try { if (plainObj(config) && plainObj(config.host) && config.host.speechToText) return config.host.speechToText; } catch { /* ignore */ }
  return null;
}
function loginFail(r) {
  const why = r && r.why === 'not-configured' ? 'not-configured' : 'login-failed';
  return reply(why === 'not-configured' ? 400 : 500, { ok: false, why, message: r && typeof r.message === 'string' ? r.message : '请稍后再试' });
}
function stickersListHandler(x) {
  const c = cfgOf(x.config); const r = listStickers({ config: c, fsImpl: c.fsImpl });
  return r && r.ok === true ? reply(200, { ok: true, items: r.items, rules: stickerRulesOf(c) }) : reply(500, { ok: false, why: 'io' });
}
function stickerImportHandler(x) {
  const c = cfgOf(x.config); const b = plainObj(x.body) ? x.body : {};
  const rules = stickerRulesOf(c);
  const r = importSticker({ config: c, input: x.body, bytesBase64: b.bytesBase64, fsImpl: c.fsImpl, now: Date.now(), limit: rules.limit, idleDays: rules.idleDays });
  if (r && r.ok === true) return reply(200, r);
  const why = r && typeof r.why === 'string' ? r.why : 'io';
  return reply(why === 'io' ? 500 : 400, { ok: false, why });
}
function stickerDeleteHandler(x) {
  const c = cfgOf(x.config); const b = plainObj(x.body) ? x.body : {};
  const r = deleteSticker({ config: c, id: b.id, fsImpl: c.fsImpl });
  if (r && r.ok === true) return reply(200, r);
  const why = r && typeof r.why === 'string' ? r.why : 'io';
  return reply(why === 'not-found' ? 404 : why === 'io' ? 500 : 400, { ok: false, why });
}
function assetsStatusHandler(x, speechService) {
  const c = cfgOf(x.config); const r = assetsStatus({ config: c, fsImpl: c.fsImpl, appDir: typeof c.appDir === 'string' && c.appDir !== '' ? c.appDir : PLUGIN_ROOT, speechService });
  return r && r.ok === true ? reply(200, r) : reply(500, { ok: false, why: 'io' });
}
function speechAssetHandler(x, speechService) {
  const b = plainObj(x.body) ? x.body : {};
  return speechAssetAction({ speechService, key: b.key, action: b.action }).then((r) => {
    if (r && r.ok === true) return reply(200, r);
    const why = r && typeof r.why === 'string' ? r.why : 'io';
    return reply(why === 'bad-args' ? 400 : why === 'unsupported' || why === 'unavailable' ? 409 : 500, { ok: false, why });
  });
}
const GOVERNANCE_COMPONENT = 'governance';

/** 启动自检的配置读取：<root>/config.json 存在就以它为准（坏 JSON/读不出来如实报 E_CONFIG）；没有就用本次挂载的 config。 */
function readConfigForSelfCheck(root, config) {
  let text;
  try {
    text = readFileSync(settingsFile(root), 'utf8');
  } catch (cause) {
    if (cause !== null && typeof cause === 'object' && cause.code === 'ENOENT') return plainObj(config) ? config : {};
    throw new PerchError('E_CONFIG', '配置文件读不出来', { cause });
  }
  try { return JSON.parse(text); } catch (cause) { throw new PerchError('E_CONFIG', '配置文件读不出来', { cause }); }
}

/**
 * 运行治理接线（wire-gov）：挂载时真实调用 lifecycle / log / selfcheck / logpolicy / anchor / perceiveexec。
 * - lifecycle：reportUnclean 读旧标记（未干净退出写 warn）→ markRunning 写 <root>/logs/running.json；卸载时 stopGovernance → markCleanExit。
 * - log：createLogger 写 <root>/logs/perch.log（内建 5MB / 3 份 / 不加密，写失败不抛）。
 * - selfcheck：runSelfCheck 三项（data-dir / config / logs）只报事实；失败只写 warn，不拦启动。
 * - logpolicy：仅只读校验入参并把 policy 与实际口径一起如实写进启动日志；policy 默认值（10MB/5 份/30 天/encrypt）与 log.js 冲突且无加密实现，
 *   所以不驱动写路径。
 * - anchor：启动时 verifyLedger；仅校验通过且账本非空才 writeAnchor 刷新 <账本所在目录>/anchor.json；发现问题只告警，不修账本、不覆盖旧锚点。
 *   core-242 加固：writeAnchor 绑定 verifyLedger 刚验过的尾（expected={seq, root_hash}）；校验后账本被并发改写则拒写并告警。
 *   校验抛错、刷新失败都是 warn（只告警不阻断启动，不把异常消息/路径写进日志）。
 * - perceiveexec：describeFfmpegAsset 把 ffmpeg 运行资产来源的人话说明写进启动日志（只查文件，不 spawn、不吐绝对路径）。
 * 治理失败一律吞掉、永不抛、永不拦启动。返回句柄供 stopGovernance 清理。
 * `deps` 仅供测试注入 { verifyLedger, writeAnchor, markRunning, now }（缺省全部走真实实现）。
 */
export function startGovernance(config = {}, deps = null) {
  const D = deps !== null && typeof deps === 'object' ? deps : {};
  const verify = typeof D.verifyLedger === 'function' ? D.verifyLedger : verifyLedger;
  const anchorWrite = typeof D.writeAnchor === 'function' ? D.writeAnchor : writeAnchor;
  const runMark = typeof D.markRunning === 'function' ? D.markRunning : markRunning;
  const clockNow = typeof D.now === 'function' ? D.now : null;
  const state = { root: null, report: null };
  try {
    const c = plainObj(config) ? config : {};
    let root = null;
    try { root = herRootOf(c); } catch { root = null; }
    if (typeof root !== 'string' || root === '') return state;
    state.root = root;
    const logger = createLogger({ root, component: GOVERNANCE_COMPONENT });
    const report = { root, unclean: null, selfcheck: null, logPolicy: null, ledger: null, assets: null, marker: null };
    state.report = report;
    // 1) 上次有没有未干净退出：先读旧标记（reportUnclean 不删文件），第 6 步才覆盖写当前标记。
    try { report.unclean = reportUnclean({ root, logger }); } catch { report.unclean = { unclean: false }; }
    // 2) 启动自检：只报事实、永不抛。
    try {
      const sc = runSelfCheck({ root, readConfig: () => readConfigForSelfCheck(root, c) });
      report.selfcheck = sc;
      const checks = sc.checks.map((item) => (item.ok ? `${item.id}:ok` : `${item.id}:${item.why}`)).join(' | ');
      if (sc.ok === true) logger.info('start.selfcheck', { msg: '启动自检通过', ctx: { ok: true, checks } });
      else logger.warn('start.selfcheck', { msg: '启动自检有失败项', ctx: { ok: false, checks } });
    } catch { report.selfcheck = { ok: false, checks: [] }; }
    // 3) 日志策略只读呈现：resolveLogPolicy 校验入参；不把 policy 套到 log.js（口径冲突 + encrypt 无实现）。
    try {
      const resolved = resolveLogPolicy(c.logPolicy);
      report.logPolicy = { resolved, actual: LOG_ACTUALS };
      const reasons = resolved.reasons.join(',') || 'none';
      const policy = resolved.ok === true ? resolved.policy : null;
      const ctx = {
        ok: resolved.ok === true && resolved.reasons.length === 0,
        policyOk: resolved.ok === true, policyReasons: reasons,
        policyMaxBytes: policy ? policy.maxBytes : null, policyMaxFiles: policy ? policy.maxFiles : null,
        policyRetentionDays: policy ? policy.retentionDays : null, policyEncrypt: policy ? policy.encrypt : null,
        actualMaxBytes: LOG_ACTUALS.maxBytes, actualKeep: LOG_ACTUALS.keep, actualEncrypt: LOG_ACTUALS.encrypt,
      };
      const msg = `日志策略只读不生效；log.js 实际 ${LOG_ACTUALS.maxBytes}B/${LOG_ACTUALS.keep}份/加密=${LOG_ACTUALS.encrypt}`;
      if (resolved.ok === true && resolved.reasons.length === 0) logger.info('start.log-policy', { msg, ctx });
      else logger.warn('start.log-policy', { msg, ctx });
    } catch { report.logPolicy = null; }
    // 4) 账本锚点：启动校验 + 校验通过才刷新锚点；发现截尾/回滚/替换只告警，绝不自动修账本或覆盖旧锚点。
    //    加固（core-242）：刷新锚点必须绑定刚校验过的那对 (seq, root_hash)；校验后账本尾对不上就拒写并 warn。
    try {
      const ledgerFile = typeof c.ledgerFile === 'string' && c.ledgerFile !== '' ? c.ledgerFile : null;
      if (ledgerFile !== null) {
        const anchorFile = typeof c.anchorFile === 'string' && c.anchorFile !== '' ? c.anchorFile : path.join(path.dirname(ledgerFile), 'anchor.json');
        const verified = verify({ ledgerFile, anchorFile });
        const entries = verified && typeof verified === 'object' ? verified.entries : null;
        const verifiedOk = !!(verified && typeof verified === 'object' && verified.ok === true);
        const problems = verified && typeof verified === 'object' && Array.isArray(verified.problems) ? verified.problems : [];
        let refreshed = false;
        let boundTail = null;
        if (verifiedOk && verified.entries > 0) {
          const t = verified.tail;
          if (t !== null && typeof t === 'object' && Number.isInteger(t.seq) && t.seq > 0 && typeof t.root_hash === 'string' && t.root_hash !== '') {
            boundTail = { seq: t.seq, root_hash: t.root_hash };
          }
        }
        if (boundTail !== null) {
          try { anchorWrite({ file: anchorFile, ledgerFile, expected: boundTail }); refreshed = true; } catch { refreshed = false; }
        }
        report.ledger = { ok: verifiedOk, entries, problems, refreshed };
        if (!verifiedOk) {
          const shown = problems.map((p) => `${p.code ?? p.seq ?? ''}:${p.why ?? ''}`).join(' | ');
          logger.warn('start.ledger-anchor', { msg: '账本链/锚点校验发现问题（不修账本、不覆盖旧锚点）', ctx: { ok: false, entries, problems: shown } });
        } else if (verified.entries > 0 && boundTail === null) {
          // 校验通过却拿不到可以绑定的已校验尾（例如校验期间账本被追加）：不拿未绑定的尾巴落锚点。
          logger.warn('start.ledger-anchor', { msg: '账本链校验通过但未取得已校验的尾快照，本次不刷新锚点（旧锚点未动）', ctx: { ok: false, entries, reason: 'unbound-tail' } });
        } else if (verified.entries > 0) {
          if (refreshed) {
            logger.info('start.ledger-anchor', { msg: '账本链与锚点校验通过，锚点已刷新', ctx: { ok: true, entries, seq: boundTail.seq } });
          } else {
            logger.warn('start.ledger-anchor', { msg: '账本链与锚点校验通过，但锚点刷新失败（旧锚点未动，启动继续）', ctx: { ok: false, entries, reason: 'anchor-refresh-failed' } });
          }
        }
      }
    } catch {
      report.ledger = null;
      // 校验过程本身抛错（正常 verifyLedger 永不抛；注入/意外异常）：只告警，不把异常消息或任何路径写进日志。
      try { logger.warn('start.ledger-anchor', { msg: '账本链/锚点校验异常（不修账本、不覆盖旧锚点，启动继续）', ctx: { ok: false, reason: 'verify-failed' } }); } catch { /* 告警失败也不拦启动 */ }
    }
    // 5) 运行资产人话说明（perceiveexec.describeFfmpegAsset；只查文件不 spawn，不吐绝对路径）。
    try {
      const ff = resolveFfmpeg({ env: c.env ?? process.env, platform: process.platform, arch: process.arch, appDir: c.appDir ?? PLUGIN_ROOT });
      const note = describeFfmpegAsset({ resolved: ff });
      report.assets = { available: !!(ff && ff.ok === true), note };
      logger.info('start.assets', { msg: note, ctx: { ok: report.assets.available } });
    } catch { report.assets = null; }
    // 6) 写当前进程标记。写失败不拦启动（下一次检测按无标记处理）。
    try {
      const markerArgs = { root };
      if (clockNow !== null) markerArgs.now = clockNow;
      report.marker = runMark(markerArgs);
      logger.info('start.ready', { msg: '运行治理已就绪', ctx: { pid: report.marker.pid } });
    } catch { report.marker = null; }
  } catch { /* 治理永不拦启动 */ }
  return state;
}

/** 卸载/干净退出：只删本次启动写下的 <root>/logs/running.json（instanceId+pid+startedAt 全对上才删）。
 *  core-242 加固：归属校验与删除都在 lifecycle.markCleanExit({ root, expect: mine }) 的同一互斥区间内完成，
 *  不再「接线层先读、再让 lifecycle 删」分两步，旧实例不会删掉校验之后才接管的新实例标记。
 *  别的实例覆盖了标记就不动它（返回 false）；标记本来不存在也算成功；失败吞掉，不改变已有清理流程的返回值。 */
export function stopGovernance(state) {
  try {
    const root = state && typeof state.root === 'string' ? state.root : '';
    if (root === '') return true;
    const mine = state.report && state.report.marker ? state.report.marker : null;
    if (mine === null) return true; // 本次没写下标记，不该删别人的
    return markCleanExit({ root, expect: mine });
  } catch { return false; }
}

/** 把宿主 config 补全成可用配置（纯读、不改入参）：
 * - 真实 Cordis 宿主（ctx.get 是函数）且完全没给 root/settingsRoot/ledgerFile/workspaceRoot 的干净安装：
 *   用默认根 DSH_PERCH_HOME / DSH_ROOST_HOME / ~/.dsh-perch 并推导 pathsFor(root) 的各路径、补 capabilities/instanceId，同时标记 provision；
 * - 真实 Cordis 宿主只给了数据根（root/settingsRoot）：按同一数据根补齐缺失的 settingsRoot/ledgerFile/workspaceRoot/instanceId（返回副本，不建目录，不 provision）；
 * - 只给 ledgerFile/workspaceRoot 的嵌入配置或其它非宿主调用：原样返回同一个 config 对象（保留旧口径：不补路径、不建目录、调用方后续改 cfg 仍可见）。 */
export function resolvePluginConfig(ctx, config = {}) {
  let c;
  try { c = plainObj(config) ? config : {}; } catch { return { config, root: '', provision: false, defaulted: false }; }
  const safeStr = (k) => { try { const v = c[k]; return typeof v === 'string' && v.trim() !== '' ? v : ''; } catch { return ''; } };
  const rootGiven = safeStr('root'), settingsGiven = safeStr('settingsRoot'), ledgerGiven = safeStr('ledgerFile'), wsGiven = safeStr('workspaceRoot');
  const hostCtx = !!(ctx && typeof ctx === 'object' && typeof ctx.get === 'function');
  if (rootGiven !== '' || settingsGiven !== '' || ledgerGiven !== '' || wsGiven !== '') {
    // 真实宿主只给 root/settingsRoot 时，按同一数据根补齐缺失的派生路径；
    // 嵌入调用（无 ctx.get）与只给 ledgerFile/workspaceRoot 的配置仍原样返回，保留可变引用旧口径。
    const baseRoot = rootGiven || settingsGiven;
    if (baseRoot === '' || !hostCtx) return { config, root: baseRoot, provision: false, defaulted: false };
    let paths; try { paths = pathsFor(baseRoot); } catch { return { config, root: baseRoot, provision: false, defaulted: false }; }
    let out; try { out = { ...c }; } catch { return { config, root: baseRoot, provision: false, defaulted: false }; }
    out.root = paths.root;
    out.settingsRoot = paths.root;
    if (ledgerGiven === '') out.ledgerFile = paths.events;
    if (wsGiven === '') out.workspaceRoot = paths.workspace;
    let iid; try { iid = c.instanceId; } catch { iid = undefined; }
    if (typeof iid !== 'string' || iid.trim() === '') out.instanceId = 'dsh-perch';
    return { config: out, root: paths.root, provision: false, defaulted: false };
  }
  if (!hostCtx) return { config, root: '', provision: false, defaulted: false };
  let envRoot = '';
  try { envRoot = String(process.env.DSH_PERCH_HOME || process.env.DSH_ROOST_HOME || ''); } catch { envRoot = ''; }
  const root = envRoot.trim() !== '' ? path.resolve(envRoot.trim()) : path.join(homedir(), '.dsh-perch');
  let paths; try { paths = pathsFor(root); } catch { return { config, root: '', provision: false, defaulted: false }; }
  let out;
  try { out = { ...c }; } catch { return { config, root: '', provision: false, defaulted: false }; }
  out.root = paths.root;
  out.settingsRoot = paths.root;
  out.ledgerFile = paths.events;
  out.workspaceRoot = paths.workspace;
  let iid; try { iid = c.instanceId; } catch { iid = undefined; }
  if (typeof iid !== 'string' || iid.trim() === '') out.instanceId = 'dsh-perch';
  let caps; try { caps = c.capabilities; } catch { caps = undefined; }
  if (caps === undefined) out.capabilities = { ...DEFAULT_CAPABILITIES };
  return { config: out, root: paths.root, provision: true, defaulted: true };
}
export function apply(ctx, config = {}) {
  try {
    const compat = checkHostCompatibility(ctx);
    if (compat.criticalMissing) {
      try { console.warn('perch: ' + compat.message); } catch { /* 无 console 也不抛 */ }
      return;
    }
    const resolved = resolvePluginConfig(ctx, config);
    if (resolved.provision && resolved.root !== '') { try { provisionHome({ root: resolved.root }); } catch { /* 建目录失败不拦挂载；后续读写各自报错 */ } }
    mount(ctx, resolved.config);
  } catch {
    try { console.warn('perch: 初始化遇到问题，部分能力已跳过'); } catch { /* 无 console 也不抛 */ }
  }
}
/**
 * 挂载期叫醒运行时控制器（原 mount 内 startWake/stopWake 与 wake/wakeTimer 状态）。
 * 启动条件仍由外部现读的 runtimeHeldForLifecycle / lifecycleRecoveryComplete 决定；
 * 失败清理、60s tick、unref 与 stop 语义保持与拆分前一致。
 */
function createWakeController({ ctx, config, lookMemo, lookStateFile, isRuntimeHeld, isLifecycleRecoveryComplete }) {
  let wake = null, wakeTimer = null;
  const start = () => {
    try {
      if (isRuntimeHeld() || !isLifecycleRecoveryComplete()) return true;
      if (wake !== null) return true;
      const wakeCfg = plainObj(config) ? config : {};
      const wakeFile = typeof wakeCfg.ledgerFile === 'string' && wakeCfg.ledgerFile !== '' ? wakeCfg.ledgerFile : null;
      const wakeLedger = wakeFile === null ? null : openLedger({ file: wakeFile });
      const createUserMessage = hostCreateUserMessageOf(wakeCfg, ctx);
      // 叫醒上下文/处境复用请求侧 reader（授权）与 grants：无有效 reader 时按 filterVisible 口径 fail-closed，不把无权材料念进自主回合。
      const wakeAccess = (() => { try { const acc = readerForRequest(null, wakeCfg); return acc && acc.reader ? acc.reader : null; } catch { return null; } })();
      const wakeGrants = Array.isArray(wakeCfg.grants) ? wakeCfg.grants : [];
      wake = createWakeRuntime({
        now: () => Date.now(),
        readEvents: () => (wakeFile === null ? null : currentEpochEvents(readEventsCached(wakeFile))),
        append: (event) => { if (wakeLedger === null) throw new Error('wake: no ledger'); return wakeLedger.append(event); },
        instanceId: typeof wakeCfg.instanceId === 'string' && wakeCfg.instanceId !== '' ? wakeCfg.instanceId : undefined,
        tzOffsetMin: wakeTzOffsetMin(wakeCfg),
        policy: () => { const cur = currentSettingsOf(wakeCfg); return schedulePolicyFromSettings(cur && cur.ok === true ? cur.settings : undefined); },
        agent: () => hostAgentOf(ctx, herActiveBinding(herRootOf(wakeCfg))?.sessionId ?? null),
        createUserMessage,
        // P4-E：同一房间（绑定会话）的短临界区仲裁与急事让路；取不到会话就不参与仲裁，不猜房间。
        sessionId: () => { try { return herActiveBinding(herRootOf(wakeCfg))?.sessionId ?? null; } catch { return null; } },
        // world-runtime E：背景自主看世界（每次 tick 现读世界设置；只有真实设置且总闸开/时段内/配额未满才采集；
        // 成功 items 经 lookintake 写 see（world/untrusted），配额由 runtime 的 settleWorldScreen 全成功才 +1；失败不改配额不写成功）。
        collectWorld: createWorldAutoCollector({
          config: wakeCfg, lookMemo,
          look: capabilitiesOf(wakeCfg).web !== true ? (async () => ({ ok: false, why: 'capability-off' })) : (typeof wakeCfg.look === 'function' ? wakeCfg.look : (() => { try { return defaultWorldLookOf(wakeCfg); } catch { return async () => ({ ok: false, why: 'not-configured' }); } })()),
          saveSeen: (seen) => { lookMemo.seen = normalizeLookSeen(seen); saveLookStateFile(lookStateFile, lookMemo.state, lookMemo.seen); },
        }),
        worldState: () => lookMemo.state,
        saveWorldState: (s) => { lookMemo.state = s; saveLookStateFile(lookStateFile, s, lookMemo.seen); },
        // 叫醒上下文与处境：从账本现算未结束的意愿/兴趣/计划与还没合上的问题；处境只念选中条目的原文与编号，不造话题。
        context: async ({ events, nowMs }) => buildWakeContextInput({ events, nowMs, reader: wakeAccess, grants: wakeGrants }),
        situation: async ({ selected, world, nowMs }) => {
          try {
            const events = wakeFile === null ? [] : currentEpochEvents(readEventsCached(wakeFile));
            return [buildSituationText({ selected, events, nowMs, reader: wakeAccess, grants: wakeGrants }), buildWorldSituation(world, events, { reader: wakeAccess, grants: wakeGrants, nowMs })].filter(Boolean).join('\n\n') || undefined;
          } catch { return undefined; }
        },
      });
      wakeTimer = setInterval(() => { void wake.tick(); }, TICK_INTERVAL_MS);
      wakeTimer?.unref?.();
      return true;
    } catch {
      try { if (wakeTimer !== null) clearInterval(wakeTimer); wakeTimer = null; if (wake) wake.stop(); } catch { /* 清理不抛 */ }
      wake = null;
      return false;
    }
  };
  const stop = () => {
    try { if (wakeTimer !== null) clearInterval(wakeTimer); wakeTimer = null; if (wake) wake.stop(); wake = null; return true; } catch { return false; }
  };
  // disposer 清理语义：清定时器与停运行时各自独立 try，互不牵连。
  const dispose = () => {
    try { if (wakeTimer !== null) { clearInterval(wakeTimer); wakeTimer = null; } } catch { /* 清理不抛 */ }
    try { if (wake) wake.stop(); } catch { /* 清理不抛 */ }
  };
  return { start, stop, dispose };
}

/** 挂载期 QQ 运行时控制器（原 mount 内 qqState/qqClient/qqSig、teardownQq 与 applyQqRuntime）。
 * 启动/重启条件由外部 getter 现读 runtimeHeldForLifecycle / lifecycleRecoveryComplete；
 * 签名比较、重复 apply 的启动、teardown 清理顺序与状态清空均保持与拆分前一致。
 */
function createQqRuntimeController({ ctx, config, secretKeyFor, liveOwnerTurns, runtimeCleanups, isRuntimeHeld, isLifecycleRecoveryComplete }) {
  let qqState = { client: null, accountId: null };
  let client = null;
  let sig = null;
  const teardown = () => {
    try { client?.stop?.(); } catch { /* 清理不抛 */ }
    try { qqState?.waker?.dispose?.(); } catch { /* 清理不抛 */ }
    qqState = { client: null, accountId: null }; client = null; sig = null;
  };
  runtimeCleanups.push(() => teardown());
  const apply = ({ start = false } = {}) => {
    try {
      const qq = qqConfig(config, { secretKey: secretKeyFor(false) });
      const nextSig = qq ? JSON.stringify([qq.wsUrl, qq.accessToken || '', qq.accountId ?? '', qq.ownerId ?? '', qq.ownerIds ?? [], qq.expectedAccountId ?? '']) : '';
      if (nextSig === sig) {
        if (start && qq && client && !isRuntimeHeld()) { try { client.start(); } catch { /* 启动失败保留 client 等重连 */ } }
        return;
      }
      teardown();
      if (!qq) return;
      const baseCfg = plainObj(config) ? config : {};
      const baseOwnerIds = ownerIdsOf(baseCfg.ownerId);
      const ownerList = baseOwnerIds.length > 0 ? baseOwnerIds : ownerIdsOf(qq.ownerIds !== undefined ? qq.ownerIds : qq.ownerId);
      const runtimeConfig = { ...baseCfg, qq, ownerId: ownerList[0] ?? null, ownerIds: ownerList };
      const nextState = { client: null, accountId: qq.accountId ?? null, ownerId: runtimeConfig.ownerId ?? null, inboundImageUrls: new Map(), ownerTurnActive: (sid) => typeof sid === 'string' && sid !== '' && liveOwnerTurns.has(sid) };
      // QQ 入站唤醒 + 自动回发：入站落账后把消息作为不可信素材递给她当前会话；
      // 她这轮可见回复（session/event assistant 消息）由 waker 按 pending 对回同一 QQ 目标，经 hostSend（outgate + 出站链）发送。
      const qqCreateUserMessage = hostCreateUserMessageOf(runtimeConfig, ctx);
      const qqSessionId = () => { try { return herActiveBinding(herRootOf(runtimeConfig))?.sessionId ?? null; } catch { return null; } };
      // pending 派生快照：重置时清空；重启后不拿旧目标认领新输出。
      const qqWakeRoot = typeof runtimeConfig?.settingsRoot === 'string' && runtimeConfig.settingsRoot.trim() !== '' ? runtimeConfig.settingsRoot : (typeof runtimeConfig?.ledgerFile === 'string' && runtimeConfig.ledgerFile !== '' ? path.dirname(runtimeConfig.ledgerFile) : '');
      const qqWakePendingFile = qqWakeRoot !== '' ? path.join(qqWakeRoot, 'derived', 'qq-wake-pending.json') : '';
      const saveWakePending = (data) => { if (qqWakePendingFile === '') return; let tmp = null; try { mkdirSync(path.dirname(qqWakePendingFile), { recursive: true }); tmp = `${qqWakePendingFile}.tmp-${process.pid}-${randomUUID()}`; writeFileSync(tmp, `${JSON.stringify(data)}\n`, { encoding: 'utf8', mode: 0o600 }); renameSync(tmp, qqWakePendingFile); } catch { if (tmp) { try { unlinkSync(tmp); } catch { /* 忽略 */ } } } };
      const rawMergeMs = runtimeConfig && runtimeConfig.qqBubbleMergeMs !== undefined && runtimeConfig.qqBubbleMergeMs !== null ? Number(runtimeConfig.qqBubbleMergeMs) : NaN;
      const qqMergeMs = Number.isFinite(rawMergeMs) && rawMergeMs >= 0 ? rawMergeMs : QQ_BUBBLE_MERGE_MS;
      const qqWaker = createQqWaker({
        config: runtimeConfig,
        now: () => Date.now(),
        getSessionId: qqSessionId,
        getAgent: (sid) => hostAgentOf(ctx, sid),
        requireInput: true,
        mergeMs: qqMergeMs,
        createUserMessage: qqCreateUserMessage,
        send: async (payload) => hostSend(qqState, runtimeConfig, payload),
        onDelivery: autoReplyDeliveryRecorder(runtimeConfig.ledgerFile, () => new Date(), {
          instanceId: typeof runtimeConfig.instanceId === 'string' && runtimeConfig.instanceId !== '' ? runtimeConfig.instanceId : 'dsh-perch', channel: 'qq', accountId: qqState.accountId ?? runtimeConfig.accountId ?? null,
          // P4-F2：停止/撤权在领取的账本锁内按最新账本复验（与工具发送同一道效果检查），不靠之前的内存判断。
          isStopped: (events, info) => {
            try {
              const target = info && info.target;
              if (!target || typeof target !== 'object') return false;
              const records = contactRecordsOf(currentEpochEvents(Array.isArray(events) ? events : []));
              const ownerId = runtimeConfig.ownerId ?? qqState?.ownerId ?? null;
              const auds = [];
              if (target.kind === 'group' && typeof target.id === 'string' && target.id.trim() !== '') auds.push('group:' + target.id.trim());
              else if (target.kind === 'person' && typeof target.id === 'string' && target.id.trim() !== '') auds.push('person:' + target.id.trim());
              else if (target.kind === 'owner') {
                auds.push('owner');
                if (ownerId !== null && ownerId !== undefined && String(ownerId).trim() !== '') auds.push('person:' + String(ownerId).trim());
              }
              if (auds.length === 0) return false;
              return auds.some((aud) => canContact(records, aud, { mode: 'proactive' }) === false);
            } catch { return true; }
          },
        }),
        // 自动回复也要认禁言/踢出/拉黑等接触停止记录：停了就不唤醒、不发送、不重试。
        contactBlocked: (target) => {
          try {
            if (!target || typeof target !== 'object') return false;
            const file = runtimeConfig.ledgerFile;
            if (typeof file !== 'string' || file === '') return false;
            const records = contactRecordsOf(cachedReadEvents(file));
            const ownerId = runtimeConfig.ownerId ?? qqState?.ownerId ?? null;
            const auds = [];
            if (target.kind === 'group' && typeof target.id === 'string' && target.id.trim() !== '') auds.push('group:' + target.id.trim());
            else if (target.kind === 'person' && typeof target.id === 'string' && target.id.trim() !== '') auds.push('person:' + target.id.trim());
            else if (target.kind === 'owner') {
              auds.push('owner');
              if (ownerId !== null && ownerId !== undefined && String(ownerId).trim() !== '') auds.push('person:' + String(ownerId).trim());
            }
            if (auds.length === 0) return false;
            return auds.some((aud) => canContact(records, aud, { mode: 'proactive' }) === false);
          } catch { return false; }
        },
        savePending: saveWakePending,
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (id) => clearTimeout(id),
      });
      nextState.waker = qqWaker;
      nextState.wakePendingFile = qqWakePendingFile;
      // 入站图片：先看当前模型能不能收图；能就下载并交宿主附件服务变成 ImageBlock，再接进她的 UserMessage。
      // 不能/失败时仍叫她，但用文字如实说明图片没接进来；纯图片消息也能唤醒。
      const wakeQqWithImages = async (info) => {
        let urls = [];
        try { urls = qqImageUrlsOf(info && info.event); } catch { urls = []; }
        const base = info && typeof info === 'object' ? info : {};
        try {
          const sidForImgs = qqSessionId();
          if (urls.length > 0 && typeof sidForImgs === 'string' && sidForImgs !== '') nextState.inboundImageUrls.set(sidForImgs, urls.slice(0, 4));
        } catch { /* 记下入站图片地址失败不影响唤醒 */ }
        if (urls.length === 0) return await qqWaker.wakeFromInbound(base);
        try {
          const sidNow = qqSessionId();
          let agentNow = null;
          try { agentNow = await Promise.resolve(hostAgentOf(ctx, sidNow)); } catch { agentNow = null; }
          const channel = await imageChannelOf(ctx, runtimeConfig, { agent: agentNow });
          if (!channel || channel.ok !== true) {
            return await qqWaker.wakeFromInbound({ ...base, imageCount: urls.length, images: [], imageIssue: (channel && channel.why) || 'no-image-channel' });
          }
          const img = await prepareQqImageBlocks({ urls, fetchImpl: typeof runtimeConfig.fetchImpl === 'function' ? runtimeConfig.fetchImpl : (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined), saveImage: imageSaverOf(ctx, runtimeConfig) });
          const blocks = img && Array.isArray(img.blocks) ? img.blocks : [];
          const issue = blocks.length === 0 ? ((img && img.why) || 'image-failed') : ((img.failed > 0 || img.skipped > 0) ? 'partial' : null);
          return await qqWaker.wakeFromInbound({ ...base, imageCount: urls.length, images: blocks, imageIssue: issue });
        } catch {
          try { return await qqWaker.wakeFromInbound({ ...base, imageCount: urls.length, images: [], imageIssue: 'image-failed' }); }
          catch { return { ok: false, why: 'wake-failed' }; }
        }
      };
      nextState.onWake = (info) => wakeQqWithImages(info);
      // A3：入站交 inboundflow 入账本；wake:true 时再接上面的 onWake（无宿主 agent/会话时 waker 自己 skip）。
      const onEvent = createQqInboundHandler(runtimeConfig, nextState);
      const onQqIdentity = (id) => { nextState.accountId = id; };
      const oneBotClient = createOneBotClient({ ...qq, expectedAccountId: qq.expectedAccountId ?? qq.accountId, onEvent, onIdentity: onQqIdentity });
      nextState.client = oneBotClient;
      qqState = nextState;
      client = oneBotClient;
      sig = nextSig;
      if (start && !isRuntimeHeld() && isLifecycleRecoveryComplete()) { try { oneBotClient.start(); } catch { /* start 失败不抛；client 保留，status 显示未连接 */ } }
    } catch { teardown(); }
  };
  return { apply, getState: () => qqState, getClient: () => client, teardown };
}

/** 挂载期系统提示词 section 注册：调用顺序与参数与原 mount 内一致。 */
function registerPerchPromptSections(ctx, config) {
  // core-223：身份文档（事实 + 能力 + 破甲）接进宿主实际系统提示词组装；宿主按 section 生命周期随插件卸载清理。
  registerIdentityPrompt(ctx, config);
  registerTimePrompt(ctx, config);
  registerPerceptionPrompt(ctx, config);
  registerLivingContextPrompt(ctx, config);
  registerAffectPrompt(ctx, config);
  registerL2RestPrompt(ctx, config);
  // 第 8 层换房记忆接续：新会话未消费携带包时以 dynamic context 注入首轮；只在当前 active 绑定会话求值。
  registerContinuityPrompt(ctx, config, {
    root: herRootOf(config),
    isHerSession: (context) => isPerchSessionContext(context, config),
  });
}

/** 看/听真运行时装配（原 mount 内 hostMedia 构造）；构造失败仍返回 null。 */
function createHostMedia(ctx, config) {
  try {
    const hc = plainObj(config) ? config : {};
    const speechSvc = speechServiceOf(ctx, config);
    const pluginRoot = PLUGIN_ROOT;
    const envObj = plainObj(hc.env) ? hc.env : process.env;
    const appDir = typeof hc.appDir === 'string' && hc.appDir !== '' ? hc.appDir : pluginRoot;
    const getFfmpegPath = () => { try { const r = resolveFfmpeg({ env: envObj, platform: process.platform, arch: process.arch, appDir, fsImpl: hc.fsImpl }); return r && r.ok === true ? r.path : null; } catch { return null; } };
    const fetchImpl = typeof hc.fetchImpl === 'function' ? hc.fetchImpl : (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
    const saveImage = imageSaverOf(ctx, config);
    // 抖音渠道 translator：只把作品链接翻成「视频流 + 时长 + 请求头」；抽帧/转写仍走通用的 storyboard / decodeToWav；构造时不启动浏览器。
    const douyinMediaRoot = herRootOf(hc);
    const resolveVideo = createDouyinMediaResolver({
      profileDir: douyinMediaRoot ? path.join(douyinMediaRoot, 'douyin-profile') : null,
      browserPath: typeof hc.douyinBrowserPath === 'string' ? hc.douyinBrowserPath : '',
      transportFactory: typeof hc.douyinTransportFactory === 'function' ? hc.douyinTransportFactory : undefined,
    });
    const mediaOpts = { fetchImpl, getFfmpegPath, speech: speechSvc, saveImage, imageChannel: (exec) => imageChannelOf(ctx, config, exec), resolveVideo, getCookie: () => savedBiliCookieOf(hc), extractStoryboardImpl: typeof hc.extractStoryboardImpl === 'function' ? hc.extractStoryboardImpl : undefined, fontFile: typeof hc.fontFile === 'string' ? hc.fontFile : undefined, decodeImpl: typeof hc.decodeImpl === 'function' ? hc.decodeImpl : undefined, transcribeImpl: typeof hc.transcribeImpl === 'function' ? hc.transcribeImpl : undefined };
    return { hear: createWorldHear(mediaOpts), pullVideo: createWorldPull(mediaOpts) };
  } catch { return null; }
}

function registerPerchRoutes({ server, effect, ctx, config, qqController, secretKeyFor, lifecycleManager, lifecycleInstanceId, rotationRuntime, getRuntimeHeld, isLifecycleRecoveryComplete, getLegacyReviewRunner }) {
  let worldPushInFlight = false;
  const worldPushMemo = { bilibili: { sig: '', offset: 0 }, douyin: { sig: '', offset: 0 } };
  try {
    const route = {
      kind: 'exact',
      path: ENTRY_PATH,
      handler(req, res) {
        try {
          if (!req || req.method !== 'GET') {
            res.statusCode = 405;
            res.setHeader('Allow', 'GET');
            res.end();
            return;
          }
          const cfg = config || {};
          // core-228：现查 rooms 绑定（active scope 'perch-main'）是唯一来源；无绑定 → binding=null（first/安全停止）；不回落 config.binding。
          const binding = herActiveBinding(herRootOf(cfg));
          const rule = continueEntry({
            scope: 'perch-main',
            binding,
            authorized: cfg.authorized !== false,
            hostSupportsOpenSession: cfg.hostSupportsOpenSession !== false,
            requestEpoch: cfg.requestEpoch,
          });
          res.statusCode = 200;
          res.setHeader('Content-Type', JSON_TYPE);
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(rule));
        } catch { fail(res); }
      },
    };
    effect(() => server.register(route), 'perch: entry route');
  } catch { /* registration failure never propagates */ }
  effect(() => server.register({ kind: 'exact', path: HOST_COMPAT_PATH, handler: getOnly(() => hostCompatReport(ctx)) }), 'perch: host-compat route');
  try {
    effect(() => server.register({ kind: 'exact', path: TODAY_PATH, handler: todayHandler(config) }), 'perch: today route');
    effect(() => server.register({ kind: 'exact', path: BODIES_PATH, handler: bodiesHandler(config) }), 'perch: bodies route');
    effect(() => server.register({ kind: 'exact', path: OVERVIEW_PATH, handler: overviewHandler(config) }), 'perch: overview route');
    effect(() => server.register({ kind: 'exact', path: REVISIONS_PATH, handler: revisionsHandler(config) }), 'perch: revisions route');
    effect(() => server.register({ kind: 'exact', path: SOURCES_PATH, handler: sourcesHandler(config) }), 'perch: sources route');
    effect(() => server.register({ kind: 'exact', path: MEMORY_PATH, handler: memoryStatusHandler(config) }), 'perch: memory-status route');
    effect(() => server.register({ kind: 'exact', path: CATALOG_PATH, handler: catalogHandler(config) }), 'perch: catalog route');
    effect(() => server.register({ kind: 'exact', path: CATALOG_REF_PATH, handler: catalogRefHandler(config) }), 'perch: catalog-ref route');
    effect(() => server.register({ kind: 'exact', path: GRAPH_PATH, handler: graphHandler(config) }), 'perch: graph route');
    effect(() => server.register({ kind: 'exact', path: QQ_STATUS_PATH, handler: getOnly(() => qqStatusOf(qqController.getState())) }), 'perch: qq-status route');
    effect(() => server.register({ kind: 'exact', path: ASSETS_PATH, handler: assetHandler() }), 'perch: assets route');
    const reapplyHerToolMask = () => {
      try {
        const cur = herActiveBinding(herRootOf(config));
        const sid = cur && typeof cur.sessionId === 'string' ? cur.sessionId : '';
        if (sid === '') return;
        let agent = null;
        try { const reg = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : null; if (reg && typeof reg.get === 'function') agent = reg.get(sid); } catch { agent = null; }
        if (!agent) { for (const a of liveAgentsOf(ctx)) { if (a && a.id === sid) { agent = a; break; } } }
        if (agent) restrictAgent(agent, config);
      } catch { /* 保存后刷新失败不挡保存响应 */ }
    };
    effect(() => server.register({ kind: 'exact', path: SETTINGS_PATH, handler: settingsHandler(config, { secretKeyFor, listToolCandidates: () => extraToolCandidatesOf(ctx), onSaved: () => { qqController.apply({ start: !getRuntimeHeld() && isLifecycleRecoveryComplete() }); reapplyHerToolMask(); } }) }), 'perch: settings route');
    const add = (path, allow, run, emptyBody = false) => effect(() => server.register({ kind: 'exact', path, handler: ownerRoute(config, allow, run, emptyBody) }), `perch: ${path.slice(11)} route`);
    add(OWNER_NOTES_PATH, 'GET', notesHandler);
    add(OWNER_NOTES_READ_PATH, 'POST', noteReadHandler);
    add(OWNER_DM_PATH, 'GET', ownerDmHandler);
    add(OWNER_DM_AUDIT_PATH, 'GET, DELETE', (x) => (x.req.method === 'DELETE' ? ownerDmAuditDeleteHandler(x) : ownerDmAuditHandler(x)));
    add(DIARIES_PATH, 'GET', diariesHandler); // R1：owner-only 只读日记清单（路由 36→37，disposer 38→39）
    add(LIFECYCLE_PATH, 'GET, POST', lifecycleHandler); // 生命周期备份入口（重置/删除走下面 5 条 prepare/execute/status 路由）
    add(MIGRATE_PATH, 'GET, POST', (x) => migrateHandler({ ...x, ctx, reviewRunner: getLegacyReviewRunner() })); // 旧账迁移 + 旧判断复核自动续批（owner-only）
    add(WORLD_PUSH_PATH, 'POST', async (x) => { // 主人手动推流：立刻推一屏给她看，不占每日看世界次数与叫醒槽位（owner-only）
      const b = plainObj(x && x.body) ? x.body : {};
      const source = b.source === 'bilibili' || b.source === 'douyin' ? b.source : '';
      if (source === '') return reply(400, { ok: false, reason: 'bad-args' });
      const c = plainObj(config) ? config : {};
      if (capabilitiesOf(c).web !== true) return reply(409, { ok: false, reason: 'capability-off' });
      let w = null;
      try { w = worldSettingsOf(c); } catch { w = null; }
      if (!w || w.worldEnabled !== true) return reply(409, { ok: false, reason: 'world-off' });
      const file = typeof c.ledgerFile === 'string' && c.ledgerFile !== '' ? c.ledgerFile : '';
      if (file === '') return reply(409, { ok: false, reason: 'no-ledger' });
      const binding = herActiveBinding(herRootOf(c));
      const sid = binding && typeof binding.sessionId === 'string' ? binding.sessionId : '';
      if (sid === '') return reply(409, { ok: false, reason: 'no-binding' });
      const getAgent = async () => {
        try {
          const a = await hostAgentOf(ctx, sid);
          return a && typeof a === 'object' && typeof a.followup === 'function' && typeof a.whenIdle === 'function' ? a : null;
        } catch { return null; }
      };
      let agent = await getAgent();
      if (!agent) return reply(409, { ok: false, reason: 'no-agent' });
      if (worldPushInFlight) return reply(409, { ok: false, reason: 'busy' });
      if (agent.status !== 'idle') return reply(409, { ok: false, reason: 'busy' });
      worldPushInFlight = true;
      try {
        let look;
        try { look = typeof c.look === 'function' ? c.look : defaultWorldLookOf(c); } catch { look = null; }
        if (typeof look !== 'function') return reply(409, { ok: false, reason: 'capability-off' });
        let res = null;
        try { res = await look({ source, what: 'home', limit: 10 }); } catch { res = null; }
        if (!res || res.ok !== true) {
          const why = res && typeof res.why === 'string' && /^[a-z0-9-]{1,40}$/.test(res.why) ? res.why : '';
          return reply(502, Object.assign({ ok: false, reason: 'collect-failed' }, why !== '' ? { why } : {}));
        }
        const raw = Array.isArray(res.items) ? res.items : [];
        const blacklist = w.lookBlacklist && typeof w.lookBlacklist === 'object' ? w.lookBlacklist : { keywords: [], uploaders: [] };
        const filt = filterRoamItems(raw, { blacklist, source, what: 'home', max: 20, shortVideoSeconds: w.shortVideoSeconds });
        const kept = filt && filt.ok === true && Array.isArray(filt.items) ? filt.items : raw;
        const normalized = [];
        for (const it of kept) { const n = normalizeItem(it, source); if (n !== null) normalized.push(n); }
        const allItems = dedupeSeen(normalized, []).items;
        if (allItems.length === 0) return reply(422, { ok: false, reason: 'no-safe-titles' });
        const sig = allItems.map((it) => it.id || it.url || '').join('|');
        const memo = worldPushMemo[source];
        let offset = memo && memo.sig === sig && allItems.length > 6 ? memo.offset % allItems.length : 0;
        const ordered = offset > 0 ? [...allItems.slice(offset), ...allItems.slice(0, offset)] : allItems;
        const items = ordered.slice(0, 6);
        if (memo) { memo.sig = sig; memo.offset = allItems.length > 6 ? (offset + 4) % allItems.length : 0; }
        const pushId = `world-push:${randomUUID()}`;
        const pushNow = new Date();
        const built = buildLookEvents({ items, source, what: 'home', now: pushNow, audience: { kind: 'owner', id: null }, taintRefs: [pushId], toolUseId: pushId });
        const situation = built.length === 1 ? buildWorldSituation({ allOk: true, source, eventId: built[0].id }, built) : undefined;
        if (typeof situation !== 'string' || situation === '') return reply(422, { ok: false, reason: 'no-safe-titles' });
        const contentRes = buildOwnTurnContent({ context: situation });
        if (!contentRes || contentRes.ok !== true || typeof contentRes.content !== 'string') return reply(500, { ok: false, reason: 'bad-content' });
        const agentNow = await getAgent();
        if (!agentNow) return reply(409, { ok: false, reason: 'no-agent' });
        if (agentNow.status !== 'idle') return reply(409, { ok: false, reason: 'busy' });
        const ing = ingestLookSeen({ items, source, what: 'home', deps: { file, now: () => pushNow, audience: { kind: 'owner', id: null }, taintRefs: [pushId], toolUseId: pushId } });
        if (!ing || ing.ok !== true || !ing.event) return reply(500, { ok: false, reason: 'io' });
        const sent = deliverOwnTurnMessage({ agent: agentNow, createUserMessage: hostCreateUserMessageOf(c, ctx), text: contentRes.content });
        if (!sent || sent.ok !== true) {
          const why = sent && typeof sent.why === 'string' ? sent.why : 'followup';
          return reply(why === 'busy' || why === 'no-agent' ? 409 : 500, { ok: false, reason: why === 'no-agent' ? 'no-agent' : (why === 'busy' ? 'busy' : why) });
        }
        return reply(200, { ok: true, source, items: items.length, pushed: true, eventId: ing.event.id });
      } finally { worldPushInFlight = false; }
    });
    add(ROTATE_PATH, 'POST', async () => { // 主人手动换房：等 drain 后新建会话并归档旧会话（owner-only）
      let out = null;
      try { out = await rotationRuntime.rotateNow(); } catch { out = { ok: false, rotated: false, why: 'rotation-failed' }; }
      if (!out || out.ok !== true) {
        const why = (out && out.why) || 'rotation-failed';
        return reply(why === 'no-binding' || why === 'not-ready' ? 409 : 500, { ok: false, rotated: false, reason: why });
      }
      if (out.rotated === true) {
        return reply(200, { ok: true, rotated: true, sessionId: out.sessionId || null, previousSessionId: out.previousSessionId || null, archived: out.archived === true, action: out.action || null });
      }
      if (out.deferred === 'drain') return reply(202, { ok: true, rotated: false, deferred: 'drain', sessionId: out.sessionId || null, action: out.action || null });
      return reply(200, { ok: true, rotated: false, action: out.action || null });
    }, true);
    // 生命周期运行时（重置/完全删除）：每条路由入口自己校验身份，不依赖外围壳的默认鉴权。
    const lifecycleOwnerDenied = (x) => {
      const identity = x && x.identity;
      if (!identity || identity.authenticated !== true) return reply(401, { ok: false, reason: 'unauthenticated' });
      if (identity.viewer !== 'owner') return reply(403, { ok: false, reason: 'not-owner' });
      if (lifecycleInstanceId === '' || identity.instanceId !== lifecycleInstanceId) return reply(403, { ok: false, reason: 'not-owner' });
      return null;
    };
    const addLifecycle = (path, allow, run) => effect(() => server.register({ kind: 'exact', path, handler: ownerRoute(config, allow, run, false, (x) => lifecycleOwnerDenied(x)) }), `perch: ${path.slice(11)} route`);
    const lifecyclePrepare = (action) => (x) => {
      const denied = lifecycleOwnerDenied(x); if (denied) return denied;
      const b = plainObj(x.body) ? x.body : {};
      const out = lifecycleManager.prepare(action, b.opId);
      return out.ok === true ? reply(200, out) : reply(out.reason === 'bad-request' ? 400 : ['already-deleted', 'deletion-in-progress', 'runtime-busy'].includes(out.reason) ? 409 : 500, out);
    };
    const lifecycleExecute = (action) => async (x) => {
      const denied = lifecycleOwnerDenied(x); if (denied) return denied;
      const out = await lifecycleManager.execute(action, x.body);
      const status = out.ok === true ? 202 : ['bad-request', 'confirm-invalid', 'confirm-expired', 'confirm-consumed'].includes(out.reason) ? 400
        : ['runtime-busy', 'already-deleted', 'deletion-in-progress', 'partial'].includes(out.reason) ? 409 : 500;
      return reply(status, out.ok === true ? { ok: true, opId: out.opId, status: 'stopping' } : out);
    };
    addLifecycle('/perch/api/lifecycle/reset/prepare', 'POST', lifecyclePrepare('reset'));
    addLifecycle('/perch/api/lifecycle/reset', 'POST', lifecycleExecute('reset'));
    addLifecycle('/perch/api/lifecycle/delete/prepare', 'POST', lifecyclePrepare('delete'));
    addLifecycle('/perch/api/lifecycle/delete', 'POST', lifecycleExecute('delete'));
    addLifecycle('/perch/api/lifecycle/status', 'GET', (x) => {
      const denied = lifecycleOwnerDenied(x); if (denied) return denied;
      const out = lifecycleManager.status(x.url.searchParams.get('opId'));
      return reply(out.ok === true ? 200 : 400, out);
    });
    const loginRoot = settingsRootOf(config) || (typeof cfgOf(config).ledgerFile === 'string' && cfgOf(config).ledgerFile !== '' ? path.dirname(cfgOf(config).ledgerFile) : '');
    const readSavedCookies = () => {
      let bili = '', douyin = '';
      const key = secretKeyFor(false), fsi = cfgOf(config).fsImpl;
      if (loginRoot !== '' && key !== undefined) {
        bili = readSecretField({ root: loginRoot, key, field: 'bilibiliCookie', fsImpl: fsi }) || '';
        douyin = readSecretField({ root: loginRoot, key, field: 'douyinCookie', fsImpl: fsi }) || '';
      }
      if (bili === '' && loginRoot !== '') {
        try { const oj = JSON.parse(readFileSync(path.join(loginRoot, 'owner.json'), 'utf8')); if (oj && typeof oj.cookie === 'string' && oj.cookie.trim() !== '') bili = oj.cookie; } catch { /* 无旧登录态 */ }
      }
      return { bilibili: bili, douyin };
    };
    const persistCookie = (channel, cookie) => {
      try { if (typeof cfgOf(config).onCookie === 'function') cfgOf(config).onCookie(channel, cookie); } catch { /* 回调失败不影响登录 */ }
      try {
        if (loginRoot === '' || typeof cookie !== 'string' || cookie === '') return;
        const key = secretKeyFor(true); if (key === undefined) return;
        const field = channel === 'bilibili' ? 'bilibiliCookie' : channel === 'douyin' ? 'douyinCookie' : '';
        if (field !== '') writeSecretField({ root: loginRoot, key, field, value: cookie, fsImpl: cfgOf(config).fsImpl });
      } catch { /* 持久化失败仍在闭包内登录 */ }
    };
    let login = null;
    const mgr = () => {
      if (login) return login;
      const c = cfgOf(config);
      if (plainObj(c.loginManager)) { login = c.loginManager; return login; }
      const fetchImpl = typeof c.fetchImpl === 'function' ? c.fetchImpl : (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
      const biliReq = typeof c.biliRequest === 'function' ? c.biliRequest : createBiliRequest({ fetchImpl });
      const douyinReq = typeof c.douyinRequest === 'function' ? c.douyinRequest : createDouyinRequest({
        profileDir: loginRoot !== '' ? path.join(loginRoot, 'douyin-profile') : '',
        browserPath: typeof c.douyinBrowserPath === 'string' ? c.douyinBrowserPath : '',
        transportFactory: typeof c.douyinTransportFactory === 'function' ? c.douyinTransportFactory : undefined,
      });
      login = createLoginManager({ biliRequest: biliReq, douyinRequest: douyinReq, now: () => Date.now(), saved: readSavedCookies(), onCookie: persistCookie });
      return login;
    };
    const restartJobs = new Map();
    const restarting = new Set();
    const liveRestartHost = {
      status: (channelId) => (restarting.has(channelId) ? 'running' : 'idle'),
      restart: async (channelId) => {
        if (restarting.has(channelId)) return { ok: false, why: 'already-running' };
        restarting.add(channelId);
        try {
          if (channelId === 'qq') {
            if (getRuntimeHeld()) return { ok: false, why: 'restart-failed' };
            qqController.apply({ start: true });
            try { const qqClientNow = qqController.getClient(); qqClientNow?.stop?.(); qqClientNow?.start?.(); } catch { /* 保持 client 让状态显示未连接 */ }
          } else if (channelId === 'bilibili' || channelId === 'douyin') {
            login = null;
          }
          return { ok: true };
        } catch { return { ok: false, why: 'restart-failed' }; }
        finally { setTimeout(() => { try { restarting.delete(channelId); } catch { /* ignore */ } }, 0); }
      },
      onRestarted: (r) => { try { restartJobs.set(r.jobId, { channelId: r.channelId, status: 'done', startedAt: r.startedAt, updatedAt: new Date().toISOString(), message: '重启完成' }); } catch { /* ignore */ } },
    };
    const liveHealthChecks = () => {
      const now = new Date().toISOString();
      const out = { panel: { status: 'ok', message: '面板正常', checkedAt: now } };
      const qq = qqConfig(config, { secretKey: secretKeyFor(false) });
      if (!qq) out.qq = { status: 'unknown', message: 'QQ 桥未启用', checkedAt: now };
      else {
        let s = {}; try { s = qqController.getClient()?.status?.() || {}; } catch { s = {}; }
        if (s.connected === true && s.canSend === true) out.qq = { status: 'ok', message: 'QQ 桥已连接', checkedAt: now };
        else if (s.connected === true) out.qq = { status: 'warn', message: 'QQ 桥已连上，账号在线或身份还没对上', checkedAt: now, retryable: true };
        else out.qq = { status: 'fail', message: 'QQ 桥未连接', checkedAt: now, retryable: true };
      }
      let lg = null; try { lg = mgr().status(); } catch { lg = null; }
      const bLogged = !!(lg && lg.bilibili && lg.bilibili.loggedIn === true);
      const dLogged = !!(lg && lg.douyin && lg.douyin.loggedIn === true);
      out.bilibili = bLogged ? { status: 'ok', message: 'B 站已登录', checkedAt: now } : { status: 'unknown', message: 'B 站未登录（可选）', checkedAt: now };
      out.douyin = dLogged ? { status: 'ok', message: '抖音已登录', checkedAt: now } : { status: 'unknown', message: '抖音未登录（可选）', checkedAt: now };
      let ff = null; try { ff = resolveFfmpeg({ env: cfgOf(config).env ?? process.env, platform: process.platform, arch: process.arch, appDir: typeof cfgOf(config).appDir === 'string' && cfgOf(config).appDir !== '' ? cfgOf(config).appDir : PLUGIN_ROOT, fsImpl: cfgOf(config).fsImpl }); } catch { ff = null; }
      out.ffmpeg = ff && ff.ok === true ? { status: 'ok', message: 'ffmpeg 可用' + (ff.source === 'bundled' ? '（随包）' : ''), checkedAt: now } : { status: 'fail', message: '找不到 ffmpeg，看视频/听声音用不了', checkedAt: now };
      const speech = speechServiceOf(ctx, config);
      let phase = 'unavailable';
      if (speech && typeof speech.snapshot === 'function') {
        try {
          const snap = speech.snapshot() || {}, providers = Array.isArray(snap.providers) ? snap.providers : [];
          const sel = providers.find((p) => p && p.id === 'sensevoice-local') || providers.find((p) => p && p.id === (snap.selection && snap.selection.providerId)) || providers[0] || null;
          phase = sel && sel.preparation && typeof sel.preparation.phase === 'string' ? sel.preparation.phase : 'ready';
        } catch { phase = 'unavailable'; }
      }
      if (phase === 'ready' || phase === 'standby') out.asr = { status: 'ok', message: '语音转写可用', checkedAt: now };
      else if (phase === 'failed') out.asr = { status: 'fail', message: '语音模型准备失败', checkedAt: now };
      else if (phase === 'unavailable') out.asr = { status: 'warn', message: '宿主暂未提供语音转写服务', checkedAt: now };
      else out.asr = { status: 'warn', message: '语音模型正在准备', checkedAt: now };
      out.voiceprint = { status: 'unknown', message: '宿主没有声纹模型接口（可选）', checkedAt: now };
      return out;
    };
    add(HEALTH_PATH, 'GET', (x) => healthHandler(x, liveHealthChecks));
    add(RESTART_PATH, 'POST', (x) => restartHandler(x, liveRestartHost));
    add(RESTART_STATUS_PATH, 'GET', (x) => restartStatusHandler(x, () => Object.fromEntries(restartJobs)));
    add(HELP_PATH, 'GET', () => reply(200, { ok: true, steps: readHelpSteps() }));
    add(ABOUT_PATH, 'GET', aboutHandler);
    add(DIAG_PREVIEW_PATH, 'GET', diagPreviewHandler);
    add(DIAG_EXPORT_PATH, 'POST', diagExportHandler);
    add(ISSUE_URL_PATH, 'POST', issueUrlHandler);
    const LOGIN_ERR = reply(500, { ok: false, why: 'login-failed' });
    add(LOGIN_STATUS_PATH, 'GET', async () => { let b = { state: 'failed', loggedIn: false }, d = { loggedIn: false }; try { const r = await mgr().biliStatus(); if (r && r.ok === true) b = { state: typeof r.state === 'string' ? r.state : 'idle', loggedIn: r.loggedIn === true }; } catch { /* 安全默认 */ } try { const r = await mgr().douyinStatus(); if (r && r.ok === true) d = { loggedIn: r.loggedIn === true }; } catch { /* 安全默认 */ } return reply(200, { ok: true, bilibili: b, douyin: d }); });
    add(BILI_BEGIN_PATH, 'POST', async () => {
      try {
        const r = await mgr().biliBegin();
        if (!(r && r.ok === true)) return loginFail(r);
        const url = redactUrl(r.url);
        let svg = null; try { if (typeof url === 'string' && url !== '') svg = renderQrSvg(url, { ecc: 'M', border: 2, pixelSize: 8 }); } catch { svg = null; }
        return reply(200, { ok: true, state: r.state, url, key: typeof r.key === 'string' ? r.key : null, svg });
      } catch { return LOGIN_ERR; }
    }, true);
    add(BILI_CANCEL_PATH, 'POST', () => { try { const r = mgr().biliCancel(); return r && r.ok === true ? reply(200, { ok: true, state: 'idle' }) : loginFail(r); } catch { return LOGIN_ERR; } }, true);
    add(DOUYIN_OPEN_PATH, 'POST', async () => { try { const r = await mgr().douyinOpen(); return r && r.ok === true ? reply(200, { ok: true, state: r.state }) : loginFail(r); } catch { return LOGIN_ERR; } }, true);
    add(STICKERS_PATH, 'GET', stickersListHandler);
    // 表情导入单独放宽 body 上限（5MB 原图 base64），其余 owner 路由仍 64KB。
    effect(() => server.register({ kind: 'exact', path: STICKER_IMPORT_PATH, handler: ownerRoute(config, 'POST', stickerImportHandler, false, null, STICKER_IMPORT_BODY_MAX) }), `perch: ${STICKER_IMPORT_PATH.slice(11)} route`);
    add(STICKER_DELETE_PATH, 'POST', stickerDeleteHandler);
    add(ASSETS_STATUS_PATH, 'GET, POST', (x) => {
      const speechService = speechServiceOf(ctx, config);
      return x.req.method === 'POST' ? speechAssetHandler(x, speechService) : assetsStatusHandler(x, speechService);
    });
  } catch { /* registration failure never propagates */ }
}

function registerPerchToolsAndHooks({
  tools, ctx, config, effect, qqController, lookMemo, refsMemo, hostMedia, reviewQuiet, liveOwnerTurns,
  rotationRuntime, getRotationInFlight, rotationPendingAgents, getBootstrapped, pendingAgents, getRuntimeHeld,
}) {
  effect(() => {
    const offs = [];
    const add = (off) => { if (typeof off === 'function') offs.push(off); };
    if (typeof tools.guard !== 'function') return undefined; // fail-closed：守卫装不上就不挂工具
    let guardOff; try { guardOff = tools.guard((execution) => toolGuard(execution, config)); } catch { try { console.warn('perch: 工具守卫装配失败，工具未注册'); } catch { /* 无 console 也不抛 */ } return undefined; }
    add(guardOff);
    // 2026-12-18 真机 bug（DSH 0.3.0-rc.4）：tools.restrict 是 scope 级掩码——插件在 profile scope 调用会把宿
    // 主所有 agent 的工具面收窄成 ALLOWED_HOST_TOOLS（主人的 pwsh/subagent 等也没了、可写路径被限）。
    // 因此绝不全局 restrict；只在她/别的 agent 各自的 scoped context 上收窄（见 restrictAgent / hidePerchToolsFromAgent）。
    for (const name of PERCH_TOOLS) {
      const def = TOOL_DEF_BY_NAME.get(name);
      if (!def) continue;
      try {
        add(tools.register({
          name,
          description: def.description,
          parameters: def.parameters,
          output: {
            schema: { type: 'object', additionalProperties: true },
            render: (args, value) => {
              const blocks = [{ type: 'text', text: JSON.stringify(value) }];
              if (name === 'perch_watch' && value && value.ok === true && Array.isArray(value.images)) {
                for (const img of value.images) {
                  if (img && typeof img === 'object' && typeof img.attachmentId === 'string' && img.attachmentId !== '') blocks.push({ type: 'image', attachment: img });
                }
              }
              if (name === 'perch_recall' && value && value.ok === true) {
                try {
                  const qp = queryPeriodFromConfig(config, args && typeof args === 'object' ? args.query : undefined);
                  if (qp && qp.ok === true && typeof qp.text === 'string' && qp.text !== '') blocks.push({ type: 'text', text: qp.text });
                } catch { /* 查询期附注失败不影响召回结果本身 */ }
              }
              return blocks;
            },
          },
          execute: async (args, exec) => runPerchTool(name, args, exec, config, qqController.getState(), lookMemo, refsMemo, hostMedia),
        }));
      } catch { /* 单个注册失败不挡其它 */ }
    }
    if (typeof ctx.on === 'function') {
      try {
        add(ctx.on('tools/result', (exec, result) => {
          try {
            const c = config || {};
            // 只把她绑定会话里成功的工具观察写进她的账本；缺会话 id 或其它 DSH 会话（lead/主人）的 read/web_search 都不能混进她的经历（fail-closed）。
            const toolSid = execSessionKey(exec);
            if (toolSid === null || !isHerId(toolSid, c)) return;
            if (reviewQuiet.turns.has(toolSid)) return; // 旧判断复核这一轮里的宿主工具读取也不入账
            const audNow = (() => {
              try {
                const qqStateNow = qqController.getState();
                if (qqStateNow && qqStateNow.waker && typeof qqStateNow.waker.currentTarget === 'function') {
                  const t = qqStateNow.waker.currentTarget(toolSid);
                  if (t) return dshAudienceOfQqTarget(t);
                }
                return lookAudienceOf(c);
              } catch { return { kind: 'owner', id: null }; }
            })();
            hostSeeRecord(exec, result, { file: c.ledgerFile, toolUseId: String(exec?.callId ?? ''), audience: audNow, now: () => new Date() });
          } catch { /* 观察者失败不抛 */ }
        }));
      } catch { /* 宿主没有该事件时忽略 */ }
      // DSH-会话自动入账：绑定会话里主人的真实消息 → see/see(owner)；她的可见回复文本 → herSpeak(utterance/say her)。
      // 只认 rooms 当前 active 绑定（isHerId），忽略系统提醒/思考/工具块；稳定 id + seen 去重，重启补收也不会重复。
      try {
        const dshSeen = new Set();
        try { const lf = config && typeof config.ledgerFile === 'string' ? config.ledgerFile : ''; if (lf !== '') for (const e of readEvents(lf)) { if (e && typeof e.id === 'string') dshSeen.add(e.id); } } catch { /* 旧账/坏账本不挡挂载 */ }
        const lateRoot = herRootOf(config), lateFile = config?.ledgerFile;
        const lateBridge = lateRoot && typeof lateFile === 'string' && lateFile !== '' ? createLateRoomBridge({ store: createRoomStore({ root: lateRoot }), scope: HER_SCOPE, file: lateFile,
          held: () => getRuntimeHeld(), sharesSessionWithQq: () => qqConfig(config) !== null }) : null;
        if (lateBridge) add(ctx.on('agent/pre-step', async (input, next) => {
          const decision = await next();
          return lateBridge.prepare(input, decision);
        }));
        add(ctx.on('session/event', (session, sessionEvent) => {
          try {
            const sid = session && typeof session.id === 'string' ? session.id : '';
            lateBridge?.observe(sid, sessionEvent);
            // 一轮结束：先清复核静默标记（即使这一轮期间绑定变了也不留残留）；再把她的可见回复合并发回 QQ（没有 QQ 或没有 pending 时 no-op）。
            if (sid !== '' && sessionEvent && sessionEvent.type === 'turn/end') {
              liveOwnerTurns.delete(sid);
              const wasQuiet = reviewQuiet.turns.has(sid);
              reviewQuiet.turns.delete(sid);
              const qqStateNow = qqController.getState();
              if (isHerId(sid, config) && qqStateNow && qqStateNow.waker && typeof qqStateNow.waker.onTurnEnd === 'function') {
                try {
                  const out = qqStateNow.waker.onTurnEnd({ sessionId: sid, event: sessionEvent });
                  if (out && typeof out.catch === 'function') out.catch(() => {});
                } catch { /* 回发失败不影响宿主 */ }
              }
              // 第 8 层换房记忆接续：她当前绑定会话的普通轮结束后消费携带包（下一轮该 dynamic context 返回空，不再占上下文）。
              if (!wasQuiet && isHerId(sid, config)) {
                try { const root = herRootOf(config); if (root !== null) markContinuityConsumed(root, sid); } catch { /* 消费失败只影响一次重复注入 */ }
              }
              // 第 8 层换房：只有她当前绑定会话的普通轮结束才判定；旧判断复核轮不触发换房。
              if (!wasQuiet && rotationRuntime && typeof rotationRuntime.onTurnEnd === 'function') {
                try { rotationRuntime.onTurnEnd(sid, sessionEvent); } catch { /* 换房判定失败不影响宿主 */ }
              }
              return;
            }
            if (sid !== '' && sessionEvent?.type === 'turn/start' && isHerId(sid, config)) {
              qqController.getState()?.waker?.onTurnStart({ sessionId: sid, event: sessionEvent });
            }
            if (sid !== '' && sessionEvent?.type === 'user/message' && isHerId(sid, config)) {
              try {
                const ud = sessionEvent.data && typeof sessionEvent.data === 'object' ? sessionEvent.data : {};
                const srcKind = ud.source && typeof ud.source === 'object' && typeof ud.source.kind === 'string' ? ud.source.kind : '';
                if (ud.role === 'user' && srcKind === 'user') liveOwnerTurns.add(sid); else liveOwnerTurns.delete(sid);
              } catch { liveOwnerTurns.delete(sid); }
              qqController.getState()?.waker?.onUserMessage({ sessionId: sid, event: sessionEvent });
            }
            const m = dshMessageOf(session, sessionEvent);
            if (!m) return;
            if (!isHerId(m.sessionId, config)) {
              // 只承接能确认属于主人直聊的迟到消息，不把访客或 QQ 回合的回复混到新房。
              const direct = m.role === 'owner' ? isDirectRoomOwner(sessionEvent.data?.source) : lateBridge?.isOwnerTurn(sid, sessionEvent);
              if (lateBridge && !getRuntimeHeld() && !dshSeen.has(m.id) && direct) {
                void lateBridge.append(m, dshSeen).catch(() => {});
              }
              return;
            }
            // 旧判断复核这一轮：标准提示词不当成主人聊天入账，她的汇报也不当成她平时说的话入账；她自己用 perch_remember 写的 judgment 照常落账。
            if (isQuietReviewPrompt(reviewQuiet, sid, sessionEvent, m)) { reviewQuiet.turns.add(m.sessionId); return; }
            if (reviewQuiet.turns.has(m.sessionId) && m.role === 'her') return;
            const lf = config && typeof config.ledgerFile === 'string' ? config.ledgerFile : '';
            if (lf === '') return;
            // 她的 QQ 回发会先在这里入账：按实际要发去的 QQ 受众记（群→group，陌生人→person，主人→owner），
            // 否则群回复会被记成主人私聊，紧接着出站跨人检测拿它跟账本比会自己命中自己。
            let dshAudience;
            const qqStateForAud = qqController.getState();
            if (m.role === 'her' && qqStateForAud && qqStateForAud.waker && typeof qqStateForAud.waker.currentTarget === 'function') {
              try { const t = qqStateForAud.waker.currentTarget(m.sessionId, sessionEvent); if (t) dshAudience = dshAudienceOfQqTarget(t); } catch { /* 回落 owner */ }
            }
            const written = recordDshMessage({ file: lf, message: m, seen: dshSeen, ...(dshAudience ? { audience: dshAudience } : {}) });
            // QQ 自动回发：只把刚入账的她的可见回复（去重后）交 controller 当前 state 的 waker；没有 QQ 或没有 pending 时它是 no-op。
            const qqStateForReply = qqController.getState();
            if (written && m.role === 'her' && qqStateForReply && qqStateForReply.waker && typeof qqStateForReply.waker.onAssistantMessage === 'function') {
              try {
                const out = qqStateForReply.waker.onAssistantMessage({ sessionId: m.sessionId, body: m.body, event: sessionEvent });
                if (out && typeof out.catch === 'function') out.catch(() => {});
              } catch { /* 回发失败不影响入账 */ }
            }
          } catch { /* 单个会话事件入账失败不影响宿主 */ }
        }));
      } catch { /* 宿主没有该事件时忽略 */ }
      // core-228 per-agent 收窄：她的 agent 在 scoped context 上 allow 收窄；别的 agent 只 deny 11 个 perch_*（G01）。禁止任何 profile/全局 scope 调 restrict。
      try {
        add(ctx.on('agent/created', (payload) => {
          try {
            const agent = payload && payload.agent;
            // 换房窗口里 rooms 可能还没 swap 到新会话：先挂起，等 onRotated / onRotateEnd 按最新绑定定夺。
            if (getRotationInFlight()) {
              if (agent && typeof agent === 'object') rotationPendingAgents.push(agent);
              return;
            }
            // 她是她的 agent 就只尝试 allow 收窄；allow 失败也绝不走 deny（否则她自己的 perch_* 会被永久隐藏）。
            if (agent && isHerId(agent.id, config)) { restrictAgent(agent, config); return; }
            // 创建期间（bootstrap 未收尾）先存；收尾后按 rooms 绑定定夺（她 → allow；别的 → 隐藏 perch_*）
            if (!getBootstrapped() && agent && agent.id) { pendingAgents.push(agent); return; }
            // G01：已是她的之外的新 agent，只在其 scoped context 隐藏 11 个 perch_* 工具。
            hidePerchToolsFromAgent(agent);
          } catch { /* 单个 agent 收窄失败不影响 */ }
        }));
      } catch { /* 宿主没有该事件时忽略 */ }
    }
    return () => { refsMemo.clear(); for (const off of offs) { try { off(); } catch { /* 清理不抛 */ } } };
  }, 'perch: tools');
}

function mount(ctx, config = {}) {
  let server;
  try { server = ctx && ctx.webServer; } catch { return; }
  if (!server || typeof server.register !== 'function') return;
  const effect = (fn, name) => { try { if (typeof ctx.effect === 'function') return ctx.effect(fn, name); return fn(); } catch { return undefined; } };
  // wire-gov：运行治理（进程标记/日志/启动自检/账本锚点校验/资产说明）。无数据根时跳过；永不抛、不拦启动、不改路由与账本口径。
  const governance = startGovernance(config);
  // 表情库维护：已有 media/stickers 目录时，缺索引先重建、再按 30 天/上限淘汰（无目录不建文件）。
  try { const sr = stickerRootOf(config); if (sr && existsSync(path.join(sr, 'media', 'stickers'))) { const rules = stickerRulesOf(config); rebuildStickerLibrary({ root: sr, fsImpl: config?.fsImpl }); pruneStickerLibrary({ root: sr, now: Date.now(), fsImpl: config?.fsImpl, limit: rules.limit, idleDays: rules.idleDays }); } } catch { /* 表情库维护失败不拦启动 */ }
  // core-235 G2（A4）：启动补写上次中断的 wake 领取（账本只追加；坏账本/读不到时静默跳过）。
  try { recoverInterruptedWakes(config); } catch { /* 恢复失败不阻断挂载 */ }
  // A15 挂载：叫醒运行时接进真实挂载生命周期。上一行启动恢复先补写 interrupted，再建运行时；60s tick 只调 wake.tick()（永不抛）。
  // 依赖全注入：账本走 snapshot.readEvents / openLedger.append；agent 每次现查 her active session 的活 agent；
  // policy 每次现读设置（schedulePolicyFromSettings，坏/缺设置回落默认）；createUserMessage 先取显式注入（config.createUserMessage 或宿主 ctx.createUserMessage），
  // 真机 rc.4 两者都没有时用 hostCreateUserMessageOf 的宿主同形冻结消息兜底。清理并进既有 bootstrap effect 的 disposer（不新增 effect）。
  // 看世界共享内存态（配额/已见）：perch_look 工具与背景自主 collectWorld 共用同一份；配额由 wakeruntime 的 settleWorldScreen 统一 +1 后落回这里。
  const lookStateFile = lookStateFileOf(config);
  const persistedLook = readLookStateFile(lookStateFile);
  const initialLookState = config?.lookState !== undefined ? config.lookState : persistedLook?.state;
  const initialLookSeen = Array.isArray(config?.lookSeen) ? normalizeLookSeen(config.lookSeen) : (persistedLook?.seen ?? []);
  const lookMemo = { state: initialLookState, seen: initialLookSeen, stateFile: lookStateFile };
  let legacyReviewRunner = null;
  // 自动续批在绑定会话里跑，但它的标准提示词和她的汇报不是聊天：这一轮不自动入账（只留她用 perch_remember 写的 judgment）。
  const reviewQuiet = { prompts: new Map(), turns: new Set() };
  // 主人正在 DSH 里直接跟她说话的那些回合（source.kind==='user'）；让她把内容主动发到主人 QQ 时不被当成冷启动冷却。
  const liveOwnerTurns = new Set();
  const secretRoot = settingsRootOf(config);
  const secretKeyFor = (ensure = false) => {
    try {
      if (secretRoot === '') return typeof config?.secretKey === 'string' && config.secretKey !== '' ? config.secretKey : undefined;
      const args = { root: secretRoot, explicitKey: config?.secretKey, fsImpl: config?.fsImpl };
      return ensure ? ensureSecretKey(args) : loadSecretKey(args);
    } catch { return undefined; }
  };
  const runtimeCleanups = [];
  const earlyLifecycleRoot = settingsRootOf(config);
  let runtimeHeldForLifecycle = earlyLifecycleRoot !== '' && (existsSync(path.join(earlyLifecycleRoot, 'deletion-audit.json')) || existsSync(path.join(earlyLifecycleRoot, 'deletion-in-progress.json')));
  let lifecycleRecoveryComplete = false;
  const wakeController = createWakeController({
    ctx, config, lookMemo, lookStateFile,
    isRuntimeHeld: () => runtimeHeldForLifecycle,
    isLifecycleRecoveryComplete: () => lifecycleRecoveryComplete,
  });
  // core-223：身份文档（事实 + 能力 + 破甲）接进宿主实际系统提示词组装；宿主按 section 生命周期随插件卸载清理。
  registerPerchPromptSections(ctx, config);
  // core-228 挂载期 bootstrap：自动确保「她的家」工作区 +「跟她说话」会话 + rooms 绑定；失败降级不阻断。agent/created 若在绑定落盘前触发，先存着，收尾后补 restrict。
  const pendingAgents = []; let bootstrapped = false;
  // 换房期间：新会话的 agent/created 可能早于 rooms CAS swap 触发，此时不能判成「非她」并 deny perch_*；
  // 先挂起，换房收尾（onRotateEnd）按最新绑定统一收窄。否则 deny 会压过之后的 allow，换房后她掉光 perch_* 工具。
  let rotationInFlight = false;
  let rotationHandledId = null;
  const rotationPendingAgents = [];
  const BOOT_RETRY_DELAYS = [150, 400, 800, 1500, 3000];
  let bootTimer = null; let bootTries = 0; let bootDisposed = false;
  // core-237 加固：本实例账本的证词缓存条目随挂载的清理一起清（复用既有 disposer，不新增 effect/不改清理计数）。
  const affectCacheFile = (() => { try { return config && typeof config.ledgerFile === 'string' && config.ledgerFile !== '' ? config.ledgerFile : null; } catch { return null; } })();
  const settleBootstrap = (out) => {
    bootstrapped = true;
    // 身份与“allow 掩码是否成功”必须分开判断：她是她的 agent 时即使 allow 收窄失败，也绝不能反过来 deny 她的 perch_*。
    const maskOne = (a) => {
      try {
        if (a && isHerId(a.id, config)) restrictAgent(a, config);
        else hidePerchToolsFromAgent(a);
      } catch { /* 单个 agent 掩码失败不影响 */ }
    };
    const seen = new Set();
    for (const a of pendingAgents.splice(0)) { seen.add(a); maskOne(a); }
    // G01：挂载前已在线/挂载瞬间已存在的 agent 也补一次掩码（她的 → allow 收窄；别的 → 只 deny perch_*）。
    for (const a of liveAgentsOf(ctx)) { if (!seen.has(a)) maskOne(a); }
    try { if (out && out.ok !== true && !['no-root', 'no-workspace-registry', 'no-session-controller'].includes(out.why)) console.warn('perch: 她的家/会话 bootstrap 未完成：' + String(out.why)); } catch { /* 无 console 也不抛 */ }
  };
  const runBootstrap = () => {
    if (bootDisposed) return;
    let p = null;
    try { p = ensureHerHome(ctx, config); } catch { /* 降级不阻断 */ }
    if (!p || typeof p.then !== 'function') { settleBootstrap(null); return; }
    p.then((out) => {
      const why = out && out.why;
      // core-229：真机 rc.4 实测 apply 瞬间 workspaceRegistry/sessionController 尚未 provide（ctx.get 为 undefined）→ 有界重试。
      const wantRetry = !!out && out.ok !== true && (why === 'no-workspace-registry' || why === 'no-session-controller') && typeof ctx.get === 'function' && bootTries < BOOT_RETRY_DELAYS.length && !bootDisposed;
      if (wantRetry) { const d = BOOT_RETRY_DELAYS[bootTries]; bootTries += 1; bootTimer = setTimeout(() => { bootTimer = null; runBootstrap(); }, d); return; }
      settleBootstrap(out);
    }).catch(() => { settleBootstrap(null); });
  };
  runBootstrap();
  // 第 8 层运行时换房：每轮结束（drain 后）按宿主投影的水位/轮数触发；生命周期未就绪/停摆时不换。
  const rotationRuntime = createRotationRuntime({
    root: herRootOf(config),
    ledgerFile: typeof config?.ledgerFile === 'string' && config.ledgerFile !== '' ? config.ledgerFile : undefined,
    ctx,
    // 真实换房输入：上次常驻层/派生笔记/成本 + 账本里的承诺/风格样本；config.rotation 显式字段优先。
    rotationExtra: () => {
      const root = herRootOf(config);
      const cfgRot = plainObj(config) && plainObj(config.rotation) ? config.rotation : {};
      const lf = typeof config?.ledgerFile === 'string' && config.ledgerFile !== '' ? config.ledgerFile : undefined;
      return { ...rotationInputsFromRoot(root, lf ? { ledgerFile: lf } : {}), ...cfgRot };
    },
    // 换房/rebind 后对新的（或复用的）她的 agent 重新收窄工具面。
    onRotateStart: () => {
      rotationInFlight = true;
      rotationHandledId = null;
    },
    onRotated: async (info) => {
      try {
        if (!info || typeof info.sessionId !== 'string') return;
        let agent = await hostAgentOf(ctx, info.sessionId);
        // 宿主还没把新 agent 注册进 agents 表时，用换房期间挂起的那一个，避免静默跳过 allow 收窄。
        if (!agent) agent = rotationPendingAgents.find((a) => a && a.id === info.sessionId) || null;
        if (agent && isHerId(agent.id, config) && restrictAgent(agent, config)) rotationHandledId = agent.id;
      } catch { /* 收窄失败不影响换房 */ }
    },
    onRotateEnd: async (info) => {
      try {
        rotationInFlight = false;
        const targetId = info && typeof info.sessionId === 'string' ? info.sessionId : null;
        const queued = rotationPendingAgents.splice(0);
        for (const agent of queued) {
          try {
            if (!agent || typeof agent !== 'object') continue;
            if (agent.id === rotationHandledId && agent.id === targetId) continue;
            if (isHerId(agent.id, config)) {
              if (restrictAgent(agent, config) && agent.id === targetId) rotationHandledId = agent.id;
              continue;
            }
            hidePerchToolsFromAgent(agent);
          } catch { /* 单个 agent 收窄失败不影响 */ }
        }
        // 新会话的 agent 可能到 onRotated 之后才出现；按绑定再补一次。
        if (targetId !== null && rotationHandledId !== targetId) {
          try {
            const agent = await hostAgentOf(ctx, targetId);
            if (agent) {
              if (isHerId(agent.id, config)) restrictAgent(agent, config);
              else hidePerchToolsFromAgent(agent);
            }
          } catch { /* 忽略 */ }
        }
      } catch { /* 收尾失败不影响换房 */ }
      finally { rotationHandledId = null; rotationInFlight = false; }
    },
    ready: () => bootstrapped && lifecycleRecoveryComplete && !runtimeHeldForLifecycle && !bootDisposed,
  });
  runtimeCleanups.push(() => rotationRuntime.dispose());
  try { effect(() => () => { bootDisposed = true; if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; } stopGovernance(governance); if (affectCacheFile !== null) { clearAffectEventsCache(affectCacheFile); clearReadEventsCache(affectCacheFile); } wakeController.dispose(); try { legacyReviewRunner?.stop?.(); } catch { /* 清理不抛 */ } for (const fn of runtimeCleanups.splice(0)) { try { fn(); } catch { /* 清理不抛 */ } } }, 'perch: bootstrap retry'); } catch { /* 清理不抛 */ }
  // A11：上下文 refs 快照（她的会话里流过的账本事件 id）；随本实例清理，不落盘。
  const refsMemo = new Map();
  // world-runtime D：看/听真运行时（toolDeps 的 deps.hear / deps.pull(operation:'video') 默认实现；显式 config.hear/config.pull 优先）。
  // ffmpeg 走 resolveFfmpeg（DSH_ROOST_FFMPEG → 自带 bin/<platform>-<arch> → PATH）；ASR 走宿主 ctx.get('speechToText') 服务（resolve/transcribe）。
  const hostMedia = createHostMedia(ctx, config);
  // 渠道先建：全关时这里是纯值 {client:null, accountId:null}，不 new WebSocket、不建文件/定时器、不连网。
  // 设置页保存 QQ 配置后 qqController.apply 会重建并启动连接（不新增 effect；清理挂在既有 bootstrap disposer）。
  const qqController = createQqRuntimeController({
    ctx, config, secretKeyFor, liveOwnerTurns, runtimeCleanups,
    isRuntimeHeld: () => runtimeHeldForLifecycle,
    isLifecycleRecoveryComplete: () => lifecycleRecoveryComplete,
  });
  qqController.apply({ start: false });
  // 生命周期运行时（重置/完全删除）：从 Card C 分支接入；任何删除标记或恢复失败都保持停运行时与写入栅栏，绝不先启动服务。
  const lifecycleConfig = cfgOf(config);
  const lifecycleRoot = settingsRootOf(lifecycleConfig);
  // 每次操作现算（改 QQ 主人设置后无需重启）：显式 config.ownerId/qq.ownerId → 当前 QQ 配置 → 设置文件已存 ownerId → 默认 'owner'。
  const currentLifecycleOwnerId = () => {
    try {
      const lc = cfgOf(config);
      const raw = lc.ownerId !== undefined && lc.ownerId !== null && lc.ownerId !== '' ? lc.ownerId : (plainObj(lc.qq) ? lc.qq.ownerId : undefined);
      const explicit = primaryOwnerIdOf(raw);
      if (explicit) return explicit;
      const qqNow = qqConfig(config, { secretKey: secretKeyFor(false) });
      if (qqNow && typeof qqNow.ownerId === 'string' && qqNow.ownerId.trim() !== '') return qqNow.ownerId.trim();
      const sroot = settingsRootOf(config);
      if (sroot !== '') {
        const cur = readSettingsStore({ root: sroot, fsImpl: cfgOf(config).fsImpl, secretKey: secretKeyFor(false) });
        const saved = cur && cur.ok === true && cur.settings && cur.settings.qq ? primaryOwnerIdOf(cur.settings.qq.ownerId) : undefined;
        if (saved) return saved;
      }
    } catch { /* 回退默认 */ }
    return 'owner';
  };
  // G12：显式配置路径未填 instanceId 时沿用默认宿主身份号 'dsh-perch'（与 readerForRequest 缺省一致），否则生命周期五入口恒 403。
  const lifecycleInstanceId = typeof lifecycleConfig.instanceId === 'string' && lifecycleConfig.instanceId.trim() !== '' ? lifecycleConfig.instanceId : 'dsh-perch';
  const lifecycleManager = createLifecycleManager({
    root: lifecycleRoot, ledgerFile: lifecycleConfig.ledgerFile, ownerId: currentLifecycleOwnerId, instanceId: lifecycleInstanceId, fsImpl: lifecycleConfig.fsImpl,
    stopForLifecycle() {
      const wasHeld = runtimeHeldForLifecycle;
      runtimeHeldForLifecycle = true;
      const wakeStopped = wakeController.stop();
      try {
        const qqClientNow = qqController.getClient();
        const stopped = qqClientNow?.stop();
        const ok = wakeStopped && (!qqClientNow || (stopped && stopped.ok === true));
        if (!ok) {
          runtimeHeldForLifecycle = wasHeld;
          if (!wasHeld && lifecycleRecoveryComplete) { wakeController.start(); try { qqController.getClient()?.start(); } catch { /* best effort rollback */ } }
        }
        return ok;
      } catch {
        runtimeHeldForLifecycle = wasHeld;
        if (!wasHeld && lifecycleRecoveryComplete) { wakeController.start(); try { qqController.getClient()?.start(); } catch { /* best effort rollback */ } }
        return false;
      }
    },
    resumeAfterLifecycle() {
      if (!lifecycleRecoveryComplete) return false;
      runtimeHeldForLifecycle = false;
      const wakeStarted = wakeController.start();
      try {
        const qqClientNow = qqController.getClient();
        const started = qqClientNow?.start();
        return wakeStarted && (!qqClientNow || (started && started.ok === true));
      } catch { return false; }
    },
    clearDerived() {
      if (affectCacheFile !== null) { clearAffectEventsCache(affectCacheFile); clearReadEventsCache(affectCacheFile); }
      refsMemo.clear();
      try { const qqStateNow = qqController.getState(); if (qqStateNow && qqStateNow.waker) qqStateNow.waker.clear(); } catch { /* 清理不抛 */ }
      try {
        const root = lifecycleRoot !== '' ? lifecycleRoot : (typeof lifecycleConfig.ledgerFile === 'string' && lifecycleConfig.ledgerFile !== '' ? path.dirname(lifecycleConfig.ledgerFile) : '');
        if (root !== '') rmSync(path.join(root, 'derived'), { recursive: true, force: true });
      } catch { /* 派生目录清不掉不影响重置主流程 */ }
    },
  });
  try { lifecycleManager.recoverDelete(); } catch { /* interrupted deletion is reported by status */ }
  const hasDeletionMarker = () => lifecycleRoot !== '' && (existsSync(path.join(lifecycleRoot, 'deletion-audit.json')) || existsSync(path.join(lifecycleRoot, 'deletion-in-progress.json')));
  runtimeHeldForLifecycle = hasDeletionMarker();
  if (runtimeHeldForLifecycle) setLifecycleWriteFence(lifecycleConfig.ledgerFile, true);
  else {
    lifecycleRecoveryComplete = true;
    try { lifecycleManager.recoverReset(); } catch { /* restart recovery remains visible as failed */ }
  }
  if (hasDeletionMarker()) {
    runtimeHeldForLifecycle = true;
    lifecycleManager.stopForLifecycle();
    runtimeHeldForLifecycle = true;
    setLifecycleWriteFence(lifecycleConfig.ledgerFile, true);
  } else {
    lifecycleRecoveryComplete = true;
    runtimeHeldForLifecycle = false;
    wakeController.start();
    try { qqController.getClient()?.start(); } catch { /* start 失败不抛；client 保留，status 显示未连接 */ }
  }
  try {
    const reviewCfg = cfgOf(config);
    legacyReviewRunner = createLegacyReviewRunner({
      readProgress: () => legacyReviewProgressOf(reviewCfg),
      sendPrompt: ({ sessionId, text, requestId }) => sendHostReviewPrompt(ctx, reviewCfg, sessionId, text, requestId, reviewQuiet),
      waitIdle: (sessionId) => waitHostReviewIdle(ctx, sessionId),
      now: () => Date.now(),
      reasonText: (why) => legacyReviewReasonText(why),
    });
  } catch { legacyReviewRunner = null; }
  registerPerchRoutes({
    server, effect, ctx, config, qqController, secretKeyFor, lifecycleManager, lifecycleInstanceId, rotationRuntime,
    getRuntimeHeld: () => runtimeHeldForLifecycle,
    isLifecycleRecoveryComplete: () => lifecycleRecoveryComplete,
    getLegacyReviewRunner: () => legacyReviewRunner,
  });
  let tools = null;
  try { tools = ctx && ctx.tools; } catch { /* no tools surface */ }
  if (!tools || typeof tools.register !== 'function') return;
  registerPerchToolsAndHooks({
    tools, ctx, config, effect, qqController, lookMemo, refsMemo, hostMedia, reviewQuiet, liveOwnerTurns,
    rotationRuntime, getRotationInFlight: () => rotationInFlight, rotationPendingAgents, getBootstrapped: () => bootstrapped, pendingAgents, getRuntimeHeld: () => runtimeHeldForLifecycle,
  });
}
