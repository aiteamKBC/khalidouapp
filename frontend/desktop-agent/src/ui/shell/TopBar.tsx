import logoUrl from "../assets/khaliduo-logo.png";
import type { Mode, Skin } from "../theme/skin";
import { ThemePicker } from "./ThemePicker";
import type { TerminalBadge } from "./terminalBadge";

export type ShellView =
  | "home"
  | "tasks"
  | "requests"
  | "meeting"
  | "assessments"
  | "profile"
  | "insights"
  | "settings";

/** Matches App.tsx's timerTone; the shell only colours by it. */
export type ShellTone = "running" | "paused" | "stopped" | "overtime";

type Props = {
  unreadTaskCount?: number;
  /** Spec 022: exams ready and items due. */
  assessmentsBadge?: number;
  assessmentsBadgeLabel?: string;
  /** Spec 022: a job description waits for the employee. */
  profileBadge?: boolean;
  profileBadgeLabel?: string;
  assessmentsLabel?: string;
  profileLabel?: string;
  onOpenHistory?: () => void;
  enrolled: boolean;
  activeView: ShellView;
  onViewChange: (view: ShellView) => void;
  onOpenDashboard: () => void;
  isOpeningDashboard: boolean;
  /** App.tsx statusText, unchanged. */
  statusText: string;
  /** App.tsx formatDuration(displayedTimerSeconds), unchanged. */
  timerLabel: string;
  punch?: TerminalBadge | null;
  tone: ShellTone;
  updateLabel: string;
  updateTitle: string;
  updateDisabled: boolean;
  /** Show the update as a labelled pill instead of an icon. */
  updateHighlighted: boolean;
  onUpdate: () => void;
  skin: Skin;
  mode: Mode;
  onSkin: (skin: Skin) => void;
  onMode: (mode: Mode) => void;
  employeeName: string;
  employeeAvatarUrl: string | null;
  employeeInitials: string;
  presenceLabel: string;
  presenceOk: boolean;
};

const NAV: { key: ShellView; label: string; icon: string; activeIcon: string }[] = [
  { key: "home", label: "Tracker", icon: "ri-timer-line", activeIcon: "ri-timer-flash-fill" },
  { key: "tasks", label: "Tasks", icon: "ri-task-line", activeIcon: "ri-task-fill" },
  { key: "requests", label: "Requests", icon: "ri-calendar-check-line", activeIcon: "ri-calendar-check-fill" },
  { key: "meeting", label: "Meeting", icon: "ri-video-chat-line", activeIcon: "ri-video-chat-fill" },
  { key: "assessments", label: "Assessments", icon: "ri-survey-line", activeIcon: "ri-survey-fill" },
  { key: "profile", label: "Profile", icon: "ri-user-3-line", activeIcon: "ri-user-3-fill" },
  { key: "insights", label: "Insights", icon: "ri-bar-chart-2-line", activeIcon: "ri-bar-chart-2-fill" },
  { key: "settings", label: "Settings", icon: "ri-settings-3-line", activeIcon: "ri-settings-3-fill" },
];

