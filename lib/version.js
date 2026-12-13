// lib/version.js —— 版本常量（卡 core-050 版本化框架）
//
// 两个版本分开管，别混：
//   EVENT_SCHEMA_VERSION：事件格式版本。每条事件带 `v` 字段；读端见到没有 `v` 的
//     按 v1 语义读并计入 legacy（store.js 的 readEvents；不补写历史、不改写旧事件）。
//   DERIVE_VERSION：派生器版本。deriveSelf 的产出带 `deriveVersion`；
//     改派生算法（改排序 / 加字段 / 改语义）时升它，派生结果才能追溯「哪一版算的」（回退靠版本切换/git，不是代码内选旧算法）。
//
// 升版规则（别「只升数字不改读法」）：
//   - 加可选字段：不升（老事件缺该字段当默认值，语义不变）；
//   - 改字段语义 / 删字段 / 字段必填化：升 EVENT_SCHEMA_VERSION，并写读兼容/迁移；
//   - 改派生算法：升 DERIVE_VERSION（派生结果版本化，旧版可回退）。
export const EVENT_SCHEMA_VERSION = 1;
export const DERIVE_VERSION = 1;
