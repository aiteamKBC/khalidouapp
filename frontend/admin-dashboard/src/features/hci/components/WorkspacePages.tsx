import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BookOpenCheck,
  CheckCheck,
  Clock3,
  UsersRound,
  ShieldCheck,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import {
  useWorkspaceCatalog,
  useWorkspaceOverview,
  useWorkspacePeople,
} from "../queries/workspace";
import { asLoad, paging, useDeferredSearch } from "../queries/data";
import { useHciSession } from "../queries/HciSession";
import { hasHci, moduleOptions } from "../model/contracts";
import { HciAsyncView, HciContentStatus, HciPager, HciPageHeader } from "./parts";
import { AccessBoundary } from "./HostParts";
import { DepartmentPicker } from "./DepartmentPicker";

export const dateLabel = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(value))
    : "Not recorded";
export function PersonInitials({ name }: { name: string }) {
  return (
    <span className="hc-person-avatar" aria-hidden="true">
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0])
        .join("")}
    </span>
  );
}
export function Completion({ done, total }: { done: number; total: number }) {
  return (
    <div className="hc-completion">
      <div>
        <strong>
          {done} of {total}
        </strong>
        <span>{total ? Math.round((done / total) * 100) : 0}%</span>
      </div>
      <progress
        value={done}
        max={Math.max(1, total)}
        aria-label={`${done} of ${total} completed`}
      />
    </div>
  );
}
function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <label className="hc-search">
      <Search size={18} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        type="search"
      />
    </label>
  );
}

