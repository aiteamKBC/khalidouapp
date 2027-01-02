import { useState } from "react";
import { type WorkRole, type Viewer, type Grant, useWrite } from "./client";
import { Status } from "./Shared";

export function applyRole(r: WorkRole): Omit<Grant, "name" | "employee_id"> {
  return {
    workspace_role_id: r.id,
    role: r.name,
    propose: r.propose,
    test: r.test,
    approve: false,
    triage: false,
    assign_self: false,
    approve_self: false,
  };
}

export function WorkspaceRoles({ v, roles }: { v: Viewer; roles: WorkRole[] }) {
  const [name, rename] = useState("");
  const [propose, toggleRequests] = useState(true);
  const [test, toggleTesting] = useState(true);
  const [notices, toggleNotices] = useState(true);
  const [feedback, say] = useState("");
  const write = useWrite(v);
  return (
    <details className="wf-roles">
      <summary>Task admin roles · {roles.length}</summary>
      <p>
        Create a reusable role, then select it for a person in a team below. They sign in under
        Admin with their employee credentials. The role opens only their task dashboard.
      </p>
      {roles.map((r) => (
        <article key={r.id}>
          <div className="wf-title">
            <strong>{r.name}</strong>
            <span>{r.assignments} assignments</span>
          </div>
          <div className="wf-actions">
            {[r.propose && "Requests", r.test && "Assigned tests", r.notices && "Notifications"]
              .filter(Boolean)
              .join(" · ")}
            {!r.assignments && (
              <button
                type="button"
                disabled={write.isPending}
                onClick={() => {
                  say("");
                  write.mutate(
                    { method: "DELETE", path: "roles/" + r.id, body: null },
                    { onSuccess: () => say("Unused role removed.") },
                  );
                }}
              >
                Remove unused role
              </button>
            )}
          </div>
        </article>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          say("");
          write.mutate(
            { path: "roles", body: { name: name.trim(), propose, test, notices } },
            {
              onSuccess: () => {
                rename("");
                say("Role saved. Choose a team and assign this role to a person.");
              },
            },
          );
        }}
      >
        <h3>New task admin role</h3>
        <label>
          Role name
          <input
            maxLength={70}
            placeholder="For example, Release reviewer"
            required
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
        </label>
        <label className="wf-toggle">
          <input
            type="checkbox"
            checked={propose}
            onChange={(e) => toggleRequests(e.target.checked)}
          />
          Create and follow own requests
        </label>
        <label className="wf-toggle">
          <input type="checkbox" checked={test} onChange={(e) => toggleTesting(e.target.checked)} />
          Test assigned work and return it or send it for final approval
        </label>
        <label className="wf-toggle">
          <input
            type="checkbox"
            checked={notices}
            onChange={(e) => toggleNotices(e.target.checked)}
          />
          Show notifications for these requests and tests
        </label>
        <p>
          No publishing, points approval, employee monitoring, payroll or system settings. To change
          a live role, create a replacement and reassign its holders.
        </p>
        <button
          type="submit"
          className="wf-primary"
          disabled={write.isPending || !name.trim() || !(test || propose)}
        >
          Create role
        </button>
        <Status error={write.error} />
        {feedback && <span role="status">{feedback}</span>}
      </form>
    </details>
  );
}
