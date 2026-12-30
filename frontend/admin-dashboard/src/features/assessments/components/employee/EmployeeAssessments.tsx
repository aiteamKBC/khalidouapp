// The portal's "My assessments" tab (E1–E8). Each section loads only when it
// is shown; the player and the survey are lazy so the tab opens quickly.
import { lazy, Suspense, useState } from "react";
import type { AssessmentKind } from "../../model/contracts";
import type { CapturePauseReason } from "../../model/employeeAssessments";
import { errorCode, errorStatus, useEmployeeOpenOverview } from "../../queries/employee";
import { EmployeeOverview } from "./EmployeeOverview";
import { EmployeeCatalogue } from "./EmployeeCatalogue";
import { EmployeeRequests } from "./EmployeeRequests";
import { EmployeeResults } from "./EmployeeResults";
import { EmployeeSupport } from "./EmployeeSupport";
import { Pending } from "./EmployeeParts";
import "./employee.css";

const EmployeePlayer = lazy(() => import("./EmployeePlayer"));
const EmployeeSurvey = lazy(() => import("./EmployeeSurvey"));
const EmployeePlan = lazy(() => import("./EmployeePlan"));
const OwnQuestionnaires = lazy(() => import("../questionnaires/own/OwnQuestionnaires"));
// While spec 013 is switched off on the server, the tab keeps the existing view.
const LegacyAssessments = lazy(() => import("@/features/hci/components/ParticipantAssessments"));

export type Section =
  "overview" | "catalogue" | "requests" | "results" | "questionnaires" | "plan" | "support";
export type OpenTarget =
  | {
      kind: "assignment";
      id: string;
      assessment: AssessmentKind | null;
      pause: CapturePauseReason | null;
    }
  | { kind: "survey" };

const SECTIONS: { key: Section; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "catalogue", label: "Exams" },
  { key: "requests", label: "My requests" },
  { key: "results", label: "Results" },
  { key: "questionnaires", label: "My questionnaires" },
  { key: "plan", label: "Development plan" },
  { key: "support", label: "Support" },
];

export default function EmployeeAssessments({ token }: { token: string }) {
  const [section, setSection] = useState<Section>("overview");
  const [open, setOpen] = useState<OpenTarget | null>(null);
  const overview = useEmployeeOpenOverview(token, !open);

  const disabled =
    overview.isError &&
    (errorCode(overview.error) === "ASSESSMENTS_DISABLED" || errorStatus(overview.error) === 404);
  if (disabled)
    return (
      <Suspense fallback={<Pending label="Loading assessments…" />}>
        <LegacyAssessments token={token} />
      </Suspense>
    );

  if (open)
    return (
      <div className="ea">
        <Suspense fallback={<Pending label="Opening…" />}>
          {open.kind === "survey" ? (
            <EmployeeSurvey token={token} onClose={() => setOpen(null)} />
          ) : (
            <EmployeePlayer
              key={open.id}
              token={token}
              id={open.id}
              assessment={open.assessment}
              pause={open.pause}
              onClose={() => setOpen(null)}
            />
          )}
        </Suspense>
      </div>
    );

  return (
    <div className="ea space-y-3">
      <nav aria-label="My assessments sections" className="ea-sections">
        {SECTIONS.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-current={section === item.key ? "page" : undefined}
            onClick={() => setSection(item.key)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {section === "overview" && (
        <EmployeeOverview
          token={token}
          overview={overview}
          onOpen={setOpen}
          onSection={setSection}
        />
      )}
      {section === "catalogue" && <EmployeeCatalogue token={token} onSection={setSection} />}
      {section === "requests" && <EmployeeRequests token={token} />}
      {section === "results" && <EmployeeResults token={token} />}
      {section === "questionnaires" && (
        <Suspense fallback={<Pending label="Loading your questionnaire results…" />}>
          <OwnQuestionnaires token={token} />
        </Suspense>
      )}
      {section === "plan" && (
        <Suspense fallback={<Pending label="Loading your plan…" />}>
          <EmployeePlan token={token} />
        </Suspense>
      )}
      {section === "support" && <EmployeeSupport />}
    </div>
  );
}
