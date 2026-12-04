// 并发迁移子进程（回归测试 fixture）：对给定库文件跑一次 openDb+migrate，成功退出码 0，炸了非 0。
import { openDb } from '../../../src/db/open';
import { migrate } from '../../../src/db/migrate';

const db = openDb(process.argv[2] as string);
migrate(db);
console.log('ok', String(db.pragma('user_version', { simple: true })));
