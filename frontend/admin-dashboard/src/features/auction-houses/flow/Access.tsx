import "./dashboard.css";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { capturePeople } from "@/api/settings";
import { type Viewer, type Grant, type Policy, type House, useWrite, useList } from "./client";
import { Status } from "./Shared";
import { applyRole, WorkspaceRoles } from "./WorkspaceRoles";
import type { WorkRole } from "./client";

const labels = {
  propose: "Propose work outside membership",
  test: "Test assigned revisions",
  triage: "Publish requests and assign tests",
  approve: "Approve final points",
  assign_self: "Assign own work",
  approve_self: "Approve own points",
};
const capabilities = Object.keys(labels) as (keyof typeof labels)[];
const template = (role: string): Omit<Grant, "employee_id" | "name"> => ({
  role,
  workspace_role_id: null,
  propose: true,
  test: role === "Tester" || role === "Product owner",
  triage: role === "Manager",
  approve: role === "Approver",
  assign_self: false,
  approve_self: false,
});

function GrantEditor({
  v,
  roles,
  house,
  initial,
  saved,
  report,
}: {
  v: Viewer;
  roles: WorkRole[];
  house: string;
  initial: Policy;
  saved: boolean;
  report: (ok: boolean) => void;
}) {
  const [grants, change] = useState(initial.grants);
  const [restricted, restrict] = useState(initial.restricted);
  const [required, requireTest] = useState(initial.test_required);
  const [text, setText] = useState("");
  const [search, find] = useState("");
  const [role, choose] = useState("Tester");
  const write = useWrite(v, () => report(true));
  useEffect(() => {
    const handle = setTimeout(() => find(text.trim()), 250);
    return () => clearTimeout(handle);
  }, [text]);
  const people = useQuery({
    queryKey: ["work-assignees", v.scope, search],
    gcTime: 0,
    enabled: !!search,
    retry: false,
    queryFn: ({ signal }) => capturePeople(search, signal),
  });
  function save() {
    report(false);
    write.mutate({
      method: "PUT",
      path: "access/" + house,
      body: {
        version: initial.version,
        restricted,
        test_required: required,
        grants: grants.map(({ name: _, ...row }) => row),
      },
    });
  }
  return (
    <fieldset className="wf-editor" disabled={write.isPending} onChange={() => report(false)}>
      <h3>Review policy</h3>
      <label className="wf-toggle">
        <input type="checkbox" checked={restricted} onChange={(e) => restrict(e.target.checked)} />
        Limit final approval and request management to the selected managers
      </label>
      <p>
        {restricted
          ? "Applies to pending reviews too. Only selected approvers can post points."
          : "Standard manager permissions are active. Self approval stays off."}
      </p>
      <label className="wf-toggle">
        <input type="checkbox" checked={required} onChange={(e) => requireTest(e.target.checked)} />
        Require a test on each new delivery
      </label>
      <p>
        Tests expose only the assigned delivery, its brief and submitted files. Removing a tester
        revokes access immediately and leaves pending work for reassignment.
      </p>
      <div className="wf-two">
        <label>
          Starting permissions
          <select value={role} onChange={(e) => choose(e.target.value)}>
            {roles.map((r) => (
              <option key={r.id} value={"limited:" + r.id}>
                Task admin · {r.name}
              </option>
            ))}
            {["Tester", "Product owner", "Manager", "Approver", "Requestor"].map((r) => (
              <option key={r}>{r}</option>
            ))}
            {grants.map((g, i) => (
              <option key={g.employee_id} value={"copy:" + i}>
                Copy · {g.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Find an employee
          <input
            placeholder="Employee name or code"
            maxLength={100}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </div>
      {!!search && search === text.trim() && (
        <div className="wf-actions">
          <Status error={people.error} loading={people.isPending} />
          {people.data?.map((person) => (
            <button
              key={person.id}
              type="button"
              disabled={grants.some((g) => g.employee_id === person.id)}
              onClick={() => {
                const limited = roles.find((r) => role === "limited:" + r.id);
                if (role.startsWith("limited:") && !limited) return;
                const preset = limited
                  ? applyRole(limited)
                  : role.startsWith("copy:")
                    ? grants[Number(role.slice(5))]
                    : template(role);
                const next = {
                  ...(preset ?? template("Tester")),
                  name: person.name,
                  employee_id: person.id,
                };
                if (!initial.manager_ids.includes(person.id)) {
                  next.triage = next.approve = next.assign_self = next.approve_self = false;
                }
                change([...grants, next]);
                setText("");
              }}
            >
              + {person.name} · {person.code}
            </button>
          ))}
        </div>
      )}
      {grants.map((g, i) => {
        const manager = initial.manager_ids.includes(g.employee_id);
        const update = (patch: Partial<Grant>) =>
          change(grants.map((row, ix) => (ix === i ? { ...row, ...patch } : row)));
        return (
          <article key={g.employee_id}>
            <div className="wf-title">
              <strong>{g.name}</strong>
              <button
                type="button"
                onClick={() => {
                  change(grants.filter((x) => x !== g));
                  choose("Tester");
                }}
              >
                Remove access
              </button>
            </div>
            <label>
              Task admin access
              <select
                value={g.workspace_role_id ?? ""}
                onChange={(e) => {
                  const chosen = roles.find((r) => r.id === e.target.value);
                  if (chosen) update(applyRole(chosen));
                  else update({ workspace_role_id: null });
                }}
              >
                <option value="">No task admin login</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            {g.workspace_role_id && (
              <p>
                Limited login only. Removing this role keeps the employee permissions below. Choose
                Remove access to remove both.
              </p>
            )}
            <label>
              Role label
              <input
                disabled={!!g.workspace_role_id}
                value={g.role}
                maxLength={70}
                onChange={(e) => update({ role: e.target.value })}
              />
            </label>
            <div className="wf-two">
              {capabilities.map((cap) => (
                <label key={cap} className="wf-toggle">
                  <input
                    type="checkbox"
                    checked={g[cap]}
                    disabled={
                      !!g.workspace_role_id ||
                      (!manager && cap !== "propose" && cap !== "test") ||
                      (cap === "approve_self" && !g.approve)
                    }
                    onChange={(e) =>
                      update({
                        [cap]: e.target.checked,
                        ...(cap === "approve" && !e.target.checked ? { approve_self: false } : {}),
                      })
                    }
                  />
                  {labels[cap]}
                </label>
              ))}
            </div>
            {!manager && !g.workspace_role_id && (
              <p>Employee access only. Publishing and approval require an existing manager.</p>
            )}
          </article>
        );
      })}
      <p>
        Task admin roles have a separate dashboard. Manager privileges require an existing manager
        account.
      </p>
      <Status error={write.error} />
      {saved && <p role="status">Access saved</p>}
      <button className="wf-primary" type="button" onClick={save}>
        Save access for this house
      </button>
    </fieldset>
  );
}

export function Access({ v }: { v: Viewer }) {
  const [house, select] = useState("");
  const [saved, report] = useState(false);
  const houses = useList<House[]>(v, "houses");
  const roles = useList<WorkRole[]>(v, "roles");
  const policy = useList<Policy>(v, house ? "access/" + house : "");
  return (
    <>
      <Status error={roles.error} loading={roles.isPending} />
      {roles.data && <WorkspaceRoles v={v} roles={roles.data} />}
      <label>
        Auction house
        <select
          value={house}
          onChange={(e) => {
            report(false);
            select(e.target.value);
          }}
        >
          <option value="">Choose a house</option>
          {houses.data?.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </select>
      </label>
      <Status error={houses.error || policy.error} loading={!!house && policy.isPending} />
      {policy.data && roles.data && (
        <GrantEditor
          key={house + policy.data.version}
          v={v}
          house={house}
          roles={roles.data}
          initial={policy.data}
          saved={saved}
          report={report}
        />
      )}
    </>
  );
}
