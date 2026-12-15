// The last 10 released results in scope, newest first, each opening its answer sheet.
import { Link } from "@tanstack/react-router";
import { CircleCheck, CircleDashed } from "lucide-react";
import { Card } from "@/components/admin/card";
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
                <th scope="col">{t.recent.name}</th>
                <th scope="col">{t.recent.test}</th>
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
                  <th scope="row">
                    <Link
                      to="/assessments/results/answers/$attemptId"
                      params={{ attemptId: row.attempt_id }}
                      className="asm-link asm-ov-person"
                      aria-label={t.recent.openAnswers(row.name)}
                    >
                      {row.name}
                    </Link>
                    {row.person_type === "candidate" ? (
                      <span className="asm-ov-tag">{t.recent.candidate}</span>
                    ) : null}
                  </th>
                  <td>
                    <span className="asm-ov-code">{row.code}</span>{" "}
                    <span className="asm-ov-muted">{row.title}</span>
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
                        <CircleCheck aria-hidden="true" /> {t.recent.passed}
                      </span>
                    ) : (
                      <span className="asm-ov-outcome" data-passed="false">
                        <CircleDashed aria-hidden="true" /> {t.recent.notYet}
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
