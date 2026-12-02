# 卡：蓝图扩展围栏放宽+伪扩展率探针（A+探针，DEC-2026-1130-03）

## 根因

「基于已有草稿扩展」输出逐拍复述用户原文。本卡管 prompt 层与可观测层：renderSeedBrief 围栏指令「新增节拍仅限衔接」（apps/server/src/http/routes.ts:460）制度性禁止剧情增量（DEC-2026-1128-01 反幻觉修复的收窄式修订，保真红线保留），放宽为允许推进拍并明示禁改写复述；另加确定性探针——产出与 seed 近重复占比过高时推 UI 可见 warning。

## 改动文件（仅这两个）

- `apps/server/src/http/routes.ts` — :460 措辞替换 + suggestBlueprintCore 内探针插入
- `apps/server/test/http/blueprint-suggest.test.ts` — 新增用例

## 改法（钉死）

**A：:460 整行替换为：**

```
'扩写须逐条覆盖用户场景要点（每条至少被一条输出节拍覆盖），可在其基础上补充推进拍（冲突升级/因果衔接）；禁止输出仅为输入的逐拍改写复述；禁写话题一律不得写入。',
```

仅 seedBrief 分支受影响（renderSeedBrief 只在 body.seedText 在场时被调用，:478-483），无 seed 路径零扰动。先 grep 全测试目录确认现有用例无对 :459-460 旧文案的逐字断言；如有命中即停报，不得私改期望值。

**探针：在 :677 `mergeSeedIntoBlueprint` 调用之后、:679 gateText 组装之前插入。**
判定规则（模块内私有实现，与并行卡 card-blueprint-dedup-merge.md 同式但各自副本，不建共享文件）：

```
normalize(s) = s.replace(/[\s，。；、！？：""''（）,.:;!?()[\]【】—…·「」『』<>《》]/g, '')
nearDup(a,b) = lcs >= 8，或（Math.min(lenA,lenB) >= 8 且 lcs / Math.min(lenA,lenB) >= 0.6），lcs = longestCommonSubstringLength(normalize(a), normalize(b))   // import 已导出的 quality/blueprintGate.ts:48
```

触发：seedBrief 在场时，合并后 beats 中 nearDup 命中任一 parsed seed beat（即 :481 的 seed.beats）的条数 / beats 总数 > 0.7 → `warnings.push('本轮产出与草稿近重复占比超 70%，扩展增量偏低')`；beats 为空跳过防除零。文案逐字钉死，走既有 warnings 降级通道（非阻断、不落库），无新协议字段。

## 先红后绿回归测试（新增三条）

1. **探针触发**：mock planner 返回全改写稿——seed beats=['清晨厨房她借招待客人的话追问昨夜客房动静']，model beats=['清晨厨房她借招待客人的话追问昨晚的客房声响'] → payload.warnings 含上述文案。
2. **真新增不触发**：seed 同上，model beats=['次日三人餐桌寒暄阿泰宣布离开']（无≥8连续段）→ warnings 不含该文案。
3. **无 seed 红线**：不带 seedText 请求 → 永不出现该 warning（mock planner 返回任意合规稿）。

mock plannerProvider 注入缝沿用本测试文件既有 harness 写法，勿自造新机制。先跑定向确认①红后实现转绿；既有 seed 路径用例若因 :460 文案变更翻红即停报。

## 验收命令（以下命令均在项目根目录执行）

- `pnpm -C apps/server test test/http/blueprint-suggest.test.ts` → 全绿
- `pnpm typecheck && pnpm lint` → 本卡文件零报错

## 约束

执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。只 commit 不 push；git add 仅限卡面两文件；提交信息 Conventional 前缀+中文描述，正文 verify: 行写验证结果、Refs: DEC-2026-1130-03；永不 --no-verify、永不 git add -A；卡外问题即停待裁决。

## v2 增补（主审裁定，2026-11-30：v1 停报项已核实并纳入本卡）

v1 执行者 grep 命中确认：apps/server/test/http/blueprint-suggest.test.ts:325 现有用例对旧围栏文案有逐字断言（token 列表含 '覆盖用户场景要点','可合并相近场景','新增节拍仅限衔接'）。主审裁定纳入卡面，按下列执行，不再停报：

1. **先红**：把 :325 token 列表中 `'可合并相近场景'`、`'新增节拍仅限衔接'` 两项替换为 `'补充推进拍'`、`'禁止输出仅为输入的逐拍改写复述'`（`'覆盖用户场景要点'` 在新措辞中仍存活，保留不动）。跑定向测试确认该用例红。
2. 再按本卡「改法」A 段替换 :460 措辞 → 该用例转绿。
3. 探针三测（先红后绿）与本卡正文一致；注意 B′ 已落地（c853f04，blueprint-merge.ts 近重复丢弃含 trim 全等短路）——测试①夹具下合并后只剩 seed 拍、占比 1/1>0.7 → warning 须触发，此即探针与 B′ 的联动语义，勿因「model 拍被丢」而误调期望值。
4. 卡面两文件范围不变（routes.ts + blueprint-suggest.test.ts）。
