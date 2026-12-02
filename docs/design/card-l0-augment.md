# 卡：C2+C3——L0 增 script_consistency（繁简一致性）与 shrink_guard（缩水硬门）（DEC-2026-1129-01③）

以下命令均在项目根目录执行（执行者 cwd=仓库根）。

## 一、背景与根因

DEC-2026-1129-01 拍板③：L0 加脚本（繁简）一致性检查 + revised≥draft 60% 观测线升硬门。对照 run（378f107b）实测：rewrite 回路逐轮缩水（4774→2395→2156，revised/draft=50%→45%），L0 三轮唯一硬挂项=length，缩水无专门检查项；繁简面实态=前六章简体为主含零星繁体残留（0.2%–1.4%），生成版纯简体——检查语义定为「草稿脚本须与参考语料主导脚本一致」（参考语料自适应判定，不锁死繁体方向）。两项均只拦坏结果，不产生好结果。

## 二、改动文件与改法

大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

### C2：script_consistency

1. 新建 `apps/server/src/quality/scriptCheck.ts`，导出三项：
   - `SCRIPT_PAIRS: Array<[string, string]>`：高频繁简配对表（约 120 对起步，同形字不入表）。必含 C0 实测残留族：後/麼/裡/髮/鬆/雲；高常用族：說話學時見開關頭個過還進動聽對氣經來們讓談錯覺車馬門風飛龍愛樂實條認識應該體間點給與詞語語（按配对完整性自查，繁简字形不同的才算一对）。
   - `classifyScript(text: string): 'trad' | 'simp' | 'mixed' | 'insufficient'`：tradHits/simpHits 按 SCRIPT_PAIRS 计数；hits 和 <20 → 'insufficient'；trad>simp×3 → 'trad'；simp>trad×3 → 'simp'；否则 'mixed'。
   - `checkScriptConsistency(draft: string, referenceText: string): { pass: boolean; softMajor: boolean; details: string }`，阈值注释注明 DEC-2026-1129-01③ 与 C0 实测依据：
     - reference 判定非 trad/simp（mixed/insufficient）→ `{ pass: true, softMajor: false, details: '参考语料脚本不明，跳过' }`
     - draft 'insufficient' → pass（文本过短）
     - draft 'mixed' 或 draft 判定 ≠ reference 判定 → `{ pass: false, softMajor: false, details: '脚本不一致：草稿=X 参考语料=Y' }`（硬失败）
     - 判定相同但相反脚本字符数 > max(15, 草稿去空白字数×3%) → `{ pass: false, softMajor: true, details: '脚本残留超阈：相反脚本 N 处（基线实测残留上限 1.4%，阈值取 2 倍余量）' }`
     - 否则 pass
2. `apps/server/src/quality/l0.ts`：
   - 输入接口（voiceRefMetrics 字段旁）增 `referenceText?: string`。
   - L0CheckName 联合（:6）与硬失败名单（:223）增 `'script_consistency'`。
   - 检查体插在 style_drift 之前：`referenceText` 缺省/空串则不产检查项（与 voiceRefMetrics 同款守卫）；softMajor 时计入既有 `softMajors` 计数，硬失败时 pass=false。
3. `apps/server/src/pipeline/chapter.ts`：L0 输入组装区（voiceRefMetrics 传入处 :324 附近）增 `referenceText: runMode === 'continue' && prevTexts.length > 0 ? prevTexts.join('\n') : undefined`（与 voiceRefMetrics 同一三元守卫，零新数据源）。
4. 重写提示补一行（chapter.ts:359 echoFix 同款模式）：`scriptFix = 本轮 l0 检查 script_consistency 未过 ? '正文脚本必须与前文完全一致（简体/繁体不得混用），逐字清除相反脚本字符。' : ''`，拼接进既有修订指令串。

### C3：shrink_guard

5. `apps/server/src/quality/l0.ts`：
   - 输入增 `minCharsFloor?: number`。
   - L0CheckName 联合与硬失败名单增 `'shrink_guard'`。
   - 检查体在 length 检查旁：`minCharsFloor` 存在且 `charCount < minCharsFloor` → `{ name: 'shrink_guard', pass: false, details: 'revised=X < 下限=Y（原草稿 60% 观测线升硬门，DEC-2026-1129-01③）' }`；`minCharsFloor` 存在且达标 → pass 项 details 钉 'revised=X ≥ 下限=Y'；不存在（起草轮）则**不产该项**。gate.ts 零改动——hardFail → rewrite（轮未满）否则 needs_human 既有口径即拍板要求语义。
6. `apps/server/src/pipeline/chapter.ts`：修订轮 L0 输入增 `minCharsFloor: Math.round(draftCharCount * 0.6)`（draftCharCount=本轮管线起草版字数，循环作用域已有；仅产出 revised 版本的 qc 传入，draft 轮恒不传）。重写提示在既有字数指令串（:365-366 区）追加一行：`修订不得缩水：本轮正文字数必须 ≥ 原草稿的 60%（原草稿 X 字，下限 Y 字），只许修问题不许整段删减。`

## 三、先红后绿回归测试

1. 新建 `apps/server/test/quality/scriptCheck.test.ts`（夹具文本全部自造中性仿形，禁引任何真实小说文本）：
   - classifyScript 四态：纯简体样例 → 'simp'；纯繁体样例（配对表取字造句）→ 'trad'；混编样例 → 'mixed'；<20 特征字短文 → 'insufficient'。
   - checkScriptConsistency：ref=simp+draft=trad → 硬失败；ref=simp+draft=simp 且相反脚本 5% → softMajor；ref=mixed → pass 跳过；ref=simp+draft=simp 残留在阈值内 → pass。
2. `apps/server/test/quality/l0.test.ts` 增：script_consistency 硬失败 → l0.hardFail=true；softMajor → softMajors+1 且 hardFail 不翻转；referenceText 缺省 → 不产检查项。shrink_guard：revised 2156/floor 2864（60%×4774）→ 挂且 hardFail=true；达标 → pass；minCharsFloor 缺省（draft 轮）→ 不产项。
3. `apps/server/test/quality/gate.test.ts` 增：shrink_guard 硬挂 + 轮未满 → rewrite；轮尽 → needs_human（口径钉值）。
4. 测试基线 server 722 / web 235 / shared 35，只增不减（本卡只增 server）。

## 四、验收命令

```bash
pnpm --filter @inkforge/server typecheck
pnpm --filter @inkforge/server test -- --run test/quality/scriptCheck.test.ts test/quality/l0.test.ts test/quality/gate.test.ts
pnpm --filter @inkforge/server test
```

全绿 + server 测试总数 >722 为过。

## 五、约束（红线）

1. **不连主库**：禁止打开/查询/写入 apps/server/data/ 下任何真实数据库文件；测试一律内存库或纯函数直喂。
2. **输出与提交正文禁引小说原文**：测试夹具全部自造中性文本。
3. **只 commit 不 push**；Conventional 前缀+中文描述，提交正文带 verify: 与 Refs: DEC-2026-1129-01。
4. 卡外文件不动；发现卡面与实际代码冲突即停，回报待裁决。
