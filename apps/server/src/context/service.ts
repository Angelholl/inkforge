import fs from 'node:fs';
import type { Database } from '../db/open';
import type { StyleAxis, StyleDimension, StyleTermDto } from '@inkforge/shared';
import * as booksRepo from '../db/repositories/books';
import * as worldviewRepo from '../db/repositories/worldview';
import * as continuityRepo from '../db/repositories/continuity';
import * as chaptersRepo from '../db/repositories/chapters';
import { renderCharacterCards } from '../prompts/render';
import { loadStyleBundle, mergeStyleProfiles, type MergedStyleProfile } from '../style/merge';
import { resolveLandingWordsPath } from '../quality/landing-words';

// ── 重构③供给基座：类型化查询面（docs/plans/2026-12-03-l3-supply-l4-loop.md Card-L3-A）──
// 纯旁路：无 flag 无消费方；取数语义镜像 pipeline/chapter.ts 现行装配源，零兜底捕获、零默认值、零 LLM 调用。

export type SupplyKind =
  | 'worldview' | 'worldviewDigest' | 'characters' | 'continuity' | 'blueprint'
  | 'prevTail' | 'prev2Tail' | 'fewshot' | 'styleProfile' | 'landingWords';

/** 原文锚点（D-1）：text 恒为原文/机械切片/机械渲染，禁 LLM 转述；worldviewDigest 为唯一显式转述标注件（仅降级链/wdigest 消费）。 */
export interface SupplyAnchor {
  kind: SupplyKind;
  text: string;
  origin: string;        // 取数来源（如 'books.description' | 'chapter_versions.content#tail' | 'renderCharacterCards'）
  sourceId?: string;     // 行 id / 版本 id
  truncated?: boolean;   // 机械切片发生（tail 截取）
  fetchedAt: string;
}

export interface StyleProfileQuery {
  anchor: SupplyAnchor;  // text=merged.rulesText
  dims?: Record<StyleDimension, string>;
  axes?: Partial<Record<StyleAxis, number>>;
  freqTerms?: StyleTermDto[];
  samples?: Array<{ id: string; text: string }>;
}

function anchor(kind: SupplyKind, text: string, origin: string, extra?: Partial<Omit<SupplyAnchor, 'kind' | 'text' | 'origin' | 'fetchedAt'>>): SupplyAnchor {
  return { kind, text, origin, fetchedAt: new Date().toISOString(), ...extra };
}

// ── 类型化查询（取数语义镜像 chapter.ts 现行装配源，零兜底捕获，错误 throw 显式暴露）──

/** books.description 原文 */
export function queryWorldview(db: Database, bookId: string): SupplyAnchor {
  const book = booksRepo.getBook(db, bookId);
  if (!book) throw new Error(`queryWorldview: book not found: ${bookId}`);
  return anchor('worldview', book.description, 'books.description', { sourceId: book.id });
}

/** worldview_profiles digest（book.worldviewDigestId；undefined=未绑定） */
export function queryWorldviewDigest(db: Database, bookId: string): SupplyAnchor | undefined {
  const book = booksRepo.getBook(db, bookId);
  if (!book) throw new Error(`queryWorldviewDigest: book not found: ${bookId}`);
  if (!book.worldviewDigestId) return undefined;
  const profile = worldviewRepo.getWorldviewDigestProfile(db, book.worldviewDigestId);
  if (!profile) return undefined;
  // 唯一显式转述标注件：kind=worldviewDigest（降级链/wdigest 消费方据此识别）
  return anchor('worldviewDigest', profile.digest, 'worldview_profiles.digest', { sourceId: profile.id });
}

/** listActiveCharacters→renderCharacterCards（机械渲染） */
export function queryCharacters(db: Database, bookId: string, chapterNo: number): SupplyAnchor {
  const cards = booksRepo.listActiveCharacters(db, bookId, chapterNo);
  return anchor('characters', renderCharacterCards(cards), 'renderCharacterCards', { sourceId: bookId });
}

/** getContinuitySnapshot→renderSnapshotText */
export function queryContinuity(db: Database, bookId: string, chapterNo: number): SupplyAnchor {
  const snapshot = continuityRepo.getContinuitySnapshot(db, bookId, chapterNo);
  return anchor('continuity', continuityRepo.renderSnapshotText(snapshot), 'renderSnapshotText', { sourceId: bookId });
}

/** chapter.blueprint JSON 原文（blueprintText 同式）；chapter/蓝图缺 → throw（禁兜底） */
export function queryBlueprint(db: Database, bookId: string, chapterNo: number): SupplyAnchor {
  const chapter = chaptersRepo.getChapter(db, bookId, chapterNo);
  if (!chapter) throw new Error(`queryBlueprint: chapter ${chapterNo} not found in book ${bookId}`);
  if (!chapter.blueprint) throw new Error(`queryBlueprint: chapter ${chapterNo} missing blueprint`);
  return anchor('blueprint', JSON.stringify(chapter.blueprint), 'chapters.blueprint_json', { sourceId: chapter.id });
}

