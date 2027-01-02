import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, Inbox } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import { listNotifications, readAllNotifications, readNotification } from "@/api/notifications";
import { useAuth } from "@/lib/auth";
import { MetricTile } from "@/components/admin/MetricTile";
import { formatDateTime } from "@/lib/format";
import { noticeTarget, unreadNotices, type Notice } from "@/lib/notices";
import { useAdminLanguage } from "@/features/assessments/i18n/admin";
import { noticeWords } from "@/features/auction-houses/model/notices";

export const Route = createFileRoute("/_app/notifications")({ component: NotificationsPage });

function NotificationsPage() {
  const tx = useAdminText();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { scopedTeamIds } = useAuth();
  const { language } = useAdminLanguage();
  const scope = scopedTeamIds();
  const notifications = useQuery({
    queryKey: ["notifications", scope],
    queryFn: ({ signal }) => listNotifications(signal),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const readOne = useMutation({ mutationFn: readNotification, onSuccess: refresh });
  const readAll = useMutation({ mutationFn: readAllNotifications, onSuccess: refresh });
  const notices = notifications.data ?? [];
  const unread = unreadNotices(notices);

  const openNotice = (notice: Notice) => {
    if (!notice.readAt) readOne.mutate(notice.id);
    if (notice.type === "house_work_request" || notice.type === "house_work_testing") {
      void navigate({
        to: "/auction-houses/requests",
        hash: notice.type === "house_work_request" ? "requests" : "submissions",
      });
      return;
    }
    const target = noticeTarget(notice);
    if (!target) return;
    if (target.opens === "strikes") {
      void navigate({ to: "/auction-houses/strikes" });
    } else if (target.opens === "review" || target.opens === "request") {
      void navigate({
        to: target.opens === "review" ? "/auction-houses/reviews" : "/auction-houses/requests",
        search: { task: target.taskId },
      });
    } else {
      void navigate({
        to:
          target.opens === "bids"
            ? "/auction-houses/task/$taskId/bids"
            : "/auction-houses/task/$taskId",
        params: { taskId: target.taskId },
      });
    }
  };

  return (
    <div className="studio-page-medium space-y-6">
      <PageHeader
        title={tx("Notifications")}
        description={tx(
          "News from auction houses, employee profiles and job descriptions in one place.",
        )}
        actions={
          <Button variant="outline" disabled={!unread} onClick={() => readAll.mutate()}>
            <CheckCheck className="mr-2 h-4 w-4" /> {tx("Mark all read")}
          </Button>
        }
      />
      <div className="admin-metrics grid gap-3 sm:grid-cols-2">
        <MetricTile
          icon={Inbox}
          value={notices.length}
          label={tx("All notifications")}
          hint={tx("Your activity inbox")}
          tone="violet"
        />
        <MetricTile
          icon={Bell}
          value={unread}
          label={tx("Unread")}
          hint={tx("Waiting for your attention")}
          tone="pink"
        />
      </div>
      <div className="space-y-2">
        {notices.map((item) => {
          const words = noticeWords(item, language);
          return (
            <Card
              key={item.id}
              role="button"
              tabIndex={0}
              className={`group cursor-pointer overflow-hidden p-4 transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md ${item.readAt ? "opacity-70" : "border-[#e5185d]/30 bg-gradient-to-r from-[#fce3ec]/55 to-card dark:from-[#38142b]/55"}`}
              onClick={() => openNotice(item)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") openNotice(item);
              }}
            >
              <div className="flex gap-3">
                <div className="mt-0.5 h-fit rounded-xl bg-[#fce3ec] p-2.5 text-[#e5185d] transition-transform group-hover:scale-105 dark:bg-[#38142b] dark:text-[#f0538b]">
                  <Bell className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-medium" lang={words.lang} dir="auto">
                      {words.title}
                    </p>
                    <time className="shrink-0 text-xs text-muted-foreground">
                      {tx.time(formatDateTime(item.createdAt))}
                    </time>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground" lang={words.lang} dir="auto">
                    {words.message}
                  </p>
                </div>
              </div>
            </Card>
          );
        })}
        {!notifications.isLoading && !notices.length && (
          <Card className="p-10 text-center text-sm text-muted-foreground">
            {tx("No notifications yet.")}
          </Card>
        )}
      </div>
    </div>
  );
}
