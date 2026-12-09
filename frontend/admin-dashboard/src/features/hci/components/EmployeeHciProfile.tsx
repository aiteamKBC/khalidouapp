import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { EmployeeField } from "./EmployeeDirectory";
import { HciAsyncView, HciHeading, HciNote, HciStatus } from "./parts";
import type { HciAsync, HciEmployeeRow, HciLinkSlot } from "./types";

export interface HciEmployeeProfileData {
  employee: HciEmployeeRow;
  specialization: string | null;
  seniority: string | null;
  stack: string | null;
}
export interface EmployeeHciProfileProps {
  backLink: HciLinkSlot;
  result: HciAsync<HciEmployeeProfileData>;
  sourceProfileLink?: ReactNode;
  assignmentContent?: ReactNode;
}
export function EmployeeHciProfile({
  backLink,
  result,
  sourceProfileLink,
  assignmentContent,
}: EmployeeHciProfileProps) {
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
        {({ employee, specialization, seniority, stack }) => (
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
                <EmployeeField
                  label="Department / primary HR team"
                  value={employee.departmentName}
                />
              </dl>
            </header>
            <section className="hci-panel" aria-labelledby="hci-profile-details">
              <h2 id="hci-profile-details" className="hci-section-title">
                Employee details from HR
              </h2>
              <p className="hci-text">
                These details come from the same employee profile in HR Manager. Update them there
                once; assessments use the shared record.
              </p>
              <dl className="hci-fields">
                <EmployeeField label="Specialization" value={specialization} />
                <EmployeeField label="Seniority" value={seniority} />
                <EmployeeField label="Technology stack" value={stack} />
              </dl>
              {!employee.departmentName && (
                <p className="hci-helper">
                  No primary HR team is confirmed. Check the existing team memberships in the HR
                  employee profile.
                </p>
              )}
              {sourceProfileLink}
            </section>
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