/** 镜像 chapter.ts prevTexts 语义（currentVersionId→content），tail=content.slice(-N)。 */
export function queryPrevTails(db: Database, bookId: string, chapterNo: number, tailChars = 4000, prev2Chars = 500): { tail: SupplyAnchor | undefined; tail2: SupplyAnchor | undefined } {
  const prevTexts: Array<{ versionId: string; content: string }> = [];
  for (let n = chapterNo - 1; n >= Math.max(1, chapterNo - 3); n--) {
    const prevChapter = chaptersRepo.getChapter(db, bookId, n);
    if (!prevChapter) continue;
    const cur = prevChapter.currentVersionId ? chaptersRepo.getVersion(db, prevChapter.currentVersionId) : undefined;
    if (cur) prevTexts.push({ versionId: cur.id, content: cur.content });
  }
  const first = prevTexts[0];
  const tail = first
    ? anchor('prevTail', first.content.slice(-tailChars), 'chapter_versions.content#tail', { sourceId: first.versionId, truncated: first.content.length > tailChars })
    : undefined;
  const second = prevTexts[1];
  const tail2 = second
    ? anchor('prev2Tail', second.content.slice(-prev2Chars), 'chapter_versions.content#tail2', { sourceId: second.versionId, truncated: second.content.length > prev2Chars })
    : undefined;
  return { tail, tail2 };
}

/** loadStyleBundle→merged.samples 原文拼接（styleFewshotOn 门控留调用方，chapter.ts 同语义） */
export function queryFewshot(db: Database, bookId: string): SupplyAnchor | undefined {
  const merged = mergedProfile(db, bookId, /* chapterNo */ 1);
  if (!merged || merged.samples.length === 0) return undefined;
  const text = merged.samples.map((s) => s.text).join('\n');
  return anchor('fewshot', text, 'merged.samples', { sourceId: merged.primaryProfileId });
}

/** loadStyleBundle+mergeStyleProfiles 产物 */
export function queryStyleProfile(db: Database, bookId: string, chapterNo: number): StyleProfileQuery | undefined {
  const merged = mergedProfile(db, bookId, chapterNo);
  if (!merged) return undefined;
  return {
    anchor: anchor('styleProfile', merged.rulesText, 'mergeStyleProfiles.rulesText', { sourceId: merged.primaryProfileId }),
    dims: merged.dims,
    axes: merged.axes,
    freqTerms: merged.freqTerms,
    samples: merged.samples,
  };
}

/** 绑定读取镜像 chapter.ts：binding 缺关联表时按主镜像合成（DEC-2026-1117-04 裁决②③）。 */
function mergedProfile(db: Database, bookId: string, chapterNo: number): MergedStyleProfile | undefined {
  const book = booksRepo.getBook(db, bookId);
  if (!book) throw new Error(`queryStyleProfile: book not found: ${bookId}`);
  const binding = booksRepo.getBookStyleBinding(db, bookId)
    ?? (book.styleProfileId ? { primaryProfileId: book.styleProfileId, auxProfileIds: [], dimsSource: {} } : null);
  const bundle = binding ? loadStyleBundle(db, { styleProfileId: book.styleProfileId, styleSnapshotJson: book.styleSnapshotJson }) : undefined;
  return bundle ? mergeStyleProfiles(bundle, chapterNo) : undefined;
}

/** landing-words 文件原文（resolveLandingWordsPath→fs 读原文，非解析池） */
export function queryLandingWords(): SupplyAnchor {
  const p = resolveLandingWordsPath();
  return anchor('landingWords', fs.readFileSync(p, 'utf8'), 'landing-words.file', { sourceId: p });
}

// ── 供给失败率守卫（章程 §2 阈值常量钉死，非旋钮）──
export const SUPPLY_WINDOW = 20;
export const SUPPLY_FAILURE_RATE_THRESHOLD = 0.10; // 查询失败率 ≥10%（滚动窗口）→ 降级
export const TOOL_FAIL_COUNT_THRESHOLD = 3;        // 单 run 工具失败 ≥3 次
export const TOOL_FAIL_RATE_THRESHOLD = 0.30;      // 或失败率 ≥30%
export type DegradeLevel = 'none' | 'cache' | 'digest' | 'manual'; // 缓存→摘要→人工补料

export class SupplyQueryGuard {
  private window: boolean[] = [];
  private recordCount = 0;
  private toolFailures = 0;

  /** 滚动窗口计数（窗口 >SUPPLY_WINDOW 弹旧）。 */
  record(ok: boolean): void {
    this.window.push(ok);
    if (this.window.length > SUPPLY_WINDOW) this.window.shift();
    this.recordCount++;
  }

  failureRate(): number {
    if (this.window.length === 0) return 0;
    const fails = this.window.filter((x) => !x).length;
    return fails / this.window.length;
  }

  /** failureRate ≥ 0.10 → 'cache'；否则 'none'（digest/manual 由 escalate 链推进）。 */
  level(): DegradeLevel {
    return this.failureRate() >= SUPPLY_FAILURE_RATE_THRESHOLD ? 'cache' : 'none';
  }

  /** 工具调用失败计数（分母=record 总数）。 */
  noteToolFailure(): void {
    this.toolFailures++;
  }

  toolFailCount(): number {
    return this.toolFailures;
  }

  toolFailRate(): number {
    if (this.recordCount === 0) return 0;
    return this.toolFailures / this.recordCount;
  }

  /** count ≥3 或 rate ≥0.30（章程 §2 模型上限触发式）。 */
  toolOverThreshold(): boolean {
    return this.toolFailures >= TOOL_FAIL_COUNT_THRESHOLD || this.toolFailRate() >= TOOL_FAIL_RATE_THRESHOLD;
  }
}

const NEXT_LEVEL: Record<DegradeLevel, DegradeLevel> = { none: 'cache', cache: 'digest', digest: 'manual', manual: 'manual' };

/** none→cache→digest→manual；manual 后恒 manual（终态=调用方须 notice+人工补料，禁跳锚硬写）。 */
export function escalate(cur: DegradeLevel): DegradeLevel {
  return NEXT_LEVEL[cur];
}
