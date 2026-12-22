/**
 * 旧判断复核自动续批：只维护「下一批 offset + 发标准提示词 + 等这一轮结束」，
 * 不读旧判断正文、不替她写判断、不写账本；进度只从旧参考件与她自己写进新账的 judgment refs 推导。
 * 每批按「当前 offset 发提示词 → 等 agent 空闲 → 重新从账本算下一批 offset」推进；
 * 如果这一批没有让 offset 向前移动，就立即停下，绝不重复发同一个 offset。
 */
import { randomUUID } from 'node:crypto';
import { legacyJudgmentEntries } from './legacyview.js';

export const LEGACY_REVIEW_LIMIT = 10;
export const LEGACY_REVIEW_PAGES_PER_TURN = 3;
export const LEGACY_REVIEW_MAX_BATCHES = 1000;
/** 她本人在绑定会话里重判旧判断时，工具写入自动带上的标签；进度只认带这个标签的 judgment。 */
export const LEGACY_REVIEW_SELF_TAG = 'legacy-review:self';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 从旧参考件和新账事件推导复核进度。只算她本人在绑定会话里写的新 `judgment`（带 LEGACY_REVIEW_SELF_TAG）的 refs；
 *  别的会话代写的、旧账迁移来的、没有本人标记的历史判断都不算，避免代判冒充进度。 */
export function legacyReviewProgress(view, events) {
  const entries = legacyJudgmentEntries(view);
  const referenced = new Set();
  for (const e of (Array.isArray(events) ? events : [])) {
    if (!isObj(e) || e.type !== 'judgment') continue;
    if (!(isObj(e.source) && e.source.kind === 'her')) continue;
    if (!(Array.isArray(e.tags) && e.tags.includes(LEGACY_REVIEW_SELF_TAG))) continue;
    if (!Array.isArray(e.refs)) continue;
    for (const r of e.refs) if (typeof r === 'string' && r !== '') referenced.add(r);
  }
  let processed = 0;
  let remaining = 0;
  let offset = entries.length;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry.sourceId) continue;
    if (referenced.has(entry.sourceId)) processed += 1;
    else {
      remaining += 1;
      if (offset === entries.length) offset = i;
    }
  }
  if (remaining === 0) offset = entries.length;
  return { total: entries.length, processed, remaining, offset, done: remaining === 0 };
}

/** 自动续批发给她的标准提示词：只让她自己用 perch_recall / perch_remember，最多连续 3 页。 */
export function legacyReviewPrompt(offset, { pages = LEGACY_REVIEW_PAGES_PER_TURN } = {}) {
  const start = Number.isInteger(offset) && offset >= 0 ? offset : 0;
  const maxPages = Number.isInteger(pages) && pages > 0 ? pages : LEGACY_REVIEW_PAGES_PER_TURN;
  const rules = [
    `从 offset=${start} 开始连续处理最多 ${maxPages} 页（每页 limit=${LEGACY_REVIEW_LIMIT}）：每页调用 perch_recall({"kind":"legacy","category":"judgment","offset":<当前 offset>,"limit":${LEGACY_REVIEW_LIMIT}})`,
    '逐条自己判断并用 perch_remember 写新的 judgment，refs 填该条出处编号。',
    '每处理完一页，按本页实际处理条数推进 offset 再处理下一页；本页没处理完就停下，不要跳到下一页。',
    `最多 ${maxPages} 页后停下汇报实际处理条数和下一批 offset。`,
  ];
  if (start === 0) {
    return [
      '重新判断旧账。只用 perch_recall 和 perch_remember，不要用 glob、grep、read、perch_read、powershell 或其它工具，不要翻文件。',
      '',
      rules[0] + '，把这一页旧的判断逐条看一遍。每条是旧版整理、可能不准的旧判断，带旧版判断时间、出处编号和原话，按原始时间从早到晚排列。',
      '',
      '对每一条，由你自己决定认不认，并用 perch_remember 写一条新的 judgment：',
      '- 认：stance="adopt"',
      '- 先存疑/拿不准：stance="hold" 或 "doubt"',
      '- 不认：stance="reject"',
      '- 要收回：stance="withdraw"',
      '',
      '写法示例：',
      'perch_remember({"kind":"judgment","text":"用你自己的话写新的判断","stance":"adopt","refs":["该条的出处编号 ev_..."]})',
      '',
      'refs 必须包含那一条的「出处编号」。不要照搬旧文字，不要替系统自动认领。',
      '每处理完一页，按本页实际处理条数推进 offset 再处理下一页；本页 10 条只处理 3 条，下一页从 offset+3 开始，不要直接跳到 +10；本页没处理完就停下，不要跳到下一页。',
      `最多 ${maxPages} 页后停下汇报：实际处理了哪几条、各自的出处编号和 stance，以及下一批 offset = 本次起始 offset + 实际处理条数。`,
    ].join('\n');
  }
  return [
    '继续处理旧判断。只用 perch_recall 和 perch_remember，不要用其它工具。',
    rules[0] + '，逐条自己判断并用 perch_remember 写新的 judgment，refs 填该条出处编号。',
    '每处理完一页，按本页实际处理条数推进 offset 再处理下一页；本页没处理完就停下，不要跳到下一页。',
    `最多 ${maxPages} 页后停下汇报实际处理条数和下一批 offset。`,
  ].join('\n');
}

