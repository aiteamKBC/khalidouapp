import { useId } from "react";
import { useText } from "../kit/i18n";
import { Field } from "../kit/kit";
import {
  addDays,
  asksDeadline,
  asksReason,
  daysBetween,
  pointsRange,
  readPoints,
  stepPoints,
} from "../model/auctions";
import { useRequired, type Writing } from "./BidFields";

/** One price and one date for an ordinary task. */
export function BidSingle({
  writing: { lot, draft, today, set, problem, leave },
}: {
  writing: Writing;
}) {
  const { t, date, count } = useText();
  const required = useRequired();
  const id = useId();
  const { form } = lot;
  const { low, high, step } = pointsRange(lot);
  const typed = readPoints(draft.points);
  const slides = lot.min_points !== null && high !== null && high > low;
  const pointsNote = problem("points");
  const shift = draft.deadline && lot.deadline ? daysBetween(lot.deadline, draft.deadline) : 0;
  const days = (n: number) => count(n, ["day", "days"], ["يوم واحد", "يومين", "أيام", "يومًا"]);
  const deadlineNote = !draft.deadline
    ? t(
        "The manager's date applies if this stays empty.",
        "يسري الموعد الأصلي إذا تُرك الحقل فارغًا.",
      )
    : shift === 0
      ? t(
          `${date(draft.deadline)}, the manager's date.`,
          `${date(draft.deadline)}، الموعد الأصلي للمهمة.`,
        )
      : shift < 0
        ? t(
            `${date(draft.deadline)}, ${days(-shift)} earlier than the manager's date.`,
            `${date(draft.deadline)}، قبل الموعد الأصلي بـ ${days(-shift)}.`,
          )
        : t(
            `${date(draft.deadline)}, ${days(shift)} later than the manager's date.`,
            `${date(draft.deadline)}، بعد الموعد الأصلي بـ ${days(shift)}.`,
          );
  const move = (by: 1 | -1) => {
    if (lot.deadline) set({ deadline: addDays(draft.deadline || lot.deadline, by) });
  };
  return (
    <>
      <div className="bid-points">
        <label htmlFor={`${id}-points`}>{t("I will do it for", "أنفّذها مقابل")}</label>
        <div className="stepper">
          <button
            type="button"
            aria-label={t("Fewer points", "نقاط أقل")}
            disabled={typed !== null && typed <= low}
            onClick={() => set({ points: stepPoints(draft.points, -1, lot) })}
          >
            −
          </button>
          <input
            data-field="points"
            id={`${id}-points`}
            className="num"
            inputMode={step === 1 ? "numeric" : "decimal"}
            autoComplete="off"
            maxLength={9}
            required
            value={draft.points}
            aria-invalid={Boolean(pointsNote)}
            aria-describedby={`${id}-points-note`}
            onBlur={() => leave("points")}
            onChange={(event) => set({ points: event.target.value })}
          />
          <button
            type="button"
            aria-label={t("More points", "نقاط أكثر")}
            disabled={typed !== null && high !== null && typed >= high}
            onClick={() => set({ points: stepPoints(draft.points, 1, lot) })}
          >
            +
          </button>
        </div>
        {slides && (
          <input
            type="range"
            aria-label={t("Points", "النقاط")}
            min={low}
            max={high}
            step={step}
            value={Math.min(high, Math.max(low, typed ?? low))}
            onChange={(event) => set({ points: event.target.value })}
          />
        )}
        <p
          id={`${id}-points-note`}
          className={pointsNote ? "field-error" : "range-ends"}
          role={pointsNote ? "alert" : undefined}
        >
          {pointsNote ?? (
            <>
              {lot.min_points !== null && (
                <span>{t(`Lowest ${lot.min_points}`, `الأدنى ${lot.min_points}`)}</span>
              )}
              {lot.max_points !== null && (
                <span>{t(`Highest ${lot.max_points}`, `الأقصى ${lot.max_points}`)}</span>
              )}
              {lot.min_points === null && lot.max_points === null && (
                <span>
                  {t("No limits are set for this task.", "لا حدود للنقاط في هذه المهمة.")}
                </span>
              )}
            </>
          )}
        </p>
      </div>
      {asksDeadline(lot) && (
        <Field
          label={required(form.deadline, "I will deliver by", "موعد تسليمي")}
          hint={deadlineNote}
          error={problem("deadline")}
        >
          {(field, note) => (
            <div className="stepper stepper-small">
              <button
                type="button"
                aria-label={t("One day earlier", "أبكر بيوم")}
                disabled={draft.deadline !== "" && draft.deadline <= today}
                onClick={() => move(-1)}
              >
                −
              </button>
              <input
                data-field="deadline"
                id={field}
                type="date"
                min={today}
                required={form.deadline === "required"}
                aria-describedby={note}
                aria-invalid={Boolean(problem("deadline"))}
                value={draft.deadline}
                onBlur={() => leave("deadline")}
                onChange={(event) => set({ deadline: event.target.value })}
              />
              <button
                type="button"
                aria-label={t("One day later", "أبعد بيوم")}
                onClick={() => move(1)}
              >
                +
              </button>
            </div>
          )}
        </Field>
      )}
      {asksReason(draft, lot) && (
        <Field
          label={t("Why this date", "سبب هذا الموعد")}
          hint={t("The manager reads it before choosing.", "يُقرأ هذا السبب قبل الاختيار.")}
          error={problem("reason")}
        >
          {(field, note) => (
            <textarea
              data-field="reason"
              id={field}
              aria-describedby={note}
              aria-invalid={Boolean(problem("reason"))}
              required
              className="input"
              rows={2}
              dir="auto"
              maxLength={1000}
              value={draft.reason}
              onBlur={() => leave("reason")}
              onChange={(event) => set({ reason: event.target.value })}
            />
          )}
        </Field>
      )}
    </>
  );
}
