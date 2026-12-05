import { pickBudgetProfile, type AppConfig } from '../config';
import { resolveRole } from '../llm/resolve';
import { loadLandingWords } from '../quality/l0';
import { resolveLandingWordsPath } from '../quality/landing-words';
import { loadStyleBundle, mergeStyleProfiles } from '../style/merge';
import { getLatestProfile } from '../style/distill';
import * as booksRepo from '../db/repositories/books';
import type { Database } from '../db/open';
import { L1_GATE_PARAM_DEFAULTS } from './defaults';
import { parseVoice } from './compile';
import { ContractSourceError, type ContractSources } from './types';

/** 六源聚合器：读取链逐条复刻现行管线行为（pipeline/chapter.ts:136-185 同源同序）；
 *  任一环缺失即抛 ContractSourceError，禁兜底。与 chapter.ts 的 `?? undefined` 容错的差异=本卡宪法要求：
 *  voice 回落链末端必须以 throw 收口，不得产 undefined 回落默认向量。 */
export function collectContractSources(db: Database, bookId: string, config: AppConfig, chapterNo: number): ContractSources {
  // 1. book 与 description
  const book = booksRepo.getBook(db, bookId);
  if (!book) throw new ContractSourceError('book', `book not found: ${bookId}`);
  if (book.description === '') throw new ContractSourceError('description');
  // 2. 绑定：关联表优先，缺关联表时按主镜像合成（chapter.ts:164-165 同式）
  const binding =
    booksRepo.getBookStyleBinding(db, bookId) ??
    (book.styleProfileId ? { primaryProfileId: book.styleProfileId, auxProfileIds: [], dimsSource: {} } : null);
  if (!binding) throw new ContractSourceError('style', 'no style binding');
  // 3. 快照优先/回落 live 行（merge.ts:168 同式）；无行 → 抛 style
  const bundle = loadStyleBundle(db, { styleProfileId: book.styleProfileId, styleSnapshotJson: book.styleSnapshotJson });
  if (!bundle) throw new ContractSourceError('style', 'style bundle missing');
  // 4. 合并（样本席位旋转依赖 chapterNo）
  const merged = mergeStyleProfiles(bundle, chapterNo);
  // 5. voice 源：merged.primaryMetricsJson，空串/坏 JSON 回落主档案现行 metrics_json（chapter.ts:169-183 generate 链同式）；
  //    两步皆不可解析为四键有限正数 → 抛 voice（本卡宪法：末端 throw，禁 undefined 兜底）
  let voiceMetricsJson = merged.primaryMetricsJson;
  try {
    parseVoice(voiceMetricsJson);
  } catch (e) {
    const profile = getLatestProfile(db, merged.primaryProfileId);
    const fallbackJson = profile ? profile.metrics_json : '';
    try {
      parseVoice(fallbackJson);
    } catch {
      throw new ContractSourceError('voice', `metricsJson 两步回落链均不可解析: ${String(e)}`);
    }
    voiceMetricsJson = fallbackJson;
  }
  // 6. 落地分级词表（l0.ts:61、landing-words.ts:101 同链）
  const landingWords = loadLandingWords(resolveLandingWordsPath());
  if (landingWords.h.length + landingWords.l.length === 0) throw new ContractSourceError('landingWords');
  // 7. 门参数：默认值镜像 + 预算档位映射（S0-C bug③：按 drafter 角色解析；
  //    手工构造的 config 缺 roles 路由表（既有测试形态）→ 回落 local，行为与旧直读等价）
  const drafterContextWindow = config.roles ? resolveRole(config, 'drafter').contextWindow : config.providers.local.contextWindow;
  const gateParams = { ...L1_GATE_PARAM_DEFAULTS, budgetProfile: pickBudgetProfile(drafterContextWindow) };

  return {
    bookId,
    compileChapterNo: chapterNo,
    description: book.description,
    style: {
      primaryProfileId: merged.primaryProfileId,
      auxProfileIds: bundle.auxProfileIds,
      dimsSource: bundle.dimsSource,
      rulesText: merged.rulesText,
      dims: merged.dims,
      axes: merged.axes,
      metricsJson: voiceMetricsJson,
      terms: merged.terms,
      freqTerms: merged.freqTerms,
      sampleIds: merged.samples.map((s) => s.id), // 样本文本不入契约
    },
    landingWords: { h: landingWords.h, l: landingWords.l },
    styleFewshotOn: book.styleFewshotOn,
    gateParams,
  };
}
