# 卡：蓝图 seed 合并近重复丢弃（B′，DEC-2026-1130-03）

## 根因

「基于已有草稿扩展」多轮迭代后逐拍复述累积。本卡管服务端合并层：mergeSeedIntoBlueprint 对 model 侧节拍仅按 trim 全等去重（apps/server/src/http/blueprint-merge.ts:11），模型把用户某拍改写措辞后原拍+改写拍成对并存；多轮回喂逐轮放大。修法=model 侧与任一 seed 拍判近重复即丢弃，seed 侧永不删（保真红线）。

## 改动文件（仅这两个）

- `apps/server/src/http/blueprint-merge.ts` — :11 filter 条件升级 + 模块内私有 normalize/nearDup
- `apps/server/test/http/blueprint-merge.test.ts` — 新增用例（先红后绿）

## 改法（钉死）

判定规则（模块内实现，不新建跨卡文件、不改 quality/blueprintGate.ts）：

```
normalize(s) = s.replace(/[\s，。；、！？：""''（）,.:;!?()[\]【】—…·「」『』<>《》]/g, '')   // 与 blueprintGate.ts:20 normalizeForeshadowText 同式（该函数未导出，本模块复制正则）
nearDup(a,b) = lcs >= 8，或（Math.min(lenA,lenB) >= 8 且 lcs / Math.min(lenA,lenB) >= 0.6），其中 lcs = longestCommonSubstringLength(normalize(a), normalize(b))   // import 已导出的 blueprintGate.ts:48
```

- :11 的 filter 谓词从「trim 全等不等」改为「对任一 seed 拍 nearDup=false」。seed.beats 置前逻辑、goal/mustHaveBeats/bannedTopics 三段一字不动。
- seed 内部不去重（两条近义 seed 拍都保留）；只删 model 侧，绝不删/改 seed 条目。
- 函数签名与 JSDoc 注释区补一行 DEC-2026-1130-03 标注。

## 先红后绿回归测试（新增三条，夹具逐字用下式）

1. **改写丢弃**：seed beats=['清晨厨房她借招待客人的话追问昨夜客房动静']；model beats=['清晨厨房她借招待客人的话追问昨晚的客房声响']（共享连续段14字→nearDup=true）→ 合并结果只含 seed 那条。
2. **新拍保留+seed 内部近义双留**：seed beats=['她承认只是帮朋友忙前忙后','她低头说不过是顺手帮忙']（两条都须原样在列）；model beats=['次日清晨餐桌三人寒暄如常']（与任一拍无≥8连续段且占比分支被 min<8 挡→保留）。
3. **短串护栏**：seed beats=['帮朋友']（归一后3字，ratio 分支不启用）；model beats=['她借招待客人的话追问昨夜客房动静不敢直视'] → model 条不得误删。

先跑定向测试确认新增①②红、既有用例绿，再实现转全绿。既有 5 用例（含 trim 全等去重语义）零扰动——注意既有用例夹具均为单字/短串（甲/乙/丙），nearDup 对其行为不变，若有用例因此翻红即停报，不得私改期望值。

## 验收命令（以下命令均在项目根目录执行）

- `pnpm -C apps/server test test/http/blueprint-merge.test.ts` → 全绿
- `pnpm typecheck && pnpm lint` → 本卡文件零报错（存量噪音不在卡面即停报）

## 约束

执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。只 commit 不 push；git add 仅限卡面两文件；提交信息 Conventional 前缀+中文描述，正文 verify: 行写验证结果、Refs: DEC-2026-1130-03；永不 --no-verify、永不 git add -A；卡外问题即停待裁决。
