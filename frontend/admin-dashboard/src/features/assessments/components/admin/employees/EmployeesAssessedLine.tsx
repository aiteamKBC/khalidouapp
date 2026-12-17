// Spec 020 part 4: under the Overview tiles, "Employees assessed: N of M" for
// the same period and team, linking to the Employees list of people not
// assessed in that period. Hidden when only candidates are asked for, or when
// this admin cannot open the Employees list.
import { Link } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { employeesAr } from "../../../i18n/admin-employees-ar";
import { employeesEn } from "../../../i18n/admin-employees-en";
import { pickAdminStrings, useAdminLanguage } from "../../../i18n/admin";
import { sectionFor, sectionVisible } from "../../../model/admin-access";
import { notAssessedSearch } from "../../../model/employees-list";
import type { OverviewStats } from "../../../model/overview";
import { useAssessmentAccess } from "../../../queries/access";
import "./employees.css";

export function EmployeesAssessedLine({
  stats,
  teamId,
}: {
  stats: OverviewStats;
  teamId?: string;
}) {
  const access = useAssessmentAccess().data;
  const { language } = useAdminLanguage();
  const t = pickAdminStrings(language, employeesEn, employeesAr);
  const counts = stats.employees_assessed;
  if (!counts || !sectionVisible(access, sectionFor("employees"))) return null;
  const missing = Math.max(0, counts.total - counts.assessed);
  return (
    <p className="asm-emp-ov-line">
      <Users className="h-4 w-4" aria-hidden="true" />
      <span>{t.overviewLine(counts.assessed, counts.total)}</span>
      {missing > 0 ? (
        <Link
          to="/assessments/employees"
          search={notAssessedSearch({
            from: stats.period.date_from,
            to: stats.period.date_to,
            team: teamId,
          })}
          className="asm-emp-ov-link"
        >
          {t.overviewLink(missing)}
        </Link>
      ) : null}
    </p>
  );
}
