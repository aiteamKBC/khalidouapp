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

// ---- one ticket, one redeem ---------------------------------------------------------

/**
 * Holds the ticket read from the address for this page load. take() reads it
 * once; forget() drops it after the redeem settles, so a later mount (after a
 * sign-out, say) never redeems or replays it again.
 */
export function createTicketMemory(read: () => string | null) {
  let ticket: string | null | undefined;
  return {
    take(): string | null {
      if (ticket === undefined) ticket = read();
      return ticket;
    },
    forget() {
      ticket = null;
    },
  };
}

/**
 * One redeem per ticket while it is in flight (React may mount the page twice);
 * the entry is removed as soon as it settles, so nothing old is kept or replayed.
 */
export function createTicketRedeemer<T>(redeem: (ticket: string) => Promise<T>) {
  const inFlight = new Map<string, Promise<T>>();
  return {
    run(ticket: string): Promise<T> {
      let pending = inFlight.get(ticket);
      if (!pending) {
        pending = redeem(ticket);
        inFlight.set(ticket, pending);
        const clear = () => {
          inFlight.delete(ticket);
        };
        pending.then(clear, clear);
      }
      return pending;
    },
    inFlight: () => inFlight.size,
  };
}

/**
 * How a failed redeem is shown: "refused" (the ticket is no good: the one
 * tracker sentence or the server's reason), or "temporary" (offline, timeout or
 * a server error), where the same ticket may be tried once more.
 */
export function ticketFailureKind(
  code: string | null,
  status: number | null | undefined,
): "refused" | "temporary" {
  if (code === "EXAM_TICKET_INVALID" || code === "VALIDATION_ERROR") return "refused";
  if (!status || status >= 500) return "temporary";
  return "refused";
}

/** Tries allowed after a temporary failure while the ticket is still in memory. */
export const TICKET_RETRIES = 1;
