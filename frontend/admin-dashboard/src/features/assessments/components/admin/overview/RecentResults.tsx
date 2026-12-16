// The last 10 released results in scope, newest first, each opening its answer sheet.
import { Link } from "@tanstack/react-router";
import { CheckCircle2, UserRound, XCircle } from "lucide-react";
import { Card } from "@/components/admin/card";
import { FitText } from "../table/FitText";
import type { OverviewStrings } from "../../../i18n/admin-overview-en";
import { formatInstant, formatNumber, type OverviewStats } from "../../../model/overview";

export function RecentResults({ t, rows }: { t: OverviewStrings; rows: OverviewStats["recent"] }) {
  return (
    <Card className="overflow-hidden p-0" role="region" aria-labelledby="asm-ov-recent">
      <div className="asm-ov-panel-head border-b border-border px-5 py-3">
        <h2 id="asm-ov-recent" className="asm-ov-panel-title">
          {t.recent.title}
        </h2>
      </div>
      {rows.length === 0 ? (
        <p className="asm-ov-panel-empty px-5">{t.recent.empty}</p>
      ) : (
        <div className="asm-ov-table-wrap">
          <table className="asm-ov-table asm-ov-recent">
            <thead>
              <tr>
                <th scope="col" className="asm-ov-flex" style={{ width: "40%" }}>
                  {t.recent.name}
                  <span className="asm-ov-minw" style={{ width: "12.75rem" }} aria-hidden="true" />
                </th>
                <th scope="col" className="asm-ov-flex" style={{ width: "60%" }}>
                  {t.recent.test}
                  <span className="asm-ov-minw" style={{ width: "11rem" }} aria-hidden="true" />
                </th>
                <th scope="col" data-num>
                  {t.recent.score}
                </th>
                <th scope="col">{t.recent.outcome}</th>
                <th scope="col" data-num>
                  {t.recent.released}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.attempt_id}>
                  <th scope="row" className="asm-ov-flex">
                    <FitText
                      text={row.name}
                      tooltip={
                        row.person_type === "candidate"
                          ? `${row.name} (${t.recent.candidate})`
                          : row.name
                      }
                      trigger={
                        <Link
                          to="/assessments/results/answers/$attemptId"
                          params={{ attemptId: row.attempt_id }}
                          className="asm-link asm-ov-person"
                          aria-label={t.recent.openAnswers(row.name)}
                        />
                      }
                      extra={
                        row.person_type === "candidate" ? (
                          <span className="asm-ov-tag">{t.recent.candidate}</span>
                        ) : undefined
                      }
                      compact={
                        row.person_type === "candidate" ? (
                          <span className="asm-ov-tag asm-ov-tag-icon" title={t.recent.candidate}>
                            <UserRound className="h-3 w-3" aria-hidden="true" />
                          </span>
                        ) : undefined
                      }
                    />
                  </th>
                  <td className="asm-ov-flex">
                    <FitText
                      text={row.title}
                      tooltip={`${row.title} (${row.code})`}
                      textClassName="asm-ov-muted"
                      extra={
                        <bdi dir="ltr" className="asm-ov-code">
                          {row.code}
                        </bdi>
                      }
                    />
                  </td>
                  <td data-num>
                    {row.score === null ? (
                      "—"
                    ) : (
                      // Keep "5 / 10" in reading order inside Arabic pages.
                      <bdi dir="ltr">{`${formatNumber(t.lang, row.score)} / 10`}</bdi>
                    )}
                  </td>
                  <td>
                    {row.passed === null ? (
                      "—"
                    ) : row.passed ? (
                      <span className="asm-ov-outcome" data-passed="true">
                        <CheckCircle2 aria-hidden="true" /> {t.recent.passed}
                      </span>
                    ) : (
                      <span className="asm-ov-outcome" data-passed="false">
                        <XCircle aria-hidden="true" /> {t.recent.notYet}
                      </span>
                    )}
                  </td>
                  <td data-num>{formatInstant(t.lang, row.released_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
