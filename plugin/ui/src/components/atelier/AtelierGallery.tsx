import * as React from "react";
import {
  Check,
  CornerUpLeft,
  Download,
  Eye,
  Film,
  FolderSync,
  Image as ImageIcon,
  Loader2,
  MoreHorizontal,
  PanelRightOpen,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { basenameOf, isSafeDataUrl } from "../../lib/studio-utils";
import type {
  FilterView,
  Job,
  JobOutput,
  MediaPreviewEntry,
  SelectedMediaItem,
  UiLanguage,
} from "../../lib/studio-types";

export interface AtelierGalleryProps {
  lang: UiLanguage;
  jobs: Job[];
  activeFilter: FilterView;
  previewCache: Record<string, MediaPreviewEntry>;
  multiSelectMode: boolean;
  selectedMap: Map<string, SelectedMediaItem>;
  deletingMap: Record<string, boolean>;
  upscalingMap: Record<string, string>;
  busySync: boolean;
  onToggleSelect: (path: string, jobId: string) => void;
  onSelectAll: () => void;
  onBatchDownload: () => void;
  onBatchDelete: () => void;
  onExitMultiSelect: () => void;
  onOpenLightbox: (path: string, jobId: string) => void;
  onDownload: (path: string) => void;
  onOpenSidePane: (path: string) => void;
  onUpscale: (path: string, jobId: string, target: "4k" | "1080p") => void;
  onReuseJob: (jobId: string) => void;
  onSetRef: (path: string) => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onDeleteMedia: (path: string, jobId: string) => void;
  onSyncMedia: () => void;
}

export const AtelierGallery: React.FC<AtelierGalleryProps> = ({
  lang,
  jobs,
  activeFilter,
  previewCache,
  multiSelectMode,
  selectedMap,
  deletingMap,
  upscalingMap,
  busySync,
  onToggleSelect,
  onSelectAll,
  onBatchDownload,
  onBatchDelete,
  onExitMultiSelect,
  onOpenLightbox,
  onDownload,
  onOpenSidePane,
  onUpscale,
  onReuseJob,
  onSetRef,
  onCancelJob,
  onRetryJob,
  onDeleteJob,
  onDeleteMedia,
  onSyncMedia,
}) => {
  const isEn = lang === "en";
  const [openMenuPath, setOpenMenuPath] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!openMenuPath) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".art-actions")) {
        setOpenMenuPath(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuPath(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenuPath]);

  const filteredJobs = React.useMemo(() => {
    return (jobs || []).filter((j) => {
      if (activeFilter === "all") return true;
      return j.mode === activeFilter;
    });
  }, [jobs, activeFilter]);

  const statusJobs = filteredJobs.filter(
    (j) =>
      j.status === "queued" ||
      j.status === "running" ||
      j.status === "failed" ||
      j.status === "cancelled"
  );

  const mediaCards: Array<{ key: string; job: Job; out: JobOutput }> = [];
  for (const job of filteredJobs) {
    if (job.status !== "completed" || !Array.isArray(job.outputs)) continue;
    for (const out of job.outputs) {
      if (!out?.path) continue;
      mediaCards.push({ key: `${job.id}::${out.path}`, job, out });
    }
  }

  const isEmpty = statusJobs.length === 0 && mediaCards.length === 0;

  return (
    <main className="atelier-stage" id="atelier-gallery">
      {multiSelectMode ? (
        <div className="batch-strip">
          <span className="tnum" style={{ color: "var(--fg-2)", fontWeight: 600 }}>
            {isEn ? `${selectedMap.size} selected` : `已选 ${selectedMap.size} 项`}
          </span>
          <div className="batch-strip-actions">
            <button type="button" className="a-btn ghost" onClick={onSelectAll}>
              {isEn ? "Select all" : "全选"}
            </button>
            <button
              type="button"
              className="a-btn soft"
              disabled={selectedMap.size === 0}
              onClick={onBatchDownload}
            >
              <Download size={13} />
              <span>{isEn ? "Export" : "批量导出"}</span>
            </button>
            <button
              type="button"
              className="a-btn danger"
              disabled={selectedMap.size === 0}
              onClick={onBatchDelete}
            >
              <Trash2 size={13} />
              <span>{isEn ? "Delete" : "删除"}</span>
            </button>
            <button type="button" className="a-btn ghost" onClick={onExitMultiSelect}>
              {isEn ? "Done" : "完成"}
            </button>
          </div>
        </div>
      ) : null}

      {isEmpty ? (
        <div className="atelier-empty">
          <div className="atelier-empty-icon">
            <Sparkles size={20} strokeWidth={1.7} />
          </div>
          <h2 className="atelier-empty-title">
            {isEn ? "Your darkroom is quiet" : "画布空明，随时开拍"}
          </h2>
          <p className="atelier-empty-sub">
            {isEn
              ? "Write a prompt below for 4K images or videos, or pull existing renders from Google Flow."
              : "在下方输入画面描述直接出 4K 图/视频，或一键同步云端 Flow 项目素材。"}
          </p>
          <button
            type="button"
            className="a-btn soft"
            disabled={busySync}
            onClick={onSyncMedia}
          >
            <FolderSync size={13.5} className={cn(busySync && "spin")} />
            <span>{busySync ? (isEn ? "Syncing…" : "同步中…") : isEn ? "Sync cloud media" : "同步云端素材"}</span>
          </button>
        </div>
      ) : (
        <div className="atelier-grid">
          {/* Active / Queued / Failed Jobs integrated directly into the gallery */}
          {statusJobs.map((job) => {
            const isActive = job.status === "queued" || job.status === "running";
            const pct = Math.max(4, Math.min(99, Math.round(job.progress?.percent ?? 8)));
            return (
              <article
                key={job.id}
                className={cn("art-status-tile", isActive && "running")}
                data-job-id={job.id}
              >
                <div className="art-status-head">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {isActive ? (
                      <Loader2 size={13} className="spin" style={{ color: "var(--accent)" }} />
                    ) : (
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 99,
                          background: job.status === "failed" ? "var(--err-fg)" : "var(--warn-fg)",
                        }}
                      />
                    )}
                    <span style={{ color: isActive ? "var(--accent)" : "var(--fg)" }}>
                      {isActive
                        ? job.progress?.message || (isEn ? "Rendering…" : "正在生成…")
                        : job.status === "failed"
                          ? isEn
                            ? "Failed"
                            : "生成失败"
                          : isEn
                            ? "Cancelled"
                            : "已取消"}
                    </span>
                  </span>
                  {isActive ? (
                    <span className="tnum" style={{ color: "var(--fg-3)", fontSize: 11 }}>
                      {pct}%
                    </span>
                  ) : null}
                </div>

                <div className="art-status-prompt">{job.prompt}</div>

                {!isActive && job.error ? (
                  <div className="art-status-err" title={job.error}>
                    {job.error}
                  </div>
                ) : null}

                {isActive ? (
                  <div>
                    <div className="sync-bar-track" style={{ marginBottom: 8 }}>
                      <div className="sync-bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="art-status-foot">
                      <span style={{ fontSize: 11, color: "var(--fg-3)" }}>
                        {job.model} · {(job.resolution || "").toUpperCase()}
                      </span>
                      <button
                        type="button"
                        className="a-btn ghost"
                        style={{ height: 24, padding: "0 7px", fontSize: 11.5 }}
                        onClick={() => onCancelJob(job.id)}
                      >
                        <X size={12} />
                        <span>{isEn ? "Cancel" : "取消"}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="art-status-foot">
                    <span style={{ fontSize: 11, color: "var(--fg-3)" }}>{job.model}</span>
                    <div style={{ display: "inline-flex", gap: 4 }}>
                      <button
                        type="button"
                        className="a-btn soft"
                        style={{ height: 25, padding: "0 8px", fontSize: 11.5 }}
                        onClick={() => onRetryJob(job.id)}
                      >
                        <RotateCcw size={11.5} />
                        <span>{isEn ? "Retry" : "重试"}</span>
                      </button>
                      <button
                        type="button"
                        className="a-btn ghost"
                        style={{ height: 25, padding: "0 6px", fontSize: 11.5 }}
                        onClick={() => onDeleteJob(job.id)}
                        title={isEn ? "Dismiss" : "移除"}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}

          {/* Borderless Artwork Cards */}
          {mediaCards.map(({ key, job, out }) => {
            const isImg =
              Boolean(out.mimeType?.startsWith("image/")) || (!out.mimeType && job.mode === "image");
            const isVid =
              Boolean(out.mimeType?.startsWith("video/")) || (!out.mimeType && job.mode === "video");
            const cached = previewCache[out.path];
            const hasPreview = Boolean(cached?.previewable && isSafeDataUrl(cached.dataUrl));
            const isMissing = out.exists === false;
            const isSelected = multiSelectMode && selectedMap.has(out.path);
            const menuOpen = openMenuPath === out.path;
            const busyUp = upscalingMap[out.path];
            const busyDel = deletingMap[out.path];
            const resBadge = (out.resolution || job.resolution || "").toUpperCase();
            const titleText = job.prompt?.trim() || out.filename || basenameOf(out.path);

            return (
              <article
                key={key}
                className={cn("art-tile", menuOpen && "menu-open", isSelected && "selected")}
                data-media-path={out.path}
              >
                <div className="art-tile-media">
                  {isMissing ? (
                    <div className="art-placeholder">
                      <span>{out.filename || basenameOf(out.path)}</span>
                      <span style={{ color: "var(--warn-fg)" }}>
                        {isEn ? "Local file missing" : "本地文件已移除"}
                      </span>
                    </div>
                  ) : isImg && hasPreview && cached?.dataUrl ? (
                    <button
                      type="button"
                      className="art-thumb-btn"
                      onClick={() =>
                        multiSelectMode
                          ? onToggleSelect(out.path, job.id)
                          : onOpenLightbox(out.path, job.id)
                      }
                    >
                      <img src={cached.dataUrl} alt={titleText} loading="lazy" />
                    </button>
                  ) : isVid && hasPreview && cached?.dataUrl ? (
                    <video
                      className="art-video"
                      controls
                      playsInline
                      preload="metadata"
                      src={cached.dataUrl}
                    />
                  ) : (
                    <button
                      type="button"
                      className="art-thumb-btn"
                      onClick={() =>
                        multiSelectMode
                          ? onToggleSelect(out.path, job.id)
                          : onOpenLightbox(out.path, job.id)
                      }
                    >
                      <div className="art-placeholder">
                        {isVid ? <Film size={18} /> : <ImageIcon size={18} />}
                        <span
                          style={{
                            maxWidth: "90%",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {out.filename || basenameOf(out.path)}
                        </span>
                      </div>
                    </button>
                  )}

                  {multiSelectMode && !isMissing ? (
                    <button
                      type="button"
                      className={cn("art-check", isSelected && "checked")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleSelect(out.path, job.id);
                      }}
                    >
                      {isSelected ? <Check size={13} strokeWidth={2.5} /> : null}
                    </button>
                  ) : !isMissing && (resBadge || isVid) ? (
                    <span className="art-tag tnum">
                      {isVid ? <Play size={9} fill="currentColor" strokeWidth={0} /> : null}
                      {resBadge || (isVid ? `${job.duration || 8}s` : "")}
                      {isVid && resBadge && job.duration ? ` · ${job.duration}s` : ""}
                    </span>
                  ) : null}

                  {!isMissing ? (
                    <div className={cn("art-caption", isVid && hasPreview && "top")}>
                      {titleText}
                    </div>
                  ) : null}

                  {busyUp || busyDel ? (
                    <div className="art-busy-overlay">
                      <Loader2 size={18} className="spin" />
                      <span>
                        {busyDel
                          ? isEn
                            ? "Deleting…"
                            : "删除中…"
                          : `${isEn ? "Upscaling" : "超分中"} ${busyUp.toUpperCase()}…`}
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Hover 3-Icon Floating Action Capsule */}
                {!busyUp && !busyDel ? (
                  <div className="art-actions">
                    <div className="art-pill">
                      {!isMissing ? (
                        <>
                          <button
                            type="button"
                            className="art-pill-btn"
                            title={isEn ? "Upscale to 4K" : "一键超分 4K"}
                            aria-label={isEn ? "Upscale to 4K" : "一键超分 4K"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuPath(null);
                              onUpscale(out.path, job.id, "4k");
                            }}
                          >
                            <Sparkles size={13.5} strokeWidth={1.85} />
                          </button>
                          <button
                            type="button"
                            className="art-pill-btn"
                            title={isEn ? "Download" : "下载保存"}
                            aria-label={isEn ? "Download" : "下载保存"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuPath(null);
                              onDownload(out.path);
                            }}
                          >
                            <Download size={13.5} strokeWidth={1.85} />
                          </button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        className={cn("art-pill-btn", menuOpen && "active")}
                        data-more-menu={out.path}
                        title={isEn ? "More" : "更多"}
                        aria-label={isEn ? "More" : "更多"}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuPath((cur) => (cur === out.path ? null : out.path));
                        }}
                      >
                        <MoreHorizontal size={14} strokeWidth={1.9} />
                      </button>
                    </div>

                    {menuOpen ? (
                      <div className="art-more-menu" role="menu">
                        {!isMissing ? (
                          <button
                            type="button"
                            className="menu-item"
                            onClick={() => {
                              setOpenMenuPath(null);
                              onOpenLightbox(out.path, job.id);
                            }}
                          >
                            <span className="menu-item-left">
                              <Eye size={13.5} />
                              <span>{isEn ? "Inspect" : "大图详情"}</span>
                            </span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="menu-item"
                          onClick={() => {
                            setOpenMenuPath(null);
                            onReuseJob(job.id);
                          }}
                        >
                          <span className="menu-item-left">
                            <CornerUpLeft size={13.5} />
                            <span>{isEn ? "Reuse prompt" : "复用提示词"}</span>
                          </span>
                        </button>
                        {isImg && !isMissing ? (
                          <button
                            type="button"
                            className="menu-item"
                            onClick={() => {
                              setOpenMenuPath(null);
                              onSetRef(out.path);
                            }}
                          >
                            <span className="menu-item-left">
                              <Plus size={13.5} />
                              <span>{isEn ? "Use as reference" : "设为参考图"}</span>
                            </span>
                          </button>
                        ) : null}
                        {!isMissing && isVid ? (
                          <button
                            type="button"
                            className="menu-item"
                            onClick={() => {
                              setOpenMenuPath(null);
                              onUpscale(out.path, job.id, "1080p");
                            }}
                          >
                            <span className="menu-item-left">
                              <Sparkles size={13.5} />
                              <span>{isEn ? "Upscale 1080p" : "超分 1080p"}</span>
                            </span>
                          </button>
                        ) : null}
                        {!isMissing ? (
                          <button
                            type="button"
                            className="menu-item"
                            onClick={() => {
                              setOpenMenuPath(null);
                              onOpenSidePane(out.path);
                            }}
                          >
                            <span className="menu-item-left">
                              <PanelRightOpen size={13.5} />
                              <span>{isEn ? "Open file" : "打开原文件"}</span>
                            </span>
                          </button>
                        ) : null}
                        <div className="menu-divider" />
                        <button
                          type="button"
                          className="menu-item danger"
                          onClick={() => {
                            setOpenMenuPath(null);
                            onDeleteMedia(out.path, job.id);
                          }}
                        >
                          <span className="menu-item-left">
                            <Trash2 size={13.5} />
                            <span>{isEn ? "Delete" : "删除"}</span>
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
};
