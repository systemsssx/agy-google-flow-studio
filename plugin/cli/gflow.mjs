#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FlowBrowserManager,
  findChromeExecutable,
  resolveProxyServer,
  sanitizeErrorMessage,
} from "../server/browser.mjs";
import {
  executeFlowGeneration,
  executeFlowUpscale,
} from "../server/flow-driver.mjs";
import {
  FlowStore,
  normalizeResolution,
  validateMediaInputPaths,
} from "../server/store.mjs";
import {
  DEFAULT_DATA_DIR,
  EXIT_ERR,
  EXIT_OK,
  EXIT_USAGE,
  NON_RETRYABLE_CODES,
  acquireCliLock,
  estimateJobCredits,
  exitCodeForError,
  exportOutputsToTarget,
  parseArgs,
  resolveModelAlias,
  resolveProjectByIdOrTitle,
} from "./gflow-helpers.mjs";
import { runBatchManifest } from "./batch-runner.mjs";
import { generateContactSheet } from "./contact-sheet.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..");

function getVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, "package.json"), "utf8"));
    return pkg.version || "1.0.6";
  } catch {
    return "1.0.6";
  }
}

const HELP_TEXT = `gflow v${getVersion()} — Google Flow Wheelchair Automation CLI

用法:
  gflow <command> [arguments] [options]

核心命令:
  status [--refresh] [--check-recaptcha] [--json]
      查看账号登录状态、实时剩余积分、当前项目与代理配置

  doctor [--json]
      全面体检：Chrome 路径、代理、登录态、积分与 reCAPTCHA Enterprise 可达性

  login [--timeout 300] [--json]
      启动独立可见 Chrome 登录窗口；登录/过验证后关闭窗口，CLI 自动验证会话与积分

  models [--json]
      列出全部支持的图片/视频模型、原生与 1080p/4K 超分档位及精准积分规则

  projects [list | select <id-or-name> | create <title>] [--refresh] [--json]
      列出、切换或新建 Google Flow 项目

  img "<prompt>" [options]
      生成图片（支持自动 4K 超分与直接导出到任意项目路径）
      --model <nb3|nb21|nb2lite|nbpro|名称>   默认 Nano Banana 3
      --ratio <16:9|9:16|1:1|21:9|...>        支持全部 14 种比例，默认 16:9
      --res <1k|2k|4k>                        默认 2k；选 4k 自动触发原生超分
      --thinking <low|medium|high>            默认 medium
      --count <1-4>                           默认 1
      --ref <file> (可重复多次)                参考图片路径
      --out <file-or-dir>                     完成后自动导出到指定文件或目录
      --project <id-or-name>                  指定目标项目
      --retries <n>                           临时错误自动重试次数（默认 1）
      --json                                  输出结构化 JSON

  vid "<prompt>" [options]
      生成视频（支持首尾帧/多素材、1080p/4K 自动超分与自动导出）
      --model <omni|veo|名称>                  默认 Omni 1.2 Flash
      --ratio <16:9|9:16>                     默认 16:9
      --res <360p|720p|1080p|4k>              默认 720p；1080p(0积分)/4k(+50积分) 自动超分
      --dur <3-15|4|6|8>                      Omni: 3-15s；Veo 3.1 Lite: 4/6/8s
      --mode <frames|ingredients>             首尾帧或参考素材模式
      --start <file> / --end <file>           首帧 / 尾帧本地图片路径
      --ref <file> (可重复多次)                参考素材路径
      --count <1-4>                           默认 1
      --out <file-or-dir>                     完成后自动导出到指定文件或目录
      --max-credits <n>                       单次积分上限保护
      --retries <n>                           临时错误自动重试次数（默认 1）
      --json                                  输出结构化 JSON

  upscale <jobId-or-file> --res <2k|4k|720p|1080p> [--out <path>] [--max-credits <n>] [--json]
      对已生成或同步的素材单独触发 Google Flow 原生超分

  sync [--project <id-or-name>] [--out <dir>] [--limit <n>] [--json]
      从 Google Flow 同步项目远程成品到本地（传 --out 时同时复制到目标目录）

  batch <manifest.json> [--out <dir>] [--resume] [--dry-run] [--max-total-credits <n>] [--contact-sheet <png>] [--json]
      声明式分镜/资产流水线：支持 $id 前置产物串联、预算试算、断点续跑与自动拼版 QA

  sheet <dir-or-file...> --out <contact_sheet.png> [--cols <n>] [--title <text>] [--json]
      将多张生成图拼成带标注的高清暗房校样图（Contact Sheet）

  proxy [get | set <http://127.0.0.1:7890> | clear] [--json]
      查看、设置或清除代理服务器

  jobs [list | show <id> | delete <id>] [--limit <n>] [--json]
      查看或管理本地历史任务记录

退出码（方便自动化脚本判断）:
  0   成功
  2   参数或文件错误
  10  需要人工授权（登录失效 / 2FA / 风控验证 -> 运行 gflow login 后 --resume 续跑）
  11  网络或 reCAPTCHA 不可达（请配置 gflow proxy set <url>）
  12  积分不足或超过 --max-credits 上限
`;

