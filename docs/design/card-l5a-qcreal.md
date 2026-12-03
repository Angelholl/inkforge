# Card-L5-A 审校实时查询接线 + 供给降级链调用方义务

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l5-l6-plan.md 之「Card-L5-A」节（逐字同源，冲突以计划为准；R6 修订已归档计划尾）。decisions 归档：DEC-2026-1203-09。

## 根因

蓝图 §⑤（refactor-blueprint-2026-12-02.md:60/:65）「审校/分诊走实时查询」——⑤层主面=ContextService 消费接线：qc 输入锚从顶部预载改为按需实时查询，供给失败走降级链（缓存→摘要→人工补料），manual 级禁跳锚硬写。同源取数（D-1）：on 且零降级时 qc prompt 与 off 逐字节一致——切流与漂移解耦，灰度归因纯净。

## 改动文件

- 修改 `apps/server/src/config.ts`（双 flag L5_QCREAL/_SHADOW）
- 新增 `apps/server/src/pipeline/qcsupply.ts`（PipelineSupplyGuard 调用方实例，签名照计划 D-3 逐字）
- 修改 `apps/server/src/pipeline/chapter.ts`（qc 输入两键分流+supply_manual notice+qcSupplyShadow 影读数）
- 修改 `packages/shared/src/domain.ts`（notice code 追加 'supply_manual'）
- 新增 `apps/server/test/pipeline/qcsupply.test.ts`（5 it）
- 新增 `apps/server/test/pipeline/qcreal.test.ts`（4 it）
- 修改 `apps/server/test/config.test.ts`（仅追加）

`context/service.ts` 与 `pipeline/rewrite.ts` **零触碰**（git diff 空=准入证明）。

## 改法

按计划 Task-A1→A5 钉值逐字实现。关键钉值：
- fetch 降级机器：成功→record(true)+lastGood 缓存；失败→record(false)+escalate；cache 级回 lastGood；digest 级对 continuity/blueprint 无源直跳（while 循环至 manual）；manual→anchor undefined+manualPending，notice+consumeManual 消账；catch 恰 1 处（fetch 本体）
- chapter.ts 分流条件主 only（`config.l5QcReal`）——影单开只 fetch+读数键不改输入源；manual notice 两 kind 独立
- qcSupplyShadow 影读数落 qc finishStep outputJson（off 零键）
- 行为零变化宪法：两 flag 缺省 off；off 路径 qc user/快照/事件与合入前逐字节一致（qcreal.test it-2 零变更锚）；「on 零降级与 off 逐字节一致」（it-1）=D-1 同源承诺锚——**该断言红=设计前提破线停报，非执行者 bug 简单修复**（critic 条件）

## 先红后绿回归测试

先落 qcsupply.test/qcreal.test 证红（模块不存在）→ 实现转绿；it-1 同源逐字节+it-2 零变更即双回归锚。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿（先跑一次记基线，既有红停报）
2. 定向：`pnpm -C apps/server exec vitest run test/pipeline/qcsupply.test.ts test/pipeline/qcreal.test.ts test/config.test.ts` 全绿（≥11 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 1035（基线 1024 只增不减）；`git diff --stat` 既有测试仅 config.test 追加
5. `pnpm deadcode`：knip oxc-parser 环境崩溃已知挂账（基线同崩，记录即过；复跑成功则零新增告警）
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L5_QCREAL_SHADOW=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 一章 → qc 步 outputJson.qcSupplyShadow 在场；全 flag off 重启零键零 notice（端口被占换空闲口）

## 约束

- 执行者只 commit 不 push；卡外问题停报勿越界
- chapter.ts 为热文件（L3-B/L4-A/L4-B/L4-C 已改），落码前读现行态，行号漂移以字面锚（runL1Qc input 两键/blueprintText 调用）为准
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 写集外红测=车道噪声，先 git log 核对停报
