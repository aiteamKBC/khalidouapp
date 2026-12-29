import type { ReactNode } from "react";
import { useText } from "../kit/i18n";
import { ArrowRight, CheckSquare, FileText } from "../kit/icons";
import { Badge, MetricBars } from "../kit/kit";
import { TERM_NAMES, scoredOf, termInWords, type Words } from "../model/task-requests";
import type { Name, RequestDetail, RequestTerms as Terms, TermName } from "../model/types";
import { PRIORITY_NAMES, duration } from "../model/work";
import { Group } from "./TaskBody";

function useWords(): Words {
  const { t, l, day } = useText();
  // The year shows when it is another one: a changed date can be a year away.
  return {
    t,
    l,
    date: (value) => day(`${value}T00:00`),
    priority: (value) => l(PRIORITY_NAMES[value as keyof typeof PRIORITY_NAMES]),
  };
}

/** What was asked for beside what a manager answered, one line for each difference. */
export function Changes({
  request,
  mine,
}: {
  request: Pick<RequestDetail, "asked" | "terms" | "changes" | "rule_changes" | "metrics">;
  mine: boolean;
}) {
  const { t, l } = useText();
  const words = useWords();
  const said = (name: TermName, terms: Terms) => termInWords(name, terms, request.metrics, words);
  const rows: { key: string; name: string; from: string | null; to: string | null }[] = [
    ...request.changes.map((name) => ({
      key: name,
      name: l(TERM_NAMES[name]),
      from: said(name, request.asked),
      to: said(name, request.terms),
    })),
    ...request.rule_changes.map((rule) => ({
      key: rule.key,
      name: l(rule.label),
      from: spoken(rule.before, l),
      to: spoken(rule.after, l),
    })),
  ];
  if (!rows.length) return null;
  const none = t("Nothing", "لا شيء");
  return (
    <section className="request-changes" aria-label={t("What changed", "ما الذي تغيّر")}>
      <h3>{t("What changed", "ما الذي تغيّر")}</h3>
      <dl>
        {rows.map((row) => (
          <div
            key={row.key}
            data-points={row.key === "points" || undefined}
            data-long={Math.max(row.from?.length ?? 0, row.to?.length ?? 0) > 60 || undefined}
          >
            <dt>{row.name}</dt>
            <dd>
              <span className="sr">
                {mine ? t("You asked for: ", "ما طلبته: ") : t("Asked for: ", "المطلوب: ")}
              </span>
              <del dir="auto">{row.from ?? none}</del>
            </dd>
            <ArrowRight size={18} className="flip" />
            <dd>
              <span className="sr">{t("Now: ", "الآن: ")}</span>
              <ins dir="auto">{row.to ?? none}</ins>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
const spoken = (name: Name | null, l: (name: Name) => string) => (name ? l(name) : null);

/** The work as it stands: the facts, then the longer parts. */
export function RequestTerms({ request, files }: { request: RequestDetail; files: ReactNode }) {
  const { t, l } = useText();
  const { date, priority } = useWords();
  const { terms } = request;
  const scored = scoredOf(request);
  return (
    <div className="request-terms">
      <dl className="facts offer-facts">
        <div>
          <dt>{l(TERM_NAMES.deadline)}</dt>
          <dd>{terms.deadline ? date(terms.deadline) : t("None", "دون موعد")}</dd>
        </div>
        {terms.start_date && (
          <div>
            <dt>{l(TERM_NAMES.start_date)}</dt>
            <dd>{date(terms.start_date)}</dd>
          </div>
        )}
        {terms.estimated_minutes !== null && (
          <div>
            <dt>{l(TERM_NAMES.estimated_minutes)}</dt>
            <dd>{l(duration(terms.estimated_minutes * 60))}</dd>
          </div>
        )}
        {terms.priority && (
          <div>
            <dt>{l(TERM_NAMES.priority)}</dt>
            <dd>{priority(terms.priority)}</dd>
          </div>
        )}
        {request.tracked_seconds > 0 && (
          <div>
            <dt>{t("Tracked time", "الوقت المسجّل")}</dt>
            <dd>{l(duration(request.tracked_seconds))}</dd>
          </div>
        )}
        {terms.labels.length > 0 && (
          <div>
            <dt>{l(TERM_NAMES.labels)}</dt>
            <dd className="task-labels">
              {terms.labels.map((label) => (
                <Badge key={label}>
                  <span dir="auto">{label}</span>
                </Badge>
              ))}
            </dd>
          </div>
        )}
      </dl>
      {terms.description && (
        <Group icon={FileText} title={l(TERM_NAMES.description)}>
          <p className="task-text" dir="auto">
            {terms.description}
          </p>
        </Group>
      )}
      {scored.length > 0 && <MetricBars metrics={scored} />}
      {terms.checklist.length > 0 && (
        <Group icon={CheckSquare} title={l(TERM_NAMES.checklist)}>
          <ul className="request-steps">
            {terms.checklist.map((step, i) => (
              <li key={i} dir="auto">
                {step}
              </li>
            ))}
          </ul>
        </Group>
      )}
      {files}
    </div>
  );
}
