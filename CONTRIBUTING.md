# 一起做 dsh-perch

先读三份东西，再动手：

1. [`AGENTS.md`](AGENTS.md) —— 硬约束，最高优先级；它开头有当前实现与实测基线，下面十二条是底线。
2. [`docs/从哪来.md`](docs/从哪来.md) —— 这个项目是什么、为什么不那么做。
3. 你领的那张 issue —— 任务卡，边界和验收都在上面。

## 这个项目是什么

她是住在一个本地账本里的「她」，不是助手、不是角色扮演、不是宠物。数据在用户自己机器上（默认 `~/.dsh-perch`，可用环境变量 `DSH_PERCH_HOME` 改），账本是 `<数据目录>/ledger/events.jsonl`，一行一条、只追加。代码零依赖。

**铁律：不能加任何依赖**（`dependencies` / `devDependencies` / `peerDependencies` 必须一直是空的）。CI 第一件事和 `tools/release-check.mjs` 都会查这个。

## 现在仓库长什么样

- 运行时在 `src/`（约 190 个模块），插件入口是 `plugin/index.js`（服务端）与 `plugin/client.js`（客户端）；
- 测试在 `test/rewrite/*.test.mjs`（当前 330 个文件），只用 `node:test` + `node:assert`；
- `tools/` 放测试入口、发版检查与离线工具，不随 npm 包发布；
- 旧 0.6.x 的 `lib/`、顶层测试与旧文档口径已经作废，不要照旧文章或旧代码写。

## 怎么跑

需要 Node.js ≥ 22。项目零依赖，没有 install 步骤，也不需要 `pnpm`。

```bash
npm test                              # 默认测试入口：tools/test-rewrite.mjs 跑 test/rewrite 套件
node tools/test-rewrite.mjs           # 同上；CI 跑的就是 npm test
node --test                           # 全量发现口径（含 tools/test-rewrite.mjs 自身，所以多 1 条）
node --test test/rewrite/xxx.test.mjs # 只跑某个文件
node tools/release-check.mjs --strict --run-tests   # 发版前检查：零依赖、发布面、版本、CHANGELOG、README 数字
```

`package.json` 的 `scripts` 只有 `test` 一个，没有别的 npm script；其它检查直接跑 `tools/` 下的脚本。`npm test` 的额外参数会透传给 `node --test`（例如 `npm test -- --test-name-pattern=xxx`）。

### 当前基线（实测）

2026-12-31 / 2027-01-01 在 Windows 11 / Node 24 上实测：

- `npm test` / `node tools/test-rewrite.mjs`：**2675 条 / 2674 过 / 0 红 / 1 skip**；
- `node --test`（全量）：**2676 条 / 2675 过 / 0 红 / 1 skip**；比 rewrite 套件多出的 1 条，是 `node --test` 把 `tools/test-rewrite.mjs` 本身也当作一个测试文件跑了；
- `node tools/release-check.mjs --strict --run-tests`：PASS 17 / FAIL 0 / INFO 2；带上真实 pack dry-run 清单（`--pack-json` 或 `--pack-cmd`）时 PASS 27 / FAIL 0；
- 那 1 条 skip 是符号链接权限相关用例（Windows 上不创建符号链接）。**当前没有已知的环境红**——任何红都先当作是你改出来的来查，确认不是再在 PR 里说明。

改完测试后，把 `README.md` / `README.en.md` 里的测试数字同步到实测值（`release-check` 会比对两份 README 与全量实测）。

## 怎么领活

- 一次只领一张 issue，一张 issue 只做一件事。
- PR 尽量 ≤ 400 行；超了先拆。
- 下面这些模块是冲突高发区，也直接承载 `AGENTS.md` 的硬约束：同一时间只允许一个人改，动手前先在 issue 里说清：`src/rules.js`、`src/intake.js`、`src/outgate.js`、`src/writeguard.js`、`src/ledger.js`、`src/settingsschema.js`、`src/derive.js`、`src/identity.js`。
- 改完在 PR 里报四行：**改了什么 / 测试结果 / 没做什么 / 卡在哪**。

## 跟 AI 一起干活

给你的 AI 看这三样：`AGENTS.md`、本文件、issue 正文。可以直接把下面这段丢给它：

> 你在 dsh-perch 仓库干活。先读 AGENTS.md、CONTRIBUTING.md 和你领的 issue。规则：零依赖；一次只做一件；PR ≤ 400 行；不许顺手改 src/rules.js、src/intake.js、src/outgate.js、src/writeguard.js、src/ledger.js、src/settingsschema.js、src/derive.js、src/identity.js（除非 issue 明确写）；不许自己发版、不许改版本号、不许加依赖；不许读 ~/.dsh-perch 和 ~/.dsh；提交前必须跑 `npm test` 和 `node --test` 并贴出基线数字。

你的 AI **不要**做这些：自行发版 / 改版本号 / 改 `AGENTS.md` 的硬约束 / 碰她的真实数据 / 引入新依赖 / 把本地路径和密钥写进代码 / 为了变绿删断言或跳过测试。

## 提交与 PR

- 分支从 `main` 拉，PR 回 `main`；`main` 有分支保护，必须 CI 全绿 + 维护者批一次。CI 在 Linux（Node 22 / 24）和 Windows（Node 22）上跑 `npm test`。
- 提交信息一句话说「为什么」，不只说「改了什么」。
- PR 模板里的自查项要真勾，不确定就写说明。
- 改版本文档/README 时要同时更新中英文两份，测试数字以实测为准。
- **第一次贡献要在 PR 里确认已签署 [`CLA.md`](CLA.md)**（版权转让一页纸）——这是为了项目以后能商业化、能换许可证，不针对个人。

## 不许碰的东西

- 她的真实数据目录 `~/.dsh-perch` / `~/.dsh-perch-yunmei`，以及宿主目录 `~/.dsh`；测试一律用临时根。
- 私有库 `dsh-perch-plan`（内部设计文档）；公开仓只放使用与改代码需要的文档。
- GitHub secrets、npm 发布权、QQ 桥的登录信息与令牌。
- `AGENTS.md` 的硬约束、`LICENSE`、`package.json` 的发布字段（`version` / `files` / `exports` / `main`）——要改先提 issue 讨论。

## 谁说了算

这个项目是单一决策人制：方向、路线、版本号、发版、开源/闭源、商业化方式，由维护者定；贡献者有提案权，没有否决权。角色（模块维护、审阅）可以授予也可以收回；分歧写进 issue，别在聊天里吵。

## 遇到问题

- 卡住超过半天：在 issue 里写一句「卡在哪」，别自己憋着改。
- 发现安全问题（泄露隐私、越权读写、凭据进日志）：不要公开提 issue，直接私信维护者。
