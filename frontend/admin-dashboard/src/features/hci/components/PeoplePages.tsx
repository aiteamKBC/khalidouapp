import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { WorkspaceDirectory } from "./WorkspacePages";
import { WorkspaceEmployeeProfile } from "./WorkspaceProfile";
import { Departments } from "./Departments";
import { HciAccess } from "./HciAccess";
import { DepartmentPicker } from "./DepartmentPicker";
import { AccessBoundary, Field, Notice, QueryRefreshNotice } from "./HostParts";
import { HciAsyncView, HciSearchField } from "./parts";
import {
  asLoad,
  asStableLoad,
  paging,
  useAccess,
  useDepartments,
  useHciActions,
} from "../queries/data";
import { useHciSession } from "../queries/HciSession";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { useAuth } from "@/lib/auth";
import { hasHci, type HciGrantRow } from "../model/contracts";

export function EmployeeDirectoryPage() {
  return <WorkspaceDirectory />;
}
export function EmployeeProfilePage({ employeeId }: { employeeId: string }) {
  return <WorkspaceEmployeeProfile id={employeeId} />;
}
export function DepartmentsPage() {
  return (
    <AccessBoundary capability="hci.departments.view">
      <DepartmentsBody />
    </AccessBoundary>
  );
}
function DepartmentsBody() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const query = useDepartments({ page, page_size: 25, search });
  const result = asLoad(query);
  return (
    <>
      {can("teams.view") && (
        <Link className="hci-button" to="/teams">
          Manage teams in HR Manager
        </Link>
      )}
      <HciSearchField
        id="hci-department-search"
        label="Search departments"
        control={{
          value: search,
          onChange: (value) => {
            setSearch(value);
            setPage(1);
          },
        }}
      />
      <Departments
        result={
          result.status === "ready"
            ? {
                status: "ready",
                data: {
                  rows: result.data.data.map((row) => ({
                    id: row.id,
                    name: row.name,
                    state: row.is_active ? "active" : "archived",
                  })),
                },
              }
            : result
        }
        paging={paging(query.data?.meta, page, setPage)}
      />
    </>
  );
}
export function HciAccessPage() {
  return (
    <AccessBoundary capability="hci.access.manage">
      <AccessBody />
    </AccessBoundary>
  );
}
function AccessBody() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<HciGrantRow | null>(null);
  const query = useAccess({ page, page_size: 25, search });
  const result = asLoad(query);
  const rows = result.status === "ready" ? result.data.data : [];
  return (
    <>
      <HciSearchField
        id="hci-access-search"
        label="Search administrators"
        control={{
          value: search,
          onChange: (value) => {
            setSearch(value);
            setPage(1);
          },
        }}
      />
      <HciAccess
        result={
          result.status === "ready"
            ? {
                status: "ready",
                data: {
                  rows: rows.map((row) => ({
                    id: row.id,
                    personName: row.name,
                    personDetail: `${row.role} · ${row.data_scope === "company" ? "Company scope" : "Assigned teams only"}`,
                    grants: row.is_owner
                      ? ["Owner: all HCI capabilities"]
                      : [...new Set([...row.defaults, ...Object.keys(row.grants)])]
                          .filter((key) => row.grants[key] ?? row.defaults.includes(key))
                          .map(
                            (key) =>
                              query.data?.meta.catalog.find((option) => option.key === key)
                                ?.label ?? key,
                          ),
                  })),
                },
              }
            : result
        }
        paging={paging(query.data?.meta, page, setPage)}
        rowActions={(row) => {
          const item = rows.find((value) => value.id === row.id);
          return item && !item.is_owner ? (
            <button type="button" className="hci-button" onClick={() => setSelected(item)}>
              Change access <span className="sr-only">for {row.personName}</span>
            </button>
          ) : (
            <span>Owner access is fixed.</span>
          );
        }}
        grantForm={
          selected ? (
            <AccessEditor
              key={`${selected.id}:${selected.revision}`}
              row={selected}
              catalog={query.data?.meta.catalog ?? []}
              onClose={() => setSelected(null)}
            />
          ) : undefined
        }
      />
    </>
  );
}
function AccessEditor({
  row,
  catalog,
  onClose,
}: {
  row: HciGrantRow;
  catalog: { key: string; label: string }[];
  onClose: () => void;
}) {
  const [grants, setGrants] = useState({ ...row.grants });
  const actions = useHciActions();
  const operation = useOperation();
  useUnsavedChanges(JSON.stringify(grants) !== JSON.stringify(row.grants));
  return (
    <form
      className="hci-form"
      onSubmit={(e) => {
        e.preventDefault();
        void operation.run(() => actions.saveAccess(row.id, grants, row.revision), onClose);
      }}
    >
      <p>
        HCI access for <bdi>{row.name}</bdi>. Existing HR permissions and data scope stay in effect.
      </p>
      <p className="hci-text">
        Manage requires View. Assessor access also requires Content view; assessor management
        requires Content manage.
      </p>
      {catalog.map((option) => (
        <label key={option.key} className="hci-field">
          <span>{option.label}</span>
          <select
            className="hci-input"
            disabled={operation.busy}
            value={grants[option.key] === undefined ? "default" : String(grants[option.key])}
            onChange={(e) =>
              setGrants((previous) => {
                const next = { ...previous };
                if (e.target.value === "default") delete next[option.key];
                else next[option.key] = e.target.value === "true";
                return next;
              })
            }
          >
            <option value="default">
              Default ({row.defaults.includes(option.key) ? "allowed" : "not allowed"})
            </option>
            <option value="true">Allow</option>
            <option value="false">Deny</option>
          </select>
        </label>
      ))}
      <div className="hci-row-actions">
        <button className="hci-button hci-button-primary" disabled={operation.busy} type="submit">
          Save access
        </button>
        <button className="hci-button" disabled={operation.busy} type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
      <Notice state={operation.state} onReload={onClose} />
    </form>
  );
}
