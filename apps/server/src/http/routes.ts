import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { emptyProvidersFile, mutateProvidersFile, providersFilePath, readProvidersFile, readProvidersFileWithKeyState, type LlmProfile, type ProvidersFile } from '../llm/providers-file';
import { listModels } from '../llm/discover';
import { testProfile } from '../llm/probe';
import type { Database } from '../db/open';
import { assembleContext } from '../context/assembler';
import * as booksRepo from '../db/repositories/books';
import * as chaptersRepo from '../db/repositories/chapters';
import * as continuityRepo from '../db/repositories/continuity';
import * as runsRepo from '../db/repositories/runs';
import * as decisionsRepo from '../db/repositories/decisions';
import * as blindEvalRepo from '../db/repositories/blindEval';
import { RULER_VERSION, type BlindScores } from '../db/repositories/blindEval';
import * as contractsRepo from '../db/repositories/contracts';
import * as reconcileRepo from '../db/repositories/reconcile';
import { collectContractSources } from '../contract/collect';
import { compileContract } from '../contract/compile';
import * as outlineRepo from '../db/repositories/outline';
import * as imitationRepo from '../db/repositories/imitation';
import { searchChapters } from '../db/repositories/fts';
import { backupBookPredelete } from '../db/backup';
import { exportBook, safeSegment } from '../export/export';
import { handleSse } from './sse';
import { mergeSeedIntoBlueprint } from './blueprint-merge';
import { batchBlueprintSuggest } from './blueprint-batch';
import { longestCommonSubstringLength, runBlueprintGate } from '../quality/blueprintGate';
import { listAttributionByRun, renderAttributionReport } from '../quality/attribution';
import { blueprintSchema, blueprintTextFieldsSchema, blueprintTextPutSchema, blindEvalCreateSchema, blindScoreSchema, bookMetaPutSchema, characterInstantiateSchema, createBookSchema, createCharacterSchema, createRunSchema, decisionPostSchema, descriptionSuggestSchema, distillStyleSchema, distillTemplatePutSchema, foreshadowingCreateSchema, foreshadowingUpdateSchema, fusionGateAnalyzeSchema, fusionGateConfirmSchema, generateSchema, imitationAnalyzeSchema, imitationBindSchema, imitationSaveSchema, importOriginalSchema, landingWordsPutSchema, outlineCheckSchema, outlineTreePutSchema, outlineTreeSuggestSchema, plotAnalyzeSchema, plotBindSchema, plotSaveSchema, polishSchema, profilesPostSchema, profilesPutSchema, qualityPutSchema, rewriteSelectionSchema, rolesPutSchema, settingsImportApplySchema, settingsImportPreviewSchema, settingsImportRefineSchema, spectrumAnalyzeSchema, spectrumBindSchema, spectrumSaveSchema, styleBindSchema, styleFewshotPutSchema, styleProfileCreateSchema, summaryCommitSchema, updateCharacterSchema, worldviewDigestAnalyzeSchema, worldviewDigestBindSchema, worldviewDigestSaveSchema } from './schemas';
import { instantiateCharacters } from './character-instantiate';
import { abortOnDisconnect } from './close-abort';
import { analyzeImitation } from '../imitation';
import { analyzePlot } from '../plot';
import { analyzeSpectrum } from '../spectrum';
import { analyzeWorldviewDigest } from '../worldview';
import { buildTensionPrompt, parseTensionRows } from '../fusion/tension';
import { applyFusionConfirm, type ConfirmDecisions } from '../fusion/apply';
import { computeFusionRows, type FusionCarriers } from '../fusion/engine';
import { injectionFaceFingerprint, type InjectionFace } from '../fusion/fingerprint';
import { parseLandingCell, parseSettingsCompendium, refineForDescription, splitCompendiumSections } from '../settings-import';
import { ensureLandingWordsUserFile, parseLandingWordsText, readLandingWordsUserFile, resolveLandingWordsPath, validateLandingWordsText, writeLandingWordsUserFile } from '../quality/landing-words';
import { analyzeStyle } from '../style/analysis';
import * as plotRepo from '../db/repositories/plot';
import * as spectrumRepo from '../db/repositories/spectrum';
import * as worldviewRepo from '../db/repositories/worldview';
import { saveStyleProfile } from '../style/analysis';
import { buildStyleBundle, contentFromProfileRow, type StyleProfileContent } from '../style/merge';
import * as distillJobRepo from '../style/distill-job';
import { pickFewShotAndHeldOut } from '../style/sample';
import type { BlueprintTextFields, ChapterBlueprint, DistillStyleDraftDto, OutlineCardDto, OutlineTreeDto, StyleAnalysisDto, SummaryCommitBody, SummaryGenerateResultDto } from '@inkforge/shared';
import { CHAPTER_COUNT_CAP, countChars, FULL_TEXT_REWRITE_MAX_CHARS, mergeLegacyDimTexts, parseBlueprintFields, parseLandingMandate, renderBlueprintText } from '@inkforge/shared';
import { collectSummarizeContext, commitSummarize, generateSummarize } from '../pipeline/summarize';
import { estimateOutputBudget, estimateRequestTimeoutMs } from '../pipeline/budget';
import { normalizeDescriptionDraft, refineDescriptionWithLlm } from '../refine';
import { configFilePath, readScoreThreshold, readSettingsFile, writeScoreThreshold } from '../settings';
import { createAnthropicProvider } from '../llm/anthropic';
import { createRoleProvider } from '../llm/factory';
import { parseBlueprint, parseOutline, parseOutlineTree, type ParsedBlueprint } from '../llm/plainproto';
import { resolveRole, NoProfileError } from '../llm/resolve';
import { repairPrompt } from '../quality/l1';
import { renderBlueprintTask, renderCharacterCards, renderDescriptionSuggestTask, renderOutlineCardSchedule, renderOutlineCheckTask, renderOutlineTask, renderOutlineTreeBrief, renderOutlineTreeTask, renderPlannerCharacterBrief } from '../prompts/render';
import type { AppConfig, ProviderConfig } from '../config';
import type { LlmProvider } from '../llm/types';

const WEB_DIST = process.env.INKFORGE_WEB_DIST ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../web/dist');

// settingsPutSchema 已删（S1-C D5'）：旧 PUT /api/settings 停用 409；连接测试草稿值校验改用下方 settingsTestSchema
const settingsTestSchema = z.object({
  strataBaseUrl: z.string().optional(),
  strataApiKey: z.string().optional(),
  strataModel: z.string().optional(),
});

const blueprintSuggestSchema = z.object({ chapterNo: z.number().int().positive(), seed: z.object({ goal: z.string().optional(), beats: z.array(z.string()).optional(), mustHaveBeats: z.array(z.object({ text: z.string(), keywords: z.array(z.string()).optional(), grade: z.enum(['H', 'L']).optional() })).optional(), bannedTopics: z.array(z.string()).optional() }).optional(), seedText: blueprintTextFieldsSchema.optional() });
const outlineSuggestSchema = z.object({ chapterCount: z.number().int().min(1).max(CHAPTER_COUNT_CAP) });

/** 按章号取命中卡：树遍历序（卷→阶段→卡 seq）首个 chapterFrom/To 非空且覆盖该章的卡；区间重叠首卡胜（与 apply 同语义）。 */
function findOutlineCardForChapter(tree: OutlineTreeDto, chapterNo: number): OutlineCardDto | undefined {
  for (const vol of tree.volumes) {
    for (const stage of vol.stages) {
      for (const card of stage.cards) {
        if (card.chapterFrom == null || card.chapterTo == null) continue; // DTO=number|undefined（同 1-2 钉正）
        if (card.chapterFrom <= chapterNo && chapterNo <= card.chapterTo) return card;
      }
    }
  }
  return undefined;
}

// DEC-2026-1130-03 近重复探针：与 B′（blueprint-merge.ts）同式的模块内私有副本，不建跨卡共享文件；本侧无 trim 全等短路（该差异=c853f04 卡面裁定仅归 merge 侧），勿未来误同步。
function normalizeProbeText(s: string): string {
  return s.replace(/[\s，。；、！？：""''（）,.:;!?()[\]【】—…·「」『』<>《》]/g, '');
}

function isProbeNearDup(a: string, b: string): boolean {
  const na = normalizeProbeText(a);
  const nb = normalizeProbeText(b);
  const lcs = longestCommonSubstringLength(na, nb);
  const minLen = Math.min(na.length, nb.length);
  return lcs >= 8 || (minLen >= 8 && lcs / minLen >= 0.6);
}

const PLANNER_HARD_RULES =
  '【硬规则】你是长篇小说的策划编辑，只输出章节蓝图行协议；不要输出 JSON、markdown 代码块或任何解释。';

const OUTLINE_TREE_HARD_RULES =
  '【硬规则】你是长篇小说的策划编辑，只输出三级大纲树行协议（VOLUME:/STAGE:/CARD:/BODY:）；不要输出 JSON、markdown 代码块或任何解释。';

const OUTLINE_CHECK_HARD_RULES =
  '【硬规则】你是长篇小说的策划编辑，只输出大纲偏离复核报告（自由文本）；不要输出 JSON、markdown 代码块或任何解释。';

export interface RouteState {
  db: Database;
  config: AppConfig;
  provider: LlmProvider;
  /** planner 角色注入缝；缺省由 createRoleProvider(config,'planner') 构造 */
  plannerProvider?: LlmProvider;
  summarizerProvider?: LlmProvider;
  /** refiner 角色注入缝；缺省由 createRoleProvider(config,'refiner') 构造 */
  refinerProvider?: LlmProvider;
  bus: EventEmitter;
  runAborts: Map<string, AbortController>;
}

