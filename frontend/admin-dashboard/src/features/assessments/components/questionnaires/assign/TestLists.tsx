// What happens, or happened, to each chosen test: assigned, published,
// skipped (already assigned) and refused, each with its reason.
import { Link } from "@tanstack/react-router";
import { Check, CircleSlash, Send, SkipForward } from "lucide-react";
import type { ReactNode } from "react";
import type { AssignStrings } from "../../../i18n/questionnaires-assign-en";
import type { Outcome } from "../../../model/schedules";
import { useAssessmentAccess } from "../../../queries/access";

function Group({
  tone,
  icon,
  title,
  hint,
  children,
}: {
  tone: "good" | "plain" | "bad";
  icon: ReactNode;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="qs-group" data-tone={tone}>
      <h3>
        {icon}
        {title}
      </h3>
      {hint ? <p>{hint}</p> : null}
      <ul>{children}</ul>
    </section>
  );
}

export function TestLists({
  t,
  lists,
  before = false,
  schedule = false,
}: {
  t: AssignStrings;
  lists: Outcome;
  /** True in a preview: nothing has been saved yet. */
  before?: boolean;
  /** The tests went into a schedule, not straight to people. */
  schedule?: boolean;
}) {
  const s = t.lists;
  const isHr = Boolean(useAssessmentAccess().data?.is_hr);
  const reason = (line: { code?: string; reason?: string }) =>
    t.refusal[line.code ?? ""] ?? line.reason ?? "";
  const icon = "h-4 w-4 shrink-0";
  return (
    <div className="grid gap-3">
      {lists.assigned.length > 0 ? (
        <Group
          tone="good"
          icon={<Check className={icon} aria-hidden="true" />}
          title={(schedule ? s.added : s.assigned)(lists.assigned.length)}
        >
          {lists.assigned.map((line) => (
            <li key={line.id}>
              <b>{line.title || s.aTest}</b>
            </li>
          ))}
        </Group>
      ) : null}
      {lists.published.length > 0 ? (
        <Group
          tone="good"
          icon={<Send className={icon} aria-hidden="true" />}
          title={(before ? s.toPublish : s.published)(lists.published.length)}
          hint={before ? s.toPublishHint : undefined}
        >
          {lists.published.map((line) => (
            <li key={line.id}>
              <b>{line.title || s.aTest}</b>
            </li>
          ))}
        </Group>
      ) : null}
      {lists.skipped.length > 0 ? (
        <Group
          tone="plain"
          icon={<SkipForward className={icon} aria-hidden="true" />}
          title={s.skipped(lists.skipped.length)}
          hint={s.skippedHint}
        >
          {lists.skipped.map((line) => (
            <li key={line.id}>
              <b>{line.title || s.aTest}</b>
            </li>
          ))}
        </Group>
      ) : null}
      {lists.refused.length > 0 ? (
        <Group
          tone="bad"
          icon={<CircleSlash className={icon} aria-hidden="true" />}
          title={(schedule ? s.notAdded : s.refused)(lists.refused.length)}
          hint={lists.assigned.length > 0 || before ? s.refusedHint : undefined}
        >
          {lists.refused.map((line) => (
            <li key={line.id}>
              <b>{line.title || s.aTest}</b>
              <span>{reason(line)}</span>
              {line.code === "care_missing" ? (
                isHr ? (
                  <Link
                    to="/assessments/settings"
                    search={{ tab: "questionnaires" }}
                    className="underline underline-offset-4"
                  >
                    {s.careLink}
                  </Link>
                ) : (
                  <span>{t.needsHr}</span>
                )
              ) : null}
              {line.problems.length > 0 ? (
                // The editor's own problem texts, in the server's words.
                <ul dir="auto">
                  {line.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </Group>
      ) : null}
    </div>
  );
}