function emit(payload, humanLines, asJson) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    for (const line of Array.isArray(humanLines) ? humanLines : [humanLines]) {
      if (line !== undefined && line !== null) {
        process.stdout.write(`${line}\n`);
      }
    }
  }
}

function logStderr(msg, asJson) {
  if (!asJson) {
    process.stderr.write(`${msg}\n`);
  }
}

async function runWithBrowser(dataDir, fn) {
  const release = await acquireCliLock(dataDir, { waitMs: 20000 });
  const store = new FlowStore(dataDir);
  const browserMgr = new FlowBrowserManager(store);
  try {
    return await fn({ store, browserMgr });
  } finally {
    await browserMgr.close().catch(() => {});
    release();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help" || argv[0] === "help") {
    process.stdout.write(HELP_TEXT);
    return EXIT_OK;
  }
  if (argv[0] === "-v" || argv[0] === "--version") {
    process.stdout.write(`${getVersion()}\n`);
    return EXIT_OK;
  }

  const cmd = argv[0].toLowerCase();
  const { flags, positional } = parseArgs(argv.slice(1), {
    repeatable: ["ref"],
    booleans: ["refresh", "check-recaptcha", "resume", "dry-run", "delete-file"],
  });

  if (flags.help || flags.h) {
    process.stdout.write(HELP_TEXT);
    return EXIT_OK;
  }

  const asJson = Boolean(flags.json);
  const dataDir = flags["data-dir"]
    ? path.resolve(String(flags["data-dir"]))
    : process.env.GOOGLE_FLOW_DATA_DIR
      ? path.resolve(process.env.GOOGLE_FLOW_DATA_DIR)
      : DEFAULT_DATA_DIR;

  // --- Non-browser / instant commands ---
  if (cmd === "models") {
    const store = new FlowStore(dataDir);
    const models = store.listModels();
    const lines = [
      "图片模型（均支持 1K / 2K / 4K 自动超分，Ultra 0 积分）:",
      ...models.image.map(
        (m) =>
          `  - ${m.name.padEnd(20)} 分辨率: ${m.resolutions.join("/")}  思考: ${m.thinkingLevels.length ? m.thinkingLevels.join("/") : "无"}`
      ),
      "",
      "视频模型（1080p 超分 Pro/Ultra 免费，4K 超分 Ultra +50 积分/条）:",
      ...models.video.map(
        (m) =>
          `  - ${m.name.padEnd(20)} 分辨率: ${m.resolutions.join("/")}  时长: ${m.durations.length ? `${m.durations[0]}-${m.durations[m.durations.length - 1]}s` : "默认"}`
      ),
    ];
    emit({ ok: true, ...models }, lines, asJson);
    return EXIT_OK;
  }

  if (cmd === "proxy") {
    const store = new FlowStore(dataDir);
    const action = (positional[0] || "get").toLowerCase();
    if (action === "set") {
      const val = String(positional[1] || "").trim();
      if (!val) {
        const err = new Error("请提供代理地址，例如: gflow proxy set http://127.0.0.1:7890");
        err.code = "INVALID_ARGUMENT";
        throw err;
      }
      store.updateSettings({ proxyServer: val });
      emit({ ok: true, proxyServer: val }, `✓ 已设置代理服务器：${val}`, asJson);
      return EXIT_OK;
    }
    if (action === "clear") {
      store.updateSettings({ proxyServer: "" });
      emit({ ok: true, proxyServer: "" }, "✓ 已清除代理设置（将回退环境变量或直连）", asJson);
      return EXIT_OK;
    }
    const configured = store.getState().settings.proxyServer || "";
    const effective = resolveProxyServer(configured);
    emit(
      { ok: true, configured, effective },
      [
        `已配置代理: ${configured || "(未设置)"}`,
        `当前生效代理: ${effective || "(直连 / 系统代理)"}`,
      ],
      asJson
    );
    return EXIT_OK;
  }

  if (cmd === "jobs") {
    const store = new FlowStore(dataDir);
    const sub = (positional[0] || "list").toLowerCase();
    if (sub === "show") {
      const jobId = positional[1];
      const job = store.getJob(jobId);
      if (!job) {
        const err = new Error(`未找到任务 ${jobId}`);
        err.code = "NOT_FOUND";
        throw err;
      }
      emit({ ok: true, job }, JSON.stringify(job, null, 2), asJson);
      return EXIT_OK;
    }
    if (sub === "delete") {
      const jobId = positional[1];
      const res = store.deleteJob(jobId, { deleteFiles: Boolean(flags["delete-file"]) });
      emit({ ok: true, deletedJobId: jobId, ...res }, `✓ 已删除任务 ${jobId}`, asJson);
      return EXIT_OK;
    }
    const limit = Math.max(1, Number(flags.limit || 20));
    const jobs = (store.getState().jobs || []).slice(0, limit);
    const lines =
      jobs.length === 0
        ? ["暂无历史任务记录。"]
        : jobs.map(
            (j) =>
              `${j.id}  [${j.status}]  ${j.mode}/${j.model || "-"}  ${j.resolution || "-"}  ${j.creditsCost ?? 0}积分  ${(j.prompt || "").slice(0, 48)}`
          );
    emit({ ok: true, count: jobs.length, jobs }, lines, asJson);
    return EXIT_OK;
  }

  if (cmd === "sheet") {
    const outPath = flags.out || flags.o;
    if (!outPath || positional.length === 0) {
      const err = new Error("用法: gflow sheet <dir-or-files...> --out <contact_sheet.png>");
      err.code = "INVALID_ARGUMENT";
      throw err;
    }
    const res = await generateContactSheet({
      inputs: positional,
      outPath,
      columns: Number(flags.cols || 0),
      title: flags.title || "Google Flow Contact Sheet QA",
    });
    emit(
      { ok: true, ...res },
      `✓ 已生成校样拼图 (${res.count} 张, ${res.width}x${res.height}): ${res.outPath}`,
      asJson
    );
    return EXIT_OK;
  }

  // --- status (cached or --refresh) ---
  if (cmd === "status") {
    if (!flags.refresh && !flags["check-recaptcha"]) {
      const store = new FlowStore(dataDir);
      const st = store.getState();
      const payload = {
        ok: true,
        cached: true,
        auth: st.auth,
        account: {
          email: st.account.email,
          credits: st.account.credits,
          creditsResetAt: st.account.creditsResetAt,
          activeProjectId: st.account.activeProjectId,
          activeProjectTitle: st.account.activeProjectTitle,
          projectCount: (st.account.projects || []).length,
          recaptchaReady: st.account.recaptchaReady,
        },
        proxy: resolveProxyServer(st.settings.proxyServer),
        outputDir: st.outputDir,
      };
      emit(
        payload,
        [
          `登录状态: ${st.auth.status} (${st.account.email || st.auth.accountHint || "未知"})`,
          `剩余积分: ${st.account.credits ?? "--"}`,
          `当前项目: ${st.account.activeProjectTitle || "(未命名)"} [${st.account.activeProjectId || "-"}]`,
          `代理配置: ${payload.proxy || "(直连/系统)"}`,
          `默认目录: ${st.outputDir}`,
        ],
        asJson
      );
      return EXIT_OK;
    }
    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      logStderr("正在连接 Google Flow 刷新登录态与实时积分…", asJson);
      const res = await browserMgr.getAccountStatus({
        refresh: true,
        checkRecaptcha: Boolean(flags["check-recaptcha"]),
      });
      const payload = { ok: true, cached: false, ...res };
      emit(
        payload,
        [
          `登录状态: ${res.auth.status} (${res.account.email || "未知"})`,
          `剩余积分: ${res.account.credits ?? "--"}`,
          `当前项目: ${res.account.activeProjectTitle || "(未命名)"} [${res.account.activeProjectId || "-"}]`,
          `reCAPTCHA: ${res.account.recaptchaReady === true ? "就绪" : res.account.recaptchaReady === false ? "不可达" : "未检"}`,
        ],
        asJson
      );
      return EXIT_OK;
    });
  }

  // --- doctor (full wheelchair health diagnostic) ---
  if (cmd === "doctor") {
    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      const chromePath = findChromeExecutable();
      const st = store.getState();
      const proxy = resolveProxyServer(st.settings.proxyServer);
      logStderr("正在执行 Google Flow 全链路体检…", asJson);
      const acct = await browserMgr.getAccountStatus({
        refresh: true,
        checkRecaptcha: true,
      });
      const checks = {
        chromeExecutable: chromePath || null,
        dataDir,
        proxy: proxy || "(direct/system)",
        authStatus: acct.auth?.status || "unknown",
        email: acct.account?.email || "",
        credits: acct.account?.credits ?? null,
        recaptchaReady: acct.account?.recaptchaReady ?? null,
        activeProjectId: acct.account?.activeProjectId || "",
        ready:
          Boolean(chromePath) &&
          acct.auth?.status === "logged_in" &&
          acct.account?.recaptchaReady !== false,
      };
      const lines = [
        `Chrome 可执行文件: ${checks.chromeExecutable ? `✓ ${checks.chromeExecutable}` : "✗ 未找到"}`,
        `持久化数据目录:    ✓ ${checks.dataDir}`,
        `代理服务器:        ${checks.proxy}`,
        `登录会话状态:      ${checks.authStatus === "logged_in" ? `✓ 已登录 (${checks.email})` : `✗ ${checks.authStatus}（运行 gflow login 完成授权）`}`,
        `实时剩余积分:      ${checks.credits ?? "--"}`,
        `reCAPTCHA 预检:    ${checks.recaptchaReady === true ? "✓ 就绪" : checks.recaptchaReady === false ? "✗ 不可达（请配置 gflow proxy set <url>）" : "- 未检"}`,
        `综合结论:          ${checks.ready ? "✓ 全链路就绪，可随时全自动执行" : "! 需先处理上述标记项"}`,
      ];
      emit({ ok: true, ...checks }, lines, asJson);
      return checks.ready ? EXIT_OK : EXIT_ERR;
    });
  }

  // --- login (1-click human authorization window -> automatic verify) ---
  if (cmd === "login") {
    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      const timeoutSec = Math.max(30, Number(flags.timeout || 300));
      logStderr("正在启动独立的 Google Flow Chrome 登录窗口…", asJson);
      const launchRes = await browserMgr.openLoginWindow();
      logStderr(
        `✓ Chrome 窗口已打开（PID ${launchRes.pid}）。请在窗口中登录账号或完成人工验证，完成后直接关闭该 Chrome 窗口，CLI 会自动接管验证…`,
        asJson
      );

      // Wait until user closes the standalone Chrome window
      const deadline = Date.now() + timeoutSec * 1000;
      while (Date.now() < deadline) {
        if (!browserMgr._loginProc || browserMgr._loginProc.exitCode !== null) {
          break;
        }
        await new Promise((r) => setTimeout(r, 800));
      }

      logStderr("检测到登录窗口已关闭，正在静默验证会话与实时积分…", asJson);
      const verify = await browserMgr.getAccountStatus({
        refresh: true,
        checkRecaptcha: true,
      });
      const ok = verify.auth?.status === "logged_in";
      emit(
        { ok, ...verify },
        ok
          ? `✓ 授权成功！账号：${verify.account.email || "已登录"} · 剩余积分：${verify.account.credits ?? "--"}`
          : `✗ 仍未检测到有效登录态 (${verify.auth?.status})：${verify.auth?.notes || "请重试 gflow login"}`,
        asJson
      );
      return ok ? EXIT_OK : exitCodeForError({ code: "AUTH_REQUIRED" });
    });
  }

  // --- projects ---
  if (cmd === "projects") {
    const sub = (positional[0] || "list").toLowerCase();
    if (sub === "select") {
      const target = positional.slice(1).join(" ").trim();
      if (!target) {
        const err = new Error("用法: gflow projects select <project-id-or-name>");
        err.code = "INVALID_ARGUMENT";
        throw err;
      }
      const store = new FlowStore(dataDir);
      const matched = resolveProjectByIdOrTitle(store, target);
      if (!matched) {
        const err = new Error(`未找到匹配 "${target}" 的项目，请先运行 gflow projects list --refresh`);
        err.code = "NOT_FOUND";
        throw err;
      }
      store.selectProject({ projectId: matched.id, title: matched.title });
      emit(
        { ok: true, activeProjectId: matched.id, activeProjectTitle: matched.title },
        `✓ 已切换当前项目：${matched.title || "(未命名)"} [${matched.id}]`,
        asJson
      );
      return EXIT_OK;
    }

    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      if (sub === "create") {
        const title = positional.slice(1).join(" ").trim();
        logStderr(`正在 Google Flow 创建新项目${title ? `「${title}」` : ""}…`, asJson);
        const res = await browserMgr.createProject({ title });
        emit(
          { ok: true, ...res },
          `✓ 已创建并切换至新项目：${res.title || "(未命名)"} [${res.projectId}]`,
          asJson
        );
        return EXIT_OK;
      }
      const res = await browserMgr.listProjects({ refresh: Boolean(flags.refresh || sub === "list") });
      const lines = (res.projects || []).map(
        (p) => `${p.id === res.activeProjectId ? "*" : " "} ${p.id}  ${p.title || "(未命名)"}`
      );
      emit({ ok: true, ...res }, lines.length ? lines : ["暂无项目。"], asJson);
      return EXIT_OK;
    });
  }

  // --- sync ---
  if (cmd === "sync") {
    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      let projectId = store.getAccount()?.activeProjectId || "";
      if (flags.project) {
        const matched = resolveProjectByIdOrTitle(store, flags.project);
        if (matched?.id) projectId = matched.id;
      }
      logStderr(`正在同步项目远程素材${projectId ? ` [${projectId}]` : ""}…`, asJson);
      const res = await browserMgr.syncProjectMedia({
        projectId,
        limit: flags.limit ? Number(flags.limit) : undefined,
      });

      let exportedPaths = [];
      if (flags.out) {
        const syncedJobs = (store.getState().jobs || []).filter(
          (j) => !projectId || !j.projectId || j.projectId === projectId
        );
        const allPaths = syncedJobs.flatMap((j) => (j.outputs || []).map((o) => o.path));
        exportedPaths = exportOutputsToTarget(allPaths, flags.out);
      }

      emit(
        { ok: true, ...res, exportedPaths },
        [
          `✓ 同步完成：新增 ${res.syncedCount ?? 0} 条，跳过 ${res.skippedCount ?? 0} 条`,
          ...(exportedPaths.length ? [`  已同步导出 ${exportedPaths.length} 个文件至 ${path.resolve(String(flags.out))}`] : []),
        ],
        asJson
      );
      return EXIT_OK;
    });
  }

  // --- img / vid single generation ---
  if (cmd === "img" || cmd === "image" || cmd === "vid" || cmd === "video") {
    const mode = cmd === "vid" || cmd === "video" ? "video" : "image";
    const prompt = positional.join(" ").trim();
    if (!prompt) {
      const err = new Error(`用法: gflow ${mode === "video" ? "vid" : "img"} "<提示词>" [options]`);
      err.code = "INVALID_ARGUMENT";
      throw err;
    }

    const model = resolveModelAlias(flags.model || flags.m, mode);
    const aspectRatio = String(flags.ratio || flags.r || "16:9").trim();
    const resolution = normalizeResolution(
      flags.res || flags.resolution || (mode === "video" ? "720p" : "2k"),
      mode
    );
    const duration = Number(flags.dur || flags.duration || 8) || 8;
    const count = Math.max(1, Math.min(4, Math.round(Number(flags.count || flags.n || 1) || 1)));
    const thinkingLevel = String(flags.thinking || "medium").toLowerCase();
    const videoMode = flags.mode ? String(flags.mode).toLowerCase() : "";
    const maxCredits =
      flags["max-credits"] !== undefined ? Number(flags["max-credits"]) : null;
    const retries = Math.max(0, Number(flags.retries ?? 1));

    const refList = [];
    if (flags.start) refList.push(path.resolve(String(flags.start)));
    if (Array.isArray(flags.ref)) {
      for (const r of flags.ref) {
        const abs = path.resolve(String(r));
        if (!refList.includes(abs)) refList.push(abs);
      }
    }
    const endFramePath = flags.end ? path.resolve(String(flags.end)) : "";

    const validated = validateMediaInputPaths({
      mode,
      aspectRatio,
      referenceImagePaths: refList,
      endFramePath,
    });

    const estCredits = estimateJobCredits({ mode, model, resolution, duration, count });

    if (flags["dry-run"]) {
      const preview = {
        ok: true,
        dryRun: true,
        mode,
        model,
        aspectRatio,
        resolution,
        duration: mode === "video" ? duration : undefined,
        count,
        estimatedCredits: estCredits,
        refs: validated.referenceImagePaths,
        endFramePath: validated.endFramePath || undefined,
      };
      emit(
        preview,
        `[Dry Run] ${mode} · ${model} · ${aspectRatio} · ${resolution}${mode === "video" ? ` · ${duration}s` : ""} · x${count} · 预计 ${estCredits} 积分`,
        asJson
      );
      return EXIT_OK;
    }

    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      let projectId = store.getAccount()?.activeProjectId || "";
      if (flags.project) {
        const matched = resolveProjectByIdOrTitle(store, flags.project);
        if (matched?.id) projectId = matched.id;
      }

      logStderr(
        `▶ 提交 ${mode === "video" ? "视频" : "图片"} 任务：${model} · ${aspectRatio} · ${resolution.toUpperCase()}${mode === "video" ? ` · ${duration}s` : ""} · x${count}（预计 ${estCredits} 积分）…`,
        asJson
      );

      let lastErr = null;
      let execRes = null;
      let finalJob = null;
      const maxAttempts = retries + 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const { job } = store.createJob({
          mode,
          videoMode: videoMode || undefined,
          prompt,
          optimizedPrompt: flags["optimized-prompt"] ? String(flags["optimized-prompt"]) : undefined,
          model,
          aspectRatio,
          duration,
          resolution,
          thinkingLevel: mode === "image" ? thinkingLevel : undefined,
          count,
          referenceImagePath: validated.referenceImagePath,
          referenceImagePaths: validated.referenceImagePaths,
          endFramePath: validated.endFramePath,
          projectId,
          maxCredits,
        });
        finalJob = job;

        try {
          store.updateJob({
            jobId: job.id,
            status: "running",
            progress: { stage: "preparing", percent: 5, message: "CLI 执行中…" },
          });
          execRes = await executeFlowGeneration({
            browserMgr,
            store,
            job: store.getJob(job.id) || job,
          });
          const updated = store.updateJob({
            jobId: job.id,
            status: "completed",
            outputPaths: execRes.outputPaths || [],
            mediaIds: execRes.mediaIds || [],
            creditsCost: execRes.creditsCost ?? 0,
            projectId: execRes.projectId || projectId,
            error: "",
          });
          finalJob = updated.job;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          store.updateJob({
            jobId: job.id,
            status: "failed",
            error: err?.code ? `[${err.code}] ${err.message}` : err?.message || String(err),
          });
          if (NON_RETRYABLE_CODES.has(String(err?.code || "")) || attempt >= maxAttempts) {
            break;
          }
          logStderr(`↻ 第 ${attempt} 次遇到临时异常，2 秒后重试：${err.message}`, asJson);
          await new Promise((r) => setTimeout(r, 2000));
        }
      }

      if (lastErr) throw lastErr;

      await browserMgr.refreshCreditsIfWarm().catch(() => {});
      const exportedPaths = flags.out
        ? exportOutputsToTarget(execRes.outputPaths || [], flags.out)
        : execRes.outputPaths || [];
      const remainingCredits = store.getAccount()?.credits ?? null;

      emit(
        {
          ok: true,
          jobId: finalJob.id,
          mode,
          model,
          resolution: finalJob.resolution,
          creditsCost: execRes.creditsCost ?? 0,
          remainingCredits,
          outputPaths: execRes.outputPaths || [],
          exportedPaths,
          mediaIds: execRes.mediaIds || [],
        },
        [
          `✓ 生成完成（任务 ${finalJob.id}，消耗 ${execRes.creditsCost ?? 0} 积分，剩余 ${remainingCredits ?? "--"} 积分）:`,
          ...exportedPaths.map((p) => `  → ${p}`),
        ],
        asJson
      );
      return EXIT_OK;
    });
  }

  // --- upscale ---
  if (cmd === "upscale") {
    const target = positional[0];
    const targetRes = String(flags.res || flags.resolution || "").trim().toLowerCase();
    if (!target || !targetRes) {
      const err = new Error("用法: gflow upscale <jobId-or-file> --res <2k|4k|720p|1080p> [--out <path>]");
      err.code = "INVALID_ARGUMENT";
      throw err;
    }

    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      const st = store.getState();
      let job = store.getJob(target);
      let outputPath = "";
      if (!job) {
        const absTarget = path.resolve(target);
        job = (st.jobs || []).find((j) =>
          (j.outputs || []).some((o) => o && path.resolve(o.path) === absTarget)
        );
        if (job) outputPath = absTarget;
      }
      if (!job) {
        const err = new Error(`未在任务记录中找到 "${target}"，请传入有效的 jobId 或已录制的输出文件路径。`);
        err.code = "NOT_FOUND";
        throw err;
      }

      logStderr(`▶ 正在调用 Google Flow 原生超分任务 ${job.id} -> ${targetRes.toUpperCase()}…`, asJson);
      const res = await executeFlowUpscale({
        browserMgr,
        store,
        jobId: job.id,
        outputPath,
        targetResolution: targetRes,
        maxCredits: flags["max-credits"] !== undefined ? Number(flags["max-credits"]) : null,
      });

      const exportedPaths = flags.out
        ? exportOutputsToTarget([res.upscaledPath], flags.out)
        : [res.upscaledPath];

      emit(
        {
          ok: true,
          jobId: job.id,
          targetResolution: res.targetResolution,
          creditsCost: res.creditsCost,
          upscaledPath: res.upscaledPath,
          exportedPaths,
          remainingCredits: store.getAccount()?.credits ?? null,
        },
        `✓ 超分完成 (${res.displayResolution}，消耗 ${res.creditsCost} 积分): ${exportedPaths[0]}`,
        asJson
      );
      return EXIT_OK;
    });
  }

  // --- batch ---
  if (cmd === "batch") {
    const manifestPath = positional[0];
    if (!manifestPath) {
      const err = new Error("用法: gflow batch <manifest.json> [--out <dir>] [--resume] [--dry-run] [--contact-sheet <png>]");
      err.code = "INVALID_ARGUMENT";
      throw err;
    }

    const dryRun = Boolean(flags["dry-run"]);
    if (dryRun) {
      const store = new FlowStore(dataDir);
      const res = await runBatchManifest({
        manifestPath,
        store,
        browserMgr: null,
        outDirOverride: flags.out || "",
        resume: Boolean(flags.resume),
        dryRun: true,
        maxTotalCredits:
          flags["max-total-credits"] !== undefined ? Number(flags["max-total-credits"]) : null,
      });
      const lines = [
        `[Dry Run] 批处理清单: ${res.manifestPath}`,
        `输出目录: ${res.outDir}  |  待执行: ${res.pendingCount}/${res.totalItems}（跳过 ${res.skippedCount}）`,
        `预计总消耗: ${res.totalEstimatedCredits} 积分  |  当前余额: ${res.liveCredits ?? "--"} 积分`,
        ...res.items.map(
          (it, idx) =>
            `  ${String(idx + 1).padStart(2, "0")}. [${it.status}] ${it.id} (${it.mode} · ${it.model} · ${it.ratio} · ${it.resolution}${it.duration ? ` · ${it.duration}s` : ""} · x${it.count}) -> ${it.estimatedCredits} 积分`
        ),
      ];
      emit({ ok: true, ...res }, lines, asJson);
      return EXIT_OK;
    }

    return runWithBrowser(dataDir, async ({ store, browserMgr }) => {
      const res = await runBatchManifest({
        manifestPath,
        store,
        browserMgr,
        outDirOverride: flags.out || "",
        resume: Boolean(flags.resume),
        dryRun: false,
        maxTotalCredits:
          flags["max-total-credits"] !== undefined ? Number(flags["max-total-credits"]) : null,
        retries: Math.max(0, Number(flags.retries ?? 1)),
        contactSheetPath: flags["contact-sheet"] || "",
        onLog: (m) => logStderr(m, asJson),
      });
      emit(
        { ok: true, ...res },
        [
          `✓ 批处理全部完成：${res.completedCount}/${res.totalItems} 项，总消耗 ${res.totalCreditsSpent} 积分，剩余 ${res.remainingCredits ?? "--"} 积分`,
          `  输出目录: ${res.outDir}`,
          ...(res.contactSheet ? [`  拼版校样: ${res.contactSheet.outPath}`] : []),
        ],
        asJson
      );
      return EXIT_OK;
    });
  }

  const err = new Error(`未知命令 "${cmd}"。运行 "gflow --help" 查看完整用法。`);
  err.code = "INVALID_ARGUMENT";
  throw err;
}

