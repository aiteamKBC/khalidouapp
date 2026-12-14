import { Link } from "@tanstack/react-router";
import type { UseQueryResult } from "@tanstack/react-query";
import { Card } from "@/components/admin/card";
import {
  canSeeMarking,
  has,
  requestStages,
  scopeLabel,
  visibleSections,
} from "../../model/admin-access";
import { PHASE_TEXT, participationText } from "../../model/admin-survey";
import { useAssessmentAccess } from "../../queries/access";
import {
  useActiveSessionCount,
  useExamCodesReadyCount,
  useMarkingCount,
  useRequestCount,
} from "../../queries/admin-exams";
import { useSurveyWindows } from "../../queries/admin-survey";
import { AssessmentsPage } from "./AdminParts";
import { formatDay } from "./admin-ui";

function QueueRow({
  to,
  search,
  count,
  title,
  detail,
}: {
  to: string;
  search?: Record<string, string>;
  count: UseQueryResult<number>;
  title: string;
  detail: string;
}) {
  const value = count.isPending ? "…" : count.isError ? "?" : String(count.data);
  return (
    <Link to={to} search={search} className="asm-queue-row">
      <span className="asm-queue-count" data-zero={count.data === 0} aria-hidden="true">
        {value}
      </span>
      <div>
        <h3>{title}</h3>
        <p>{count.isError ? "Couldn't load this count. Open the list to try again." : detail}</p>
      </div>
      <span className="sr-only">
        {count.isError ? "count unavailable" : count.isPending ? "loading" : `${count.data} items`}
      </span>
    </Link>
  );
}

export function OverviewPage() {
  const access = useAssessmentAccess().data;
  const stages = requestStages(access);
  const waitingStage = stages[0]?.stage ?? "leader";
  const isHr = Boolean(access?.is_hr);
  const requests = useRequestCount(waitingStage, stages.length > 0);
  const canReveal = has(access, "assessments.codes.reveal");
  const codes = useExamCodesReadyCount(canReveal);
  const openSessions = useActiveSessionCount(canReveal);
  const marking = useMarkingCount(canSeeMarking(access));
  const windows = useSurveyWindows(has(access, "assessments.schedule.manage"));
  const current =
    windows.data?.find((window) => window.status === "open") ??
    windows.data?.find((window) => window.status === "scheduled");
  const links = visibleSections(access).filter((section) => section.key !== "overview");

  return (
    <AssessmentsPage
      title="Assessments"
      description={`${scopeLabel(access)}. Exams, the test bank, results and development plans.`}
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden p-0">
          <div className="border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold">Waiting for you</h2>
          </div>
          <div className="asm-queue">
            {stages.length > 0 ? (
              <QueueRow
                to="/assessments/requests"
                count={requests}
                title={isHr ? "Exam requests for HR approval" : "Exam requests from your team"}
                detail={
                  isHr
                    ? "Approved by the team leader, or sent straight to HR."
                    : "Approve or decline before HR sees them."
                }
              />
            ) : null}
            {canReveal ? (
              <QueueRow
                to="/assessments/sessions"
                count={codes}
                title="Employees ready for an exam code"
                detail="Reveal one code per person; they open their exams at /exam in any browser."
              />
            ) : null}
            {canReveal ? (
              <QueueRow
                to="/assessments/sessions"
                count={openSessions}
                title="Open exam sessions"
                detail="People signed in at the exam link now."
              />
            ) : null}
            {canSeeMarking(access) ? (
              <QueueRow
                to="/assessments/marking"
                count={marking}
                title="Answers to mark"
                detail="Written answers that need a person's mark before the result is released."
              />
            ) : null}
          </div>
        </Card>

        <div className="grid content-start gap-4">
          {has(access, "assessments.schedule.manage") ? (
            <Card className="p-5">
              <h2 className="text-sm font-semibold">Staff survey</h2>
              {windows.isPending ? (
                <p className="mt-2 text-sm text-muted-foreground">Loading survey windows…</p>
              ) : windows.isError ? (
                <p className="mt-2 text-sm text-destructive">
                  Couldn't load survey windows.{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => void windows.refetch()}
                  >
                    Try again
                  </button>
                </p>
              ) : current ? (
                <div className="mt-2 text-sm">
                  <p>
                    <b>{PHASE_TEXT[current.status]}</b>: {formatDay(current.opens_at)} to{" "}
                    {formatDay(current.closes_at)}
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    {participationText(current.participation_count, current.eligible_count)},{" "}
                    {current.response_count}{" "}
                    {current.response_count === 1 ? "response" : "responses"}.
                  </p>
                  <Link to="/assessments/schedule" className="mt-2 inline-block text-sm underline">
                    Open the schedule
                  </Link>
                </div>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">
                  No survey window is scheduled. The survey opens on the 10th for 7 days once it is
                  switched on in the schedule.
                </p>
              )}
            </Card>
          ) : null}
          <Card className="p-5">
            <h2 className="text-sm font-semibold">Go to</h2>
            <ul className="mt-2 grid gap-1 text-sm">
              {links.map((section) => (
                <li key={section.key}>
                  <Link to={section.path} className="asm-link underline-offset-4 hover:underline">
                    {section.label}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </AssessmentsPage>
  );
}