export function TopBar(props: Props) {
  const {
    enrolled,
    activeView,
    onViewChange,
    onOpenDashboard,
    isOpeningDashboard,
    statusText,
    timerLabel,
    tone,
    updateLabel,
    updateTitle,
    updateDisabled,
    updateHighlighted,
    onUpdate,
    skin,
    mode,
    onSkin,
    onMode,
    employeeName,
    employeeAvatarUrl,
    employeeInitials,
    presenceLabel,
    presenceOk,
  } = props;

  return (
    <header className="app-topbar">
      <div className="app-topbar-row">
        <div className="app-topbar-brand flex flex-none items-center gap-2.5">
          <span className="app-logo-plate h-9 w-9 overflow-hidden">
            <img src={logoUrl} alt="Khaliduo" width={32} height={32} className="h-full w-full object-contain" />
          </span>
          <span className="app-hide-below-wide flex min-w-0 flex-col leading-none">
            <span className="truncate text-[13.5px] font-bold tracking-[-0.01em] text-ink">Khaliduo</span>
            <span className="mt-1 truncate text-[7.5px] uppercase tracking-[0.24em] text-faint">
              Kent Consultancy
            </span>
          </span>
        </div>

        {enrolled ? (
          <nav className="app-topbar-nav" aria-label="Primary navigation">
            {NAV.map((item) => {
              const active = item.key === activeView;
              const label =
                item.key === "assessments"
                  ? (props.assessmentsLabel ?? item.label)
                  : item.key === "profile"
                    ? (props.profileLabel ?? item.label)
                    : item.label;
              const badgeNote =
                item.key === "assessments" && props.assessmentsBadge
                  ? props.assessmentsBadgeLabel
                  : item.key === "profile" && props.profileBadge
                    ? props.profileBadgeLabel
                    : undefined;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onViewChange(item.key)}
                  aria-current={active ? "page" : undefined}
                  aria-label={badgeNote ? `${label}, ${badgeNote}` : label}
                  title={badgeNote ? `${label}: ${badgeNote}` : label}
                  className={`app-nav-pill${active ? " is-active" : ""}`}
                >
                  <i className={`${active ? item.activeIcon : item.icon} text-[14px]`} aria-hidden="true" />
                  <span className="app-nav-label">{label}</span>
                  {item.key === "tasks" && Boolean(props.unreadTaskCount) && <span className="task-unread-count" aria-label={`${props.unreadTaskCount} unread task notifications`}>{props.unreadTaskCount! > 99 ? "99+" : props.unreadTaskCount}</span>}
                  {item.key === "assessments" && Boolean(props.assessmentsBadge) && (
                    <span className="s22-nav-badge" aria-hidden="true">
                      {props.assessmentsBadge! > 99 ? "99+" : props.assessmentsBadge}
                    </span>
                  )}
                  {item.key === "profile" && props.profileBadge ? <span className="s22-nav-dot" aria-hidden="true" /> : null}
                  {item.key === "home" && tone !== "stopped" ? (
                    <span className="flex" data-tone={tone} aria-hidden="true">
                      <span className="app-tone-dot" />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        ) : null}

        <div className="app-topbar-actions">
          <span className="app-topbar-status app-pill min-w-[178px] max-w-[260px]" data-tone={tone} title={statusText} role="status">
            <span className="app-tone-dot" aria-hidden="true" />
            <span className="app-pill-label truncate">{statusText}</span>
            {enrolled ? <span className="app-num flex-none font-semibold text-ink">{timerLabel}</span> : null}
          </span>

          {enrolled && props.punch ? (
            <span className="app-terminal-badge" data-punch={props.punch.tone}
                  title={props.punch.title} aria-label={props.punch.title} role="img" tabIndex={0}>
              <i className="ri-fingerprint-line" aria-hidden="true" />
              <span aria-hidden="true">{props.punch.title}</span>
            </span>
          ) : null}
          {enrolled ? (
            <button
              type="button"
              className="app-nav-btn"
              onClick={onOpenDashboard}
              disabled={isOpeningDashboard}
              aria-label="Dashboard"
              title="Open the web dashboard"
            >
              <i className="ri-external-link-line text-[15px]" aria-hidden="true" />
            </button>
          ) : null}

          {updateHighlighted ? (
            <button
              type="button"
              className="app-update-btn"
              onClick={onUpdate}
              disabled={updateDisabled}
              aria-label={updateLabel}
              title={updateTitle}
            >
              <i className="ri-download-cloud-2-line text-[14px]" aria-hidden="true" />
              <span className="app-hide-below-wide">{updateLabel}</span>
            </button>
          ) : (
            <button
              type="button"
              className="app-nav-btn"
              onClick={onUpdate}
              disabled={updateDisabled}
              aria-label={updateLabel}
              title={`${updateLabel} · ${updateTitle}`}
            >
              <i className="ri-refresh-line text-[15px]" aria-hidden="true" />
            </button>
          )}

          <ThemePicker skin={skin} mode={mode} onSkin={onSkin} onMode={onMode} />

          {enrolled ? (
            <div className="app-topbar-person flex flex-none items-center gap-2 border-0 border-l border-solid border-line pl-2.5">
              {props.onOpenHistory && <button type="button" className="app-nav-btn" aria-label="My task and point history" title="My task and point history" onClick={props.onOpenHistory}><i className="ri-history-line" aria-hidden="true" /></button>}
              <span
                className="flex h-9 w-9 flex-none items-center justify-center overflow-hidden rounded-full border border-solid border-plum-2 bg-card text-[11px] font-bold text-ink-2"
                title={`${employeeName} · ${presenceLabel}`}
              >
                {employeeAvatarUrl ? (
                  <img src={employeeAvatarUrl} alt="" className="h-full w-full object-cover object-top" />
                ) : (
                  employeeInitials
                )}
              </span>
              <span className="app-hide-below-wide flex min-w-0 max-w-[140px] flex-col leading-none">
                <span className="truncate text-[11.5px] font-semibold text-ink">{employeeName}</span>
                <span className={`mt-1 truncate text-[9.5px] font-semibold ${presenceOk ? "text-ok" : "text-bad"}`}>
                  {presenceLabel}
                </span>
              </span>
            </div>
          ) : null}
        </div>

        <div className="app-window-controls" role="group" aria-label="Window controls">
          <button
            type="button"
            className="app-window-btn"
            aria-label="Minimize"
            onClick={() => void window.khaliduo?.minimizeWindow()}
          >
            <i className="ri-subtract-line text-[16px]" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="app-window-btn"
            aria-label="Maximize or restore"
            onClick={() => void window.khaliduo?.toggleMaximizeWindow()}
          >
            <i className="ri-checkbox-blank-line text-[13px]" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="app-window-btn is-close"
            aria-label="Close"
            onClick={() => void window.khaliduo?.closeWindow()}
          >
            <i className="ri-close-line text-[17px]" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
