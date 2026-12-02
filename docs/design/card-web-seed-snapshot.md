# 卡：前端扩展不回喂 AI 稿（D-lite，DEC-2026-1130-03）

## 根因

「基于已有草稿扩展」多轮累积重复的前端回路：suggest 成功后 setBpFields 回填编辑框（apps/web/src/pages/BookDetailPage.tsx:470），下一轮把上一轮 AI 输出整体当 seedText 回喂（:465）——每轮输入=上轮输出，措辞漂移的复述逐轮叠加。修法=保存用户原始草稿快照，扩展永远从快照出发；UI 不变。

## 改动文件（仅此一个）

- `apps/web/src/pages/BookDetailPage.tsx` — state/ref 区 + suggest() + 四 textarea onChange + :421 载入处

## 改法（钉死）

1. 组件内加 `const userSeedRef = useRef<BlueprintTextFields | null>(null)`（模块私有，不导出）。
2. 四个 textarea 的 onChange（:1256/:1272/:1273/:1274 区域，goal/beats/mustHaveBeats/bannedTopics）在 setBpFields 同时把新值写入 userSeedRef——用户编辑即最新意志。
3. :421 载入已存蓝图到编辑框处同步写入 userSeedRef（用户自己的草稿=基准）。
4. AI 回填 :470 **不得**触碰 userSeedRef。
5. suggest({useSeed:true}) 的 seedText 改为 `userSeedRef.current ?? bpFields`；空判逻辑仍用当前 bpFields，行为不变。

## 回归测试

本卡为组件内接线改动，无单测基建覆盖该交互（web-gui-tester 黑盒由主审在验收期执行，不在你职责内）。你的红线=全量绿：新增断言免；既有 web 用例零扰动。

## 验收命令（以下命令均在项目根目录执行）

- `pnpm -C apps/web typecheck && pnpm -C apps/web lint` → 本卡文件零报错
- `pnpm -C apps/web test` → 全绿（基线只增不减，不得有既有用例翻红）

## 约束

执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。只 commit 不 push；git add 仅限卡面文件；提交信息 Conventional 前缀+中文描述，正文 verify: 行写验证结果、Refs: DEC-2026-1130-03（GUI 未验证——主审验收期黑盒）；永不 --no-verify、永不 git add -A；卡外问题即停待裁决。