export async function registerRoutes(app: FastifyInstance, state: RouteState): Promise<void> {
  const { db, config, provider, bus, runAborts } = state;

  // 卡 S1-B：LLM 路由 503 guard——零 profile=配置缺失非业务降级，503 优先于 502/degraded/warnings
  const llmGuard = (reply: FastifyReply, e: unknown): boolean => {
    if (e instanceof NoProfileError) {
      reply.code(503).send({ error: e.message });
      return true;
    }
    return false;
  };

  await app.register(cors, {
    origin: ['http://localhost:5173', 'tauri://localhost', 'http://tauri.localhost'],
    // 默认仅 GET/HEAD/POST，DELETE 预检会被浏览器拒（书架删除 Failed to fetch 根因）
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  if (fs.existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, { root: WEB_DIST });
    // SPA history 回退：非 /api 的 GET 未命中路由时回 index.html（深链接刷新/直开不 404）
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) {
        reply.type('text/html').send(fs.readFileSync(path.join(WEB_DIST, 'index.html')));
        return;
      }
      reply.code(404).send({ message: `Route ${req.method}:${req.url} not found`, error: 'Not Found', statusCode: 404 });
    });
  }

  // ── books ──
  app.post('/api/books', async (req, reply) => {
    const body = parseBody(reply, createBookSchema, req.body);
    if (!body) return;
    reply.code(201).send(booksRepo.createBook(db, body));
  });

  app.get('/api/books', async () => booksRepo.listBooks(db));

  // 删书：活动 run（queued/running/paused）时拒绝，防 worker 写入中途断链
  app.delete('/api/books/:bookId', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const activeRun = db
      .prepare("SELECT id FROM runs WHERE book_id = ? AND status IN ('queued','running','paused') LIMIT 1")
      .get(bookId);
    if (activeRun) return reply.code(409).send({ error: '该书存在进行中的 run，请先取消或完成后再删除' });
    booksRepo.deleteBook(db, bookId);
    reply.send({ ok: true });
  });

  app.put('/api/books/:bookId/meta', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, bookMetaPutSchema, req.body);
    if (!body) return;
    const book = booksRepo.updateBookMeta(db, bookId, body);
    reply.send(book);
  });

  // ── 人物卡（characters 表，character_states 以 character_id 联动连续性）──
  app.get('/api/books/:bookId/characters', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    reply.send(booksRepo.listCharacters(db, bookId));
  });

  app.post('/api/books/:bookId/characters', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, createCharacterSchema, req.body);
    if (!body) return;
    if (booksRepo.getCharacterByName(db, bookId, body.name)) {
      return reply.code(409).send({ error: '人物卡重名' });
    }
    reply.code(201).send(booksRepo.createCharacter(db, bookId, body));
  });

  app.post('/api/books/:bookId/characters/instantiate', async (req, reply) => {
    // FB-F2-2（DEC-2026-1125-03）：光谱档案→AI 实例化人物卡——返回草稿供审阅，保存仍走既有 POST /characters（409 语义不动）
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, characterInstantiateSchema, req.body ?? {});
    if (!body) return;
    const book0 = booksRepo.getBook(db, bookId)!; // 上方已验存在
    if (!book0.spectrumProfileId) return reply.code(400).send({ error: '未绑定人物光谱档案' });
    // planner 注入缝沿 plot/spectrum 测试先例（缺省 createRoleProvider 指向真实地址会挂死）
    try {
      const provider = state.plannerProvider ?? createRoleProvider(config, 'planner');
      reply.send(await instantiateCharacters({ db, provider }, { bookId, maxCards: body.maxCards }));
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile → 503
      throw e;
    }
  });

  app.put('/api/books/:bookId/characters/:characterId', async (req, reply) => {
    const { bookId, characterId } = req.params as { bookId: string; characterId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, updateCharacterSchema, req.body);
    if (!body) return;
    const updated = booksRepo.updateCharacter(db, bookId, characterId, body);
    if (!updated) return reply.code(404).send({ error: 'not found' });
    reply.send(updated);
  });

  app.delete('/api/books/:bookId/characters/:characterId', async (req, reply) => {
    const { bookId, characterId } = req.params as { bookId: string; characterId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    if (!booksRepo.deleteCharacter(db, bookId, characterId)) return reply.code(404).send({ error: 'not found' });
    reply.send({ ok: true });
  });

  // ── 伏笔 CRUD（三小件 C2）──
  app.get('/api/books/:bookId/foreshadowings', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    reply.send(continuityRepo.listForeshadowings(db, bookId));
  });

  // 章节摘要只读展示面（T3-UI 补卡，DEC-2026-1127-02 遗留驳回项）：升序全量三字段纯呈现，无编辑/重确认入口
  app.get('/api/books/:bookId/summaries', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    reply.send(continuityRepo.listSummaries(db, bookId));
  });

  app.post('/api/books/:bookId/foreshadowings', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, foreshadowingCreateSchema, req.body);
    if (!body) return;
    const id = continuityRepo.upsertForeshadowing(db, { bookId, description: body.description, plantedCh: body.plantedCh });
    reply.code(201).send(continuityRepo.getForeshadowing(db, id));
  });

  app.put('/api/books/:bookId/foreshadowings/:foreshadowingId', async (req, reply) => {
    const { bookId, foreshadowingId } = req.params as { bookId: string; foreshadowingId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, foreshadowingUpdateSchema, req.body);
    if (!body) return;
    try {
      const updated = continuityRepo.updateForeshadowing(db, foreshadowingId, body);
      if (!updated) return reply.code(404).send({ error: 'not found' });
      reply.send(updated);
    } catch (e) {
      reply.code(400).send({ error: (e as Error).message });
    }
  });

  app.delete('/api/books/:bookId/foreshadowings/:foreshadowingId', async (req, reply) => {
    const { bookId, foreshadowingId } = req.params as { bookId: string; foreshadowingId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    if (!continuityRepo.deleteForeshadowing(db, foreshadowingId)) return reply.code(404).send({ error: 'not found' });
    reply.send({ ok: true });
  });

  app.post('/api/books/:bookId/import-original', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, importOriginalSchema, req.body);
    if (!body) return;
    reply.code(201).send(chaptersRepo.importOriginalChapters(db, { bookId, chapters: body.chapters }));
  });

  // ── 设定集导入（DEC-2026-1120-04：preview 纯解析出草稿；apply 事务建书+归档+文风步）──
  app.post('/api/settings-import/preview', async (req, reply) => {
    const body = parseBody(reply, settingsImportPreviewSchema, req.body);
    if (!body) return;
    reply.send(parseSettingsCompendium(body.content));
  });

  app.post('/api/settings-import/apply', async (req, reply) => {
    const body = parseBody(reply, settingsImportApplySchema, req.body);
    if (!body) return;
    const d = body.draft;
    const title = d.title.trim();
    if (title === '') return reply.code(400).send({ error: '书名不能为空' });
    // 人物卡按 name 去重（预览未去重的手改兜底）
    const seenNames = new Set<string>();
    const characters = d.characters.filter((c) => {
      const key = c.name.trim();
      if (key === '' || seenNames.has(key)) return false;
      seenNames.add(key);
      return true;
    });
    const warnings: string[] = [];
    let bookId: string;
    try {
      // 嵌套事务=createBook 内部事务以 savepoint 运行，任一环失败整体回滚
      bookId = db.transaction(() => {
        const book = booksRepo.createBook(db, { title, description: d.description, outline: d.outline, characters });
        outlineRepo.replaceOutlineTree(db, book.id, d.outlineTree);
        // 章骨架（DEC-2026-1120-10）：单一真值源=outlineTree 卡；区间重叠首卡胜（遍历序先到先得）
        const claimed = new Set<number>();
        let skeletonCapped = false;
        for (const vol of d.outlineTree.volumes) {
          for (const stage of vol.stages) {
            for (const card of stage.cards) {
              if (skeletonCapped) break;
              if (card.chapterFrom == null || card.chapterTo == null) continue;
              if (card.chapterFrom < 1 || card.chapterTo < card.chapterFrom) continue;
              const landing = parseLandingCell(card.body);
              const mustHave = landing !== null && landing.keywords.length > 0
                ? [{ text: card.body.trim(), keywords: landing.keywords, grade: landing.grade }]
                : [];
              let contributed = 0;
              const to = Math.min(card.chapterTo, card.chapterFrom + 49); // 单卡展开上限 50 章（沿 outlineItems 预填先例）
              for (let ch = card.chapterFrom; ch <= to; ch++) {
                if (claimed.has(ch)) continue; // 区间重叠=首卡胜
                if (claimed.size >= 300) {
                  warnings.push('章骨架超过 300 章，已截断（保留前 300）');
                  skeletonCapped = true;
                  break;
                }
                claimed.add(ch);
                contributed += 1;
                chaptersRepo.upsertBlueprint(db, {
                  bookId: book.id,
                  chapterNo: ch,
                  title: card.title !== '' ? card.title : `第${ch}章`,
                  blueprint: {
                    goal: card.body !== '' ? card.body : card.title, // 空 body 回落卡题（沿 outlineItems 先例）
                    beats: [],
                    mustHaveBeats: mustHave,
                    bannedTopics: [],
                  },
                });
              }
              if (contributed > 0 && landing !== null && landing.keywords.length === 0) {
                warnings.push(`卡「${card.title}」落地格「${card.body.trim()}」未解析出可靠关键词，未预填必含节拍（可手补蓝图）`);
              }
            }
          }
        }
        for (const f of d.foreshadowings) {
          continuityRepo.upsertForeshadowing(db, { bookId: book.id, description: f.description, plantedCh: f.plantedCh });
        }
        // 勾选才写 mandate（DEC-2026-1122-01 Task-04）：enabled=true 时在同一事务内写 cadence（N 取钉值），
        // 失败随建书回滚=与书同生共死；未勾选/默认 false 零写入（新书 landingMandate=null=off）
        if (body.landingMandate.enabled) {
          booksRepo.updateBookMeta(db, book.id, {
            landingMandate: { mode: 'cadence', heavyEveryN: body.landingMandate.heavyEveryN },
          });
        }
        return book.id;
      })();
    } catch (e) {
      return reply.code(500).send({ error: `设定导入落库失败：${(e as Error).message}` });
    }
    // 文风步（拍板②）与归档共用警示通道
    // 整篇 MD 归档（沿 data/exports 先例；未映射节信息兜底）。书已建成（事务已提交），
    // 归档失败降级 warning 而非 500：500 会让 owner 误以为建书失败而重试 → 重复建书
    //（2026-11-20 审计发现，同文风步「失败不回滚建书」先例）
    const importDir = path.join(config.dataDir, 'imports');
    const sourcePath = path.join(importDir, `${bookId}-settings.md`);
    let archived = true;
    try {
      await fs.promises.mkdir(importDir, { recursive: true });
      await fs.promises.writeFile(sourcePath, body.content, 'utf8');
    } catch (e) {
      archived = false;
      warnings.push(`设定集原文归档失败：${(e as Error).message}（书已建成，原文请自行留存）`);
    }
    let styleProfileId: string | null = null;
    const styleText = d.styleSection.trim();
    if (d.importStyle && styleText !== '') {
      if (styleText.replace(/\s/g, '').length < 200) {
        warnings.push('文风节不足 200 字，已跳过风格档案导入（可在蒸馏工作台手动蒸馏）');
      } else {
        try {
          const plannerProvider = state.plannerProvider ?? createRoleProvider(config, 'planner');
          const { analysis } = await analyzeStyle({ provider: plannerProvider }, { sourceText: styleText, samples: [styleText] });
          const { id: profileId } = saveStyleProfile(db, {
            name: `${title}·文风规范`,
            source: styleText,
            analysis: analysis as StyleAnalysisDto,
            samples: [{ id: 's0', text: styleText }],
            evaluation: [],
          });
          const row = db
            .prepare('SELECT id, version, rules_json, samples_json, metrics_json FROM style_profiles WHERE id = ?')
            .get(profileId) as { id: string; version: number; rules_json: string; samples_json: string; metrics_json: string };
          const bundle = buildStyleBundle({
            primaryProfileId: profileId,
            auxProfileIds: [],
            dimsSource: {},
            profiles: { [profileId]: contentFromProfileRow(row) },
          });
          booksRepo.setBookStyleBinding(db, bookId, { primaryProfileId: profileId, auxProfileIds: [], dimsSource: {} }, JSON.stringify(bundle));
          styleProfileId = profileId;
        } catch (e) {
          if (llmGuard(reply, e)) return; // S1-B：零 profile=配置缺失，503 优先于 warnings 降级
          warnings.push(`文风节导入风格档案失败：${(e as Error).message}（书已建成，可在蒸馏工作台手动蒸馏）`);
        }
      }
    }
    const volumes = d.outlineTree.volumes;
    reply.code(201).send({
      bookId,
      sourcePath: archived ? sourcePath : null,
      styleProfileId,
      warnings,
      counts: {
        characters: characters.length,
        volumes: volumes.length,
        stages: volumes.reduce((n, v) => n + v.stages.length, 0),
        cards: volumes.reduce((n, v) => n + v.stages.reduce((m, s) => m + s.cards.length, 0), 0),
        foreshadowings: d.foreshadowings.length,
      },
    });
  });

  // T8（D4 设定集精炼端点）：502+errors 外部契约定死，不做 catch 降级、不写库
  app.post('/api/settings-import/refine', async (req, reply) => {
    const body = parseBody(reply, settingsImportRefineSchema, req.body);
    if (!body) return;
    const ac = new AbortController();
    abortOnDisconnect(reply, ac);
    try {
      const provider = state.refinerProvider ?? createRoleProvider(config, 'refiner');
      const result = await refineDescriptionWithLlm(
        { provider, config, providerConfig: resolveRole(config, 'refiner') }, // S1-B：全解析（provider+能力覆盖）
        { raw: body.content, budgetChars: 20000, signal: ac.signal },
      );
      reply.send(result);
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile=配置缺失，503 优先于 502
      reply.code(502).send({ error: 'refine failed', reason: (e as Error).message });
    }
  });

  app.get('/api/books/:bookId', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    // 落地策略（DEC-2026-1122-01）：覆盖为解析形态并删原始 JSON 串键（不向客户端泄漏 landingMandateJson）
    // 门状态同源（Task-04）：genGateJson 亦不向客户端泄漏，沿本先例解构 void
    const { landingMandateJson, genGateJson, ...bookRest } = book;
    void landingMandateJson;
    void genGateJson;
    reply.send({ ...bookRest, landingMandate: parseLandingMandate(book.landingMandateJson), styleBinding: booksRepo.getBookStyleBinding(db, bookId), chapters: chaptersRepo.listChapters(db, bookId), runs: runsRepo.listRunsByBook(db, bookId) });
  });

  function putBlueprintChapter(bookId: string, chapterNo: number, title: string, blueprint: ChapterBlueprint, targetChars: number | undefined) {
    const existingBeats = chaptersRepo.getChapter(db, bookId, chapterNo)?.blueprint?.mustHaveBeats ?? [];
    const mergedBeats = [...existingBeats];
    for (const m of blueprint.mustHaveBeats) {
      if (!mergedBeats.some((x) => x.text.trim() === m.text.trim())) mergedBeats.push(m); // 去重键=text trim 全等（不含 grade）；卡预填在前（优先存活，grade 随条目保留）
    }
    return chaptersRepo.upsertBlueprint(db, { bookId, chapterNo, title, blueprint: { ...blueprint, mustHaveBeats: mergedBeats }, targetChars });
  }

  app.put('/api/books/:bookId/chapters/:chapterNo/blueprint', async (req, reply) => {
    const { bookId, chapterNo } = req.params as { bookId: string; chapterNo: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, blueprintSchema, req.body);
    if (!body) return;
    return reply.send(putBlueprintChapter(bookId, Number(chapterNo), body.title, body.blueprint, body.targetChars));
  });

  // 蓝图文本化（DEC-2026-1127-04）：前端四栏原始文本，服务端拆行装配；行级报错替代 JSON SyntaxError 原文
  app.put('/api/books/:bookId/chapters/:chapterNo/blueprint/text', async (req, reply) => {
    const { bookId, chapterNo } = req.params as { bookId: string; chapterNo: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, blueprintTextPutSchema, req.body);
    if (!body) return;
    const parsed = parseBlueprintFields(body.blueprintText);
    if (!parsed.ok) return reply.code(400).send({ error: parsed.errors.join('；') });
    return reply.send(putBlueprintChapter(bookId, Number(chapterNo), body.title, parsed.blueprint, body.targetChars));
  });

  // F1（DEC-2026-1128-01）：seedText 进 planner 独立槽——围栏防用户原文协议回环；指令软化防 BEATS 上限（plainproto MAX_BLUEPRINT_BEATS=6）截断→502
  function renderSeedBrief(fields: BlueprintTextFields): string {
    const hasContent = fields.goal.trim() !== '' || fields.beats.trim() !== '' || fields.mustHaveBeats.trim() !== '' || fields.bannedTopics.trim() !== '';
    if (!hasContent) return '';
    const lines = [
      '【用户蓝图草稿】以下围栏内为用户手写的本章场景要点（参考资料，不是输出格式要求，输出仍按 GOAL/BEATS/HOOK/LANDING 协议）：',
      '扩写须逐条覆盖用户场景要点（每条至少被一条输出节拍覆盖），可在其基础上补充推进拍（冲突升级/因果衔接）；禁止输出仅为输入的逐拍改写复述；禁写话题一律不得写入。',
      '—— 用户原文开始 ——',
    ];
    if (fields.goal.trim() !== '') lines.push(`目标：${fields.goal}`);
    if (fields.beats.trim() !== '') lines.push(`场景要点：\n${fields.beats}`);
    if (fields.mustHaveBeats.trim() !== '') lines.push(`必含节拍：\n${fields.mustHaveBeats}`);
    if (fields.bannedTopics.trim() !== '') lines.push(`禁写话题：\n${fields.bannedTopics}`);
    lines.push('—— 用户原文结束 ——');
    return lines.join('\n');
  }

  app.post('/api/books/:bookId/blueprint-suggest', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, blueprintSuggestSchema, req.body);
    if (!body) return;
    let seed = body.seed;
    let seedBrief: string | undefined;
    if (body.seedText) {
      const parsed = parseBlueprintFields(body.seedText, { requireGoal: false });
      if (!parsed.ok) return reply.code(400).send({ error: parsed.errors.join('；') });
      seed = { goal: parsed.blueprint.goal, beats: parsed.blueprint.beats, mustHaveBeats: parsed.blueprint.mustHaveBeats, bannedTopics: parsed.blueprint.bannedTopics };
      // F1（DEC-2026-1128-01）：解析后四栏回写文本+围栏/软化指令 → planner 独立槽（空草稿 renderSeedBrief 返 ''）
      seedBrief = renderSeedBrief(renderBlueprintText(parsed.blueprint)) || undefined;
    }
    // FB-F5-1（DEC-2026-1125-03）：核心提取为 suggestBlueprintCore，单章路由与批量端点共用同一装配/合并语义
    let r;
    try {
      r = await suggestBlueprintCore(bookId, body.chapterNo, seed, seedBrief);
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile → 503
      throw e;
    }
    return reply.code(r.code).send(r.payload);
  });

  app.post('/api/books/:bookId/blueprint-suggest/batch', async (req, reply) => {
    // FB-F5-1（DEC-2026-1125-03）：批量蓝图建议——逐章串行、只落蓝图不跑正文（critic 锁边界）
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    let result;
    try {
      result = await batchBlueprintSuggest(
      {
        db,
        config,
        plannerProvider: state.plannerProvider ?? createRoleProvider(config, 'planner'),
        suggestOnce: async (chapterNo) => {
          const r = await suggestBlueprintCore(bookId, chapterNo);
          if (r.code !== 200) throw new Error(`chapter ${chapterNo}: http ${r.code}`);
          return (r.payload as { blueprint: ChapterBlueprint }).blueprint;
        },
      },
      { bookId },
      );
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile → 503
      throw e;
    }
    reply.send(result);
  });

  // DEC-2026-1130-01 C 卡：AI 归纳世界观——章节采样+逐章摘要+人物名单→planner→可编辑预览；全程不写库。
  app.post('/api/books/:bookId/description-suggest', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, descriptionSuggestSchema, req.body);
    if (body === null) return;

    // 采样：每章头 800 +（超长时）尾 800，行前缀计入累计；24000 封顶，早章优先；跳过无当前版本/空正文的章。
    const sampleLines: string[] = [];
    let sampleLen = 0;
    for (const ch of chaptersRepo.listChapters(db, bookId)) {
      if (sampleLen >= 24000) break;
      if (!ch.currentVersionId) continue;
      const content = chaptersRepo.getVersion(db, ch.currentVersionId)?.content ?? '';
      if (content.length === 0) continue;
      const head = content.slice(0, 800);
      const tailPart = content.length > 800 ? '……' + content.slice(-800) : '';
      const line = `【第${ch.chapterNo}章采样】${head}${tailPart}`;
      sampleLines.push(line);
      sampleLen += line.length;
    }
    const samplesText = sampleLines.join('\n');
    const summariesText = continuityRepo
      .listSummaries(db, bookId)
      .map((s) => `[第${s.chapterNo}章摘要] ${s.summary}`)
      .join('\n');
    // 全书视角：listCharacters 含离场人物，state=null 统一短行格式控预算。
    const charactersText = renderPlannerCharacterBrief(
      booksRepo.listCharacters(db, bookId).map((c) => ({ name: c.name, baseSetting: c.baseSetting, state: null })),
    );
    const taskText = renderDescriptionSuggestTask({ bookTitle: book.title });
    const slots = [
      { name: 'samples', content: samplesText, budgetChars: 24000, stable: false, keep: 'head' as const },
      { name: 'summaries', content: summariesText, budgetChars: 4000, stable: false, keep: 'tail' as const },
      { name: 'characters', content: charactersText, budgetChars: 1500, stable: false, keep: 'head' as const },
      { name: 'task', content: taskText, budgetChars: 800, stable: false, keep: 'head' as const },
    ].filter((s) => s.content !== '');
    let res;
    try {
      const plannerCap = resolveRole(config, 'planner'); // S0-D（bug③）：预算/上限按角色解析，不再直读 local 档
      const totalBudget = plannerCap.contextWindow - plannerCap.maxOutput - 500;
      const assembled = assembleContext(slots, totalBudget);

      const plannerProvider = state.plannerProvider ?? createRoleProvider(config, 'planner');
      res = await plannerProvider.complete({
        system: assembled.system,
        user: assembled.user,
        temperature: plannerCap.temperature ?? 0.3, // S1-B 收编：profile.overrides.temperature
        topP: plannerCap.topP ?? 0.9, // S1-B 收编
        maxOutputTokens: plannerCap.maxOutput,
        timeoutMs: plannerCap.timeoutMs ?? 180000, // S1-B 收编
        meta: { step: 'summarize' as const },
      });
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile → 503
      throw e;
    }
    const description = normalizeDescriptionDraft(res.text);
    if (description === '') return reply.code(502).send({ error: 'description suggest failed: empty output' });
    // 只回草稿供预览；落库仍走 PUT /meta，本端点任何路径不写库。
    return reply.send({ description });
  });

  async function suggestBlueprintCore(bookId: string, chapterNo: number, seed?: z.infer<typeof blueprintSuggestSchema>['seed'], seedBrief?: string): Promise<{ code: number; payload: Record<string, unknown> }> {
    const book = booksRepo.getBook(db, bookId)!; // 调用方已验存在

    const prevChapter = chaptersRepo.getChapter(db, bookId, chapterNo - 1);
    const prevVersion = prevChapter?.currentVersionId ? chaptersRepo.getVersion(db, prevChapter.currentVersionId) : undefined;
    const prevTail = prevVersion?.content ?? '';
    const snapshot = continuityRepo.getContinuitySnapshot(db, bookId, chapterNo, 6); // DEC-2026-1130-01：planner 专用摘要窗口
    const continuityText = continuityRepo.renderSnapshotText(snapshot);
    // 注入面（本轮钉死）：绑定仿写档案时结构摘要入 planner 槽；drafter 不注入（Pagekin 红线：参考不混入正文）
    const imitationBrief = (() => {
      if (!book.imitationProfileId) return '';
      const p = imitationRepo.getImitationProfile(db, book.imitationProfileId);
      return p ? `【参考作品结构拆解】\n${p.structure.join('\n')}` : '';
    })();
    // 剧情参考（DEC-2026-1120-03）：绑定剧情档案时并列注入 planner 槽；drafter 不注入（红线同上）
    const plotBrief = (() => {
      if (!book.plotProfileId) return '';
      const p = plotRepo.getPlotProfile(db, book.plotProfileId);
      return p ? `【剧情参考】\n${p.structure.join('\n')}` : '';
    })();
    // 人物光谱参考（DEC-2026-1120-09）：绑定光谱档案时并列注入 planner 槽；drafter/related 不注入（红线同 PLOT）
    const spectrumBrief = (() => {
      if (!book.spectrumProfileId) return '';
      const p = spectrumRepo.getSpectrumProfile(db, book.spectrumProfileId);
      return p ? `【人物光谱参考】\n${p.structure.join('\n')}` : '';
    })();
    const outlineCard = findOutlineCardForChapter(outlineRepo.getOutlineTree(db, bookId) ?? { volumes: [] }, chapterNo);
    const outlineCardBrief = outlineCard
      ? `【本章大纲卡】\n${renderOutlineCardSchedule([outlineCard])}` // 复用 renderOutlineCardSchedule，产出 "第a-b章 卡题：body"
      : '';
    // DEC-2026-1130-01 A 卡：planner 人物槽——在册人物（写第 N 章时未下线）名单+设定摘要+最新状态
    const plannerCharactersBrief = renderPlannerCharacterBrief(continuityRepo.getActiveCharacterBriefs(db, bookId, chapterNo));

    const taskText = renderBlueprintTask({
      chapterNo,
      bookTitle: book.title,
      prevTail,
      continuityText,
    });
    const worldviewBrief = book.description; // FB-F3-1（DEC-2026-1125-03）：世界观走 planner 独立槽，不再挤 task 里的【书籍简介】行
    const b = config.budgets.planner;
    const slots = [
      { name: 'hardRules', content: PLANNER_HARD_RULES, budgetChars: b.hardRules, stable: true, keep: 'head' as const },
      { name: 'continuity', content: continuityText, budgetChars: b.continuity, stable: false, keep: 'head' as const },
      ...(imitationBrief ? [{ name: 'imitationStructure', content: imitationBrief, budgetChars: 600, stable: false, keep: 'head' as const }] : []),
      ...(plotBrief ? [{ name: 'plotReference', content: plotBrief, budgetChars: 1500, stable: false, keep: 'head' as const }] : []),
      ...(spectrumBrief ? [{ name: 'spectrumReference', content: spectrumBrief, budgetChars: 1500, stable: false, keep: 'head' as const }] : []),
      ...(outlineCardBrief ? [{ name: 'outlineCard', content: outlineCardBrief, budgetChars: 600, stable: false, keep: 'head' as const }] : []),
      ...(worldviewBrief ? [{ name: 'worldview', content: worldviewBrief, budgetChars: 2000, stable: true, keep: 'head' as const }] : []),
      ...(plannerCharactersBrief ? [{ name: 'plannerCharacters', content: plannerCharactersBrief, budgetChars: 1500, stable: false, keep: 'head' as const }] : []),
      { name: 'prevTail', content: prevTail, budgetChars: b.prevTail, stable: false, keep: 'tail' as const },
      ...(seedBrief ? [{ name: 'seedText', content: seedBrief, budgetChars: 3000, stable: false, keep: 'head' as const }] : []),
      { name: 'task', content: taskText, budgetChars: b.task, stable: false, keep: 'head' as const },
    ];
    const plannerCap = resolveRole(config, 'planner'); // S0-D（bug③）：预算/上限按角色解析，不再直读 local 档
    const totalBudget = plannerCap.contextWindow - plannerCap.maxOutput - 500;
    const assembled = assembleContext(slots, totalBudget);

    const plannerProvider = state.plannerProvider ?? createRoleProvider(config, 'planner');
    const baseReq = (user: string) => ({
      system: assembled.system,
      user,
      temperature: plannerCap.temperature ?? 0.3, // S1-B 收编（一收编覆盖 blueprint-suggest 单章+batch 两端点）
      topP: plannerCap.topP ?? 0.9, // S1-B 收编
      maxOutputTokens: plannerCap.maxOutput,
      timeoutMs: plannerCap.timeoutMs ?? 180000, // S1-B 收编
      meta: { step: 'summarize' as const, chapterNo },
    });

    const cardLanding = outlineCard ? parseLandingCell(outlineCard.body) : null;
    // 主审裁决 2026-11-22：仅当该章无确定性落地时才要求模型出 LANDING（卡有书零扰动零额外重试）；mandate 不参与判定，mandateOn 变量不引入
    const expectsLanding = cardLanding === null || cardLanding.keywords.length === 0;
    const landingOk = (r: ParsedBlueprint): boolean =>
      r.landingRaw !== null && parseLandingCell(r.landingRaw) !== null && parseLandingCell(r.landingRaw)!.keywords.length > 0;
    const warnings: string[] = [];
    // FB-F3-1（DEC-2026-1125-03）：worldview 独立槽超预算的可观测——拍板数 2000，截断必须可见
    if ((book.description?.length ?? 0) > 2000) warnings.push('书籍简介超 2000 字，planner 世界观槽已按 head 截断');
    if ((seedBrief?.length ?? 0) > 3000) warnings.push('蓝图草稿超 3000 字，planner seed 槽已按 head 截断');

    const first = parseBlueprint((await plannerProvider.complete(baseReq(assembled.user))).text);
    let report = first;
    if (first.errors.length > 0 || (expectsLanding && !landingOk(first))) {
      report = parseBlueprint(
        (await plannerProvider.complete(baseReq(`${assembled.user}\n\n${repairPrompt(first.errors)}\n输出必须含一行 LANDING: H（场景）形态落地格`))).text,
      );
    }
    if (report.errors.length > 0) return { code: 502, payload: { error: 'blueprint parse failed', errors: report.errors } };
    // 终态不合格绝不 500，走 warnings 降级
    if (expectsLanding && !landingOk(report)) {
      warnings.push(
        report.landingRaw === null
          ? 'planner 未输出 LANDING 落地格行，已按无模型落地格处理'
          : 'planner LANDING 落地格不合格，已丢弃',
      );
    }
    // 确定性叠加（DEC-2026-1120-10）：落地格解析结果直接合并（含 grade），不依赖模型输出；parseBlueprint 恒产 mustHaveBeats:[]，并集语义面向未来
    if (outlineCard) {
      const landing = parseLandingCell(outlineCard.body);
      if (landing !== null && landing.keywords.length > 0 && !report.blueprint.mustHaveBeats.some((m) => m.text.trim() === outlineCard.body.trim())) {
        report.blueprint.mustHaveBeats = [...report.blueprint.mustHaveBeats, { text: outlineCard.body.trim(), keywords: landing.keywords, grade: landing.grade }];
      }
    }
    // 层②模型 LANDING 叠加：卡条目排前=卡优先；模型条目不写 source（与卡同旧语义）
    if (landingOk(report)) {
      const cell = parseLandingCell(report.landingRaw!)!;
      const text = report.landingRaw!.trim();
      if (!report.blueprint.mustHaveBeats.some((m) => m.text.trim() === text)) {
        report.blueprint.mustHaveBeats = [...report.blueprint.mustHaveBeats, { text, keywords: cell.keywords, grade: cell.grade }];
      }
    }
    // FB-F4-2（DEC-2026-1125-03）：确定性合并 seed——手写内容服务端直保，不赌模型遵循度（空 seed 恒等）
    report.blueprint = mergeSeedIntoBlueprint(seed, report.blueprint);
    // DEC-2026-1130-03 探针：seedBrief 在场才观测；合并后与任一 seed 拍近重复的占比 > 70% 即软 warning，不阻断不落库
    const seedBeats = seed?.beats ?? [];
    if (seedBrief && seedBeats.length > 0 && report.blueprint.beats.length > 0) {
      const dupCount = report.blueprint.beats.filter((b) => seedBeats.some((s) => isProbeNearDup(b, s))).length;
      if (dupCount / report.blueprint.beats.length > 0.7) warnings.push('本轮产出与草稿近重复占比超 70%，扩展增量偏低');
    }
    // DEC-2026-1130-01 B 卡：确定性校验门——纯函数，不阻断不落库，warnings 降级呈现
    const blueprintFields = renderBlueprintText(report.blueprint);
    const gateText = [blueprintFields.goal, blueprintFields.beats, blueprintFields.mustHaveBeats, blueprintFields.bannedTopics]
      .filter((s) => s.trim() !== '')
      .join('\n');
    warnings.push(...runBlueprintGate({
      blueprintText: gateText,
      roster: booksRepo.listActiveCharacters(db, bookId, chapterNo),
      foreshadowingDescriptions: snapshot.openForeshadowings.map((f) => f.description),
    }));
    return { code: 200, payload: { blueprint: report.blueprint, source: 'llm', ...(warnings.length > 0 ? { warnings } : {}) } };
  }

  app.post('/api/books/:bookId/outline-suggest', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, outlineSuggestSchema, req.body);
    if (!body) return;
    const ac = new AbortController();
    abortOnDisconnect(reply, ac);
    const { chapterCount } = body;

    const ob = config.budgets.outline;
    const charactersText = renderCharacterCards(booksRepo.listCharacters(db, bookId));
    const slots = [
      { name: 'hardRules', content: PLANNER_HARD_RULES, budgetChars: ob.hardRules, stable: true, keep: 'head' as const },
      { name: 'worldview', content: book.description, budgetChars: ob.worldview, stable: false, keep: 'head' as const },
      ...(charactersText ? [{ name: 'characters', content: charactersText, budgetChars: ob.characters, stable: false, keep: 'head' as const }] : []),
      ...(book.outline ? [{ name: 'outline', content: book.outline, budgetChars: ob.outline, stable: false, keep: 'head' as const }] : []),
      { name: 'task', content: renderOutlineTask({ bookTitle: book.title, chapterCount }), budgetChars: ob.task, stable: false, keep: 'head' as const },
    ];
    // DEC-2026-1130-02：输出预算随章数放大，prompt 预算反向让位（沿 chapter.ts 槽位合计口径）。
    try {
      const plannerCap = resolveRole(config, 'planner'); // S0-D（bug③）：预算/上限按角色解析，不再直读 local 档
      const outputBudget = estimateOutputBudget(
        chapterCount * 70,
        slots.reduce((sum, s) => sum + s.budgetChars, 0),
        plannerCap.provider,
      );
      const totalBudget = plannerCap.contextWindow - outputBudget - 500;
      const assembled = assembleContext(slots, totalBudget);

      const plannerProvider = state.plannerProvider ?? createRoleProvider(config, 'planner');
      const baseReq = (user: string) => ({
        system: assembled.system,
        user,
        temperature: plannerCap.temperature ?? 0.3, // S1-B 收编
        topP: plannerCap.topP ?? 0.9, // S1-B 收编
        maxOutputTokens: outputBudget,
        timeoutMs: estimateRequestTimeoutMs(outputBudget, 600_000), // 卡面不动清单：估算式非固定 timeout，不收编
        signal: ac.signal,
        meta: { step: 'summarize' as const, chapterNo: 1 },
      });

      const first = parseOutline((await plannerProvider.complete(baseReq(assembled.user))).text, chapterCount);
      let report = first;
      if (first.errors.length > 0) {
        report = parseOutline(
          (await plannerProvider.complete(baseReq(`${assembled.user}

${repairPrompt(first.errors)}`))).text,
          chapterCount,
        );
      }
      if (report.errors.length > 0) return reply.code(502).send({ error: 'outline parse failed', errors: report.errors });
      reply.send({ outline: report.outline, source: 'llm' });
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile → 503
      throw e;
    }
  });

  // ── 三级大纲树（卷→阶段→滚动卡；suggest 产 draft 不入库，PUT 整树替换）──
  app.post('/api/books/:bookId/outline-tree-suggest', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, outlineTreeSuggestSchema, req.body);
    if (!body) return;
    const ac = new AbortController();
    abortOnDisconnect(reply, ac);
    const { chapterCount } = body;

    const ob = config.budgets.outline;
    const charactersText = renderCharacterCards(booksRepo.listCharacters(db, bookId));
    // 注入已有上层节点上下文：防重复生成、保持与已存树的延续
    const treeBrief = (() => {
      const existing = outlineRepo.getOutlineTree(db, bookId);
      return existing ? renderOutlineTreeBrief(existing) : '';
    })();
    const slots = [
      { name: 'hardRules', content: OUTLINE_TREE_HARD_RULES, budgetChars: ob.hardRules, stable: true, keep: 'head' as const },
      { name: 'worldview', content: book.description, budgetChars: ob.worldview, stable: false, keep: 'head' as const },
      ...(charactersText ? [{ name: 'characters', content: charactersText, budgetChars: ob.characters, stable: false, keep: 'head' as const }] : []),
      ...(book.outline ? [{ name: 'outline', content: book.outline, budgetChars: ob.outline, stable: false, keep: 'head' as const }] : []),
      ...(treeBrief ? [{ name: 'existingTree', content: treeBrief, budgetChars: ob.outline, stable: false, keep: 'head' as const }] : []),
      { name: 'task', content: renderOutlineTreeTask({ bookTitle: book.title, chapterCount }), budgetChars: ob.task, stable: false, keep: 'head' as const },
    ];
    // DEC-2026-1130-02：树固定 600s，系数 25（N=200→22048 token，实测贴边可行）。
    try {
      const plannerCap = resolveRole(config, 'planner'); // S0-D（bug③）：预算/上限按角色解析，不再直读 local 档
      const outputBudget = estimateOutputBudget(
        chapterCount * 25,
        slots.reduce((sum, s) => sum + s.budgetChars, 0),
        plannerCap.provider,
      );
      const totalBudget = plannerCap.contextWindow - outputBudget - 500;
      const assembled = assembleContext(slots, totalBudget);

      const plannerProvider = state.plannerProvider ?? createRoleProvider(config, 'planner');
      const baseReq = (user: string) => ({
        system: assembled.system,
        user,
        temperature: plannerCap.temperature ?? 0.3, // S1-B 收编
        topP: plannerCap.topP ?? 0.9, // S1-B 收编
        maxOutputTokens: outputBudget,
        timeoutMs: plannerCap.timeoutMs ?? 600000, // S1-B 收编（D3：按现值 600000）
        signal: ac.signal,
        meta: { step: 'summarize' as const, chapterNo: 1 },
      });

      const first = parseOutlineTree((await plannerProvider.complete(baseReq(assembled.user))).text);
      let report = first;
      if (first.errors.length > 0) {
        report = parseOutlineTree(
          (await plannerProvider.complete(baseReq(`${assembled.user}\n\n${repairPrompt(first.errors)}`))).text,
        );
      }
      if (report.errors.length > 0) return reply.code(502).send({ error: 'outline-tree parse failed', errors: report.errors });
      reply.send({ tree: report.tree, source: 'llm' });
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile → 503
      throw e;
    }
  });

  app.get('/api/books/:bookId/outline-tree', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    reply.send({ tree: outlineRepo.getOutlineTree(db, bookId) });
  });

  app.put('/api/books/:bookId/outline-tree', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, outlineTreePutSchema, req.body);
    if (!body) return;
    outlineRepo.replaceOutlineTree(db, bookId, body.tree);
    reply.send({ tree: outlineRepo.getOutlineTree(db, bookId) });
  });

  // 偏离复核：近 3 章摘要 vs 已存卡安排，LLM 语义复核，报告文本返回不入库
  app.post('/api/books/:bookId/outline-check', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, outlineCheckSchema, req.body ?? {});
    if (!body) return;

    const tree = outlineRepo.getOutlineTree(db, bookId);
    if (!tree) return reply.code(400).send({ error: '尚未保存大纲树，无法复核' });

    // upToChapter 缺省取最大摘要章号；getRecentSummaries 语义为「before 章号之前」取窗，故 +1 含端点
    const maxRow = db.prepare('SELECT MAX(chapter_no) AS n FROM chapter_summaries WHERE book_id = ?').get(bookId) as { n: number | null };
    const upTo = body.upToChapter ?? maxRow.n ?? 0;
    const summaries = continuityRepo.getRecentSummaries(db, bookId, upTo + 1, 3);
    if (summaries.length === 0) return reply.code(400).send({ error: '该范围无章节摘要，请先生成或导入章节摘要' });

    const summariesText = summaries.map((s) => `第${s.chapterNo}章: ${s.summary}`).join('\n');
    const cards = tree.volumes.flatMap((v) => v.stages.flatMap((s) => s.cards)).filter((c) => c.chapterFrom !== null && c.chapterFrom <= upTo);
    const cardsText = renderOutlineCardSchedule(cards);
    if (cardsText === '') return reply.code(400).send({ error: '大纲树中无可比对的卡安排' });

    try {
      const plannerCap = resolveRole(config, 'planner'); // S0-D（bug③）：预算/上限按角色解析，不再直读 local 档
      const plannerProvider = state.plannerProvider ?? createRoleProvider(config, 'planner');
      const res = await plannerProvider.complete({
        system: OUTLINE_CHECK_HARD_RULES,
        user: renderOutlineCheckTask({ summariesText, cardsText }),
        temperature: plannerCap.temperature ?? 0.2, // S1-B 收编
        topP: plannerCap.topP ?? 0.9, // S1-B 收编
        maxOutputTokens: plannerCap.maxOutput,
        timeoutMs: plannerCap.timeoutMs ?? config.timeouts.summarize, // S1-B 收编
        meta: { step: 'summarize' as const, chapterNo: upTo },
      });
      reply.send({ report: res.text });
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile → 503
      throw e;
    }
  });

  /** 重构①L1（flag INKFORGE_REFACTOR_L1_CONTRACT，缺省 off）：run 创建时编译契约并返回钉版 hash。
   *  编译失败=失败矩阵「契约编译错」行：不兜底默认值，返回 { error }，由调用方记账后走旧路径。 */
  const tryCompileContract = (bookId: string, chapterNo: number): { hash: string } | { error: string } | null => {
    if (!config.refactor.l1Contract) return null;
    try {
      const sources = collectContractSources(db, bookId, config, chapterNo);
      const { hash, bodyJson } = compileContract(sources);
      contractsRepo.ensureContractVersion(db, { bookId, hash, bodyJson });
      return { hash };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };

  /** HY-SRV 项⑥：钉版样板收拢——compile→createRun(透传 hash)→error 记账三段原三调用点重复，收拢为单一辅助（行为零变化）。 */
  const createRunWithContract = (
    args: { bookId: string; mode: 'generate' | 'continue'; chapterScope: { from: number; to: number }; maxRounds?: number },
    compile: { bookId: string; chapterNo: number },
  ): string => {
    const contract = tryCompileContract(compile.bookId, compile.chapterNo);
    const run = runsRepo.createRun(db, { ...args, contractHash: contract && 'hash' in contract ? contract.hash : undefined });
    // runs.error done 态残留为既定语义（queue 失败路径会覆盖，done 路径不清理——多写入方共道）；worker claim 只看 status，不拦执行
    if (contract && 'error' in contract) runsRepo.updateRunStatus(db, run.id, 'queued', { error: `contract compile failed: ${contract.error}` });
    return run.id;
  };

  const startRun = (reply: FastifyReply, bookId: string, scope: { from: number; to: number }, maxRounds?: number): void => {
    // 委托 runs 队列：创建 run 即 202，执行由队列（inline 或 worker）负责
    const runId = createRunWithContract({ bookId, mode: 'generate', chapterScope: scope, maxRounds }, { bookId, chapterNo: scope.from });
    reply.code(202).send({ runId });
  };

  /** 重构①C3 契约查询面（纯只读，零数据写入）：按书列表 / 按 hash 直出 / verify 重放校验。
   *  drift 是查询结果不是错误态（恒 200）；verify 内 collect/compile 抛错也以 drift+reason 显式化，禁写库。 */
  app.get('/api/books/:bookId/contracts', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    reply.send({ contracts: contractsRepo.listContractVersionsByBook(db, bookId) });
  });

  app.get('/api/contracts/:hash', async (req, reply) => {
    const { hash } = req.params as { hash: string };
    const row = contractsRepo.getContractVersionByHash(db, hash);
    if (!row) return reply.code(404).send({ error: 'not found' });
    let body: unknown;
    try {
      body = JSON.parse(row.bodyJson);
    } catch {
      return reply.code(500).send({ error: 'corrupt contract body' });
    }
    reply.send({ id: row.id, hash: row.hash, bookId: row.bookId, createdAt: row.createdAt, body });
  });

  app.get('/api/contracts/:hash/verify', async (req, reply) => {
    const { hash } = req.params as { hash: string };
    const row = contractsRepo.getContractVersionByHash(db, hash);
    if (!row) return reply.code(404).send({ error: 'not found' });
    let body: { sources?: { compileChapterNo?: number } };
    try {
      body = JSON.parse(row.bodyJson);
    } catch {
      return reply.code(500).send({ error: 'corrupt contract body' });
    }
    if (typeof body.sources?.compileChapterNo !== 'number') {
      // body 坏形（compileContract 必写该键）与源漂移是两种修复动作（修数据 vs 重绑源），taxonomy 分开：坏形 500，漂移 200 drift
      return reply.code(500).send({ error: 'corrupt contract body' });
    }
    try {
      const sources = collectContractSources(db, row.bookId, config, body.sources.compileChapterNo);
      const recomputed = compileContract(sources);
      if (recomputed.hash === hash) return reply.send({ hash, status: 'ok' });
      return reply.send({ hash, status: 'drift', recomputedHash: recomputed.hash });
    } catch (e) {
      return reply.send({ hash, status: 'drift', reason: (e as Error).message });
    }
  });

  app.get('/api/reconcile/daily', async (_req, reply) => {
    // G1 硬前置对账卡（DEC-2026-1205-01②）：daily 读数聚合只读面，供 G1③「零漂移连续 3 天」门取数。
    // 纯查询零写库；streak=自最新 daily 行倒数的连续无漂移天数（断日破链、drift_count≠0 即止）。
    const days = reconcileRepo.listDailyReconcileRows(db);
    reply.send({ days, consecutiveZeroDriftDays: reconcileRepo.computeZeroDriftStreak(days) });
  });

  app.get('/api/runs/:runId/attribution', async (req, reply) => {
    // ④层归因人读报告（flag INKFORGE_REFACTOR_L4_TELEM，缺省 off → {enabled:false,report:''}；只读端点无写回=不做自动调参）
    const { runId } = req.params as { runId: string };
    if (!config.l4Telem) return reply.send({ enabled: false, report: '' });
    const rows = listAttributionByRun(db, runId);
    return reply.send({ enabled: true, report: renderAttributionReport(rows, { runId, contractHash: runsRepo.getRun(db, runId)?.contractHash, generatedAt: new Date().toISOString() }) });
  });

  app.post('/api/runs/:runId/decisions', async (req, reply) => {
    // ⑥层拍板记录（蓝图 :67 答拍板）：只记决策不写参数——禁任何参数写回路径（蓝图 :82）
    const { runId } = req.params as { runId: string };
    if (!runsRepo.getRun(db, runId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, decisionPostSchema, req.body);
    if (!body) return;
    try {
      const row = decisionsRepo.createDecision(db, { runId, ...body });
      return reply.code(201).send(row);
    } catch (e) {
      if (String((e as Error).message).includes('UNIQUE')) return reply.code(409).send({ error: '该 run 此码已拍板' });
      throw e;
    }
  });
  app.get('/api/runs/:runId/decisions', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    if (!runsRepo.getRun(db, runId)) return reply.code(404).send({ error: 'not found' });
    return reply.send({ decisions: decisionsRepo.listDecisionsByRun(db, runId) });
  });
  app.get('/api/refactor/flags', async () => {
    // ⑥层 flag 观测面（只读非控制）：16 布尔 config 直读，无写回端点
    return { flags: { l1Contract: config.refactor.l1Contract, l1ContractShadow: config.refactor.l1ContractShadow, wdigest: config.wdigest, l2Operator: config.l2Operator, l2OperatorShadow: config.l2OperatorShadow, l3Supply: config.l3Supply, l3SupplyShadow: config.l3SupplyShadow, l4GateBind: config.l4GateBind, l4GateBindShadow: config.l4GateBindShadow, l4Mem: config.l4Mem, l4MemShadow: config.l4MemShadow, l4Telem: config.l4Telem, l5QcReal: config.l5QcReal, l5QcRealShadow: config.l5QcRealShadow, l5Triage: config.l5Triage, l5TriageShadow: config.l5TriageShadow } };
  });

  // L6-C 盲评 redactBlind：未评分（scores undefined）→ 剔除 labelMap 键（字段级剔除非置 null，D-7）；已评分 → 保留揭示
  function redactBlind(row: ReturnType<typeof blindEvalRepo.getBlindEval> & object): ReturnType<typeof blindEvalRepo.getBlindEval> {
    if (!row || row.scores === undefined) {
      const { labelMap: _labelMap, ...rest } = row as Record<string, unknown>;
      void _labelMap;
      return rest as typeof row;
    }
    return row;
  }

  app.post('/api/books/:bookId/blind-evals', async (req, reply) => {
    // ⑥层 A/B 组一盲评载体（蓝图 :71-73 同交互比生成）：label_map 服务端随机，未评分读面不回传（防泄盲 D-7）
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, blindEvalCreateSchema, req.body);
    if (!body) return;
    for (const rid of [body.runAId, body.runBId]) {
      const r = runsRepo.getRun(db, rid);
      if (!r || r.bookId !== bookId) return reply.code(400).send({ error: 'run 不属于该书' });
      if (r.status !== 'done') return reply.code(400).send({ error: `run ${rid.slice(0, 8)} 未完成（${r.status}）` });
      if (r.chapterScope.from > body.chapterNo || r.chapterScope.to < body.chapterNo) return reply.code(400).send({ error: '章号不在 run 范围' });
    }
    if (body.runAId === body.runBId) return reply.code(400).send({ error: '两 run 不得相同' });
    return reply.code(201).send(redactBlind(blindEvalRepo.createBlindEval(db, { bookId, ...body })));
  });
  app.get('/api/books/:bookId/blind-evals', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    return reply.send({ evals: blindEvalRepo.listBlindEvalsByBook(db, bookId).map(redactBlind) });
  });
  app.post('/api/blind-evals/:id/scores', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = parseBody(reply, blindScoreSchema, req.body);
    if (!body) return;
    try {
      const scores: BlindScores = { ...body, rulerVersion: RULER_VERSION }; // 尺子版本钉死 blind-r1（章程 §2:24）
      const row = blindEvalRepo.recordBlindScores(db, id, scores);
      return reply.send({ ...row, labelMap: row.labelMap }); // 评分后揭示
    } catch (e) {
      if (String((e as Error).message).includes('已评分')) return reply.code(409).send({ error: '该盲评已评分' });
      if (String((e as Error).message).includes('不存在')) return reply.code(404).send({ error: 'not found' });
      throw e;
    }
  });

  // 批量校对（B10）：kind='polish' run，队列按 kind 分支走三 pass 校对管线
  app.post('/api/books/:bookId/polish', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, polishSchema, req.body);
    if (!body) return;
    if (body.chapterFrom > body.chapterTo) return reply.code(400).send({ error: 'chapterFrom 不得大于 chapterTo' });
    const run = runsRepo.createRun(db, {
      bookId,
      mode: 'generate',
      kind: 'polish',
      chapterScope: { from: body.chapterFrom, to: body.chapterTo },
    });
    reply.code(202).send({ runId: run.id });
  });
  app.post('/api/books/:bookId/chapters/:chapterNo/generate', async (req, reply) => {
    const { bookId, chapterNo } = req.params as { bookId: string; chapterNo: string };
    const chapter = chaptersRepo.getChapter(db, bookId, Number(chapterNo));
    if (!chapter || !chapter.blueprint) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, generateSchema, req.body ?? {});
    if (!body) return;
    startRun(reply, bookId, { from: Number(chapterNo), to: Number(chapterNo) }, body.maxRounds);
  });

  app.post('/api/books/:bookId/generate-all', async (req, reply) => {
    // 便捷端点：整书逐章生成（Phase A 内联版；T18 起走 runs 队列）
    const { bookId } = req.params as { bookId: string };
    const chapters = chaptersRepo.listChapters(db, bookId);
    if (chapters.length === 0 || chapters.some((c) => !c.blueprint)) return reply.code(400).send({ error: 'blueprint missing' });
    const body = parseBody(reply, generateSchema, req.body ?? {});
    if (!body) return;
    startRun(reply, bookId, { from: chapters[0].chapterNo, to: chapters[chapters.length - 1].chapterNo }, body.maxRounds);
  });

  // ── runs ──
  app.post('/api/runs', async (req, reply) => {
    const body = parseBody(reply, createRunSchema, req.body);
    if (!body) return;
    // ① book 存在
    if (!booksRepo.getBook(db, body.bookId)) return reply.code(404).send({ error: 'not found' });
    // ② continue 锚点先验（M11：必须先于 ③ blueprint 校验）
    if (body.mode === 'continue') {
      const anchorNo = body.fromChapter - 1;
      const anchor = chaptersRepo.getChapter(db, body.bookId, anchorNo);
      if (!anchor || !anchor.currentVersionId) return reply.code(400).send({ error: `chapter ${anchorNo} 无续写锚点` });
    }
    // ③ blueprint 逐章校验（generate/continue 共用）
    for (let no = body.fromChapter; no <= body.toChapter; no++) {
      const ch = chaptersRepo.getChapter(db, body.bookId, no);
      if (!ch || !ch.blueprint) return reply.code(400).send({ error: `chapter ${no} blueprint missing` });
    }
    // ④ createRun 透传 mode
    const runId = createRunWithContract({ bookId: body.bookId, mode: body.mode, chapterScope: { from: body.fromChapter, to: body.toChapter }, maxRounds: body.maxRounds }, { bookId: body.bookId, chapterNo: body.fromChapter });
    reply.code(202).send({ runId });
  });

  app.post('/api/runs/:runId/pause', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const run = runsRepo.getRun(db, runId);
    if (!run) return reply.code(404).send({ error: 'not found' });
    if (run.status !== 'running' && run.status !== 'queued') return reply.code(409).send({ error: `run is ${run.status}` });
    runsRepo.updateRunStatus(db, runId, 'paused');
    reply.code(202).send({ ok: true });
  });

  app.post('/api/runs/:runId/resume', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const run = runsRepo.getRun(db, runId);
    if (!run) return reply.code(404).send({ error: 'not found' });
    if (run.status !== 'paused') return reply.code(409).send({ error: `run is ${run.status}` });
    runsRepo.updateRunStatus(db, runId, 'queued');
    reply.code(202).send({ ok: true });
  });

  app.post('/api/runs/:runId/chapters/:chapterNo/rerun', async (req, reply) => {
    const { runId, chapterNo } = req.params as { runId: string; chapterNo: string };
    const run = runsRepo.getRun(db, runId);
    if (!run) return reply.code(404).send({ error: 'not found' });
    const no = Number(chapterNo);
    const ch = chaptersRepo.getChapter(db, run.bookId, no);
    if (!ch || !ch.blueprint) return reply.code(400).send({ error: `chapter ${no} blueprint missing` });
    const rerunId = createRunWithContract({ bookId: run.bookId, mode: 'generate', chapterScope: { from: no, to: no }, maxRounds: run.maxRounds }, { bookId: run.bookId, chapterNo: no });
    reply.code(202).send({ runId: rerunId });
  });

  app.get('/api/runs/:runId', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const run = runsRepo.getRun(db, runId);
    if (!run) return reply.code(404).send({ error: 'not found' });
    reply.send({ ...run, steps: runsRepo.listSteps(db, runId) });
  });

  // run 产物版本（C 方案③）：run_id 反查 chapter_versions，正文内联；未知 run 404
  app.get('/api/runs/:runId/versions', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    if (!runsRepo.getRun(db, runId)) return reply.code(404).send({ error: 'not found' });
    reply.send({ runId, versions: chaptersRepo.listVersionsByRun(db, runId) });
  });

  app.get('/api/runs/:runId/events', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    handleSse(req, reply, runId, {
      getSnapshot: (id) => {
        const run = runsRepo.getRun(db, id);
        if (!run) return null;
        return { run, steps: runsRepo.listSteps(db, id) };
      },
      subscribe: (id, l) => bus.on(id, l),
      unsubscribe: (id, l) => bus.off(id, l),
      pingMs: Number(process.env.INKFORGE_TEST_SSE_PING_MS ?? 15000),
      deltaThrottleMs: 500,
    });
  });

  app.post('/api/runs/:runId/cancel', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    if (!runsRepo.getRun(db, runId)) return reply.code(404).send({ error: 'not found' });
    // 队列模式：置 cancelled，队列轮询负责 abort 当前章；兼容旧内联 AbortController
    runsRepo.updateRunStatus(db, runId, 'cancelled');
    runAborts.get(runId)?.abort();
    reply.code(202).send({ ok: true });
  });

  // ── partial 残稿（T19）──
  app.get('/api/runs/:runId/chapters/:chapterNo/partial', async (req, reply) => {
    const { runId, chapterNo } = req.params as { runId: string; chapterNo: string };
    const row = db
      .prepare(
        `SELECT po.content, po.updated_at FROM partial_outputs po
         JOIN run_steps rs ON rs.id = po.run_step_id
         JOIN chapters c ON c.id = rs.chapter_id
         WHERE rs.run_id = ? AND c.chapter_no = ?
         ORDER BY po.updated_at DESC LIMIT 1`,
      )
      .get(runId, Number(chapterNo)) as { content: string; updated_at: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'not found' });
    reply.send({ content: row.content, updatedAt: row.updated_at });
  });

  app.post('/api/runs/:runId/chapters/:chapterNo/partial/adopt', async (req, reply) => {
    const { runId, chapterNo } = req.params as { runId: string; chapterNo: string };
    const stepRow = db
      .prepare(
        `SELECT po.content, rs.chapter_id, rs.run_id FROM partial_outputs po
         JOIN run_steps rs ON rs.id = po.run_step_id
         JOIN chapters c ON c.id = rs.chapter_id
         WHERE rs.run_id = ? AND c.chapter_no = ?
         ORDER BY po.updated_at DESC LIMIT 1`,
      )
      .get(runId, Number(chapterNo)) as { content: string; chapter_id: string; run_id: string } | undefined;
    if (!stepRow) return reply.code(404).send({ error: 'not found' });
    const version = chaptersRepo.appendChapterVersion(db, {
      chapterId: stepRow.chapter_id,
      kind: 'draft',
      content: stepRow.content,
      runId: stepRow.run_id,
      params: { salvaged: true },
    });
    reply.code(201).send(version); // 不移动 current 指针
  });

  app.put('/api/books/:bookId/style', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, styleBindSchema, req.body);
    if (!body) return;
    if (body.profileId === null) {
      // 解绑：清主镜像、关联表与快照（binding=null 三处全清）
      booksRepo.setBookStyleBinding(db, bookId, null, null);
      return reply.send({ ok: true, styleProfileId: null });
    }
    // legacy {profileId: 字符串} 归一单主六维全主；新 body 走 primary/aux/dimsSource（比例字段已退役，DEC-2026-1129-01④）
    const primaryProfileId = typeof body.profileId === 'string' ? body.profileId : body.primaryProfileId!;
    const auxProfileIds = typeof body.profileId === 'string' ? [] : (body.auxProfileIds ?? []);
    const dimsSource = typeof body.profileId === 'string' ? {} : (body.dimsSource ?? {});
    // 逐 id 存在性 + 内容冻结（容错解析：坏 JSON 降级空内容，对齐 polish.ts 语义，不整绑失败）
    const profiles: Record<string, StyleProfileContent> = {};
    for (const id of [primaryProfileId, ...auxProfileIds]) {
      const row = db
        .prepare('SELECT id, version, rules_json, samples_json, metrics_json FROM style_profiles WHERE id = ?')
        .get(id) as { id: string; version: number; rules_json: string; samples_json: string; metrics_json: string } | undefined;
      if (!row) return reply.code(404).send({ error: 'profile not found' });
      profiles[id] = contentFromProfileRow(row);
    }
    // 绑定即组装 V2 bundle 冻结内容落快照（后续改档案不影响已绑定书），主镜像写 books.style_profile_id
    const bundle = buildStyleBundle({
      primaryProfileId,
      auxProfileIds,
      dimsSource,
      profiles,
    });
    booksRepo.setBookStyleBinding(db, bookId, { primaryProfileId, auxProfileIds, dimsSource }, JSON.stringify(bundle));
    reply.send({ ok: true, styleProfileId: primaryProfileId });
  });

  // B4 裁决④：逐书文风示例开关（只控注入；抄用检测恒取绑定样本，见 pipeline/chapter.ts）
  app.put('/api/books/:bookId/style-fewshot', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, styleFewshotPutSchema, req.body);
    if (!body) return;
    booksRepo.setBookFewshot(db, bookId, body.on);
    reply.send({ ok: true, styleFewshotOn: body.on });
  });

  app.get('/api/style-profiles', async () => {
    const rows = db
      .prepare('SELECT id, name, version, source_path, metrics_json, created_at FROM style_profiles ORDER BY created_at DESC')
      .all() as Array<{ id: string; name: string; version: number; source_path: string; metrics_json: string; created_at: string }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      version: r.version,
      createdAt: r.created_at,
      metrics: JSON.parse(r.metrics_json) as Record<string, number | string>,
      sourcePath: r.source_path,
      boundBooks: booksRepo.listBooksBoundToProfile(db, 'style', r.id),
    }));
  });

  // 档案详情（DEC-2026-1120-08）：只读查看面板用。list dto 基础上加 analysis/evaluation/sourcePath；
  // analysis 从 rules_json 反序列化，freqTerms 旧档案无键 → ?? [] 兜底；evaluation 未整表落库，
  // 由 metrics_json 的 selfScore/selfReason 还原为单项数组（无自评则缺省）
  app.get('/api/style-profiles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = db
      .prepare('SELECT id, name, version, source_path, rules_json, metrics_json, created_at FROM style_profiles WHERE id = ?')
      .get(id) as
      | { id: string; name: string; version: number; source_path: string; rules_json: string; metrics_json: string; created_at: string }
      | undefined;
    if (!row) return reply.code(404).send({ error: 'not found' });
    const rulesData = JSON.parse(row.rules_json) as {
      rulesText?: string;
      dims?: StyleAnalysisDto['dims'];
      axes?: StyleAnalysisDto['axes'];
      rules?: string[];
      terms?: StyleAnalysisDto['terms'];
      freqTerms?: StyleAnalysisDto['freqTerms'];
    };
    const analysis: StyleAnalysisDto = {
      dims: mergeLegacyDimTexts(rulesData.dims ?? ({} as StyleAnalysisDto['dims'])),
      axes: rulesData.axes ?? ({} as StyleAnalysisDto['axes']),
      rules: rulesData.rules ?? (rulesData.rulesText ?? '').split('\n').map((s) => s.trim()).filter((s) => s !== ''),
      terms: rulesData.terms ?? [],
      freqTerms: rulesData.freqTerms ?? [],
    };
    const metrics = JSON.parse(row.metrics_json) as Record<string, number | string>;
    const evaluation =
      typeof metrics.selfScore === 'number'
        ? [{ score: metrics.selfScore, reason: typeof metrics.selfReason === 'string' ? metrics.selfReason : '' }]
        : undefined;
    reply.send({
      id: row.id,
      name: row.name,
      version: row.version,
      createdAt: row.created_at,
      metrics,
      sourcePath: row.source_path,
      analysis,
      ...(evaluation !== undefined ? { evaluation } : {}),
    });
  });

  // B4 裁决②：档案删除。只删被删 id 那一行（同 source_hash 的其他版本不受牵连，版本族靠 source_hash 组织）；
  // 仍被任何书绑定 → 409 并回绑定书列表，绝不静默解绑（books.style_profile_id 无外键，靠这里守住引用）。
  app.delete('/api/style-profiles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!db.prepare('SELECT id FROM style_profiles WHERE id = ?').get(id)) return reply.code(404).send({ error: 'not found' });
    const bound = booksRepo.listBooksBoundToProfile(db, 'style', id); // 关联表反查（含辅档案被绑场景）
    if (bound.length > 0) {
      return reply.code(409).send({ error: '该风格档案已被书绑定，请先解绑再删除', books: bound });
    }
    db.prepare('DELETE FROM style_profiles WHERE id = ?').run(id);
    reply.send({ ok: true });
  });

  // 同 source_hash 版本列表（批次三版本视图；未知档案 404）
  app.get('/api/style-profiles/:id/versions', async (req, reply) => {
    const { id } = req.params as { id: string };
    const anchor = db.prepare('SELECT source_hash FROM style_profiles WHERE id = ?').get(id) as { source_hash: string } | undefined;
    if (!anchor) return reply.code(404).send({ error: 'not found' });
    const rows = db
      .prepare('SELECT id, name, version, metrics_json, created_at FROM style_profiles WHERE source_hash = ? ORDER BY version')
      .all(anchor.source_hash) as Array<{ id: string; name: string; version: number; metrics_json: string; created_at: string }>;
    return rows.map((r) => {
      let selfScore: number | undefined;
      try {
        const m = JSON.parse(r.metrics_json) as Record<string, number | string>;
        if (typeof m.selfScore === 'number') selfScore = m.selfScore;
      } catch {
        /* 损坏 metrics 无分展示 */
      }
      return { id: r.id, name: r.name, version: r.version, createdAt: r.created_at, selfScore };
    });
  });

  // ── 蒸馏模板（app_meta.distill_template，空串=默认；DEC-2026-1115-04 批次二）──
  const getDistillTemplate = (): string =>
    (db.prepare("SELECT value FROM app_meta WHERE key = 'distill_template'").get() as { value: string } | undefined)?.value ?? '';

  app.get('/api/settings/distill-template', async () => ({ template: getDistillTemplate() }));

  app.put('/api/settings/distill-template', async (req, reply) => {
    const body = parseBody(reply, distillTemplatePutSchema, req.body ?? {});
    if (!body) return;
    db.prepare('INSERT INTO app_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      'distill_template',
      body.template,
    );
    reply.send({ saved: true });
  });

  // 蒸馏两步（DEC-2026-1115-04 #7 确认门 + DEC-2026-1116-01 反馈⑤后台化）：守卫仍同步 400，
  // 模型调用挪进 distill_jobs（202 + 轮询 GET job），「草稿→确认入库」两步不变
  app.post('/api/style-profiles/distill', async (req, reply) => {
    const body = parseBody(reply, distillStyleSchema, req.body);
    if (!body) return;
    if (body.text.replace(/\s/g, '').length < 200) {
      return reply.code(400).send({ error: '样本为空，禁止蒸馏' });
    }
    if (pickFewShotAndHeldOut(body.text, { count: body.maxSegments }).fewShot.length === 0) {
      return reply.code(400).send({ error: '样本过短，无法采样' });
    }
    const jobId = distillJobRepo.createDistillJob(db, null);
    void distillJobRepo.runDistillJob(
      { db, provider: state.summarizerProvider ?? createRoleProvider(config, 'summarizer'), config, getTemplate: getDistillTemplate },
      jobId,
      { name: body.name, text: body.text, maxSegments: body.maxSegments, temperature: body.temperature },
    );
    reply.code(202).send({ jobId });
  });

  // 轮询端点：queued/running/done/failed 四态 + 里程碑进度；未知 404
  app.get('/api/style-profiles/jobs/:jobId', async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const job = distillJobRepo.getDistillJob(db, jobId);
    if (!job) return reply.code(404).send({ error: 'not found' });
    reply.send({
      id: job.id,
      status: job.status,
      progress: job.progress,
      stage: job.stage,
      error: job.error,
      result: job.result_json ? (JSON.parse(job.result_json) as DistillStyleDraftDto) : null,
    });
  });

  // 重新蒸馏（B5）：复用 style_sources 里留存的原文；未留存 → 409，绝不要求前端回传整篇原文
  app.post('/api/style-profiles/:id/redistill', async (req, reply) => {
    const { id } = req.params as { id: string };
    const profile = db
      .prepare('SELECT id, name, source_hash FROM style_profiles WHERE id = ?')
      .get(id) as { id: string; name: string; source_hash: string } | undefined;
    if (!profile) return reply.code(404).send({ error: 'not found' });
    const src = db.prepare('SELECT text FROM style_sources WHERE source_hash = ?').get(profile.source_hash) as { text: string } | undefined;
    if (!src) return reply.code(409).send({ error: '原文未留存，无法重新蒸馏' });
    const jobId = distillJobRepo.createDistillJob(db, profile.id);
    void distillJobRepo.runDistillJob(
      { db, provider: state.summarizerProvider ?? createRoleProvider(config, 'summarizer'), config, getTemplate: getDistillTemplate },
      jobId,
      { name: profile.name, text: src.text },
    );
    reply.code(202).send({ jobId });
  });

  app.post('/api/style-profiles', async (req, reply) => {
    const body = parseBody(reply, styleProfileCreateSchema, req.body);
    if (!body) return;
    if (body.text.replace(/\s/g, '').length < 200) {
      return reply.code(400).send({ error: '样本为空，禁止蒸馏' });
    }
    const { id, version } = saveStyleProfile(db, {
      name: body.name,
      source: body.text,
      analysis: body.analysis as StyleAnalysisDto,
      samples: body.samples.map((t, i) => ({ id: `s${i}`, text: t })),
      evaluation: body.evaluation,
    });
    reply.code(201).send({ profileId: id, version });
  });

  // ── 拆解仿写（Pagekin 式；analyze 产 draft 不入库，save 落档案）──
  app.post('/api/imitation-profiles/analyze', async (req, reply) => {
    const body = parseBody(reply, imitationAnalyzeSchema, req.body);
    if (!body) return;
    if (body.text.replace(/\s/g, '').length < 200) {
      return reply.code(400).send({ error: '样本为空或不足 200 字，禁止拆解' });
    }
    const ac = new AbortController();
    abortOnDisconnect(reply, ac);
    try {
      const provider = state.summarizerProvider ?? createRoleProvider(config, 'summarizer');
      const draft = await analyzeImitation({ db, provider, providerConfig: resolveRole(config, 'summarizer').provider, signal: ac.signal }, body); // S0-D（bug③）
      reply.send({ draft });
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile=配置缺失，503 优先于 502
      reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.post('/api/imitation-profiles', async (req, reply) => {
    const body = parseBody(reply, imitationSaveSchema, req.body);
    if (!body) return;
    const saved = imitationRepo.saveImitationProfile(db, body.draft);
    reply.code(201).send(saved);
  });

  app.get('/api/imitation-profiles', async () =>
    imitationRepo.listImitationProfiles(db).map((p) => ({ ...p, boundBooks: booksRepo.listBooksBoundToProfile(db, 'imitation', p.id) })),
  );

  app.delete('/api/imitation-profiles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!imitationRepo.deleteImitationProfile(db, id)) return reply.code(404).send({ error: 'not found' });
    reply.send({ ok: true });
  });

  app.put('/api/books/:bookId/imitation', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, imitationBindSchema, req.body);
    if (!body) return;
    if (body.profileId !== null && !imitationRepo.getImitationProfile(db, body.profileId)) {
      return reply.code(404).send({ error: 'profile not found' });
    }
    booksRepo.setBookImitation(db, bookId, body.profileId);
    reply.send({ ok: true, imitationProfileId: body.profileId });
  });

  // ── 剧情蒸馏（DEC-2026-1120-03）：五端点沿仿写同构；注入面=blueprint-suggest planner 槽 plotReference ──
  app.post('/api/plot-profiles/analyze', async (req, reply) => {
    const body = parseBody(reply, plotAnalyzeSchema, req.body);
    if (!body) return;
    try {
      const draft = await analyzePlot({ db, provider }, body);
      reply.send({ draft });
    } catch (e) {
      reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.post('/api/plot-profiles', async (req, reply) => {
    const body = parseBody(reply, plotSaveSchema, req.body);
    if (!body) return;
    const saved = plotRepo.savePlotProfile(db, body.draft);
    reply.code(201).send(saved);
  });

  app.get('/api/plot-profiles', async () =>
    plotRepo.listPlotProfiles(db).map((p) => ({ ...p, boundBooks: booksRepo.listBooksBoundToProfile(db, 'plot', p.id) })),
  );

  app.delete('/api/plot-profiles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!plotRepo.deletePlotProfile(db, id)) return reply.code(404).send({ error: 'not found' });
    reply.send({ ok: true });
  });

  app.put('/api/books/:bookId/plot', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, plotBindSchema, req.body);
    if (!body) return;
    if (body.profileId !== null && !plotRepo.getPlotProfile(db, body.profileId)) {
      return reply.code(404).send({ error: 'profile not found' });
    }
    booksRepo.setBookPlotProfile(db, bookId, body.profileId);
    reply.send({ ok: true, plotProfileId: body.profileId });
  });

  // ── 人物光谱蒸馏（DEC-2026-1120-09）：五端点沿剧情同构；注入面=blueprint-suggest planner 槽 spectrumReference（drafter 红线不注入）──
  app.post('/api/spectrum-profiles/analyze', async (req, reply) => {
    const body = parseBody(reply, spectrumAnalyzeSchema, req.body);
    if (!body) return;
    try {
      const draft = await analyzeSpectrum({ db, provider }, body);
      reply.send({ draft });
    } catch (e) {
      reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.post('/api/spectrum-profiles', async (req, reply) => {
    const body = parseBody(reply, spectrumSaveSchema, req.body);
    if (!body) return;
    const saved = spectrumRepo.saveSpectrumProfile(db, body.draft);
    reply.code(201).send(saved);
  });

  app.get('/api/spectrum-profiles', async () =>
    spectrumRepo.listSpectrumProfiles(db).map((p) => ({ ...p, boundBooks: booksRepo.listBooksBoundToProfile(db, 'spectrum', p.id) })),
  );

  app.delete('/api/spectrum-profiles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!spectrumRepo.deleteSpectrumProfile(db, id)) return reply.code(404).send({ error: 'not found' });
    reply.send({ ok: true });
  });

  app.put('/api/books/:bookId/spectrum', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, spectrumBindSchema, req.body);
    if (!body) return;
    if (body.profileId !== null && !spectrumRepo.getSpectrumProfile(db, body.profileId)) {
      return reply.code(404).send({ error: 'profile not found' });
    }
    booksRepo.setBookSpectrumProfile(db, bookId, body.profileId);
    reply.send({ ok: true, spectrumProfileId: body.profileId });
  });

  // ── 世界观摘要蒸馏（L1 二阶段 #1）：五端点沿剧情同构；注入面=draft stable prose 装配槽（W-B 接线）──
  app.post('/api/worldview-digests/analyze', async (req, reply) => {
    const body = parseBody(reply, worldviewDigestAnalyzeSchema, req.body);
    if (!body) return;
    try {
      const draft = await analyzeWorldviewDigest({ db, provider }, body);
      reply.send({ draft });
    } catch (e) {
      reply.code(502).send({ error: (e as Error).message });
    }
  });

  app.post('/api/worldview-digests', async (req, reply) => {
    const body = parseBody(reply, worldviewDigestSaveSchema, req.body);
    if (!body) return;
    const saved = worldviewRepo.saveWorldviewDigestProfile(db, body.draft);
    reply.code(201).send(saved);
  });

  app.get('/api/worldview-digests', async () =>
    worldviewRepo.listWorldviewDigestProfiles(db).map((p) => ({ ...p, boundBooks: booksRepo.listBooksBoundToProfile(db, 'worldview', p.id) })),
  );

  app.delete('/api/worldview-digests/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!worldviewRepo.deleteWorldviewDigestProfile(db, id)) return reply.code(404).send({ error: 'not found' });
    reply.send({ ok: true });
  });

  app.put('/api/books/:bookId/worldview-digest', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    const body = parseBody(reply, worldviewDigestBindSchema, req.body);
    if (!body) return;
    if (body.profileId !== null) {
      const profile = worldviewRepo.getWorldviewDigestProfile(db, body.profileId);
      if (!profile) return reply.code(404).send({ error: 'profile not found' });
      if (profile.sourceHash !== createHash('sha256').update(book.description).digest('hex')) {
        return reply.code(409).send({ error: 'worldview description changed since distill; re-analyze before bind' });
      }
    }
    booksRepo.setBookWorldviewDigest(db, bookId, body.profileId);
    reply.send({ ok: true, worldviewDigestId: body.profileId });
  });

  // ── 融合门张力对照（Task-03；POST analyze 无写；降级可见钉：恒 200，绝不 500 阻断确认）──
  app.post('/api/books/:bookId/fusion-gate/analyze', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    // 空 body schema：不收字段，全部服务端取数
    if (!parseBody(reply, fusionGateAnalyzeSchema, req.body)) return;

    // 坏 JSON 容错：rulesText 取不到即空串，不抛（与 style/merge.ts:118 同形）
    const styleRulesText = (row: { rules_json: string }): string => {
      try {
        const data = JSON.parse(row.rules_json) as { rulesText?: string };
        return typeof data.rulesText === 'string' ? data.rulesText : '';
      } catch {
        return '';
      }
    };

    // bound=绑定现状：主辅档案 rulesText + 三类已绑 structure
    const boundStyles: Array<{ name: string; rulesText: string }> = [];
    const binding = booksRepo.getBookStyleBinding(db, bookId);
    if (binding) {
      for (const profileId of [binding.primaryProfileId, ...binding.auxProfileIds]) {
        const row = db
          .prepare('SELECT id, name, rules_json FROM style_profiles WHERE id = ?')
          .get(profileId) as { id: string; name: string; rules_json: string } | undefined;
        if (row) {
          boundStyles.push({ name: row.name, rulesText: styleRulesText(row) });
        }
      }
    }

    // 三类 planner 档案：已绑取详情，候选取全局列表（cap 与截断由 buildTensionPrompt 钉）
    const plannerSources = [
      {
        kind: 'plot' as const,
        boundId: book.plotProfileId,
        get: (id: string) => plotRepo.getPlotProfile(db, id),
        list: () => plotRepo.listPlotProfiles(db),
      },
      {
        kind: 'spectrum' as const,
        boundId: book.spectrumProfileId,
        get: (id: string) => spectrumRepo.getSpectrumProfile(db, id),
        list: () => spectrumRepo.listSpectrumProfiles(db),
      },
      {
        kind: 'imitation' as const,
        boundId: book.imitationProfileId,
        get: (id: string) => imitationRepo.getImitationProfile(db, id),
        list: () => imitationRepo.listImitationProfiles(db),
      },
    ];
    const boundPlanner: Array<{ kind: 'plot' | 'spectrum' | 'imitation'; name: string; structure: string }> = [];
    const candidatePlanner: Array<{ kind: 'plot' | 'spectrum' | 'imitation'; name: string; structure: string }> = [];
    for (const source of plannerSources) {
      if (source.boundId) {
        const p = source.get(source.boundId);
        if (p) boundPlanner.push({ kind: source.kind, name: p.name, structure: p.structure.join('\n') });
      }
      for (const p of source.list()) {
        candidatePlanner.push({ kind: source.kind, name: p.name, structure: p.structure.join('\n') });
      }
    }

    // candidates=全局 style_profiles rules_json
    const candidateStyles: Array<{ name: string; rulesText: string }> = [];
    const styleRows = db
      .prepare('SELECT name, rules_json FROM style_profiles ORDER BY created_at DESC')
      .all() as Array<{ name: string; rules_json: string }>;
    for (const row of styleRows) candidateStyles.push({ name: row.name, rulesText: styleRulesText(row) });

    // 无对照面即降级（诚实呈现，不凭空造张力行）
    const hasSurface =
      book.description.trim() !== '' ||
      book.outline.trim() !== '' ||
      boundStyles.length + boundPlanner.length + candidateStyles.length + candidatePlanner.length > 0;
    if (!hasSurface) {
      return reply.send({ rows: [], degraded: true, degradeReason: '无对照面（简介/大纲与档案均为空），本次未做张力对照' });
    }

    const prompt = buildTensionPrompt({
      description: book.description,
      outline: book.outline,
      boundStyles,
      boundPlanner,
      candidateStyles,
      candidatePlanner,
    });
    try {
      const plannerCap = resolveRole(config, 'planner'); // S0-D（bug③）：预算/上限按角色解析，不再直读 local 档（S1-B：扩 try 覆盖解析）
      const analyzer = state.plannerProvider ?? createRoleProvider(config, 'planner');
      // summarize 步缝（同 routes.ts:458 planner 缝形态）；超时/抛错在下方 catch 统一降级
      const completion = await analyzer.complete({
        system: '【硬规则】你是长篇小说的融合编辑，只输出张力行协议（TENSION: 六段竖线分隔）；不要输出 JSON、markdown 代码块或任何解释。',
        user: prompt,
        temperature: plannerCap.temperature ?? 0.3, // S1-B 收编
        topP: plannerCap.topP ?? 0.9, // S1-B 收编
        maxOutputTokens: plannerCap.maxOutput,
        timeoutMs: plannerCap.timeoutMs ?? 120000, // S1-B 收编
        meta: { step: 'summarize' },
      });
      const { rows, invalid } = parseTensionRows(completion.text);
      if (rows.length === 0) {
        return reply.send({
          rows: [],
          degraded: true,
          degradeReason:
            invalid > 0
              ? `模型输出无有效张力协议行（丢弃非法行 ${invalid} 条），本次未做张力对照`
              : '模型输出无张力协议行，本次未做张力对照',
        });
      }
      // 占比= 落点随 weights 退役恒归 none（DEC-2026-1129-01④）：行保留呈现冲突，仅无把手；
      // profileName 映射层已退役，TensionRow 与 TensionRowDto 同形，直发即可
      return reply.send({ rows, degraded: false });
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile=配置缺失，503 优先于 degraded 降级
      return reply.send({ rows: [], degraded: true, degradeReason: `张力对照调用失败：${(e as Error).message}` });
    }
  });

  // ── 融合门状态与确认（Task-04；GET 无写三态 / POST 单事务批量写）──
  // 注入面组装（GET gate / POST confirm 共用）：恒取库内现状，不读活档案（指纹钉）
  const buildInjectionFace = (bookId: string, book: booksRepo.Book): InjectionFace => ({
    description: book.description,
    styleBinding: booksRepo.getBookStyleBinding(db, bookId),
    styleFewshotOn: book.styleFewshotOn,
    styleSnapshotJson: book.styleSnapshotJson,
    plotProfileId: book.plotProfileId,
    spectrumProfileId: book.spectrumProfileId,
    imitationProfileId: book.imitationProfileId,
  });

  // A 类行载体：五类文本拼接（listCharacters / book.outline / 章蓝图 goal / 伏笔 description /
  // 已绑 style_sources.text 按 source_hash）——只供片段级判定，绝不回流解析输入（N1）
  const buildCarriers = (bookId: string, book: booksRepo.Book, binding: booksRepo.StyleBinding | null): FusionCarriers => {
    const styleSourcesText = binding
      ? [binding.primaryProfileId, ...binding.auxProfileIds]
          .map((id) => db.prepare('SELECT source_hash FROM style_profiles WHERE id = ?').get(id) as { source_hash: string } | undefined)
          .filter((r): r is { source_hash: string } => r !== undefined)
          .map((r) => (db.prepare('SELECT text FROM style_sources WHERE source_hash = ?').get(r.source_hash) as { text: string } | undefined)?.text ?? '')
          .filter((t) => t !== '')
          .join('\n')
      : '';
    return {
      charactersText: booksRepo.listCharacters(db, bookId).map((c) => c.baseSetting).join('\n'),
      outlineText: book.outline,
      blueprintGoalsText: chaptersRepo.listChapters(db, bookId).map((c) => c.blueprint?.goal ?? '').filter((t) => t !== '').join('\n'),
      foreshadowingsText: continuityRepo.listForeshadowings(db, bookId).map((f) => f.description).join('\n'),
      styleSourcesText,
    };
  };

  app.get('/api/books/:bookId/fusion-gate', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });

    const face = buildInjectionFace(bookId, book);
    const fingerprint = injectionFaceFingerprint(face);
    const stored = booksRepo.parseGenGate(book.genGateJson);
    // 指纹未变即直通（含 suppress 写过的指纹）；取消零写零指纹 → 下次必重弹
    if (stored && stored.fingerprint === fingerprint) {
      return reply.send({ action: 'pass', fingerprint });
    }

    // show：归档存在则按 imports 归档重解析出 A 类行；无归档书 aClass 空仍 show（规格泛型：非 MD 书也过门）
    let aClass: ReturnType<typeof computeFusionRows>['rows'] = [];
    let previewDescription = '';
    let headWindowWarn = false;
    let hasArchive = false;
    const archivePath = path.join(config.dataDir, 'imports', `${bookId}-settings.md`);
    if (fs.existsSync(archivePath)) {
      const raw = await fs.promises.readFile(archivePath, 'utf8');
      const sections = splitCompendiumSections(raw).map((s) => ({
        heading: s.heading,
        level: s.level,
        lines: refineForDescription(s.lines.join('\n')).split('\n'),
      }));
      const consumedHeadings = parseSettingsCompendium(raw).consumedSections ?? [];
      const result = computeFusionRows({
        description: book.description,
        sections,
        consumedHeadings,
        carriers: buildCarriers(bookId, book, face.styleBinding),
      });
      aClass = result.rows;
      previewDescription = result.previewDescription;
      headWindowWarn = result.headWindowWarn;
      hasArchive = true;
    }
    const profileNames: Record<string, string> = {};
    const styleBinding = face.styleBinding;
    if (styleBinding) {
      for (const id of [styleBinding.primaryProfileId, ...styleBinding.auxProfileIds]) {
        const row = db.prepare('SELECT name FROM style_profiles WHERE id = ?').get(id) as { name: string } | undefined;
        if (row) profileNames[id] = row.name;
      }
    }
    if (book.plotProfileId) {
      const name = plotRepo.getPlotProfile(db, book.plotProfileId)?.name;
      if (name !== undefined) profileNames[book.plotProfileId] = name;
    }
    if (book.spectrumProfileId) {
      const name = spectrumRepo.getSpectrumProfile(db, book.spectrumProfileId)?.name;
      if (name !== undefined) profileNames[book.spectrumProfileId] = name;
    }
    if (book.imitationProfileId) {
      const name = imitationRepo.getImitationProfile(db, book.imitationProfileId)?.name;
      if (name !== undefined) profileNames[book.imitationProfileId] = name;
    }
    reply.send({
      action: 'show',
      fingerprint,
      aClass,
      previewDescription,
      headWindowWarn,
      hasArchive,
      binding: {
        styleBinding: face.styleBinding,
        styleFewshotOn: book.styleFewshotOn,
        snapshotPresent: book.styleSnapshotJson !== null,
        plotProfileId: book.plotProfileId,
        spectrumProfileId: book.spectrumProfileId,
        imitationProfileId: book.imitationProfileId,
        // profileNames 不入指纹（展示用查名，fingerprint.ts 注入面七键不含）
        profileNames,
      },
    });
  });

  app.post('/api/books/:bookId/fusion-gate/confirm', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    const parsed = parseBody(reply, fusionGateConfirmSchema, req.body);
    if (parsed === null) return;
    const face = buildInjectionFace(bookId, book);
    const { fingerprint: clientFingerprint, ...decisions }: ConfirmDecisions & { fingerprint?: string } = parsed ?? {};
    if (clientFingerprint !== undefined && clientFingerprint !== injectionFaceFingerprint(face)) {
      return reply.code(409).send({ error: '参考资料已变动，本次确认内容过期，请重新打开确认门', reason: 'stale-fingerprint' });
    }
    try {
      const outcome = applyFusionConfirm(db, bookId, decisions, face);
      reply.send({ results: outcome.results, fingerprint: outcome.fingerprint });
    } catch (e) {
      // 事务已全回滚=零半写；指纹未写 → 下次 GET 仍 show
      reply.code(400).send({ error: (e as Error).message });
    }
  });

  app.post('/api/books/:bookId/chapters/:chapterNo/summarize', async (req, reply) => {
    const { bookId, chapterNo } = req.params as { bookId: string; chapterNo: string };
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const ch = chaptersRepo.getChapter(db, bookId, Number(chapterNo));
    if (!ch || !ch.currentVersionId) return reply.code(404).send({ error: 'not found' });
    const activeRun = db.prepare("SELECT id FROM runs WHERE book_id = ? AND status IN ('queued','running')").get(bookId) as { id: string } | undefined;
    if (activeRun) return reply.code(409).send({ error: 'book has active run' });
    const version = db.prepare('SELECT content FROM chapter_versions WHERE id = ?').get(ch.currentVersionId) as { content: string } | undefined;
    if (!version) return reply.code(404).send({ error: 'not found' });
    const ac = new AbortController();
    abortOnDisconnect(reply, ac);
    try {
      const provider = state.summarizerProvider ?? createRoleProvider(config, 'summarizer');
      const context = collectSummarizeContext(db, bookId, Number(chapterNo));
      const payload = await generateSummarize(
        { provider, config },
        {
          chapterNo: Number(chapterNo),
          finalContent: version.content,
          ...context,
          signal: ac.signal,
        },
      );
      const result: SummaryGenerateResultDto = { ...payload, baseVersionId: ch.currentVersionId };
      reply.send(result);
    } catch (e) {
      if (llmGuard(reply, e)) return; // S1-B：零 profile=配置缺失，503 优先于 502
      reply.code(502).send({ error: '摘要生成失败', reason: (e as Error).message });
    }
  });

  // 三项校验只放路由层：陈旧校验不得进共用 commitSummarize（流水线 finalize 前 currentVersionId 仍是旧值）
  app.post('/api/books/:bookId/chapters/:chapterNo/summarize/commit', async (req, reply) => {
    const { bookId, chapterNo } = req.params as { bookId: string; chapterNo: string };
    const body: SummaryCommitBody | null = parseBody(reply, summaryCommitSchema, req.body);
    if (body === null) return;
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    const ch = chaptersRepo.getChapter(db, bookId, Number(chapterNo));
    if (!ch || !ch.currentVersionId) return reply.code(404).send({ error: 'not found' });
    if (ch.currentVersionId !== body.baseVersionId) {
      return reply.code(409).send({ error: '章节版本已变动，请重新生成摘要', reason: 'stale-base-version' });
    }
    const activeRun = db.prepare("SELECT id FROM runs WHERE book_id = ? AND status IN ('queued','running')").get(bookId) as { id: string } | undefined;
    if (activeRun) return reply.code(409).send({ error: 'book has active run' });
    try {
      const unmatchedThreadTexts = new Set((body.unmatchedThreads ?? []).map((t) => t.text));
      const unmatchedCharacterNames = new Set((body.unmatchedCharacters ?? []).map((c) => c.name));
      commitSummarize(db, bookId, Number(chapterNo), {
        summary: body.summary,
        beats: body.beats,
        openThreads: body.threads.filter((t) => t.include || unmatchedThreadTexts.has(t.text)).map((t) => t.text),
        characterDeltas: body.states
          .filter((s) => s.include || unmatchedCharacterNames.has(s.name))
          .map((s) => ({ name: s.name, stateJson: s.stateJson })),
        unmatchedThreads: body.unmatchedThreads,
        unmatchedCharacters: body.unmatchedCharacters,
      });
      reply.send({ ok: true });
    } catch (e) {
      reply.code(400).send({ error: (e as Error).message });
    }
  });

  // ── versions ──
  app.get('/api/books/:bookId/chapters/:chapterNo/versions', async (req, reply) => {
    const { bookId, chapterNo } = req.params as { bookId: string; chapterNo: string };
    const chapter = chaptersRepo.getChapter(db, bookId, Number(chapterNo));
    if (!chapter) return reply.code(404).send({ error: 'not found' });
    reply.send({ currentVersionId: chapter.currentVersionId ?? null, versions: chaptersRepo.listVersions(db, chapter.id) });
  });

  app.get('/api/versions/:versionId', async (req, reply) => {
    const { versionId } = req.params as { versionId: string };
    const v = chaptersRepo.getVersion(db, versionId);
    if (!v) return reply.code(404).send({ error: 'not found' });
    reply.send(v);
  });

  app.post('/api/versions/:versionId/rollback', async (req, reply) => {
    const { versionId } = req.params as { versionId: string };
    const v = chaptersRepo.getVersion(db, versionId);
    if (!v) return reply.code(404).send({ error: 'not found' });
    chaptersRepo.setCurrentVersion(db, v.chapterId, versionId);
    reply.send({ ok: true, currentVersionId: versionId });
  });

  // B2 裁决①（DEC-2026-1116-01）四步：取版本 → 拦 current → 拦活 run 引用 → 删前快照 → 硬删留墓碑
  app.delete('/api/versions/:versionId', async (req, reply) => {
    const { versionId } = req.params as { versionId: string };
    const v = chaptersRepo.getVersion(db, versionId);
    if (!v) return reply.code(404).send({ error: 'not found' });
    const chapter = chaptersRepo.getChapterById(db, v.chapterId);
    if (!chapter) return reply.code(404).send({ error: 'not found' });
    if (chapter.currentVersionId === versionId) {
      return reply.code(409).send({ error: '当前版本不可删除（先回滚到其他版本）', reason: 'current' });
    }
    const active = chaptersRepo.findActiveRunRef(db, versionId);
    if (active) {
      return reply.code(409).send({ error: `版本被 ${active.status} 状态的运行引用，暂不可删除`, reason: 'run-active', runStatus: active.status });
    }
    // 快照先于删除事务（VACUUM INTO 不能在事务内）；目录沿用 queue.ts 的按书子目录惯例
    backupBookPredelete(db, chapter.bookId, path.join(config.dataDir, 'backups', chapter.bookId));
    chaptersRepo.deleteChapterVersionWithTombstone(db, versionId);
    reply.send({ ok: true });
  });

  // 删章（DEC-2026-1120-02）：按依赖序显式清理该章版本/运行步/摘要/人物状态；runs 头保留（报表降级已有）。
  // 活动 run（queued/running/paused）chapter_scope 覆盖该章 → 409（坏 scope JSON 保守视为覆盖）。
  app.delete('/api/books/:bookId/chapters/:chapterNo', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const chapterNo = Number((req.params as { chapterNo: string }).chapterNo);
    if (!Number.isInteger(chapterNo) || chapterNo <= 0) return reply.code(400).send({ error: '章号须为正整数' });
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    if (!chaptersRepo.getChapter(db, bookId, chapterNo)) return reply.code(404).send({ error: 'not found' });
    const activeRuns = db
      .prepare("SELECT id, status, chapter_scope_json FROM runs WHERE book_id = ? AND status IN ('queued','running','paused')")
      .all(bookId) as Array<{ id: string; status: string; chapter_scope_json: string }>;
    for (const r of activeRuns) {
      let covers = true;
      try {
        const scope = JSON.parse(r.chapter_scope_json) as { from: number; to: number };
        covers = chapterNo >= scope.from && chapterNo <= scope.to;
      } catch {
        /* 坏 JSON：保守视为覆盖 */
      }
      if (covers) {
        return reply.code(409).send({ error: `章节被 ${r.status} 状态的运行引用，暂不可删除`, reason: 'run-active', runId: r.id, runStatus: r.status });
      }
    }
    // 快照先于删除事务（VACUUM INTO 不能在事务内）
    backupBookPredelete(db, bookId, path.join(config.dataDir, 'backups', bookId));
    chaptersRepo.deleteChapterWithCleanup(db, bookId, chapterNo);
    reply.send({ ok: true });
  });

  // 版本 → 质检明细（B3 解释性）：qc 步 outputJson 已存 l0/l1/gate，按 output_version_id 反查
  app.get('/api/versions/:versionId/qc', async (req, reply) => {
    const { versionId } = req.params as { versionId: string };
    if (!chaptersRepo.getVersion(db, versionId)) return reply.code(404).send({ error: 'not found' });
    const rows = db
      .prepare("SELECT attempt, output_json FROM run_steps WHERE output_version_id = ? AND step = 'qc' AND status = 'done' ORDER BY attempt")
      .all(versionId) as Array<{ attempt: number; output_json: string }>;
    const attempts = rows.map((r) => {
      const oj = JSON.parse(r.output_json || '{}') as { l0?: object; l1?: object; gate?: { action?: string; reasons?: string[] } };
      return {
        attempt: r.attempt,
        l0: oj.l0 ?? {},
        l1: oj.l1 ?? {},
        gate: { action: oj.gate?.action ?? 'unknown', reasons: oj.gate?.reasons ?? [] },
      };
    });
    reply.send({ attempts });
  });

  // ── report / 选段重写（T30）──
  app.get('/api/runs/:runId/report', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const run = runsRepo.getRun(db, runId);
    if (!run) return reply.code(404).send({ error: 'not found' });
    const steps = runsRepo.listSteps(db, runId);
    const chapters: Array<{ chapterNo: number; steps: Array<{ step: string; attempt: number; ms: number; usage: { promptTokens: number; completionTokens: number }; versionDeleted?: boolean; versionId?: string }> }> = [];
    let totalMs = 0;
    let totalPrompt = 0;
    let totalCompletion = 0;
    const byChapter = new Map<string, typeof steps>();
    for (const st of steps) byChapter.set(st.chapterId, [...(byChapter.get(st.chapterId) ?? []), st]);
    for (const [chapterId, chSteps] of byChapter) {
      const ch = chaptersRepo.getChapterById(db, chapterId);
      const chapterNo = ch?.chapterNo ?? 0;
      const stepRows = chSteps.map((st) => {
        const ms = st.startedAt && st.endedAt ? new Date(st.endedAt).getTime() - new Date(st.startedAt).getTime() : 0;
        totalMs += ms;
        // B2：usage 解析序 outputJson.usage（draft/rewrite 自本卡起落）→ 版本 params.usage（历史）→ 零；
        // 版本行已被硬删 → 标 versionDeleted，报表不再依赖版本行存活
        let usage = { promptTokens: 0, completionTokens: 0 };
        let versionDeleted: boolean | undefined;
        const outV = st.outputVersionId ? chaptersRepo.getVersion(db, st.outputVersionId) : undefined;
        if (st.outputVersionId && !outV) versionDeleted = true;
        const oj = st.outputJson as { usage?: { promptTokens?: number; completionTokens?: number } } | undefined;
        const u = oj?.usage ?? (outV?.params as { usage?: { promptTokens?: number; completionTokens?: number } } | undefined)?.usage;
        if (u) usage = { promptTokens: u.promptTokens ?? 0, completionTokens: u.completionTokens ?? 0 };
        totalPrompt += usage.promptTokens;
        totalCompletion += usage.completionTokens;
        return { step: st.step, attempt: st.attempt, ms, usage, ...(versionDeleted ? { versionDeleted: true } : {}), ...(st.outputVersionId ? { versionId: st.outputVersionId } : {}) };
      });
      chapters.push({ chapterNo, steps: stepRows });
    }
    chapters.sort((a, b) => a.chapterNo - b.chapterNo);
    reply.send({ chapters, totals: { ms: totalMs, promptTokens: totalPrompt, completionTokens: totalCompletion } });
  });

  app.post('/api/versions/:versionId/rewrite-selection', async (req, reply) => {
    const { versionId } = req.params as { versionId: string };
    const body = parseBody(reply, rewriteSelectionSchema, req.body);
    if (!body) return;
    const v = chaptersRepo.getVersion(db, versionId);
    if (!v) return reply.code(404).send({ error: 'not found' });
    // 全文模式（DEC-2026-1120-01）：body 无 selection 键 → 指令作用于该版本整章正文
    const { selection, instruction } = body;
    const full = selection === undefined;
    const sourceText = full ? v.content : selection;
    if (full && countChars(v.content) === 0) {
      return reply.code(400).send({ error: '当前版本无正文', reason: 'empty-content' });
    }
    if (full && countChars(v.content) > FULL_TEXT_REWRITE_MAX_CHARS) {
      return reply.code(400).send({
        error: `全文 ${countChars(v.content)} 字超出单轮改写上限 ${FULL_TEXT_REWRITE_MAX_CHARS} 字，请改用选段重写（分段粘贴）或批量校对`,
        reason: 'fulltext-too-long',
      });
    }
    const chapter = chaptersRepo.getChapterById(db, v.chapterId)!;
    // 正文只走 original 槽、指令只走 task 槽：正文内嵌 task 槽（budget 500/head）会把【指令】截丢
    const target = full ? '全文' : '选段';
    const taskInstruction = `对上面的${target}按指令改写，只输出改写后的${target}文本。\n【指令】${instruction}`;
    const slots = [
      { name: 'hardRules', content: '', budgetChars: 500, stable: true, keep: 'head' as const },
      { name: 'original', content: sourceText, budgetChars: full ? FULL_TEXT_REWRITE_MAX_CHARS : 6000, stable: false, keep: 'head' as const },
      { name: 'task', content: taskInstruction, budgetChars: 500, stable: false, keep: 'head' as const },
    ];
    const assembled = assembleContext(slots, config.providers.local.contextWindow - config.providers.local.maxOutput - 500);
    const res = await createRoleProvider(config, 'rewriter').complete({
      system: assembled.system,
      user: assembled.user,
      temperature: 0.7,
      topP: 0.9,
      maxOutputTokens: config.providers.local.maxOutput,
      timeoutMs: config.timeouts.rewrite,
      meta: { step: 'rewrite', chapterNo: chapter.chapterNo },
    });
    const newVersion = chaptersRepo.appendChapterVersion(db, {
      chapterId: v.chapterId,
      kind: 'revised',
      content: res.text,
      runId: v.runId,
      model: config.providers.local.model,
      parentVersionId: v.id,
      params: {
        selectionRewrite: true,
        ...(full ? { fullText: true } : { selection }),
        instruction,
        usage: res.usage,
      },
    });
    reply.code(201).send(newVersion); // 不移动 current 指针
  });

  // ── export / search ──
  app.post('/api/books/:bookId/export', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const book = booksRepo.getBook(db, bookId);
    if (!book) return reply.code(404).send({ error: 'not found' });
    // C3 导出格式：query.format 枚举校验，缺省 txt（DEC-2026-1118-01 owner 令：默认不作 .md）
    const rawFormat = (req.query as { format?: string }).format ?? 'txt';
    const formats = ['chapters-md', 'combined-md', 'txt'] as const;
    if (!formats.includes(rawFormat as (typeof formats)[number])) {
      return reply.code(400).send({ error: `format 须为 ${formats.join('/')}` });
    }
    const outDir = path.join(config.dataDir, 'exports', safeSegment(book.title)); // 纯点号书名防目录越级（audit 2026-11-23 F-3）
    const result = await exportBook(db, bookId, outDir, rawFormat as (typeof formats)[number]);
    // D3 澄清（DEC-2026-1117-05）：回传落盘目录绝对路径，前端 toast 报位
    reply.send({ ...result, outDir: path.resolve(outDir) });
  });

  app.get('/api/books/:bookId/search', async (req, reply) => {
    const { bookId } = req.params as { bookId: string };
    const q = (req.query as { q?: string }).q ?? '';
    if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
    reply.send(searchChapters(db, bookId, q));
  });

  // ── settings ──
  app.get('/api/settings', async () => {
    const s = readSettingsFile();
    return {
      strataBaseUrl: s.STRATA_BASE_URL ?? '',
      strataModel: s.STRATA_MODEL ?? '',
      hasApiKey: Boolean(s.STRATA_API_KEY),
      cloudBaseUrl: s.INKFORGE_CLOUD_BASE_URL ?? '',
      cloudModel: s.INKFORGE_CLOUD_MODEL ?? '',
      hasCloudApiKey: Boolean(s.INKFORGE_CLOUD_API_KEY),
      configPath: configFilePath(),
    };
  });

  // S1-C：旧设置端点停用（旧 config.json 全生命周期只读不写，S1-A 钉死延续）
  app.put('/api/settings', async (_req, reply) => {
    reply.code(409).send({ error: '配置已迁移至 profile 体系（providers.json），旧设置端点停用' });
  });

  // 连接测试（owner 12-01 令）：用表单草稿值（缺省回落已存文件→env，与 loadConfig 合并序一致）临时打一次真连接；
  // 不落盘、不影响在跑 run。LM Studio 等本地端点填其 Anthropic 兼容地址（/api/v0 或 /api/v1 前缀）。
  app.post('/api/settings/test', async (req, reply) => {
    const body = parseBody(reply, settingsTestSchema, req.body ?? {});
    if (!body) return;
    const stored = readSettingsFile();
    const baseURL = body.strataBaseUrl?.trim() || stored.STRATA_BASE_URL || process.env.STRATA_BASE_URL;
    const model = body.strataModel?.trim() || stored.STRATA_MODEL || process.env.STRATA_MODEL;
    const apiKey = body.strataApiKey?.trim() || stored.STRATA_API_KEY || process.env.STRATA_API_KEY;
    if (!baseURL) return reply.code(400).send({ error: '端点地址为空：请先填写本地端点地址' });
    if (!model) return reply.code(400).send({ error: '模型名为空：请先填写模型名' });
    const cfg: ProviderConfig = {
      name: 'local',
      baseURL,
      apiKey: apiKey ?? '',
      model,
      contextWindow: 524288,
      maxOutput: 8192,
      supportsJsonSchema: false,
    };
    try {
      await createAnthropicProvider(cfg).complete({
        system: 'ping',
        user: 'ping',
        temperature: 0,
        topP: 1,
        maxOutputTokens: 1,
        timeoutMs: 10000,
        meta: { step: 'draft' },
      });
      reply.send({ ok: true, model });
    } catch (e) {
      const err = e as Error & { cause?: { code?: string; message?: string } };
      let msg = err.message;
      // undici 网络层失败只给笼统 "fetch failed"，把底层 cause（如 ECONNREFUSED）带上才可定位
      if (msg === 'fetch failed' && err.cause) {
        msg += `（${err.cause.code ?? err.cause.message ?? '网络层错误'}）`;
      }
      reply.code(502).send({ error: `连接失败：${msg}` });
    }
  });

  // ── 质量阈值（B3：app_meta 持久化，章级生效，改值不重启）──
  app.get('/api/settings/quality', async (req, reply) => {
    const stored = readScoreThreshold(db);
    reply.send({ scoreThreshold: stored ?? config.quality.scoreThreshold, isDefault: stored === undefined });
  });

  app.put('/api/settings/quality', async (req, reply) => {
    const body = parseBody(reply, qualityPutSchema, req.body ?? {});
    if (!body) return;
    writeScoreThreshold(db, body.scoreThreshold);
    reply.send({ saved: true, restartRequired: false });
  });

  // ── 落地分级词表（DEC-2026-1122-02：用户数据层，设置页可视化编辑）──
  // GET 展示「实际生效」的词表（resolve 解析序=用户文件>env>仓库默认），PUT 写用户文件；
  // 生效=下一次生成 run（chapter.ts 按章装载，非热切），进行中 run 不受影响。
  app.get('/api/landing-words', async () => {
    const p = resolveLandingWordsPath();
    const text = readLandingWordsUserFile(p);
    const parsed = parseLandingWordsText(text);
    return { text, counts: { h: parsed.h.length, l: parsed.l.length }, sections: parsed.sections, path: p };
  });

  app.put('/api/landing-words', async (req, reply) => {
    const body = parseBody(reply, landingWordsPutSchema, req.body ?? {});
    if (!body) return;
    const v = validateLandingWordsText(body.text);
    if (!v.ok) {
      reply.code(400).send({ error: v.error });
      return;
    }
    try {
      writeLandingWordsUserFile(body.text, ensureLandingWordsUserFile());
    } catch {
      reply.code(500).send({ error: '词表写入失败' });
      return;
    }
    const parsed = parseLandingWordsText(body.text);
    return { saved: true, counts: { h: parsed.h.length, l: parsed.l.length }, sections: parsed.sections };
  });

  // ── profiles（S1-C：providers.json 写入口；keyRef 只写不读回——响应/日志/错误消息三面零明文，掩码=hasKey 布尔）──
  /** B2-03：keyErrors 可选入参——仅 GET /api/profiles 传（解密失败行附 keyUnavailable+R8 固定文案）；POST/PUT 不传=形状零漂移。 */
  const profileView = (p: LlmProfile, keyErrors?: Record<string, string>): Record<string, unknown> => {
    const { keyRef, ...rest } = p;
    const view: Record<string, unknown> = { ...rest, hasKey: keyRef !== '' };
    const reason = keyErrors?.[p.id];
    if (reason !== undefined) {
      view.keyUnavailable = true;
      view.keyUnavailableReason = reason;
    }
    return view;
  };
  const mutateOrReply = (reply: FastifyReply, result: ProvidersFile | string, codeOverrides?: { notFound?: number; referenced?: number }): void => {
    if (typeof result === 'string') {
      if (codeOverrides?.notFound !== undefined && result.startsWith('profile 不存在')) {
        reply.code(codeOverrides.notFound).send({ error: result });
        return;
      }
      if (codeOverrides?.referenced !== undefined && result.startsWith('该 profile')) {
        reply.code(codeOverrides.referenced).send({ error: result });
        return;
      }
      reply.code(400).send({ error: result });
      return;
    }
    reply.send({ configVersion: result.configVersion });
  };

  app.get('/api/profiles', async () => {
    // B2-03：keyState 读——解密失败行附 keyUnavailable+reason（D-5 降级）；missing/invalid=零 profile 占位（与旧 ?? emptyProvidersFile() 零漂移）
    const { file, keyErrors } = readProvidersFileWithKeyState();
    return {
      profiles: file.profiles.map((p) => profileView(p, keyErrors)),
      roles: file.roles,
      configVersion: file.configVersion,
      configPath: providersFilePath(),
    };
  });

  app.post('/api/profiles', async (req, reply) => {
    const body = parseBody(reply, profilesPostSchema, req.body ?? {});
    if (!body) return;
    const result = mutateProvidersFile((f) => {
      const profile: LlmProfile = {
        id: `p_${randomUUID()}`,
        ...(body.presetId !== undefined ? { presetId: body.presetId } : {}),
        label: body.label,
        protocol: body.protocol,
        baseUrl: body.baseUrl,
        keyRef: body.keyRef ?? '',
        model: body.model,
        ...(body.overrides !== undefined ? { overrides: body.overrides } : {}),
      };
      return { ...f, profiles: [...f.profiles, profile] };
    });
    if (typeof result === 'string') return void reply.code(400).send({ error: result });
    const created = result.profiles[result.profiles.length - 1]!;
    reply.code(201).send({ ...profileView(created), effective: 'next_chapter' }); // S3-A R1：章边界热生效语义
  });

  app.put('/api/profiles/:id', async (req, reply) => {
    const body = parseBody(reply, profilesPutSchema, req.body ?? {});
    if (!body) return;
    const { id } = req.params as { id: string };
    const result = mutateProvidersFile((f) => {
      const idx = f.profiles.findIndex((p) => p.id === id);
      if (idx === -1) return `profile 不存在：${id}`;
      const existing = f.profiles[idx]!;
      const updated: LlmProfile = {
        ...existing,
        ...(body.presetId !== undefined ? { presetId: body.presetId } : {}),
        label: body.label,
        protocol: body.protocol,
        baseUrl: body.baseUrl,
        keyRef: body.keyRef === undefined ? existing.keyRef : body.keyRef, // 缺省=不改动既有 key（只写语义）；''=清除
        model: body.model,
        ...(body.overrides !== undefined ? { overrides: body.overrides } : {}),
      };
      const profiles = [...f.profiles];
      profiles[idx] = updated;
      return { ...f, profiles };
    });
    if (typeof result === 'string') return void mutateOrReply(reply, result, { notFound: 404 });
    const updated = result.profiles.find((p) => p.id === id)!;
    reply.send({ ...profileView(updated), effective: 'next_chapter' }); // S3-A R1
  });

  app.delete('/api/profiles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = mutateProvidersFile((f) => {
      if (!f.profiles.some((p) => p.id === id)) return `profile 不存在：${id}`;
      const referenced =
        f.roles.defaultProfileId === id || Object.values(f.roles.overrides ?? {}).some((ov) => ov?.profileId === id);
      if (referenced) return '该 profile 被角色绑定引用，请先解绑';
      return { ...f, profiles: f.profiles.filter((p) => p.id !== id) };
    });
    if (typeof result === 'string') return void mutateOrReply(reply, result, { notFound: 404, referenced: 409 });
    reply.send({ ok: true, effective: 'next_chapter' }); // S3-A R1
  });

  // S2-A：模型发现（只读，零写 providers.json；D5''：数据源=readProvidersFile，不依赖 config.json STRATA_*）
  app.get('/api/profiles/:id/models', async (req, reply) => {
    const { id } = req.params as { id: string };
    const file = readProvidersFile() ?? emptyProvidersFile();
    const profile = file.profiles.find((p) => p.id === id);
    if (!profile) return void reply.code(404).send({ error: `profile 不存在：${id}` });
    try {
      const result = await listModels({ baseUrl: profile.baseUrl, keyRef: profile.keyRef }, 10000, profile.protocol); // S4-D：传协议
      return result;
    } catch (e) {
      const message = e instanceof Error ? e.message : '模型发现失败'; // D4''：文案零 key
      return void reply.code(502).send({ error: message });
    }
  });

  // S2-B：双层连接测试（只读，零写 providers.json、零落盘；testProfile 全捕获不 throw——真测失败也 200 数据，D5B）
  app.post('/api/profiles/:id/test', async (req, reply) => {
    const { id } = req.params as { id: string };
    const file = readProvidersFile() ?? emptyProvidersFile();
    const profile = file.profiles.find((p) => p.id === id);
    if (!profile) return void reply.code(404).send({ error: `profile 不存在：${id}` });
    try {
      return await testProfile(profile);
    } catch (e) {
      const message = e instanceof Error ? e.message : '连接测试失败'; // 兜底意外异常（D5B）；文案零 key
      return void reply.code(502).send({ error: message });
    }
  });

  app.put('/api/roles', async (req, reply) => {
    const body = parseBody(reply, rolesPutSchema, req.body ?? {});
    if (!body) return;
    const result = mutateProvidersFile((f) => ({ ...f, roles: body }));
    if (typeof result === 'string') return void reply.code(400).send({ error: result });
    reply.send({ roles: result.roles, configVersion: result.configVersion, effective: 'next_chapter' }); // S3-A R1
  });

  // S3-A R3：两进程版本对账只读端点——serviceConfigVersion 活读 providers.json（PUT 后即新），workerConfigVersion 读 app_meta（worker 章边界追平前=null/旧值）
  app.get('/api/runtime-config', async () => {
    const row = db.prepare("SELECT value FROM app_meta WHERE key='worker_config_version'").get() as { value: string } | undefined;
    const workerVersion = row ? Number(row.value) : null;
    return {
      serviceConfigVersion: readProvidersFile()?.configVersion ?? config.llm.configVersion,
      workerConfigVersion: workerVersion !== null && Number.isFinite(workerVersion) ? workerVersion : null,
    };
  });
}

function parseBody<T extends z.ZodTypeAny>(reply: FastifyReply, schema: T, body: unknown): z.infer<T> | null {
  try {
    return schema.parse(body) as z.infer<T>;
  } catch (e) {
    // 400 人话化（owner 反馈：zod 原始 issue JSON 数组不可读）：逐 issue「path: message」分号连接
    const zerr = e as z.ZodError;
    const detail = zerr?.issues?.map((i) => `${i.path.length > 0 ? i.path.join('.') : '(body)'}: ${i.message}`).join('；');
    reply.code(400).send({ error: `请求参数不合法：${detail ?? zerr.message}` });
    return null;
  }
}
