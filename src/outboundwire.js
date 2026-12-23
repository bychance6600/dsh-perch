/**
 * 出站接线适配（core-235 G1）：A1 outgate 已判过的文本 → crossAudience（默认常开；仅主人私聊与姐妹私聊豁免）/ 完整 outboundflow（调用方给了 refs 时）。
 * 只做「目标 key / 近期私聊对照池投影 / 按语义调既有纯函数」，不改 outgate、不发送、不写盘。
 * 纯函数：不改入参、永不抛；失败关闭（ok:false 时调用方不得发送）。
 */
import { crossAudienceCheck, CROSS_REFUSAL, recentPool, POOL_DAYS, POOL_MAX } from './crossaudience.js';
import { prepareOutbound } from './outboundflow.js';

const isStr = (v) => typeof v === 'string' && v !== '';

/**
 * audience → 对照 key（沿用 ACL 口径：person:<id> / group:<id>；owner 在知道 ownerId 时并入 person:<ownerId>，
 * 这样主人私聊入站（audience person:<ownerId>）与她给主人的发言（audience owner）是同一个受众，不会自命中）。
 * 坏值 → null（crossAudience 遇 null 直接 pass）。
 */
export function audienceKeyOf(aud, ownerId) {
  try {
    if (!aud || typeof aud !== 'object') return null;
    const owner = typeof ownerId === 'number' && Number.isFinite(ownerId) ? String(ownerId) : (isStr(ownerId) && ownerId.trim() !== '' ? ownerId.trim() : '');
    const kind = aud.kind, id = aud.id;
    const idOk = typeof id === 'number' && Number.isFinite(id) || isStr(id);
    if (kind === 'owner') return owner !== '' ? `person:${owner}` : 'owner';
    if (kind === 'person' || kind === 'private') return idOk ? `person:${String(id)}` : null;
    if (kind === 'group') return idOk && String(id) !== '' ? `group:${String(id)}` : null;
    return null;
  } catch { return null; }
}

/** 目标 audience → qqadapter.outbound 的 target 形状（仅用于 outboundflow 里的 adapter 构造校验）。坏 → null。 */
export function targetOfAudience(aud, ownerId) {
  try {
    if (!aud || typeof aud !== 'object') return null;
    if (aud.kind === 'group') return isStr(aud.id) || (typeof aud.id === 'number' && Number.isFinite(aud.id)) ? { scene: 'group', peerId: String(aud.id) } : null;
    if (aud.kind === 'owner') { const o = typeof ownerId === 'number' && Number.isFinite(ownerId) ? String(ownerId) : (isStr(ownerId) ? ownerId : ''); return { scene: 'private', peerId: o !== '' ? o : 'owner' }; }
    if (aud.kind === 'person' || aud.kind === 'private') return isStr(aud.id) || (typeof aud.id === 'number' && Number.isFinite(aud.id)) ? { scene: 'private', peerId: String(aud.id) } : null;
    return null;
  } catch { return null; }
}

/**
 * 受众是否豁免 crossAudience 跨人隐私检测：只认主人私聊（audience kind=owner 或 person/private 指向 ownerId）
 * 与设置页 speech.sisterIds 命中的姐妹私聊（person/private 且 id 在名单内）。
 * 熟人和陌生人私聊、群聊照常检测；outgate 秘密硬禁/脱敏/回声打码不随此豁免。
 */
export function isCrossAudienceExempt(aud, sisterIds, ownerId) {
  try {
    if (!aud || typeof aud !== 'object') return false;
    if (aud.kind === 'owner') return true;
    if (aud.kind !== 'person' && aud.kind !== 'private') return false;
    const id = typeof aud.id === 'number' && Number.isFinite(aud.id) ? String(aud.id) : (isStr(aud.id) ? aud.id.trim() : '');
    if (id === '') return false;
    const owner = typeof ownerId === 'number' && Number.isFinite(ownerId) ? String(ownerId) : (isStr(ownerId) ? ownerId.trim() : '');
    if (owner !== '' && id === owner) return true;
    const list = Array.isArray(sisterIds) ? sisterIds : [];
    for (const item of list) {
      const s = typeof item === 'number' && Number.isFinite(item) ? String(item) : (isStr(item) ? item.trim() : '');
      if (s !== '' && s === id) return true;
    }
    return false;
  } catch { return false; }
}

