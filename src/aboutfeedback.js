/** 第 7 层后批 · 关于与反馈 core（core-205）：诊断包预览/本地导出 + 版本链接 + issue 预填 URL。复用 diagpack 白名单；不联网、不上传；永不抛。 */
import { buildDiagnosticPack, previewDiagnosticPack } from './diagpack.js';
export const DIAG_EXCLUDED = Object.freeze(['accounts', 'credentials', 'ledger', 'body', 'transcript', 'paths', 'username', 'voiceprint', 'media', 'transcripts', 'installId', 'rawPayload', 'ownerDm', 'viewRecords']);
export const PACK_SECTIONS = Object.freeze([
  { key: 'version', category: '版本' }, { key: 'os', category: '系统' }, { key: 'arch', category: '系统' }, { key: 'node', category: '系统' },
  { key: 'errorCode', category: '错误码' }, { key: 'errorCodes', category: '错误码' }, { key: 'logLines', category: '脱敏日志' }, { key: 'generatedAt', category: '元信息' },
].map(Object.freeze));
export const ABOUT_FIELDS = Object.freeze(['version', 'system']);
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const bad = (why = 'bad-args') => ({ ok: false, why });
const bytes = (s) => Buffer.byteLength(s, 'utf8');
const cut = (s, n) => Array.from(s).slice(0, n).join(''); // 按码点截断，不切开代理对
const sval = (v) => { try { return typeof v === 'string' ? v.trim() : ''; } catch { return ''; } };
const parseUrl = (s) => { try { if (/\s/.test(s)) return null; const u = new URL(s); return u.username === '' && u.password === '' ? u : null; } catch { return null; } };
const ghLink = (v) => {
  const s = sval(v); if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+(?:\/[^\s]*)?$/.test(s)) return '';
  const u = parseUrl(s);
  return u && u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.length > 1 ? s : '';
};
const httpLink = (v) => {
  const s = sval(v); if (!/^https?:\/\//.test(s)) return '';
  const u = parseUrl(s);
  return u && (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '' ? s : '';
};
/** 诊断包预览：只经 buildDiagnosticPack 白名单选字段；非白名单输入值不进任何输出。 */
export function buildDiagnosticPreview(input) {
  try {
    const clean = buildDiagnosticPack(input);
    if (!clean || clean.ok !== true) return bad();
    const pack = clean.pack;
    const fields = PACK_SECTIONS.map(({ key, category }) => {
      const present = pack[key] !== undefined;
      return { key, category, sizeBytes: present ? bytes(JSON.stringify(pack[key])) : 0, present };
    });
    const included = PACK_SECTIONS.map((s) => s.key).filter((k) => pack[k] !== undefined);
    const preview = {
      fields, included, excluded: [...DIAG_EXCLUDED],
      redactedLogs: Array.isArray(pack.logLines) ? [...pack.logLines] : [],
      sizeBytes: bytes(JSON.stringify(pack)), generatedAt: pack.generatedAt ?? null,
      previewText: previewDiagnosticPack(pack), pack,
    };
    return { ok: true, preview };
  } catch { return bad(); }
}
/** 用户确认后的本地导出：confirm===true 才调注入的 writeFile（收到仅白名单的包 JSON）；不联网、不上传。 */
export async function exportDiagnosticBundle(input) {
  try {
    if (!isObj(input)) return bad();
    if (input.confirm !== true) return { ok: false, why: 'not-confirmed' };
    const p = input.preview;
    let writeFile; try { writeFile = input.writeFile; } catch { writeFile = undefined; }
    const shapeOk = isObj(p) && isObj(p.pack) && Array.isArray(p.fields) && Array.isArray(p.included) && Array.isArray(p.excluded)
      && Array.isArray(p.redactedLogs) && typeof p.previewText === 'string' && typeof p.sizeBytes === 'number' && Number.isFinite(p.sizeBytes);
    if (!shapeOk) return { ok: false, why: 'not-preview' };
    const clean = buildDiagnosticPack(p.pack);
    if (!clean.ok) return { ok: false, why: 'not-preview' };
    if (typeof writeFile !== 'function') return { ok: false, why: 'io' };
    const content = JSON.stringify(clean.pack, null, 2);
    try { await writeFile(content); } catch { return { ok: false, why: 'io' }; }
    return { ok: true, saved: true, sizeBytes: bytes(content) };
  } catch { return bad(); }
}
/** 关于信息：版本/系统白名单；links 只留已配置的合法 URL，没配/非法就不出现该键；只显示链接、不自动更新。 */
export function aboutInfo(input) {
  try {
    const src = isObj(input) ? input : {};
    let version; try { version = src.version; } catch { version = undefined; }
    version = typeof version === 'string' ? version.slice(0, 40) : '';
    let sys; try { sys = src.system; } catch { sys = undefined; }
    const s40 = (o, k) => { try { const v = o[k]; return typeof v === 'string' ? v.slice(0, 40) : ''; } catch { return ''; } };
    const system = isObj(sys) ? { os: s40(sys, 'os'), arch: s40(sys, 'arch'), node: s40(sys, 'node') } : { os: '', arch: '', node: '' };
    const links = {};
    let raw; try { raw = src.links; } catch { raw = undefined; }
    if (isObj(raw)) for (const [k, fn] of [['githubIssue', ghLink], ['qqGroup', httpLink], ['repo', ghLink]]) {
      try { const v = fn(raw[k]); if (v !== '') links[k] = v; } catch { /* 跳过坏链接 */ }
    }
    let mode; try { mode = src.updateMode; } catch { mode = undefined; }
    const updateMode = mode === 'link-only' ? mode : 'link-only';
    return { ok: true, info: { version, system, links, versionLabel: '版本 ' + version, updateMode } };
  } catch {
    return { ok: true, info: { version: '', system: { os: '', arch: '', node: '' }, links: {}, versionLabel: '版本 ', updateMode: 'link-only' } };
  }
}
/** 只生成 GitHub 新建 issue 的预填 URL（title≤120/body≤2000，encode）；不打开、不提交、不附诊断包、不联网。 */
export function issueNewUrl(input) {
  try {
    if (!isObj(input)) return bad();
    const repo = sval(input.repoUrl).replace(/\/+$/, '').replace(/\.git$/i, '');
    const m = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]+)$/.exec(repo);
    if (!m || m[2] === '.' || m[2] === '..') return bad();
    let title, body, ls;
    try { title = input.title; body = input.body; ls = input.labels; } catch { return bad(); }
    if (typeof title !== 'string' || title.trim() === '' || typeof body !== 'string' || body.trim() === '') return bad();
    let labels = '';
    if (Array.isArray(ls)) {
      const list = ls.filter((x) => typeof x === 'string' && x.trim() !== '').slice(0, 10).map((x) => x.trim());
      if (list.length) labels = '&labels=' + encodeURIComponent(list.join(','));
    }
    const url = `https://github.com/${m[1]}/${m[2]}/issues/new?title=${encodeURIComponent(cut(title, 120))}&body=${encodeURIComponent(cut(body, 2000))}${labels}`;
    return { ok: true, url };
  } catch { return bad(); }
}
