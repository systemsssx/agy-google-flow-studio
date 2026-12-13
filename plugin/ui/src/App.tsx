import * as React from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";
import {
  callServerTool,
  createStudioApp,
  extractToolError,
  toggleAuxPane,
} from "./lib/mcp-client";
import {
  applyInitialHostContext,
  applyLiveHostContextChange,
  getEffectiveTheme,
  initializePreConnectTheme,
  subscribeThemeChange,
  toggleManualTheme,
  type ThemeMode,
} from "./lib/theme";
import {
  DEFAULT_STUDIO_STATE,
  INITIAL_DRAFT,
  MAX_UPLOAD_BYTES,
  PREVIEW_CONCURRENCY,
  basenameOf,
  filterJobsByProject,
  getGalleryMediaSequence,
  getModelsForMode,
  getVideoDurationControlKind,
  hasActiveJobs,
  normalizeDurationForModel,
  sanitizeModelChoice,
  supportsThinkingLevel,
} from "./lib/studio-utils";
import type {
  AlertLevel,
  DraftSettingsState,
  DraftState,
  FilterView,
  ImageResolution,
  JobMode,
  LightboxMedia,
  MediaPreviewEntry,
  ResolvedAlert,
  SelectedMediaItem,
  StudioState,
  SyncProgress,
  UiLanguage,
} from "./lib/studio-types";
import { AtelierHeader } from "./components/atelier/AtelierHeader";
import { AtelierGallery } from "./components/atelier/AtelierGallery";
import { AtelierComposer } from "./components/atelier/AtelierComposer";
import {
  AuthSheet,
  CinemaLightbox,
  DeleteConfirmSheet,
  SettingsSheet,
} from "./components/atelier/AtelierModals";

function mergeState(prev: StudioState, incoming: Record<string, unknown>): StudioState {
  const next = (incoming.state && typeof incoming.state === "object"
    ? incoming.state
    : incoming) as Partial<StudioState>;
  return {
    ...prev,
    auth: next.auth ? { ...prev.auth, ...next.auth } : prev.auth,
    account: next.account ? { ...prev.account, ...next.account } : prev.account,
    settings: next.settings ? { ...prev.settings, ...next.settings } : prev.settings,
    jobs: Array.isArray(next.jobs) ? next.jobs : prev.jobs,
    models: next.models !== undefined ? next.models : prev.models,
    outputDir: typeof next.outputDir === "string" ? next.outputDir : prev.outputDir,
    syncProgress: next.syncProgress !== undefined ? next.syncProgress : prev.syncProgress,
    focusJobId:
      typeof incoming.focusJobId === "string"
        ? incoming.focusJobId
        : next.focusJobId ?? prev.focusJobId,
    notice: incoming.notice !== undefined ? (incoming.notice as StudioState["notice"]) : next.notice,
  };
}

