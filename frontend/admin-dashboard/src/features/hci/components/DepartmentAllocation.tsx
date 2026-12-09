import { useState, type ReactNode } from "react";
import { useDepartmentAudience, useWorkspaceActions } from "../queries/workspace";
import { useOperation } from "../queries/forms";
import { asLoad } from "../queries/data";
import { HciAsyncView } from "./parts";
import { DepartmentPicker } from "./DepartmentPicker";
import { Notice } from "./HostParts";

export function AssignmentAudience({
  id,
  individual,
  onClose,
}: {
  id: string;
  individual: ReactNode;
  onClose: () => void;
}) {
  const [mode, setMode] = useState("individual");
  return (
    <section className="hc-surface">
      <h2>Choose your audience</h2>
      <p className="hc-quiet">
        Send to selected people, or review an entire HR department. Existing results remain
        unchanged.
      </p>
      <div className="hc-profile-tabs">
        <button aria-pressed={mode === "individual"} onClick={() => setMode("individual")}>
          Selected employees
        </button>
        <button aria-pressed={mode === "department"} onClick={() => setMode("department")}>
          Whole department
        </button>
      </div>
      {mode === "individual" ? individual : <DepartmentBody key={id} id={id} onClose={onClose} />}
    </section>
  );
}
function DepartmentBody({ id, onClose }: { id: string; onClose: () => void }) {
  const [department, setDepartment] = useState({ id: "", name: "" });
  return (
    <>
      <DepartmentPicker
        value={department.id}
        name={department.name}
        emptyLabel="Choose an HR department"
        onChange={(id, name) => setDepartment({ id, name })}
      />
      {department.id && <DepartmentReview key={department.id} id={id} department={department.id} />}
      <button className="hci-button" onClick={onClose}>
        Close allocation
      </button>
    </>
  );
}
function DepartmentReview({ id, department }: { id: string; department: string }) {
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<{
    snapshot: string;
    excluded: string[];
    confirmed: boolean;
  } | null>(null);
  const query = useDepartmentAudience(id, department, page);
  const actions = useWorkspaceActions();
  const operation = useOperation();
  return (
    <HciAsyncView result={asLoad(query)} subject="department recipients">
      {(data) => {
        // Confirmation belongs to the exact roster/campaign that was reviewed.
        // Paging keeps it; a reconnect that discovers a changed roster cannot
        // silently approve new people or retain exclusions for departed people.
        const snapshot = `${data.campaign_revision}:${data.roster_fingerprint}`;
        const reviewed =
          selection?.snapshot === snapshot
            ? selection
            : { snapshot, excluded: [], confirmed: false };
        const { excluded, confirmed } = reviewed;
        return (
          <>
            <p>
              {data.total} active people in this department. Review recipients below; exclusions
              apply across all pages.
            </p>
            <div className="hci-panel">
              {data.people.map((p) => (
                <label className="hci-check" key={p.id}>
                  <input
                    type="checkbox"
                    checked={!excluded.includes(p.id)}
                    disabled={operation.busy}
                    onChange={(e) => {
                      setSelection({
                        snapshot,
                        confirmed: false,
                        excluded: e.target.checked
                          ? excluded.filter((x) => x !== p.id)
                          : [...excluded, p.id],
                      });
                    }}
                  />
                  {p.name} · {p.job_title || "Role not recorded"}
                </label>
              ))}
            </div>
            <div className="hc-toolbar">
              <button
                className="hci-button"
                disabled={page === 1 || operation.busy}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <span>
                Page {page} of {Math.max(1, data.total_pages)}
              </span>
              <button
                className="hci-button"
                disabled={page >= data.total_pages || operation.busy}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
            <label className="hci-check">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={operation.busy}
                onChange={(e) => setSelection({ ...reviewed, confirmed: e.target.checked })}
              />
              Assign this campaign to {data.total - excluded.length} selected recipients. No other
              employees receive it.
            </label>
            <Notice state={operation.state} />
            <button
              className="hci-button hc-primary"
              disabled={!confirmed || operation.busy || data.total <= excluded.length}
              onClick={() =>
                void operation.run(
                  () =>
                    actions.allocateDepartment(id, {
                      department_id: department,
                      expected_revision: data.campaign_revision,
                      roster_fingerprint: data.roster_fingerprint,
                      excluded_ids: excluded,
                    }),
                  () => {
                    setSelection(null);
                  },
                )
              }
            >
              Confirm department assignment
            </button>
            <p className="hc-quiet">
              The server checks the current roster and every employee's eligibility before saving
              the complete allocation.
            </p>
          </>
        );
      }}
    </HciAsyncView>
  );
}
