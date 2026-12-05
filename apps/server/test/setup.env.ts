// 测试封闭性：loadConfig 会合并设置文件（configFilePath() 默认 ~/.inkforge/config.json）。
// 该文件是装机/设置页写入面（DEC-2026-1112-02），若不隔离，宿主家目录的写入会污染测试，测试写入也会污染宿主。
// 每个测试文件 worker 启动时重设（settings.test 自管变量后的 delete 由下一文件的 setup 覆盖兜底）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.INKFORGE_CONFIG_FILE = path.join(os.tmpdir(), 'inkforge-vitest-settings.json');

// S1-A 测试封闭性：loadConfig 在 providers.json 缺失时会迁移并落盘（providersFilePath() 默认=上面 config 文件同目录，
// 即所有 vitest worker 共享的 tmpdir——一次迁移落盘会被其他 worker 读到，造成跨文件/跨 env 污染）。
// 故把 INKFORGE_PROVIDERS_FILE 指到「父路径是普通文件」的路径：读恒 null（走迁移内存态）、写恒失败（writeError 兜底），
// 零落盘、零跨用例污染；需要真实读写的迁移测试在各自用例内自行指向独立 tmp 并测毕恢复。
const providersBlocker = path.join(os.tmpdir(), 'inkforge-vitest-providers-blocker');
if (!fs.existsSync(providersBlocker)) {
  try {
    fs.writeFileSync(providersBlocker, '');
  } catch {
    /* 并发 worker 竞争：只要最终存在即可 */
  }
}
process.env.INKFORGE_PROVIDERS_FILE = path.join(providersBlocker, 'providers.json');
