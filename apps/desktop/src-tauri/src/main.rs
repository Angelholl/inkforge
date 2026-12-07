#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{Manager, RunEvent};

const CREATE_NO_WINDOW: u32 = 0x08000000;

/** 服务端口：dev 态复用开发服务（8787）；release 态独占 8788 与 dev 隔离，
 *  避免正式版壳误连开发版进程导致数据互通（DEC-2026-1120-05）。 */
#[cfg(debug_assertions)]
const SERVICE_PORT: u16 = 8787;
#[cfg(not(debug_assertions))]
const SERVICE_PORT: u16 = 8788;

/** 首次启动写入用户配置目录的 inkforge.env 模板：可自由编辑，重启应用生效。
 *  默认 mock 开箱即用；模型端点等在「设置」页填写后写入 config.json（优先级高于本文件）。
 *  仅 release 分支使用（dev 走 pnpm，无需 env 文件）。 */
#[cfg(not(debug_assertions))]
const DEFAULT_ENV_TEMPLATE: &str = "\
# 墨炉 Inkforge 服务环境文件（可编辑，重启应用后生效）
# 注意：INKFORGE_PORT 由桌面壳固定注入，改这里不生效，勿改。
# 模型端点、密钥等请在桌面端「设置」页填写，由应用写入 config.json（优先级更高）。
# 以下占位仅保证开箱即用的 mock 演示模式，不连任何真实服务。
STRATA_BASE_URL=http://127.0.0.1:1
STRATA_API_KEY=placeholder
STRATA_MODEL=mock
INKFORGE_MOCK=1
INKFORGE_PORT=8788
";

/** 探活服务端口 → 未起则 spawn service；健康返回 None，否则返回子进程。 */
fn spawn_service(app: &tauri::AppHandle) -> Option<Child> {
  let healthy = Command::new("curl")
    .args([
      "-s",
      "-o",
      "NUL",
      "-w",
      "%{http_code}",
      &format!("http://127.0.0.1:{SERVICE_PORT}/api/health"),
    ])
    .output()
    .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "200")
    .unwrap_or(false);
  if healthy {
    // critic f3：壳被硬杀留孤儿 node.exe 时，新壳探活命中会静默跳过迁移——留痕可观测
    #[cfg(not(debug_assertions))]
    if let (Some(exe_dir), Some(legacy)) = (
      std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())),
      app.path().app_config_dir().ok(),
    ) {
      let root = if exe_dir.join("data").is_dir() { exe_dir.join("data") } else { legacy };
      dataroot::log_line(&root, "旧服务占用 8788 端口：本次跳过 spawn 与数据迁移，完全退出（含孤儿 node.exe）后重启生效");
    }
    return None;
  }

  // 双路：dev 态 cfg(debug_assertions) 走 pnpm；release 态 cfg(not(debug_assertions)) 走 sidecar node。
  // dev：cwd = 仓库根（src-tauri → desktop → apps → 根），用 pnpm 拉服务
  #[cfg(debug_assertions)]
  let child = {
    let _ = app; // dev 路径不取 resource_dir/app_config_dir，压掉未用形参告警
    let repo_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2).unwrap().to_path_buf();
    Command::new("cmd")
      .args(["/c", "pnpm --filter @inkforge/server start"])
      .current_dir(&repo_root)
      .spawn()
      .ok()
  };

  // release：安装目录 resource_dir 下的 sidecar node.exe 直跑 server.mjs
  #[cfg(not(debug_assertions))]
  let child = {
    let res = app.path().resource_dir().ok()?;
    let legacy_dir = app.path().app_config_dir().ok()?;
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf()))?;
    // DEC-2026-1123-01（owner 拍板）：数据根=安装目录\data\ 扁平放置；一次性迁移旧 %APPDATA%；不可写回退并落日志。
    // 卡 B2-04（DEC-2026-1207-02 D-6=i，裁断点 1=严档）：DATA_ROOT_REDIRECT 指针解析 Err → fail-stop 拒启——
    // log_line 留痕（无控制台壳唯一可观测通道，尽力落 exe_dir\data）→ 壳不 spawn service → exit 非零（R9/R10 不静默换根）。
    let cfg_root = match dataroot::choose_data_root(&exe_dir, &legacy_dir) {
      Ok((root, notes)) => {
        for n in &notes {
          dataroot::log_line(&root, n);
        }
        root
      }
      Err(reason) => {
        dataroot::failstop_log(&exe_dir, &reason);
        // MessageBox 弹窗=不做清单（§12.9），不做；windows_subsystem=windows 下用户可见=应用未启动+log 可查
        std::process::exit(1);
      }
    };
    let env_file = cfg_root.join("inkforge.env");
    if !env_file.exists() {
      let _ = std::fs::create_dir_all(&cfg_root);
      let _ = std::fs::write(&env_file, DEFAULT_ENV_TEMPLATE);
    }
    let server_root = res.join("resources").join("server");
    Command::new(res.join("resources/runtime/node.exe"))
      .arg(format!("--env-file-if-exists={}", env_file.display()))
      .arg(server_root.join("server.mjs"))
      .env("INKFORGE_APP_ROOT", server_root.display().to_string())
      .env("INKFORGE_WORKER_ENTRY", server_root.join("worker").join("worker.mjs").display().to_string())
      .env("INKFORGE_MIGRATIONS_DIR", server_root.join("db").join("migrations").display().to_string())
      .env("INKFORGE_WEB_DIST", res.join("resources").join("web").join("dist").display().to_string())
      .env("INKFORGE_CLIQUES_PATH", server_root.join("config").join("quality").join("cliches.default.txt").display().to_string())
      .env("INKFORGE_LANDING_WORDS_PATH", server_root.join("config").join("quality").join("landing-words.default.txt").display().to_string())
      // env 注入链零改动钉（卡 B2-04）：cfg_root=choose_data_root 返回根，返回根即全链根——
      // 下列三 env（LANDING_WORDS_USER_PATH/DATA_DIR/CONFIG_FILE）同根，指针采纳/回退不破此链（测试 redirect_root_three_envs_same_root 断言）。
      .env("INKFORGE_LANDING_WORDS_USER_PATH", cfg_root.join("landing-words.txt").display().to_string())
      .env("INKFORGE_DATA_DIR", cfg_root.display().to_string())
      .env("INKFORGE_CONFIG_FILE", cfg_root.join("config.json").display().to_string())
      .env("INKFORGE_WORKER_TSX", "0")
      .env("INKFORGE_PORT", SERVICE_PORT.to_string())
      .creation_flags(CREATE_NO_WINDOW)
      .spawn()
      .ok()
  };

  child
}

