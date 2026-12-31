import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ArrowUpRight } from "lucide-react";
import { useText } from "../kit/i18n";
import { useBrief } from "../queries/tasks";
import "./brief.css";

export function ManagerBrief({ visible }: { visible?: string[] }) {
  const { t } = useText();
  const [offset, page] = useState(0);
  const [expanded, expand] = useState(false);
  const { data, isError, refetch } = useBrief(offset);
  if (isError)
    return (
      <button className="btn btn-quiet" type="button" onClick={() => void refetch()}>
        {t("Reload team brief", "إعادة تحميل ملخص الفرق")}
      </button>
    );
  if (!data) return <p role="status">{t("Preparing your brief…", "جاري تحضير الملخص…")}</p>;
  const rows = data.houses
    .filter((h) => !visible || visible.includes(h.id))
    .sort((a, b) => b.late - a.late || b.review - a.review || b.open - a.open);
  if (!rows.length && !offset && !data.next) return null;
  const advice = {
    review: t("Check the review queue", "راجع التسليمات المعلقة"),
    criteria: t("Clarify acceptance criteria", "وضح شروط القبول"),
    plan: t("Plan the next tasks", "حدد المهام القادمة"),
  };
  const labels = [
    t("Overdue", "متأخرة"),
    t("For review", "للمراجعة"),
    t("In progress", "قيد التنفيذ"),
  ];
  const totals = rows.reduce(
    ([late, review, work], h) => [late + h.late, review + h.review, work + h.open],
    [0, 0, 0],
  );
  return (
    <details
      className="manager-brief"
      open={expanded}
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>
        <span>
          <strong>{t("Khaliduo briefing", "ملخص خاليدو")}</strong>
          <small>
            {t("Live workload & last week by team", "الشغل الحالي وتقرير الأسبوع الماضي لكل فريق")}
          </small>
          {(offset > 0 || data.next !== null) && (
            <small>{t("Totals for this page", "إجماليات هذه الصفحة")}</small>
          )}
        </span>
        {labels.map((label, i) => (
          <span key={label} data-late={!i && totals[i] > 0}>
            <b>{totals[i]}</b>
            {label}
          </span>
        ))}
        <ChevronDown size={18} aria-hidden />
      </summary>
      {expanded && (
        <div className="brief-body">
          <h3>
            {t("Last full week", "آخر أسبوع مكتمل")} ·{" "}
            <bdi>
              {data.start} — {data.through}
            </bdi>
          </h3>
          <p>
            {t(
              "Overdue is included in work in progress. Weekly figures count events, including resubmissions. Select a team to open its board.",
              "المتأخر ضمن قيد التنفيذ. أرقام الأسبوع تحسب مرات التسليم بما فيها إعادة التسليم. اضغط على الفريق لفتح لوحته.",
            )}
          </p>
          <div className="brief-scroll" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {[
                    t("Team / house", "الفريق أو الدار"),
                    ...labels,
                    t("Sent · week", "تسليمات الأسبوع"),
                    t("Approved", "اعتمادات"),
                    t("Returned", "تعديلات"),
                    t("AI suggestion", "اقتراح ذكي"),
                  ].map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((h) => (
                  <tr key={h.id}>
                    <th scope="row">
                      <Link to="/auction-houses/$houseId" params={{ houseId: h.id }}>
                        <bdi>{t(h.en, h.ar)}</bdi> <ArrowUpRight size={14} />
                      </Link>
                    </th>
                    <td data-late={h.late > 0}>{h.late}</td>
                    <td>{h.review}</td>
                    <td>{h.open}</td>
                    {h.week ? (
                      <>
                        <td>{h.week.submitted}</td>
                        <td>{h.week.approved}</td>
                        <td>{h.week.changes}</td>
                        <td>{h.week.advice ? advice[h.week.advice] : "—"}</td>
                      </>
                    ) : (
                      <td colSpan={4}>{t("Preparing weekly figures…", "جاري تحضير التقرير…")}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {offset > 0 && (
            <button type="button" className="btn btn-plain" onClick={() => page(offset - 50)}>
              {t("Back", "السابق")}
            </button>
          )}
          {data.next !== null && (
            <button type="button" className="btn btn-plain" onClick={() => page(data.next ?? 0)}>
              {t("Next", "التالي")}
            </button>
          )}
        </div>
      )}
    </details>
  );
}
