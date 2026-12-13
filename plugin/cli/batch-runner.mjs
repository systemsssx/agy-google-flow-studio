import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { executeFlowGeneration } from "../server/flow-driver.mjs";
import { normalizeResolution, validateMediaInputPaths } from "../server/store.mjs";
import {
  NON_RETRYABLE_CODES,
  estimateJobCredits,
  exportOutputsToTarget,
  resolveModelAlias,
  resolveProjectByIdOrTitle,
} from "./gflow-helpers.mjs";
import { generateContactSheet } from "./contact-sheet.mjs";

function resolveRefToken(token, completedMap, baseDir) {
  const s = String(token || "").trim();
  if (!s) return "";
  if (s.startsWith("$")) {
    // Supports $itemId or $itemId[1]
    const match = s.match(/^\$([A-Za-z0-9_.-]+)(?:\[(\d+)\])?$/);
    if (!match) {
      const err = new Error(`无效的引用语法 "${s}"，应为 $itemId 或 $itemId[0]`);
      err.code = "INVALID_ARGUMENT";
      throw err;
    }
    const refId = match[1];
    const refIdx = match[2] !== undefined ? Number(match[2]) : 0;
    const prev = completedMap[refId];
    if (!prev || !Array.isArray(prev.outputs) || !prev.outputs[refIdx]) {
      const err = new Error(
        `引用的前置任务 "${refId}"（索引 ${refIdx}）尚未产出有效文件，请检查 manifest 顺序。`
      );
      err.code = "REFERENCE_ERROR";
      throw err;
    }
    return prev.outputs[refIdx];
  }
  return path.isAbsolute(s) ? s : path.resolve(baseDir, s);
}

function normalizeManifestItem(raw, idx, defaults = {}) {
  if (!raw || typeof raw !== "object") {
    const err = new Error(`第 ${idx + 1} 项配置无效（必须是对象）。`);
    err.code = "INVALID_ARGUMENT";
    throw err;
  }
  const id = String(raw.id || `item_${String(idx + 1).padStart(2, "0")}`).trim();
  const rawType = String(raw.type || raw.mode || defaults.mode || "image").toLowerCase();
  const mode = rawType === "video" || rawType === "vid" ? "video" : "image";
  const prompt = String(raw.prompt || "").trim();
  if (!prompt) {
    const err = new Error(`任务 "${id}" 缺少 prompt 字段。`);
    err.code = "INVALID_ARGUMENT";
    throw err;
  }
  const model = resolveModelAlias(
    raw.model || (mode === "video" ? defaults.videoModel : defaults.imageModel),
    mode
  );
  const aspectRatio = String(
    raw.ratio || raw.aspectRatio || (mode === "video" ? defaults.videoRatio || "16:9" : defaults.ratio || "16:9")
  ).trim();
  const resolution = normalizeResolution(
    raw.res || raw.resolution || (mode === "video" ? defaults.videoRes || "720p" : defaults.imageRes || "2k"),
    mode
  );
  const duration = Number(raw.dur ?? raw.duration ?? defaults.duration ?? 8) || 8;
  const count = Math.max(1, Math.min(4, Math.round(Number(raw.count ?? defaults.count ?? 1) || 1)));
  const thinkingLevel = String(raw.thinking || raw.thinkingLevel || defaults.thinking || "medium").toLowerCase();
  const videoMode = raw.videoMode || raw.subMode || "";

  const refs = [];
  if (raw.start) refs.push(String(raw.start));
  if (Array.isArray(raw.refs)) {
    for (const r of raw.refs) {
      if (r && !refs.includes(String(r))) refs.push(String(r));
    }
  } else if (raw.ref) {
    if (!refs.includes(String(raw.ref))) refs.push(String(raw.ref));
  }
  const endFrame = raw.end || raw.endFrame ? String(raw.end || raw.endFrame) : "";
  const outName = raw.out || raw.filename || "";

  return {
    id,
    mode,
    prompt,
    optimizedPrompt: raw.optimizedPrompt ? String(raw.optimizedPrompt).trim() : "",
    model,
    aspectRatio,
    resolution,
    duration,
    count,
    thinkingLevel,
    videoMode,
    refs,
    endFrame,
    outName,
    maxCredits: raw.maxCredits ?? null,
  };
}

