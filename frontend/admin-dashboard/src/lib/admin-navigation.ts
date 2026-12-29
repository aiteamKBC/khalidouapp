/** Keep admin login returns within existing admin routes, never external or employee URLs. */
const adminRoots = new Set([
  "dashboard",
  "attendance",
  "monitoring",
  "teams",
  "people",
  "employees",
  "archived-employees",
  "projects",
  "auction-houses",
  "screenshots",
  "timesheets",
  "time-adjustments",
  "meetings",
  "breaks",
  "holiday-requests",
  "shift-reschedules",
  "payroll",
  "khaliduo-monitoring",
  "deductions",
  "devices",
  "reports",
  "settings",
  "audit-log",
  "notifications",
  "profile",
  "history",
  "live-activity",
]);

export function adminLoginDestination(value: unknown, canViewDashboard = true): string {
  const home = canViewDashboard ? "/dashboard" : "/profile";
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\s\\]/.test(value)
  ) {
    return home;
  }
  try {
    const url = new URL(value, "https://admin.invalid");
    const root = url.pathname.split("/")[1];
    if (url.origin !== "https://admin.invalid" || !adminRoots.has(root)) return home;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return home;
  }
}

/** Only explicit, active HR pages become login return parameters. */
export function adminLoginReturn(value: unknown): string | undefined {
  const destination = adminLoginDestination(value);
  return destination === value ? destination : undefined;
}
