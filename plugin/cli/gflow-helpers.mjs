import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { estimateUpscaleCredits, normalizeResolution } from "../server/store.mjs";

export const EXIT_OK = 0;
export const EXIT_ERR = 1;
export const EXIT_USAGE = 2;
export const EXIT_AUTH_OR_CHALLENGE = 10;
export const EXIT_RECAPTCHA_OR_NETWORK = 11;
export const EXIT_CREDITS = 12;

export const DEFAULT_DATA_DIR = path.join(
  os.homedir(),
  ".gemini",
  "antigravity",
  "plugin_data",
  "google-flow"
);

export const NON_RETRYABLE_CODES = new Set([
  "AUTH_REQUIRED",
  "NEEDS_ATTENTION",
  "CAPTCHA_OR_CHALLENGE",
  "LOGIN_WINDOW_OPEN",
  "INSUFFICIENT_CREDITS",
  "CREDIT_CAP_EXCEEDED",
  "POLICY_BLOCKED",
  "INVALID_ARGUMENT",
  "REFERENCE_ERROR",
  "RECAPTCHA_UNAVAILABLE",
  "UPSCALE_UNAVAILABLE",
  "CANCELLED",
  "NOT_FOUND",
]);

export function exitCodeForError(err) {
  const code = String(err?.code || "").toUpperCase();
  if (
    code === "AUTH_REQUIRED" ||
    code === "NEEDS_ATTENTION" ||
    code === "CAPTCHA_OR_CHALLENGE" ||
    code === "LOGIN_WINDOW_OPEN"
  ) {
    return EXIT_AUTH_OR_CHALLENGE;
  }
  if (code === "RECAPTCHA_UNAVAILABLE" || code === "NETWORK_ERROR") {
    return EXIT_RECAPTCHA_OR_NETWORK;
  }
  if (code === "INSUFFICIENT_CREDITS" || code === "CREDIT_CAP_EXCEEDED") {
    return EXIT_CREDITS;
  }
  if (code === "INVALID_ARGUMENT" || code === "REFERENCE_ERROR") {
    return EXIT_USAGE;
  }
  return EXIT_ERR;
}

export function resolveModelAlias(rawModel, mode = "image") {
  const raw = String(rawModel || "").trim();
  if (!raw) {
    return mode === "video" ? "Omni 1.2 Flash" : "Nano Banana 3";
  }
  const key = raw.toLowerCase().replace(/[\s_-]+/g, "");
  if (mode === "image") {
    if (["nb3", "nano3", "nanobanana3", "3"].includes(key)) return "Nano Banana 3";
    if (["nb21", "nano21", "nanobanana2.1", "2.1", "nb2.1"].includes(key))
      return "Nano Banana 2.1";
    if (["nb2lite", "nano2lite", "nanobanana2lite", "lite", "2lite"].includes(key))
      return "Nano Banana 2 Lite";
    if (["nbpro", "nanopro", "nanobananapro", "pro"].includes(key))
      return "Nano Banana Pro";
    return raw;
  }
  if (["omni", "omni12", "omni1.2", "omni12flash", "omni1.2flash", "flash"].includes(key))
    return "Omni 1.2 Flash";
  if (["veo", "veo31", "veo3.1", "veolite", "veo31lite", "veo3.1lite", "lite"].includes(key))
    return "Veo 3.1 - Lite";
  if (["veofast", "veo31fast", "veo3.1fast"].includes(key)) return "Veo 3.1 - Fast";
  if (["veoquality", "veo31quality", "veo3.1quality"].includes(key))
    return "Veo 3.1 - Quality";
  return raw;
}

export function estimateJobCredits({ mode, model, resolution, duration = 8, count = 1 }) {
  const n = Math.max(1, Math.min(4, Math.round(Number(count) || 1)));
  if (mode === "image") return 0;

  const m = String(model || "Omni 1.2 Flash");
  const dur = Math.max(3, Math.min(15, Math.round(Number(duration) || 8)));
  const res = normalizeResolution(resolution || "720p", "video");
  const is360p = res === "360p";
  const upscaleExtra = estimateUpscaleCredits("video", res);

  let basePerClip = 5;
  if (/omni\s*1\.2/i.test(m)) {
    if (is360p) {
      basePerClip = dur <= 10 ? dur : 10 + (dur - 10) * 2;
    } else {
      basePerClip = dur <= 10 ? dur * 3 : 30 + (dur - 10) * 6;
    }
  } else if (/omni\s*1\.1/i.test(m)) {
    basePerClip = (is360p ? 1 : 2) * dur;
  } else if (/quality/i.test(m)) {
    basePerClip = 100;
  } else if (/fast/i.test(m)) {
    basePerClip = 20;
  } else if (/lite/i.test(m)) {
    basePerClip = 5;
  } else {
    basePerClip = 10;
  }

  return (basePerClip + upscaleExtra) * n;
}

