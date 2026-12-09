import type { ReactNode } from "react";
import { ArrowLeft, CircleCheck, TriangleAlert } from "lucide-react";
import { EmployeeField } from "./EmployeeDirectory";
import { HciAsyncView, HciHeading, HciNote, HciSelectField, HciStatus } from "./parts";
import type { HciAsync, HciEmployeeRow, HciLinkSlot, HciOption, HciSaveState } from "./types";

export interface HciEmployeeProfileData {
  /** Identity from the existing employee record. Read-only here. */
  employee: HciEmployeeRow;
  /** Manually selected values. An empty string means not selected. */
  specialization: { value: string; options: HciOption[] };
  seniority: { value: string; options: HciOption[] };
}

export interface EmployeeHciProfileProps {
  /** Host link back to the employee list. */
  backLink: HciLinkSlot;
  /** Switch to `loading` as soon as the employee id changes, so no other person's data shows. */
  result: HciAsync<HciEmployeeProfileData>;
  onSpecializationChange: (value: string) => void;
  onSeniorityChange: (value: string) => void;
  onSave: () => void;
  saveState: HciSaveState;
  /** False hides the save action and locks the fields. The server still decides. */
  canEdit: boolean;
  /**
   * Host department picker (paged, searchable), with its own label, shown with the other form
   * fields. The host owns its options, locked state and value. Nothing here supplies or infers
   * a department.
   */
  departmentField?: ReactNode;
  assignmentContent?: ReactNode;
  eligibilityNote?: ReactNode;
  stackField?: ReactNode;
  dirty?: boolean;
  onReset?: () => void;
  specializationDisabled?: boolean;
}

