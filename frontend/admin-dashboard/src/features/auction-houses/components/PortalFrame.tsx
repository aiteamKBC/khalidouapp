import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useAppearance } from "@/components/employee-workspace/useAppearance";
import { BrandLogo } from "@/components/ui/brand-logo";
import { noticeOpens } from "../model/notices";
import { appearanceVariables } from "../../../../../shared/appearance-palettes";
import { usePortalManager } from "../api/portal-manager";
import { managerNotices } from "../api/houses";
import { usePortalPerson } from "../queries/portal";
import { NoticeBell, NoticePanel, useHouseNotices } from "../employee/Notices";
import { useText } from "../kit/i18n";
import {
  ArrowLeft,
  ChartBar,
  Landmark,
  SearchCheck,
  Send,
  Settings2,
  ShieldAlert,
  Trophy,
} from "../kit/icons";
import { Empty, Face } from "../kit/kit";
import { showsReviews, showsStrikes } from "../model/access";
import type { AdminStatus, HouseNotice } from "../model/types";

/** The employee's own colours, as they chose them in the portal. */
export function usePortalLook(token: string) {
  const { appearance } = useAppearance(token);
  return {
    dark: appearance.mode === "dark",
    style: appearanceVariables(appearance) as CSSProperties,
  };
}

/** Around the manager screens for a house manager without a dashboard account: no side menu, because there is
 *  nothing else in the dashboard for them, and one way back to their portal. */
export function PortalFrame({
  status,
  children,
}: {
  status: AdminStatus | undefined;
  children: ReactNode;
}) {
  const { t } = useText();
  const token = usePortalManager() ?? "";
  const me = usePortalPerson(token);
  const views = useRef<HTMLElement>(null);
  const loaded = Boolean(status);
  // On a phone the open view may stand past the edge of the row.
  useEffect(() => {
    views.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [loaded]);
  const waiting = status?.review_count ?? 0;
  return (
    <div className="slim">
      <header className="slim-top">
        <div className="brand">
          <BrandLogo className="slim-logo" alt="" />
          <span>Khaliduo</span>
        </div>
        <strong className="slim-title">{t("Manage houses", "إدارة الدور")}</strong>
        <span className="slim-who">
          {me.data && (
            <>
              <Face who={{ name: me.data.name, arms: null, avatar_url: null }} />
              <bdi>{me.data.name}</bdi>
            </>
          )}
          <Bell />
        </span>
        <Link to="/employee" className="btn btn-plain back">
          <ArrowLeft size={16} />
          <span>{t("Back to my portal", "العودة إلى بوابتي")}</span>
        </Link>
      </header>
      {status && (
        <nav ref={views} className="tabs slim-views" aria-label={t("Manage houses", "إدارة الدور")}>
          <Link to="/auction-houses" activeOptions={{ exact: true }}>
            <Landmark size={18} />
            {t("Houses", "الدور")}
          </Link>
          <Link to="/auction-houses/requests">
            <Send size={18} />
            {t("Requests", "الطلبات")}
            {status.request_count > 0 && (
              <span className="view-count num">{status.request_count}</span>
            )}
          </Link>
          {showsReviews(status) && (
            <Link to="/auction-houses/reviews">
              <SearchCheck size={18} />
              {t("Work to review", "أعمال للمراجعة")}
              {waiting > 0 && <span className="view-count num">{waiting}</span>}
            </Link>
          )}
          {showsStrikes(status) && (
            <Link to="/auction-houses/strikes">
              <ShieldAlert size={18} />
              {t("Strikes", "الإنذارات")}
            </Link>
          )}
          <Link to="/auction-houses/leaderboard">
            <Trophy size={18} />
            {t("Leaderboard", "لوحة الصدارة")}
          </Link>
          <Link to="/auction-houses/statistics">
            <ChartBar size={18} />
            {t("Statistics", "الإحصائيات")}
          </Link>
          <Link to="/auction-houses/settings">
            <Settings2 size={18} />
            {t("Settings", "الإعدادات")}
          </Link>
        </nav>
      )}
      {children}
    </div>
  );
}

/** News for a manager. Their portal's bell keeps the news of their own work. */
function Bell() {
  const navigate = useNavigate();
  const notices = useHouseNotices(managerNotices);
  const [open, setOpen] = useState(false);
  const show = (notice: HouseNotice) => {
    void notices.read({ notice_id: notice.id });
    if (notice.type === "house_work_request" || notice.type === "house_work_testing") {
      void navigate({
        to: "/auction-houses/requests",
        hash: notice.type === "house_work_request" ? "requests" : "submissions",
      });
      return;
    }
    const opens = noticeOpens(notice.type);
    if (opens === "strikes" || !notice.task_id)
      return void navigate({ to: "/auction-houses/strikes" });
    if (opens === "review")
      return void navigate({ to: "/auction-houses/reviews", search: { task: notice.task_id } });
    if (opens === "request")
      return void navigate({ to: "/auction-houses/requests", search: { task: notice.task_id } });
    void navigate({
      to: opens === "bids" ? "/auction-houses/task/$taskId/bids" : "/auction-houses/task/$taskId",
      params: { taskId: notice.task_id },
    });
  };
  return (
    <>
      <NoticeBell unread={notices.list?.unread_count ?? 0} onOpen={() => setOpen(true)} />
      {open && <NoticePanel notices={notices} onClose={() => setOpen(false)} onOpen={show} />}
    </>
  );
}

/** An address inside the section that is not theirs, without the dashboard's own way out. */
export function PortalMissing() {
  const { t } = useText();
  return (
    <div className="page">
      <Empty
        art="torn"
        title={t("This page is not available", "هذه الصفحة غير متاحة")}
        action={
          <Link to="/employee" className="btn btn-solid">
            {t("Back to my portal", "العودة إلى بوابتي")}
          </Link>
        }
      >
        {t(
          "You may no longer manage a house. An admin names the managers of each house.",
          "ربما لم تعد مديرًا لأي دار. يعيّن المسؤولون مديري كل دار.",
        )}
      </Empty>
    </div>
  );
}
