// E4: my exam requests with status and decline reason; cancel while pending.
import { useState } from "react";
import type { ExamRequest } from "../../model/contracts";
import {
  canCancel,
  requestErrorMessage,
  requestStatus,
  shortDate,
} from "../../model/employeeAssessments";
import {
  errorCode,
  errorText,
  useEmployeeRequestActions,
  useEmployeeRequests,
} from "../../queries/employee";
import { Card, Chip, Empty, Failed, Pending } from "./EmployeeParts";

export function EmployeeRequests({ token }: { token: string }) {
  const [page, setPage] = useState(1);
  const requests = useEmployeeRequests(token, page);
  const { cancel } = useEmployeeRequestActions(token);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);

  const doCancel = (row: ExamRequest) => {
    setError(null);
    cancel.mutate(
      { id: row.id, revision: row.revision },
      {
        onSuccess: () => setConfirming(null),
        onError: (failure) =>
          setError({
            id: row.id,
            message: requestErrorMessage(errorCode(failure)) || errorText(failure),
          }),
      },
    );
  };

  return (
    <Card
      title="My exam requests"
      labelledBy="ea-requests-title"
      description="Newest first. You can cancel a request until it is approved."
    >
      {requests.isPending ? (
        <Pending label="Loading requests…" />
      ) : requests.isError ? (
        <Failed message={errorText(requests.error)} onRetry={() => void requests.refetch()} />
      ) : requests.data.rows.length === 0 ? (
        <Empty title="No requests yet">Request an exam from the Exams section.</Empty>
      ) : (
        <>
          <ul className="divide-y divide-ew-line">
            {requests.data.rows.map((row) => {
              const status = requestStatus(row.status);
              return (
                <li key={row.id} className="px-3.5 py-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-ew-ink">
                        {row.exam.title}
                        {row.exam.level ? (
                          <span className="font-normal text-ew-muted"> level {row.exam.level}</span>
                        ) : null}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-ew-muted">
                        {row.origin === "hr_assign" ? "Assigned by HR" : "Requested"}{" "}
                        {shortDate(row.created_at)}
                        {status.hint ? `. ${status.hint}` : ""}
                      </p>
                      {row.status === "declined" && row.decline_reason && (
                        <p className="mt-1.5 rounded-md border border-ew-line bg-ew-bg-2 px-2.5 py-1.5 text-[12px] text-ew-ink-2">
                          <span className="font-semibold">Reason: </span>
                          {row.decline_reason}
                        </p>
                      )}
                      {row.note && (
                        <p className="mt-1 text-[11.5px] text-ew-muted">Your note: {row.note}</p>
                      )}
                    </div>
                    <Chip tone={status.tone}>{status.label}</Chip>
                  </div>
                  {canCancel(row.status) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {confirming === row.id ? (
                        <>
                          <span className="text-[12px] text-ew-ink-2">Cancel this request?</span>
                          <button
                            type="button"
                            className="ea-button-danger"
                            disabled={cancel.isPending}
                            onClick={() => doCancel(row)}
                          >
                            {cancel.isPending ? "Cancelling…" : "Yes, cancel it"}
                          </button>
                          <button
                            type="button"
                            className="ea-button-ghost"
                            onClick={() => setConfirming(null)}
                          >
                            Keep it
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="ea-button-ghost"
                          onClick={() => {
                            setError(null);
                            setConfirming(row.id);
                          }}
                        >
                          Cancel request
                        </button>
                      )}
                    </div>
                  )}
                  {error?.id === row.id && (
                    <p role="alert" className="mt-2 text-[12px] text-ew-bad">
                      {error.message}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {requests.data.pages > 1 && (
            <div className="flex items-center justify-between border-t border-ew-line px-3.5 py-2 text-[12px]">
              <button
                type="button"
                className="ea-button-ghost"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Newer
              </button>
              <span className="text-ew-muted">
                Page {page} of {requests.data.pages}
              </span>
              <button
                type="button"
                className="ea-button-ghost"
                disabled={page >= requests.data.pages}
                onClick={() => setPage(page + 1)}
              >
                Older
              </button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
