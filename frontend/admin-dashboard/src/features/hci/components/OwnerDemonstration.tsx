import { Link } from "@tanstack/react-router";
import { useDemonstration, useWorkspaceActions } from "../queries/workspace";
import { asLoad } from "../queries/data";
import { useOperation } from "../queries/forms";
import { HciAsyncView } from "./parts";
import { Notice } from "./HostParts";
import { DimensionResults } from "./EmployeeDevelopment";

export function OwnerDemonstration({ id }: { id: string }) {
  const query = useDemonstration(id);
  const actions = useWorkspaceActions();
  const operation = useOperation();
  return (
    <section className="hc-surface" style={{ borderColor: "#9d145e" }}>
      <span className="hc-eyebrow">Owner testing area</span>
      <h2>Team Lead demonstration</h2>
      <p className="hc-quiet">
        Synthetic results on your linked profile only. Kept separate from employee evaluations,
        assignments and team reports.
      </p>
      <HciAsyncView result={asLoad(query)} subject="owner demonstration">
        {(data) =>
          data.available ? (
            <>
              <p>
                <strong>{data.label}</strong>
              </p>
              <p className="hc-quiet">{data.notice}</p>
              <details>
                <summary>View {data.assessments.length} simulated assessments</summary>
                <div className="hc-assessment-grid" style={{ marginTop: "1rem" }}>
                  {data.assessments.map((a) => (
                    <article className="hci-panel" key={a.version_id}>
                      <span className="hc-pill">Simulated · {a.source_state} source</span>
                      <h3>{a.title}</h3>
                      {a.objective_accuracy !== null ? (
                        <p>
                          <strong>{a.objective_accuracy}%</strong> · {a.objective_correct} of{" "}
                          {a.objective_total} objective answers
                        </p>
                      ) : (
                        <p>Source rating dimensions; no pass/fail score.</p>
                      )}
                      <details>
                        <summary>View simulated dimensions</summary>
                        <DimensionResults result={a.result} />
                      </details>
                      <Link
                        to="/hci/content/$versionId"
                        params={{ versionId: a.version_id }}
                        className="hc-text-action"
                      >
                        Preview original questions
                      </Link>
                    </article>
                  ))}
                </div>
              </details>
            </>
          ) : (
            <button
              className="hci-button"
              disabled={operation.busy}
              onClick={() => void operation.run(() => actions.prepareDemonstration(id))}
            >
              Prepare my isolated demonstration
            </button>
          )
        }
      </HciAsyncView>
      <Notice state={operation.state} />
    </section>
  );
}
