import type { ReactNode } from "react";
import { ArrowRight, CircleCheck, Layers3, UsersRound } from "lucide-react";

export interface WorkspaceLinkSlotProps {
  /** Apply to the link element so the whole card surface is the link. */
  className: string;
  /** Card content. Contains no links or buttons, so it is safe inside a link. */
  children: ReactNode;
}

/** Returns the host's own link element (for example a TanStack `Link`) around the card content. */
export type WorkspaceLinkSlot = (props: WorkspaceLinkSlotProps) => ReactNode;

export interface WorkspaceCardProps {
  kind: "hr" | "hci";
  link: WorkspaceLinkSlot;
}

const content = {
  hr: {
    icon: UsersRound,
    title: "HR Manager",
    description: "Manage people, time tracking and HR operations.",
    action: "Open HR Manager",
    status: "Existing workspace",
    statusIcon: CircleCheck,
    statusClass: "kh-status-existing",
  },
  hci: {
    icon: Layers3,
    title: "Human Capital Intelligence",
    description: "Prepare employee profiles and assessment content.",
    action: "Open HCI",
    status: "New workspace",
    statusIcon: CircleCheck,
    statusClass: "kh-status-preparation",
  },
} as const;

export function WorkspaceCard({ kind, link }: WorkspaceCardProps) {
  const {
    icon: Icon,
    statusIcon: StatusIcon,
    title,
    description,
    action,
    status,
    statusClass,
  } = content[kind];
  return link({
    className: "kh-card",
    children: (
      <>
        <span className="kh-card-top">
          <span className="kh-icon" aria-hidden="true">
            <Icon size={28} strokeWidth={1.6} />
          </span>
          <span className={`kh-status ${statusClass}`}>
            <StatusIcon size={18} aria-hidden="true" />
            {status}
          </span>
        </span>
        <h2 className="kh-card-title">{title}</h2>
        <p className="kh-card-description">{description}</p>
        <span className="kh-cta">
          <span className="kh-cta-label">{action}</span>
          <ArrowRight size={20} aria-hidden="true" />
        </span>
      </>
    ),
  });
}