export const App: React.FC = () => {
  const [state, setState] = React.useState<StudioState>(DEFAULT_STUDIO_STATE);
  const [theme, setTheme] = React.useState<ThemeMode>(() => getEffectiveTheme());
  const [lang, setLang] = React.useState<UiLanguage>("zh-CN");
  const [activeFilter, setActiveFilter] = React.useState<FilterView>("all");
  const [draft, setDraft] = React.useState<DraftState>(INITIAL_DRAFT);
  const [previewCache, setPreviewCache] = React.useState<Record<string, MediaPreviewEntry>>({});

  // Multi-select & modals
  const [multiSelectMode, setMultiSelectMode] = React.useState(false);
  const [selectedMap, setSelectedMap] = React.useState<Map<string, SelectedMediaItem>>(new Map());
  const [lightboxMedia, setLightboxMedia] = React.useState<LightboxMedia | null>(null);
  const [authOpen, setAuthOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [settingsDraft, setSettingsDraft] = React.useState<DraftSettingsState>({
    proxyServer: "",
    flowUrl: "https://flow.google.com",
    outputDir: "",
    defaultImageModel: "Nano Banana 3",
    defaultVideoModel: "Omni 1.2 Flash",
    language: "zh-CN",
  });
  const [confirmDelete, setConfirmDelete] = React.useState<{
    title: string;
    message: string;
    showRemoteOption: boolean;
    onConfirm: (deleteRemote: boolean) => void;
  } | null>(null);

  // Busy & toast states
  const [busyGenerate, setBusyGenerate] = React.useState(false);
  const [busyUpload, setBusyUpload] = React.useState(false);
  const [busyCredits, setBusyCredits] = React.useState(false);
  const [busyProject, setBusyProject] = React.useState(false);
  const [busySync, setBusySync] = React.useState(false);
  const [syncProgress, setSyncProgress] = React.useState<SyncProgress | null>(null);
  const [busyAuth, setBusyAuth] = React.useState(false);
  const [busyLoginWin, setBusyLoginWin] = React.useState(false);
  const [busySettings, setBusySettings] = React.useState(false);
  const [deletingMap, setDeletingMap] = React.useState<Record<string, boolean>>({});
  const [upscalingMap, setUpscalingMap] = React.useState<Record<string, string>>({});
  const [toast, setToast] = React.useState<ResolvedAlert | null>(null);

  const appRef = React.useRef<McpApp | null>(null);
  const promptRef = React.useRef<HTMLTextAreaElement | null>(null);
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const previewCacheRef = React.useRef(previewCache);
  previewCacheRef.current = previewCache;
  const mountedRef = React.useRef(true);
  const previewInFlightRef = React.useRef(new Set<string>());
  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const showToast = React.useCallback((text: string, level: AlertLevel = "info") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, level, kind: "manual" });
    if (level !== "err") {
      toastTimerRef.current = setTimeout(() => setToast(null), 4200);
    }
  }, []);

  const applyIncoming = React.useCallback((payload: Record<string, unknown>) => {
    setState((prev) => {
      const merged = mergeState(prev, payload);
      if (merged.settings?.language === "en" || merged.settings?.language === "zh-CN") {
        setLang(merged.settings.language);
      }
      return merged;
    });
  }, []);

  const refreshState = React.useCallback(async () => {
    const app = appRef.current;
    if (!app) return;
    const res = await callServerTool<Record<string, unknown>>(app, "get_state", {});
    if (res.ok && res.data) {
      applyIncoming(res.data);
    }
  }, [applyIncoming]);

  // Connect to Antigravity MCP App host
  React.useEffect(() => {
    initializePreConnectTheme();
    const unsub = subscribeThemeChange(setTheme);
    const app = createStudioApp();
    appRef.current = app;

    app.ontoolresult = (result) => {
      const sc = result?.structuredContent as Record<string, unknown> | undefined;
      if (sc && typeof sc === "object") {
        applyIncoming(sc);
      }
    };

    app.onhostcontextchanged = (ctx) => {
      applyLiveHostContextChange(ctx);
    };

    app
      .connect()
      .then(() => {
        applyInitialHostContext(app.getHostContext());
        return refreshState();
      })
      .catch(() => {
        applyInitialHostContext();
      });

    return () => {
      unsub();
    };
  }, [applyIncoming, refreshState]);

  // Active jobs 2s polling (never touches composer focus)
  const hasRunning = hasActiveJobs(state.jobs);
  React.useEffect(() => {
    if (!hasRunning && !busySync) return;
    const id = setInterval(() => {
      refreshState().catch(() => {});
    }, 2000);
    return () => clearInterval(id);
  }, [hasRunning, busySync, refreshState]);

  // Project-filtered jobs & gallery list
  const projectJobs = React.useMemo(
    () =>
      filterJobsByProject(
        state.jobs || [],
        state.account?.activeProjectId,
        state.account?.projects
      ),
    [state.jobs, state.account?.activeProjectId, state.account?.projects]
  );

  const navSequence = React.useMemo(
    () => getGalleryMediaSequence(projectJobs, activeFilter),
    [projectJobs, activeFilter]
  );

  // Lazy concurrent media preview loader (never drops in-flight previews on re-render)
  React.useEffect(() => {
    const app = appRef.current;
    if (!app) return;
    const needed: Array<{ path: string; isVideo: boolean }> = [];
    for (const job of projectJobs) {
      if (job.status !== "completed" || !Array.isArray(job.outputs)) continue;
      for (const out of job.outputs) {
        if (!out?.path || out.exists === false) continue;
        if (previewCacheRef.current[out.path] || previewInFlightRef.current.has(out.path)) continue;
        needed.push({
          path: out.path,
          isVideo: Boolean(out.mimeType?.startsWith("video/")) || job.mode === "video",
        });
      }
    }
    for (const rp of [...draft.referenceImagePaths, draft.endFramePath].filter(Boolean)) {
      if (!previewCacheRef.current[rp] && !previewInFlightRef.current.has(rp)) {
        needed.push({ path: rp, isVideo: false });
      }
    }
    if (needed.length === 0) return;

    const queue = needed.slice(0, 32);
    const workers = Array.from({ length: Math.min(PREVIEW_CONCURRENCY, queue.length) }, async () => {
      while (mountedRef.current && queue.length > 0) {
        const item = queue.shift()!;
        if (previewInFlightRef.current.has(item.path)) continue;
        previewInFlightRef.current.add(item.path);
        try {
          const res = await callServerTool<MediaPreviewEntry>(app, "get_media_preview", {
            path: item.path,
            includeVideoDataUrl: item.isVideo,
          });
          if (mountedRef.current && res.ok && res.data) {
            setPreviewCache((prev) => ({ ...prev, [item.path]: res.data! }));
          }
        } catch {
          // ignore preview fetch failure
        } finally {
          previewInFlightRef.current.delete(item.path);
        }
      }
    });
    void Promise.all(workers);
  }, [projectJobs, draft.referenceImagePaths, draft.endFramePath]);

  // Keyboard navigation in Lightbox
  React.useEffect(() => {
    if (!lightboxMedia) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxMedia(null);
        return;
      }
      const idx = navSequence.findIndex((i) => i.path === lightboxMedia.path);
      if (e.key === "ArrowLeft" && idx > 0) {
        handleOpenLightbox(navSequence[idx - 1].path, navSequence[idx - 1].jobId);
      } else if (e.key === "ArrowRight" && idx >= 0 && idx < navSequence.length - 1) {
        handleOpenLightbox(navSequence[idx + 1].path, navSequence[idx + 1].jobId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxMedia, navSequence]);

  const handleOpenLightbox = React.useCallback((filePath: string, jobId: string) => {
    const job = (stateRef.current.jobs || []).find((j) => j.id === jobId);
    const out = job?.outputs?.find((o) => o.path === filePath);
    setLightboxMedia({
      path: filePath,
      filename: out?.filename || basenameOf(filePath),
      mimeType: out?.mimeType || (job?.mode === "video" ? "video/mp4" : "image/png"),
      jobId,
      exists: out?.exists !== false,
    });
  }, []);

  // --- Server Actions ---
  const handleRefreshCredits = React.useCallback(async () => {
    const app = appRef.current;
    if (!app || busyCredits) return;
    setBusyCredits(true);
    try {
      const res = await callServerTool<Record<string, unknown>>(app, "flow_get_account_status", {
        refresh: true,
      });
      if (res.ok && res.data) {
        applyIncoming(res.data);
        showToast(lang === "en" ? "Credits synced." : "已刷新实时积分。", "ok");
      } else {
        showToast(extractToolError(res.raw, "刷新积分失败"), "err");
      }
    } finally {
      setBusyCredits(false);
    }
  }, [applyIncoming, busyCredits, lang, showToast]);

  const handleSelectProject = React.useCallback(
    async (projectId: string) => {
      const app = appRef.current;
      if (!app) return;
      const proj = (stateRef.current.account?.projects || []).find((p) => p.id === projectId);
      const res = await callServerTool<Record<string, unknown>>(app, "flow_select_project", {
        projectId,
        title: proj?.title || "",
      });
      if (res.ok && res.data) applyIncoming(res.data);
    },
    [applyIncoming]
  );

  const handleRefreshProjects = React.useCallback(async () => {
    const app = appRef.current;
    if (!app || busyProject) return;
    setBusyProject(true);
    try {
      const res = await callServerTool<Record<string, unknown>>(app, "flow_list_projects", {
        refresh: true,
      });
      if (res.ok && res.data) {
        applyIncoming(res.data);
        showToast(lang === "en" ? "Projects refreshed." : "项目列表已更新。", "ok");
      }
    } finally {
      setBusyProject(false);
    }
  }, [applyIncoming, busyProject, lang, showToast]);

  const handleCreateProject = React.useCallback(
    async (title: string) => {
      const app = appRef.current;
      if (!app) return;
      setBusyProject(true);
      try {
        const res = await callServerTool<Record<string, unknown>>(app, "flow_create_project", {
          title,
        });
        if (res.ok && res.data) {
          applyIncoming(res.data);
          showToast(lang === "en" ? "Project created." : "已创建并切换新项目。", "ok");
        } else {
          showToast(extractToolError(res.raw, "创建项目失败"), "err");
        }
      } finally {
        setBusyProject(false);
      }
    },
    [applyIncoming, lang, showToast]
  );

  const handleSyncProjectMedia = React.useCallback(async () => {
    const app = appRef.current;
    if (!app || busySync) return;
    setBusySync(true);
    setSyncProgress({
      active: true,
      stage: "syncing",
      current: 0,
      total: 0,
      syncedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      percent: 15,
      message: "",
    });
    try {
      const res = await callServerTool<Record<string, unknown>>(
        app,
        "flow_sync_project_media",
        { projectId: stateRef.current.account?.activeProjectId || undefined },
        { timeout: 180000 }
      );
      if (res.ok && res.data) {
        applyIncoming(res.data);
        const synced = Number(res.data.syncedCount || 0);
        showToast(
          lang === "en" ? `Synced ${synced} cloud items.` : `同步完成，新增 ${synced} 条云端素材。`,
          "ok"
        );
      } else {
        showToast(extractToolError(res.raw, "同步素材失败"), "err");
      }
    } finally {
      setBusySync(false);
      setSyncProgress(null);
    }
  }, [applyIncoming, busySync, lang, showToast]);

  const handleUploadFile = React.useCallback(
    async (file: File, target: "ref" | "endFrame") => {
      const app = appRef.current;
      if (!app) return;
      if (file.size > MAX_UPLOAD_BYTES) {
        showToast(lang === "en" ? "Image exceeds 10 MiB limit." : "单张图片不能超过 10 MiB。", "err");
        return;
      }
      setBusyUpload(true);
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("读取图片失败"));
          reader.readAsDataURL(file);
        });
        const res = await callServerTool<{ path?: string }>(app, "upload_reference_media", {
          filename: file.name,
          mimeType: file.type || "image/png",
          dataUrl,
        });
        if (!res.ok || !res.data?.path) {
          showToast(extractToolError(res.raw, "上传参考图失败"), "err");
          return;
        }
        const savedPath = res.data.path;
        setPreviewCache((prev) => ({
          ...prev,
          [savedPath]: { previewable: true, dataUrl, mimeType: file.type || "image/png" },
        }));
        setDraft((prev) =>
          target === "endFrame"
            ? { ...prev, mode: "video", videoMode: "frames", endFramePath: savedPath }
            : {
                ...prev,
                referenceImagePaths: prev.referenceImagePaths.includes(savedPath)
                  ? prev.referenceImagePaths
                  : [...prev.referenceImagePaths, savedPath],
              }
        );
      } finally {
        setBusyUpload(false);
      }
    },
    [lang, showToast]
  );

  const handleGenerate = React.useCallback(async () => {
    const app = appRef.current;
    const prompt = draft.prompt.trim();
    if (!app || !prompt || busyGenerate) return;
    setBusyGenerate(true);
    try {
      const models = getModelsForMode(stateRef.current.models, draft.mode);
      const effectiveModel = sanitizeModelChoice(models, draft.model);
      const args: Record<string, unknown> = {
        mode: draft.mode,
        prompt,
        model: effectiveModel,
        aspectRatio: draft.aspectRatio,
        count: Number(draft.count || 1),
        wait: false,
      };
      if (draft.referenceImagePaths.length > 0) {
        args.referenceImagePaths = [...draft.referenceImagePaths];
        args.referenceImagePath = draft.referenceImagePaths[0];
      }
      if (draft.mode === "video") {
        args.videoMode = draft.endFramePath.trim() ? "frames" : draft.videoMode;
        args.resolution = draft.resolution || "720p";
        if (getVideoDurationControlKind(effectiveModel) !== "none") {
          args.duration = Number(draft.duration || 8);
        }
        if (draft.endFramePath.trim()) args.endFramePath = draft.endFramePath.trim();
      } else {
        args.resolution = draft.imageResolution || "2k";
        if (supportsThinkingLevel(effectiveModel)) {
          args.thinkingLevel = draft.thinkingLevel || "medium";
        }
      }

      const res = await callServerTool<Record<string, unknown>>(app, "flow_generate", args);
      if (!res.ok) {
        showToast(extractToolError(res.raw, "提交生成失败"), "err");
        return;
      }
      setDraft((prev) => ({
        ...prev,
        prompt: "",
        referenceImagePaths: [],
        endFramePath: "",
      }));
      if (res.data) applyIncoming(res.data);
      showToast(lang === "en" ? "Added to render queue." : "已提交后台渲染…", "info");
    } finally {
      setBusyGenerate(false);
    }
  }, [applyIncoming, busyGenerate, draft, lang, showToast]);

  const handleUpscale = React.useCallback(
    async (filePath: string, jobId: string, target: "4k" | "1080p") => {
      const app = appRef.current;
      if (!app || upscalingMap[filePath]) return;
      const label = target === "4k" ? "4K" : "1080p";
      setUpscalingMap((p) => ({ ...p, [filePath]: target }));
      showToast(
        lang === "en" ? `Upscaling to ${label}…` : `正在调用 Flow 原生超分至 ${label}…`,
        "info"
      );
      try {
        const res = await callServerTool<{
          upscaledPath?: string;
          creditsCost?: number;
          state?: Record<string, unknown>;
        }>(app, "flow_upscale", { jobId, outputPath: filePath, targetResolution: target }, { timeout: 240000 });
        if (!res.ok) {
          showToast(`${label} 超分失败：${extractToolError(res.raw, "请检查授权或积分")}`, "err");
          return;
        }
        if (res.data?.state) applyIncoming(res.data);
        else await refreshState();
        if (res.data?.upscaledPath && lightboxMedia?.path === filePath) {
          handleOpenLightbox(res.data.upscaledPath, jobId);
        }
        showToast(
          lang === "en" ? `Upscaled to ${label}.` : `已完成 ${label} 超分并更新本地文件。`,
          "ok"
        );
      } finally {
        setUpscalingMap((p) => {
          const next = { ...p };
          delete next[filePath];
          return next;
        });
      }
    },
    [applyIncoming, handleOpenLightbox, lang, lightboxMedia?.path, refreshState, showToast, upscalingMap]
  );

  const handleDownload = React.useCallback(
    async (filePath: string) => {
      const app = appRef.current;
      if (!app) return;
      const res = await callServerTool<{ savedPath?: string }>(app, "save_media_copy", {
        sourcePath: filePath,
      });
      if (res.ok && res.data?.savedPath) {
        showToast(
          lang === "en" ? `Saved to ${basenameOf(res.data.savedPath)}` : `已导出至 ${res.data.savedPath}`,
          "ok"
        );
      } else {
        showToast(extractToolError(res.raw, "导出失败"), "err");
      }
    },
    [lang, showToast]
  );

  const handleReuseJob = React.useCallback(
    (jobId: string) => {
      const job = (stateRef.current.jobs || []).find((j) => j.id === jobId);
      if (!job) return;
      const nextMode: JobMode = job.mode === "video" ? "video" : "image";
      const models = getModelsForMode(stateRef.current.models, nextMode);
      const nextModel = sanitizeModelChoice(models, job.model);
      const rawImgRes = String(job.resolution || "").toLowerCase();
      setDraft((prev) => ({
        ...prev,
        mode: nextMode,
        videoMode: job.videoMode === "ingredients" ? "ingredients" : "frames",
        prompt: job.prompt || "",
        model: nextModel,
        aspectRatio:
          nextMode === "video" && !["16:9", "9:16"].includes(job.aspectRatio || "")
            ? "16:9"
            : job.aspectRatio || "16:9",
        duration: normalizeDurationForModel(nextModel, job.duration || 8),
        resolution: nextMode === "video" ? job.resolution || "720p" : prev.resolution,
        imageResolution:
          nextMode === "image" && (rawImgRes === "1k" || rawImgRes === "4k")
            ? (rawImgRes as ImageResolution)
            : "2k",
        count: String(job.count || 1),
        referenceImagePaths: Array.isArray(job.referenceImagePaths) ? [...job.referenceImagePaths] : [],
        endFramePath: job.endFramePath || "",
      }));
      requestAnimationFrame(() => promptRef.current?.focus());
    },
    []
  );

  const handleCancelJob = React.useCallback(
    async (jobId: string) => {
      const app = appRef.current;
      if (!app) return;
      const res = await callServerTool<Record<string, unknown>>(app, "flow_cancel_job", { jobId });
      if (res.ok && res.data) applyIncoming(res.data);
    },
    [applyIncoming]
  );

  const handleRetryJob = React.useCallback(
    async (jobId: string) => {
      const app = appRef.current;
      const job = (stateRef.current.jobs || []).find((j) => j.id === jobId);
      if (!app || !job) return;
      const res = await callServerTool<Record<string, unknown>>(app, "flow_generate", {
        mode: job.mode,
        prompt: job.prompt,
        model: job.model,
        aspectRatio: job.aspectRatio,
        resolution: job.resolution,
        duration: job.mode === "video" ? job.duration : undefined,
        count: job.count || 1,
        referenceImagePaths: job.referenceImagePaths,
        endFramePath: job.endFramePath || undefined,
        wait: false,
      });
      if (res.ok && res.data) {
        applyIncoming(res.data);
        showToast(lang === "en" ? "Job resubmitted." : "已重新提交渲染…", "info");
      } else {
        showToast(extractToolError(res.raw, "重试失败"), "err");
      }
    },
    [applyIncoming, lang, showToast]
  );

  const handleDeleteJob = React.useCallback(
    async (jobId: string) => {
      const app = appRef.current;
      if (!app) return;
      const res = await callServerTool<Record<string, unknown>>(app, "delete_job", {
        jobId,
        deleteFiles: true,
      });
      if (res.ok && res.data) applyIncoming(res.data);
    },
    [applyIncoming]
  );

  const executeDeleteMedia = React.useCallback(
    async (filePath: string, jobId: string, deleteRemote: boolean) => {
      const app = appRef.current;
      if (!app) return;
      setDeletingMap((p) => ({ ...p, [filePath]: true }));
      try {
        const res = await callServerTool<Record<string, unknown>>(app, "delete_media", {
          path: filePath,
          jobId,
          deleteFile: true,
          deleteRemote,
        });
        if (res.ok && res.data) {
          applyIncoming(res.data);
          if (lightboxMedia?.path === filePath) setLightboxMedia(null);
          showToast(lang === "en" ? "Deleted." : "已删除。", "ok");
        } else {
          showToast(extractToolError(res.raw, "删除失败"), "err");
        }
      } finally {
        setDeletingMap((p) => {
          const next = { ...p };
          delete next[filePath];
          return next;
        });
      }
    },
    [applyIncoming, lang, lightboxMedia?.path, showToast]
  );

  const requestDeleteMedia = React.useCallback(
    (filePath: string, jobId: string) => {
      setConfirmDelete({
        title: lang === "en" ? "Delete media?" : "删除作品",
        message:
          lang === "en"
            ? `Remove "${basenameOf(filePath)}" from local library?`
            : `确定删除「${basenameOf(filePath)}」及其本地文件吗？`,
        showRemoteOption: stateRef.current.auth?.status === "logged_in",
        onConfirm: (deleteRemote) => {
          setConfirmDelete(null);
          void executeDeleteMedia(filePath, jobId, deleteRemote);
        },
      });
    },
    [executeDeleteMedia, lang]
  );

  const activeJobsCount = projectJobs.filter(
    (j) => j.status === "queued" || j.status === "running"
  ).length;
  const lightboxJob = lightboxMedia
    ? (state.jobs || []).find((j) => j.id === lightboxMedia.jobId) || null
    : null;

  return (
    <div className="atelier-shell">
      <div className="atelier-wash" aria-hidden="true" />

      <AtelierHeader
        state={state}
        lang={lang}
        activeFilter={activeFilter}
        activeCount={activeJobsCount}
        hasMedia={navSequence.length > 0}
        multiSelectMode={multiSelectMode}
        busyCredits={busyCredits}
        busyProject={busyProject}
        busySync={busySync}
        syncProgress={syncProgress}
        onSelectFilter={setActiveFilter}
        onSelectProject={handleSelectProject}
        onRefreshProjects={handleRefreshProjects}
        onCreateProject={handleCreateProject}
        onSyncProjectMedia={handleSyncProjectMedia}
        onRefreshCredits={handleRefreshCredits}
        onToggleMultiSelect={() => {
          setMultiSelectMode((v) => {
            if (v) setSelectedMap(new Map());
            return !v;
          });
        }}
        onOpenAuth={() => setAuthOpen(true)}
        onOpenSettings={() => {
          setSettingsDraft({
            proxyServer: state.settings.proxyServer || "",
            flowUrl: state.settings.flowUrl || "https://flow.google.com",
            outputDir: state.outputDir || state.settings.outputDir || "",
            defaultImageModel: state.settings.defaultImageModel || "Nano Banana 3",
            defaultVideoModel: state.settings.defaultVideoModel || "Omni 1.2 Flash",
            language: lang,
          });
          setSettingsOpen(true);
        }}
      />

      <AtelierGallery
        lang={lang}
        jobs={projectJobs}
        activeFilter={activeFilter}
        previewCache={previewCache}
        multiSelectMode={multiSelectMode}
        selectedMap={selectedMap}
        deletingMap={deletingMap}
        upscalingMap={upscalingMap}
        busySync={busySync}
        onToggleSelect={(p, jid) => {
          setSelectedMap((prev) => {
            const next = new Map(prev);
            if (next.has(p)) next.delete(p);
            else next.set(p, { path: p, jobId: jid });
            return next;
          });
        }}
        onSelectAll={() => {
          const next = new Map<string, SelectedMediaItem>();
          for (const it of navSequence) next.set(it.path, it);
          setSelectedMap(next);
        }}
        onBatchDownload={async () => {
          for (const p of selectedMap.keys()) {
            await handleDownload(p);
          }
          setMultiSelectMode(false);
          setSelectedMap(new Map());
        }}
        onBatchDelete={() => {
          const items = Array.from(selectedMap.values());
          if (!items.length) return;
          setConfirmDelete({
            title: lang === "en" ? `Delete ${items.length} items?` : `批量删除 ${items.length} 项`,
            message:
              lang === "en"
                ? "This removes the selected local files permanently."
                : "将永久删除所选本地作品文件。",
            showRemoteOption: state.auth?.status === "logged_in",
            onConfirm: async (deleteRemote) => {
              setConfirmDelete(null);
              for (const it of items) {
                await executeDeleteMedia(it.path, it.jobId, deleteRemote);
              }
              setMultiSelectMode(false);
              setSelectedMap(new Map());
            },
          });
        }}
        onExitMultiSelect={() => {
          setMultiSelectMode(false);
          setSelectedMap(new Map());
        }}
        onOpenLightbox={handleOpenLightbox}
        onDownload={handleDownload}
        onOpenSidePane={(p) => {
          const app = appRef.current;
          if (app) toggleAuxPane(app, p).catch(() => {});
        }}
        onUpscale={handleUpscale}
        onReuseJob={handleReuseJob}
        onSetRef={(p) => {
          setDraft((prev) => ({
            ...prev,
            referenceImagePaths: prev.referenceImagePaths.includes(p)
              ? prev.referenceImagePaths
              : [...prev.referenceImagePaths, p],
          }));
          showToast(lang === "en" ? "Added as reference." : "已设为参考图。", "info");
        }}
        onCancelJob={handleCancelJob}
        onRetryJob={handleRetryJob}
        onDeleteJob={handleDeleteJob}
        onDeleteMedia={requestDeleteMedia}
        onSyncMedia={handleSyncProjectMedia}
      />

      <AtelierComposer
        lang={lang}
        draft={draft}
        modelsState={state.models}
        previewCache={previewCache}
        busyGenerate={busyGenerate}
        busyUpload={busyUpload}
        alert={toast}
        promptRef={promptRef}
        onDismissAlert={() => setToast(null)}
        onSwitchMode={(nextMode) => {
          setDraft((prev) => {
            if (prev.mode === nextMode) return prev;
            const models = getModelsForMode(stateRef.current.models, nextMode);
            const fallback =
              nextMode === "video"
                ? stateRef.current.settings.defaultVideoModel || "Omni 1.2 Flash"
                : stateRef.current.settings.defaultImageModel || "Nano Banana 3";
            const nextModel = sanitizeModelChoice(models, "", fallback);
            return {
              ...prev,
              mode: nextMode,
              model: nextModel,
              aspectRatio:
                nextMode === "video" && !["16:9", "9:16"].includes(prev.aspectRatio)
                  ? "16:9"
                  : prev.aspectRatio,
              duration:
                nextMode === "video"
                  ? normalizeDurationForModel(nextModel, prev.duration)
                  : prev.duration,
            };
          });
        }}
        onChangePrompt={(val) => setDraft((p) => ({ ...p, prompt: val }))}
        onChangeModel={(val) =>
          setDraft((p) => ({
            ...p,
            model: val,
            duration: p.mode === "video" ? normalizeDurationForModel(val, p.duration) : p.duration,
            resolution:
              p.mode === "video" && !/omni\s*1\./i.test(val) && p.resolution === "360p"
                ? "720p"
                : p.resolution,
          }))
        }
        onChangeRatio={(val) => setDraft((p) => ({ ...p, aspectRatio: val }))}
        onChangeImageRes={(val) => setDraft((p) => ({ ...p, imageResolution: val }))}
        onChangeVideoRes={(val) => setDraft((p) => ({ ...p, resolution: val }))}
        onChangeDuration={(val) => setDraft((p) => ({ ...p, duration: val }))}
        onChangeCount={(val) => setDraft((p) => ({ ...p, count: val }))}
        onChangeThinking={(val) => setDraft((p) => ({ ...p, thinkingLevel: val }))}
        onChangeVideoMode={(val) => setDraft((p) => ({ ...p, videoMode: val }))}
        onUploadFile={handleUploadFile}
        onAddRefPath={(fp, target) =>
          setDraft((p) =>
            target === "endFrame"
              ? { ...p, mode: "video", videoMode: "frames", endFramePath: fp }
              : {
                  ...p,
                  referenceImagePaths: p.referenceImagePaths.includes(fp)
                    ? p.referenceImagePaths
                    : [...p.referenceImagePaths, fp],
                }
          )
        }
        onRemoveRef={(idx) =>
          setDraft((p) => ({
            ...p,
            referenceImagePaths: p.referenceImagePaths.filter((_, i) => i !== idx),
          }))
        }
        onClearEndFrame={() => setDraft((p) => ({ ...p, endFramePath: "" }))}
        onSwapFrames={() =>
          setDraft((p) => {
            if (!p.referenceImagePaths[0] || !p.endFramePath) return p;
            return {
              ...p,
              referenceImagePaths: [p.endFramePath],
              endFramePath: p.referenceImagePaths[0],
            };
          })
        }
        onGenerate={handleGenerate}
      />

      <CinemaLightbox
        lang={lang}
        media={lightboxMedia}
        job={lightboxJob}
        navSequence={navSequence}
        preview={lightboxMedia ? previewCache[lightboxMedia.path] : undefined}
        upscalingTarget={lightboxMedia ? upscalingMap[lightboxMedia.path] || null : null}
        onSelectMedia={handleOpenLightbox}
        onClose={() => setLightboxMedia(null)}
        onUpscale={handleUpscale}
        onDownload={handleDownload}
        onReuseJob={handleReuseJob}
        onSetRef={(p) =>
          setDraft((prev) => ({
            ...prev,
            referenceImagePaths: prev.referenceImagePaths.includes(p)
              ? prev.referenceImagePaths
              : [...prev.referenceImagePaths, p],
          }))
        }
        onSetEndFrame={(p) =>
          setDraft((prev) => ({
            ...prev,
            mode: "video",
            videoMode: "frames",
            endFramePath: p,
          }))
        }
        onOpenSidePane={(p) => {
          const app = appRef.current;
          if (app) toggleAuxPane(app, p).catch(() => {});
        }}
        onDelete={requestDeleteMedia}
      />

      <AuthSheet
        open={authOpen}
        lang={lang}
        state={state}
        busyAuth={busyAuth}
        busyLoginWin={busyLoginWin}
        onClose={() => setAuthOpen(false)}
        onOpenLoginWindow={async () => {
          const app = appRef.current;
          if (!app || busyLoginWin) return;
          setBusyLoginWin(true);
          try {
            const res = await callServerTool<Record<string, unknown>>(
              app,
              "browser_open_login_window",
              {}
            );
            if (res.ok) {
              showToast(
                lang === "en"
                  ? "Chrome login window opened. Close it after sign-in, then click Verify."
                  : "已启动 Chrome 登录窗口，完成后关掉窗口并点「检测」。",
                "info"
              );
            } else {
              showToast(extractToolError(res.raw, "启动登录窗口失败"), "err");
            }
          } finally {
            setBusyLoginWin(false);
          }
        }}
        onCheckAuth={async () => {
          const app = appRef.current;
          if (!app || busyAuth) return;
          setBusyAuth(true);
          try {
            const res = await callServerTool<Record<string, unknown>>(app, "browser_check_auth", {});
            if (res.ok && res.data) {
              applyIncoming(res.data);
              showToast(lang === "en" ? "Session verified." : "会话检测完成。", "ok");
            } else {
              showToast(extractToolError(res.raw, "会话未通过验证"), "warn");
            }
          } finally {
            setBusyAuth(false);
          }
        }}
        onImportCookies={async (cookiesText, accountCookiesText) => {
          const app = appRef.current;
          if (!app) return;
          setBusyAuth(true);
          try {
            const res = await callServerTool<Record<string, unknown>>(
              app,
              "browser_import_cookies",
              { cookiesText, accountCookiesText: accountCookiesText || undefined }
            );
            if (res.ok && res.data) {
              applyIncoming(res.data);
              showToast(lang === "en" ? "Cookies imported." : "Cookie 导入验证成功。", "ok");
            } else {
              showToast(extractToolError(res.raw, "Cookie 导入失败"), "err");
            }
          } finally {
            setBusyAuth(false);
          }
        }}
        onClearAuth={async () => {
          const app = appRef.current;
          if (!app) return;
          const res = await callServerTool<Record<string, unknown>>(app, "browser_clear_auth", {});
          if (res.ok && res.data) {
            applyIncoming(res.data);
            showToast(lang === "en" ? "Signed out." : "已清除登录会话。", "info");
          }
        }}
      />

      <SettingsSheet
        open={settingsOpen}
        lang={lang}
        theme={theme}
        draft={settingsDraft}
        busy={busySettings}
        onChange={(patch) => setSettingsDraft((prev) => ({ ...prev, ...patch }))}
        onToggleTheme={() => {
          toggleManualTheme();
        }}
        onSave={async () => {
          const app = appRef.current;
          if (!app) return;
          setBusySettings(true);
          try {
            const res = await callServerTool<Record<string, unknown>>(app, "update_settings", {
              proxyServer: settingsDraft.proxyServer,
              outputDir: settingsDraft.outputDir || undefined,
              language: settingsDraft.language,
            });
            if (res.ok && res.data) {
              applyIncoming(res.data);
              setLang(settingsDraft.language);
              setSettingsOpen(false);
              showToast(lang === "en" ? "Settings saved." : "设置已保存。", "ok");
            } else {
              showToast(extractToolError(res.raw, "保存失败"), "err");
            }
          } finally {
            setBusySettings(false);
          }
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <DeleteConfirmSheet
        open={Boolean(confirmDelete)}
        lang={lang}
        title={confirmDelete?.title || ""}
        message={confirmDelete?.message || ""}
        showRemoteOption={Boolean(confirmDelete?.showRemoteOption)}
        defaultDeleteRemote={state.auth?.status === "logged_in"}
        onConfirm={(delRemote) => confirmDelete?.onConfirm(delRemote)}
        onClose={() => setConfirmDelete(null)}
      />
    </div>
  );
};
