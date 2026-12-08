import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * CI hermetic fixture 词表（v0.3.0 CI run 48038130450 红首发发现）：
 * 契约六源 landingWords 经 resolveLandingWordsPath()——owner 机有 apps/server/data/landing-words.txt
 * （+ 旧 ~/.inkforge 位 ensure 只拷迁移），runner 两者皆无，回落出厂默认模板（全注释 0 词）
 * → collect.ts:48 ContractSourceError；chapter.ts 管线空词池亦致行为漂移
 * （memory.test resume 实证：词池非空即愈、内容不敏感——owner 风格/中性双 fixture 均 6/6 绿）。
 * 中性词沿 l0.test LW 先例（1301 纪律：不引真实词表内容）。
 *
 * 用法：模块顶层 `const wordsFixture = useLandingWordsFixture();` + afterAll `wordsFixture.restore()`。
 * restore() 还原 env 原态——防泄漏进 landing-words.test 等自管 env 测试文件（其 afterEach 会 delete，
 * 但用例②③④经 userEnv:undefined 回落读 ambient env，泄漏即污染）。
 */
export function useLandingWordsFixture(): { restore: () => void } {
  const fixturePath = path.join(os.tmpdir(), 'inkforge-vitest-landing-words-fixture.txt');
  try {
    if (!fs.existsSync(fixturePath)) {
      fs.writeFileSync(
        fixturePath,
        '# vitest 封闭 fixture 词表（中性词，沿 l0.test LW 先例）\n[H]\n玉佩光\n[L]\n窗棂摇\n',
        'utf8',
      );
    }
  } catch {
    /* 并发 worker 竞争：只要最终存在即可（沿 setup.env.ts providers blocker 同款手法） */
  }
  const saved = process.env.INKFORGE_LANDING_WORDS_USER_PATH;
  process.env.INKFORGE_LANDING_WORDS_USER_PATH = fixturePath;
  return {
    restore: () => {
      if (saved === undefined) delete process.env.INKFORGE_LANDING_WORDS_USER_PATH;
      else process.env.INKFORGE_LANDING_WORDS_USER_PATH = saved;
    },
  };
}