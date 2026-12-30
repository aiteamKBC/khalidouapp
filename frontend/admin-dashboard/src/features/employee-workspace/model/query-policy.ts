export type WorkspaceTab =
  | "overview"
  /** Auction-house work (spec 023); offered only while the server has the feature on. */
  | "house-work"
  | "attendance"
  | "fingerprints"
  | "requests"
  | "screenshots"
  | "deductions"
  | "assessments"
  | "profile";
export type WorkspaceDrawer =
  "none" | "breakdown" | "manual" | "holiday" | "profile" | "request-detail";

/** The section a link opens. A link to a section that no longer exists, such as the old tasks, opens the overview. */
export function entryTab(view: string | null): WorkspaceTab {
  return view === "fingerprints" ||
    view === "screenshots" ||
    view === "assessments" ||
    view === "profile"
    ? view
    : "overview";
}

export function employeePlaceholderInScope<Data>(
  previous: Data | undefined,
  previousKey: readonly unknown[] | undefined,
  identity: string,
): Data | undefined {
  return identity !== "current-session" &&
    previousKey?.[0] === "employee-portal" &&
    previousKey[1] === identity
    ? previous
    : undefined;
}

export function employeeWorkspaceNeeds(input: {
  tab: WorkspaceTab;
  drawer: WorkspaceDrawer;
  trackerMode: boolean;
  trackerView: string;
}) {
  const overview = !input.trackerMode && input.tab === "overview";
  const requestsView = input.trackerMode
    ? input.trackerView === "requests"
    : input.tab === "requests";
  const requests = overview || requestsView || input.drawer === "request-detail";
  return {
    timeRequests: requests,
    leaveRequests: requests || input.drawer === "holiday",
  };
}