function SaveStatus({ state, onSave }: { state: HciSaveState; onSave: () => void }) {
  if (state.status === "saving")
    return (
      <p className="hci-save-message" role="status">
        Saving…
      </p>
    );
  if (state.status === "saved")
    return (
      <p className="hci-save-message hci-save-ok" role="status">
        <CircleCheck size={20} aria-hidden="true" />
        {state.message ?? "Saved."}
      </p>
    );
  if (state.status === "error") {
    return (
      <div className="hci-alert" role="alert">
        <TriangleAlert size={22} aria-hidden="true" />
        <div>
          <p className="hci-alert-title">Not saved</p>
          <p>{state.message ?? "Your changes were not saved. Your selections are still here."}</p>
          <button type="button" className="hci-button" onClick={onSave}>
            Try saving again
          </button>
        </div>
      </div>
    );
  }
  if (state.status === "conflict") {
    const { onReload } = state;
    return (
      <div className="hci-alert" role="alert">
        <TriangleAlert size={22} aria-hidden="true" />
        <div>
          <p className="hci-alert-title">Not saved: this profile changed elsewhere</p>
          <p>
            {state.message ??
              "Someone else updated this profile after you opened it. Load the latest version, then make your change again."}
          </p>
          {onReload ? (
            <button type="button" className="hci-button" onClick={onReload}>
              Load latest version
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  return null;
}

export function EmployeeHciProfile({
  backLink,
  result,
  onSpecializationChange,
  onSeniorityChange,
  onSave,
  saveState,
  canEdit,
  departmentField,
  assignmentContent,
  eligibilityNote,
  stackField,
  dirty = false,
  onReset,
  specializationDisabled = false,
}: EmployeeHciProfileProps) {
  const saving = saveState.status === "saving";
  return (
    <>
      <nav aria-label="Back">
        {backLink({
          className: "hci-back",
          children: (
            <>
              <ArrowLeft size={20} aria-hidden="true" />
              Back to employees
            </>
          ),
        })}
      </nav>
      <HciAsyncView result={result} subject="employee profile" placeholderRows={4}>
        {({ employee, specialization, seniority }) => (
          <>
            <header className="hci-identity">
              <div className="hci-row-main">
                <div className="hci-person">
                  <span className="hci-avatar" aria-hidden="true">
                    {employee.name
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0])
                      .join("")}
                  </span>
                  <HciHeading>
                    <bdi>{employee.name}</bdi>
                  </HciHeading>
                </div>
                <HciStatus tone={employee.statusTone ?? "neutral"}>{employee.status}</HciStatus>
              </div>
              <dl className="hci-fields">
                <EmployeeField label="Employee code" value={employee.employeeCode} />
                <EmployeeField label="Job title" value={employee.jobTitle} />
                <EmployeeField label="Department" value={employee.departmentName} />
              </dl>
            </header>
            <div className="hci-profile-grid">
              <section className="hci-panel" aria-labelledby="hci-profile-details">
                <h2 id="hci-profile-details" className="hci-section-title">
                  Assessment setup
                </h2>
                <p className="hci-text">
                  Choose the department and approved development track. These details help select
                  suitable assessments and do not change the HR job title.
                </p>
                {eligibilityNote}
                <form
                  className="hci-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (canEdit && !saving) onSave();
                  }}
                >
                  <div className="hci-form-fields">
                    {departmentField ? (
                      <div className="hci-form-slot">{departmentField}</div>
                    ) : null}
                    <HciSelectField
                      id="hci-profile-seniority"
                      label="Seniority"
                      emptyLabel="Not selected"
                      disabled={!canEdit || saving}
                      control={{ ...seniority, onChange: onSeniorityChange }}
                    />
                    <HciSelectField
                      id="hci-profile-specialization"
                      label="Specialization"
                      emptyLabel={
                        specializationDisabled ? "Confirm a department first" : "Not selected"
                      }
                      disabled={!canEdit || saving || specializationDisabled}
                      control={{ ...specialization, onChange: onSpecializationChange }}
                    />
                    {stackField ? <div className="hci-form-slot">{stackField}</div> : null}
                  </div>
                  <div className="hci-form-footer">
                    <p className="hci-helper" role="status">
                      {dirty
                        ? "You have unsaved changes."
                        : "Department, track and level are confirmed by a reviewer."}
                    </p>
                    <div className="hci-row-actions">
                      {canEdit && onReset && (
                        <button
                          type="button"
                          className="hci-button"
                          disabled={!dirty || saving}
                          onClick={onReset}
                        >
                          Reset changes
                        </button>
                      )}
                      {canEdit ? (
                        <button
                          type="submit"
                          className="hci-button hci-button-primary"
                          disabled={saving}
                        >
                          {saving ? "Saving…" : "Save details"}
                        </button>
                      ) : (
                        <p className="hci-text">You can view these details but not change them.</p>
                      )}
                    </div>
                  </div>
                  {!(dirty && saveState.status === "saved") && (
                    <SaveStatus state={saveState} onSave={onSave} />
                  )}
                </form>
              </section>
              <aside className="hci-panel hci-profile-guidance">
                <h2 className="hci-section-title">A useful starting point</h2>
                <p className="hci-text">
                  The right work context helps you choose relevant development activities.
                </p>
                <ul className="hci-guidance-list">
                  <li>
                    <CircleCheck size={20} aria-hidden="true" />
                    Keep the existing employee identity.
                  </li>
                  <li>
                    <CircleCheck size={20} aria-hidden="true" />
                    Confirm the department.
                  </li>
                  <li>
                    <CircleCheck size={20} aria-hidden="true" />
                    Choose an approved assessment track.
                  </li>
                </ul>
                <p className="hci-helper">
                  The HR job title stays connected. No specialization, seniority or score is
                  inferred from it.
                </p>
              </aside>
            </div>
            <section aria-labelledby="hci-profile-assignments">
              <h2 id="hci-profile-assignments" className="hci-section-title">
                Assignments
              </h2>
              {assignmentContent ?? (
                <HciNote>
                  <p>No assessment history is available in this view.</p>
                </HciNote>
              )}
            </section>
          </>
        )}
      </HciAsyncView>
    </>
  );
}
