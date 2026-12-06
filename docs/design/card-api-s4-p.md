# 卡 S4-P：内置 OpenAI 预设四行 + 跨协议 Q3 钉测 + web 镜像同步（S4 批次1）

> DEC-2026-1206-04 | S4 批次1（与 S4-R0/S4-D 并行，文件集互斥）| 设计源：docs/plans/2026-12-06-s4-openai.md「卡 S4-P」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：无（批次 1，与 R0/D 并行）。

**根因**：`apps/server/src/llm/presets.ts:26-30` PROVIDER_PRESETS 三行全 anthropic，owner 已拍板接入 DeepSeek/Ollama/SiliconFlow 等 OpenAI 协议端点（DEC-2026-1206-02 Q1），GUI 建档无预设可依；web `apps/web/src/components/ProfilesPanel.tsx:18-22` 是**镜像常量**（注释明示双侧同步），单改 server 侧 UI 不出新增预设。Q3 核验结论：`validateRuntimeUniqueness`（providers-file.ts:159-183）按 normalizeBaseUrl（:150-152）分组、protocol 无关，`mutateProvidersFile`（:197）与 `loadHotReload`（:136）两写路径均强制——**openai 预设写入自动继承 Q3，无需改校验代码，仅补跨协议钉测**。

**改动文件**
- Modify `apps/server/src/llm/presets.ts`（PROVIDER_PRESETS 追加四行，钉值见下表）
- Modify `apps/web/src/components/ProfilesPanel.tsx`（:18-22 镜像常量同步四行，逐值转录）
- Modify `apps/server/test/llm/presets.test.ts`（四行钉值断言）
- Modify `apps/server/test/llm/providers-file.test.ts`（跨协议 Q3 钉测）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`（新预设渲染与回填断言）

**预设钉值表**（数值为草拟默认 D1，验收以「存在性+protocol 正确+Q3 行为」为准，数值 owner 真机联测前可调，调值不另开卡）

| id | label | protocol | defaultBaseUrl | defaultModel | ctx | maxOutput |
|---|---|---|---|---|---|---|
| deepseek | DeepSeek | openai | `https://api.deepseek.com` | ''（空） | 65536 | 8192 |
| ollama | Ollama | openai | `http://127.0.0.1:11434/v1` | ''（空） | 8192 | 4096 |
| siliconflow | SiliconFlow | openai | `https://api.siliconflow.cn/v1` | ''（空） | 32768 | 8192 |
| openai-compatible | OpenAI 兼容 | openai | ''（空） | ''（空） | 200000 | 8192 |

钉值理由：DeepSeek 官方 base 即 `https://api.deepseek.com`（/chat/completions 直接可达）；Ollama OpenAI 兼容面在 `/v1`；ctx 缺省=保守预填（ollama 8192 落 draft8k 低配档=安全缺省，用户经 overrides 覆盖）；defaultModel 全空=经发现（/models）或手填，避免预设内置模型名过期。

**改法**
- presets.ts 四行（id/label/protocol/defaultBaseUrl/defaultModel/defaultContextWindow/defaultMaxOutput 按现有 ProviderPreset 接口 :16-24 字段名落值）；`getPreset` 回落逻辑（:33-35 未命中回落 custom）零改动；旧三行钉值零改动。
- ProfilesPanel.tsx 镜像四行（:18-22，只转录 server 钉值，零逻辑改动；注释「与 apps/server/src/llm/presets.ts 同步」保留；protocol select :435-443 已支持 openai 零改动）。
- Q3 钉测（providers-file.test.ts）：①profile A（anthropic，baseUrl `http://127.0.0.1:1234/v0`，model `m-a`）+ profile B（**openai**，同 baseUrl，model `m-b`）双双绑角色 → `mutateProvidersFile` 返回违规串（同 baseUrl 跨协议不同模型拦截）；②同 baseUrl 同 model 跨协议两 profile → 写入成功（Q3 只拦「不同模型」）；③baseUrl 尾斜杠差异（`http://x/v1` vs `http://x/v1/`）归一化后拦截。

**先红后绿回归测试**
1. `presets：PROVIDER_PRESETS 含 deepseek/ollama/siliconflow/openai-compatible 四行且 protocol='openai'、钉值逐项匹配`——现状红（行不存在）。
2. `presets：getPreset('不存在') 仍回落 custom`（既有用例保持绿）。
3. `providers-file：跨协议同 baseUrl 不同 model → mutate 返回违规串`——校验逻辑已就绪，本测是钉测非修 bug，预期直接绿（按钉测处理，写完即验证绿；若红=暴露既有 Q3 缺陷即停报待裁决）。
4. `providers-file：跨协议同 baseUrl 同 model → 写入成功、configVersion+1`。
5. `providers-file：尾斜杠归一化拦截`。
6. web `SettingsPage：预设下拉含四行；选 deepseek → baseUrl 回填 https://api.deepseek.com、protocol 回填 openai`。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/llm/presets.test.ts test/llm/providers-file.test.ts
pnpm --filter @inkforge/web exec vitest run src/pages/SettingsPage.test.tsx
pnpm --filter @inkforge/server typecheck
pnpm --filter @inkforge/web typecheck
pnpm lint
grep -n "\.keyRef" apps/server/src   # 约束15：直读点集合不超 5 处
```

**约束**：GUI 变更（预设下拉新增行）——提交前 web-gui-tester 黑盒验证（目验前先调 lessons），提交信息注明 GUI 已验证/未验证；预设钉值数值属草拟默认（D1），验收以「存在性+protocol+Q3」为准，数值 owner 真机联测前可调；旧三行钉值零改动；Q3 校验代码零改动（仅补钉测）。

**步骤**
- [ ] presets.test 用例 1 红 → presets.ts 四行 → 绿
- [ ] providers-file.test 用例 3/4/5（钉测，写完验证绿；红即停报）
- [ ] web 测试用例 6 红 → ProfilesPanel 镜像四行 → 绿
- [ ] 双端 typecheck + lint 绿；web-gui-tester 黑盒走查预设下拉
- [ ] commit（`feat(llm): 内置 OpenAI 兼容预设四行（DeepSeek/Ollama/SiliconFlow/通用）+ 跨协议 Q3 钉测 + web 镜像同步`）

**Interfaces**
- Produces：四行预设（S1-D UI 建档消费；presetId 仅作缺省来源，protocol 随 profile 落盘）
- Consumes：providers-file.ts `validateRuntimeUniqueness`/`mutateProvidersFile`（只测不改）