/**
 * 近期私聊对照池：账本里别人对她说过的私聊正文（utterance / speech-intent），按 ACL key 标 audience；
 * 群/公开文本不入池（群不是私聊受众）；贴纸不计；近 POOL_DAYS 天、最多 POOL_MAX 条（crossaudience.recentPool）。
 * 只读投影，不改账本。now 非有限数 / 坏 events → 空池。
 * 她自己在私聊里说过的话不入池：真实语料里同一位她在私聊和群里重复“大家好，我是云雀……”这类自我介绍/口头禅
 * 会被 6 字窗口误判成跨人泄露；别人私聊递来的内容才是要防的外泄源（原文重复仍会被 6 字窗口抓到）。
 */
export function outboundPoolOf(events, options = {}) {
  try {
    if (!Array.isArray(events)) return [];
    const ownerId = options && typeof options === 'object' ? options.ownerId : undefined;
    const now = options && typeof options === 'object' ? options.now : undefined;
    const list = [];
    for (const e of events) {
      try {
        if (!e || typeof e !== 'object') continue;
        const type = e.type;
        if (type !== 'utterance' && type !== 'speech-intent') continue;
        const tags = Array.isArray(e.tags) ? e.tags : [];
        if (tags.includes('sticker')) continue;
        // 她自己说出的话不是“别人的私聊内容”；排除以免把重复的自我介绍/常用话当泄露。
        if (e.source && typeof e.source === 'object' && e.source.kind === 'her') continue;
        const a = e.audience;
        if (!a || typeof a !== 'object') continue;
        if (a.kind !== 'owner' && a.kind !== 'person' && a.kind !== 'private') continue;
        const audience = audienceKeyOf(a, ownerId);
        if (audience === null) continue;
        const text = e.body;
        if (!isStr(text)) continue;
        list.push({ text, audience, ts: e.ts });
      } catch { /* 坏项跳过 */ }
    }
    return recentPool(list, { now, days: POOL_DAYS, max: POOL_MAX });
  } catch { return []; }
}

/**
 * A1 guardOutgoingText 之后、真正发送之前的出站链增量：
 * - refs === undefined（当前工具调用缺省）：只过 crossAudienceCheck（audienceKey + pool）；命中 → 整条换 CROSS_REFUSAL。
 * - refs 已给（调用方显式带输出校验依据）：走 outboundflow.prepareOutbound 全链（outgate 复判幂等 → 回声（调用方已打码）→
 *   thirdPerson 观测 → crossAudience → outputCheck → qqadapter.outbound 构造校验），取其文本；blockedBy=outgate 绝不放行。
 * 返回 { ok, text, blockedBy }；ok!==true 时调用方不得发送。永不抛。
 */
export function advanceOutgoing(input) {
  try {
    if (!input || typeof input !== 'object') return { ok: false, reason: 'bad-input' };
    const text = input.text;
    if (typeof text !== 'string' || text === '') return { ok: false, reason: 'bad-text' };
    const key = typeof input.audienceKey === 'string' && input.audienceKey !== '' ? input.audienceKey : null;
    const pool = Array.isArray(input.pool) ? input.pool : [];
    if (input.refs === undefined) {
      const ca = crossAudienceCheck(text, key, pool);
      if (ca.hit === true) {
        const t = typeof ca.publicText === 'string' && ca.publicText !== '' ? ca.publicText : CROSS_REFUSAL;
        return { ok: true, text: t, blockedBy: 'cross-audience' };
      }
      return { ok: true, text, blockedBy: null };
    }
    const events = Array.isArray(input.events) ? input.events : [];
    const out = prepareOutbound({ text, target: input.target, events, refs: input.refs, audience: key, pool });
    if (out.ok !== true) return { ok: false, reason: out.reason || 'outbound-failed' };
    const blockedBy = out.report && out.report.blockedBy ? out.report.blockedBy : null;
    if (blockedBy === 'outgate') return { ok: false, reason: 'outbound-blocked', blockedBy: 'outgate' };
    return { ok: true, text: out.text, blockedBy };
  } catch { return { ok: false, reason: 'internal-error' }; }
}
