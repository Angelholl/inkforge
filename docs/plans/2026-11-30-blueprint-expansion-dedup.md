# 蓝图扩展防重复批 实现计划

**目标：** 「基于已有草稿扩展」不再逐拍复述上一轮内容——允许模型新增推进拍、服务端丢弃改写冗余、前端切断 AI→seed 回喂回路。
**架构：** 三层各一刀：A=prompt 围栏措辞放宽（仅 seed 分支）；B′=merge 端 model 侧近重复丢弃（seed 侧永不删，保真红线不动）；D-lite=前端保存用户原始草稿快照，扩展永远从快照出发。C（动态 BEATS 上限）经评议拍板暂缓，实测撞线再议。
**规格：** 本会话 owner 两项拍板（组合口径 A+B′+D-lite、探针进 UI 可见 warning）；决策日志由任务5落 DEC-2026-1130-03（对 DEC-2026-1128-01 的收窄式修订，非推翻）。

## 全局约束

- 保真红线：seed.beats 用户手写条目服务端确定性直保，任何相似度判定**只允许删 model 侧**；seed 内部不去重（两条近义拍都保留）。
- 改动仅作用 seed 在场路径（renderSeedBrief 仅在 body.seedText 非空时生成），无 seed 路径零扰动。
- 「新增节拍仅限衔接」的反幻觉初衷保留：放宽=「逐条覆盖用户要点的前提下允许补充推进拍」，不是自由发挥。
- 测试基线只增不减：server ≥788 / web ≥255 / shared ≥37（当前真值见记忆账本）。
- 执行卡 hy4/opencode（窗口至 12-02）；计划由主模型直写（11-30 分工令），验收主模型亲做。

## 共享判定规则（任务1/任务3 各自模块内实现，不新建跨卡文件）

```
normalize(s) = s.replace(/[\s，。；、！？：""''（）,.:;!?()[\]【】—…·「」『』<>《》]/g, '')   // 与 blueprintGate.ts:20 同式
nearDup(a,b): lcs = longestCommonSubstringLength(normalize(a), normalize(b))   // 复用已导出函数 blueprintGate.ts:48
  → true 当且仅当：lcs >= 8，或（Math.min(len) >= 8 且 lcs / Math.min(两串归一长度) >= 0.6）
```

## 任务1：B′ merge 近重复丢弃（纯函数，先红后绿）

**文件：** Modify `apps/server/src/http/blueprint-merge.ts`（:11 一处 + 模块内私有 normalize/nearDup）；Test `apps/server/test/http/blueprint-merge.test.ts`
**接口：** Consumes `longestCommonSubstringLength`（blueprintGate.ts 已导出，只 import 不改该文件）/ Produces `mergeSeedIntoBlueprint` 签名不变
**步骤：**

- [ ] 写失败测试①：seed 拍「清晨厨房中我借招待客人追问昨夜客房动静」+ model 改写拍「厨房里我借招待客人一词追问昨晚客房的声音」→ 合并结果不得含 model 那条（近重复丢弃）
- [ ] 写失败测试②：model 全新拍（与任何 seed 串 nearDup=false）仍追加；seed 内部两条近义拍均保留（红线断言）
- [ ] 写失败测试③短串护栏：seed「帮朋友」+ model 无关长拍 → 不得误删（ratio 分支被 min≥8 门槛挡住）
- [ ] 跑 `pnpm -C apps/server test test/http/blueprint-merge.test.ts` 确认①②红、原有用例绿
- [ ] 实现：:11 filter 条件从 trim 全等改为 nearDup；seed 侧置前逻辑与其余字段一字不动；注释补 DEC-2026-1130-03
- [ ] 定向测试全绿（含既有 5 用例回归）→ commit

## 任务2：A 围栏措辞放宽（仅 seedBrief 分支）

**文件：** Modify `apps/server/src/http/routes.ts:460`；Test `apps/server/test/http/blueprint-suggest.test.ts`
**接口：** Consumes 无 / Produces renderSeedBrief 输出文本变化（任务3 不依赖其内容）
**步骤：**

