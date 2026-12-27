import type { ReactNode } from "react";
import type { ReviewClient } from "../model/types";

export type ReviewNotice = { title: string; body?: string; bad?: boolean };

/** Stub: the review queue, the same on the dashboard, the portal and the tracker (agent C).
 *  It draws its own compact `Bar`; `tabs` goes inside it, as in My work. */
export function ReviewScreen(_: {
  client: ReviewClient;
  active: boolean;
  /** A task to open, from a notice or the address. */
  wanted?: { taskId: string } | null;
  tabs?: ReactNode;
  notify: (notice: ReviewNotice) => void;
  onCount?: (waiting: number) => void;
}) {
  return null;
}
