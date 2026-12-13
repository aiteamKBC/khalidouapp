// Direct SQL against the throwaway e2e database, for time-based state the
// product only reaches on a calendar day (the staff survey opens on the 10th).
// Loopback only: DATABASE_URL is the e2e database guarded by assertIsolated.
import { execFileSync } from "node:child_process";
import { DATABASE_URL, PYTHON, RUNTIME_DIR, assertIsolated } from "../lib/env.ts";

export function runSql(statement: string, params: Record<string, string> = {}) {
  assertIsolated({ DATABASE_URL });
  const url = DATABASE_URL.replace("postgresql+psycopg://", "postgresql://");
  const script = [
    "import json, sys, psycopg",
    "with psycopg.connect(sys.argv[1], autocommit=True) as conn:",
    "    conn.execute(sys.argv[2], json.loads(sys.argv[3]))",
  ].join("\n");
  execFileSync(PYTHON, ["-c", script, url, statement, JSON.stringify(params)], {
    cwd: RUNTIME_DIR,
    windowsHide: true,
    stdio: "inherit",
  });
}

/** Open the company's scheduled staff survey window now, for seven days. */
export function openSurveyWindowNow(companyId: string) {
  runSql(
    "update assessment_survey_windows set opens_at = now() - interval '1 hour', " +
      "closes_at = now() + interval '6 days', status = 'open' " +
      "where company_id = %(company)s and status in ('scheduled', 'open')",
    { company: companyId },
  );
}

/** Close the open window so its insights are released. */
export function closeSurveyWindowNow(companyId: string) {
  runSql(
    "update assessment_survey_windows set closes_at = now() - interval '1 minute', " +
      "status = 'closed' where company_id = %(company)s and status = 'open'",
    { company: companyId },
  );
}

/**
 * Stand in for the employee's desktop fetching its screenshot pause (spec 013
 * review fix): survey and check-in questions appear only once it is confirmed.
 */
export function confirmCapturePauseAsDesktop(employeeId: string) {
  runSql(
    "update assessment_capture_pauses set device_confirmed_at = now() " +
      "where employee_id = %(employee)s and expires_at > now() and device_confirmed_at is null",
    { employee: employeeId },
  );
}
