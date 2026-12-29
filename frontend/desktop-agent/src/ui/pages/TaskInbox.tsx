import { useEffect, useState } from "react";
import type {
  EmployeePortalSection,
  TaskBoardPage,
} from "../../../electron/services/taskDeliveryTypes";

export function TaskInbox({
  identity,
  onOpen,
  onTrack,
  onAsk,
}: {
  identity: string;
  onOpen: (section: EmployeePortalSection, taskId?: string) => void;
  onTrack: (id: string) => void;
  /** With auction houses on: ask here, in the tracker, instead of in the portal. */
  onAsk?: () => void;
}) {
  const [view, setView] = useState<"tasks" | "auctions">("tasks");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<TaskBoardPage | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let active = false;
    setResult(null);
    setError("");
    async function load() {
      if (active || cancelled) return;
      active = true;
      try {
        const next = await window.khaliduo?.getTaskBoard(view, page);
        if (!cancelled && next) {
          setResult(next);
          setError("");
        }
      } catch {
        if (!cancelled)
          setError(
            "Could not load this task list. Check your connection and retry.",
          );
      } finally {
        active = false;
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [identity, view, page, retry]);
  return (
    <section className="app-page pg-page task-inbox">
      <header className="pg-head pg-head-row">
        <div>
          <h1>Tasks</h1>
          <p>Your assignments, offers and delivery points.</p>
        </div>
        <div className="task-inbox-actions">
          <button className="pg-btn" onClick={() => (onAsk ? onAsk() : onOpen("request-task"))}>
            Request a task
          </button>
          <button className="pg-btn" onClick={() => onOpen("task-history")}>
            My task and point history
          </button>
        </div>
      </header>
      <div className="task-inbox-tabs" role="tablist" aria-label="Task views">
        <button
          role="tab"
          aria-selected={view === "tasks"}
          className={view === "tasks" ? "is-active" : ""}
          onClick={() => {
            setView("tasks");
            setPage(1);
          }}
        >
          My tasks
        </button>
        <button
          role="tab"
          aria-selected={view === "auctions"}
          className={view === "auctions" ? "is-active" : ""}
          onClick={() => {
            setView("auctions");
            setPage(1);
          }}
        >
          Available auctions
        </button>
      </div>
      {error ? (
        <p className="k-error" role="alert">
          {error} <button onClick={() => setRetry(retry + 1)}>Retry</button>
        </p>
      ) : !result ? (
        <p role="status">Loading tasks…</p>
      ) : (
        <>
          {!result.items.length && (
            <div className="task-inbox-empty">
              <p>
                {view === "tasks"
                  ? "No active assignments yet."
                  : "No auctions available to you."}
              </p>
              <button className="pg-btn" onClick={() => onOpen("tasks")}>
                Open employee workspace
              </button>
            </div>
          )}
          <div className="task-inbox-list">
            {result.items.map((task) => (
              <article key={task.task_id} className="task-inbox-row">
                <div className="task-inbox-main">
                  <h2>{task.name}</h2>
                  <p>
                    {view === "tasks"
                      ? task.stage?.replaceAll("_", " ")
                      : task.closed
                        ? "Closed · waiting for manager"
                        : "Open for offers"}
                    {task.deadline && ` · due ${task.deadline}`}
                    {task.closes_at &&
                      ` · closes ${new Date(task.closes_at).toLocaleString()}`}
                  </p>
                </div>
                <div className="task-inbox-points">
                  {view === "auctions" ? (
                    <>
                      <strong>{task.lowest_bid ?? "—"}</strong>
                      <span>lowest / {task.points} pts</span>
                    </>
                  ) : (
                    <>
                      <strong>{task.own_points ?? "—"}</strong>
                      <span>
                        {task.own_points == null
                          ? "points pending"
                          : "your points"}
                      </span>
                    </>
                  )}
                </div>
                <div className="task-inbox-actions">
                  {view === "tasks" && task.trackable && (
                    <button
                      className="pg-btn"
                      onClick={() => onTrack(task.task_id)}
                    >
                      Track
                    </button>
                  )}
                  <button
                    className="pg-btn pg-btn-primary"
                    onClick={() => onOpen(view, task.task_id)}
                  >
                    {view === "auctions" ? "View and offer" : "Open task"}
                  </button>
                </div>
              </article>
            ))}
          </div>
          <div className="task-inbox-pages">
            <button
              className="pg-btn"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>
            <span>
              Page {page} · {result.total} tasks
            </span>
            <button
              className="pg-btn"
              disabled={page * 25 >= result.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        </>
      )}
    </section>
  );
}
