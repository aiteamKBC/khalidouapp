import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  BookOpenText,
  Building2,
  ClipboardList,
  KeyRound,
  LayoutDashboard,
  Menu,
  UsersRound,
  X,
  CalendarDays,
  ChartNoAxesCombined,
  Settings,
  Layers,
} from "lucide-react";
import type { HciLinkSlot, HciNavLinkSlot, HciSectionId } from "./types";

const order: HciSectionId[] = [
  "overview",
  "employees",
  "modules",
  "departments",
  "content",
  "workflows",
  "calendar",
  "reports",
  "settings",
  "access",
];
export const hciSectionLabels: Record<HciSectionId, string> = {
  overview: "Overview",
  employees: "Employees",
  departments: "Departments",
  content: "Content library",
  access: "Access",
  workflows: "Campaigns",
  modules: "Assessment modules",
  calendar: "Calendar & packages",
  reports: "Reports",
  settings: "Settings",
};

export interface HciFrameProps {
  /** Host link to the workspace selector. */
  backLink: HciLinkSlot;
  /** One link per section the signed-in person may open. Leave a section out to hide it. */
  sections: Partial<Record<HciSectionId, HciNavLinkSlot>>;
  current: HciSectionId | null;
  navigationKey?: string;
  /** Optional strip under the navigation, such as a preview label. */
  banner?: ReactNode;
  children: ReactNode;
}

/**
 * Section frame for HCI pages. Sits inside the host's shell; brand and theme stay host-owned.
 * `main` takes programmatic focus (tabIndex -1) so the host's skip link can land on it.
 */
const icons = {
  overview: LayoutDashboard,
  employees: UsersRound,
  departments: Building2,
  content: BookOpenText,
  workflows: ClipboardList,
  access: KeyRound,
  modules: Layers,
  calendar: CalendarDays,
  reports: ChartNoAxesCombined,
  settings: Settings,
};

export function HciFrame({
  backLink,
  sections,
  current,
  navigationKey = current ?? "",
  banner,
  children,
}: HciFrameProps) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    setExpanded(false);
  }, [navigationKey]);
  return (
    <div className="hci kh-design hci-layout">
      <div className="hci-mobile-bar">
        <span>Human Capital Intelligence</span>
        <button
          type="button"
          className="hci-button"
          aria-expanded={expanded}
          aria-controls="hci-sidebar"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          {expanded ? "Close navigation" : "Open navigation"}
        </button>
      </div>
      <aside id="hci-sidebar" className="hci-sidebar" data-expanded={expanded}>
        <p className="hci-sidebar-caption">Your workspace</p>
        <p className="hci-sidebar-title">Human Capital</p>
        {backLink({
          className: "hci-back",
          children: (
            <>
              <ArrowLeft size={20} aria-hidden="true" />
              Back to workspaces
            </>
          ),
        })}
        <nav className="hci-nav" aria-label="HCI sections">
          <ul>
            {order.map((id) => {
              const link = sections[id];
              if (!link) return null;
              const isCurrent = id === current;
              const Icon = icons[id];
              return (
                <li key={id}>
                  {link({
                    className: isCurrent ? "hci-nav-link hci-nav-link-current" : "hci-nav-link",
                    current: isCurrent,
                    children: (
                      <>
                        <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
                        <span>{hciSectionLabels[id]}</span>
                      </>
                    ),
                  })}
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="hci-sidebar-note">
          <strong>Built around your people</strong>
          <p>One employee profile across both workspaces.</p>
        </div>
      </aside>
      <main id="main-content" className="hci-main" tabIndex={-1}>
        {banner ? <div className="hci-banner">{banner}</div> : null}
        <div className="hci-content">{children}</div>
      </main>
    </div>
  );
}
