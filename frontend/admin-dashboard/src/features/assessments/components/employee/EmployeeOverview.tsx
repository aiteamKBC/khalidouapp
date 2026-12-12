// E1: what is open now, my latest requests, my latest results.
import {
  closesText,
  kindName,
  openNow,
  requestStatus,
  resultVerdict,
  scoreText,
  shortDate,
} from "../../model/employeeAssessments";
import {
  errorText,
  useEmployeeOpenOverview,
  useEmployeeRequests,
  useEmployeeResults,
} from "../../queries/employee";
import type { OpenTarget, Section } from "./EmployeeAssessments";
import { Card, Chip, Empty, Failed, Pending } from "./EmployeeParts";

type OverviewQuery = ReturnType<typeof useEmployeeOpenOverview>;

export function EmployeeOverview({
  token,
  overview,
  onOpen,
  onSection,
}: {
  token: string;
  overview: OverviewQuery;
  onOpen: (target: OpenTarget) => void;
  onSection: (section: Section) => void;
}) {
  const requests = useEmployeeRequests(token, 1);
  const results = useEmployeeResults(token);
  const now = Date.now();
  const items = openNow(overview.data, now);

  return (
    <>
      <Card
        title="Open now"
        labelledBy="ea-open-title"
        description="Questionnaires, check-ins and the staff survey you can answer here. Exams are taken on an exam device."
      >
        {overview.isPending ? (
          <Pending label="Loading what is open…" />
        ) : overview.isError ? (
          <Failed message={errorText(overview.error)} onRetry={() => void overview.refetch()} />
        ) : items.length === 0 ? (
          <Empty title="Nothing is open right now">
            The staff survey opens on the 10th and the check-in on the 20th of each month.
          </Empty>
        ) : (
          <ul className="divide-y divide-ew-line">
            {items.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-ew-ink">{item.title}</p>
                  <p className="mt-0.5 text-[11.5px] text-ew-muted">
                    {item.kind === "survey"
                      ? "Anonymous, no name or ID is stored"
                      : kindName(item.assessment)}
                    {", "}
                    {closesText(item.closes_at, now).toLowerCase()}
                  </p>
                </div>
                {item.kind === "assignment" && item.status === "in_progress" && (
                  <Chip tone="warn">Started</Chip>
                )}
                <button
                  type="button"
                  className="ea-button"
                  onClick={() =>
                    onOpen(
                      item.kind === "survey"
                        ? { kind: "survey" }
                        : {
                            kind: "assignment",
                            id: item.id,
                            assessment: item.assessment,
                            pause: item.pause,
                          },
                    )
                  }
                >
                  {item.kind === "assignment" && item.status === "in_progress"
                    ? "Continue"
                    : "Open"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card
          title="My exam requests"
          labelledBy="ea-latest-requests"
          action={
            <button
              type="button"
              className="ea-button-ghost"
              onClick={() => onSection("catalogue")}
            >
              Request an exam
            </button>
          }
        >
          {requests.isPending ? (
            <Pending label="Loading requests…" />
          ) : requests.isError ? (
            <Failed message={errorText(requests.error)} onRetry={() => void requests.refetch()} />
          ) : requests.data.rows.length === 0 ? (
            <Empty title="No requests yet">Choose an exam from the catalogue to request it.</Empty>
          ) : (
            <ul className="divide-y divide-ew-line">
              {requests.data.rows.slice(0, 3).map((row) => {
                const status = requestStatus(row.status);
                return (
                  <li key={row.id} className="flex items-center gap-3 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-semibold text-ew-ink">
                        {row.exam.title}
                        {row.exam.level ? ` level ${row.exam.level}` : ""}
                      </p>
                      <p className="text-[11px] text-ew-muted">
                        Requested {shortDate(row.created_at)}
                      </p>
                    </div>
                    <Chip tone={status.tone}>{status.label}</Chip>
                  </li>
                );
              })}
            </ul>
          )}
          {requests.data && requests.data.rows.length > 3 && (
            <button type="button" className="ea-more" onClick={() => onSection("requests")}>
              See all requests
            </button>
          )}
        </Card>

        <Card title="Latest results" labelledBy="ea-latest-results">
          {results.isPending ? (
            <Pending label="Loading results…" />
          ) : results.isError ? (
            <Failed message={errorText(results.error)} onRetry={() => void results.refetch()} />
          ) : results.data.results.length === 0 ? (
            <Empty title="No results yet">Results appear here once they are released.</Empty>
          ) : (
            <ul className="divide-y divide-ew-line">
              {results.data.results.slice(0, 3).map((row) => {
                const verdict = resultVerdict(row);
                const score = scoreText(row.score_total);
                return (
                  <li key={row.attempt_id} className="flex items-center gap-3 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-semibold text-ew-ink">
                        {row.exam.title}
                        {row.exam.level ? ` level ${row.exam.level}` : ""}
                      </p>
                      <p className="text-[11px] text-ew-muted">
                        {row.released_at ? shortDate(row.released_at) : "Not released yet"}
                      </p>
                    </div>
                    {score && (
                      <span className="k-mono text-[13px] font-semibold text-ew-plum">
                        {score}
                        <span className="text-ew-muted">/10</span>
                      </span>
                    )}
                    <Chip tone={verdict.tone}>{verdict.label}</Chip>
                  </li>
                );
              })}
            </ul>
          )}
          {results.data && results.data.results.length > 0 && (
            <button type="button" className="ea-more" onClick={() => onSection("results")}>
              See all results and progress
            </button>
          )}
        </Card>
      </div>
    </>
  );
}
