/**
 * M1 · 迁移校验侧「独立规范语义」（方案 v4 §5/§6）。
 * 与 ledgerimport.js 的转换逻辑**独立实现**：转换器若把规格理解错，这里不共享同一份代码理解；
 * 共同语义写死为规则表 + 故障注入负测试兜底（校验器必须能发现少一条/换主体/改权限/丢撤销/断出处）。
 * 纯函数：零依赖、只读、不改入参、永不抛。
 */
import { createHash } from 'node:crypto';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const sha = (s) => `sha256:${createHash('sha256').update(s, 'utf8').digest('hex')}`;

/** 旧 type → 允许的新 type 集合（校验侧独立表；与转换器语义一致、实现独立）。 */
export const LEGACY_TYPE_EXPECT = Object.freeze({
  utterance: ['utterance'], voice: ['utterance'], heard: ['see'], revise: ['revise'], refusal: ['refusal'],
  ask: ['utterance'], answer: ['utterance'], narration: ['utterance'], seed: ['utterance'], meta: ['think'],
  openq: ['think'], absence: ['think'], grant_offer: ['utterance'], grant: ['utterance'], named: ['utterance'], reflect: ['think'],
});
/** 多对一合并 → 旧类型信息丢失（有损）。 */
const TYPE_LOSSY = new Set(['voice', 'ask', 'answer', 'narration', 'seed', 'meta', 'openq', 'absence', 'grant_offer', 'grant', 'named', 'reflect', 'utterance']);
/** 旧事件里被丢弃的字段（新 schema 不承载）→ 有损。 */
const DROPPED_FIELDS = ['v', 'day', 'stage', 'verdict', 'confidence', 'influence', 'flags'];

export function sortStrings(arr) {
  try { return arr.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); } catch { return []; }
}
/** 字节级原样（不归一化 Unicode）。正文比较一律用这个。 */
export function bodyBytes(text) { return isStr(text) ? text : ''; }

/** 旧事件 → 期望的新 audience 语义（校验侧）。visibility 缺失 = 冻结 6.2 缺省「owner」（旧 guard.js「老事件没有 visibility 默认按 owner 算」）。 */
export function expectAudience(oldEvent) {
  try {
    if (oldEvent.visibility === 'public') return { kind: 'public', id: null };
    if (oldEvent.visibility === 'private') {
      if (oldEvent.origin === 'guest' && isStr(oldEvent.person) && oldEvent.person !== '') return { kind: 'person', id: oldEvent.person };
      return { kind: 'owner', id: null };
    }
    if (oldEvent.type === 'heard') {
      if (oldEvent.origin === 'owner') return { kind: 'owner', id: null };
      if (oldEvent.origin === 'guest' && isStr(oldEvent.person) && oldEvent.person !== '') return { kind: 'person', id: oldEvent.person };
      return { kind: 'owner', id: null };
    }
    return { kind: 'owner', id: null };
  } catch { return null; }
}
/** 旧事件 → 期望的新 source 语义（校验侧）。 */
export function expectSource(oldEvent) {
  try {
    if (oldEvent.type === 'heard') {
      if (oldEvent.origin === 'owner') return { kind: 'owner', person_id: null };
      if (oldEvent.origin === 'guest' && isStr(oldEvent.person) && oldEvent.person !== '') return { kind: 'other', person_id: oldEvent.person };
      return { kind: 'world', person_id: null };
    }
    if (oldEvent.type === 'seed' || oldEvent.type === 'meta' || oldEvent.type === 'reflect') return { kind: 'system', person_id: null };
    return { kind: 'her', person_id: null };
  } catch { return null; }
}

/** 有损维度（校验侧）：旧事件哪些信息在新事件里保不住。 */
export function lossyOf(oldEvent) {
  try {
    const lossy = [];
    if (TYPE_LOSSY.has(oldEvent.type)) lossy.push(`type:${oldEvent.type}`);
    for (const f of DROPPED_FIELDS) if (oldEvent[f] !== undefined) lossy.push(`field:${f}`);
    return lossy;
  } catch { return ['unknown']; }
}

