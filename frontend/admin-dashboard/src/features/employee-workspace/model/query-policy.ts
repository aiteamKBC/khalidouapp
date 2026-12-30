export type WorkspaceTab =
  | "overview"
  | "tasks"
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
  "none" | "breakdown" | "task" | "add-task" | "manual" | "holiday" | "profile" | "request-detail";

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
  const tasksView = input.trackerMode
    ? input.trackerView === "tracker" || input.trackerView === "tasks"
    : input.tab === "tasks";
  const requestsView = input.trackerMode
    ? input.trackerView === "requests"
    : input.tab === "requests";
  const requests = overview || requestsView || input.drawer === "request-detail";
  return {
    tasks: overview || tasksView || input.drawer === "task",
    projects: input.drawer === "add-task" || (input.trackerMode && input.trackerView === "tracker"),
    timeRequests: requests,
    leaveRequests: requests || input.drawer === "holiday",
    taskWorkspace: input.drawer === "task",
  };
}