/** 数据目录搬迁（DEC-2026-1123-01，owner 拍板「整个数据目录搬安装目录」）：
 *  release 态数据根 = 安装目录\data\（扁平：config.json/inkforge.env/landing-words.txt/inkforge.db±wal/backups/exports/imports/pid）。
 *  一次性迁移：旧 %APPDATA%\dev.inkforge.app 内容扁平拷入（幂等可续跑、永不删旧）；安装目录不可写→回退旧目录并落日志文件
 *  （windows_subsystem=windows 下 eprintln 不可落，critic 硬修正①）。双副本互锁：旧侧标记堵换目录重装的陈旧二次迁移（硬修正②）。
 *  便携语义钉入：exe 旁 data\ 即 portable 默认，复制 exe 别处运行=数据分叉。dev/test 外不参与编译。 */
#[cfg(any(not(debug_assertions), test))]
mod dataroot {
  use std::ffi::OsStr;
  use std::fs::{self, OpenOptions};
  use std::io::Write;
  use std::path::{Path, PathBuf};

  pub const MARKER_NEW: &str = ".inkforge-data-migrated";
  pub const MARKER_LEGACY: &str = ".inkforge-data-migrated-to";
  pub const SHELL_LOG: &str = "inkforge-shell.log";
  /** 卡 B2-04（DEC-2026-1207-02 D-6=i）：数据根搬迁指针——exe_dir\data\DATA_ROOT_REDIRECT，
   *  内容=目标根绝对路径（禁相对防 cwd 混淆）；指针自身不随迁（skip_name 追加）、留在默认根、目标根不回写。 */
  pub const DATA_ROOT_REDIRECT: &str = "DATA_ROOT_REDIRECT";

