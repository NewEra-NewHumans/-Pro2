"use strict";
const { swallow: __swallow } = require("./core/swallow.cjs");

/**
 * 新机环境健康自检模块（Environment Preflight Check）
 * 目标：彻底消除“本机好使、发给同事/分公司就静默崩溃”的隐性环境依赖问题。
 * 职责：启动时无阻塞静默检查工作区路径、目录写权限、内置资源、Python 运行时、外部执行器脚本与浏览器通道，
 *       返回结构化中文诊断报告，供主进程日志记录与前端按需展示。
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function checkDirWritable(dirPath) {
  try {
    if (!dirPath) return { ok: false, reason: "路径为空" };
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.preflight_probe_${process.pid}_${Date.now()}.tmp`);
    fs.writeFileSync(probe, "ok", "utf8");
    fs.unlinkSync(probe);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: (e && e.message) || String(e) };
  }
}

function detectPythonRuntime(pythonCmd) {
  const candidates = [];
  if (pythonCmd) candidates.push(pythonCmd);
  if (process.platform === "win32") {
    candidates.push("python", "py");
  } else {
    candidates.push("python3", "python");
  }
  const seen = new Set();
  for (const cmd of candidates) {
    if (!cmd || seen.has(cmd)) continue;
    seen.add(cmd);
    try {
      const r = spawnSync(cmd, ["--version"], {
        encoding: "utf8",
        timeout: 4000,
        windowsHide: true,
      });
      if (r.status === 0) {
        const ver = String(r.stdout || r.stderr || "").trim();
        return { ok: true, cmd, version: ver };
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("env_preflight.cjs:detectPythonRuntime", _swallowErr); }
  }
  return { ok: false, cmd: pythonCmd || "python", version: "" };
}

function runEnvPreflight(opts = {}) {
  const appDir = opts.appDir || path.resolve(__dirname, "..");
  const workflowRoot = opts.workflowRoot || path.resolve(appDir, "..", "..", "..", "..");
  const appDataDir = opts.appDataDir || "";
  const pythonCmd = opts.pythonCmd || (process.platform === "win32" ? "python" : "python3");

  const checks = [];
  const pushCheck = (id, label, level, ok, detail, fixHint = "") => {
    checks.push({ id, label, level, ok: Boolean(ok), detail: String(detail || ""), fixHint: String(fixHint || "") });
  };

  // 1. 核心内置文件完整性
  const builtinFiles = [
    "portable_seed.json",
    "workflow_templates.json",
    "colab_gateway_builtin.cjs",
    "gdrive_bridge_engine.cjs",
    "干爽去BGM终极版.json",
  ];
  const missingBuiltin = builtinFiles.filter((f) => !fs.existsSync(path.join(appDir, f)));
  pushCheck(
    "builtin_assets",
    "工作台内置核心文件",
    "critical",
    missingBuiltin.length === 0,
    missingBuiltin.length === 0 ? `全部 ${builtinFiles.length} 个核心文件完好` : `缺失: ${missingBuiltin.join(", ")}`,
    missingBuiltin.length ? "请重新解压完整版安装包，勿只复制单个 exe 文件" : ""
  );

  // 2. 配置目录写权限
  if (appDataDir) {
    const w = checkDirWritable(appDataDir);
    pushCheck(
      "appdata_writable",
      "配置目录读写权限",
      "critical",
      w.ok,
      w.ok ? `可正常读写 (${appDataDir})` : `无法写入: ${w.reason}`,
      w.ok ? "" : "请检查杀毒软件拦截或目录只读权限"
    );
  }

  // 3. 工作区根目录探测
  const hasWorkspaceData = fs.existsSync(path.join(workflowRoot, "workspace_data"));
  pushCheck(
    "workflow_root",
    "工作流数据目录 (workspace_data)",
    "warn",
    hasWorkspaceData,
    hasWorkspaceData ? `已定位: ${workflowRoot}` : `当前处于独立便携态（未检测到 ${path.join(workflowRoot, "workspace_data")}）`,
    hasWorkspaceData ? "" : "如需使用完整短剧剧本与 AI 脚本，请将工作台放在完整工作流目录下运行"
  );

  // 4. Python 运行时（用于 Flow / Dreamina / 编译器）
  const pyInfo = detectPythonRuntime(pythonCmd);
  pushCheck(
    "python_runtime",
    "Python 运行环境（即梦/Flow 网页自动化）",
    "warn",
    pyInfo.ok,
    pyInfo.ok ? `${pyInfo.version} (${pyInfo.cmd})` : "未检测到可用 Python（仅影响即梦/Flow 网页跑片，RH API 与 Colab 照常可用）",
    pyInfo.ok ? "" : "请安装 Python 3.10+ 并勾选 Add Python to PATH，再运行 pip install playwright>=1.55.1"
  );

  // 5. 外部自动化执行脚本
  const extScripts = [
    { file: "dreamina_runner.py", name: "即梦(Dreamina) 执行器" },
    { file: "flow_runner.py", name: "Google Flow 执行器" },
  ];
  const missingExt = extScripts.filter((s) => !fs.existsSync(path.join(workflowRoot, "core", s.file)));
  pushCheck(
    "external_runners",
    "外部通道执行脚本 (core/*.py)",
    "warn",
    missingExt.length === 0,
    missingExt.length === 0 ? "即梦与 Flow 执行脚本齐全" : `未找到: ${missingExt.map((s) => s.file).join(", ")}`,
    missingExt.length ? "请确认使用完整版工作流压缩包解压，勿缺失外层 core/ 目录" : ""
  );

  // 6. Chromium 系浏览器探测（Chrome / Edge / Brave）
  let foundBrowsers = [];
  if (typeof opts.detectBrowserSpec === "function") {
    for (const bt of ["chrome", "edge", "brave"]) {
      try {
        const spec = opts.detectBrowserSpec(bt);
        if (spec && spec.exe && fs.existsSync(spec.exe)) {
          foundBrowsers.push(spec.browserName || bt);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("env_preflight.cjs:runEnvPreflight", _swallowErr); }
    }
  }
  pushCheck(
    "chromium_browsers",
    "本机浏览器通道 (Chrome / Edge / Brave)",
    "info",
    foundBrowsers.length > 0,
    foundBrowsers.length > 0 ? `已检测到: ${foundBrowsers.join(" / ")}` : "未检测到 Chrome / Edge / Brave（网页分身功能需安装其一）",
    foundBrowsers.length > 0 ? "" : "建议安装 Chrome、Edge 或 Brave 浏览器"
  );

  const criticalFailures = checks.filter((c) => c.level === "critical" && !c.ok);
  const warnings = checks.filter((c) => c.level === "warn" && !c.ok);
  return {
    ok: criticalFailures.length === 0,
    healthy: criticalFailures.length === 0 && warnings.length === 0,
    checkedAt: new Date().toISOString(),
    platform: process.platform,
    workflowRoot,
    appDir,
    criticalCount: criticalFailures.length,
    warningCount: warnings.length,
    checks,
  };
}

module.exports = {
  runEnvPreflight,
  checkDirWritable,
  detectPythonRuntime,
};
