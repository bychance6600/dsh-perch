/**
 * 第 5 层 · 消息装配（图文混合）：顺序由感知层统一决定（保输入原序、不重排）；
 * ImageBlock 只能挂 user 消息；媒体块必须有文字替身 description 与 ref；
 * 任何一块失败 → 整条失败（原子性，不留残缺 blocks）。
 * 纯函数、只读、永不抛、不改入参、不读时钟、无 score。
 */

export const BLOCK_KINDS = Object.freeze(['text', 'image', 'audio', 'video']);
export const ROLES = Object.freeze(['user', 'assistant', 'system']);
export const IMAGE_ROLE = 'user';
export const ORDER_RULE = 'perception-source-order';
export const PERCEIVED_AS_IMAGE = 'user_injected';
export const ATOMIC = true;

function isPlain(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}
function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
const fail = (reason) => ({ ok: false, reason, blocks: null });

export function assembleMessage(input) {
  try {
    if (!isPlain(input)) return fail('bad-input');
    const role = input.role === undefined ? 'user' : input.role;
    if (!ROLES.includes(role)) return fail('bad-role');
    let parts;
    try { parts = input.parts; } catch { return fail('bad-input'); }
    if (!Array.isArray(parts)) return fail('bad-input');
    let length;
    try { length = parts.length; } catch { return fail('bad-input'); }
    if (length === 0) return fail('empty');
    const blocks = [];
    for (let i = 0; i < length; i += 1) {
      let part;
      try { part = parts[i]; } catch { return fail('bad-part'); }
      if (!isPlain(part)) return fail('bad-part');
      let kind;
      try { kind = part.kind; } catch { return fail('bad-part'); }
      if (!BLOCK_KINDS.includes(kind)) return fail('bad-part');
      try {
        if (kind === 'text') {
          const text = part.text;
          if (!nonEmptyString(text)) return fail('bad-part');
          blocks.push({ type: 'text', text });
        } else if (kind === 'image') {
          // 检查顺序按卡：ref → description → role。
          const ref = part.ref;
          if (!nonEmptyString(ref)) return fail('bad-part');
          const description = part.description;
          if (!nonEmptyString(description)) return fail('no-standin');
          if (role !== IMAGE_ROLE) return fail('image-not-user');
          blocks.push({ type: 'image', ref, description, perceivedAs: PERCEIVED_AS_IMAGE });
        } else {
          const ref = part.ref;
          if (!nonEmptyString(ref)) return fail('bad-part');
          const description = part.description;
          if (!nonEmptyString(description)) return fail('no-standin');
          blocks.push({ type: kind, ref, description });
        }
      } catch { return fail('bad-part'); }
    }
    return { ok: true, role, blocks };
  } catch { return fail('bad-input'); }
}
