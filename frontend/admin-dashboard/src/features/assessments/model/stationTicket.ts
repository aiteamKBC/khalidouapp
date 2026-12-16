// Spec 022: the Khaliduo tracker opens /exam?source=tracker#ticket=<kxt_…> in
// its own exam window. The ticket is read once from the fragment (never sent
// to a server in a URL, never stored) and the fragment is removed at once.
// Pure helpers; the page wires them up.

export const TRACKER_SOURCE = "tracker";
const TICKET_PATTERN = /^kxt_[A-Za-z0-9_-]{20,190}$/;

/** The ticket in `#ticket=…` when the page was opened by the tracker, else null. */
export function trackerTicketFrom(search: string, hash: string): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.get("source") !== TRACKER_SOURCE) return null;
  const fragment = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const ticket = fragment.get("ticket");
  return ticket && TICKET_PATTERN.test(ticket) ? ticket : null;
}

/** True when the tracker opened the page (with or without a usable ticket). */
export const openedByTracker = (search: string) =>
  new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).get("source") ===
  TRACKER_SOURCE;

/** The same address without its fragment (the ticket must not stay in history). */
export function withoutFragment(pathname: string, search: string): string {
  return `${pathname}${search}`;
}

/** The plain exam link for a code, shown when the tracker's ticket is refused. */
export const EXAM_LINK_PATH = "/exam";