- [ ] grep 确认现有测试无对 :459-460 围栏文案的逐字断言；如有，同步改钉并在 commit 注明
- [ ] 写失败测试：seedText 在场时 system/user 装配文本须含「补充推进拍」与「禁止输出仅为输入的逐拍改写复述」两串（mock plannerProvider 捕获 assembled）
- [ ] 替换 :460 为：`'扩写须逐条覆盖用户场景要点（每条至少被一条输出节拍覆盖），可在其基础上补充推进拍（冲突升级/因果衔接）；禁止输出仅为输入的逐拍改写复述；禁写话题一律不得写入。'`
- [ ] 定向测试绿 + 无 seed 路径既有用例零扰动 → commit

## 任务3：伪扩展率探针（seed 在场 >70% 近重复 → UI 可见 warning）

**文件：** Modify `apps/server/src/http/routes.ts`（:677 mergeSeedIntoBlueprint 调用之后、gate warnings 之前插入）；Test `apps/server/test/http/blueprint-suggest.test.ts`
**接口：** Consumes `longestCommonSubstringLength` + 模块内 normalize/nearDup（与任务1 同式，各自私有副本）/ Produces warnings 数组新增一条既有降级通道文案，无新协议字段
**步骤：**

- [ ] 写失败测试①：mock planner 返回逐拍改写稿 → response payload.warnings 含「本轮产出与草稿近重复占比超 70%，扩展增量偏低」
- [ ] 写失败测试②：mock 返回真新增拍 → 无此 warning；seed 不在场 → 永不触发（红线断言）
- [ ] 实现：final merged beats 中 nearDup 命中任一 parsed seed beat 的条数 / beats 总数 > 0.7 时 push（beats 空则跳过，防除零）；文案逐字钉死如测试①
- [ ] 定向测试绿 → commit

## 任务4：D-lite 前端不回喂 AI 稿（切断多轮累积回路）

**文件：** Modify `apps/web/src/pages/BookDetailPage.tsx`（:348 state 区 + :460-479 suggest + :1256/:1272/:1273/:1274 四 textarea onChange + :421 载入处）
**接口：** Consumes 无 / Produces `userSeedRef: MutableRefObject<BlueprintTextFields | null>`（模块内私有，不导出）
**步骤：**

- [ ] 加 ref：`const userSeedRef = useRef<BlueprintTextFields | null>(null)`；四个 onChange 回调在 setBpFields 同时写入新值；:421 载入已存蓝图时同步写入（用户自己的草稿=基准）；AI 回填 :470 **不得**触碰 ref
- [ ] suggest({useSeed:true}) 的 seedText 改为 `userSeedRef.current ?? bpFields`（空判仍用当前 bpFields，行为不变）
- [ ] typecheck + lint 绿：`pnpm -C apps/web typecheck && pnpm -C apps/web lint`
- [ ] web-gui-tester 黑盒（目验前先调 lessons；vite 绑 localhost，连 127.0.0.1 假拒绝）：同一草稿连点两次扩展——第二次输入须仍是用户原文（非第一轮输出），任务3 探针 warning 在提示行可见；截图存证 → commit（注明 GUI 已验证）

## 任务5：决策日志归档（docs-only，随批不单审）

**文件：** Modify `docs/decision-log.md`
**步骤：**

- [ ] 新增 DEC-2026-1130-03：标注为对 DEC-2026-1128-01 的收窄式修订（围栏措辞部分），红线保留条款照抄本计划全局约束；记录 C 暂缓及复议触发条件（A+B′ 实测后仍频繁撞 6 上限）

## 收口

- [ ] 全量：`pnpm typecheck && pnpm lint && pnpm test`，三基线只增不减
- [ ] 安全深扫比基线零新增
- [ ] owner 实测点位（批次收口一次做）：同一手写蓝图连扩三轮，读数=每轮相对上一轮有净新增拍、无逐拍改写复述对；探针 warning 在增量低时出现
- [ ] push 由 owner 点头后执行（hy4 卡只 commit）

## 自审五查记录

1. 规格覆盖：A→任务2，B′→任务1，D-lite→任务4，探针→任务3，决策归档→任务5；C=明确暂缓项无缺口。
2. 唯一可写性：阈值公式、文案串、签名、行号均已钉死；函数体只出现在 nearDup（判定式已给全）。
3. 类型一致：normalize/nearDup 两任务各自私有副本，互不引用，防并行卡文件集交叉。
4. 咬人输入五类已配测：短 seed 串误杀（任务1③）、seed 仅 goal/beats 空（任务3②+既有恒等用例）、seed 内部近义双留（任务1②）、全改写零增量（任务3①）、无 seed 路径扰动（任务2）。
5. 比例：判定式与文案为规格钉死值，非抄写。
