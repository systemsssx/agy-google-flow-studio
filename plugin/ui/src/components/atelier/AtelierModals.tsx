import * as React from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CornerUpLeft,
  Download,
  ExternalLink,
  Info,
  Loader2,
  Moon,
  Plus,
  RefreshCw,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { isSafeDataUrl } from "../../lib/studio-utils";
import type {
  DraftSettingsState,
  Job,
  LightboxMedia,
  MediaPreviewEntry,
  StudioState,
  UiLanguage,
} from "../../lib/studio-types";
import type { ThemeMode } from "../../lib/theme";

/* ============================================================================
   1. Cinema Lightbox
   ============================================================================ */
export interface CinemaLightboxProps {
  lang: UiLanguage;
  media: LightboxMedia | null;
  job: Job | null;
  navSequence: Array<{ path: string; jobId: string }>;
  preview?: MediaPreviewEntry;
  upscalingTarget?: string | null;
  onSelectMedia: (path: string, jobId: string) => void;
  onClose: () => void;
  onUpscale: (path: string, jobId: string, target: "4k" | "1080p") => void;
  onDownload: (path: string) => void;
  onReuseJob: (jobId: string) => void;
  onSetRef: (path: string) => void;
  onSetEndFrame: (path: string) => void;
  onOpenSidePane: (path: string) => void;
  onDelete: (path: string, jobId: string) => void;
}

