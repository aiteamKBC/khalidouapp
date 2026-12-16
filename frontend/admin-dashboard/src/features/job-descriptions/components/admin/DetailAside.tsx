// Spec 022: the side column of one job description: the employee's open
// requests (kept beside the editor), "Signed on paper", the version history
// and the timeline (who did what and when).
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { DateInput } from "@/components/ui/date-input";
import { formatDayNumeric, formatDayTime } from "../../../assessments/model/list-search";
import type { JdAdminStrings } from "../../i18n/admin-en";
import type { JdDetail, JdEvent, JdRequest } from "../../model/types";
import { errorText, useJdActions } from "../../queries/admin";
import { StateChip } from "./JdShell";

export function RequestCards({ t, detail }: { t: JdAdminStrings; detail: JdDetail }) {
  const { requestDone } = useJdActions();
  if (detail.open_requests.length === 0) return null;
  return (
    <section className="jd-side-card jd-requests" aria-label={t.requests.besideEditor}>
      {detail.open_requests.map((request) => (
        <RequestCard
          key={request.id}
          t={t}
          request={request}
          busy={requestDone.isPending}
          onDone={() =>
            requestDone.mutate(
              { jd: detail.id, requestId: request.id },
              {
                onSuccess: () => toast.success(t.requests.done),
                onError: (error) => toast.error(errorText(error, t.requests.failed)),
              },
            )
          }
        />
      ))}
    </section>
  );
}

function RequestCard({
  t,
  request,
  busy,
  onDone,
}: {
  t: JdAdminStrings;
  request: JdRequest;
  busy: boolean;
  onDone: () => void;
}) {
  return (
    <article className="jd-request" data-kind={request.kind}>
      <h2 className="jd-side-h">
        {request.kind === "edit" ? t.requests.edit : t.requests.changes}
      </h2>
      <p className="jd-side-meta">
        {t.requests.asked(formatDayNumeric(request.created_at))}
        {request.section ? (
          <>
            <br />
            <span dir="auto">{t.requests.section(request.section)}</span>
          </>
        ) : null}
      </p>
      <blockquote className="jd-quote" dir="auto">
        {request.comment}
      </blockquote>
      <Button size="sm" variant="outline" disabled={busy} onClick={onDone}>
        {t.requests.markDone}
      </Button>
    </article>
  );
}

export function SignedOnPaper({ t, detail }: { t: JdAdminStrings; detail: JdDetail }) {
  const { signedOnPaper } = useJdActions();
  const [day, setDay] = useState(detail.signed_on_paper_on ?? "");
  const save = (value: string | null) =>
    signedOnPaper.mutate(
      { jd: detail.id, signedOn: value },
      {
        onSuccess: () => toast.success(t.signed.saved),
        onError: (error) => toast.error(errorText(error, t.signed.failed)),
      },
    );
  return (
    <section className="jd-side-card" aria-labelledby="jd-signed-h">
      <h2 id="jd-signed-h" className="jd-side-h">
        {t.signed.heading}
      </h2>
      <p className="jd-side-meta" role="status">
        {detail.signed_on_paper_on
          ? t.signed.recorded(formatDayNumeric(detail.signed_on_paper_on), detail.signed_marked_by)
          : t.signed.none}
      </p>
      <p className="jd-field-hint">{t.signed.hint}</p>
      <div className="jd-signed-row">
        <div className="jd-field">
          <label htmlFor="jd-signed-day" className="jd-field-label">
            {t.signed.date}
          </label>
          <DateInput
            id="jd-signed-day"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </div>
        <Button
          size="sm"
          disabled={!day || day === detail.signed_on_paper_on || signedOnPaper.isPending}
          onClick={() => save(day)}
        >
          {t.signed.save}
        </Button>
        {detail.signed_on_paper_on ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={signedOnPaper.isPending}
            onClick={() => {
              setDay("");
              save(null);
            }}
          >
            {t.signed.clear}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

export function VersionHistory({
  t,
  detail,
  shown,
  onShow,
}: {
  t: JdAdminStrings;
  detail: JdDetail;
  shown: string | null;
  onShow: (versionId: string) => void;
}) {
  return (
    <section className="jd-side-card" aria-labelledby="jd-history-h">
      <h2 id="jd-history-h" className="jd-side-h">
        {t.history.heading}
      </h2>
      <ol className="jd-history">
        {detail.versions.map((version) => {
          const current = version.id === shown;
          return (
            <li key={version.id} data-current={current || undefined}>
              <button
                type="button"
                className="jd-history-btn"
                aria-current={current ? "true" : undefined}
                title={t.history.show(version.number)}
                onClick={() => onShow(version.id)}
              >
                <span className="jd-history-top">
                  <strong>{t.history.version(version.number)}</strong>
                  <StateChip state={version.state} label={t.versionStates[version.state]} />
                </span>
                <span className="jd-side-meta">
                  {version.approved_at
                    ? t.history.approved(formatDayNumeric(version.approved_at))
                    : version.sent_at
                      ? t.history.sent(formatDayNumeric(version.sent_at))
                      : t.history.created(formatDayNumeric(version.created_at))}
                  {current ? `, ${t.history.viewing}` : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function eventComment(event: JdEvent, detail: JdDetail): string | null {
  if (typeof event.detail.comment === "string" && event.detail.comment) return event.detail.comment;
  if (event.event !== "changes_requested" && event.event !== "edit_requested") return null;
  return (
    detail.open_requests.find(
      (request) =>
        request.version_id === event.version_id &&
        (request.kind === "edit") === (event.event === "edit_requested"),
    )?.comment ?? null
  );
}

export function Timeline({ t, detail }: { t: JdAdminStrings; detail: JdDetail }) {
  const numberOf = (event: JdEvent) =>
    event.version_number ??
    detail.versions.find((version) => version.id === event.version_id)?.number ??
    null;
  return (
    <section className="jd-side-card" aria-labelledby="jd-timeline-h">
      <h2 id="jd-timeline-h" className="jd-side-h">
        {t.timeline.heading}
      </h2>
      {detail.events.length === 0 ? (
        <p className="jd-side-meta">{t.timeline.empty}</p>
      ) : (
        <ol className="jd-timeline">
          {detail.events.map((event) => {
            const number = numberOf(event);
            const comment = eventComment(event, detail);
            return (
              <li key={event.id} data-event={event.event}>
                <p className="jd-timeline-what">
                  {t.timeline.events[event.event] ?? t.timeline.other}
                  {number ? (
                    <span className="jd-side-meta">, {t.timeline.version(number)}</span>
                  ) : null}
                </p>
                <p className="jd-side-meta">
                  <bdi dir="ltr">{formatDayTime(event.created_at)}</bdi>{" "}
                  {event.actor_name ? t.timeline.by(event.actor_name) : t.timeline.system}
                </p>
                {comment ? (
                  <blockquote className="jd-quote" dir="auto">
                    <span className="sr-only">{t.timeline.comment}: </span>
                    {comment}
                  </blockquote>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
