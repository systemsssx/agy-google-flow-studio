import * as React from "react";
import {
  Check,
  CheckSquare,
  ChevronDown,
  FolderSync,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { isSafeAvatarUrl } from "../../lib/studio-utils";
import type { FilterView, StudioState, SyncProgress, UiLanguage } from "../../lib/studio-types";

export interface AtelierHeaderProps {
  state: StudioState;
  lang: UiLanguage;
  activeFilter: FilterView;
  activeCount: number;
  hasMedia: boolean;
  multiSelectMode: boolean;
  busyCredits: boolean;
  busyProject: boolean;
  busySync: boolean;
  syncProgress: SyncProgress | null;
  onSelectFilter: (f: FilterView) => void;
  onSelectProject: (projectId: string) => void;
  onRefreshProjects: () => void;
  onCreateProject: (title: string) => Promise<void>;
  onSyncProjectMedia: () => void;
  onRefreshCredits: () => void;
  onToggleMultiSelect: () => void;
  onOpenAuth: () => void;
  onOpenSettings: () => void;
}

export const AtelierHeader: React.FC<AtelierHeaderProps> = ({
  state,
  lang,
  activeFilter,
  activeCount,
  hasMedia,
  multiSelectMode,
  busyCredits,
  busyProject,
  busySync,
  syncProgress,
  onSelectFilter,
  onSelectProject,
  onRefreshProjects,
  onCreateProject,
  onSyncProjectMedia,
  onRefreshCredits,
  onToggleMultiSelect,
  onOpenAuth,
  onOpenSettings,
}) => {
  const isEn = lang === "en";
  const [projOpen, setProjOpen] = React.useState(false);
  const [newTitle, setNewTitle] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const projWrapRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!projOpen) return;
    const onDown = (e: MouseEvent) => {
      if (projWrapRef.current && !projWrapRef.current.contains(e.target as Node)) {
        setProjOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProjOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [projOpen]);

  const projects = Array.isArray(state.account?.projects) ? state.account.projects : [];
  const activeId = state.account?.activeProjectId || "";
  const activeObj = projects.find((p) => p.id === activeId);
  const projectName =
    activeObj?.title ||
    state.account?.activeProjectTitle ||
    (activeId ? `${isEn ? "Project" : "项目"} ${activeId.slice(0, 6)}` : "Flow Studio");

  const credits =
    typeof state.account?.credits === "number"
      ? state.account.credits.toLocaleString("en-US")
      : "--";

  const statusCls =
    state.auth?.status === "logged_in"
      ? "ok"
      : state.auth?.status === "needs_attention"
        ? "warn"
        : state.auth?.status === "logged_out"
          ? "err"
          : "";

  const email = state.account?.email || state.auth?.accountHint || "";
  const avatarUrl = state.account?.avatarDataUrl || "";
  const showAvatar = isSafeAvatarUrl(avatarUrl);
  const initial = (email || "F").trim().charAt(0).toUpperCase();

  const tabs: Array<{ id: FilterView; label: string }> = [
    { id: "all", label: isEn ? "All" : "全部" },
    { id: "image", label: isEn ? "Images" : "图片" },
    { id: "video", label: isEn ? "Videos" : "视频" },
  ];

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      await onCreateProject(newTitle.trim());
      setNewTitle("");
      setProjOpen(false);
    } finally {
      setCreating(false);
    }
  };

  const syncPct = Math.max(6, Math.min(100, Math.round(syncProgress?.percent ?? 12)));

  return (
    <>
      <header className="atelier-header" id="studio-header">
        <div className="hdr-left">
          <span className="hdr-mark" aria-hidden="true">
            F.
          </span>

          <div className="hdr-project-wrap" ref={projWrapRef}>
            <button
              type="button"
              id="btn-project-menu"
              className={cn("hdr-project-btn", projOpen && "open")}
              aria-expanded={projOpen}
              onClick={() => setProjOpen((v) => !v)}
            >
              <span className="hdr-project-name">{projectName}</span>
              <ChevronDown size={13} strokeWidth={1.8} />
            </button>

            {projOpen ? (
              <div className="atelier-menu atelier-menu-down" role="menu">
                <div className="menu-section-label">
                  {isEn ? "PROJECTS" : "工作区项目"}
                </div>

                {projects.length === 0 ? (
                  <div className="menu-item" style={{ color: "var(--fg-3)", cursor: "default" }}>
                    {isEn ? "No synced projects yet" : "暂无已同步项目"}
                  </div>
                ) : (
                  projects.map((p) => {
                    const active = p.id === activeId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={cn("menu-item", active && "active")}
                        onClick={() => {
                          onSelectProject(p.id);
                          setProjOpen(false);
                        }}
                      >
                        <span className="menu-item-left">
                          <span className="menu-item-label">
                            {p.title || `${isEn ? "Project" : "未命名"} ${p.id.slice(0, 6)}`}
                          </span>
                        </span>
                        {active ? <Check size={13} strokeWidth={2.2} /> : null}
                      </button>
                    );
                  })
                )}

                <div className="menu-divider" />

                <form className="menu-inline-form" onSubmit={handleQuickCreate}>
                  <input
                    className="menu-inline-input"
                    type="text"
                    placeholder={isEn ? "New project name…" : "新建项目名称…"}
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="a-btn soft"
                    style={{ height: 28, padding: "0 8px" }}
                    disabled={creating || busyProject}
                    title={isEn ? "Create project" : "新建项目"}
                  >
                    <Plus size={13} strokeWidth={2} />
                  </button>
                </form>

                <div className="menu-divider" />

                <button
                  type="button"
                  className="menu-item"
                  disabled={busyProject}
                  onClick={onRefreshProjects}
                >
                  <span className="menu-item-left">
                    <RefreshCw size={13} className={cn(busyProject && "spin")} />
                    <span>{isEn ? "Refresh project list" : "刷新项目列表"}</span>
                  </span>
                </button>

                <button
                  type="button"
                  id="btn-sync-project-media"
                  className="menu-item"
                  disabled={busySync}
                  onClick={() => {
                    onSyncProjectMedia();
                  }}
                >
                  <span className="menu-item-left">
                    <FolderSync size={13} className={cn(busySync && "spin")} />
                    <span>
                      {busySync
                        ? syncProgress?.total
                          ? `${isEn ? "Syncing" : "同步中"} ${syncProgress.current}/${syncProgress.total}`
                          : isEn
                            ? "Syncing cloud media…"
                            : "正在同步云端素材…"
                        : isEn
                          ? "Sync cloud media"
                          : "同步云端素材"}
                    </span>
                  </span>
                </button>

                {busySync ? (
                  <div style={{ padding: "0 8px 4px" }}>
                    <div className="sync-bar-track">
                      <div className="sync-bar-fill" style={{ width: `${syncPct}%` }} />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <nav className="hdr-center" aria-label={isEn ? "Media filter" : "作品筛选"}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={cn("hdr-tab", activeFilter === tab.id && "active")}
              onClick={() => onSelectFilter(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.id === "all" && activeCount > 0 ? (
                <span className="hdr-active-dot" title={`${activeCount} running`} />
              ) : null}
            </button>
          ))}
        </nav>

        <div className="hdr-right">
          <button
            type="button"
            id="btn-refresh-credits"
            className="hdr-credits-btn tnum"
            disabled={busyCredits}
            title={isEn ? "Click to sync live credits" : "点击同步实时剩余积分"}
            onClick={onRefreshCredits}
          >
            <Sparkles size={12.5} strokeWidth={1.8} className={cn(busyCredits && "spin")} />
            <span>{credits}</span>
          </button>

          {hasMedia ? (
            <button
              type="button"
              id="btn-toggle-multiselect"
              className={cn("hdr-icon-btn", multiSelectMode && "active")}
              title={isEn ? "Batch select" : "批量多选"}
              aria-label={isEn ? "Batch select" : "批量多选"}
              onClick={onToggleMultiSelect}
            >
              <CheckSquare size={15} strokeWidth={1.75} />
            </button>
          ) : null}

          <button
            type="button"
            id="btn-open-auth"
            className="hdr-avatar-btn"
            title={email || (isEn ? "Account & Sign in" : "账号与授权")}
            aria-label={isEn ? "Account & Sign in" : "账号与授权"}
            onClick={onOpenAuth}
          >
            <span className="hdr-avatar-circle">
              {showAvatar ? <img src={avatarUrl} alt="" /> : initial}
            </span>
            <span className={cn("hdr-status-dot", statusCls)} />
          </button>

          <button
            type="button"
            id="btn-open-settings"
            className="hdr-icon-btn"
            title={isEn ? "Settings" : "设置"}
            aria-label={isEn ? "Settings" : "设置"}
            onClick={onOpenSettings}
          >
            <Settings size={15} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      <nav className="atelier-narrow-tabs" aria-label={isEn ? "Media filter" : "作品筛选"}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={cn("hdr-tab", activeFilter === tab.id && "active")}
            onClick={() => onSelectFilter(tab.id)}
          >
            <span>{tab.label}</span>
            {tab.id === "all" && activeCount > 0 ? <span className="hdr-active-dot" /> : null}
          </button>
        ))}
      </nav>
    </>
  );
};
