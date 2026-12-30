// The views of the tracker window and which of them the navigation lists.

export type ShellView =
  | "home"
  | "work"
  | "requests"
  | "meeting"
  | "assessments"
  | "profile"
  | "insights"
  | "settings";

type NavItem = { key: ShellView; label: string; icon: string; activeIcon: string };

const NAV: NavItem[] = [
  { key: "home", label: "Tracker", icon: "ri-timer-line", activeIcon: "ri-timer-flash-fill" },
  { key: "work", label: "Work", icon: "ri-auction-line", activeIcon: "ri-auction-fill" },
  { key: "requests", label: "Requests", icon: "ri-calendar-check-line", activeIcon: "ri-calendar-check-fill" },
  { key: "meeting", label: "Meeting", icon: "ri-video-chat-line", activeIcon: "ri-video-chat-fill" },
  { key: "assessments", label: "Assessments", icon: "ri-survey-line", activeIcon: "ri-survey-fill" },
  { key: "profile", label: "Profile", icon: "ri-user-3-line", activeIcon: "ri-user-3-fill" },
  { key: "insights", label: "Insights", icon: "ri-bar-chart-2-line", activeIcon: "ri-bar-chart-2-fill" },
  { key: "settings", label: "Settings", icon: "ri-settings-3-line", activeIcon: "ri-settings-3-fill" },
];

/** Work is listed only while auction houses are on. */
export const shellNav = (auctionHouses: boolean) => NAV.filter((item) => item.key !== "work" || auctionHouses);

/** Without auction houses there is nothing to work on by task: Work falls back to the tracker. */
export const viewWithoutHouses = (view: ShellView): ShellView => (view === "work" ? "home" : view);
