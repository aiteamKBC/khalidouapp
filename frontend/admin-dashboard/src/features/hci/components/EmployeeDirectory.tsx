import type { ReactNode } from "react";
import {
  HciAsyncView,
  HciEmpty,
  HciPageHeader,
  HciPager,
  HciSearchField,
  HciSelectField,
  HciStatus,
} from "./parts";
import type {
  HciAsync,
  HciEmployeeRow,
  HciPaging,
  HciRowLinkSlot,
  HciSearchControl,
  HciSelectControl,
} from "./types";

export interface EmployeeDirectoryProps {
  /** The current page of existing employees. */
  result: HciAsync<{ rows: HciEmployeeRow[] }>;
  paging: HciPaging;
  search: HciSearchControl;
  /** Department filter; an empty value means all departments. */
  departmentFilter: HciSelectControl;
  departmentFilterField?: ReactNode;
  /** Host link to one employee's HCI profile. The only link in a row. */
  employeeLink: HciRowLinkSlot<HciEmployeeRow>;
  /** Shown in the empty state when a search or filter is active. */
  onClearFilters?: () => void;
}

export function EmployeeField({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value ? <bdi>{value}</bdi> : <span className="hci-unset">Not set</span>}</dd>
    </div>
  );
}

export function EmployeeDirectory({
  result,
  paging,
  search,
  departmentFilter,
  departmentFilterField,
  employeeLink,
  onClearFilters,
}: EmployeeDirectoryProps) {
  const filtered = search.value.trim() !== "" || departmentFilter.value !== "";
  return (
    <>
      <HciPageHeader
        title="Employees"
        lead="Existing employees from HR Manager. Open a profile to confirm its assessment setup."
      />
      <div className="hci-toolbar" role="search" aria-label="Find employees">
        <HciSearchField id="hci-employee-search" label="Search by name or code" control={search} />
        {departmentFilterField ?? (
          <HciSelectField
            id="hci-employee-department"
            label="Department"
            control={departmentFilter}
            emptyLabel="All departments"
          />
        )}
      </div>
      <div className="hci-results">
        <HciAsyncView result={result} subject="employees">
          {({ rows }) =>
            rows.length === 0 ? (
              <HciEmpty
                title={filtered ? "No employees match your search" : "No employees to show"}
              >
                {filtered && onClearFilters ? (
                  <button type="button" className="hci-button" onClick={onClearFilters}>
                    Clear search and filter
                  </button>
                ) : null}
              </HciEmpty>
            ) : (
              <ul className="hci-rows" aria-label="Employees">
                {rows.map((row) => (
                  <li key={row.id} className="hci-row">
                    <div className="hci-row-main">
                      {employeeLink(row, {
                        className: "hci-row-link",
                        children: <bdi>{row.name}</bdi>,
                      })}
                      <HciStatus tone={row.statusTone ?? "neutral"}>{row.status}</HciStatus>
                    </div>
                    <dl className="hci-fields">
                      <EmployeeField label="Employee code" value={row.employeeCode} />
                      <EmployeeField label="Job title" value={row.jobTitle} />
                      <EmployeeField label="Department" value={row.departmentName} />
                    </dl>
                  </li>
                ))}
              </ul>
            )
          }
        </HciAsyncView>
      </div>
      <HciPager paging={paging} label="Employee pages" disabled={result.status !== "ready"} />
    </>
  );
}
