import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { EmployeeDirectory } from "./EmployeeDirectory";
import { EmployeeHciProfile } from "./EmployeeHciProfile";
import { Departments } from "./Departments";
import { HciAccess } from "./HciAccess";
import { DepartmentPicker } from "./DepartmentPicker";
import { EmployeeDevelopment } from "./EmployeeDevelopment";
import { AccessBoundary, Field, Notice, QueryRefreshNotice } from "./HostParts";
import { HciAsyncView, HciSearchField } from "./parts";
import {
  asLoad,
  asStableLoad,
  paging,
  useAccess,
  useDepartments,
  useEmployees,
  useProfile,
  useHciActions,
} from "../queries/data";
import { useHciSession } from "../queries/HciSession";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { useAuth } from "@/lib/auth";
import {
  hasHci,
  type EmployeeProfile,
  type EmployeeRow,
  type HciGrantRow,
} from "../model/contracts";

function employeeRow(row: EmployeeRow) {
  return {
    id: row.id,
    name: row.name,
    employeeCode: row.employee_code,
    jobTitle: row.job_title,
    departmentName: row.department_name,
    status: row.status,
  };
}
export function EmployeeDirectoryPage() {
  return (
    <AccessBoundary capability="hci.profiles.view">
      <DirectoryBody />
    </AccessBoundary>
  );
}
function DirectoryBody() {
  const { context } = useHciSession();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [department, setDepartment] = useState({ id: "", name: "" });
  const query = useEmployees({
    search,
    page,
    page_size: 25,
    department_id: department.id && department.id !== "unassigned" ? department.id : undefined,
    unassigned: department.id === "unassigned" || undefined,
  });
  const result = asLoad(query);
  const changeDepartment = (id: string, name: string) => {
    setDepartment({ id, name });
    setPage(1);
  };
  return (
    <EmployeeDirectory
      result={
        result.status === "ready"
          ? { status: "ready", data: { rows: result.data.data.map(employeeRow) } }
          : result
      }
      search={{
        value: search,
        onChange: (value) => {
          setSearch(value);
          setPage(1);
        },
      }}
      paging={paging(query.data?.meta, page, setPage)}
      departmentFilter={{
        value: department.id,
        options: [{ value: "unassigned", label: "Without a department" }],
        onChange: (id) => changeDepartment(id, ""),
      }}
      departmentFilterField={
        hasHci(context.data, "hci.departments.view") ? (
          <DepartmentPicker
            value={department.id}
            name={department.name}
            onChange={changeDepartment}
            allowUnassigned
            emptyLabel="All departments"
          />
        ) : undefined
      }
      employeeLink={(row, props) => (
        <Link to="/hci/employees/$employeeId" params={{ employeeId: row.id }} {...props} />
      )}
      onClearFilters={() => {
        setSearch("");
        setDepartment({ id: "", name: "" });
        setPage(1);
      }}
    />
  );
}
export function EmployeeProfilePage({ employeeId }: { employeeId: string }) {
  return (
    <AccessBoundary capability="hci.profiles.view">
      <ProfileBody key={employeeId} id={employeeId} />
    </AccessBoundary>
  );
}
function ProfileBody({ id }: { id: string }) {
  const query = useProfile(id);
  return (
    <>
      <QueryRefreshNotice query={query} subject="employee profile" />
      <HciAsyncView result={asStableLoad(query)} subject="employee profile">
        {(profile) => (
          <ProfileForm
            key={profile.id}
            original={profile}
            reload={async () => {
              const latest = await query.refetch();
              return latest.isError ? undefined : latest.data;
            }}
          />
        )}
      </HciAsyncView>
    </>
  );
}
function ProfileForm({
  original,
}: {
  original: EmployeeProfile;
  reload: () => Promise<EmployeeProfile | undefined>;
}) {
  const { can } = useAuth();
  return (
    <EmployeeHciProfile
      backLink={(props) => <Link to="/hci/employees" {...props} />}
      result={{
        status: "ready",
        data: {
          employee: employeeRow(original),
          specialization: original.specialization,
          seniority: original.seniority,
          stack: original.stack,
        },
      }}
      sourceProfileLink={
        can("people.view") ? (
          <Link
            className="hci-button"
            to="/employees/$employeeId"
            params={{ employeeId: original.id }}
          >
            Open HR employee profile
          </Link>
        ) : undefined
      }
      assignmentContent={<EmployeeDevelopment employeeId={original.id} />}
    />
  );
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
