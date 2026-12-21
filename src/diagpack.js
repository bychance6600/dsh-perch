/** 集成层 · 诊断包脱敏（core-198，H18/H19）：字段白名单 + 日志脱敏 + 截断 + 用户确认保存 + issue 预填文本。纯函数、不联网、不自动上传/附包、永不抛。 */
export const DIAG_ALLOWED_FIELDS = Object.freeze(['version', 'os', 'arch', 'node', 'errorCode', 'errorCodes', 'logLines', 'generatedAt']);
export const DIAG_LINE_MAX = 500, DIAG_TOTAL_MAX = 20000;
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } }; const str = (v) => typeof v === 'string' && v.trim() !== ''; const bad = (why = 'bad-args') => ({ ok: false, why });
/** 单行日志脱敏：sk-/Bearer/cookie/secret/token/邮箱/用户路径/账号数字/长 base64 → 占位；截断 500。 */
export function redactLogLine(line) {
  try {
    if (typeof line !== 'string') return '';
    const s = line.replace(/\bsk-[A-Za-z0-9_-]{4,}/g, '<redacted>').replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <redacted>').replace(/((?:set-)?cookie)\s*[:=][^\r\n]*/gi, '<redacted>')
      .replace(/(["']?\b(?:token|access[_-]?token|refresh[_-]?token|secret|password|passwd|pwd|authorization|api[_-]?key|session)\b["']?\s*[:=]\s*["']?)([^"'\s,}]+)/gi, '$1<redacted>')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<redacted>').replace(/(?:[A-Za-z]:\\|\/)(?:Users|home)[\\/][^\s"'<>]+/gi, '<path>')
      .replace(/(["']?\b(?:user|username|account|accountId|uid|uin)\b["']?\s*[:=]\s*["']?)([^"'\s,;&}]+)/gi, '$1<user>').replace(/\b\d{5,}\b/g, '<redacted>').replace(/[A-Za-z0-9+/]{40,}={0,2}/g, '<redacted>');
    return s.length > DIAG_LINE_MAX ? s.slice(0, DIAG_LINE_MAX) : s;
  } catch { return ''; }
}
/** 只从 input 取白名单字段；其它（账号/凭据/正文/路径/用户名/声纹/媒体/转写/安装 id/原始载荷）一律不复制。 */
export function buildDiagnosticPack(input) {
  try {
    if (!isObj(input)) return bad();
    const pack = {};
    for (const k of ['version', 'os', 'arch', 'node', 'errorCode', 'generatedAt']) {
      let v; try { v = input[k]; } catch { v = undefined; }
      if (typeof v === 'string') pack[k] = v.slice(0, 200); else if (typeof v === 'number' && Number.isFinite(v)) pack[k] = v;
    }
    let ec; try { ec = input.errorCodes; } catch { ec = undefined; }
    if (ec !== undefined) { if (!Array.isArray(ec)) return bad(); pack.errorCodes = ec.filter((x) => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x))).slice(0, 20).map((x) => String(x).slice(0, 100)); }
    let ll; try { ll = input.logLines; } catch { ll = undefined; }
    if (ll !== undefined) {
      if (!Array.isArray(ll)) return bad();
      const lines = []; let total = 0;
      for (const raw of ll) {
        const line = redactLogLine(typeof raw === 'string' ? raw : String(raw ?? '')), room = DIAG_TOTAL_MAX - total;
        if (line === '' || room <= 0) continue;
        const cut = line.slice(0, Math.min(DIAG_LINE_MAX, room)); lines.push(cut); total += cut.length;
      }
      pack.logLines = lines;
    }
    return { ok: true, pack };
  } catch { return bad(); }
}
/** 纯文本预览（展示用；logLines 再过一遍脱敏）。 */
export function previewDiagnosticPack(pack) {
  try {
    if (!isObj(pack)) return '';
    const out = [];
    for (const k of DIAG_ALLOWED_FIELDS) if (k !== 'logLines' && pack[k] !== undefined) out.push(`${k}: ${Array.isArray(pack[k]) ? pack[k].join(', ') : String(pack[k])}`);
    if (Array.isArray(pack.logLines)) out.push('logLines:', ...pack.logLines.map((l) => redactLogLine(String(l))));
    return out.join('\n').slice(0, DIAG_TOTAL_MAX);
  } catch { return ''; }
}
/** 用户主动保存：必须 confirm===true 才调注入的 writeFile；否则 not-confirmed。 */
export async function saveDiagnosticPack(input) {
  try {
    if (!isObj(input) || !isObj(input.pack)) return bad();
    if (input.confirm !== true) return { ok: false, why: 'not-confirmed' };
    if (typeof input.writeFile !== 'function') return bad();
    const clean = buildDiagnosticPack(input.pack); if (!clean.ok) return clean;
    try { await input.writeFile(JSON.stringify(clean.pack, null, 2)); } catch { return { ok: false, why: 'io' }; }
    return { ok: true, saved: true };
  } catch { return bad(); }
}
/** H19：只预填文本，不自动附诊断包（pack 不并入 body）；不联网。 */
export function issuePrefill(input) {
  try {
    if (!isObj(input) || typeof input.title !== 'string' || typeof input.body !== 'string' || !str(input.title)) return bad();
    const prefill = { title: input.title.slice(0, 300), body: input.body.slice(0, 8000) };
    let labels; try { labels = input.labels; } catch { labels = undefined; }
    if (Array.isArray(labels)) prefill.labels = labels.filter((x) => typeof x === 'string' && x !== '').slice(0, 10);
    return { ok: true, prefill, attachesPack: false };
  } catch { return bad(); }
}
/** 提交前必须 confirmed===true 且 publicVisibleAck===true（提示公开可见；群里也先看再发）；不联网，返回待用户自己提交的文本。 */
export function submitIssue(input) {
  try {
    if (!isObj(input)) return bad();
    if (input.confirmed !== true) return { ok: false, why: 'not-confirmed' };
    if (input.publicVisibleAck !== true) return { ok: false, why: 'no-ack' };
    const p = input.prefill;
    if (!isObj(p) || typeof p.title !== 'string' || typeof p.body !== 'string' || !str(p.title)) return bad();
    return { ok: true, ready: true, text: `${p.title}\n\n${p.body}` };
  } catch { return bad(); }
}