export function LiveOverview() {
  const { context } = useHciSession();
  return hasHci(context.data, "hci.results.view") ? (
    <OverviewBody />
  ) : (
    <>
      <HciPageHeader title="Overview" lead="One place for your people and their development." />
      <div className="hc-surface hc-empty">
        Use Assessments to review official content, or Employees to find a profile. Your access
        determines the information available.
      </div>
    </>
  );
}
function OverviewBody() {
  const [department, setDepartment] = useState({ id: "", name: "" });
  const query = useWorkspaceOverview(department.id);
  const { context } = useHciSession();
  return (
    <>
      <HciPageHeader
        title="Overview"
        lead="Assessment progress, the next useful action, and nothing extra."
        action={
          hasHci(context.data, "hci.campaigns.manage", true) && (
            <Link className="hci-button hc-primary" to="/hci/workflows">
              Assign assessments <ArrowRight size={17} />
            </Link>
          )
        }
      />
      <div className="hc-toolbar">
        <span className="hc-eyebrow">
          <SlidersHorizontal size={16} />
          Workspace overview
        </span>
        {hasHci(context.data, "hci.departments.view") && (
          <DepartmentPicker
            value={department.id}
            name={department.name}
            emptyLabel="All departments"
            onChange={(id, name) => setDepartment({ id, name })}
          />
        )}
        <button className="hci-button" onClick={() => void query.refetch()}>
          Refresh
        </button>
      </div>
      <HciAsyncView result={asLoad(query)} subject="assessment overview">
        {(data) => (
          <>
            <div className="hc-metrics">
              {[
                {
                  label: "People",
                  value: data.summary.employees_total,
                  detail: `${data.summary.employees_assigned} with assigned assessments`,
                  icon: UsersRound,
                },
                {
                  label: "Assigned",
                  value: data.summary.assigned,
                  detail: "Real employee assignments",
                  icon: BookOpenCheck,
                },
                {
                  label: "Completed",
                  value: data.summary.completed,
                  detail: "Completion is separate from score",
                  icon: CheckCheck,
                },
                {
                  label: "Overdue",
                  value: data.summary.overdue,
                  detail: "Ready for your follow-up",
                  icon: Clock3,
                },
              ].map((m) => (
                <div className="hc-metric" key={m.label}>
                  <span>
                    <m.icon size={19} />
                    {m.label}
                  </span>
                  <strong>{m.value}</strong>
                  <small>{m.detail}</small>
                </div>
              ))}
            </div>
            <div className="hc-overview-grid">
              <section className="hc-surface">
                <div className="hc-section-heading">
                  <div>
                    <span className="hc-eyebrow">Your next step</span>
                    <h2>Needs your attention</h2>
                  </div>
                  <Clock3 size={23} />
                </div>
                {data.attention.length ? (
                  <ul className="hc-activity">
                    {data.attention.map((a) => (
                      <li key={a.id}>
                        <PersonInitials name={a.employee_name} />
                        <div>
                          <Link
                            to="/hci/employees/$employeeId"
                            params={{ employeeId: a.employee_id }}
                          >
                            {a.employee_name}
                          </Link>
                          <span>
                            {a.title} · {a.status.replaceAll("_", " ")}
                          </span>
                        </div>
                        <small>{dateLabel(a.due_at)}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="hc-empty">
                    <ShieldCheck size={32} />
                    <h3>A clear starting point</h3>
                    <p>
                      No assignments need attention. Review an official assessment, then choose who
                      receives it.
                    </p>
                    <Link className="hci-button" to="/hci/content">
                      Explore assessments <ArrowRight size={17} />
                    </Link>
                  </div>
                )}
              </section>
              <section className="hc-surface hc-plum-panel">
                <span className="hc-eyebrow">Team progress</span>
                <h2>Development, together.</h2>
                <p>Progress comes from actual assignments. Demonstration scenarios are excluded.</p>
                {data.departments.length ? (
                  data.departments.map((d) => (
                    <div className="hc-team-progress" key={d.id ?? "none"}>
                      <strong>{d.name}</strong>
                      <Completion done={d.completed} total={d.assigned} />
                    </div>
                  ))
                ) : (
                  <p className="hc-quiet">
                    Department progress will appear after assessments are assigned.
                  </p>
                )}
                <Link to="/hci/employees" className="hci-button">
                  Meet your people <ArrowRight size={17} />
                </Link>
              </section>
            </div>
            <section className="hc-surface">
              <div className="hc-section-heading">
                <h2>Recent assignments</h2>
                <Link to="/hci/workflows">
                  Manage assignments <ArrowRight size={16} />
                </Link>
              </div>
              {data.recent.length ? (
                <div className="hci-table-scroll">
                  <table className="hci-table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Assessment</th>
                        <th>Status</th>
                        <th>Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent.map((a) => (
                        <tr key={a.id}>
                          <td>
                            <Link
                              to="/hci/employees/$employeeId"
                              params={{ employeeId: a.employee_id }}
                            >
                              {a.employee_name}
                            </Link>
                          </td>
                          <td>{a.title}</td>
                          <td>
                            <span className="hc-pill">{a.status.replaceAll("_", " ")}</span>
                          </td>
                          <td>{dateLabel(a.due_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="hc-quiet">
                  No assessments have been assigned yet. Nobody receives an assessment
                  automatically.
                </p>
              )}
            </section>
            <p className="hc-source-note">
              Live HR & assessment records · Updated{" "}
              {new Date(data.as_of).toLocaleTimeString("en-GB")} ·{" "}
              <button onClick={() => void query.refetch()}>Refresh</button>
            </p>
          </>
        )}
      </HciAsyncView>
    </>
  );
}
export function WorkspaceDirectory() {
  return (
    <AccessBoundary capability="hci.profiles.view">
      <DirectoryBody />
    </AccessBoundary>
  );
}
function DirectoryBody() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [department, setDepartment] = useState({ id: "", name: "" });
  const { effective, pending } = useDeferredSearch(search);
  const query = useWorkspacePeople({
    search: effective,
    page,
    page_size: 25,
    department_id: department.id && department.id !== "unassigned" ? department.id : undefined,
    unassigned: department.id === "unassigned" || undefined,
  });
  const { context } = useHciSession();
  return (
    <>
      <HciPageHeader
        title="Employees"
        lead="The same employee profiles as HR Manager. All development, in one place."
      />
      <div className="hc-toolbar">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          label="Search name, employee code or role"
        />
        {hasHci(context.data, "hci.departments.view") ? (
          <DepartmentPicker
            value={department.id}
            name={department.name}
            emptyLabel="All departments"
            allowUnassigned
            onChange={(id, name) => {
              setDepartment({ id, name });
              setPage(1);
            }}
          />
        ) : (
          <label className="hc-filter">
            Department
            <select
              aria-label="Department"
              value={department.id}
              onChange={(e) => {
                setDepartment({ id: e.target.value, name: "" });
                setPage(1);
              }}
            >
              <option value="">All departments</option>
              <option value="unassigned">Without a department</option>
            </select>
          </label>
        )}
      </div>
      <HciAsyncView result={asLoad(query, pending)} subject="employees">
        {(result) => (
          <section className="hc-surface hc-table-panel">
            <div className="hc-section-heading">
              <h2>Employee directory</h2>
              <span className="hc-pill">{result.meta.total} people</span>
            </div>
            {result.data.length ? (
              <div className="hci-table-scroll">
                <table className="hci-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Department</th>
                      <th>Joined</th>
                      <th>Assessments</th>
                      <th>Status</th>
                      <th>
                        <span className="sr-only">Open profile</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link
                            className="hc-person-link"
                            to="/hci/employees/$employeeId"
                            params={{ employeeId: p.id }}
                            aria-label={p.name}
                          >
                            <PersonInitials name={p.name} />
                            <span>
                              <strong>{p.name}</strong>
                              <small>
                                {p.job_title || "Role not recorded"} · {p.employee_code}
                              </small>
                            </span>
                          </Link>
                        </td>
                        <td>{p.department_name || "Not confirmed"}</td>
                        <td>{dateLabel(p.start_date)}</td>
                        <td>
                          {p.progress ? (
                            <Completion done={p.progress.completed} total={p.progress.assigned} />
                          ) : (
                            "Restricted"
                          )}
                        </td>
                        <td>
                          <span className={`hc-pill ${p.status === "active" ? "hc-success" : ""}`}>
                            {p.status}
                          </span>
                        </td>
                        <td>
                          <Link
                            to="/hci/employees/$employeeId"
                            params={{ employeeId: p.id }}
                            aria-label={`Open ${p.name}'s profile`}
                          >
                            <ArrowRight size={19} />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="hc-empty">No employees match these filters.</div>
            )}
            <HciPager
              label="Assessment workspace pages"
              paging={paging(result.meta, page, setPage)}
            />
          </section>
        )}
      </HciAsyncView>
    </>
  );
}
export function WorkspaceCatalog() {
  return (
    <AccessBoundary capability="hci.content.view">
      <CatalogBody />
    </AccessBoundary>
  );
}
function CatalogBody() {
  const { context } = useHciSession();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [module, setModule] = useState("");
  const { effective, pending } = useDeferredSearch(search);
  const query = useWorkspaceCatalog({
    search: effective,
    module: module || undefined,
    page,
    page_size: 25,
  });
  return (
    <>
      <HciPageHeader
        title="Assessments, with purpose."
        lead="Official SharePoint content. Review the questions, prepare a campaign, then choose your people."
        action={
          hasHci(context.data, "hci.campaigns.manage", true) && (
            <Link className="hci-button hc-primary" to="/hci/workflows">
              Assign assessments <ArrowRight size={17} />
            </Link>
          )
        }
      />
      <div className="hc-toolbar">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          label="Search by title"
        />
        <label className="hc-filter">
          <span>Module</span>
          <select
            value={module}
            onChange={(e) => {
              setModule(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All five modules</option>
            {moduleOptions.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <HciAsyncView result={asLoad(query, pending)} subject="official assessments">
        {(result) => (
          <>
            <p className="hc-source-note">
              {result.meta.total} instruments · Original question IDs and source methodologies
              preserved
            </p>
            <ul className="hc-assessment-grid">
              {result.data.map((item) => (
                <li className="hc-surface hc-assessment" key={item.id}>
                  <div className="hc-section-heading">
                    <span className="hc-assessment-icon">
                      <BookOpenCheck size={23} />
                    </span>
                    <span className="hc-pill">
                      {item.module} · {item.kind}
                    </span>
                  </div>
                  <h2>
                    <Link
                      to="/hci/content/instruments/$instrumentId"
                      params={{ instrumentId: item.id }}
                    >
                      {item.title}
                    </Link>
                  </h2>
                  <p className="hc-quiet">
                    {item.code} · {item.item_count} original items
                  </p>
                  <div className="hc-source-detail">
                    <ShieldCheck size={16} />
                    <span>{item.source_document || "Source metadata available in preview"}</span>
                  </div>
                  <div className="hc-assessment-footer">
                    {item.state ? (
                      <HciContentStatus state={item.state} />
                    ) : (
                      <span>No versions yet</span>
                    )}
                    <Link
                      to="/hci/content/instruments/$instrumentId"
                      params={{ instrumentId: item.id }}
                      className="hc-text-action"
                    >
                      Review & edit <ArrowRight size={16} />
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
            {!result.data.length && (
              <div className="hc-surface hc-empty">
                No official assessments match these filters.
              </div>
            )}
            <HciPager
              label="Assessment workspace pages"
              paging={paging(result.meta, page, setPage)}
            />
          </>
        )}
      </HciAsyncView>
    </>
  );
}
