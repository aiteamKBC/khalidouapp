import type { ReactNode } from "react";
import { ClipboardList, Clock, Info, MessageSquareText, Sprout } from "lucide-react";

export interface HciIntroductionProps {
  /** Host-rendered link back to the workspace selector. Use the `kh-back` class. */
  backLink: ReactNode;
}

const planned = [
  { icon: ClipboardList, label: "Employee assessments" },
  { icon: MessageSquareText, label: "Surveys" },
  { icon: Sprout, label: "Development actions" },
];

export function HciIntroduction({ backLink }: HciIntroductionProps) {
  return (
    <main id="main-content" tabIndex={-1} className="kh-main kh-main-narrow">
      <nav aria-label="Back">{backLink}</nav>
      <span className="kh-status kh-status-preparation">
        <Clock size={18} aria-hidden="true" />
        In preparation
      </span>
      <h1 className="kh-title kh-page-title">Human Capital Intelligence</h1>
      <p className="kh-lead">Employee assessments, surveys and development.</p>
      <div className="kh-notice">
        <Info size={22} aria-hidden="true" />
        <p>This area is being prepared. No assessments are available yet.</p>
      </div>
      <section aria-labelledby="kh-planned-heading">
        <h2 id="kh-planned-heading" className="kh-section-title">
          Planned for this workspace
        </h2>
        <ul className="kh-planned">
          {planned.map(({ icon: Icon, label }) => (
            <li key={label}>
              <span className="kh-icon" aria-hidden="true">
                <Icon size={22} strokeWidth={1.6} />
              </span>
              {label}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