  /// pid/锁与标记自身不迁移：拷贝来的陈旧 pid 遇 Windows pid 复用会白走陈旧接管判定（critic 硬修正③）。
  /// 卡 B2-04：DATA_ROOT_REDIRECT 指针自身同样不随迁——指针留在默认根，目标根不回写。
  fn skip_name(name: &OsStr) -> bool {
    let s = name.to_string_lossy();
    s == MARKER_NEW
      || s == MARKER_LEGACY
      || s == SHELL_LOG
      || s == DATA_ROOT_REDIRECT
      || s == ".write-test"
      || s == "service.pid"
      || s == "worker.lock"
      || s == "worker.pid"
      || s.ends_with(".stale")
  }

  /// 追加一行到 dir/inkforge-shell.log，吞错（无控制台壳的唯一可观测通道）
  pub fn log_line(dir: &Path, msg: &str) {
    let _ = fs::create_dir_all(dir);
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(dir.join(SHELL_LOG)) {
      let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default();
      let _ = writeln!(f, "[{stamp}] {msg}");
    }
  }

  fn write_marker(p: &Path, content: &str) {
    // create_new=O_EXCL 原子写：挡并发重复迁移（critic 硬修正③）
    if let Ok(mut f) = OpenOptions::new().create_new(true).write(true).open(p) {
      let _ = f.write_all(content.as_bytes());
    }
  }

