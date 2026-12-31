import type { ReactNode } from "react";
import type { WorkHistory } from "../model/plan";
import "./execution.css";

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
                ? ["المهمة", "التاريخ", "الموعد", "الحالة", "النقاط"]
                : ["Task", "Date", "Due", "Stage", "Points"]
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
                <td>{labels[row.stage] ?? row.stage}</td>
                <td>
                  {row.points ?? "—"}
                  {row.points !== null && row.stage !== "done" && (
                    <small>{ar ? "غير معتمدة" : "Unposted"}</small>
                  )}
                </td>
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
