import { useAdminText } from "@/i18n/admin-text";
import { AdminLanguageButton } from "@/i18n/AdminLanguageButton";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Users,
  UsersRound,
  Camera,
  Clock,
  ClockPlus,
  Banknote,
  MonitorSmartphone,
  Fingerprint,
  BarChart3,
  Settings,
  ScrollText,
  LogOut,
  Bell,
  CircleUserRound,
  Coffee,
  Palmtree,
  CalendarCheck2,
  MonitorCheck,
  Video,
  CalendarClock,
  Archive,
  GraduationCap,
  Inbox,
  FileText,
  Gavel,
  ShieldAlert,
  ChartNoAxesColumn,
  Trophy,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { BrandLogo } from "@/components/ui/brand-logo";
import { ThemeToggle } from "@/components/ui/theme-toggle";

import { cn } from "@/lib/utils";
import type { Role } from "@/types";
import type { LucideIcon } from "lucide-react";
import { hasHrAuthority, permissions, type PermissionKey } from "@/lib/permissions";
import { showsAssessments, useAssessmentAccess } from "@/features/assessments/queries/access";
import {
  reviewsOnly,
  showsAuctionHouses,
  showsStrikes,
} from "@/features/auction-houses/model/access";
import { useAuctionStatus } from "@/features/auction-houses/queries/houses";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles?: Role[];
  permission?: PermissionKey;
  /** Visible only to the Super Admin, HR and General Admins (not team leaders). */
  superAdminOrHr?: boolean;
  /** Spec 013: visible when the feature is enabled and the admin is HR or a team leader. */
  assessments?: boolean;
  /** Spec 023: visible when the feature is on and this account is an admin or manages a house. */
  auctionHouses?: boolean;
  /** Spec 023: for an account that only accepts work. A manager reaches the same page from the houses. */
  auctionReviews?: boolean;
  /** Spec 023: strikes and bans, for whoever runs a house while the company uses them. */
  auctionStrikes?: boolean;
}

const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Monitor",
    items: [
      {
        to: "/dashboard",
        label: "Overview",
        icon: LayoutDashboard,
        permission: permissions.dashboardView,
      },
      {
        to: "/attendance",
        label: "Attendance",
        icon: CalendarCheck2,
        permission: permissions.timesheetsView,
      },
      {
        to: "/khaliduo-monitoring",
        label: "Attendance Overview",
        icon: CalendarClock,
        permission: permissions.payrollView,
      },
      {
        to: "/monitoring",
        label: "Employee monitoring",
        icon: MonitorCheck,
        permission: permissions.timesheetsView,
      },
      { to: "/teams", label: "Teams", icon: Users, permission: permissions.teamsView },
      { to: "/people", label: "People", icon: UsersRound, permission: permissions.peopleView },
      {
        // Spec 022: HR and general admin only (has_hr_authority on the server).
        to: "/people/job-descriptions",
        label: "Job descriptions",
        icon: FileText,
        permission: permissions.peopleView,
        superAdminOrHr: true,
      },
      {
        to: "/archived-employees",
        label: "Archived employees",
        icon: Archive,
        permission: permissions.peopleView,
        superAdminOrHr: true,
      },
      {
        // Spec 022: profile corrections and job description requests.
        to: "/people/queue",
        label: "Waiting from employees",
        icon: Inbox,
        permission: permissions.peopleView,
        superAdminOrHr: true,
      },
      { to: "/auction-houses", label: "Auction houses", icon: Gavel, auctionHouses: true },
      {
        to: "/auction-houses/leaderboard",
        label: "Leaderboard",
        icon: Trophy,
        auctionHouses: true,
      },
      {
        to: "/auction-houses/statistics",
        label: "Statistics",
        icon: ChartNoAxesColumn,
        auctionHouses: true,
      },
      { to: "/auction-houses/strikes", label: "Strikes", icon: ShieldAlert, auctionStrikes: true },
      { to: "/auction-houses/reviews", label: "Work to review", icon: Gavel, auctionReviews: true },
    ],
  },
  {
    label: "Tracking",
    items: [
      {
        to: "/screenshots",
        label: "Screenshot library",
        icon: Camera,
        permission: permissions.screenshotsView,
      },
      {
        to: "/timesheets",
        label: "Timesheets",
        icon: Clock,
        permission: permissions.timesheetsView,
      },
      {
        to: "/time-adjustments",
        label: "Time Requests",
        icon: ClockPlus,
        permission: permissions.timeRequestsView,
      },
      {
        to: "/meetings",
        label: "Meetings",
        icon: Video,
        // Meeting review is authorized to General Admin, HR, and team leaders
        // (a team leader is scoped to their own team's meetings server-side).
        roles: ["general_admin", "hr", "team_owner"],
      },
      {
        to: "/breaks",
        label: "Work schedules",
        icon: Coffee,
        permission: permissions.breaksView,
      },
      {
        to: "/holiday-requests",
        label: "Holiday Requests",
        icon: Palmtree,
        permission: permissions.leaveRequestsView,
      },
      {
        to: "/shift-reschedules",
        label: "Shift Reschedules",
        icon: CalendarClock,
        superAdminOrHr: true,
      },
      { to: "/reports", label: "Reports", icon: BarChart3, permission: permissions.reportsView },
    ],
  },
  {
    label: "Manage",
    items: [
      { to: "/payroll", label: "Payroll", icon: Banknote, permission: permissions.payrollView },
      { to: "/assessments", label: "Assessments", icon: GraduationCap, assessments: true },
      {
        to: "/deductions",
        label: "Deductions",
        icon: ScrollText,
        permission: permissions.payrollView,
        superAdminOrHr: true,
      },
      {
        to: "/devices",
        label: "Devices",
        icon: MonitorSmartphone,
        permission: permissions.devicesView,
      },
      {
        to: "/fingerprints",
        label: "Fingerprints",
        icon: Fingerprint,
        permission: permissions.devicesManage,
        superAdminOrHr: true,
      },
      {
        to: "/notifications",
        label: "Notifications",
        icon: Bell,
        permission: permissions.notificationsView,
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        to: "/settings/tracking",
        label: "Tracking Settings",
        icon: Settings,
        permission: permissions.settingsView,
      },
      { to: "/audit-log", label: "Audit Log", icon: ScrollText, permission: permissions.auditView },
      { to: "/profile", label: "My Profile", icon: CircleUserRound },
    ],
  },
];

