import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import type { HciLinkSlot, HciNavLinkSlot, HciSectionId } from "./types";

const order: HciSectionId[] = [
  "overview",
  "employees",
  "departments",
  "content",
  "workflows",
  "access",
];
export const hciSectionLabels: Record<HciSectionId, string> = {
  overview: "Overview",
  employees: "Employees",
  departments: "Departments",
  content: "Content library",
  access: "Access",
  workflows: "Campaigns",
};

export interface HciFrameProps {
  /** Host link to the workspace selector. */
  backLink: HciLinkSlot;
  /** One link per section the signed-in person may open. Leave a section out to hide it. */
  sections: Partial<Record<HciSectionId, HciNavLinkSlot>>;
  current: HciSectionId | null;
  /** Optional strip under the navigation, such as a preview label. */
  banner?: ReactNode;
  children: ReactNode;
}

/**
 * Section frame for HCI pages. Sits inside the host's shell; brand and theme stay host-owned.
 * `main` takes programmatic focus (tabIndex -1) so the host's skip link can land on it.
 */
export function HciFrame({ backLink, sections, current, banner, children }: HciFrameProps) {
  return (
    <main id="main-content" className="hci" tabIndex={-1}>
      <div className="hci-frame-top">
        {backLink({
          className: "hci-back",
          children: (
            <>
              <ArrowLeft size={20} aria-hidden="true" />
              Back to workspaces
            </>
          ),
        })}
        <p className="hci-frame-title">Human Capital Intelligence</p>
      </div>
      <nav className="hci-nav" aria-label="HCI sections">
        <ul>
          {order.map((id) => {
            const link = sections[id];
            if (!link) return null;
            const isCurrent = id === current;
            return (
              <li key={id}>
                {link({
                  className: isCurrent ? "hci-nav-link hci-nav-link-current" : "hci-nav-link",
                  current: isCurrent,
                  children: hciSectionLabels[id],
                })}
              </li>
            );
          })}
        </ul>
      </nav>
      {banner ? <div className="hci-banner">{banner}</div> : null}
      <div className="hci-content">{children}</div>
    </main>
  );
}
