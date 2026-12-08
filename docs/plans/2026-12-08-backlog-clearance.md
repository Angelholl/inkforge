# backlog 清理批实现计划（v0.3.0 发版后首批）

**目标：** 清掉 v0.3.0 发版 backlog 中六项可执行条目——三项重构（JC#1/#2/#3）+ 一项数据一致性修复（JC#6）+ 批 2 遗留两卡（HR-1/HR-2），本轮全做。
**架构：** 零行为破坏重构 ×3 + 数据一致性修复 ×1 + 卸载器/安全清理实施 ×2。全部只 commit 不 push；批收口统一呈报推决。
**规格：** docs/release/0.3.0-release.md backlog 节（:52-65）+ DEC-2026-1207-03②③（docs/decision-log.md:1438 起）+ DEC-2026-1205-01④（OPEN-7 追认）。调研真值：docs/design/research-{backlog-refactor-anchors,jc6-book-delete-bindings,hr1-hr2-anchors}-1208.md。

## 全局约束

- **owner 令（2026-12-08）**：「321顺序本轮全部做」——线3（JC#2→JC#1→JC#3 串行）→ 线2（JC#6）→ 线1（HR-1∥HR-2，文件集互斥）。
- 测试基线只增不减：server **1293**(133 文件) / web **305**(31) / shared **37**(5)。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- 执行者只 commit 不 push；卡面自足；超卡即停报；`git add -A` 禁止。
- 指针令：>4KB 文件读取/改动查看用 pointer_tools.py（pointerize/read_pointer/read_diff_only），禁整读。
- 提交规范：Conventional 前缀+中文描述，正文 verify: 验证结果 + Refs: 决策/backlog ID。
- JC#3 属核心路由重构卡型——串行执行（禁并行卡型纪律）。
- 子代理通道本会话不稳（ECONNREFUSED ×3）：派卡失败即主审兜底亲执。

## 任务清单（六卡，卡面在 docs/design/）

| # | 卡面 | 线 | 文件集 | 验证 |
|---|---|---|---|---|
| 1 | card-jc2-presets-shared-1208.md | 3 | shared llm-presets.ts(新)+index.ts / server llm/presets.ts / web ProfilesPanel.tsx / shared test(新) | shared+server+web 全量 |
| 2 | card-jc1-contract-body-1208.md | 3 | contract/body.ts(新) / guidance/library.ts / contract/bind.ts / context/compact.ts / test(新特征化) | server 定向+全量 |
| 3 | card-jc3-llmguard-handler-1208.md | 3 | app.ts / http/routes.ts / test/http 特征化 | server 定向+全量（错误形态硬门） |
| 4 | card-jc6-book-delete-shared-binding-1208.md | 2 | db/repositories/books.ts / test/http/books-delete.test.ts | 定向红→绿+全量 |
| 5 | card-hr1-nsis-redirect-prompt-1208.md | 1 | nsis/inkforge-installer.nsi | makensis 编译验证 |
| 6 | card-hr2-erase-legacy-appdata-1208.md | 1 | llm/legacy-key-erase.ts / index.ts / test | 定向红→绿+全量 |

## 关键裁量（主模型亲持，留痕）

- **JC#1**：重复点确证三处（backlog「四处」笔误）；只共享取数链，flag 逻辑/控制流/outcome 分类学留各 resolver；library/compact 无直接单测→特征化测试先行。
- **JC#3**：setErrorHandler 迁移+Fastify v5 默认形态**实证复刻**（先探针后写，禁凭记忆）；复刻不可靠即停报→降级方案=保留 llmGuard 按「评估不采纳」收口（主审裁，执行者不得自裁）。
- **JC#6**：Option B 条件化清理（仅无他书引用才删）——保 DEC-2026-1205-01④ OPEN-7 追认的孤儿清理本意（孤儿=无人再引用），修共享悬空；不采彻底移除（翻追认案）。
- **HR-1**：仅「生效」指针提示（存在+trim 非空+绝对路径，镜像 main.rs 严档语义）；RMDir /r 必在显式 IDYES+防御守卫（target≠$INSTDIR 且非其祖先）之后。
- **HR-2**：扩域擦除沿同一三门调用（门过才擦）；legacy 目录==当前根（回退场景）按路径相等跳过防双重擦除；worker 不擦纪律不变。

## 批收口

全量验证链亲跑（基线只增不减核对）→ code-review（≥3 文件/≥100 行触发，双轴）→ 推决 AskUserQuestion 呈报（push/发版/验收放行归 owner）。