export const CinemaLightbox: React.FC<CinemaLightboxProps> = ({
  lang,
  media,
  job,
  navSequence,
  preview,
  upscalingTarget,
  onSelectMedia,
  onClose,
  onUpscale,
  onDownload,
  onReuseJob,
  onSetRef,
  onSetEndFrame,
  onOpenSidePane,
  onDelete,
}) => {
  const isEn = lang === "en";
  const [showInfo, setShowInfo] = React.useState(false);

  React.useEffect(() => {
    setShowInfo(false);
  }, [media?.path]);

  if (!media) return null;

  const isImg = Boolean(media.mimeType?.startsWith("image/"));
  const isVid = Boolean(media.mimeType?.startsWith("video/"));
  const idx = navSequence.findIndex((i) => i.path === media.path);
  const hasPrev = idx > 0;
  const hasNext = idx >= 0 && idx < navSequence.length - 1;

  return (
    <div
      className="cinema-scrim"
      id="cinema-lightbox"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cinema-top">
        <span style={{ fontSize: 12.5, fontWeight: 600 }} className="tnum">
          {media.filename}
          {idx >= 0 ? `  ·  ${idx + 1} / ${navSequence.length}` : ""}
        </span>
        <button
          type="button"
          className="hdr-icon-btn"
          style={{ color: "#d6dcf5" }}
          aria-label={isEn ? "Close" : "关闭"}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>

      <div
        className="cinema-stage"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {hasPrev ? (
          <button
            type="button"
            className="cinema-nav-btn prev"
            aria-label={isEn ? "Previous" : "上一项"}
            onClick={() => onSelectMedia(navSequence[idx - 1].path, navSequence[idx - 1].jobId)}
          >
            <ChevronLeft size={18} />
          </button>
        ) : null}

        {isImg && preview?.previewable && isSafeDataUrl(preview.dataUrl) ? (
          <img src={preview.dataUrl} alt={media.filename} />
        ) : isVid && preview?.previewable && isSafeDataUrl(preview.dataUrl) ? (
          <video controls playsInline autoPlay src={preview.dataUrl} />
        ) : (
          <div style={{ color: "#939bb8", fontSize: 13 }}>
            {preview?.loading
              ? isEn
                ? "Loading preview…"
                : "正在加载预览…"
              : preview?.reason || (isEn ? "Preview unavailable — click Open file" : "超出内联预览上限，请点击打开原文件")}
          </div>
        )}

        {hasNext ? (
          <button
            type="button"
            className="cinema-nav-btn next"
            aria-label={isEn ? "Next" : "下一项"}
            onClick={() => onSelectMedia(navSequence[idx + 1].path, navSequence[idx + 1].jobId)}
          >
            <ChevronRight size={18} />
          </button>
        ) : null}
      </div>

      <div className="cinema-bar">
        {showInfo ? (
          <div className="cinema-info-drawer">
            {job?.prompt ? <div style={{ color: "var(--fg)" }}>{job.prompt}</div> : null}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", color: "var(--fg-3)" }} className="tnum">
              {job?.model ? <span>{job.model}</span> : null}
              {job?.aspectRatio ? <span>{job.aspectRatio}</span> : null}
              {job?.resolution ? <span>{job.resolution.toUpperCase()}</span> : null}
              {job?.mode === "video" && job.duration ? <span>{job.duration}s</span> : null}
              {typeof job?.creditsCost === "number" ? (
                <span>{job.creditsCost} {isEn ? "credits" : "积分"}</span>
              ) : null}
            </div>
            <div className="cinema-path">{media.path}</div>
          </div>
        ) : null}

        <div className="cinema-actions">
          {isVid ? (
            <button
              type="button"
              className="a-btn soft"
              disabled={Boolean(upscalingTarget)}
              onClick={() => onUpscale(media.path, media.jobId, "1080p")}
            >
              <Sparkles size={13} />
              <span>
                {upscalingTarget === "1080p"
                  ? isEn
                    ? "Upscaling…"
                    : "超分中…"
                  : isEn
                    ? "Upscale 1080p"
                    : "超分 1080p"}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            className="a-btn soft"
            disabled={Boolean(upscalingTarget)}
            onClick={() => onUpscale(media.path, media.jobId, "4k")}
          >
            <Sparkles size={13} />
            <span>
              {upscalingTarget === "4k"
                ? isEn
                  ? "Upscaling…"
                  : "超分中…"
                : isEn
                  ? "Upscale 4K"
                  : "超分 4K"}
            </span>
          </button>

          {isImg ? (
            <>
              <button
                type="button"
                className="a-btn ghost"
                onClick={() => {
                  onSetRef(media.path);
                  onClose();
                }}
              >
                <Plus size={13} />
                <span>{isEn ? "Reference" : "参考图"}</span>
              </button>
              <button
                type="button"
                className="a-btn ghost"
                onClick={() => {
                  onSetEndFrame(media.path);
                  onClose();
                }}
              >
                <span>{isEn ? "End frame" : "尾帧"}</span>
              </button>
            </>
          ) : null}

          {job ? (
            <button
              type="button"
              className="a-btn ghost"
              onClick={() => {
                onReuseJob(job.id);
                onClose();
              }}
            >
              <CornerUpLeft size={13} />
              <span>{isEn ? "Reuse" : "复用"}</span>
            </button>
          ) : null}

          <button
            type="button"
            className="a-btn ghost"
            onClick={() => onOpenSidePane(media.path)}
          >
            <span>{isEn ? "Open" : "打开"}</span>
          </button>

          <button
            type="button"
            className="a-btn primary"
            onClick={() => onDownload(media.path)}
          >
            <Download size={13} />
            <span>{isEn ? "Download" : "下载"}</span>
          </button>

          <button
            type="button"
            className="a-btn ghost"
            onClick={() => setShowInfo((v) => !v)}
          >
            <Info size={13} />
            <span>{isEn ? "Info" : "信息"}</span>
            {showInfo ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
          </button>

          <button
            type="button"
            className="a-btn danger"
            onClick={() => onDelete(media.path, media.jobId)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
   2. Account & 1-Click Authorization Sheet
   ============================================================================ */
export interface AuthSheetProps {
  open: boolean;
  lang: UiLanguage;
  state: StudioState;
  busyAuth: boolean;
  busyLoginWin: boolean;
  onClose: () => void;
  onOpenLoginWindow: () => void;
  onCheckAuth: () => void;
  onImportCookies: (cookiesText: string, accountCookiesText: string) => Promise<void>;
  onClearAuth: () => void;
}

export const AuthSheet: React.FC<AuthSheetProps> = ({
  open,
  lang,
  state,
  busyAuth,
  busyLoginWin,
  onClose,
  onOpenLoginWindow,
  onCheckAuth,
  onImportCookies,
  onClearAuth,
}) => {
  const isEn = lang === "en";
  const [showCookies, setShowCookies] = React.useState(false);
  const [flowCookies, setFlowCookies] = React.useState("");
  const [acctCookies, setAcctCookies] = React.useState("");

  if (!open) return null;

  const isLoggedIn = state.auth?.status === "logged_in";
  const email = state.account?.email || state.auth?.accountHint || "";

  return (
    <div
      className="modal-scrim"
      id="auth-sheet"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-card">
        <div className="sheet-head">
          <h3 className="sheet-title">{isEn ? "Google Flow Account" : "账号与授权"}</h3>
          <button type="button" className="hdr-icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div
          style={{
            padding: "10px 12px",
            borderRadius: "var(--radius-md)",
            background: "var(--bg-slot)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {email || (isEn ? "Not signed in" : "尚未登录")}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--fg-3)" }} className="tnum">
              {isLoggedIn
                ? `${isEn ? "Connected" : "会话正常"} · ${state.account?.credits ?? "--"} ${isEn ? "credits" : "积分"}`
                : state.auth?.notes || (isEn ? "Click below to authorize in Chrome" : "点击下方打开独立 Chrome 窗口完成登录")}
            </div>
          </div>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: 99,
              background: isLoggedIn ? "var(--ok-fg)" : "var(--warn-fg)",
              flexShrink: 0,
            }}
          />
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="a-btn primary"
            style={{ flex: 1, height: 34 }}
            disabled={busyLoginWin}
            onClick={onOpenLoginWindow}
          >
            {busyLoginWin ? <Loader2 size={14} className="spin" /> : <ExternalLink size={14} />}
            <span>{isEn ? "Open Chrome Login" : "打开独立 Chrome 授权"}</span>
          </button>
          <button
            type="button"
            className="a-btn"
            style={{ height: 34 }}
            disabled={busyAuth}
            onClick={onCheckAuth}
          >
            <RefreshCw size={13.5} className={cn(busyAuth && "spin")} />
            <span>{isEn ? "Verify" : "检测"}</span>
          </button>
        </div>

        <button
          type="button"
          className="a-btn ghost"
          style={{ justifyContent: "space-between", width: "100%" }}
          onClick={() => setShowCookies((v) => !v)}
        >
          <span>{isEn ? "Import Cookies manually" : "手动导入 Cookie（备用）"}</span>
          {showCookies ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>

        {showCookies ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="field-group">
              <label className="field-label">flow.google.com Cookies</label>
              <textarea
                className="field-textarea"
                placeholder="JSON / Cookie: header / cookies.txt"
                value={flowCookies}
                onChange={(e) => setFlowCookies(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">
                {isEn ? "accounts.google.com Cookies (optional)" : "accounts.google.com Cookies（可选，长效保活）"}
              </label>
              <textarea
                className="field-textarea"
                style={{ minHeight: 54 }}
                placeholder="LSID / __Host-1PLSID…"
                value={acctCookies}
                onChange={(e) => setAcctCookies(e.target.value)}
              />
            </div>
            <div className="sheet-foot">
              <button
                type="button"
                className="a-btn primary"
                disabled={busyAuth || !flowCookies.trim()}
                onClick={async () => {
                  await onImportCookies(flowCookies.trim(), acctCookies.trim());
                  setFlowCookies("");
                  setAcctCookies("");
                }}
              >
                {isEn ? "Import & Verify" : "导入并验证"}
              </button>
            </div>
          </div>
        ) : null}

        {isLoggedIn ? (
          <div className="sheet-foot" style={{ justifyContent: "space-between" }}>
            <span style={{ fontSize: 11, color: "var(--fg-3)" }}>
              {isEn ? "Shared with gflow CLI" : "与 gflow 命令行共享同一登录态"}
            </span>
            <button type="button" className="a-btn danger" onClick={onClearAuth}>
              {isEn ? "Sign out" : "清除会话"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

/* ============================================================================
   3. Clean 4-Item Settings Sheet
   ============================================================================ */
export interface SettingsSheetProps {
  open: boolean;
  lang: UiLanguage;
  theme: ThemeMode;
  draft: DraftSettingsState;
  busy: boolean;
  onChange: (patch: Partial<DraftSettingsState>) => void;
  onToggleTheme: () => void;
  onSave: () => void;
  onClose: () => void;
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  lang,
  theme,
  draft,
  busy,
  onChange,
  onToggleTheme,
  onSave,
  onClose,
}) => {
  const isEn = lang === "en";
  if (!open) return null;

  return (
    <div
      className="modal-scrim"
      id="settings-sheet"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-card">
        <div className="sheet-head">
          <h3 className="sheet-title">{isEn ? "Studio Settings" : "偏好设置"}</h3>
          <button type="button" className="hdr-icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="set-proxy">
            {isEn ? "Proxy Server (optional)" : "代理服务器（可选）"}
          </label>
          <input
            id="set-proxy"
            className="field-input"
            type="text"
            placeholder="http://127.0.0.1:7890"
            value={draft.proxyServer}
            onChange={(e) => onChange({ proxyServer: e.target.value })}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="set-outdir">
            {isEn ? "Default Output Folder" : "默认保存目录"}
          </label>
          <input
            id="set-outdir"
            className="field-input"
            style={{ fontFamily: "var(--mono)", fontSize: 11.5 }}
            type="text"
            value={draft.outputDir}
            onChange={(e) => onChange({ outputDir: e.target.value })}
          />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div className="field-group">
            <span className="field-label">{isEn ? "Appearance" : "外观主题"}</span>
            <button type="button" className="a-btn" style={{ width: "100%" }} onClick={onToggleTheme}>
              {theme === "dark" ? <Moon size={13.5} /> : <Sun size={13.5} />}
              <span>
                {theme === "dark" ? (isEn ? "Dark (Host)" : "深色") : isEn ? "Light" : "浅色"}
              </span>
            </button>
          </div>

          <div className="field-group">
            <span className="field-label">{isEn ? "Language" : "界面语言"}</span>
            <div className="rail-seg" style={{ width: "100%", height: 30, padding: 3 }}>
              <button
                type="button"
                className={cn("rail-seg-btn", draft.language === "zh-CN" && "active")}
                style={{ flex: 1, height: 24 }}
                onClick={() => onChange({ language: "zh-CN" })}
              >
                中文
              </button>
              <button
                type="button"
                className={cn("rail-seg-btn", draft.language === "en" && "active")}
                style={{ flex: 1, height: 24 }}
                onClick={() => onChange({ language: "en" })}
              >
                EN
              </button>
            </div>
          </div>
        </div>

        <div className="sheet-foot">
          <button type="button" className="a-btn ghost" onClick={onClose}>
            {isEn ? "Cancel" : "取消"}
          </button>
          <button type="button" className="a-btn primary" disabled={busy} onClick={onSave}>
            {busy ? (isEn ? "Saving…" : "保存中…") : isEn ? "Save" : "保存设置"}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
   4. Minimal Delete Confirmation Sheet
   ============================================================================ */
export interface DeleteConfirmSheetProps {
  open: boolean;
  lang: UiLanguage;
  title: string;
  message: string;
  showRemoteOption: boolean;
  defaultDeleteRemote: boolean;
  onConfirm: (deleteRemote: boolean) => void;
  onClose: () => void;
}

export const DeleteConfirmSheet: React.FC<DeleteConfirmSheetProps> = ({
  open,
  lang,
  title,
  message,
  showRemoteOption,
  defaultDeleteRemote,
  onConfirm,
  onClose,
}) => {
  const isEn = lang === "en";
  const [deleteRemote, setDeleteRemote] = React.useState(defaultDeleteRemote);

  React.useEffect(() => {
    setDeleteRemote(defaultDeleteRemote);
  }, [defaultDeleteRemote, open]);

  if (!open) return null;

  return (
    <div
      className="modal-scrim"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-card" style={{ width: "min(380px, 100%)" }}>
        <div className="sheet-head">
          <h3 className="sheet-title">{title}</h3>
          <button type="button" className="hdr-icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div style={{ fontSize: 12.5, color: "var(--fg-2)" }}>{message}</div>
        {showRemoteOption ? (
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color: "var(--fg-2)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={deleteRemote}
              onChange={(e) => setDeleteRemote(e.target.checked)}
              style={{ accentColor: "var(--accent)" }}
            />
            <span>{isEn ? "Also delete from Google Flow cloud" : "同时从 Google Flow 云端项目删除"}</span>
          </label>
        ) : null}
        <div className="sheet-foot">
          <button type="button" className="a-btn ghost" onClick={onClose}>
            {isEn ? "Cancel" : "取消"}
          </button>
          <button
            type="button"
            className="a-btn danger"
            onClick={() => onConfirm(showRemoteOption ? deleteRemote : false)}
          >
            {isEn ? "Delete" : "确认删除"}
          </button>
        </div>
      </div>
    </div>
  );
};
