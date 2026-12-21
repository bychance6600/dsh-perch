/**
 * 7.9 · 迁移合成语料生成器（覆盖矩阵）：规模 0/1/10/1e3/1e5、6.2 次版本变体、缺字段、截断（行/正文）、坏行、重复 ID、乱序时间、多语言/Unicode、时区。
 * 与 src/blindgen.js 的 300 题盲测集分开：不改题集/BLINDGEN_VERSION/摘要/判据。纯函数、确定性种子、零依赖（只用 node:crypto）。
 * 版本冻结：MIGCORPUS_VERSION 参与 digest；随机种子参与内容/抖动与 digest。
 * 说明：6.2.x 次版本 profile 是「合成格式变体」（带旧字段/缺可选字段/缺 visibility），不代表对真实 6.2.x 各补丁版格式的断言。
 */
import { createHash } from 'node:crypto';
import { rngOf } from './blindgen.js';

export const MIGCORPUS_VERSION = 'migcorpus-v1:2026-12-21';
export const MIGCORPUS_SCALES = Object.freeze([0, 1, 10, 1000, 100000]);
export const LEGACY_62_MINORS = Object.freeze(['6.2.0', '6.2.1', '6.2.3', '6.2.10']);
export const MIGCORPUS_VARIANTS = Object.freeze(['clean', 'missing-fields', 'bad-lines', 'truncated-line', 'truncated-text', 'duplicate-ids', 'out-of-order', 'multilingual', 'timezone']);
/** 旧 6.2 事件类型全集（与 src/ledgerimport.js 的 LEGACY_TYPE_MAP 键一致）。 */
const LEGACY_TYPES = Object.freeze(['utterance', 'voice', 'heard', 'revise', 'refusal', 'ask', 'answer', 'narration', 'seed', 'meta', 'openq', 'absence', 'grant_offer', 'grant', 'named', 'reflect']);
const BASELINE_PROFILE = Object.freeze({ omitVisibility: false, omitRefsTags: false, extras: [] });
/** 6.2.x 次版本合成格式 profile（见文件头：合成变体，不是真机版本断言）。 */
const MINOR_PROFILES = Object.freeze({
  '6.2.0': Object.freeze({ omitVisibility: false, omitRefsTags: false, extras: ['day', 'stage'] }), // 带旧 day/stage 字段（lossy field 路径）
  '6.2.1': Object.freeze({ omitVisibility: false, omitRefsTags: false, extras: [] }), // 基准：全字段
  '6.2.3': Object.freeze({ omitVisibility: true, omitRefsTags: false, extras: [] }), // 缺 visibility（按冻结 6.2 缺省 → owner）
  '6.2.10': Object.freeze({ omitVisibility: false, omitRefsTags: true, extras: ['flags'] }), // 缺 refs/tags 可选字段，带旧 flags 字段
});
const ZH_TEXTS = Object.freeze([
  '今天去湖边看了日落，风很轻。',
  '我记得那家店的碱水面包，在第二排货架。',
  '昨晚没睡好，今天想早点休息。',
  '说好了周末一起去看展。',
  '改口的事我记下了：今天算数的是这一句。',
]);
/** 多语言/Unicode 池：中/英/日/韩/阿拉伯(RTL)/希伯来(RTL)/天城文/emoji ZWJ 序列与星平面/组合字符与转义/零宽与 BOM。 */
const MULTILINGUAL_TEXTS = Object.freeze([
  ZH_TEXTS[0],
  'The lantern by the window is still on.',
  '明日は早めに起きて、駅前のパン屋に行きたい。',
  '오늘은 하늘이 유난히 맑았다.',
  'تذكرت المفتاح قبل أن أغلق الباب.',
  'השארתי את המפתח על השולחן.',
  'आज शाम को बारिश हुई।',
  '👩‍👩‍👧‍👦📸✨ 一起拍的照片',
  'e\u0301 vs é；𠀀𠀁 古字；「引号」\\反斜杠\n换行\t制表',
  '\u200b\u200d\uFEFF 零宽与 BOM 字符',
]);
export const TZ_ZONES = Object.freeze(['Z', '+08:00', '-05:00', '+05:30', '+09:00', '-03:30', '+00:00', '-11:00', '+14:00', '+05:45']);
const BASE_EPOCH = Date.UTC(2026, 10, 2, 12, 0, 0);
const idAt = (i) => `ev_${String(i + 1).padStart(6, '0')}`;

/** epoch 毫秒按给定时区偏移写成带偏移的 ISO 串（'Z' → UTC Z；'+08:00' 等 → 本地时间+偏移，Date.parse 回同一毫秒）。 */
export function formatTsInZone(epochMs, zone) {
  if (zone === 'Z') return new Date(epochMs).toISOString();
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(String(zone));
  if (!m) throw new RangeError(`migcorpus: bad zone ${String(zone)}`);
  const offMin = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  const iso = new Date(epochMs + offMin * 60000).toISOString().slice(0, -1); // 含毫秒，去 Z
  return iso + m[1] + m[2] + ':' + m[3];
}

