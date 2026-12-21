# 🐦 dsh-perch —— 给 DSH 装一只从事件流长出来的她

<p align="center">
  <img src="https://img.shields.io/github/stars/bychance6600/dsh-perch?style=flat" alt="GitHub stars" />
  <img src="https://img.shields.io/npm/v/dsh-perch" alt="npm version" />
  <img src="https://img.shields.io/badge/release-v1.0.0--rc.1-6a5acd" alt="release candidate" />
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" />
</p>

[English](README.en.md) · **简体中文（默认）**

## 🌌 Hero

**她不是助手，也不是角色扮演。** 她的经历写进只追加事件账本，记忆、关系和星图由事件重放得到。换模型不等于换掉她。

<p align="center">
  <img src="docs/promo/screenshots/hero-home.webp" width="100%" alt="合成数据下的 Perch 首页面板" />
</p>

> 截图来自 `cb77c7b3` 的已实现 UI。画面是首次使用空状态，日期、计数和事件均为合成数据。

## 🧭 定位

| 你得到什么 | 这一版怎么做 |
| --- | --- |
| 只追加事实源 | `events.jsonl` 只追加，派生状态可以从事件重建 |
| 记忆与关系 | 带出处的派生记录、关系线索和可授权读取的图谱 |
| 一套工作台 | 首页、今天、记忆图谱、星图、设置都在 DSH 面板里 |
| 可审的边界 | 入站先归一化，写入受 trust × zone 约束，读取按 audience / grants 过滤 |

人格不设配置菜单。没有「你是一个温柔的…」可以填，也没有性格滑条、好感度数字或人设输入框。对话里的话先是她听到的内容，要成为判断必须留下出处。

## 🖼 图与说明

<p align="center">
  <img src="docs/promo/screenshots/hero-sky.webp" width="100%" alt="合成数据下的星图视图" />
</p>

**主视觉** 展示已实装的首页与星图入口。星图中的 3,680 条事件、16 个人物和 18 个实体是匿名合成数据，只用于说明版式。

![事件到派生记忆的流程图](docs/promo/diagrams/growth.svg)

**她怎么长** 事件先写入只追加账本，再由确定性重放派生记忆、关系线索和星图。图中内容是结构示意，不是任何人的账本。

![九层与权限边界](docs/promo/diagrams/boundaries.svg)

**九层与权限边界** 只展开和本页相关的主链路。未授权内容在读取前过滤，不可信文本不能直接写入人格或规则区。

## ⚡ 快速开始

1. 准备 DSH `>=0.2.0-rc.1` 和 Node `>=22`。
2. 在 DSH 的 profile 中安装 `dsh-perch`，重启宿主。
3. 打开 Perch 面板，从“今天”开始。数据目录由宿主和插件按默认规则创建。

```bash
npm install dsh-perch
```

默认形态是纯 DSH 会话。QQ、B 站、抖音、视频或语音属于可选集成，是否可用取决于宿主与本机运行时资产。零依赖字段保持为空对象。

测试基线（本机 Windows 实测）：`node --test` 3875 条 / 3872 过 / 1 环境红（旧 qq-channel 的符号链接 EPERM，Linux CI 无此红）/ 2 skip（无 ffmpeg 环境另有 4 条跳过）；`node tools/test-rewrite.mjs` 2036 条 / 2035 过 / 0 红 / 1 skip。

## 🏗 架构与权限

```mermaid
flowchart LR
  A[事件 / 渠道 / 工具] --> B[入站归一化]
  B --> C[权限与写闸]
  C --> D[events.jsonl 只追加]
  D --> E[确定性重放]
  E --> F[记忆 / 关系 / 星图]
  F --> G[按授权只读展示]
```

![架构与权限边界](docs/promo/diagrams/boundaries.svg)

账本是证据层，记忆是重放结果。出站文本还会经过出口检查，秘密不会随输出发出。她不能通过工具修改自己的规则或读取不属于当前授权范围的内容。

## 🤝 多模型协作

![多模型协作与验收](docs/promo/diagrams/collaboration.svg)

这组素材记录本次推广包的真实协作分工。Codex / astra 6.3 负责 UI、视觉和文案，图纸主负责会话定契约、验收和合并，S4 使用 gpt-6.3-astra 与 gemini-4-neon 双模型独立出票。迁移器在两本匿名副本上演练，五类 gate 均通过且互不抵销。协作流程不代表宿主现在支持更多模型，也不把未完成的能力写成已可用。其中的「迁移五类 gate」只用于迁移器校准（两本匿名副本），不是每次 UI 改动的合并门禁；常规改动走 gate + S4 双模型审查。

## 🔁 迁移与升级

![可选升级迁移路线](docs/promo/diagrams/migration.svg)

迁移是可选升级路线，不是默认安装步骤。流程从只读副本开始，先做覆盖、语义哈希、出处、检索和连续性五类 gate。gate 不过不写候选账本，新账只有 `verified` 且自检通过才放行写入。有新增事件后只能前滚，不能把新事件覆盖掉。

正式数据迁移前请先阅读 [`docs/迁移指南.md`](docs/迁移指南.md) 和 [`docs/迁移-切换手册-实例级状态机.md`](docs/迁移-切换手册-实例级状态机.md)。本包不含任何真实用户数据。

## 🚧 已知边界

- `1.0.0-rc.1` 仍是候选版。重置她和完全删除候选版暂未开放。
- ASR 当前只有准备、取消和状态展示。宿主暂无卸载接口，也暂无声纹安装接口。
- 语音、视频、外部渠道和宿主能力需要本机条件，缺失时会降级或显示状态，不会假装已完成。
- 测试基线保留 1 条 Windows 符号链接环境红。此分支没有新增失败，不把结果写成“全绿”。
- 星图和图谱展示受授权、配额与宿主能力影响。推广图里的数量全部是合成示意。

## 📦 推广素材与交互稿

- [交互 HTML 源稿](docs/promo/interactive-demo.html) 可在本地打开，顶部可切换“首页”和“星图”。
- [长文](docs/promo/promo-long.md) 适合发布说明或产品文章。
- [短文](docs/promo/promo-short.md) 适合动态、论坛和 changelog 摘要。
- [社交卡片](docs/promo/social-card.svg) 适合仓库预览和分享。
- [图纸与 SVG](docs/promo/diagrams/) 均由 archify 生成，交互页和静态图使用同一组事实。

## 📚 文档

深入说明在 [`docs/使用指南.md`](docs/使用指南.md)、[`docs/INDEX.md`](docs/INDEX.md) 和 [`docs/迁移指南.md`](docs/迁移指南.md)。提交前请阅读 [`AGENTS.md`](AGENTS.md)。

## 📄 License

MIT。请在分发时保留许可证与版权声明。
