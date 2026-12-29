import { useSyncExternalStore } from "react";
import { readEmployeeToken } from "@/api/employee-portal";
import { useAdminLanguage } from "../../assessments/i18n/admin";
import { useProfileLanguage } from "../../profile/components/ProfileLanguage";

/* A house manager without a dashboard account opens the same manager screens from the employee portal, with the
   sign-in they already have. The choice lives in this tab only, and is worth nothing without the portal sign-in:
   the server decides which houses the person manages. */
const KEY = "khaliduo.houses.fromPortal";
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** The portal sign-in to use for the manager screens, or null in the ordinary dashboard. */
export function portalManagerToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(KEY) === "1" ? readEmployeeToken() : null;
  } catch {
    return null;
  }
}
export function managePortalHouses(on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(KEY, "1");
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Without storage there is no portal sign-in to keep either.
  }
  changed();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const usePortalManager = () =>
  useSyncExternalStore(subscribe, portalManagerToken, () => null);

/** The language of these screens: the portal's own choice for whoever came from there. */
export function useSectionLanguage() {
  const dashboard = useAdminLanguage();
  const portal = useProfileLanguage();
  return usePortalManager() ? portal : dashboard;
}
