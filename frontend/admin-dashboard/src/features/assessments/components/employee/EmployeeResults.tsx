// E6: my results and level progress. Scores 0–10, section scores, pass or
// not yet, and feedback. Correct answers are never shown.
import { resultVerdict, scoreText, shortDate } from "../../model/employeeAssessments";
import { errorText, useEmployeeResults } from "../../queries/employee";
import { Card, Chip, Empty, Failed, Pending, ScoreBar } from "./EmployeeParts";

export function EmployeeResults({ token }: { token: string }) {
  const results = useEmployeeResults(token);

  if (results.isPending)
    return (
      <Card title="Results">
        <Pending label="Loading your results…" />
      </Card>
    );
  if (results.isError)
    return (
      <Card title="Results">
        <Failed message={errorText(results.error)} onRetry={() => void results.refetch()} />
      </Card>
    );

  const { progress, results: rows } = results.data;

  return (
    <>
      {progress.length > 0 && (
        <Card title="Level progress" labelledBy="ea-progress-title">
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            {progress.map((row) => {
              const top = Math.max(6, row.next_level ?? 0, ...row.passed_levels);
              const passed = new Set(row.passed_levels);
              return (
                <li
                  key={row.subject_id ?? row.subject}
                  // Hairlines on the cells themselves, so a short last row
                  // leaves no filled gap beside it.
                  className="border-b border-ew-line px-3.5 py-3 sm:border-r"
                >
                  <p className="text-[12.5px] font-semibold text-ew-ink">{row.subject}</p>
                  <ol className="ea-pips" aria-label={`${row.subject}: levels passed`}>
                    {Array.from({ length: top }, (_, index) => index + 1).map((level) => (
                      <li
                        key={level}
                        data-passed={passed.has(level) || undefined}
                        data-next={row.next_level === level || undefined}
                      >
                        <span className="sr-only">
                          Level {level}
                          {passed.has(level) ? " passed" : row.next_level === level ? " next" : ""}
                        </span>
                        <span aria-hidden="true">{level}</span>
                      </li>
                    ))}
                  </ol>
                  <p className="mt-1.5 text-[11.5px] text-ew-muted">
                    {row.next_level
                      ? `Next: level ${row.next_level}`
                      : row.passed_levels.length
                        ? "All available levels passed"
                        : "No levels passed yet"}
                  </p>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card
        title="My results"
        labelledBy="ea-results-title"
        description="Scores are out of 10. You see your score, section scores and feedback, never the answer key."
      >
        {rows.length === 0 ? (
          <Empty title="No results yet">Results appear here when they are released.</Empty>
        ) : (
          <ul className="divide-y divide-ew-line">
            {rows.map((row) => {
              const verdict = resultVerdict(row);
              const score = scoreText(row.score_total);
              return (
                <li key={row.attempt_id} className="px-3.5 py-3.5">
                  <div className="flex flex-wrap items-start gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-ew-ink">
                        {row.exam.title}
                        {row.exam.level ? (
                          <span className="font-normal text-ew-muted"> level {row.exam.level}</span>
                        ) : null}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-ew-muted">
                        {row.state === "awaiting_marking"
                          ? `Submitted ${shortDate(row.submitted_at)}, being marked`
                          : row.state === "held_for_review"
                            ? `Submitted ${shortDate(row.submitted_at)}, result waiting for HR review`
                            : `Released ${shortDate(row.released_at)}`}
                        {row.exam.level ? `. Pass mark ${row.pass_mark.toFixed(1)}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {score !== null && (
                        <div className="text-right">
                          <p className="k-mono text-[22px] leading-none font-semibold text-ew-plum">
                            {score}
                            <span className="text-[12px] text-ew-muted">/10</span>
                          </p>
                          <ScoreBar
                            score={row.score_total}
                            passMark={row.exam.level ? row.pass_mark : null}
                            label={`${score} out of 10`}
                          />
                        </div>
                      )}
                      <Chip tone={verdict.tone}>{verdict.label}</Chip>
                      {row.marked_by_ai ? <Chip>Marked by AI</Chip> : null}
                    </div>
                  </div>
                  {row.sections.length > 0 && (
                    <table className="ea-sections-table mt-3">
                      <caption className="sr-only">Section scores for {row.exam.title}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Section</th>
                          <th scope="col">Score</th>
                        </tr>
                      </thead>
                      <tbody>
                        {row.sections.map((section) => (
                          <tr key={section.name}>
                            <td>{section.name}</td>
                            <td className="k-mono">
                              {scoreText(section.score) ??
                                (section.state === "awaiting_marking"
                                  ? "Being marked"
                                  : "Not scored")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {row.feedback && (
                    <p className="mt-2.5 max-w-[72ch] whitespace-pre-wrap rounded-md bg-ew-bg-2 px-2.5 py-2 text-[12px] text-ew-ink-2">
                      {row.feedback}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