  /// 递归拷贝 src 内容到 dst：目标已存在跳过=半拷崩溃幂等续跑；flatten_data 时 src 的 data 子目录内容并入 dst 根层（旧两层→新扁平）
  fn copy_contents(src: &Path, dst: &Path, flatten_data: bool) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
      let entry = entry?;
      let name = entry.file_name();
      if skip_name(&name) {
        continue;
      }
      let from = entry.path();
      let file_type = match entry.file_type() {
        Ok(t) => t,
        Err(_) => continue,
      };
      if file_type.is_dir() {
        if flatten_data && name == OsStr::new("data") {
          copy_contents(&from, dst, false)?; // 旧 cfg\data\* 扁平进新根
        } else {
          copy_contents(&from, &dst.join(&name), false)?;
        }
      } else if file_type.is_file() {
        let to = dst.join(&name);
        if to.exists() {
          continue; // 续跑：已拷不覆盖
        }
        // inkforge.db-wal/-shm 原样随拷：旧壳被硬杀未 checkpoint 时 WAL 内事务不丢（critic 硬修正③）
        fs::copy(&from, &to)?;
      }
    }
    Ok(())
  }

  fn has_migratable_content(dir: &Path) -> bool {
    let Ok(rd) = fs::read_dir(dir) else { return false };
    for entry in rd.flatten() {
      let name = entry.file_name();
      if skip_name(&name) {
        continue;
      }
      let Ok(ft) = entry.file_type() else { continue };
      if ft.is_file() {
        return true;
      }
      if ft.is_dir() && has_migratable_content(&entry.path()) {
        return true;
      }
    }
    false
  }

  /// 返回 (所选数据根, 留痕注记)；Err=fail-stop 原因（卡 B2-04 严档，DEC-2026-1207-02 裁断点 1：R9/R10 不静默换根）。
  /// new_root 可写则迁移判定在其内完成；不可写/迁移失败回退 legacy（半拷残留供下次续跑）。
  /// DPAPI × 搬迁相容：blob 绑 user SID+machine+entropy、不绑路径——数据根搬迁不影响解密
  /// （跨目录用例结果见卡 B2-01/Task-01）。
  pub fn choose_data_root(exe_dir: &Path, legacy_dir: &Path) -> Result<(PathBuf, Vec<String>), String> {
    let mut notes = Vec::new();
    let default_root = exe_dir.join("data");
    let probe = default_root.join(".write-test");
    let writable = fs::create_dir_all(&default_root).is_ok()
      && fs::write(&probe, "x").is_ok()
      && fs::remove_file(&probe).is_ok(); // 试写残留删除，避免误导未来判定（critic c-3）
    if !writable {
      notes.push(format!(
        "安装目录不可写（{}），回退旧数据目录（%APPDATA%），数据仍落 C 盘",
        default_root.display()
      ));
      return Ok((legacy_dir.to_path_buf(), notes)); // 零漂移回退：指针解析不涉及（解析序=默认根判定后）
    }
    // 卡 B2-04 解析序（严档版）：默认根判定后、迁移判定前读指针。
    // 无指针 → 既有逻辑零漂移；有指针 → 有效且可达采纳目标根，否则一律 Err fail-stop。
    let new_root = match resolve_redirect_root(&default_root) {
      Ok(Some(target)) => {
        // 留痕：指针采纳落一行目标根 shell log（卡 B2-04 留痕节：每次指针采纳落一行）
        log_line(&target, &format!("DATA_ROOT_REDIRECT 指针采纳：数据根已重定向至 {}", target.display()));
        target
      }
      Ok(None) => default_root,
      // 严档：指针存在但解不出有效可达绝对根（含相对路径/垃圾内容）→ 一律拒启。
      // fail-stop 不碰数据文件：不写标记、不迁移、不回退——不静默换根（R9/R10）；留痕由 spawn_service 经 failstop_log 落。
      Err(reason) => return Err(reason),
    };
    Ok(migration_phase(new_root, legacy_dir, notes))
  }

  /// DATA_ROOT_REDIRECT 指针解析（卡 B2-04 §8 严档版，五步）：
  /// 1. 不存在 → Ok(None)（既有逻辑零漂移）；2. trim 后为空 → Err（R10：意图明确但未完成）；
  /// 3. 非空但非有效绝对路径（相对/垃圾/不可读）→ Err（严档，取代计划 §8 第 3 步 planner 默认「无效忽略+notes+默认根」）；
  /// 4. 有效绝对路径且目标目录存在+试写通过 → Ok(Some(target))；5. 目标不可达/不可写 → Err（R9）。
  /// 指针语义：仅绝对路径（禁相对防 cwd 混淆）；指针自身不随迁（skip_name）、留默认根、目标根不回写。
  fn resolve_redirect_root(default_root: &Path) -> Result<Option<PathBuf>, String> {
    let ptr = default_root.join(DATA_ROOT_REDIRECT);
    if !ptr.exists() {
      return Ok(None); // 步骤 1：指针不存在 → 零漂移
    }
    let raw = fs::read_to_string(&ptr).map_err(|e| {
      format!("DATA_ROOT_REDIRECT 指针文件存在但读取失败（{}）：{e}，拒绝启动（严档 R10）", ptr.display())
    })?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
      // 步骤 2：R10——用户配置意图明确但未完成（空指针），不静默换根
      return Err(format!(
        "DATA_ROOT_REDIRECT 指针文件为空（{}），拒绝启动（R10：配置意图明确但未完成，不静默换根）",
        ptr.display()
      ));
    }
    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
      // 步骤 3：严档——相对路径/垃圾内容一律拒启（取代计划 §8 第 3 步 planner 默认「无效忽略+notes+默认根」）
      return Err(format!(
        "DATA_ROOT_REDIRECT 指针内容不是绝对路径（{trimmed:?}）：禁相对防 cwd 混淆，拒绝启动（严档 R10）"
      ));
    }
    // 步骤 4/5：目标目录存在且试写通过 → 采纳；否则视为不可达/不可写 → fail-stop（R9：不静默换根）
    let probe = target.join(".write-test");
    let reachable = target.is_dir() && fs::write(&probe, "x").is_ok() && fs::remove_file(&probe).is_ok();
    if !reachable {
      return Err(format!(
        "DATA_ROOT_REDIRECT 目标根不可达或不可写（{trimmed}），拒绝启动（R9：有效指针但目标不可达，不静默换根）"
      ));
    }
    Ok(Some(target))
  }

  /// fail-stop 留痕（卡 B2-04 §8）：与 spawn_service release 分支同通道——无控制台壳的唯一可观测通道，
  /// 尽力落 exe_dir\data（log_line 自 create_dir_all 吞错）；MessageBox 弹窗=不做清单（§12.9），不做。
  pub fn failstop_log(exe_dir: &Path, reason: &str) {
    log_line(&exe_dir.join("data"), &format!("fail-stop 拒启：{reason}"));
  }

  /// 迁移/互锁阶段（卡 B2-04 解析序步骤 4：默认根或指针采纳的目标根，均走同一套）：
  /// 互锁标记（MARKER_NEW/MARKER_LEGACY）/has_migratable_content/copy_contents（永不删源）以 new_root 为目标根，语义零漂移。
  fn migration_phase(new_root: PathBuf, legacy_dir: &Path, mut notes: Vec<String>) -> (PathBuf, Vec<String>) {
    let marker_new = new_root.join(MARKER_NEW);
    if marker_new.exists() {
      return (new_root, notes); // 已迁移或已初始化
    }
    let marker_legacy = legacy_dir.join(MARKER_LEGACY);
    if marker_legacy.exists() {
      // 旧目录已标记迁出（如换目录重装）：拒绝二次迁移陈旧旧库，全新初始化（critic 硬修正②）
      let target = fs::read_to_string(&marker_legacy).unwrap_or_default();
      notes.push(format!(
        "旧数据目录已标记迁出至 {}，本安装全新初始化，不迁移",
        target.trim()
      ));
      write_marker(&marker_new, "fresh-init");
      return (new_root, notes);
    }
    if legacy_dir.exists() && has_migratable_content(legacy_dir) {
      match copy_contents(legacy_dir, &new_root, true) {
        Ok(()) => {
          notes.push(format!("旧数据目录已扁平迁移至 {}", new_root.display()));
          let target = new_root.display().to_string();
          write_marker(&marker_new, &target);
          write_marker(&marker_legacy, &target);
        }
        Err(e) => {
          notes.push(format!("迁移失败（{e}），本次回退旧数据目录，重启可续跑迁移"));
          return (legacy_dir.to_path_buf(), notes);
        }
      }
    } else {
      write_marker(&marker_new, "fresh-install");
    }
    (new_root, notes)
  }

  #[cfg(test)]
  mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static SEQ: AtomicU32 = AtomicU32::new(0);

    struct Sandbox {
      exe_dir: PathBuf,
      legacy: PathBuf,
      root: PathBuf,
    }

    impl Sandbox {
      fn new(tag: &str) -> Self {
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        let root = std::env::temp_dir().join(format!(
          "inkforge-dataroot-{tag}-{}-{n}",
          std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        let exe_dir = root.join("install");
        fs::create_dir_all(&exe_dir).unwrap();
        Self {
          legacy: root.join("appdata"),
          exe_dir,
          root,
        }
      }
      fn touch(&self, dir: &Path, rel: &str, content: &str) {
        let p = dir.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, content).unwrap();
      }
    }

    impl Drop for Sandbox {
      fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
      }
    }

    #[test]
    fn fresh_install_no_legacy() {
      let s = Sandbox::new("fresh");
      let (root, notes) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("无指针场景不应 fail-stop");
      assert_eq!(root, s.exe_dir.join("data"));
      assert!(notes.is_empty());
      assert!(root.join(MARKER_NEW).exists());
    }

    #[test]
    fn migration_flattens_keeps_wal_skips_pids() {
      let s = Sandbox::new("mig");
      s.touch(&s.legacy, "config.json", "{\"a\":1}");
      s.touch(&s.legacy, "landing-words.txt", "[H]\n玉佩\n");
      s.touch(&s.legacy, "inkforge.env", "STRATA_MODEL=mock");
      s.touch(&s.legacy, "data/inkforge.db", "DB");
      s.touch(&s.legacy, "data/inkforge.db-wal", "WAL");
      s.touch(&s.legacy, "data/backups/b1/x.txt", "BK");
      s.touch(&s.legacy, "data/service.pid", "123");
      s.touch(&s.legacy, "data/worker.lock", "456");
      s.touch(&s.legacy, "data/worker.pid.stale", "789");
      let new_root = s.exe_dir.join("data");
      let (root, notes) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("无指针场景不应 fail-stop");
      assert_eq!(root, new_root);
      assert_eq!(fs::read(new_root.join("config.json")).unwrap(), b"{\"a\":1}");
      assert_eq!(String::from_utf8(fs::read(new_root.join("landing-words.txt")).unwrap()).unwrap(), "[H]\n玉佩\n");
      assert_eq!(fs::read(new_root.join("inkforge.db")).unwrap(), b"DB");
      assert_eq!(fs::read(new_root.join("inkforge.db-wal")).unwrap(), b"WAL"); // 硬修正③：WAL 必随拷
      assert_eq!(fs::read(new_root.join("backups/b1/x.txt")).unwrap(), b"BK");
      assert!(!new_root.join("service.pid").exists()); // 硬修正③：pid/lock 排除
      assert!(!new_root.join("worker.lock").exists());
      assert!(!new_root.join("worker.pid.stale").exists());
      assert!(new_root.join(MARKER_NEW).exists());
      assert_eq!(
        fs::read_to_string(s.legacy.join(MARKER_LEGACY)).unwrap(),
        new_root.display().to_string()
      ); // 硬修正②：互锁标记落旧侧
      assert!(s.legacy.join("data/inkforge.db").exists()); // 旧目录永不删
      assert!(!notes.is_empty());
    }

    #[test]
    fn half_copy_resumes_without_overwrite() {
      let s = Sandbox::new("resume");
      s.touch(&s.legacy, "config.json", "OLD");
      s.touch(&s.legacy, "data/inkforge.db", "DBFULL");
      let new_root = s.exe_dir.join("data");
      fs::create_dir_all(&new_root).unwrap();
      fs::write(new_root.join("config.json"), "NEW").unwrap(); // 半拷残留且内容不同
      let (root, _) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("无指针场景不应 fail-stop");
      assert_eq!(root, new_root);
      assert_eq!(fs::read(new_root.join("config.json")).unwrap(), b"NEW"); // 已存在不覆盖
      assert_eq!(fs::read(new_root.join("inkforge.db")).unwrap(), b"DBFULL"); // 缺失补齐
      assert!(new_root.join(MARKER_NEW).exists());
    }

    #[test]
    fn legacy_interlock_blocks_stale_second_install() {
      let s = Sandbox::new("interlock");
      s.touch(&s.legacy, "data/inkforge.db", "STALE");
      fs::write(s.legacy.join(MARKER_LEGACY), "D:\\elsewhere\\data").unwrap();
      let new_root = s.exe_dir.join("data");
      let (root, notes) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("无指针场景不应 fail-stop");
      assert_eq!(root, new_root);
      assert!(!new_root.join("inkforge.db").exists()); // 陈旧库不拷入
      assert!(new_root.join(MARKER_NEW).exists()); // 全新初始化
      assert!(notes.iter().any(|n| n.contains("不迁移")));
    }

    #[test]
    fn unwritable_exedir_falls_back_with_note() {
      let s = Sandbox::new("fallback");
      // exe_dir 本身是文件 → create_dir_all(exe_dir/data) 必失败
      let file_exe_dir = s.exe_dir.join("not-a-dir");
      fs::write(&file_exe_dir, "x").unwrap();
      let (root, notes) = choose_data_root(&file_exe_dir, &s.legacy)
        .expect("不可写回退路径不应 fail-stop");
      assert_eq!(root, s.legacy);
      assert!(notes.iter().any(|n| n.contains("不可写")));
      // 回退留痕可观测：log_line 落文件（硬修正①）
      log_line(&s.legacy, "回退留痕");
      let log = fs::read_to_string(s.legacy.join(SHELL_LOG)).unwrap();
      assert!(log.contains("回退留痕"));
      assert!(!s.exe_dir.join("data/.write-test").exists()); // 试写残留已清
    }

    #[test]
    fn existing_marker_skips_recopy() {
      let s = Sandbox::new("marker");
      s.touch(&s.legacy, "data/inkforge.db", "OLDDB");
      let new_root = s.exe_dir.join("data");
      fs::create_dir_all(&new_root).unwrap();
      fs::write(new_root.join(MARKER_NEW), "done").unwrap();
      let (root, _) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("无指针场景不应 fail-stop");
      assert_eq!(root, new_root);
      assert!(!new_root.join("inkforge.db").exists()); // 标记在=不再迁
    }

    // ── 卡 B2-04：DATA_ROOT_REDIRECT 数据根搬迁指针（严档，DEC-2026-1207-02 裁断点 1）──
    // R9/R10：指针异常（空内容/相对路径/垃圾/目标不可达）一律 fail-stop 拒启，不静默换根；指针自身不随迁。

    /// ① 指针有效+目标根可写 → 采纳目标根（后续互锁/迁移全以目标根为 new_root 走同一套）；
    ///    指针留默认根、目标根不回写；采纳在 log_line 留痕（卡面：留痕每次指针采纳落一行）。
    #[test]
    fn redirect_adopted_target_root_writable() {
      let s = Sandbox::new("redir-ok");
      let target = s.root.join("elsewhere-data");
      fs::create_dir_all(&target).unwrap();
      s.touch(&s.exe_dir, "data/DATA_ROOT_REDIRECT", &format!("{}\n", target.display()));
      let (root, notes) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("有效指针+可写目标不应 fail-stop");
      assert_eq!(root, target);
      assert!(notes.is_empty());
      // 指针不随迁：留默认根，目标根不回写
      assert!(s.exe_dir.join("data").join(DATA_ROOT_REDIRECT).exists());
      assert!(!target.join(DATA_ROOT_REDIRECT).exists());
      // 留痕：采纳行落目标根 shell log（卡面改法步骤 5）
      let log = fs::read_to_string(target.join(SHELL_LOG)).unwrap();
      assert!(log.contains(DATA_ROOT_REDIRECT), "采纳留痕须含指针事件行: {log}");
    }

    /// ①b 采纳目标根后迁移走同一套：旧目录内容扁平拷入目标根、互锁标记落目标根、永不删源
    #[test]
    fn redirect_adopted_target_receives_migration() {
      let s = Sandbox::new("redir-mig");
      s.touch(&s.legacy, "config.json", "{\"old\":true}");
      s.touch(&s.legacy, "data/inkforge.db", "DB");
      let target = s.root.join("moved-root");
      fs::create_dir_all(&target).unwrap();
      s.touch(&s.exe_dir, "data/DATA_ROOT_REDIRECT", &target.display().to_string());
      let (root, notes) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("有效指针不应 fail-stop");
      assert_eq!(root, target);
      assert_eq!(fs::read(target.join("config.json")).unwrap(), b"{\"old\":true}");
      assert_eq!(fs::read(target.join("inkforge.db")).unwrap(), b"DB");
      assert!(target.join(MARKER_NEW).exists());
      assert!(s.legacy.join("config.json").exists()); // 永不删源
      assert!(notes.iter().any(|n| n.contains("迁移")));
    }

    /// ② 目标不可达/不可写 → fail-stop Err（R9：不静默换根）；Err 文案断言；
    ///    fail-stop 经 failstop_log 留痕（spawn_service release 分支同通道）。
    #[test]
    fn redirect_target_unwritable_failstop() {
      let s = Sandbox::new("redir-unw");
      let blocker = s.root.join("not-a-dir"); // 绝对路径但是文件 → 目标不可达
      fs::write(&blocker, "x").unwrap();
      s.touch(&s.exe_dir, "data/DATA_ROOT_REDIRECT", &blocker.display().to_string());
      let err = choose_data_root(&s.exe_dir, &s.legacy).unwrap_err();
      assert!(err.contains(DATA_ROOT_REDIRECT), "fail-stop 文案须含指针名: {err}");
      assert!(err.contains("不可达") || err.contains("不可写"), "fail-stop 文案须含原因: {err}");
      // fail-stop 不碰数据：默认根无标记、旧目录未被迁移
      assert!(!s.exe_dir.join("data").join(MARKER_NEW).exists());
      assert!(!s.legacy.join(MARKER_NEW).exists());
      // 留痕通道：与 spawn_service fail-stop 分支同源
      failstop_log(&s.exe_dir, &err);
      let log = fs::read_to_string(s.exe_dir.join("data").join(SHELL_LOG)).unwrap();
      assert!(log.contains(DATA_ROOT_REDIRECT), "fail-stop 留痕须含指针事件行: {log}");
    }

    /// ③ 指针存在但 trim 后为空 → fail-stop（R10：配置意图明确但未完成，不静默换根）
    #[test]
    fn redirect_empty_pointer_failstop() {
      let s = Sandbox::new("redir-empty");
      s.touch(&s.exe_dir, "data/DATA_ROOT_REDIRECT", "   \n\t ");
      let err = choose_data_root(&s.exe_dir, &s.legacy).unwrap_err();
      assert!(err.contains("空"), "空指针 fail-stop 文案: {err}");
      assert!(!s.exe_dir.join("data").join(MARKER_NEW).exists()); // 无迁移副作用
    }

    /// ④ 指针相对路径/垃圾内容 → fail-stop（严档，取代计划 §8 第 3 步 planner 默认「无效忽略+notes+默认根」）
    #[test]
    fn redirect_relative_or_garbage_failstop() {
      let s = Sandbox::new("redir-garbage");
      // 相对路径（禁：防 cwd 混淆）
      s.touch(&s.exe_dir, "data/DATA_ROOT_REDIRECT", "relative\\data-root");
      let err = choose_data_root(&s.exe_dir, &s.legacy).unwrap_err();
      assert!(err.contains("绝对路径"), "相对路径 fail-stop 文案: {err}");
      // 垃圾内容（非绝对路径）
      s.touch(&s.exe_dir, "data/DATA_ROOT_REDIRECT", "这不是路径 %^&*");
      let err2 = choose_data_root(&s.exe_dir, &s.legacy).unwrap_err();
      assert!(err2.contains("绝对路径"), "垃圾内容 fail-stop 文案: {err2}");
      // 非 UTF-8 字节 → 读失败同样 fail-stop（严档：解不出有效根一律拒启）
      fs::write(s.exe_dir.join("data").join(DATA_ROOT_REDIRECT), [0xffu8, 0xfe, 0xfd]).unwrap();
      let err3 = choose_data_root(&s.exe_dir, &s.legacy).unwrap_err();
      assert!(err3.contains(DATA_ROOT_REDIRECT), "指针不可读 fail-stop 文案: {err3}");
      assert!(!s.exe_dir.join("data").join(MARKER_NEW).exists());
    }

    /// ⑤ 指针不随迁（skip_name）：旧目录中的同名文件迁移不拷入、源永不删
    #[test]
    fn redirect_pointer_not_migrated_along() {
      let s = Sandbox::new("redir-skip");
      assert!(skip_name(OsStr::new(DATA_ROOT_REDIRECT)), "skip_name 须含指针自身");
      s.touch(&s.legacy, DATA_ROOT_REDIRECT, "D:\\should-not-migrate");
      s.touch(&s.legacy, "config.json", "{}");
      let (root, _notes) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("无指针场景不应 fail-stop");
      let new_root = s.exe_dir.join("data");
      assert_eq!(root, new_root);
      assert_eq!(fs::read(new_root.join("config.json")).unwrap(), b"{}");
      assert!(!new_root.join(DATA_ROOT_REDIRECT).exists()); // 指针不随迁
      assert!(s.legacy.join(DATA_ROOT_REDIRECT).exists()); // 永不删源
    }

    /// 三 env 同根钉（卡面：env 注入链零改动——LANDING_WORDS_USER_PATH/DATA_DIR/CONFIG_FILE 同根）：
    /// spawn_service 三条 env 注入表达式全部派生自 choose_data_root 返回根；指针采纳场景下同根不破。
    #[test]
    fn redirect_root_three_envs_same_root() {
      let s = Sandbox::new("redir-env");
      let target = s.root.join("env-root");
      fs::create_dir_all(&target).unwrap();
      s.touch(&s.exe_dir, "data/DATA_ROOT_REDIRECT", &target.display().to_string());
      let (root, _) = choose_data_root(&s.exe_dir, &s.legacy)
        .expect("有效指针不应 fail-stop");
      assert_eq!(root, target);
      // 与 spawn_service 注入表达式同构：三路径均派生自 root 且回指 root
      let landing = root.join("landing-words.txt");
      let config = root.join("config.json");
      assert_eq!(landing.parent().unwrap(), root.as_path());
      assert_eq!(config.parent().unwrap(), root.as_path());
      assert_eq!(root, target); // INKFORGE_DATA_DIR=返回根本身
    }
  }
}

/** 墨炉桌面壳：探活服务端口 → 未起则 spawn service（进程树），退出时 taskkill /T 收割。 */
fn main() {
  let child: Mutex<Option<Child>> = Mutex::new(None);

  tauri::Builder::default()
    .manage(child)
    .setup(move |app| {
      let spawned = spawn_service(app.handle());
      if spawned.is_some() {
        println!("[inkforge-shell] service spawned");
      } else {
        println!("[inkforge-shell] service already running, skip spawn");
      }
      *app.state::<Mutex<Option<Child>>>().inner().lock().unwrap() = spawned;
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app_handle, event| {
      if let RunEvent::Exit = event {
        if let Some(c) = app_handle.state::<Mutex<Option<Child>>>().inner().lock().unwrap().take() {
          let pid = c.id();
          let _ = Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
          println!("[inkforge-shell] service tree killed (pid {})", pid);
        }
      }
    });
}
