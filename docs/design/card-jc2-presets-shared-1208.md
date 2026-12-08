# 卡：JC#2 PRESETS 表迁 @inkforge/shared（backlog 清理批/线3-卡1）

**以下命令均在项目根目录执行。**

**指针令：** 执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。

**硬规：** 只 commit 不 push；`git add -A` 禁止（精确文件清单）；卡外问题即停待裁决；测试基线只增不减（server 1293/web 305/shared 37）；commit 正文含 verify: 验证结果 + Refs: backlog JC#2。

## 根因

PRESETS 表两处镜像：server `apps/server/src/llm/presets.ts` `PROVIDER_PRESETS`（7 条，:26-34）与 web `apps/web/src/components/ProfilesPanel.tsx:19-27` `const PRESETS`——当前逐字段零差异（含顺序，调研确证），但同步负担真实（:18 注释自认「改动须双侧同步」）。backlog JC#2 要求迁 @inkforge/shared 承载。shared 为 workspace 源码直用（exports=`./src/index.ts`，无构建步骤），迁移即生效。

## 改动文件

1. `packages/shared/src/llm-presets.ts`（**新建**）：迁入 `LlmProtocol`、`ProfileCapabilityOverride`、`ProviderPreset` 类型 + `PROVIDER_PRESETS` 表 + `getPreset()`——自 server presets.ts **逐字搬运，值零改动**（7 条顺序：strata, lm-studio, custom, deepseek, ollama, siliconflow, openai-compatible）。
2. `packages/shared/src/index.ts`：追加 `export * from './llm-presets';`。
3. `apps/server/src/llm/presets.ts`：改为 re-export 层（**保留模块路径**，消费端 resolve.ts/probe.ts/providers-file.ts/discover.ts 零改动）：
   ```ts
   export { PROVIDER_PRESETS, getPreset } from '@inkforge/shared';
   export type { LlmProtocol, ProfileCapabilityOverride, ProviderPreset } from '@inkforge/shared';
   ```
4. `apps/web/src/components/ProfilesPanel.tsx`：删除本地 PRESETS 定义（:19-27）与 :18 同步负担注释，改 `import { PROVIDER_PRESETS } from '@inkforge/shared';` + **本地别名 `const PRESETS = PROVIDER_PRESETS;`**（消费点 :235/:448-455/:458 零改动——别名法钉死，最小 diff）。
5. `packages/shared/test/llm-presets.test.ts`（**新建**）：钉 7 条 id 与顺序 + 每条字段完整（id/label/protocol/defaultBaseUrl/defaultModel/defaultContextWindow/defaultMaxOutput）+ `getPreset` 已知 id 返回对应条 + 未命中回落 custom。

## 改法

值/顺序/字段逐字搬运（调研确证零差异：docs/design/research-backlog-refactor-anchors-1208.md §JC#2）。server 侧保留 presets.ts 模块路径作 re-export（消费端零改动=最小风险面）；web 侧别名法保消费点零改动。

## 先红后绿回归测试

纯搬移重构，无红阶段——回归网=既有测试迁移前后全绿：shared 新测试（37→40+ 只增）；server 全量（preset 消费点 profiles.test 等覆盖）；web 全量（ProfilesPanel 相关用例，305 只增不减）。新测试先写先跑绿（钉表形状），再迁移，迁移后仍全绿。

## 验收命令

```bash
pnpm --filter @inkforge/shared test
pnpm --filter @inkforge/server test
pnpm --filter @inkforge/web test
pnpm typecheck
pnpm lint
grep -n "PROVIDER_PRESETS" apps/server/src/llm/presets.ts          # 应为 re-export 形态
grep -n "const PRESETS" apps/web/src/components/ProfilesPanel.tsx  # 应为别名（=PROVIDER_PRESETS）
grep -rn "LlmProfile" packages/shared                               # 应零命中（LlmProfile 不迁）
```

## 约束

- 零行为改变：值/顺序/字段逐字；不改 getPreset 回落语义。
- 不动 `LlmProfile`（apps/server/src/llm/providers-file.ts:12，依赖 dpapi/zod，不迁）。
- 不动 SelectionRewrite.tsx 的 SELECTION_PRESETS（改写预设，另一域）。
- ProfilesPanel 系 GUI 组件——commit 信息注明「GUI 未验证」（组件级测试网在，真实端点延 owner 实测）。
- 只 commit 不 push。