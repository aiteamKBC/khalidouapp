import type { Payout, Step, Submission, Ticket, TicketReplyDraft } from "../model/types";

/** Stubs with their final props: agent C fills them in, agent B uses them in the task panel. */
export function Chain(_: { steps: Step[] }) {
  return null;
}
export function SubmissionList(_: { submissions: Submission[]; onOpen: (submissionId: string, fileId: string, name: string) => void }) {
  return null;
}
export function PayoutList(_: { payouts: Payout[] }) {
  return null;
}
/** Reads and, where `ticket.can` allows, answers. `onReply` left out makes it read-only. */
export function TicketDesk(_: { tickets: Ticket[]; onReply?: (ticketId: string, body: TicketReplyDraft) => Promise<void> }) {
  return null;
}
