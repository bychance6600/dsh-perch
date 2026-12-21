/**
 * core-226 · 时间注入节（纯函数、永不抛、不读墙钟——now 由调用方注入）。
 * formatTimeLine({ now, timeZone }) → `现在是 2026-12-18 12:46（周五，Asia/Shanghai）`；
 * now 非法 / 时区非法 / 引擎给不出 → null（调用方不注册节，不崩）。
 * 时间只是环境信息：不写账本、不是经历、不参与派生。
 */

function localTimeZone() {
  try {
    const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === 'string' && tz !== '' ? tz : 'Asia/Shanghai';
  } catch { return 'Asia/Shanghai'; }
}

/** 各分量为 2 位数字串（年 4 位）；任一取不出 → null。 */
function partsOf(d, timeZone) {
  try {
    const f = new Intl.DateTimeFormat('zh-CN', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
    });
    const p = f.formatToParts(d);
    const get = (type) => { const x = p.find((q) => q.type === type); return x && typeof x.value === 'string' ? x.value : null; };
    const year = get('year'); let hour = get('hour');
    if (year === null || hour === null) return null;
    if (hour === '24') hour = '00'; // 部分引擎午夜输出 24:xx
    const month = get('month'), day = get('day'), minute = get('minute');
    if (month === null || day === null || minute === null) return null;
    return { year, month, day, hour, minute, weekday: get('weekday') };
  } catch { return null; }
}

export function formatTimeLine(options) {
  try {
    if (options === undefined) options = {};
    if (options === null || typeof options !== 'object') return null;
    const { now, timeZone } = options;
    let d;
    if (now instanceof Date) d = new Date(now.getTime());
    else if (typeof now === 'number' && Number.isFinite(now)) d = new Date(now);
    else if (now === undefined || now === null) d = new Date();
    else return null;
    if (Number.isNaN(d.getTime())) return null;
    const tz = typeof timeZone === 'string' && timeZone !== '' ? timeZone : localTimeZone();
    const p = partsOf(d, tz);
    if (p === null) return null;
    const weekday = typeof p.weekday === 'string' && p.weekday !== '' ? p.weekday : null;
    if (weekday === null) return null;
    return `现在是 ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}（${weekday}，${tz}）`;
  } catch { return null; }
}

export { localTimeZone };