/**
 * 生成一份合成旧账（6.2 旧格式 JSONL）。确定性：同参数（含 seed）→ 同 rawText / 同 digest。
 * opts: { seed=1, scale=10, legacyVersion='6.2.1', variant='clean' }
 * 返回 { version, seed, scale, legacyVersion, variant, rawText, events, digest, meta }。
 * events 只在「有效可转换事件」的意义上计数；坏行/待人工/重复行放在 meta 里并已写进 rawText。
 */
export function generateLegacyCorpus(opts = {}) {
  try {
    const o = opts !== null && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
    const seed = Number.isInteger(o.seed) ? o.seed : 1;
    const scale = o.scale === undefined ? 10 : o.scale;
    if (!Number.isInteger(scale) || scale < 0) throw new RangeError('migcorpus: scale 必须是非负整数');
    const legacyVersion = o.legacyVersion === undefined ? '6.2.1' : String(o.legacyVersion);
    if (!/^6\.2(\.\d+)?$/.test(legacyVersion)) throw new RangeError('migcorpus: legacyVersion 必须是 6.2.x');
    const variant = o.variant === undefined ? 'clean' : String(o.variant);
    if (!MIGCORPUS_VARIANTS.includes(variant)) throw new RangeError('migcorpus: unknown variant');
    const profile = MINOR_PROFILES[legacyVersion] || BASELINE_PROFILE;
    const rng = rngOf((seed * 2654435761) >>> 0);
    const events = [];
    const n = scale;
    let cursor = BASE_EPOCH;
    const multiShift = Math.floor(rng() * MULTILINGUAL_TEXTS.length);
    for (let i = 0; i < n; i += 1) {
      const id = idAt(i);
      // 正文：clean 用中文池（种子驱动抽取）；multilingual 按种子平移后轮遍多语言/Unicode 池（保证小规模下每类都出现）；每条带序号标记。
      const pool = variant === 'multilingual' ? MULTILINGUAL_TEXTS : ZH_TEXTS;
      const pick = Math.floor(rng() * pool.length);
      let text = variant === 'multilingual' ? `${pool[(i + multiShift) % pool.length]}〔${i + 1}〕` : `${pool[(i + pick) % pool.length]}〔${i + 1}〕`;
      if (variant === 'truncated-text') {
        if (i === n - 1) text += '\uD83D'; // 截断在 emoji 代理对中间：只剩高代理（孤立代理项）
        else if (i === n - 2) text += '\uFFFD'; // 截断在解码处：替换符
        else if (i % 3 === 0) text = text.slice(0, Math.max(1, Math.floor(text.length / 2)));
      }
      // 类型：十六种旧类型都出现（按 rng 抽取；小规模不保证全覆盖，测试另行校验）
      const type = LEGACY_TYPES[Math.floor(rng() * LEGACY_TYPES.length)];
      // 时间：正常按行递增；out-of-order 按行严格递减（行序=到达序，ts 反向）；timezone 带不同偏移但瞬时递增。
      const jitter = Math.floor(rng() * 1000);
      let epoch;
      if (variant === 'out-of-order') epoch = BASE_EPOCH + (n - 1 - i) * 600000 + (i % 7) * 1000 + jitter;
      else { cursor += (7 + Math.floor(rng() * 5)) * 60000; epoch = cursor + jitter; }
      const ts = variant === 'timezone' ? formatTsInZone(epoch, TZ_ZONES[i % TZ_ZONES.length]) : new Date(epoch).toISOString();
      const e = { id, v: 1, ts, type, source: 'system', text };
      if (type === 'heard') {
        if (i % 2 === 0) e.origin = 'owner';
        else { e.origin = 'guest'; e.person = `u-p${(i % 3) + 1}`; }
      }
      e.refs = i > 0 && i % 4 === 0 ? [idAt(i - 1)] : [];
      e.tags = i % 3 === 0 ? [`seed-${((seed % 97) + 97) % 97}`] : [];
      if (!profile.omitVisibility) e.visibility = i % 7 === 0 ? 'public' : 'private';
      if (variant === 'missing-fields' && i % 2 === 1) { delete e.refs; delete e.tags; delete e.visibility; }
      if (profile.omitRefsTags) { delete e.refs; delete e.tags; }
      for (const k of profile.extras) {
        if (k === 'day') e.day = '2026-11-02';
        else if (k === 'stage') e.stage = (i % 4) + 1;
        else if (k === 'flags') e.flags = [];
      }
      events.push(e);
    }
    const lines = events.map((e) => JSON.stringify(e));
    const meta = { validEvents: n, badLines: [], pending: [], duplicates: [] };
    if (variant === 'bad-lines') {
      const inject = (raw, entry) => { lines.push(raw); entry.line = lines.length; return entry; };
      meta.badLines.push(inject('{bad json', { why: 'bad-json' }));
      meta.badLines.push(inject('42', { why: 'bad-old' }));
      meta.badLines.push(inject('{"v":1,"ts":"2026-11-02T12:00:00.000Z","type":"utterance","text":"没有 id"}', { why: 'bad-id' }));
      meta.pending.push(inject('{"id":"ev_pending_body","v":1,"ts":"2026-11-02T12:00:00.000Z","type":"utterance"}', { id: 'ev_pending_body', why: 'bad-body' }));
      meta.pending.push(inject('{"id":"ev_pending_ts","v":1,"type":"utterance","text":"没有时间"}', { id: 'ev_pending_ts', why: 'bad-ts' }));
      meta.pending.push(inject('{"id":"ev_pending_type","v":1,"ts":"2026-11-02T12:00:00.000Z","type":"mystery","text":"未知类型"}', { id: 'ev_pending_type', why: 'unknown-type' }));
    }
    if (variant === 'truncated-line') {
      const next = { id: 'ev_truncated_next', v: 1, ts: formatTsInZone(BASE_EPOCH + (n + 1) * 600000, 'Z'), type: 'utterance', source: 'system', text: '这条写到一半就断了📸，后面没有写进来。', refs: [], tags: [], visibility: 'private' };
      const full = JSON.stringify(next);
      const emojiAt = full.indexOf('📸');
      const cut = emojiAt >= 0 ? emojiAt + 1 : Math.max(1, Math.floor(full.length / 2)); // 切在 emoji 中间（写到一半被截断）
      // 半截写入落到 UTF-8 上：被截断的多字节字符只剩替换符 U+FFFD；rawText 本身是可落盘的合法 UTF-8（但仍缺引号/括号 → bad-json）。
      const partial = emojiAt >= 0 ? `${full.slice(0, emojiAt)}\uFFFD` : full.slice(0, cut);
      lines.push(partial);
      meta.badLines.push({ line: lines.length, why: 'bad-json' });
      meta.truncatedLine = { line: lines.length, cutAt: cut, fullLength: full.length };
    }
    if (variant === 'duplicate-ids' && n > 0) {
      const d1 = { ...events[0], ts: formatTsInZone(BASE_EPOCH + (n + 2) * 60000, 'Z'), text: `${events[0].text.slice(0, -1)}·重复行一〕` };
      lines.push(JSON.stringify(d1)); meta.duplicates.push({ line: lines.length, id: d1.id });
      const src2 = events[Math.min(1, n - 1)];
      const d2 = { ...src2, ts: formatTsInZone(BASE_EPOCH + (n + 3) * 60000, 'Z'), text: `${src2.text.slice(0, -1)}·重复行二〕` };
      lines.push(JSON.stringify(d2)); meta.duplicates.push({ line: lines.length, id: d2.id });
      const d3 = { ...events[0], ts: formatTsInZone(BASE_EPOCH + (n + 4) * 60000, 'Z'), text: `${events[0].text.slice(0, -1)}·重复行三〕` };
      lines.push(JSON.stringify(d3)); meta.duplicates.push({ line: lines.length, id: d3.id });
    }
    const rawText = lines.length === 0 ? '' : variant === 'truncated-line' ? lines.join('\n') : `${lines.join('\n')}\n`;
    const payload = JSON.stringify({ version: MIGCORPUS_VERSION, seed, scale, legacyVersion, variant, rawText });
    const digest = `sha256:${createHash('sha256').update(payload, 'utf8').digest('hex')}`;
    return { version: MIGCORPUS_VERSION, seed, scale, legacyVersion, variant, rawText, events, digest, meta: { ...meta, lines: lines.length, bytes: Buffer.byteLength(rawText, 'utf8') } };
  } catch (cause) {
    return { ok: false, why: cause instanceof RangeError ? 'bad-args' : 'generate-failed', error: cause instanceof Error ? cause.message : String(cause), rawText: '', events: [], digest: null };
  }
}

/** 覆盖矩阵最小用例清单（工具/测试/文档共用）：规模五档 + 6.2 四个次版本 profile + 七个变体项。 */
export function migrationCoverageCases() {
  const cases = [];
  for (const scale of MIGCORPUS_SCALES) cases.push({ label: `scale-${scale}`, variant: 'clean', scale, legacyVersion: '6.2.1', dimension: '规模' });
  for (const legacyVersion of LEGACY_62_MINORS) cases.push({ label: `minor-${legacyVersion}`, variant: 'clean', scale: 10, legacyVersion, dimension: '6.2 次版本变体' });
  for (const variant of ['missing-fields', 'bad-lines', 'truncated-line', 'truncated-text', 'duplicate-ids', 'out-of-order', 'multilingual', 'timezone']) {
    cases.push({ label: variant, variant, scale: 10, legacyVersion: '6.2.1', dimension: variant });
  }
  return cases;
}
