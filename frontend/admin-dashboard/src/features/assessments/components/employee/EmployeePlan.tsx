// E7: my latest published development plan, in English, Arabic or both.
import type { DevPlanBody, Language, PlanLanguage } from "../../model/contracts";
import { planLanguages } from "../../model/employeeLanguage";
import { periodText, shortDate } from "../../model/employeeAssessments";
import { errorText, useEmployeePlan, usePlanLanguage } from "../../queries/employee";
import { Card, Empty, Failed, Pending } from "./EmployeeParts";

const CHOICES: { value: PlanLanguage; label: string; lang: string }[] = [
  { value: "en", label: "English", lang: "en" },
  { value: "ar", label: "العربية", lang: "ar" },
  { value: "both", label: "Both", lang: "en" },
];

const COPY: Record<Language, Record<string, string>> = {
  en: {
    focus: "Focus areas",
    exams: "Exams to request",
    study: "Study actions",
    carry: "From last month",
    week: "Week",
    hours: "h",
    level: "Level",
    kept: "Kept",
    dropped: "Dropped",
  },
  ar: {
    focus: "مجالات التركيز",
    exams: "اختبارات مقترحة",
    study: "خطوات الدراسة",
    carry: "من الشهر الماضي",
    week: "الأسبوع",
    hours: "س",
    level: "المستوى",
    kept: "مستمر",
    dropped: "متوقف",
  },
};

export default function EmployeePlan({ token }: { token: string }) {
  const plan = usePlanLanguage(token);
  const query = useEmployeePlan(token);

  if (query.isPending)
    return (
      <Card title="Development plan">
        <Pending label="Loading your plan…" />
      </Card>
    );
  if (query.isError)
    return (
      <Card title="Development plan">
        <Failed message={errorText(query.error)} onRetry={() => void query.refetch()} />
      </Card>
    );
  if (!query.data?.plan)
    return (
      <Card title="Development plan">
        <Empty title="No plan published yet">
          Your team leader publishes a one-month plan at the start of each month and after exam
          results.
        </Empty>
      </Card>
    );

  const data = query.data.plan;
  const saved = query.data.language_preference;
  const choice = plan.isPending && plan.variables ? plan.variables : saved;
  const shown = planLanguages(choice, data.plan);

  return (
    <Card
      title="My development plan"
      labelledBy="ea-plan-title"
      description={`${periodText(data.period)}${data.published_at ? `, published ${shortDate(data.published_at)}` : ""}`}
      action={
        <div role="radiogroup" aria-label="Plan language" className="ea-toggle">
          {CHOICES.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={choice === option.value}
              lang={option.lang}
              disabled={plan.isPending}
              onClick={() => {
                if (option.value !== saved) plan.mutate(option.value);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      }
    >
      {plan.isError && (
        <p role="alert" className="px-3.5 pt-2 text-[12px] text-ew-bad">
          {errorText(plan.error, "The language didn't change. Try again.")}
        </p>
      )}
      {choice !== "both" && !shown.includes(choice) && (
        <p className="px-3.5 pt-2 text-[12px] text-ew-muted">
          This plan was written in{" "}
          {shown.map((l) => (l === "ar" ? "Arabic" : "English")).join(" and ")} only. New plans will
          follow your choice.
        </p>
      )}
      <div className={`grid gap-px bg-ew-line ${shown.length > 1 ? "lg:grid-cols-2" : ""}`}>
        {shown.map((language) => {
          const body = data.plan?.[language];
          return body ? <PlanBody key={language} body={body} language={language} /> : null;
        })}
      </div>
    </Card>
  );
}

function PlanBody({ body, language }: { body: DevPlanBody; language: Language }) {
  const t = COPY[language];
  const dir = language === "ar" ? "rtl" : "ltr";
  return (
    <article
      dir={dir}
      lang={language}
      className={`ea-plan bg-ew-card px-3.5 py-3 ${language === "ar" ? "ea-ar" : ""}`}
    >
      {body.summary && <p className="ea-plan-summary">{body.summary}</p>}
      {body.focus_areas.length > 0 && (
        <section>
          <h3>{t.focus}</h3>
          <ul>
            {body.focus_areas.map((area, index) => (
              <li key={index}>
                <strong>{area.subject}</strong>
                {area.current_level !== null || area.target_level !== null ? (
                  <span className="ea-plan-meta">
                    {" "}
                    {t.level} {area.current_level ?? "–"} {language === "ar" ? "←" : "→"}{" "}
                    {area.target_level ?? "–"}
                  </span>
                ) : null}
                {area.why && <p>{area.why}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {body.exams_to_request.length > 0 && (
        <section>
          <h3>{t.exams}</h3>
          <ul>
            {body.exams_to_request.map((exam, index) => (
              <li key={index}>
                {exam.exam}
                {exam.level ? ` (${t.level} ${exam.level})` : ""}
                <span className="ea-plan-meta">
                  {" "}
                  {t.week} {exam.suggested_week}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {body.study_actions.length > 0 && (
        <section>
          <h3>{t.study}</h3>
          <ul>
            {body.study_actions.map((action, index) => (
              <li key={index}>
                {action.action}
                <span className="ea-plan-meta">
                  {" "}
                  {action.estimated_hours}
                  {t.hours}
                  {action.focus_area ? `, ${action.focus_area}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {body.carry_over.length > 0 && (
        <section>
          <h3>{t.carry}</h3>
          <ul>
            {body.carry_over.map((item, index) => (
              <li key={index}>
                {item.item}
                <span className="ea-plan-meta">
                  {" "}
                  {item.kept ? t.kept : t.dropped}
                  {item.reason ? `: ${item.reason}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
