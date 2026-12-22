/**
 * 主人 QQ 号列表解析（纯函数、零依赖、永不抛）：
 * 设置/配置里的 ownerId 可能是单个号、数字，或 "id1,id2 / id1 id2 / id1;id2" 这类多值；
 * 返回去重保序的非空字符串数组；坏输入 → []。
 */
const splitOn = /[\s,，;；]+/;

export function ownerIdsOf(value) {
  const out = [];
  const seen = new Set();
  const add = (raw) => {
    let text = '';
    try {
      if (typeof raw === 'number') { if (!Number.isFinite(raw)) return; text = String(raw); }
      else if (typeof raw === 'string') text = raw;
      else return;
    } catch { return; }
    for (const part of text.split(splitOn)) {
      const id = part.trim();
      if (id === '' || seen.has(id)) continue;
      seen.add(id); out.push(id);
    }
  };
  try {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        try { add(value[i]); } catch { /* 坏项跳过 */ }
      }
    } else add(value);
  } catch { /* 坏入参按空 */ }
  return out;
}

export function primaryOwnerIdOf(value) {
  try { return ownerIdsOf(value)[0]; } catch { return undefined; }
}
