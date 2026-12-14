// Exams ready to take: approved requests and exams HR assigned directly.
// "Take the exam" opens the exam page in this tab, already signed in with the
// portal session; only HR's code is still needed there.
import type { ExamRequest } from "../../model/contracts";
import { EXAM_TAKE_HREF, readyExamLine } from "../../model/employeeAssessments";
import { errorText, useEmployeeReadyExams } from "../../queries/employee";
import { Card, Failed, Pending } from "./EmployeeParts";

export function EmployeeReadyExams({
  token,
  hideWhenEmpty = false,
}: {
  token: string;
  hideWhenEmpty?: boolean;
}) {
  const ready = useEmployeeReadyExams(token);

  if (ready.isPending)
    return hideWhenEmpty ? null : (
      <Card title="Ready to take">
        <Pending label="Loading your approved exams…" />
      </Card>
    );
  if (ready.isError)
    return (
      <Card title="Ready to take">
        <Failed message={errorText(ready.error)} onRetry={() => void ready.refetch()} />
      </Card>
    );
  const rows: ExamRequest[] = ready.data;
  if (rows.length === 0) {
    if (hideWhenEmpty) return null;
    return (
      <Card
        title="Ready to take"
        description="Exams appear here once they are approved or HR assigns them to you."
      >
        <p className="px-3.5 py-3 text-[12px] text-ew-muted">Nothing is waiting for you.</p>
      </Card>
    );
  }

  return (
    <section className="k-card ea-ready" aria-labelledby="ea-ready-title">
      <div className="ea-ready-head">
        <div className="min-w-0 flex-1">
          <h2
            id="ea-ready-title"
            className="font-ew-heading text-[13.5px] font-semibold text-ew-plum"
          >
            Ready to take
          </h2>
          <p className="mt-0.5 max-w-[64ch] text-[11.5px] leading-snug text-ew-muted">
            {rows.length === 1
              ? "This exam is approved."
              : `These ${rows.length} exams are approved.`}{" "}
            Ask HR for your code, then press Take the exam. You are signed in for you; one code
            opens all of them.
          </p>
        </div>
        <a className="ea-button ea-take" href={EXAM_TAKE_HREF}>
          Take the exam
        </a>
      </div>
      <ul className="divide-y divide-ew-line border-t border-ew-line">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
            <span className="ea-ready-dot" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-[12.5px] font-semibold text-ew-ink">
              {row.exam.title}
            </p>
            <p className="text-[11.5px] text-ew-muted">{readyExamLine(row)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