main()
  .then((code) => {
    process.exitCode = Number.isInteger(code) ? code : EXIT_OK;
  })
  .catch((err) => {
    const asJson = process.argv.includes("--json");
    const code = exitCodeForError(err);
    const cleanMsg = sanitizeErrorMessage(err?.message || String(err));
    const errCode = err?.code || "ERROR";
    const payload = {
      ok: false,
      error: {
        code: errCode,
        message: cleanMsg,
        exitCode: code,
        ...(err?.batchProgress ? { batchProgress: err.batchProgress } : {}),
      },
    };
    if (asJson) {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      process.stderr.write(`✗ [${errCode}] ${cleanMsg}\n`);
      if (err?.batchProgress?.upscaleRecoveryHint) {
        process.stderr.write(`  ↳ ${err.batchProgress.upscaleRecoveryHint}\n`);
      }
      if (err?.batchProgress?.resumeHint) {
        process.stderr.write(`  ↳ ${err.batchProgress.resumeHint}\n`);
      } else if (code === 10) {
        process.stderr.write(`  ↳ 请运行 "gflow login" 完成一次授权后重试。\n`);
      } else if (code === 11) {
        process.stderr.write(`  ↳ 请运行 "gflow proxy set http://127.0.0.1:7890" 配置代理后重试。\n`);
      }
    }
    process.exitCode = code;
  });
