// Spec 023: pure rules for the managers' screens inside the tracker window. No imports: shared with node tests.
//
// An employee who manages houses without a dashboard account opens the same manager screens as in the
// portal. They run in an isolated guest of the main window, signed in by the one-time portal link the
// tracker already uses. Electron wiring lives in electron/managerView.ts.

const PARTITION = /^houses-[0-9a-f-]{36}$/;
const LANGUAGES = ["en", "ar"] as const;

export type ManagerViewAsk = { language: "en" | "ar"; look: "cards" | "list" };
export function checkManagerViewAsk(input: unknown): ManagerViewAsk | null {
  if (typeof input !== "object" || input === null) return null;
  const { language, look } = input as Record<string, unknown>;
  const known = LANGUAGES.find((one) => one === language);
  return known && (look === "cards" || look === "list") ? { language: known, look } : null;
}

/** The only guest the main window may hold: empty, in a partition that lives in memory. */
export function isManagerGuest(params: { src?: string; partition?: string }): boolean {
  return params.src === "about:blank" && PARTITION.test(params.partition ?? "");
}

/** `<portal>?view=manage-houses#handoff=<one-time sign-in>`. A browser never sends what follows the `#`, so the
 *  sign-in is in no server's log and in no referrer. The portal takes it out of the address as it reads it. */
export function managerViewUrl(portalUrl: string, handoff: string, ask: ManagerViewAsk): string {
  const url = new URL(portalUrl);
  url.searchParams.set("view", "manage-houses");
  url.searchParams.set("lang", ask.language);
  url.searchParams.set("look", ask.look);
  url.hash = new URLSearchParams({ handoff }).toString();
  return url.toString();
}

/** Loading a page in the guest: the portal's sign-in and the auction houses, on the portal's own address. */
export function isManagerPage(target: string, portalUrl: string): boolean {
  try {
    const url = new URL(target), portal = new URL(portalUrl);
    return url.origin === portal.origin && /^https?:$/.test(url.protocol)
      && (url.pathname === portal.pathname || isHousesPath(url.pathname));
  } catch {
    return false;
  }
}
const isHousesPath = (path: string) => path === "/auction-houses" || path.startsWith("/auction-houses/");

/** The number of a failed load and nothing else: Electron's message repeats the whole address, sign-in included. */
export function managerLoadError(error: unknown): number | null {
  const errno = typeof error === "object" && error !== null ? (error as { errno?: unknown }).errno : null;
  return typeof errno === "number" ? errno : null;
}
/** Another load took its place, which is not a failure. */
export const LOAD_REPLACED = -3;

/** Where the guest is after a move inside its page. Leaving the houses again means "back to my work". */
export function managerPlace(address: string): "houses" | "elsewhere" {
  try {
    return isHousesPath(new URL(address).pathname) ? "houses" : "elsewhere";
  } catch {
    return "elsewhere";
  }
}
