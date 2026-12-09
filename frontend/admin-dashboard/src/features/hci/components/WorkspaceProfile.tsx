import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Camera, ExternalLink } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useHciSession } from "../queries/HciSession";
import { asStableLoad } from "../queries/data";
import { useWorkspaceActions, useWorkspaceProfile } from "../queries/workspace";
import { useOperation } from "../queries/forms";
import { hasHci } from "../model/contracts";
import type { WorkspaceProfile as PhotoProfile } from "../model/workspace";
import { AccessBoundary, Notice, QueryRefreshNotice } from "./HostParts";
import { HciAsyncView, HciHeading } from "./parts";
import { EmployeeDevelopment } from "./EmployeeDevelopment";
import { PersonInitials } from "./WorkspacePages";
import { dateLabel } from "../model/dates";
import { OwnerDemonstration } from "./OwnerDemonstration";

export function WorkspaceEmployeeProfile({ id }: { id: string }) {
  return (
    <AccessBoundary capability="hci.profiles.view">
      <ProfileBody key={id} id={id} />
    </AccessBoundary>
  );
}
function ProfileBody({ id }: { id: string }) {
  const shared = useWorkspaceProfile(id);
  const profile = shared;
  const { can } = useAuth();
  const [tab, setTab] = useState("assessments");
  const { context } = useHciSession();
  return (
    <>
      <Link className="hci-back" to="/hci/employees">
        <ArrowLeft size={17} />
        Back to employees
      </Link>
      <QueryRefreshNotice query={profile} subject="employee profile" />
      <HciAsyncView result={asStableLoad(profile)} subject="employee profile">
        {(person) => (
          <>
            <section className="hc-surface" style={{ marginTop: "1.5rem" }}>
              <div className="hc-profile-hero">
                <HciAsyncView result={asStableLoad(shared)} subject="shared HR photo">
                  {(value) => <SharedPhoto key={value.id} profile={value} name={person.name} />}
                </HciAsyncView>
                <div>
                  <span className="hc-eyebrow">Employee profile · {person.employee_code}</span>
                  <HciHeading>{person.name}</HciHeading>
                  <p className="hc-quiet">{person.job_title || "Role not recorded"}</p>
                </div>
                <span
                  className={`hc-pill ${person.status === "active" ? "hc-success" : ""}`}
                  style={{ marginLeft: "auto" }}
                >
                  {person.status}
                </span>
              </div>
              <dl className="hc-profile-facts">
                <div>
                  <dt>Department</dt>
                  <dd>{person.department_name || "Not confirmed in HR"}</dd>
                </div>
                <div>
                  <dt>Level</dt>
                  <dd>{person.seniority || "Not recorded"}</dd>
                </div>
                <div>
                  <dt>Start date</dt>
                  <dd>{shared.data ? dateLabel(shared.data.start_date) : "Unavailable"}</dd>
                </div>
                <div>
                  <dt>End date</dt>
                  <dd>
                    {shared.data
                      ? shared.data.end_date
                        ? dateLabel(shared.data.end_date)
                        : "No end date recorded"
                      : "Unavailable"}
                  </dd>
                </div>
              </dl>
            </section>
            {shared.data?.progress && (
              <div className="hc-metrics">
                {[
                  { label: "Assigned", value: shared.data.progress.assigned },
                  { label: "Completed", value: shared.data.progress.completed },
                  { label: "In progress", value: shared.data.progress.in_progress },
                  { label: "Overdue", value: shared.data.progress.overdue },
                ].map((m) => (
                  <div className="hc-metric" key={m.label}>
                    <span>{m.label}</span>
                    <strong>{m.value}</strong>
                  </div>
                ))}
              </div>
            )}
            {shared.data?.can_manage_demo && <OwnerDemonstration id={id} />}
            <div className="hc-profile-tabs" aria-label="Employee profile sections">
              <button aria-pressed={tab === "assessments"} onClick={() => setTab("assessments")}>
                Assessments & results
              </button>
              <button aria-pressed={tab === "hr"} onClick={() => setTab("hr")}>
                HR profile
              </button>
            </div>
            {tab === "assessments" ? (
              <>
                {hasHci(context.data, "hci.campaigns.manage", true) && (
                  <div className="hc-toolbar">
                    <p className="hc-quiet">
                      Only assessments explicitly assigned by an administrator appear here.
                    </p>
                    <Link to="/hci/workflows" className="hci-button hc-primary">
                      Assign an assessment
                    </Link>
                  </div>
                )}
                <EmployeeDevelopment employeeId={id} initialOpen />
              </>
            ) : (
              <section className="hc-surface">
                <h2>One profile. Both workspaces.</h2>
                <p className="hc-quiet">
                  Name, role, department, dates and photo are connected to the existing HR employee.
                  Assessment results do not change HR facts.
                </p>
                <dl className="hc-profile-facts">
                  <div>
                    <dt>Specialization</dt>
                    <dd>{person.specialization || "Not confirmed"}</dd>
                  </div>
                  <div>
                    <dt>Technology stack</dt>
                    <dd>{person.stack || "Not confirmed"}</dd>
                  </div>
                </dl>
                {can("people.view") && (
                  <Link
                    className="hci-button"
                    style={{ marginTop: "1.5rem" }}
                    to="/employees/$employeeId"
                    params={{ employeeId: id }}
                  >
                    Open shared HR profile <ExternalLink size={15} />
                  </Link>
                )}
              </section>
            )}
          </>
        )}
      </HciAsyncView>
    </>
  );
}
function SharedPhoto({ profile, name }: { profile: PhotoProfile; name: string }) {
  const { context, assertCurrent } = useHciSession();
  const { can } = useAuth();
  const actions = useWorkspaceActions();
  const operation = useOperation();
  const alive = useRef(true);
  const generation = useRef(0);
  const [error, setError] = useState("");
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
    };
  }, []);
  const allowed = can("people.manage") && hasHci(context.data, "hci.profiles.manage");
  async function upload(file: File) {
    const token = ++generation.current;
    setError("");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 1_400_000) {
      setError("Choose a JPEG, PNG or WebP photo up to 1.4 MB.");
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      if (!alive.current || token !== generation.current) return;
      assertCurrent();
      await operation.run(() =>
        actions.savePhoto(
          profile.id,
          `data:${file.type};base64,${btoa(binary)}`,
          profile.photo_revision,
        ),
      );
    } catch (error) {
      if (alive.current && token === generation.current)
        setError(error instanceof Error ? error.message : "Photo upload failed.");
    }
  }
  const photo =
    profile.photo_url && /^data:image\/(jpeg|png|webp);base64,/.test(profile.photo_url)
      ? profile.photo_url
      : null;
  return (
    <div>
      {photo ? (
        <img className="hc-profile-photo" src={photo} alt={`${name}'s shared profile photo`} />
      ) : (
        <PersonInitials name={name} />
      )}
      {allowed && (
        <div>
          <label className="hc-text-action" style={{ cursor: "pointer", marginTop: ".5rem" }}>
            <Camera size={14} />
            Update photo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={operation.busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
          </label>
          {photo && (
            <button
              className="hc-text-action"
              disabled={operation.busy}
              onClick={() =>
                void operation.run(() =>
                  actions.savePhoto(profile.id, null, profile.photo_revision),
                )
              }
            >
              Remove
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <Notice state={operation.state} />
    </div>
  );
}