/** audience 语义等价 + 扩大/收缩判定。never throws。 */
export function audienceCheck(oldEvent, newEvent) {
  try {
    const want = expectAudience(oldEvent);
    const got = isObj(newEvent) && isObj(newEvent.audience) ? { kind: newEvent.audience.kind, id: newEvent.audience.id === undefined ? null : newEvent.audience.id } : null;
    if (!want || !got || want.kind === undefined || got.kind === undefined) return { ok: false, why: 'audience-missing' };
    if (want.kind === got.kind && want.id === got.id) return { ok: true, expanded: false, shrunk: false };
    // 可见性排序：public < person/group < owner（owner 最窄）。扩 = 新比旧更广，缩 = 新比旧更窄。
    const rank = { public: 0, group: 1, person: 1, owner: 2 };
    const rw = rank[want.kind] ?? -1, rg = rank[got.kind] ?? -1;
    if (rw < 0 || rg < 0) return { ok: false, why: 'audience-bad-kind' };
    if (rg < rw) return { ok: false, why: 'audience-expanded', expanded: true, shrunk: false };
    return { ok: false, why: 'audience-shrunk', expanded: false, shrunk: true };
  } catch { return { ok: false, why: 'audience-check-failed' }; }
}

/** source 语义检查：期望 kind 与 person_id。 */
export function sourceCheck(oldEvent, newEvent) {
  try {
    const want = expectSource(oldEvent);
    const got = isObj(newEvent) && isObj(newEvent.source) ? { kind: newEvent.source.kind, person_id: newEvent.source.person_id === undefined ? null : newEvent.source.person_id } : null;
    if (!want || !got) return { ok: false, why: 'source-missing' };
    if (want.kind !== got.kind || want.person_id !== got.person_id) return { ok: false, why: 'source-drift', want, got };
    return { ok: true };
  } catch { return { ok: false, why: 'source-check-failed' }; }
}

/** 规范化语义投影（新旧通用字段视图）：键序固定、数组排序、可哈希。 */
export function semanticProjection(event) {
  try {
    const out = {
      id: isStr(event.id) ? event.id : '',
      ts: isStr(event.ts) ? event.ts : '',
      body: bodyBytes(event.body !== undefined ? event.body : event.text),
      type: isStr(event.type) ? event.type : '',
      refs: sortStrings(Array.isArray(event.refs) ? event.refs.filter(isStr) : []),
      tags: sortStrings(Array.isArray(event.tags) ? event.tags.filter(isStr) : []),
      fidelity: isStr(event.fidelity) ? event.fidelity : 'original',
      source: isObj(event.source) ? { kind: isStr(event.source.kind) ? event.source.kind : '', person_id: event.source.person_id === undefined ? null : event.source.person_id } : null,
      audience: isObj(event.audience) ? { kind: isStr(event.audience.kind) ? event.audience.kind : '', id: event.audience.id === undefined ? null : event.audience.id } : null,
      action: event.action === undefined ? null : (isStr(event.action) ? event.action : null),
      inferred: event.inferred === true,
    };
    return out;
  } catch { return null; }
}
/** 规范化语义哈希（sha256 over JSON.stringify(projection)）。 */
export function semanticHash(event) {
  const p = semanticProjection(event);
  return p === null ? null : `sha256:${sha(JSON.stringify(p))}`;
}

/**
 * 逐条语义等价（校验侧主判据）：旧事件 vs 迁移后新事件。
 * 返回 { ok, why, lossy, checks }；永不抛。
 */
