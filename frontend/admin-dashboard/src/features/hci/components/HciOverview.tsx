import {
  ArrowRight,
  BookOpenText,
  Building2,
  KeyRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { hciSectionLabels } from "./HciFrame";
import { HciNote, HciPageHeader } from "./parts";
import type { HciLinkSlot, HciSectionId } from "./types";

type OverviewSection = Exclude<HciSectionId, "overview">;

const order: OverviewSection[] = [
  "employees",
  "modules",
  "calendar",
  "reports",
  "content",
  "workflows",
  "departments",
  "settings",
  "access",
];
const details: Record<OverviewSection, { icon: LucideIcon; description: string }> = {
  modules: {
    icon: BookOpenText,
    description: "Explore the five source modules and their instruments.",
  },
  calendar: {
    icon: BookOpenText,
    description: "Plan short sessions and combined assessment packages.",
  },
  reports: {
    icon: BookOpenText,
    description: "Read reviewed descriptive reports with protected small groups.",
  },
  settings: {
    icon: KeyRound,
    description: "Version tracks, technology stacks, exam blueprints and schedule defaults.",
  },
  employees: {
    icon: UsersRound,
    description: "Find an existing employee and set their specialization and seniority.",
  },
  departments: { icon: Building2, description: "Keep the list of departments used in HCI." },
  content: { icon: BookOpenText, description: "Review instrument versions and their sources." },
  access: { icon: KeyRound, description: "See and manage who has HCI access." },
  workflows: {
    icon: BookOpenText,
    description: "Configure reviewed assessments and allocate them to employees.",
  },
};

export interface HciOverviewProps {
  /** One link per section the signed-in person may open. Leave a section out to hide it. */
  sections: Partial<Record<OverviewSection, HciLinkSlot>>;
}

/** Static welcome. Loads nothing: no roster, counts, scores or content. */
export function HciOverview({ sections }: HciOverviewProps) {
  const visible = order.filter((id) => sections[id]);
  return (
    <>
      <HciPageHeader
        title="Overview"
        lead="People first. Progress next. Choose the next useful step for your team."
      />
      <HciNote>
        <p>
          Start with a confirmed employee profile, review the source content, then allocate an
          activated campaign. Confidential responses are linked to the employee, with continuing
          workplace screenshots disclosed before participation.
        </p>
      </HciNote>
      {visible.length === 0 ? (
        <p className="hci-text">
          You do not have access to any HCI section yet. Ask the workspace owner for access.
        </p>
      ) : (
        <ul className="hci-cards">
          {visible.map((id) => {
            const { icon: Icon, description } = details[id];
            return (
              <li key={id}>
                {sections[id]?.({
                  className: "hci-card",
                  children: (
                    <>
                      <span className="hci-card-icon" aria-hidden="true">
                        <Icon size={24} strokeWidth={1.6} />
                      </span>
                      <span className="hci-card-title">{hciSectionLabels[id]}</span>
                      <span className="hci-card-description">{description}</span>
                      <span className="hci-card-action">
                        Open
                        <ArrowRight size={20} aria-hidden="true" />
                      </span>
                    </>
                  ),
                })}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
