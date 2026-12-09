import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { EmployeeDirectory } from "./EmployeeDirectory";
import { EmployeeHciProfile } from "./EmployeeHciProfile";
import { Departments } from "./Departments";
import { HciAccess } from "./HciAccess";
import { DepartmentPicker } from "./DepartmentPicker";
import { EmployeeDevelopment } from "./EmployeeDevelopment";
import { useEligibility } from "../queries/delivery";
import { useCatalogOptions } from "../queries/governance";
import { AccessBoundary, Field, Notice, QueryRefreshNotice } from "./HostParts";
import { HciAsyncView, HciSearchField } from "./parts";
import {
  asLoad,
  asStableLoad,
  paging,
  useAccess,
  useDepartments,
  useEmployees,
  useHciActions,
  useProfile,
} from "../queries/data";
import { useHciSession } from "../queries/HciSession";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import {
  hasHci,
  seniorityOptions,
  specializationOptions,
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
  reload,
}: {
  original: EmployeeProfile;
  reload: () => Promise<EmployeeProfile | undefined>;
}) {
  const [base, setBase] = useState(original);
  const [department, setDepartment] = useState({
    id: original.department_id ?? "",
    name: original.department_name ?? "",
  });
  const [specialization, setSpecialization] = useState(original.specialization ?? "");
  const eligibility = useEligibility(department.id);
  const catalog = useCatalogOptions();
  const activeStacks =
    catalog.data?.configuration.specializations
      .find((row) => row.id === specialization)
      ?.stacks.filter((row) => row.active)
      .map((row) => row.id) ?? [];
  const tracks =
    catalog.data?.configuration.specializations.map((row) => ({
      value: row.id,
      label: row.label,
    })) ?? specializationOptions;
  const options =
    tracks.some((row) => row.value === specialization) || !specialization
      ? tracks
      : [...tracks, { value: specialization, label: `${specialization} (previous selection)` }];
  const [stack, setStack] = useState(original.stack ?? "");
  const [seniority, setSeniority] = useState(original.seniority ?? "");
  const { context } = useHciSession();
  const actions = useHciActions();
  const operation = useOperation();
  const canEdit =
    hasHci(context.data, "hci.profiles.manage") && !catalog.isPending && !catalog.isError;
  const dirty =
    department.id !== (base.department_id ?? "") ||
    specialization !== (base.specialization ?? "") ||
    seniority !== (base.seniority ?? "");
  const stackDirty = stack !== (base.stack ?? "");
  useUnsavedChanges(dirty || stackDirty);
  function load(profile: EmployeeProfile) {
    setBase(profile);
    setDepartment({ id: profile.department_id ?? "", name: profile.department_name ?? "" });
    setSpecialization(profile.specialization ?? "");
    setSeniority(profile.seniority ?? "");
    setStack(profile.stack ?? "");
  }
  const save = () =>
    void operation.run(
      () =>
        actions.saveProfile(base.id, {
          expected_revision: base.revision,
          department_id: department.id || null,
          specialization: specialization || null,
          seniority: seniority || null,
          stack: stack || null,
        }),
      load,
    );
  return (
    <EmployeeHciProfile
      backLink={(props) => <Link to="/hci/employees" {...props} />}
      result={{
        status: "ready",
        data: {
          employee: employeeRow(base),
          specialization: {
            value: specialization,
            options: options.filter(
              (option) =>
                eligibility.data?.specializations.includes(option.value) ||
                option.value === specialization,
            ),
          },
          seniority: { value: seniority, options: seniorityOptions },
        },
      }}
      canEdit={canEdit}
      dirty={dirty || stackDirty}
      onReset={() => {
        load(base);
        operation.reset();
      }}
      specializationDisabled={!department.id && !specialization}
      onSpecializationChange={(value) => {
        setSpecialization(value);
        setStack("");
      }}
      onSeniorityChange={setSeniority}
      onSave={save}
      assignmentContent={<EmployeeDevelopment employeeId={base.id} />}
      stackField={
        specialization ? (
          <Field label="Technology stack">
            <select
              className="hci-input"
              value={stack}
              disabled={!canEdit || operation.busy}
              onChange={(e) => setStack(e.target.value)}
            >
              <option value="">Not selected</option>
              {[
                ...new Set([
                  ...(eligibility.data?.stacks[specialization] ?? []).filter(
                    (value) => !catalog.data?.id || activeStacks.includes(value),
                  ),
                  ...(stack ? [stack] : []),
                ]),
              ].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </Field>
        ) : undefined
      }
      eligibilityNote={
        catalog.isError ? (
          <p role="alert">
            Could not check the active assessment catalog.{" "}
            <button type="button" className="hci-button" onClick={() => void catalog.refetch()}>
              Retry assessment catalog
            </button>
          </p>
        ) : department.id ? (
          <>
            <QueryRefreshNotice query={eligibility} subject="department eligibility" />
            {eligibility.isPending ? (
              <p>Checking department assessment tracks…</p>
            ) : eligibility.isError ? (
              <p role="alert">
                Could not check department tracks.{" "}
                <button
                  type="button"
                  className="hci-button"
                  onClick={() => void eligibility.refetch()}
                >
                  Retry eligibility
                </button>
              </p>
            ) : !eligibility.data?.technical_enabled ? (
              <p>
                No technical assessment track is approved for this department. General development
                assessments can still be allocated.
              </p>
            ) : null}
          </>
        ) : (
          <p>Choose a department before choosing a technical specialization.</p>
        )
      }
      saveState={
        operation.state.status === "conflict"
          ? {
              ...operation.state,
              status: "conflict",
              onReload: () =>
                void reload().then((profile) => {
                  if (profile) {
                    load(profile);
                    operation.reset();
                  }
                }),
            }
          : operation.state
      }
      departmentField={
        <DepartmentPicker
          value={department.id}
          name={department.name}
          activeOnly
          disabled={!canEdit || operation.busy}
          onChange={(id, name) => {
            setDepartment({ id, name });
            setSpecialization("");
            setStack("");
          }}
        />
      }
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
  const { context } = useHciSession();
  const actions = useHciActions();
  const operation = useOperation();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<{
    id?: string;
    name: string;
    revision: number;
    is_active: boolean;
    initialName: string;
    initialActive: boolean;
  } | null>(null);
  const query = useDepartments({ page, page_size: 25, search });
  const result = asLoad(query);
  const canEdit = hasHci(context.data, "hci.departments.manage", true);
  const dirty = Boolean(
    edit && (edit.name !== edit.initialName || edit.is_active !== edit.initialActive),
  );
  useUnsavedChanges(dirty);
  const rows = result.status === "ready" ? result.data.data : [];
  function open(row?: (typeof rows)[number]) {
    if (dirty && !window.confirm("Discard your unsaved department changes?")) return;
    operation.reset();
    setEdit(
      row
        ? { ...row, initialName: row.name, initialActive: row.is_active }
        : { name: "", revision: 0, is_active: true, initialName: "", initialActive: true },
    );
  }
  const form = edit
    ? {
        title: edit.id ? "Edit department" : "New department",
        content: (
          <form
            className="hci-form"
            onSubmit={(e) => {
              e.preventDefault();
              void operation.run(
                () =>
                  edit.id
                    ? actions.updateDepartment(edit.id, {
                        name: edit.name,
                        expected_revision: edit.revision,
                        is_active: edit.is_active,
                      })
                    : actions.createDepartment(edit.name),
                () => setEdit(null),
              );
            }}
          >
            <Field label="Department name">
              <input
                autoFocus
                className="hci-input"
                required
                maxLength={120}
                value={edit.name}
                disabled={operation.busy}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </Field>
            {edit.id ? (
              <label className="hci-check">
                <input
                  type="checkbox"
                  checked={edit.is_active}
                  disabled={operation.busy}
                  onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })}
                />
                <span>Active (archived departments remain on existing profiles)</span>
              </label>
            ) : null}
            <div className="hci-row-actions">
              <button
                className="hci-button hci-button-primary"
                disabled={operation.busy}
                type="submit"
              >
                Save department
              </button>
              <button
                className="hci-button"
                type="button"
                disabled={operation.busy}
                onClick={() => setEdit(null)}
              >
                Cancel
              </button>
            </div>
            <Notice
              state={operation.state}
              onReload={() => {
                setEdit(null);
                operation.reset();
                void query.refetch();
              }}
            />
          </form>
        ),
      }
    : undefined;
  return (
    <>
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
                  rows: rows.map((row) => ({
                    id: row.id,
                    name: row.name,
                    state: row.is_active ? "active" : "archived",
                  })),
                },
              }
            : result
        }
        paging={paging(query.data?.meta, page, setPage)}
        createAction={
          canEdit ? (
            <button type="button" className="hci-button hci-button-primary" onClick={() => open()}>
              New department
            </button>
          ) : undefined
        }
        rowActions={
          canEdit
            ? (row) => (
                <button
                  type="button"
                  className="hci-button"
                  onClick={() => open(rows.find((item) => item.id === row.id))}
                >
                  Edit <span className="sr-only">{row.name}</span>
                </button>
              )
            : undefined
        }
        form={form}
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
