/** Keep admin login returns within existing admin routes, never external or employee URLs. */
const adminRoots = new Set([
  "workspace",
  "hci",
  "dashboard",
  "attendance",
  "monitoring",
  "teams",
  "people",
  "employees",
  "archived-employees",
  "projects",
  "screenshots",
  "timesheets",
  "time-adjustments",
  "meetings",
  "breaks",
  "holiday-requests",
  "shift-reschedules",
  "payroll",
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

export function adminLoginDestination(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\s\\]/.test(value)
  ) {
    return "/workspace";
  }
  try {
    const url = new URL(value, "https://admin.invalid");
    const root = url.pathname.split("/")[1];
    if (url.origin !== "https://admin.invalid" || !adminRoots.has(root)) return "/workspace";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/workspace";
  }
}
