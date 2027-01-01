import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Bell, CheckCheck, Inbox, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { setTaskSession, taskSession } from "@/lib/workspace-session";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { type Viewer, useList } from "./client";
import { Proposals, Tests } from "./EmployeePanel";
import { Status } from "./Shared";
import "./dashboard.css";

type Tab = "requests" | "tests" | "updates";
type Summary = {
  name: string;
  roles: { name: string; house: string; propose: boolean; test: boolean; notices: boolean }[];
  requests: Record<string, number>;
  pending: number;
  updates: { title: string; state: string; at: string; section: Tab }[];
};
const labels: Record<string, string> = {
  new: "Request received",
  declined: "Request declined",
  published: "Task published",
  completed: "Task complete",
  waiting: "Ready for testing",
  passed: "Test passed",
  returned: "Changes requested",
};

export function TaskDashboard() {
  const [token, open] = useState("");
  useEffect(() => {
    const current = taskSession();
    if (!current) window.location.replace("/login");
    else open(current);
  }, []);
  return (
    <div className="ta-shell" lang="en" dir="ltr">
      {token ? (
        <Dashboard key={token} token={token} />
      ) : (
        <p role="status">Opening your workspace…</p>
      )}
    </div>
  );
}
function Dashboard({ token }: { token: string }) {
  const cache = useQueryClient();
  const [tab, change] = useState<Tab | null>(null);
  const scope = jwtSubjectScopeKey(token, "limited");
  function exit() {
    if (taskSession() !== token) return;
    setTaskSession();
    cache.removeQueries({ queryKey: ["work-flow", "task-admin", scope] });
    window.location.replace("/login");
  }
  const v: Viewer = { token, scope, limited: true, expire: exit };
  const summary = useList<Summary>(v, "summary");
  const data = summary.data;
  const requests = data?.roles.some((r) => r.propose);
  const tests = data?.roles.some((r) => r.test);
  const notices = data?.roles.some((r) => r.notices);
  const initialTab: Tab = tests && (data?.pending || !requests) ? "tests" : "requests";
  // Choose once. A new test must never unmount an in-progress request.
  useEffect(() => {
    if (data && tab === null) change(initialTab);
  }, [data, tab, initialTab]);
  const current = tab ?? initialTab;
  const fingerprint = data && JSON.stringify([data.pending, data.requests, data.updates]);
  const previous = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!fingerprint || previous.current === fingerprint) return;
    const changed = previous.current !== undefined;
    previous.current = fingerprint;
    if (changed) {
      void cache.invalidateQueries(
        {
          queryKey: ["work-flow", "task-admin", scope],
          predicate: ({ queryKey }) => /^(tests|requests)\?/.test(String(queryKey[3])),
          refetchType: "active",
        },
        { cancelRefetch: false },
      );
    }
  }, [fingerprint, scope, cache]);
  const total = Object.values(data?.requests ?? {}).reduce((n, x) => n + x, 0);
  const reload = () =>
    void cache.invalidateQueries({ queryKey: ["work-flow", "task-admin", scope] });
  return (
    <>
      <header>
        <div className="ta-bound">
          <div className="ta-logo">
            <img src="/khaliduo-icon.png" alt="" width={34} height={34} />
            Khaliduo <span>Task admin</span>
          </div>
          <button onClick={exit}>
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      </header>
      <main className="ta-bound">
        {summary.isError ? (
          <div role="alert">
            Unable to load your workspace. <button onClick={reload}>Try again</button>
          </div>
        ) : !data ? (
          <Status loading error={null} />
        ) : (
          <>
            <div className="ta-title">
              <div>
                <h1>Task dashboard</h1>
                <p>{data.name}</p>
              </div>
              <button onClick={reload} disabled={summary.isFetching}>
                <RefreshCw size={15} />
                Refresh
              </button>
            </div>
            <div className="ta-roles">
              <ShieldCheck aria-hidden size={17} />
              {data.roles.map((r, i) => (
                <span key={i}>
                  {r.house} · {r.name}
                </span>
              ))}
            </div>
            <nav aria-label="Your tasks">
              {requests && (
                <button aria-pressed={current === "requests"} onClick={() => change("requests")}>
                  <Inbox size={20} />
                  <span>
                    Work requests
                    <small>
                      {data.requests.new ?? 0} awaiting review · {total} total
                    </small>
                  </span>
                </button>
              )}
              {tests && (
                <button aria-pressed={current === "tests"} onClick={() => change("tests")}>
                  <CheckCheck size={20} />
                  <span>
                    My tests<small>{data.pending} awaiting your decision</small>
                  </span>
                </button>
              )}
              {notices && (
                <button aria-pressed={current === "updates"} onClick={() => change("updates")}>
                  <Bell size={19} />
                  <span>
                    Notifications<small>Recent activity</small>
                  </span>
                </button>
              )}
            </nav>
            <section className="ta-body work-flow" aria-label="Task details">
              {current === "requests" && requests && <Proposals v={v} />}
              {current === "tests" && tests && <Tests v={v} />}
              {current === "updates" && notices && (
                <>
                  <h3>Recent notifications</h3>
                  {data.updates.length === 0 && (
                    <p>Updates to your requests and assigned tests will appear here.</p>
                  )}
                  {data.updates.map((u, i) => (
                    <button key={i} className="ta-item" onClick={() => change(u.section)}>
                      <span>
                        <strong dir="auto">{u.title}</strong>
                        <small>
                          {labels[u.state] ?? u.state} ·{" "}
                          {new Date(u.at).toLocaleString("en-GB", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </small>
                      </span>
                      <ArrowRight size={16} />
                    </button>
                  ))}
                </>
              )}
            </section>
          </>
        )}
      </main>
    </>
  );
}
