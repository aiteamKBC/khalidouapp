import { useState, useEffect } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { usePortalManager } from "../api/portal-manager";
import {
  type Viewer,
  type Proposal,
  type Delivery,
  type Page as Items,
  type Options,
  useWrite,
  useList,
} from "./client";
import { Status, PageControls, RecordCard } from "./Shared";
import { Access } from "./Access";
import { Modes, SplitEditor } from "../kit/Execution";
import { complete, type Crew, type Execution } from "../model/plan";
import "./work.css";

function Publish({ v, item }: { v: Viewer; item: Proposal }) {
  const [mode, select] = useState("");
  const [title, rename] = useState(item.source === "support" ? "" : item.title);
  const [description, describe] = useState(item.source === "support" ? "" : item.description);
  const [employee, assign] = useState("");
  const [points, rate] = useState("");
  const [reason, explain] = useState("");
  const [execution, setMode] = useState<Execution>("either");
  const [crew, setCrew] = useState<Crew>();
  const [limitAudience, limit] = useState(false);
  const [audience, pick] = useState<string[]>([]);
  const options = useList<Options>(
    v,
    mode === "assign" || mode === "auction" ? "options/" + item.house_id : "",
  );
  const action = useWrite(v);
  const publish = () => {
    const size = Number(points);
    const body =
      mode === "decline"
        ? { reason }
        : {
            title,
            description,
            estimated_points: size,
            execution_mode: options.data?.teams ? execution : "solo",
            ...(mode === "assign" && execution === "team" ? { crew } : {}),
            ...(mode === "assign"
              ? { assignment: { employee_id: employee, points: size } }
              : {
                  auction: {
                    min_points: 1,
                    max_points: size,
                    ...(limitAudience
                      ? { audience: "people", employee_ids: audience }
                      : { audience: "house" }),
                  },
                }),
          };
    action.mutate({
      path: "requests/" + item.id + (mode === "decline" ? "/reject" : "/publish"),
      body,
    });
  };
  return (
    <RecordCard title={item.title} state={item.state}>
      <strong>
        {item.house} ·{" "}
        {item.source === "support" ? "Technical Support" : item.requested_by || "Employee request"}
      </strong>
      <p dir="auto">{item.description}</p>
      {item.reason && <p>{item.reason}</p>}
      {item.state === "new" && (
        <fieldset disabled={action.isPending}>
          <div className="wf-actions">
            {["assign", "auction", "decline"].map((value, i) => (
              <button
                key={value}
                type="button"
                aria-expanded={mode === value}
                onClick={() => {
                  select(mode === value ? "" : value);
                  setMode("either");
                  setCrew(undefined);
                  limit(false);
                  pick([]);
                }}
              >
                {["Assign directly", "Open auction", "Decline"][i]}
              </button>
            ))}
          </div>
          {mode === "decline" ? (
            <label>
              Feedback
              <textarea value={reason} maxLength={1500} onChange={(e) => explain(e.target.value)} />
            </label>
          ) : (
            mode && (
              <>
                <div className="wf-two">
                  <label>
                    Public task title
                    <input value={title} onChange={(e) => rename(e.target.value)} maxLength={200} />
                  </label>
                  <label>
                    {mode === "auction" ? "Maximum bid" : "Points"} · 1–100
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      value={points}
                      onChange={(e) => rate(e.target.value)}
                    />
                  </label>
                </div>
                <label>
                  Public brief
                  <textarea
                    value={description}
                    rows={3}
                    onChange={(e) => describe(e.target.value)}
                    placeholder="Describe the result. Leave out personal or support details."
                  />
                </label>
                {description.length > 1000 && <p>Shorten the brief to 1,000 characters.</p>}
                {options.data?.teams && (
                  <Modes value={execution} set={setMode} flexible assignee={mode === "assign"} />
                )}
                {mode === "assign" ? (
                  <label>
                    Assigned to
                    <select value={employee} onChange={(e) => assign(e.target.value)}>
                      <option value="">Choose a person</option>
                      {options.data?.people
                        .filter((p) => p.id !== options.data.exclude_lead)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.code}
                          </option>
                        ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <label className="wf-toggle">
                      <input
                        type="checkbox"
                        checked={limitAudience}
                        onChange={(ev) => limit(ev.target.checked)}
                      />
                      Invite selected people only
                    </label>
                    {limitAudience ? (
                      <label>
                        Eligible bidders
                        <select
                          multiple
                          size={6}
                          value={audience}
                          onChange={(ev) =>
                            pick(Array.from(ev.target.selectedOptions, (o) => o.value))
                          }
                        >
                          {options.data?.people.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {p.code}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <p>Everyone eligible in {item.house} can bid.</p>
                    )}
                  </>
                )}
                {mode === "assign" && execution === "team" && options.data && (
                  <SplitEditor
                    lead={options.data.people.find((p) => p.id === employee)?.name}
                    total={Number(points)}
                    people={options.data.people.filter(
                      (p) => p.id !== employee && p.id !== options.data.manager,
                    )}
                    max={options.data.maximum}
                    keep={options.data.keep}
                    crew={crew}
                    set={setCrew}
                  />
                )}
              </>
            )
          )}
          <Status error={action.error || options.error} />
          {mode && (
            <button
              className="wf-primary"
              type="button"
              onClick={publish}
              disabled={
                mode === "decline"
                  ? !reason.trim()
                  : !title.trim() ||
                    !description.trim() ||
                    description.length > 1000 ||
                    !Number.isInteger(Number(points)) ||
                    Number(points) < 1 ||
                    Number(points) > 100 ||
                    (mode === "auction" && limitAudience && !audience.length) ||
                    (mode === "assign" &&
                      execution === "team" &&
                      !complete(
                        crew,
                        employee,
                        options.data?.keep ?? 1,
                        options.data?.maximum ?? 20,
                      )) ||
                    (!employee && mode === "assign")
              }
            >
              {mode === "decline"
                ? "Confirm decline"
                : mode === "assign"
                  ? "Approve and assign"
                  : "Approve and publish"}
            </button>
          )}
        </fieldset>
      )}
      {item.task_id && (
        <Link to="/auction-houses/task/$taskId" params={{ taskId: item.task_id }}>
          Open task
        </Link>
      )}
    </RecordCard>
  );
}

function DeliveryCard({ v, item }: { v: Viewer; item: Delivery }) {
  const [open, show] = useState(false);
  const [selected, choose] = useState<string[]>([]);
  const list = useList<Options>(v, open ? "options/" + item.house_id : "");
  const action = useWrite(v);
  const passed = item.checks.some((c) => c.state === "passed");
  return (
    <RecordCard
      title={item.title}
      state={
        passed
          ? "Test passed"
          : item.checks.length
            ? "In testing"
            : item.required
              ? "Tester required"
              : "Ready for review"
      }
    >
      <p>
        Revision {item.revision} · {item.note}
      </p>
      {item.checks.map((c) => (
        <p key={c.id}>
          {c.name} · {c.note || c.state}
        </p>
      ))}
      <div className="wf-actions">
        {!passed && (
          <button type="button" onClick={() => show(!open)}>
            {item.checks.length ? "Reassign test" : "Choose testers"}
          </button>
        )}
        <Link to="/auction-houses/task/$taskId" params={{ taskId: item.task_id }}>
          View work
        </Link>
        {(passed || !item.required) && (
          <Link to="/auction-houses/reviews" search={{ task: item.task_id }}>
            Final review
          </Link>
        )}
      </div>
      {open && (
        <fieldset disabled={action.isPending}>
          <p>The first decision resolves this test. A returned delivery needs another review.</p>
          <Status error={list.error || action.error} loading={list.isPending} />
          {list.data?.testers.length === 0 && <p>Grant test access in this house first.</p>}
          {list.data?.testers.map((p) => (
            <label className="wf-toggle" key={p.id}>
              <input
                type="checkbox"
                checked={selected.includes(p.id)}
                onChange={(e) =>
                  choose(
                    e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id),
                  )
                }
              />
              {p.name} · {p.code}
            </label>
          ))}
          <button
            type="button"
            className="wf-primary"
            disabled={!selected.length || selected.length > 8}
            onClick={() =>
              action.mutate(
                {
                  path: "testers",
                  body: {
                    submission_id: item.id,
                    employees: selected,
                    replaces: item.checks.map((c) => c.id),
                  },
                },
                { onSuccess: () => show(false) },
              )
            }
          >
            Send for testing
          </button>
        </fieldset>
      )}
    </RecordCard>
  );
}

