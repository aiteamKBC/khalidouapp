import { useState } from "react";
import { useReports, useReport, useGovernanceActions } from "../queries/governance";
import { useCampaigns } from "../queries/delivery";
import { asLoad, paging } from "../queries/data";
import { useHciSession } from "../queries/HciSession";
import { useOperation } from "../queries/forms";
import { hasHci } from "../model/contracts";
import type { ReportRelease, ReportCohort } from "../model/governance";
import { assessmentDate } from "../model/presentation";
import { AccessBoundary, Field, Notice, Panel } from "./HostParts";
import { HciAsyncView, HciHeading, HciPager } from "./parts";
export function ReportsPage() {
  return (
    <AccessBoundary capability="hci.analytics.view">
      <ReportsBody />
    </AccessBoundary>
  );
}
function ReportsBody() {
  const [page, setPage] = useState(1);
  const [id, setId] = useState("");
  const [compareId, setCompareId] = useState("");
  const reports = useReports(page);
  const report = useReport(id);
  const comparison = useReport(compareId);
  const { context } = useHciSession();
  return (
    <>
      <HciHeading>Reports & evidence</HciHeading>
      <p className="hci-text">
        Fixed reports from closed assessment windows. Small and complementary cells are protected;
        overlapping cohorts cannot be used to isolate fewer than seven people.
      </p>
      {hasHci(context.data, "hci.campaigns.manage", true) && (
        <details>
          <summary>Release a closed campaign report</summary>
          <ReleaseReport onCreated={setId} />
        </details>
      )}
      <HciAsyncView result={asLoad(reports)} subject="reports">
        {(value) => (
          <Panel title="Released reports">
            {!value.data.length && (
              <p>
                No reports have been released. A closed source collection and completed marking are
                required.
              </p>
            )}
            <ul className="hci-list">
              {value.data.map((row) => (
                <li key={row.id}>
                  <button className="hci-button" onClick={() => setId(row.id)}>
                    {row.title ? `${row.title} · ` : ""}
                    {row.instrument_code}
                  </button>
                  <p className="hci-helper">
                    {row.opens_at && row.closes_at
                      ? `${assessmentDate(row.opens_at)}–${assessmentDate(row.closes_at)}`
                      : `Released ${assessmentDate(row.released_at)}`}
                  </p>
                  {id && row.id !== id && (
                    <button className="hci-button" onClick={() => setCompareId(row.id)}>
                      Compare with selected report
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <HciPager paging={paging(value.meta, page, setPage)} label="Page navigation" />
          </Panel>
        )}
      </HciAsyncView>
      {id && (
        <HciAsyncView result={asLoad(report)} subject="selected report">
          {(value) => <ReportView report={value} />}
        </HciAsyncView>
      )}
      {compareId && (
        <>
          <button className="hci-button" onClick={() => setCompareId("")}>
            Close comparison
          </button>
          <HciAsyncView result={asLoad(comparison)} subject="comparison report">
            {(value) => (
              <>
                {report.data?.version_id !== value.version_id ? (
                  <p className="hci-alert">
                    These reports use different source versions. No change score is inferred;
                    reviewed form-equivalence evidence is required.
                  </p>
                ) : (
                  <p className="hci-helper">
                    Same source version. Compare each dimension and cohort separately; descriptive
                    differences do not establish causation or reliable individual change.
                  </p>
                )}
                <ReportView report={value} />
              </>
            )}
          </HciAsyncView>
        </>
      )}
    </>
  );
}
function ReleaseReport({ onCreated }: { onCreated: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const campaigns = useCampaigns(page);
  const actions = useGovernanceActions();
  const operation = useOperation();
  return (
    <Panel title="Freeze a descriptive report">
      <HciAsyncView result={asLoad(campaigns)} subject="closed campaigns">
        {(value) => (
          <>
            <form
              className="hci-form"
              onSubmit={(event) => {
                event.preventDefault();
                void operation.run(
                  () => actions.releaseReport(selected),
                  (row) => onCreated(row.id),
                );
              }}
            >
              <Field label="Closed campaign">
                <select
                  className="hci-input"
                  required
                  value={selected}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  <option value="">Choose a campaign</option>
                  {value.data
                    .filter(
                      (row) => row.status === "closed" || Date.parse(row.closes_at) <= Date.now(),
                    )
                    .map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.title} · {row.instrument_code}
                      </option>
                    ))}
                </select>
              </Field>
              <p className="hci-helper">
                A released report stays fixed. Confirm that human marking is complete; no raw
                employee responses or assessor keys are included.
              </p>
              <button className="hci-button" disabled={!selected || operation.busy}>
                Release report
              </button>
              <Notice state={operation.state} />
            </form>
            <HciPager paging={paging(value.meta, page, setPage)} label="Page navigation" />
          </>
        )}
      </HciAsyncView>
    </Panel>
  );
}
function ReportView({ report }: { report: ReportRelease }) {
  return (
    <Panel title={report.title}>
      <p>
        {assessmentDate(report.opens_at)}–{assessmentDate(report.closes_at)} ·{" "}
        {report.instrument_code}
      </p>
      <p>{report.interpretation}</p>
      <p className="hci-helper">{report.comparison_rule}</p>
      <p className="hci-helper">
        Organization summaries cover the assessed cohorts only and appear when every department and
        dimension can be safely released. Missing totals are not zero.
      </p>
      {report.organization && <ReportCohortView group={report.organization} />}
      {!report.groups.length && <p>No assigned cohort was available for this release.</p>}
      {report.groups.map((group) => (
        <ReportCohortView key={group.department_id} group={group} />
      ))}
    </Panel>
  );
}
function ReportCohortView({ group }: { group: ReportCohort }) {
  return (
    <section className="hci-panel" aria-label={group.department}>
      <h3>{group.department}</h3>
      {group.suppressed ? (
        <p>{group.reason}</p>
      ) : (
        <>
          <p>{group.cohort_n} assigned cohort members</p>
          <div className="hci-table-scroll">
            <table className="hci-table">
              <caption>Separate source dimensions</caption>
              <thead>
                <tr>
                  <th>Dimension</th>
                  <th>Valid results</th>
                  <th>Mean</th>
                  <th>Median</th>
                  <th>Standard deviation</th>
                  <th>Missing or unscored</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(group.dimensions ?? {}).map(([name, value]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    {value.suppressed ? (
                      <td colSpan={5}>{value.reason}</td>
                    ) : (
                      <>
                        <td>{value.valid_n}</td>
                        <td>{value.mean}</td>
                        <td>{value.median}</td>
                        <td>{value.standard_deviation}</td>
                        <td>{value.missing_or_unscored_n}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
