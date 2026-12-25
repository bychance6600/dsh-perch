# 成长闭环 A —— 账本迁移说明（v1 → v2）

> 对应规格 spec-growth-loop@2 的 A6；任务 T-103。本文只说明账本格式版本升级与旧账兼容，不描述业务语义（业务见 CHANGELOG 未发布条目与规格）。

## 1. 版本变化

- src/event.js 的 LEDGER_FORMAT_VERSION 从 1 升到 2。
- EVENT_FIELDS 新增两个可选（可缺席）字段：evidence_refs（字符串数组）与 counterevidence_refs（字符串数组），登记在 taint_refs 之后。
- 结构指纹 SCHEMA_FINGERPRINT 同步更新为新值（f7691004eff4b1b402204f1c625cf18893db7f7db22a63e4348da1f1857f77de），测试 event.test.mjs 的 EXPECTED_FINGERPRINTS 已登记 v2。事件类型表未增删，TYPES_FINGERPRINT 不变。

## 2. 新字段语义

- evidence_refs：支持这条 judgment 的账本事件 id 列表（可选，缺省不写/空）。
- counterevidence_refs：反证这条 judgment 的账本事件 id 列表（可选，缺省不写/空）。
- 二者都只在 kind=judgment、source=her 时写；去重后每表上限 20；同一个 id 不能同时出现在两个列表；每个 id 必须可见、未删除、非 derived、非 diary，否则写入拒绝（bad-refs）。
- uncertainty 不是新字段，仍以 uncertainty:<值> 标签落盘，进入同一个读取/复审路径。
- 判断修订不新增顶层 verdict 字段：kind=revise 的 verdict（confirmed / refined / refuted）继续以标签落盘，旧 revision / judgment-revised 按无 verdict 的旧式修订读取。

## 3. 旧账如何读（为什么不用迁移）

- 账本文件是 JSONL、每行一条事件，没有文件头版本字段；LEDGER_FORMAT_VERSION 只用于结构指纹守护，不写进账本、不参与读取。
- 新字段是可缺席的：旧 v1 事件没有 evidence_refs / counterevidence_refs 时照常合法，读取/派生/检索按空数组处理。
- 旧事件类型 revision / judgment-revised 继续可读，读成 verdict 为 null（旧式修订），不伪造确认/修正/推翻。
- 因此无破坏性迁移：旧账原样读，不重写旧行、不回填历史证据/verdict、不新增迁移写入脚本。新写事件自动带新字段（makeEvent 缺省补空数组）。

## 4. 验证方式

在 D:/perch/dsh-perch 下运行（用 DSH 自带 Node）：

    node tools/test-rewrite.mjs
    node --test
    node tools/release-check.mjs --strict --run-tests

全部通过即验证；结构指纹防线（event.test.mjs）保证改了字段却没升版/登记指纹会红。旧账兼容由 checkFormatVersion(1) 通过、可缺席字段测试、以及 revision / judgment-revised 读成 verdict 为 null 的轨迹测试覆盖。

## 5. 回退方式

- 代码回退：本阶段改动集中在 src/event.js、src/capture.js、src/toolnotes.js、src/growth.js、src/growthloop.js、src/l2wirepresent.js、src/tooldefs.js 与对应测试，按 Git 回退这些文件即可回到 v1 行为。
- 数据回退：账本没有改写过任何旧行，回退代码后旧账仍可读；新写出的 evidence_refs / counterevidence_refs 字段在旧代码下会被当作未知字段拒写，但已写的事件作为旧账读取时按空处理（不破坏）。