export function semanticEquivalence(oldEvent, newEvent) {
  const fail = (why) => ({ ok: false, why, lossy: lossyOf(oldEvent) });
  try {
    if (!isObj(oldEvent) || !isObj(newEvent)) return fail('bad-input');
    if (oldEvent.id !== newEvent.id) return fail('id-drift');
    if (oldEvent.ts !== newEvent.ts) return fail('ts-drift');
    const oldScrubbed = Array.isArray(oldEvent.flags) && oldEvent.flags.includes('scrubbed') && bodyBytes(oldEvent.text) === '';
    if (oldScrubbed) {
      if (bodyBytes(newEvent.body) !== '（旧账已脱敏）') return fail('body-drift');
      const ntags = sortStrings(Array.isArray(newEvent.tags) ? newEvent.tags.filter(isStr) : []);
      if (!ntags.includes('scrubbed')) return fail('tag-dropped');
    } else if (bodyBytes(oldEvent.text) !== bodyBytes(newEvent.body)) return fail('body-drift');
    const orefs = sortStrings(Array.isArray(oldEvent.refs) ? oldEvent.refs.filter(isStr) : []);
    const nrefs = sortStrings(Array.isArray(newEvent.refs) ? newEvent.refs.filter(isStr) : []);
    if (JSON.stringify(orefs) !== JSON.stringify(nrefs)) return fail('refs-drift');
    const otags = sortStrings(Array.isArray(oldEvent.tags) ? oldEvent.tags.filter(isStr) : []);
    const ntags = sortStrings(Array.isArray(newEvent.tags) ? newEvent.tags.filter(isStr) : []);
    for (const t of otags) if (!ntags.includes(t)) return fail('tag-dropped');
    const wantType = LEGACY_TYPE_EXPECT[oldEvent.type];
    if (!wantType || !wantType.includes(newEvent.type)) return fail('type-drift');
    const au = audienceCheck(oldEvent, newEvent);
    if (!au.ok) return { ok: false, why: au.why, lossy: lossyOf(oldEvent) };
    const so = sourceCheck(oldEvent, newEvent);
    if (!so.ok) return fail(so.why);
    return { ok: true, why: null, lossy: lossyOf(oldEvent) };
  } catch { return fail('check-failed'); }
}

/**
 * 集合级语义对账：旧事件集 vs 新事件集（按 id 配对逐条 semanticEquivalence）。
 * 发现：missing（旧有新的无）、extra（新多出）、drifted（id 相同但语义漂移）。
 * 永不抛。
 */
export function reconcileSemantics(oldEvents, newEvents) {
  try {
    const olds = Array.isArray(oldEvents) ? oldEvents : [];
    const news = Array.isArray(newEvents) ? newEvents : [];
    const byId = new Map();
    for (const e of news) if (isObj(e) && isStr(e.id)) byId.set(e.id, e);
    const missing = [], drifted = [], matched = [];
    for (const o of olds) {
      if (!isObj(o) || !isStr(o.id)) continue;
      const n = byId.get(o.id);
      if (!n) { missing.push(o.id); continue; }
      const r = semanticEquivalence(o, n);
      if (r.ok) matched.push(o.id); else drifted.push({ sourceId: o.id, why: r.why });
      byId.delete(o.id);
    }
    const extra = [...byId.keys()];
    return { ok: missing.length === 0 && extra.length === 0 && drifted.length === 0, missing, extra, drifted, matched: matched.length };
  } catch { return { ok: false, missing: [], extra: [], drifted: [], matched: 0 }; }
}

/**
 * 状态重放等价（方案 §1.2）：旧账→旧版重放 vs 旧账→迁移→新版重放，规范化后逐项比较。
 * 此处给事件级判据；集合级由调用方组织。判定「已撤销承诺复活」的最小检查：
 * 对同一 sourceId 的「最新有效状态」在新侧必须与旧侧一致。
 */
export function latestStateKey(oldEvent) {
  try {
    // 状态归属键：主体（person/owner/self）+ 类别（类型族）
    const fam = (t) => (['revise', 'correction', 'judgment-revised', 'judgment-withdrawn', 'intention-created', 'intention-updated', 'intention-suspended', 'intention-resumed', 'intention-withdrawn'].includes(t) ? 'intent' : t);
    return `${oldEvent.origin || 'self'}:${oldEvent.person || ''}:${fam(oldEvent.type)}`;
  } catch { return null; }
}
