// Spec 021 part 3: everything recorded for one attempt, oldest first (activity,
// errors and problem reports). Opened from a Logs row or the answer sheet (HR).
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { adminAreaProps, pickAdminStrings, useAdminLanguage } from "../../../i18n/admin";
import { logsAr } from "../../../i18n/admin-logs-ar";
import { logsEn, type LogsStrings } from "../../../i18n/admin-logs-en";
import { tableAr } from "../../../i18n/admin-table-ar";
import { tableEn } from "../../../i18n/admin-table-en";
import { formatDayTime } from "../../../model/list-search";
import { timelineOrder, type TimelineItem } from "../../../model/logs";
import { errorMessage } from "../../../queries/admin-common";
import { useAttemptTimeline } from "../../../queries/admin-logs";
import { DetailList } from "./LogParts";

export function TimelineDialog({
  attemptId,
  name,
  close,
}: {
  attemptId: string;
  name: string | null;
  close: () => void;
}) {
  const { language } = useAdminLanguage();
  const t = pickAdminStrings(language, logsEn, logsAr);
  const tt = pickAdminStrings(language, tableEn, tableAr);
  const timeline = useAttemptTimeline(attemptId);
  const who = name ?? timeline.data?.person?.name ?? null;
  const items = timeline.data ? timelineOrder(timeline.data.items) : [];
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent className="asm-log-timeline" {...adminAreaProps(language)}>
        <DialogHeader>
          <DialogTitle>{who ? t.timeline.titleFor(who) : t.timeline.title}</DialogTitle>
          <DialogDescription>{t.timeline.description}</DialogDescription>
        </DialogHeader>
        <div className="asm-log-timeline-body" aria-busy={timeline.isPending || undefined}>
          {timeline.isPending ? (
            <p role="status" className="asm-log-quiet">
              {t.timeline.loading}
            </p>
          ) : timeline.isError ? (
            <div role="alert" className="asm-dt-error">
              <p className="font-medium">{t.timeline.failed}</p>
              <p className="asm-dt-error-detail">{errorMessage(timeline.error, "")}</p>
              <Button variant="outline" size="sm" onClick={() => void timeline.refetch()}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> {tt.tryAgain}
              </Button>
            </div>
          ) : items.length === 0 ? (
            <p className="asm-log-quiet">{t.timeline.empty}</p>
          ) : (
            <ol className="asm-log-steps">
              {items.map((item) => (
                <Step key={`${item.kind}-${item.id}`} t={t} item={item} />
              ))}
            </ol>
          )}
          {timeline.data?.truncated ? (
            <p className="asm-log-quiet">{t.timeline.truncated}</p>
          ) : null}
        </div>
        <DialogFooter>
          <Link
            to="/assessments/logs"
            search={{ attempt: attemptId }}
            className="asm-log-link"
            onClick={close}
          >
            {t.timeline.open}
          </Link>
          <Button variant="outline" onClick={close}>
            {t.timeline.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Step({ t, item }: { t: LogsStrings; item: TimelineItem }) {
  const label =
    item.kind === "report"
      ? (t.problems[item.problem_type] ?? item.problem_type)
      : (t.events[item.event_type] ?? item.event_type);
  const text = item.kind === "report" ? item.message : item.summary;
  return (
    <li className="asm-log-step" data-kind={item.kind}>
      <span className="asm-log-step-time">
        <bdi dir="ltr">{formatDayTime(item.at)}</bdi>
      </span>
      <div>
        <p className="asm-log-step-head">
          <span className="asm-log-event" data-kind={item.kind}>
            {t.timeline.kinds[item.kind]}
          </span>{" "}
          <strong>{label}</strong>
        </p>
        {text ? (
          <p className="asm-log-step-text" dir="auto">
            {text}
          </p>
        ) : null}
        {item.kind !== "report" ? (
          <details className="asm-log-errors">
            <summary>{t.row.detail}</summary>
            <DetailList t={t} details={item.details} />
          </details>
        ) : null}
      </div>
    </li>
  );
}
