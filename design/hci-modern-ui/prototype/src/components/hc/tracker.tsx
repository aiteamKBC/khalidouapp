import { FlaskConical, ShieldQuestion } from "lucide-react";

import type { Employee } from "@/lib/hc/types";

import { Pill } from "./ui";

/** Tracker readiness is informational. It never affects eligibility, payroll or employment status. */
export function TrackerReadinessPill({ employee }: { employee: Pick<Employee, "tracker"> }) {
  return employee.tracker ? (
    <Pill tone="warning" icon={FlaskConical} className="max-w-full whitespace-normal">
      Sample observation
    </Pill>
  ) : (
    <Pill tone="neutral" icon={ShieldQuestion} className="max-w-full whitespace-normal">
      Not verified
    </Pill>
  );
}

export const NO_TRACKER_TEXT = "No tracker data in this preview";
