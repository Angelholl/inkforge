# Card-L4-A 门拆两类：契约参数绑定（机制留代码）

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l3-supply-l4-loop.md 之「Card-L4-A」节（逐字同源，冲突以计划为准；执行期修订 R3 见计划尾）。

## 根因

蓝图 §④（refactor-blueprint-2026-12-02.md:62）「门拆两类：机制留代码、参数从契约绑定」——现行 l0/metrics/shrinkGuard 门参数为硬编码字面量，风格漂移误报率无法随契约风格分档（慢热/快节奏档共用 0.4 硬带）。本卡落派生四项的契约绑定面；**独立红线四项（replayRatio/tailReplayRatio/plagiarismMinChars/echoNgramLen）结构性禁消费**（defaults.ts notation），scoreThreshold/minGain/maxRounds 不入绑定面=人裁决维持。

## 改动文件

- 修改 `apps/server/src/config.ts`（双 flag L4_GATEBIND/_SHADOW）
- 新增 `apps/server/src/contract/bind.ts`（BoundGateParams 四键/GateBindOutcome 四态/resolveBoundGateParams）
- 修改 `apps/server/src/quality/l0.ts`（input.bound 三处参数化；独立红线四字面量零触碰）
- 修改 `apps/server/src/style/metrics.ts`（driftOverBandItems 第三可选参 band=0.4）
- 修改 `apps/server/src/pipeline/chapter.ts`（gateBind 分支+shrinkGuardFloor 参数化+bound 透传）
- 修改 `packages/shared/src/domain.ts`（notice 两 code：gate_params_skipped/gate_params_shadow）
- 修改 `apps/server/test/contract/defaults-pin.test.ts`（唯一既有断言改动文件：锚形态联动）
- 新增 `apps/server/test/contract/bind.test.ts`（5 it）
- 修改 `apps/server/test/quality/l0.test.ts`（追加 2 it）、`apps/server/test/style/style.test.ts`（追加 1 it）

gate.ts 与 polish.ts **零触碰**（git diff 空为准入证明）。

## 改法

按计划 Task-A1→A5 钉值逐字实现。红线钉值：
- BoundGateParams 键集恰四（styleDriftBand/lengthBand/wordDensityPerKilo/shrinkGuardFloor）；bind.ts 内 grep 四红线键名必须=0（结构杜绝锚）
- 主 on 键缺/非有限正数 → skipped('contract_body_corrupt') 禁默认值替代；零 catch（grep "catch" bind.ts = 0）
- off 回落形态：`input.bound?.lengthBand ?? 0.2`、`?? 6`、`?? 0.85`、默认参 band=0.4——off 时输出逐字节同现行（density 文案 `6.0`、shrinkGuardFix 文案 `85%`）
- 独立红线四锚（`ratio < 0.35`/`tailRatio < 0.20`/`minLen = 15`/`ngrams(draft, 20)`）字面零触碰，defaults-pin 四锚不联动
- defaults-pin 联动八断言照计划 Task-A4 逐字（含头部注释补一行）
- 行为零变化宪法：两 flag 缺省 off；既有用例除 defaults-pin 联动与三卡追加外零改动零删除

## 先红后绿回归测试

新功能开发走红绿：bind.test/l0 2 it/style 1 it 先落证红（bind.ts 不存在）→ 实现转绿；「独立红线恒赢」it（计划用例 7）与 defaults-pin 八锚即反共源回归锚。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/contract/bind.test.ts test/quality/l0.test.ts test/style/style.test.ts test/contract/defaults-pin.test.ts` 全绿（≥9 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 1001（基线 994 只增不减）；`git diff --stat` 既有测试仅 defaults-pin 联动+两文件追加
5. `pnpm deadcode`：knip oxc-parser 环境崩溃已知挂账（基线同崩），记录输出即视为通过，勿改环境
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L4_GATEBIND_SHADOW=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run → 无差分时零 gate_params 事件；全 flag off 重启零 notice（端口被占换空闲口）

## 约束

- 执行者只 commit 不 push；卡外问题停报勿越界
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 写集外红测=车道噪声，先 git log 核对停报
