import * as React from "react";
import {
  ArrowLeftRight,
  ArrowUp,
  ChevronDown,
  Clock,
  Film,
  Image as ImageIcon,
  Loader2,
  Plus,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import { cn } from "../../lib/cn";
import {
  basenameOf,
  estimateCreditsAmount,
  getImageResolutionsForModel,
  getModelCapabilityTags,
  getModelsForMode,
  getVideoDurationControlKind,
  getVideoResolutionsForModel,
  IMAGE_RATIOS,
  isSafeDataUrl,
  supportsThinkingLevel,
  VIDEO_RATIOS,
} from "../../lib/studio-utils";
import type {
  DraftState,
  ImageResolution,
  JobMode,
  MediaPreviewEntry,
  ModelsState,
  ResolvedAlert,
  ThinkingLevel,
  UiLanguage,
  VideoMode,
} from "../../lib/studio-types";

export interface AtelierComposerProps {
  lang: UiLanguage;
  draft: DraftState;
  modelsState: ModelsState | null;
  previewCache: Record<string, MediaPreviewEntry>;
  busyGenerate: boolean;
  busyUpload: boolean;
  alert: ResolvedAlert | null;
  promptRef: React.RefObject<HTMLTextAreaElement | null>;
  onDismissAlert: () => void;
  onSwitchMode: (mode: JobMode) => void;
  onChangePrompt: (val: string) => void;
  onChangeModel: (model: string) => void;
  onChangeRatio: (ratio: string) => void;
  onChangeImageRes: (res: ImageResolution) => void;
  onChangeVideoRes: (res: string) => void;
  onChangeDuration: (dur: string) => void;
  onChangeCount: (count: string) => void;
  onChangeThinking: (level: ThinkingLevel) => void;
  onChangeVideoMode: (vmode: VideoMode) => void;
  onUploadFile: (file: File, target: "ref" | "endFrame") => void;
  onAddRefPath: (filePath: string, target: "ref" | "endFrame") => void;
  onRemoveRef: (idx: number) => void;
  onClearEndFrame: () => void;
  onSwapFrames: () => void;
  onGenerate: () => void;
}

type MiniMenu = "refs" | "model" | "ratio" | "dur" | "more" | null;

export const AtelierComposer: React.FC<AtelierComposerProps> = ({
  lang,
  draft,
  modelsState,
  previewCache,
  busyGenerate,
  busyUpload,
  alert,
  promptRef,
  onDismissAlert,
  onSwitchMode,
  onChangePrompt,
  onChangeModel,
  onChangeRatio,
  onChangeImageRes,
  onChangeVideoRes,
  onChangeDuration,
  onChangeCount,
  onChangeThinking,
  onChangeVideoMode,
  onUploadFile,
  onAddRefPath,
  onRemoveRef,
  onClearEndFrame,
  onSwapFrames,
  onGenerate,
}) => {
  const isEn = lang === "en";
  const [openMenu, setOpenMenu] = React.useState<MiniMenu>(null);
  const [pathDraft, setPathDraft] = React.useState("");
  const slabRef = React.useRef<HTMLDivElement | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const endFileRef = React.useRef<HTMLInputElement | null>(null);
  const isComposingRef = React.useRef(false);

  React.useEffect(() => {
    setOpenMenu(null);
  }, [draft.mode]);

  React.useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".rail-chip-wrap")) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  React.useLayoutEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(112, Math.max(28, el.scrollHeight || 28))}px`;
  }, [draft.prompt, promptRef]);

  const isVideo = draft.mode === "video";
  const models = React.useMemo(
    () => getModelsForMode(modelsState, draft.mode),
    [modelsState, draft.mode]
  );
  const ratios = isVideo ? VIDEO_RATIOS : IMAGE_RATIOS;
  const activeModel = models.some((m) => m.id === draft.model)
    ? draft.model
    : models[0]?.id || draft.model;
  const activeRatio = ratios.some((r) => r.value === draft.aspectRatio)
    ? draft.aspectRatio
    : ratios[0].value;

  const durKind = isVideo ? getVideoDurationControlKind(activeModel) : "none";
  const showThinking = !isVideo && supportsThinkingLevel(activeModel);
  const imageResList = getImageResolutionsForModel(activeModel);
  const videoResList = getVideoResolutionsForModel(activeModel);
  const hasEndFrame = isVideo && Boolean(draft.endFramePath.trim());
  const hasStartFrame = draft.referenceImagePaths.length > 0;
  const refTotal = draft.referenceImagePaths.length + (hasEndFrame ? 1 : 0);

  const estCredits = estimateCreditsAmount({
    mode: draft.mode,
    model: activeModel,
    count: draft.count,
    resolution: isVideo ? draft.resolution : draft.imageResolution,
    duration: draft.duration,
  });

  // Short readable model label for compact inline rail
  const shortModel = activeModel
    .replace(/^Nano Banana\s*/i, "NB ")
    .replace(/\s*-\s*Lite$/i, " Lite");

  return (
    <section className="composer-region" id="atelier-composer">
      {alert ? (
        <div className={cn("atelier-toast", alert.level)} role="status" aria-live="polite">
          <span>{alert.text}</span>
          <button
            type="button"
            className="hdr-icon-btn"
            style={{ width: 22, height: 22 }}
            aria-label={isEn ? "Dismiss" : "关闭"}
            onClick={onDismissAlert}
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      <div className="composer-slab" ref={slabRef}>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onUploadFile(f, "ref");
          }}
        />
        <input
          ref={endFileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onUploadFile(f, "endFrame");
          }}
        />

        {/* Compact Attached Reference / Start-End Frame Chips */}
        {refTotal > 0 ? (
          <div className="composer-refs-strip">
            {draft.referenceImagePaths.map((p, idx) => {
              const prev = previewCache[p];
              const isStart = isVideo && (draft.videoMode === "frames" || hasEndFrame) && idx === 0;
              return (
                <span key={`${p}-${idx}`} className="ref-chip" title={p}>
                  {prev?.previewable && isSafeDataUrl(prev.dataUrl) ? (
                    <img src={prev.dataUrl} alt="" />
                  ) : null}
                  <span className="ref-chip-name">
                    {isStart ? (isEn ? "Start: " : "首帧: ") : ""}
                    {basenameOf(p)}
                  </span>
                  <button
                    type="button"
                    className="hdr-icon-btn"
                    style={{ width: 16, height: 16 }}
                    aria-label={isEn ? "Remove" : "移除"}
                    onClick={() => onRemoveRef(idx)}
                  >
                    <X size={11} />
                  </button>
                </span>
              );
            })}

            {isVideo && hasStartFrame && hasEndFrame ? (
              <button
                type="button"
                className="rail-chip"
                style={{ height: 24, padding: "0 6px" }}
                title={isEn ? "Swap start & end frame" : "互换首尾帧"}
                onClick={onSwapFrames}
              >
                <ArrowLeftRight size={12} />
              </button>
            ) : null}

            {hasEndFrame ? (
              <span className="ref-chip" title={draft.endFramePath}>
                {previewCache[draft.endFramePath]?.previewable &&
                isSafeDataUrl(previewCache[draft.endFramePath]?.dataUrl) ? (
                  <img src={previewCache[draft.endFramePath].dataUrl!} alt="" />
                ) : null}
                <span className="ref-chip-name">
                  {isEn ? "End: " : "尾帧: "}
                  {basenameOf(draft.endFramePath)}
                </span>
                <button
                  type="button"
                  className="hdr-icon-btn"
                  style={{ width: 16, height: 16 }}
                  aria-label={isEn ? "Remove end frame" : "移除尾帧"}
                  onClick={onClearEndFrame}
                >
                  <X size={11} />
                </button>
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Clean Borderless Prompt Row */}
        <div className="composer-input-row">
          <textarea
            ref={promptRef}
            id="prompt-input"
            className="composer-textarea"
            rows={1}
            placeholder={
              isVideo
                ? isEn
                  ? "Describe motion, camera movement, and lighting… (Ctrl+Enter)"
                  : "描述镜头运动、主体动作与氛围…（Ctrl+Enter 生成）"
                : isEn
                  ? "Describe subject, lighting, and composition… (Ctrl+Enter)"
                  : "描述画面主体、光影与构图…（Ctrl+Enter 生成）"
            }
            value={draft.prompt}
            onChange={(e) => onChangePrompt(e.target.value)}
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                (e.ctrlKey || e.metaKey) &&
                !isComposingRef.current &&
                !busyGenerate
              ) {
                e.preventDefault();
                onGenerate();
              }
            }}
          />
        </div>

        {/* Direct Inline Control Rail — Zero Giant Parameter Popover */}
        <div className="composer-rail">
          <div className="rail-controls">
            {/* + Reference / Frames Menu */}
            <div className="rail-chip-wrap">
              <button
                type="button"
                id="btn-attach-ref"
                className={cn("rail-chip", (openMenu === "refs" || refTotal > 0) && "accent")}
                title={isEn ? "Attach reference / frames" : "添加参考图 / 首尾帧"}
                disabled={busyUpload}
                onClick={() => setOpenMenu((m) => (m === "refs" ? null : "refs"))}
              >
                {busyUpload ? (
                  <Loader2 size={13.5} className="spin" />
                ) : (
                  <Plus size={14} strokeWidth={2} />
                )}
                {refTotal > 0 ? <span className="tnum">{refTotal}</span> : null}
              </button>

              {openMenu === "refs" ? (
                <div className="atelier-menu atelier-menu-up" style={{ minWidth: 256 }}>
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setOpenMenu(null);
                      fileRef.current?.click();
                    }}
                  >
                    <span className="menu-item-left">
                      <Upload size={13.5} />
                      <span>
                        {isVideo && draft.videoMode === "frames"
                          ? isEn
                            ? "Upload start frame"
                            : "上传首帧图片"
                          : isEn
                            ? "Upload reference image"
                            : "上传参考图片"}
                      </span>
                    </span>
                  </button>

                  {isVideo ? (
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => {
                        setOpenMenu(null);
                        endFileRef.current?.click();
                      }}
                    >
                      <span className="menu-item-left">
                        <Upload size={13.5} />
                        <span>{isEn ? "Upload end frame" : "上传尾帧图片"}</span>
                      </span>
                    </button>
                  ) : null}

                  <div className="menu-divider" />
                  <form
                    className="menu-inline-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!pathDraft.trim()) return;
                      onAddRefPath(pathDraft.trim(), "ref");
                      setPathDraft("");
                      setOpenMenu(null);
                    }}
                  >
                    <input
                      className="menu-inline-input"
                      type="text"
                      placeholder={isEn ? "Or paste local image path…" : "或粘贴本地图片路径…"}
                      value={pathDraft}
                      onChange={(e) => setPathDraft(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="a-btn soft"
                      style={{ height: 28, padding: "0 8px" }}
                    >
                      {isEn ? "Add" : "加"}
                    </button>
                  </form>
                </div>
              ) : null}
            </div>

            {/* Instant Image / Video Mode Toggle */}
            <div className="rail-seg" role="tablist" aria-label={isEn ? "Mode" : "模式"}>
              <button
                type="button"
                id="mode-image"
                role="tab"
                aria-selected={!isVideo}
                className={cn("rail-seg-btn", !isVideo && "active")}
                onClick={() => onSwitchMode("image")}
                title={isEn ? "Image" : "图片"}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <ImageIcon size={12} />
                  <span>{isEn ? "Img" : "图"}</span>
                </span>
              </button>
              <button
                type="button"
                id="mode-video"
                role="tab"
                aria-selected={isVideo}
                className={cn("rail-seg-btn", isVideo && "active")}
                onClick={() => onSwitchMode("video")}
                title={isEn ? "Video" : "视频"}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Film size={12} />
                  <span>{isEn ? "Vid" : "影"}</span>
                </span>
              </button>
            </div>

            {/* Model Compact Picker */}
            <div className="rail-chip-wrap">
              <button
                type="button"
                id="btn-model-picker"
                className={cn("rail-chip", openMenu === "model" && "open")}
                onClick={() => setOpenMenu((m) => (m === "model" ? null : "model"))}
              >
                <span>{shortModel}</span>
                <ChevronDown size={12} />
              </button>

              {openMenu === "model" ? (
                <div className="atelier-menu atelier-menu-up" style={{ minWidth: 236 }}>
                  {models.map((m) => {
                    const active = m.id === activeModel;
                    const tags = getModelCapabilityTags(draft.mode, m.id, lang);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        data-select-model={m.id}
                        className={cn("menu-item", active && "active")}
                        onClick={() => {
                          onChangeModel(m.id);
                          setOpenMenu(null);
                        }}
                      >
                        <span className="menu-item-left">
                          <span className="menu-item-label">{m.label}</span>
                        </span>
                        <span className="menu-item-meta">{tags.join(" · ")}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {/* Aspect Ratio Compact Picker */}
            <div className="rail-chip-wrap">
              <button
                type="button"
                id="btn-ratio-picker"
                className={cn("rail-chip tnum", openMenu === "ratio" && "open")}
                onClick={() => setOpenMenu((m) => (m === "ratio" ? null : "ratio"))}
              >
                <span>{activeRatio}</span>
                <ChevronDown size={12} />
              </button>

              {openMenu === "ratio" ? (
                <div className="atelier-menu atelier-menu-up" style={{ minWidth: isVideo ? 140 : 256 }}>
                  <div className={cn(!isVideo && "ratio-mini-grid")}>
                    {ratios.map((r) => {
                      const active = r.value === activeRatio;
                      return (
                        <button
                          key={r.value}
                          type="button"
                          data-select-ratio={r.value}
                          className={cn("menu-item tnum", active && "active")}
                          onClick={() => {
                            onChangeRatio(r.value);
                            setOpenMenu(null);
                          }}
                        >
                          <span>{r.value}</span>
                          <span className="menu-item-meta">
                            {isEn ? r.shortDescEn || r.shortDesc : r.shortDesc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <span className="rail-sep" aria-hidden="true" />

            {/* Direct Inline Resolution Selector (1K / 2K / 4K or 360p / 720p / 1080p / 4K) */}
            <div className="rail-seg tnum" role="group" aria-label={isEn ? "Resolution" : "分辨率"}>
              {(isVideo ? videoResList : imageResList).map((res) => {
                const active = isVideo
                  ? draft.resolution === res
                  : draft.imageResolution === res;
                const isUpscale = res === "4k" || res === "1080p";
                const label = res === "4k" || res === "2k" || res === "1k" ? res.toUpperCase() : res;
                return (
                  <button
                    key={res}
                    type="button"
                    data-select-resolution={res}
                    className={cn("rail-seg-btn", active && "active", active && isUpscale && "hi")}
                    title={
                      res === "4k"
                        ? isVideo
                          ? isEn
                            ? "720p -> native Flow 4K upscale (+50 credits)"
                            : "720p 基础生成后自动 4K 超分（+50 积分/条）"
                          : isEn
                            ? "Auto Flow 4K upscale (0 credits)"
                            : "生成后自动 4K 超分（Ultra 免费）"
                        : res === "1080p"
                          ? isEn
                            ? "720p -> native Flow 1080p upscale (0 credits)"
                            : "生成后自动 1080p 超分（Pro/Ultra 免费）"
                          : label
                    }
                    onClick={() =>
                      isVideo
                        ? onChangeVideoRes(res)
                        : onChangeImageRes(res as ImageResolution)
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Video Duration Inline Chip */}
            {isVideo && durKind !== "none" ? (
              durKind === "veo_tabs" ? (
                <div className="rail-seg tnum" role="group" aria-label={isEn ? "Duration" : "时长"}>
                  {["4", "6", "8"].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      data-select-duration={sec}
                      className={cn("rail-seg-btn", draft.duration === sec && "active")}
                      onClick={() => onChangeDuration(sec)}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rail-chip-wrap">
                  <button
                    type="button"
                    id="btn-duration-picker"
                    className={cn("rail-chip tnum", openMenu === "dur" && "open")}
                    onClick={() => setOpenMenu((m) => (m === "dur" ? null : "dur"))}
                  >
                    <Clock size={12} />
                    <span>{draft.duration}s</span>
                  </button>

                  {openMenu === "dur" ? (
                    <div className="atelier-menu atelier-menu-up">
                      <div className="slider-mini-box">
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          <span>{isEn ? "Duration" : "视频时长"}</span>
                          <span className="tnum" style={{ color: "var(--accent)" }}>
                            {draft.duration}s
                          </span>
                        </div>
                        <div className="slider-mini-row tnum">
                          <span>3s</span>
                          <input
                            id="duration-slider"
                            type="range"
                            className="slider-mini-input"
                            min={3}
                            max={15}
                            step={1}
                            value={draft.duration}
                            onChange={(e) => onChangeDuration(e.target.value)}
                          />
                          <span>15s</span>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            ) : null}

            {/* Secondary Options Micro-Popover (Count x1-x4, Thinking, Video Frames/Ingredients) */}
            <div className="rail-chip-wrap">
              <button
                type="button"
                id="btn-more-params"
                className={cn(
                  "rail-chip tnum",
                  (openMenu === "more" || draft.count !== "1") && "open"
                )}
                title={isEn ? "Count & advanced options" : "数量与高级选项"}
                onClick={() => setOpenMenu((m) => (m === "more" ? null : "more"))}
              >
                <SlidersHorizontal size={13} />
                {draft.count !== "1" ? <span>x{draft.count}</span> : null}
              </button>

              {openMenu === "more" ? (
                <div className="atelier-menu atelier-menu-up-right" style={{ padding: 10, gap: 10 }}>
                  <div className="field-group">
                    <span className="field-label">{isEn ? "Outputs" : "生成数量"}</span>
                    <div className="rail-seg tnum" style={{ width: "100%" }}>
                      {["1", "2", "3", "4"].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={cn("rail-seg-btn", draft.count === n && "active")}
                          style={{ flex: 1 }}
                          onClick={() => onChangeCount(n)}
                        >
                          x{n}
                        </button>
                      ))}
                    </div>
                  </div>

                  {showThinking ? (
                    <div className="field-group">
                      <span className="field-label">{isEn ? "Thinking depth" : "思考深度"}</span>
                      <div className="rail-seg" style={{ width: "100%" }}>
                        {(["low", "medium", "high"] as const).map((lv) => (
                          <button
                            key={lv}
                            type="button"
                            className={cn("rail-seg-btn", draft.thinkingLevel === lv && "active")}
                            style={{ flex: 1 }}
                            onClick={() => onChangeThinking(lv)}
                          >
                            {lv === "low"
                              ? isEn
                                ? "Low"
                                : "低"
                              : lv === "high"
                                ? isEn
                                  ? "High"
                                  : "高"
                                : isEn
                                  ? "Med"
                                  : "中"}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {isVideo ? (
                    <div className="field-group">
                      <span className="field-label">{isEn ? "Reference mode" : "视频参考模式"}</span>
                      <div className="rail-seg" style={{ width: "100%" }}>
                        {(["frames", "ingredients"] as const).map((vm) => (
                          <button
                            key={vm}
                            type="button"
                            className={cn("rail-seg-btn", draft.videoMode === vm && "active")}
                            style={{ flex: 1 }}
                            onClick={() => onChangeVideoMode(vm)}
                          >
                            {vm === "frames"
                              ? isEn
                                ? "Frames"
                                : "首尾帧"
                              : isEn
                                ? "Ingredients"
                                : "多素材"}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          {/* Right: Quiet Credits Estimate + Solid Mauve Send Circle */}
          <div className="rail-right">
            <span
              id="composer-credits-quote"
              className={cn("rail-credits tnum", estCredits === 0 && "free")}
            >
              {estCredits > 0
                ? isEn
                  ? `${estCredits} cr`
                  : `${estCredits} 积分`
                : isEn
                  ? "Free"
                  : "0 积分"}
            </span>

            <button
              type="button"
              id="btn-generate"
              className="send-circle-btn"
              disabled={busyGenerate || !draft.prompt.trim()}
              title={isEn ? "Generate (Ctrl+Enter)" : "开始生成 (Ctrl+Enter)"}
              aria-label={isEn ? "Generate" : "开始生成"}
              onClick={onGenerate}
            >
              {busyGenerate ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <ArrowUp size={16} strokeWidth={2.2} />
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