export function computeItemSpecHash(item, manifestDir, upstreamHashes = {}) {
  const describeToken = (tok) => {
    const s = String(tok || "").trim();
    if (!s) return "";
    if (s.startsWith("$")) {
      const refId = s.slice(1).replace(/\[\d+\]$/, "");
      return `${s}@${upstreamHashes[refId] || "unknown"}`;
    }
    const absFile = path.isAbsolute(s) ? s : path.resolve(manifestDir, s);
    try {
      const st = fs.statSync(absFile);
      return `${absFile}|${st.size}|${Math.trunc(st.mtimeMs)}`;
    } catch {
      return `${absFile}|missing`;
    }
  };
  const canonical = {
    mode: item.mode,
    model: item.model,
    prompt: item.prompt,
    optimizedPrompt: item.optimizedPrompt || "",
    aspectRatio: item.aspectRatio,
    resolution: item.resolution,
    duration: item.mode === "video" ? item.duration : null,
    count: item.count,
    thinkingLevel: item.mode === "image" ? item.thinkingLevel : null,
    videoMode: item.videoMode || "",
    outName: item.outName || "",
    refs: (item.refs || []).map(describeToken),
    endFrame: describeToken(item.endFrame),
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex")
    .slice(0, 16);
}

export async function runBatchManifest({
  manifestPath,
  store,
  browserMgr,
  outDirOverride = "",
  resume = false,
  dryRun = false,
  maxTotalCredits = null,
  retries = 1,
  contactSheetPath = "",
  onLog = () => {},
}) {
  const absManifest = path.resolve(manifestPath);
  if (!fs.existsSync(absManifest)) {
    const err = new Error(`找不到批处理清单文件：${absManifest}`);
    err.code = "INVALID_ARGUMENT";
    throw err;
  }
  const manifestDir = path.dirname(absManifest);
  const rawManifest = JSON.parse(fs.readFileSync(absManifest, "utf8"));
  const rawItems = Array.isArray(rawManifest)
    ? rawManifest
    : Array.isArray(rawManifest.items)
      ? rawManifest.items
      : Array.isArray(rawManifest.shots)
        ? rawManifest.shots
        : null;

  if (!rawItems || rawItems.length === 0) {
    const err = new Error("批处理清单必须包含非空的 items（或 shots）数组。");
    err.code = "INVALID_ARGUMENT";
    throw err;
  }

  const defaults = rawManifest.defaults || {};
  const items = rawItems.map((item, idx) => normalizeManifestItem(item, idx, defaults));

  // Verify unique IDs & dependency ordering before spending any credits
  const seenIds = new Set();
  for (const item of items) {
    if (seenIds.has(item.id)) {
      const err = new Error(`批处理清单中存在重复的任务 ID: "${item.id}"`);
      err.code = "INVALID_ARGUMENT";
      throw err;
    }
    for (const tok of [...item.refs, item.endFrame].filter(Boolean)) {
      if (tok.startsWith("$")) {
        const refId = tok.slice(1).replace(/\[\d+\]$/, "");
        if (!seenIds.has(refId)) {
          const err = new Error(
            `任务 "${item.id}" 引用了尚未在其前方定义的 "${tok}"，请调整清单顺序。`
          );
          err.code = "INVALID_ARGUMENT";
          throw err;
        }
      } else {
        const absFile = path.isAbsolute(tok) ? tok : path.resolve(manifestDir, tok);
        if (!fs.existsSync(absFile)) {
          const err = new Error(`任务 "${item.id}" 引用的本地图片不存在：${absFile}`);
          err.code = "REFERENCE_ERROR";
          throw err;
        }
      }
    }
    seenIds.add(item.id);
  }

  const outDir = outDirOverride
    ? path.resolve(outDirOverride)
    : rawManifest.outDir
      ? path.resolve(manifestDir, rawManifest.outDir)
      : path.join(manifestDir, "flow_outputs");

  const statePath = `${absManifest}.state.json`;
  let checkpoint = { manifestPath: absManifest, outDir, completed: {} };
  if (resume && fs.existsSync(statePath)) {
    try {
      const loaded = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (loaded && typeof loaded.completed === "object") {
        checkpoint = loaded;
      }
    } catch {
      // ignore corrupted checkpoint
    }
  }

  // Filter out completed items whose exported files exist, specHash matches, AND no upstream $id was dirtied/re-rolled
  const upstreamHashes = {};
  const dirtyIds = new Set();
  const plan = items.map((item) => {
    const specHash = computeItemSpecHash(item, manifestDir, upstreamHashes);
    upstreamHashes[item.id] = specHash;
    const prev = checkpoint.completed?.[item.id];
    const filesExist =
      Boolean(prev) &&
      Array.isArray(prev.outputs) &&
      prev.outputs.length > 0 &&
      prev.outputs.every((p) => fs.existsSync(p));
    const hashMatches = prev?.specHash
      ? prev.specHash === specHash
      : prev?.model === item.model && prev?.resolution === item.resolution;
    const refIds = [...item.refs, item.endFrame]
      .filter((t) => t && t.startsWith("$"))
      .map((t) => t.slice(1).replace(/\[\d+\]$/, ""));
    const hasDirtyUpstream = refIds.some((refId) => {
      if (dirtyIds.has(refId)) return true;
      const curUpJob = checkpoint.completed?.[refId]?.jobId || "";
      const recordedUpJob = prev?.upstreamJobIds?.[refId];
      return Boolean(recordedUpJob && curUpJob && recordedUpJob !== curUpJob);
    });
    const alreadyDone = Boolean(resume && filesExist && hashMatches && !hasDirtyUpstream);
    if (!alreadyDone) {
      dirtyIds.add(item.id);
    }
    const invalidatedReason =
      resume && filesExist && (!hashMatches || hasDirtyUpstream)
        ? hasDirtyUpstream
          ? "upstream_changed"
          : "spec_changed"
        : null;
    const estCredits = alreadyDone
      ? 0
      : estimateJobCredits({
          mode: item.mode,
          model: item.model,
          resolution: item.resolution,
          duration: item.duration,
          count: item.count,
        });
    return { item, specHash, refIds, alreadyDone, invalidatedReason, estCredits, prev };
  });

  const totalEstimatedCredits = plan.reduce((sum, p) => sum + p.estCredits, 0);
  const liveCredits = store.getAccount()?.credits ?? null;

  if (maxTotalCredits !== null && totalEstimatedCredits > maxTotalCredits) {
    const err = new Error(
      `批处理预计总消耗 ${totalEstimatedCredits} 积分，超出 --max-total-credits (${maxTotalCredits}) 上限，已中止。`
    );
    err.code = "CREDIT_CAP_EXCEEDED";
    throw err;
  }

  if (dryRun) {
    return {
      dryRun: true,
      manifestPath: absManifest,
      outDir,
      statePath,
      liveCredits,
      totalItems: items.length,
      skippedCount: plan.filter((p) => p.alreadyDone).length,
      pendingCount: plan.filter((p) => !p.alreadyDone).length,
      totalEstimatedCredits,
      items: plan.map((p) => ({
        id: p.item.id,
        mode: p.item.mode,
        model: p.item.model,
        ratio: p.item.aspectRatio,
        resolution: p.item.resolution,
        duration: p.item.mode === "video" ? p.item.duration : undefined,
        count: p.item.count,
        refs: p.item.refs,
        endFrame: p.item.endFrame || undefined,
        status: p.alreadyDone ? "already_done" : p.invalidatedReason ? "rerun_modified" : "pending",
        specHash: p.specHash,
        estimatedCredits: p.estCredits,
      })),
    };
  }

  if (liveCredits !== null && totalEstimatedCredits > liveCredits) {
    const err = new Error(
      `当前账号剩余积分 (${liveCredits}) 不足以支付本次批处理预估总额 (${totalEstimatedCredits} 积分)。`
    );
    err.code = "INSUFFICIENT_CREDITS";
    throw err;
  }

  fs.mkdirSync(outDir, { recursive: true });

  // Resolve optional manifest-level project
  let projectId = store.getAccount()?.activeProjectId || "";
  if (rawManifest.project) {
    const matched = resolveProjectByIdOrTitle(store, rawManifest.project);
    if (matched?.id) projectId = matched.id;
  }

  const saveCheckpoint = () => {
    checkpoint.updatedAt = new Date().toISOString();
    fs.writeFileSync(statePath, JSON.stringify(checkpoint, null, 2), "utf8");
  };

  let totalCreditsSpent = 0;
  const results = [];

  for (let i = 0; i < plan.length; i++) {
    const { item, specHash, refIds, alreadyDone, invalidatedReason, prev } = plan[i];
    if (alreadyDone) {
      onLog(`[${i + 1}/${plan.length}] 跳过已完成: ${item.id} -> ${prev.outputs.join(", ")}`);
      results.push({ id: item.id, status: "skipped", outputs: prev.outputs, creditsCost: 0 });
      continue;
    }
    if (invalidatedReason) {
      onLog(`[${i + 1}/${plan.length}] 检测到 ${item.id} ${invalidatedReason === "upstream_changed" ? "上游依赖已更新" : "参数或参考图已变更"}，将自动重跑该项…`);
    }

    const resolvedRefs = item.refs.map((tok) =>
      resolveRefToken(tok, checkpoint.completed, manifestDir)
    );
    const resolvedEnd = item.endFrame
      ? resolveRefToken(item.endFrame, checkpoint.completed, manifestDir)
      : "";

    const validated = validateMediaInputPaths({
      mode: item.mode,
      aspectRatio: item.aspectRatio,
      referenceImagePaths: resolvedRefs,
      endFramePath: resolvedEnd,
    });

    onLog(
      `[${i + 1}/${plan.length}] 开始执行 ${item.id} (${item.mode} · ${item.model} · ${item.resolution}${item.mode === "video" ? ` · ${item.duration}s` : ""})…`
    );

    let lastErr = null;
    let execRes = null;
    let createdJob = null;
    const maxAttempts = Math.max(1, Number(retries) + 1);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const { job } = store.createJob({
        mode: item.mode,
        videoMode: item.videoMode || undefined,
        prompt: item.prompt,
        optimizedPrompt: item.optimizedPrompt || undefined,
        model: item.model,
        aspectRatio: item.aspectRatio,
        duration: item.duration,
        resolution: item.resolution,
        thinkingLevel: item.mode === "image" ? item.thinkingLevel : undefined,
        count: item.count,
        referenceImagePath: validated.referenceImagePath,
        referenceImagePaths: validated.referenceImagePaths,
        endFramePath: validated.endFramePath,
        projectId,
        maxCredits: item.maxCredits,
      });
      createdJob = job;

      try {
        store.updateJob({
          jobId: job.id,
          status: "running",
          progress: { stage: "preparing", percent: 5, message: `批处理 ${item.id}` },
        });
        execRes = await executeFlowGeneration({
          browserMgr,
          store,
          job: store.getJob(job.id) || job,
        });
        store.updateJob({
          jobId: job.id,
          status: "completed",
          outputPaths: execRes.outputPaths || [],
          mediaIds: execRes.mediaIds || [],
          creditsCost: execRes.creditsCost ?? 0,
          projectId: execRes.projectId || projectId,
          error: "",
        });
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
        onLog(`  ↻ ${item.id} 第 ${attempt} 次遇到临时错误，2 秒后自动重试：${err.message}`);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }

    if (lastErr) {
      const latestJob = createdJob ? store.getJob(createdJob.id) : null;
      const recordedOutputs = (latestJob?.outputs || []).map((o) => o?.path).filter(Boolean);
      const isUpscalableTarget = ["2k", "4k", "1080p"].includes(
        String(item.resolution || "").toLowerCase()
      );
      let upscaleRecoveryHint = "";
      if (latestJob && recordedOutputs.length > 0 && isUpscalableTarget) {
        checkpoint.partial = checkpoint.partial || {};
        checkpoint.partial[item.id] = {
          stage1JobId: latestJob.id,
          mediaIds: latestJob.mediaIds || [],
          outputs: recordedOutputs,
          targetResolution: item.resolution,
          failedAt: new Date().toISOString(),
        };
        upscaleRecoveryHint = `Stage-1 底片已生成（jobId: ${latestJob.id}），请优先运行 gflow upscale ${latestJob.id} --res ${item.resolution} 补做超分，避免重扣生成积分。`;
      }
      saveCheckpoint();
      lastErr.batchProgress = {
        completedCount: Object.keys(checkpoint.completed).length,
        totalCount: plan.length,
        failedItemId: item.id,
        upscaleRecoveryHint: upscaleRecoveryHint || undefined,
        resumeHint: `请处理提示问题（如需登录验证请运行: gflow login），然后运行 --resume 从 "${item.id}" 继续。`,
      };
      throw lastErr;
    }

    const exportTarget = item.outName
      ? path.isAbsolute(item.outName)
        ? item.outName
        : path.join(outDir, item.outName)
      : outDir;
    const exportedPaths = exportOutputsToTarget(execRes.outputPaths || [], exportTarget, {
      stem: item.outName ? "" : `${String(i + 1).padStart(2, "0")}_${item.id}`,
    });

    const spent = Number(execRes.creditsCost || 0);
    const actualResolution = store.getJob(createdJob.id)?.resolution || item.resolution;
    const wasDowngraded = actualResolution !== item.resolution;
    const upstreamJobIds = {};
    for (const rId of refIds) {
      if (checkpoint.completed?.[rId]?.jobId) {
        upstreamJobIds[rId] = checkpoint.completed[rId].jobId;
      }
    }
    totalCreditsSpent += spent;
    checkpoint.completed[item.id] = {
      jobId: createdJob.id,
      ...(wasDowngraded ? { downgradedFrom: item.resolution } : { specHash }),
      ...(Object.keys(upstreamJobIds).length > 0 ? { upstreamJobIds } : {}),
      mode: item.mode,
      model: item.model,
      resolution: actualResolution,
      outputs: exportedPaths,
      mediaIds: execRes.mediaIds || [],
      creditsCost: spent,
      completedAt: new Date().toISOString(),
    };
    if (checkpoint.partial?.[item.id]) {
      delete checkpoint.partial[item.id];
    }
    saveCheckpoint();

    onLog(`  ✓ ${item.id} 完成 -> ${exportedPaths.join(", ")} (${spent} 积分)`);
    results.push({
      id: item.id,
      jobId: createdJob.id,
      status: "completed",
      outputs: exportedPaths,
      creditsCost: spent,
    });
  }

  let contactSheet = null;
  const imageFiles = Object.values(checkpoint.completed)
    .filter((entry) => entry.mode === "image")
    .flatMap((entry) => entry.outputs || [])
    .filter((p) => fs.existsSync(p));

  if (contactSheetPath && imageFiles.length > 0) {
    contactSheet = await generateContactSheet({
      inputs: imageFiles,
      outPath: path.resolve(contactSheetPath),
      title: rawManifest.title || path.basename(absManifest),
    });
  }

  await browserMgr.refreshCreditsIfWarm().catch(() => {});

  return {
    dryRun: false,
    manifestPath: absManifest,
    outDir,
    statePath,
    totalItems: plan.length,
    completedCount: Object.keys(checkpoint.completed).length,
    totalCreditsSpent,
    remainingCredits: store.getAccount()?.credits ?? null,
    contactSheet,
    results,
  };
}
