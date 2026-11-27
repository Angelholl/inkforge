# card-2026-11-27-json-textify-c0 — shared 类型 + 解析/渲染纯函数

Refs: DEC-2026-1127-04（owner 三拍板：全库唯一手填 JSON 点位文本化／前端只收集纯文字行、后端拆行装配／分字段区域+轻标记）。本卡自足封闭，按四条执行；计划真值=docs/plans/2026-11-27-json-textify.md 任务 T0（本卡面已全文照搬，无需回读计划）。

## 一、背景

蓝图编辑器从单个 JSON textarea 改为分字段纯文本表单。解析器与反向渲染器做成 shared 纯函数（零 zod 依赖、前后端单真值源），C1 服务端与 C2 前端共同消费本卡产物。本卡唯一交付=类型 + 两纯函数 + 12 例测试。

## 二、改动文件与改法

- Modify `packages/shared/src/api.ts`（:218-234 BlueprintPutBody/BlueprintSuggestBody 群追加）：
```ts
export interface BlueprintTextFields {
  goal: string;          // 目标栏原文（单行）
  beats: string;         // 节拍栏原文（每行一条）
  mustHaveBeats: string; // 必含节拍栏原文（每行一条，轻标记）
  bannedTopics: string;  // 禁写话题栏原文（每行一条）
}
export interface BlueprintTextPutBody {
  title: string;
  blueprintText: BlueprintTextFields;
  targetChars?: number;
}
```
  `BlueprintSuggestBody`（:224-234）追加可选字段，seed/draftText 既有键不动：`seedText?: BlueprintTextFields;`
- Create `packages/shared/src/blueprint-text.ts`：
```ts
import type { ChapterBlueprint } from './domain';
import type { BlueprintTextFields } from './api';
export type BlueprintTextParseResult =
  | { ok: true; blueprint: ChapterBlueprint }
  | { ok: false; errors: string[] };
export function parseBlueprintFields(f: BlueprintTextFields, opts?: { requireGoal?: boolean }): BlueprintTextParseResult;
export function renderBlueprintText(bp: ChapterBlueprint): BlueprintTextFields;
```
- Modify `packages/shared/src/index.ts`（:1-6）：追加一行 `export * from './blueprint-text';`。

**解析规则（钉死，实现唯一化）**：行切分=`split('\n')` 逐行 `trim()`，空/纯空白行跳过不报错，报错行号=原始 textarea 行号（1 起，含被跳过空行计数）。goal：trim 后空且 `requireGoal`（默认 true）→报错；以 `{` 或 `[` 开头→报「疑似旧版 JSON 粘贴」。beats/bannedTopics：保留行以 `{` 开头→报「疑似旧版 JSON 粘贴」（`[` 开头按普通文本保留——节拍可带「[伏笔] …」类方括号标签）。mustHaveBeats 逐行：①`{` 开头→报 JSON 粘贴；②`^\[([HL])\]\s*` 命中→grade 并剥前缀；③非①②但匹配 `^\[[^\]]*\]`→报「分级标记无法识别（仅支持 [H]/[L]）」并丢弃该行；④余文取**最后一个** `|`（`lastIndexOf`）分隔——正文含 `|` 时正文保真；无 `|`→报「缺少关键词」；左侧 trim 空→报「正文为空」；右侧按 `/[,，]/` 切分（全角/半角逗号都收）trim 滤空后为空→报「关键词为空」；合法→`{ text, keywords, grade? }`（无标记=grade 键不写入）。错误跨四栏全量收集不短路（栏序 goal→beats→mustHaveBeats→bannedTopics，栏内按行号升序）。keywords min(1)=不放宽，无关键词必含节拍行给行级报错。

**渲染规则（钉死）**：`renderBlueprintText(bp)`：goal=原文；beats/bannedTopics=`join('\n')`；mustHaveBeats 每条 `` `${grade ? `[${grade}] ` : ''}${text} | ${keywords.join('，')}` ``；空栏=空串。语义往返域（钉死）：beats/banned 条目 trim 非空、mustHave 关键词不含 `,`/`，`/`|`、mustHave text 不以半角 `[` 开头时 `parse(render(bp))` 深等于 bp。已知边界（写入测试注释）：`BeatRequirement.source` 不渲染不解析——现结构化 PUT schema 本就不收 source，文本化无新增丢失；text 以 `[…]` 开头的存量条目保存时会得行级报错，用户可改写。

**九条行级报错文案逐字（`${no}`=原始行号；全部只用全角标点、禁 ASCII ': ' 序列）**：
- `目标不能为空`
- `目标疑似旧版 JSON 粘贴：请改填一句话目标`
- `节拍第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本节拍`
- `禁写话题第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本话题`
- `必含节拍第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本`
- `必含节拍第 ${no} 行分级标记无法识别（仅支持 [H]/[L]）：${原行}`
- `必含节拍第 ${no} 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2`
- `必含节拍第 ${no} 行正文为空`
- `必含节拍第 ${no} 行关键词为空`

## 三、先红后绿回归测试（Create `packages/shared/test/blueprint-text.test.ts`）

写 12 例（import 自 `../src/blueprint-text`，模块尚不存在即红）：①空行/纯空白行跳过且行号按原行计数（夹具 mustHaveBeats='第一行\n\n  \n玄关冲突'（无 `|` 在第 4 行）→断言报错含「第 4 行缺少关键词」且 errors 长度 1）；②无标记无分隔符裸正文行→缺少关键词行级报错；③关键词全角/半角逗号混收（`[H] 玄关对峙 | 铜锁，门槛, 灯影` → keywords 逐字 `['铜锁','门槛','灯影']`）；④正文本身含 `|` 取最后一个 `|` 分割正文保真（`夜探旧宅|遇袭 | 旧信` → text=`夜探旧宅|遇袭`、keywords=`['旧信']`）；⑤旧 JSON 整坨粘贴→goal 与节拍栏各报疑似 JSON；⑥[H]/[L] 前缀与无标记行（grade 写入 'H'/'L'；无标记行结果对象不含 grade 键）；⑦未知标记 [X]→分级标记无法识别且该行丢弃；⑧requireGoal:false 容忍空 goal 与默认空 goal 报「目标不能为空」各一断言；⑨多错全量收集且按栏序/行号升序（goal 空节拍两坏行 mustHave 一坏行 → errors[0]=目标错、其后按行号）；⑩render：grade/无 grade/多关键词行逐字（断言含 `[H] ` 前缀与 `，` 连接）；⑪往返：parse(render(bp)) 深等于 bp（合法域夹具：全字段非空、mustHave 带 grade 与不带 grade 各一）；⑫render：空 blueprint → 四空串。

## 四、验收命令（以下命令均在项目根目录执行）

- `pnpm --filter @inkforge/shared exec vitest run test/blueprint-text.test.ts` → 先红后绿，12/12
- `pnpm --filter @inkforge/shared exec vitest run` → 全绿；开卡前实测基线并记入 commit 正文（应≈22，本卡 +12=只增不减）；既有 test/text、domain、fusion、style-dims 零改动跑绿
- `pnpm -w typecheck` → 零错；lint 按项目工具链配置 → 零错

## 五、约束

- 只 commit 不 push；提交信息=Conventional 前缀＋中文描述，正文含 verify: 验证结果 + Refs: DEC-2026-1127-04。
- 永不 --no-verify；永不 git add -A（显式列卡面文件）。
- 新增测试夹具一律中性内容（玄关/铜锁/门槛/玉佩等），禁用《少年阿磊》/阿美原文引句。
- 卡外问题即停待裁决。