export function AppSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const tx = useAdminText();
  const { user, logout, can } = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const assessmentAccess = useAssessmentAccess(Boolean(user));
  const assessmentsVisible = showsAssessments(assessmentAccess.data);
  const auctionStatus = useAuctionStatus(Boolean(user)).data;
  const auctionHousesVisible = showsAuctionHouses(auctionStatus);
  const auctionStrikesVisible = showsStrikes(auctionStatus);
  const auctionReviewsVisible = reviewsOnly(auctionStatus);
  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          (!item.roles || (user && item.roles.includes(user.role))) &&
          (!item.superAdminOrHr || hasHrAuthority(user)) &&
          (item.to !== "/fingerprints" ||
            (user?.dataScope === "company" && can(permissions.peopleView))) &&
          (!item.assessments || assessmentsVisible) &&
          (!item.auctionHouses || auctionHousesVisible) &&
          (!item.auctionStrikes || auctionStrikesVisible) &&
          (!item.auctionReviews || auctionReviewsVisible) &&
          (!item.permission || can(item.permission)),
      ),
    }))
    .filter((group) => group.items.length > 0);
  const roleLabel = user
    ? user.isSuperAdmin
      ? tx("Super admin")
      : user.role === "team_owner"
        ? tx("Team lead")
        : user.role === "hr"
          ? tx("HR")
          : tx("General admin") + (user.teamLeadTeamIds.length > 0 ? " / " + tx("Team lead") : "")
    : "";

  return (
    <aside className="flex h-full w-[260px] flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-2 px-3 pb-3 pt-5">
        <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-white p-0.5 shadow-lg">
          <BrandLogo className="h-full w-full" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-[15px] font-extrabold leading-tight text-white">
            Khaliduo
          </div>
          <div className="truncate text-[11px] font-semibold text-sidebar-foreground">
            Kent Consultancy
          </div>
        </div>
        {!onNavigate && (
          <div className="asm-lang ms-auto shrink-0">
            <AdminLanguageButton className="text-white" />
          </div>
        )}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
        {visibleGroups.map((group) => (
          <div key={group.label}>
            <p className="px-2 pb-1 pt-3.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-white/30">
              {tx.label(group.label)}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active =
                  pathname === item.to ||
                  (item.to !== "/dashboard" &&
                    pathname.startsWith(item.to) &&
                    // People stays unlit on its own sub-pages that have their own entry.
                    !(
                      item.to === "/people" &&
                      (pathname.startsWith("/people/job-descriptions") ||
                        pathname.startsWith("/people/queue"))
                    ) &&
                    // So does Auction houses on its own three.
                    !(
                      item.to === "/auction-houses" &&
                      /^\/auction-houses\/(leaderboard|statistics|strikes)/.test(pathname)
                    )) ||
                  (item.to === "/people" &&
                    (pathname.startsWith("/employees") || pathname.startsWith("/live-activity")));
                return (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      onClick={onNavigate}
                      className={cn(
                        "relative flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-[13px] font-semibold transition-colors",
                        active
                          ? "bg-[#4b1d52] text-white before:absolute before:inset-y-0 before:start-0 before:w-[3px] before:rounded-full before:bg-[#e5185d]"
                          : "text-sidebar-foreground hover:bg-white/[0.07] hover:text-white",
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{tx.label(item.label)}</span>
                      {item.auctionReviews && Boolean(auctionStatus?.review_count) && (
                        <span className="ms-auto rounded-md bg-[#c21c5f] px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
                          {auctionStatus?.review_count}
                          <span className="sr-only"> {tx("waiting")}</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-white/[0.08] p-3">
        <div className="mb-2 flex items-center justify-between rounded-[10px] bg-white/[0.04] px-2.5 py-2">
          <span className="text-[11px] font-semibold text-sidebar-foreground">
            {tx("Appearance")}
          </span>
          <ThemeToggle className="h-8 w-8 border-white/10 bg-white/[0.06] text-sidebar-foreground hover:bg-white/10" />
        </div>
        {user && (
          <div className="grid grid-cols-[34px_minmax(0,1fr)] items-center gap-2.5 rounded-[12px] bg-white/[0.035] p-2">
            <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#e5185d] to-violet-600 text-[11px] font-extrabold text-white">
              {user.name
                .split(" ")
                .map((word) => word[0])
                .slice(0, 2)
                .join("")
                .toUpperCase()}
            </span>
            <div className="min-w-0 flex-1 text-[10.5px] text-sidebar-foreground">
              <div className="truncate text-[12.5px] font-bold leading-tight text-white">
                {user.name}
              </div>
              <div className="truncate font-semibold">{roleLabel}</div>
            </div>
            <button
              onClick={() => logout()}
              className="col-span-2 flex h-9 w-full items-center justify-center gap-2 rounded-[10px] border border-white/10 bg-white/[0.05] text-[12px] font-bold text-sidebar-foreground transition hover:bg-white/[0.09] hover:text-white"
              aria-label={tx("Logout")}
            >
              <LogOut className="h-4 w-4" />
              {tx("Logout")}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
