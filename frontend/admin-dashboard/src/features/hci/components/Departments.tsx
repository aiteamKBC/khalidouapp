import type { ReactNode } from "react";
import { Archive } from "lucide-react";
import { HciAsyncView, HciEmpty, HciPageHeader, HciPager, HciStatus } from "./parts";
import type { HciAsync, HciDepartmentRow, HciPaging } from "./types";

export interface DepartmentsProps {
  result: HciAsync<{ rows: HciDepartmentRow[] }>;
  paging: HciPaging;
  /** Host button that opens the create form. Leave out when not permitted. */
  createAction?: ReactNode;
  /** Host buttons for one row, such as Edit or Archive. Leave out when not permitted. */
  rowActions?: (row: HciDepartmentRow) => ReactNode;
  /** Host-rendered create or edit form, shown above the list while open. */
  form?: { title: string; content: ReactNode };
}

/** Read-only projection of the existing HR team hierarchy. */
export function Departments({ result, paging, createAction, rowActions, form }: DepartmentsProps) {
  return (
    <>
      <HciPageHeader
        title="Departments"
        lead="Existing teams from HR Manager. Names and membership are maintained in HR."
        action={createAction}
      />
      {form ? (
        <section className="hci-panel" aria-labelledby="hci-department-form">
          <h2 id="hci-department-form" className="hci-section-title">
            {form.title}
          </h2>
          {form.content}
        </section>
      ) : null}
      <div className="hci-results">
        <HciAsyncView result={result} subject="departments">
          {({ rows }) =>
            rows.length === 0 ? (
              <HciEmpty title="No departments yet" />
            ) : (
              <ul className="hci-rows" aria-label="Departments">
                {rows.map((row) => (
                  <li key={row.id} className="hci-row hci-row-compact">
                    <div className="hci-row-main">
                      <span className="hci-row-name">
                        <bdi>{row.name}</bdi>
                      </span>
                      {row.state === "active" ? (
                        <HciStatus tone="positive">Active</HciStatus>
                      ) : (
                        <HciStatus tone="muted" icon={Archive}>
                          Archived
                        </HciStatus>
                      )}
                    </div>
                    {rowActions ? <div className="hci-row-actions">{rowActions(row)}</div> : null}
                  </li>
                ))}
              </ul>
            )
          }
        </HciAsyncView>
      </div>
      <HciPager paging={paging} label="Department pages" disabled={result.status !== "ready"} />
    </>
  );
}