function Page({ v, tab }: { v: Viewer; tab: string }) {
  const [offset, set] = useState(0);
  const list = useList<Items<Proposal | Delivery>>(v, tab + "?offset=" + offset);
  return (
    <>
      <Status error={list.error} loading={list.isPending} />
      <div className="wf-title">
        <p>
          {tab === "requests"
            ? "Proposals and support tickets"
            : "Submitted work and testing decisions"}
        </p>
        <button type="button" onClick={() => void list.refetch()}>
          Refresh
        </button>
      </div>
      {list.data?.items.length === 0 && <p>No items in your scope.</p>}
      {list.data?.items.map((item) =>
        "checks" in item ? (
          <DeliveryCard key={item.id} item={item} v={v} />
        ) : (
          <Publish key={item.id} item={item} v={v} />
        ),
      )}
      <PageControls offset={offset} set={set} more={list.data?.more} />
    </>
  );
}

export function ManagerPanel() {
  const { user } = useAuth();
  const token = usePortalManager() ?? undefined;
  const v = {
    scope: token ? jwtSubjectScopeKey(token) : (user?.id ?? ""),
    owner: !!user?.isSuperAdmin && !token,
    token,
  };
  const hash = useLocation({ select: (location) => location.hash });
  const [tab, show] = useState(hash === "requests" || hash === "submissions" ? hash : "");
  useEffect(() => {
    if (hash === "requests" || hash === "submissions") show(hash);
  }, [hash]);
  const nav = [
    ["requests", "New work"],
    ["submissions", "Testing"],
    ...(v.owner ? [["access", "Access"]] : []),
  ];
  return (
    <section className="work-flow" lang="en" dir="ltr" key={v.scope}>
      <div className="wf-actions">
        {nav.map(([value, name]) => (
          <button
            key={value}
            type="button"
            aria-expanded={tab === value}
            onClick={() => show(tab === value ? "" : value)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab && (tab === "access" ? v.owner && <Access v={v} /> : <Page key={tab} tab={tab} v={v} />)}
    </section>
  );
}