/**
 * Simple zero-dependency flag parser supporting repeatable flags (e.g. --ref a --ref b)
 * and boolean switches (--json, --refresh, --resume, --dry-run).
 */
export function parseArgs(argv, { repeatable = [], booleans = [] } = {}) {
  const repeatSet = new Set(repeatable);
  const boolSet = new Set(["help", "h", "json", "v", "version", ...booleans]);
  const flags = {};
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx > 2) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        if (repeatSet.has(key)) {
          flags[key] = [...(flags[key] || []), val];
        } else {
          flags[key] = val;
        }
      } else {
        const key = token.slice(2);
        if (boolSet.has(key)) {
          flags[key] = true;
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
          const val = argv[++i];
          if (repeatSet.has(key)) {
            flags[key] = [...(flags[key] || []), val];
          } else {
            flags[key] = val;
          }
        } else {
          flags[key] = true;
        }
      }
    } else if (token.startsWith("-") && token.length === 2) {
      const key = token.slice(1);
      if (boolSet.has(key)) {
        flags[key] = true;
      } else if (i + 1 < argv.length) {
        flags[key] = argv[++i];
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { flags, positional };
}

/**
 * Copy generated output files cleanly to a user-specified target file or directory.
 */
export function exportOutputsToTarget(outputPaths, outTarget, { stem = "" } = {}) {
  const sources = (outputPaths || []).filter((p) => p && fs.existsSync(p));
  if (!outTarget || sources.length === 0) return [...sources];

  const resolvedOut = path.resolve(String(outTarget));
  const looksLikeDir =
    /[\\/]$/.test(String(outTarget)) ||
    (fs.existsSync(resolvedOut) && fs.statSync(resolvedOut).isDirectory()) ||
    !path.extname(resolvedOut);

  const exported = [];
  if (looksLikeDir) {
    fs.mkdirSync(resolvedOut, { recursive: true });
    sources.forEach((src, idx) => {
      const ext = path.extname(src) || ".bin";
      const filename = stem
        ? sources.length === 1
          ? `${stem}${ext}`
          : `${stem}_${idx + 1}${ext}`
        : path.basename(src);
      const dest = path.join(resolvedOut, filename);
      if (path.resolve(src) !== path.resolve(dest)) {
        fs.copyFileSync(src, dest);
      }
      exported.push(dest);
    });
  } else {
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    const parsed = path.parse(resolvedOut);
    sources.forEach((src, idx) => {
      const srcExt = path.extname(src);
      const targetExt = parsed.ext || srcExt || ".bin";
      const dest =
        sources.length === 1
          ? path.join(parsed.dir, `${parsed.name}${targetExt}`)
          : path.join(parsed.dir, `${parsed.name}_${idx + 1}${targetExt}`);
      if (path.resolve(src) !== path.resolve(dest)) {
        fs.copyFileSync(src, dest);
      }
      exported.push(dest);
    });
  }
  return exported;
}

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isFinite(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export async function acquireCliLock(dataDir, { waitMs = 15000 } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, "cli.lock");
  const deadline = Date.now() + Math.max(0, Number(waitMs) || 0);

  while (true) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
        "utf8"
      );
      fs.closeSync(fd);
      return () => {
        try {
          const cur = JSON.parse(fs.readFileSync(lockPath, "utf8"));
          if (cur?.pid === process.pid) {
            fs.unlinkSync(lockPath);
          }
        } catch {
          // ignore
        }
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      // Check if existing lock owner is stale
      let stale = false;
      try {
        const raw = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        if (!raw?.pid || !isPidAlive(raw.pid)) {
          stale = true;
        }
      } catch {
        stale = true;
      }
      if (stale) {
        try {
          fs.unlinkSync(lockPath);
        } catch {
          // ignore race
        }
        continue;
      }
      if (Date.now() >= deadline) {
        const lockErr = new Error(
          `另一个 gflow CLI 进程正在运行（锁文件：${lockPath}），请等待其结束或稍后重试。`
        );
        lockErr.code = "CLI_LOCKED";
        throw lockErr;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

export function resolveProjectByIdOrTitle(store, query) {
  const q = String(query || "").trim();
  if (!q) return null;
  const projects = store.getAccount()?.projects || [];
  const exactId = projects.find((p) => p.id === q);
  if (exactId) return exactId;
  const exactTitle = projects.find(
    (p) => String(p.title || "").toLowerCase() === q.toLowerCase()
  );
  if (exactTitle) return exactTitle;
  const partial = projects.find(
    (p) =>
      p.id.toLowerCase().startsWith(q.toLowerCase()) ||
      String(p.title || "").toLowerCase().includes(q.toLowerCase())
  );
  if (partial) return partial;
  // Allow raw UUID even if not yet cached in projects list
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)) {
    return { id: q, title: "" };
  }
  return null;
}
