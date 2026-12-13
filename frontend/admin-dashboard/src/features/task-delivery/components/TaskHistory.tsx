import { useState } from "react";
import { useTaskHistory } from "../queries";

export default function TaskHistory({
  token,
  initiallyOpen = false,
  employeeId,
  identity,
}: {
  token?: string;
  initiallyOpen?: boolean;
  employeeId?: string;
  identity?: string;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [page, setPage] = useState(1);
  const { status, query } = useTaskHistory(token, page, open, employeeId, identity);
  if (!status.data?.enabled) return null;
  return (
    <section
      className={`my-4 space-y-3 rounded-lg border p-4 text-sm ${token ? "border-ew-line" : "border-border bg-card"}`}
      aria-label="Task and point history"
    >
      <button
        className={`font-semibold ${token ? "text-ew-plum" : "text-primary"}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {employeeId ? "Task and point history" : "My task and point history"}
      </button>
      {open && (
        <>
          {query.isPending ? (
            <p role="status">Loading history…</p>
          ) : query.isError ? (
            <p role="alert">
              History unavailable. <button onClick={() => void query.refetch()}>Retry</button>
            </p>
          ) : (
            <>
              <p>
                Approved achievement balance:{" "}
                <strong>
                  {query.data?.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })}{" "}
                  points
                </strong>
              </p>
              <p className="text-ew-muted">
                These are delivery rewards, separate from work-hour points. Compare quality,
                complexity and teamwork alongside the balance.
              </p>
              {!query.data?.items.length && <p>No tasks have been recorded yet.</p>}
              <div className="divide-y divide-ew-line">
                {query.data?.items.map((task) => (
                  <article key={task.task_id} className="space-y-1 py-3">
                    <p className="font-semibold">{task.name}</p>
                    <p>
                      {task.stage.replaceAll("_", " ")} ·{" "}
                      {task.points === null
                        ? "Points not set"
                        : `${task.points} shared points · your share ${task.share_percent ?? "—"}%`}
                    </p>
                    <p>
                      Earned: <strong>{task.earned_points}</strong>
                      {task.bonus_percent ? ` · bonus ${task.bonus_percent}%` : ""}
                    </p>
                    {task.entries.map((entry) => (
                      <p key={entry.id} className="text-ew-muted">
                        {entry.amount > 0 ? "+" : ""}
                        {entry.amount} · {entry.reason} ·{" "}
                        {new Date(entry.created_at).toLocaleDateString()}
                      </p>
                    ))}
                  </article>
                ))}
              </div>
              <div className="flex gap-4">
                <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <span>Page {page}</span>
                <button
                  disabled={page * 10 >= (query.data?.total ?? 0)}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
