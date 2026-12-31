import { currentMonth } from "../model/plan";
import type { ReactNode } from "react";
import type { WorkHistory } from "../model/plan";
import "./execution.css";

export function MonthPicker({
  value,
  onChange,
  ar,
}: {
  value: string;
  onChange: (s: string) => void;
  ar: boolean;
}) {
  const max = currentMonth();
  return (
    <div className="brief-filter">
      <label>
        {ar ? "الشهر" : "Month"}{" "}
        <input
          type="month"
          max={max}
          value={value === "all" ? "" : value}
          onChange={(e) => {
            const pick = e.target.value;
            if (!pick || pick <= max) onChange(pick || "all");
          }}
        />
      </label>
      <button type="button" aria-pressed={value === max} onClick={() => onChange(max)}>
        {ar ? "هذا الشهر" : "This month"}
      </button>
      <button type="button" aria-pressed={value === "all"} onClick={() => onChange("all")}>
        {ar ? "كل الفترات" : "All time"}
      </button>
    </div>
  );
}

export function HistoryTable({
  data,
  offset,
  page,
  link,
  ar = false,
  heading,
}: {
  data: WorkHistory;
  offset: number;
  page: (n: number) => void;
  link: (id: string, title: string) => ReactNode;
  ar?: boolean;
  heading?: string;
}) {
  const summary = data.summary;
  const labels: Record<string, string> = ar
    ? {
        held: "مسندة",
        working: "جارية",
        review: "مراجعة",
        submitted: "تم التسليم",
        done: "مكتملة",
        returned: "للتعديل",
        failed: "غير مكتملة",
        archived: "مؤرشفة",
      }
    : {
        held: "Assigned",
        working: "In progress",
        review: "In review",
        submitted: "Submitted",
        done: "Completed",
        returned: "Changes requested",
        failed: "Failed",
        archived: "Archived",
      };
  return (
    <section className="task-journal">
      <h3>
        {heading ?? (ar ? "سجل المهام" : "Task history")} · {data.total}
      </h3>
      {summary && (
        <>
          <dl className="brief-metrics">
            <div>
              <dt>{ar ? "تمت" : "Completed"}</dt>
              <dd>{summary.completed}</dd>
            </div>
            <div>
              <dt>{ar ? "نقاط مكتسبة" : "Earned points"}</dt>
              <dd>{summary.earned}</dd>
            </div>
            <div>
              <dt>{ar ? "جودة التسليم" : "Delivery quality"}</dt>
              <dd>{summary.quality === null ? "—" : summary.quality + " / 5"}</dd>
              <small>
                {summary.rated} {ar ? "تقييم" : "rated"}
              </small>
            </div>
            <div>
              <dt>{ar ? "في الموعد" : "On time"}</dt>
              <dd>
                {summary.dated ? Math.round((summary.on_time * 100) / summary.dated) + "%" : "—"}
              </dd>
              <small>
                {summary.on_time} / {summary.dated} {ar ? "بموعد" : "dated"}
              </small>
            </div>
            <div>
              <dt>{ar ? "رجعت للتعديل" : "Reworked"}</dt>
              <dd>{summary.reworked}</dd>
              <small>
                {summary.changes} {ar ? "مرة" : "returns"}
              </small>
            </div>
          </dl>
          <small>
            {ar
              ? "المؤشرات للتسليمات المعتمدة فقط. الالتزام حسب أول تسليم. التقييم مشترك بين المشاركين."
              : "Approved work only. Timeliness uses first submission. A shared delivery has one rating."}
          </small>
          {summary.withheld && (
            <small>{ar ? "النقاط المحجوبة غير مشمولة." : "Sealed points excluded."}</small>
          )}
        </>
      )}
      <div className="journal-counts">
        {Object.entries(data.counts).map(([stage, count]) => (
          <span key={stage}>
            {labels[stage] ?? stage} <b>{count}</b>
          </span>
        ))}
        {data.late > 0 && (
          <span>
            {ar ? "متأخرة" : "Overdue"} <b>{data.late}</b>
          </span>
        )}
      </div>
      <small>
        {ar
          ? "التاريخ هو تاريخ الاعتماد أو التعثر، وللمفتوح تاريخ الإسناد. النقاط تضاف بعد الاعتماد فقط."
          : "Date shows approval, failure or, for open work, assignment. Only approved points count toward the balance."}
      </small>
      <div className="journal-table">
        <table>
          <thead>
            <tr>
              {(ar
                ? ["المهمة", "التاريخ", "الموعد", "الحالة", "الحجم", "النقاط", "الجودة"]
                : ["Task", "Date", "Due", "Stage", "Size", "Points", "Quality"]
              ).map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.items.map((row) => (
              <tr key={row.id}>
                <td>
                  <div dir="auto">{row.can_open ? link(row.task_id, row.title) : row.title}</div>
                  <small dir="auto">
                    {[row.team || row.house, row.lead, row.job].filter(Boolean).join(" · ")}
                  </small>
                </td>
                <td>
                  {new Date(row.date).toLocaleDateString(ar ? "ar-EG" : "en-GB", {
                    timeZone: "Africa/Cairo",
                  })}
                </td>
                <td>{row.deadline ?? "—"}</td>
                <td>
                  {labels[row.stage] ?? row.stage}
                  {row.on_time != null && (
                    <small>
                      {row.on_time ? (ar ? "في الموعد" : "On time") : ar ? "متأخر" : "Late"}
                    </small>
                  )}
                  {Boolean(row.changes) && (
                    <small>
                      {ar ? "طلبات تعديل" : "Returns"} · {row.changes}
                    </small>
                  )}
                </td>
                <td>{row.estimated_points ?? "—"}</td>
                <td>
                  {row.points ?? "—"}
                  {row.agreed_points != null && (
                    <small>
                      {ar ? "إجمالي الاتفاق" : "Total agreed"} · {row.agreed_points}
                    </small>
                  )}
                  {row.points !== null && row.stage !== "done" && (
                    <small>{ar ? "غير معتمدة" : "Unposted"}</small>
                  )}
                </td>
                <td>{row.quality_stars ? "★ " + row.quality_stars + "/5" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data.items.length && (
        <p>{ar ? "لا توجد مهام في هذه الفترة" : "No assignments in this selection."}</p>
      )}
      {(offset > 0 || data.next !== null) && (
        <div className="journal-counts">
          <button type="button" disabled={!offset} onClick={() => page(Math.max(0, offset - 25))}>
            {ar ? "السابق" : "Previous"}
          </button>
          <button type="button" disabled={data.next === null} onClick={() => page(data.next ?? 0)}>
            {ar ? "التالي" : "Next"}
          </button>
        </div>
      )}
    </section>
  );
}
