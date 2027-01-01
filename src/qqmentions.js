/** QQ 群聊出站 @ 段构造：只把明确写出的 @已知成员昵称/群名片/QQ号转成 OneBot at 段。
 * 未知名字、歧义名字、邮箱/路径里的 @ 一律保留文本；不触网、不读文件、永不抛。 */
function normId(v) {
  try {
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  } catch { /* ignore */ }
  return "";
}
function boundaryBefore(text, i) {
  if (i === 0) return true;
  return !/[A-Za-z0-9._%+\-]/.test(text.charAt(i - 1));
}

/** @param {string} text @param {Array<{id?: string|number, names?: string[]}>} members
 * @returns {Array<{type:string, data:Object}>} */
export function mentionSegments(text, members = []) {
  const raw = typeof text === "string" ? text : "";
  if (raw === "") return [];
  const map = new Map();
  const add = (name, id) => {
    const n = typeof name === "string" ? name.trim() : "";
    if (n === "" || id === "") return;
    const set = map.get(n) || new Set();
    set.add(id);
    map.set(n, set);
  };
  for (const m of Array.isArray(members) ? members : []) {
    if (!m || typeof m !== "object") continue;
    const id = normId(m.id);
    if (id === "") continue;
    add(id, id);
    if (Array.isArray(m.names)) for (const n of m.names) add(n, id);
  }
  const aliases = [...map.entries()]
    .filter(([, ids]) => ids.size === 1)
    .map(([name, ids]) => ({ name, id: [...ids][0] }))
    .sort((a, b) => b.name.length - a.name.length);
  if (aliases.length === 0) return [{ type: "text", data: { text: raw } }];
  const out = [];
  const pushText = (s) => { if (s !== "") out.push({ type: "text", data: { text: s } }); };
  let start = 0;
  let i = 0;
  let found = false;
  while (i < raw.length) {
    if (raw.charAt(i) !== "@" || !boundaryBefore(raw, i)) { i += 1; continue; }
    let hit = null;
    for (const a of aliases) {
      if (!raw.startsWith(a.name, i + 1)) continue;
      const after = raw.charAt(i + 1 + a.name.length);
      if (/^[0-9]+$/.test(a.name) && /^[0-9]/.test(after)) continue;
      hit = a;
      break;
    }
    if (hit === null) { i += 1; continue; }
    pushText(raw.slice(start, i));
    out.push({ type: "at", data: { qq: hit.id } });
    i += 1 + hit.name.length;
    start = i;
    found = true;
  }
  if (!found) return [{ type: "text", data: { text: raw } }];
  pushText(raw.slice(start));
  return out;
}
