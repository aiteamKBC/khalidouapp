// Spec 019 part A: the two-level Assessments navigation. Pure: six groups (spec
// 020 adds Employees between Results and Candidates) of
// the existing sections. Item visibility is exactly today's sectionVisible, so
// nobody gains or loses a page; a group shows when one of its items does.

import type { AssessmentAccess } from "./contracts";
import { sectionFor, sectionVisible, type AdminSectionKey } from "./admin-access.ts";

export type AdminGroupKey = "overview" | "exams" | "tests" | "results" | "employees" | "candidates";
/** Every section key, plus "grid": the team grid page split out of Results. */
export type AdminNavItemKey = AdminSectionKey | "grid";

export type AdminNavItem = {
  key: AdminNavItemKey;
  path: string;
  /** The section whose visibility rule applies (grid follows results). */
  section: AdminSectionKey;
};

export type AdminNavGroup = {
  key: AdminGroupKey;
  /** The group's own URL; only exams and tests are redirect-only URLs. */
  path: string;
  items: readonly AdminNavItem[];
};

export const TEAM_GRID_PATH = "/assessments/results/grid";

const item = (key: AdminSectionKey): AdminNavItem => ({
  key,
  path: sectionFor(key).path,
  section: key,
});

export const ADMIN_GROUPS: readonly AdminNavGroup[] = [
  { key: "overview", path: "/assessments", items: [item("overview")] },
  {
    key: "exams",
    path: "/assessments/exams",
    items: [item("requests"), item("sessions"), item("assignments"), item("schedule")],
  },
  {
    key: "tests",
    path: "/assessments/tests",
    items: [item("bank"), item("import"), item("settings")],
  },
  {
    key: "results",
    path: "/assessments/results",
    items: [
      item("results"),
      { key: "grid", path: TEAM_GRID_PATH, section: "results" },
      item("marking"),
      item("plans"),
      item("insights"),
      item("team_analysis"),
      item("logs"),
    ],
  },
  { key: "employees", path: "/assessments/employees", items: [item("employees")] },
  { key: "candidates", path: "/assessments/candidates", items: [item("candidates")] },
];

export const groupFor = (key: AdminGroupKey) => ADMIN_GROUPS.find((group) => group.key === key)!;

export const itemVisible = (access: AssessmentAccess | undefined, navItem: AdminNavItem) =>
  sectionVisible(access, sectionFor(navItem.section));

export const visibleItems = (access: AssessmentAccess | undefined, group: AdminNavGroup) =>
  group.items.filter((navItem) => itemVisible(access, navItem));

export const visibleGroups = (access: AssessmentAccess | undefined) =>
  ADMIN_GROUPS.filter((group) => visibleItems(access, group).length > 0);

export const firstVisibleItem = (group: AdminNavGroup, access: AssessmentAccess | undefined) =>
  visibleItems(access, group)[0];

const clean = (pathname: string) => pathname.replace(/\/+$/, "") || "/";
const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** The nav item a URL belongs to (longest matching path), or undefined. */
export function itemForPath(pathname: string): AdminNavItem | undefined {
  const path = clean(pathname);
  return ADMIN_GROUPS.flatMap((group) => group.items)
    .filter((navItem) =>
      navItem.key === "overview" ? path === navItem.path : under(path, navItem.path),
    )
    .sort((a, b) => b.path.length - a.path.length)[0];
}

/** The group a URL belongs to: by its item, the redirect-only group URLs, or a person's report. */
export function groupForPath(pathname: string): AdminNavGroup | undefined {
  const path = clean(pathname);
  const found = itemForPath(path);
  if (found) return ADMIN_GROUPS.find((group) => group.items.includes(found));
  if (under(path, "/assessments/exams")) return groupFor("exams");
  if (under(path, "/assessments/tests")) return groupFor("tests");
  // A person's assessment report is reached from results.
  if (under(path, "/assessments/people")) return groupFor("results");
  return undefined;
}

/**
 * Where /assessments/exams or /assessments/tests sends this admin: the group's
 * first visible item, or the overview when he may see none of them.
 */
export function groupRedirectTarget(
  key: AdminGroupKey,
  access: AssessmentAccess | undefined,
): string {
  return firstVisibleItem(groupFor(key), access)?.path ?? "/assessments";
}

/** Old links to the results grid tab (?view=grid or ?tab=grid) now open their own page. */
export function legacyResultsRedirect(search: Record<string, unknown>): string | null {
  return search.view === "grid" || search.tab === "grid" ? TEAM_GRID_PATH : null;
}

/** Badge counts: only a positive, loaded number is shown. */
export const badgeCount = (count: number | null | undefined) =>
  typeof count === "number" && count > 0 ? count : null;