const REASON_TEXT = Object.freeze({
  'no-bound': '还没有绑定「跟她说话」的会话',
  'not-bound': '只能送进她本人的绑定会话（跟她说话）',
  'bad-session': '这个会话现在不能发',
  'no-session-controller': '宿主还没准备好会话接口',
  'no-agent': '这个会话的 agent 还没准备好',
  'send-failed': '发送失败',
  'not-accepted': '宿主没有接收这条提示',
  'wait-failed': '等待这一轮结束失败',
  timeout: '等这一轮结束超时',
});

export function legacyReviewReasonText(why) {
  return typeof why === 'string' && Object.prototype.hasOwnProperty.call(REASON_TEXT, why) ? REASON_TEXT[why] : '发送失败';
}

/** 自动续批状态机。deps: readProgress(), sendPrompt({sessionId,text,requestId,offset}), waitIdle(sessionId,{offset}), now(), onUpdate(), maxBatches。 */
export function createLegacyReviewRunner(deps = {}) {
  const d = isObj(deps) ? deps : {};
  const now = typeof d.now === 'function' ? d.now : () => Date.now();
  const maxBatches = Number.isInteger(d.maxBatches) && d.maxBatches > 0 ? d.maxBatches : LEGACY_REVIEW_MAX_BATCHES;
  const reason = (why) => (typeof d.reasonText === 'function' ? d.reasonText(why) : legacyReviewReasonText(why));
  let state = {
    status: 'idle', stopping: false, sessionId: null, offset: null, total: null,
    processed: null, remaining: null, batch: 0, startedAt: null, updatedAt: null, message: '',
  };
  let active = false;
  let stopRequested = false;
  let runPromise = null;

  function progress() {
    try {
      const p = typeof d.readProgress === 'function' ? d.readProgress() : null;
      return p && typeof p === 'object' ? p : { ok: false, why: 'read-failed' };
    } catch { return { ok: false, why: 'read-failed' }; }
  }

  function status(withProgress) {
    const out = { ...state };
    const p = withProgress && withProgress.ok === true ? withProgress : null;
    if (p) {
      out.total = p.total;
      out.processed = p.processed;
      out.remaining = p.remaining;
      out.done = p.done === true;
      if (state.status !== 'running') out.offset = p.offset;
    }
    return out;
  }

  function emit() {
    try { if (typeof d.onUpdate === 'function') d.onUpdate(status()); } catch { /* 状态通知失败不影响续批 */ }
  }

  function assign(patch) {
    state = { ...state, ...patch, updatedAt: now() };
    emit();
  }

  function finish(finalStatus, message, p) {
    const progressFields = p && p.ok === true ? { offset: p.offset, total: p.total, processed: p.processed, remaining: p.remaining } : {};
    state = { ...state, status: finalStatus, stopping: false, message, ...progressFields, updatedAt: now() };
    emit();
  }

  async function runLoop(sessionId) {
    let batches = 0;
    for (;;) {
      if (stopRequested) { finish('stopped', '已停止自动续批。'); return; }
      const before = progress();
      if (!before.ok) { finish('error', '旧判断参考件读不出来，已停止。'); return; }
      if (before.done) { finish('done', '旧判断已经全部复核完。', before); return; }
      if (batches >= maxBatches) { finish('stopped', `已到本次续批上限，停在 offset=${before.offset}。`, before); return; }
      const offset = before.offset;
      assign({
        status: 'running', stopping: false, sessionId, offset, total: before.total, processed: before.processed,
        remaining: before.remaining, batch: batches + 1,
        message: `正在发第 ${batches + 1} 批（offset=${offset}）…`,
      });
      const requestId = `legacy-review:${now()}:${randomUUID()}`;
      let sent;
      try { sent = await d.sendPrompt({ sessionId, text: legacyReviewPrompt(offset), requestId, offset }); }
      catch { sent = { ok: false, why: 'send-failed' }; }
      if (!sent || sent.ok !== true) {
        finish('error', `第 ${batches + 1} 批没发出去：${reason(sent && sent.why)}。已停止。`, before);
        return;
      }
      if (stopRequested) {
        finish('stopped', '已停止自动续批；已经发出的这一批会继续跑完，不会再自动发下一批。', before);
        return;
      }
      assign({
        status: 'running', stopping: false, offset, batch: batches + 1,
        message: `第 ${batches + 1} 批已发出（offset=${offset}），等她处理完…`,
      });
      let idle;
      try { idle = await d.waitIdle(sessionId, { offset }); }
      catch { idle = { ok: false, why: 'wait-failed' }; }
      if (stopRequested) {
        const afterStop = progress();
        finish('stopped', '已停止自动续批；已经发出的这一批不会自动续下一批。', afterStop.ok ? afterStop : null);
        return;
      }
      if (!idle || idle.ok !== true) {
        finish('error', `等她这一批结束时出了问题：${reason(idle && idle.why)}。已停止。`, before);
        return;
      }
      const after = progress();
      if (!after.ok) { finish('error', '旧判断参考件读不出来，已停止。'); return; }
      if (after.offset <= offset) {
        const message = after.offset === offset
          ? `这一批没有写入新的判断，已停在 offset=${offset}，没有重复发送。`
          : `进度没有向前，已停在 offset=${after.offset}。`;
        finish('stopped', message, after);
        return;
      }
      batches += 1;
      assign({
        status: 'running', stopping: false, offset: after.offset, total: after.total, processed: after.processed,
        remaining: after.remaining, batch: batches,
        message: `第 ${batches} 批处理完，进度到 offset=${after.offset}。`,
      });
      if (after.done) { finish('done', '旧判断已经全部复核完。', after); return; }
    }
  }

  function start({ sessionId } = {}) {
    if (active) return { ok: false, why: 'already-running', legacyReview: status(progress()) };
    const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (sid === '') return { ok: false, why: 'bad-args', legacyReview: status(progress()) };
    const p = progress();
    if (!p.ok) return { ok: false, why: 'no-legacy-view', legacyReview: status() };
    if (p.done) {
      state = {
        ...state, status: 'done', stopping: false, sessionId: sid, offset: p.offset, total: p.total,
        processed: p.processed, remaining: p.remaining, batch: 0, updatedAt: now(), message: '旧判断已经全部复核完。',
      };
      emit();
      return { ok: true, alreadyDone: true, legacyReview: status(p) };
    }
    active = true;
    stopRequested = false;
    state = {
      status: 'running', stopping: false, sessionId: sid, offset: p.offset, total: p.total,
      processed: p.processed, remaining: p.remaining, batch: 0,
      startedAt: now(), updatedAt: now(), message: '准备发下一批…',
    };
    emit();
    runPromise = runLoop(sid)
      .catch(() => { if (active) finish('error', '自动续批遇到意外，已停止。'); })
      .finally(() => { active = false; stopRequested = false; });
    return { ok: true, legacyReview: status(p) };
  }

  function stop() {
    const p = progress();
    if (!active) {
      if (state.status === 'running') {
        state = { ...state, status: 'stopped', stopping: false, message: '已停止自动续批。', updatedAt: now() };
        emit();
      }
      return { ok: true, legacyReview: status(p.ok ? p : null) };
    }
    stopRequested = true;
    assign({ status: 'running', stopping: true, message: '正在停止：已经发出的这一批跑完后不会再发下一批。' });
    return { ok: true, stopping: true, legacyReview: status(p.ok ? p : null) };
  }

  function getStatus() {
    const p = progress();
    return status(p.ok ? p : null);
  }

  return { start, stop, status: getStatus, isActive: () => active, wait: () => Promise.resolve(runPromise) };
}
