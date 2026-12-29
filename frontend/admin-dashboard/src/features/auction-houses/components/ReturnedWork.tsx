import { useState, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Mail, RotateCcw, ShieldAlert, Undo2 } from "../kit/icons";
import { Button, Face, Field } from "../kit/kit";
import { figure } from "../kit/lots";
import {
  assignmentBody,
  checkAssignment,
  limitState,
  type Draft,
  type ErrorField,
} from "../model/task-form";
import { explain } from "../model/messages";
import { failBody, reasonProblem } from "../model/strikes";
import { HouseError, type HouseCard, type Returned, type TaskDetail } from "../model/types";
import { useAuctionActions, useTaskActions, useTaskForm } from "../queries/tasks";
import { FailedWith, useAuction } from "./AuctionLayout";
import { PanelForm, PanelWaiting, useRefusals } from "./panel-form";

/** Ending someone's work. What is lost and what stays is said before the reason is asked for. */
export function TakeBackForm({
  house,
  task,
  reason,
  setReason,
  back,
}: {
  house: HouseCard;
  task: TaskDetail;
  reason: string;
  setReason: (reason: string) => void;
  back: () => void;
}) {
  const { t, l, points } = useText();
  const { notify } = useAuction();
  const { fail } = useTaskActions(house.id);
  const form = useTaskForm(house.id, task.id);
  const { attempt, refused, show, clear, refuse } = useRefusals(() => false);
  const { holder } = task;
  if (!holder)
    return (
      <PanelForm
        title={t("Nobody holds this task", "لا أحد ينفّذ هذه المهمة")}
        attempt={0}
        back={back}
      >
        <p>
          {t(
            "It already came back, so there is nothing to take back.",
            "عادت المهمة بالفعل، فلا يوجد ما يُسترجع.",
          )}
        </p>
      </PanelForm>
    );
  if (form.isPending) return <PanelWaiting />;
  // The rule can differ for this one task. The server has the last word when this copy is old or could not be read.
  const asked = refused.code === "FIELD_REQUIRED";
  const required = asked || form.data?.settings["failure.reason_required"] !== false;
  const problem = reasonProblem(reason, required);
  const shared = task.shares.helpers.some((one) => one.now);
  return (
    <PanelForm
      danger
      look="takeback"
      title={t(`Take the work back from ${holder.name}`, `استرجع العمل من ${holder.name}`)}
      attempt={attempt}
      error={asked ? undefined : refused.general}
      back={back}
      submit={t("Take the work back", "استرجع العمل")}
      busyText={t("Taking it back", "جارٍ الاسترجاع")}
      keep={t("Leave it with them", "اترك العمل لديه")}
      onSubmit={async () => {
        clear();
        if (problem) return show();
        try {
          await fail.mutateAsync({ taskId: task.id, body: failBody(reason) });
          notify({
            title: t("The work is back with you", "عاد العمل إليك"),
            body: task.title,
            house,
          });
          back();
        } catch (error) {
          refuse(error);
        }
      }}
    >
      <ul className="losses">
        <li>
          <b className="num">0</b>
          <span>
            {t("points posted.", "نقطة تُسجّل.")}{" "}
            {task.points === null
              ? t("The agreed points are not given.", "لا تُمنح النقاط المتفق عليها.")
              : t(
                  `The ${points(task.points)} agreed are not given${shared ? " to anyone" : ""}.`,
                  `لا تُمنح ${points(task.points)} المتفق عليها${shared ? " لأي شخص" : ""}.`,
                )}
          </span>
        </li>
        <li>
          <RotateCcw size={32} />
          <span>
            {t(
              "The task comes back to you with its files and comments. Time already tracked stays.",
              "تعود المهمة إليك بملفاتها وتعليقاتها. يبقى الوقت المسجّل كما هو.",
            )}
          </span>
        </li>
        <li>
          <ShieldAlert size={32} />
          <span>
            {t(
              "No strike is given. That is a separate decision.",
              "لا يُعطى أي إنذار. هذا قرار منفصل.",
            )}
          </span>
        </li>
      </ul>
      <Field
        label={
          required
            ? t("Why it did not work out", "لماذا لم يكتمل العمل")
            : t("Why it did not work out (optional)", "لماذا لم يكتمل العمل (اختياري)")
        }
        hint={t(`${holder.name} reads this.`, `سيقرأ ${holder.name} هذا السبب.`)}
        error={attempt && problem ? l(problem) : undefined}
      >
        {(id, note) => (
          <textarea
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(attempt && problem)}
            aria-required={required}
            className="input"
            rows={3}
            dir="auto"
            value={reason}
            onChange={(event) => {
              clear();
              setReason(event.target.value);
            }}
          />
        )}
      </Field>
    </PanelForm>
  );
}

/** Work that came back: who had it, who bid before, and the ways on. `edit` and `publish` are the task's own
 *  buttons, left out when this reader may not. */
export function CameBack({
  house,
  task,
  returned,
  strike,
  draft,
  set,
  edit,
  publish,
  onGiven,
}: {
  house: HouseCard;
  task: TaskDetail;
  returned: Returned;
  strike: ReactNode;
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  edit: ReactNode;
  publish: ReactNode;
  onGiven: () => void;
}) {
  const { t, day } = useText();
  return (
    <section className="cameback" aria-label={t("Work that came back", "عمل عاد إليك")}>
      <div className="cameback-note">
        <Undo2 size={22} />
        <p>
          <strong>
            {t(
              `${returned.person.name} did not finish this.`,
              `لم يُنهِ ${returned.person.name} هذا العمل.`,
            )}
          </strong>{" "}
          {returned.reason && (
            <span className="cameback-why" dir="auto">
              {returned.reason}
            </span>
          )}
          <small>
            {returned.by
              ? t(
                  `Taken back by ${returned.by}, ${day(returned.at)}`,
                  `استرجعه ${returned.by}، ${day(returned.at)}`,
                )
              : t(`Taken back ${day(returned.at)}`, `استُرجع ${day(returned.at)}`)}
          </small>
        </p>
        {strike}
      </div>
      {returned.sealed && <OldPrice house={house} task={task} />}
      {task.can.assign && (
        <GiveAgain
          house={house}
          task={task}
          returned={returned}
          draft={draft}
          set={set}
          onGiven={onGiven}
        />
      )}
      {(edit || publish) && (
        <div className="row">
          {edit}
          {publish}
        </div>
      )}
    </section>
  );
}

/** For a manager who could bid on it if it is published again: its old price and bids stay closed until they choose
 *  to read them, as in a live auction. */
function OldPrice({ house, task }: { house: HouseCard; task: TaskDetail }) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const { openReturned } = useAuctionActions(task.id);
  const [error, setError] = useState<string>();
  const busy = openReturned.isPending;
  const read = async () => {
    if (busy) return;
    setError(undefined);
    try {
      await openReturned.mutateAsync();
      notify({
        title: t("Earlier points and bids opened", "فُتحت النقاط والعروض السابقة"),
        body: t("You can no longer bid on this task.", "لم يعد بإمكانك التقديم على هذه المهمة."),
        house,
      });
    } catch (caught) {
      setError(l(explain(caught)));
    }
  };
  return (
    <div
      className="sealed oldprice"
      role="group"
      aria-label={t("Earlier points and bids", "النقاط والعروض السابقة")}
    >
      <p>
        {t(
          "If this is published again you may bid on it yourself, so its earlier points and bids stay closed to you. You can still give it to someone, or publish it.",
          "إذا طُرحت هذه المهمة من جديد فقد تقدّم عليها بنفسك، لذلك تبقى نقاطها وعروضها السابقة مغلقة أمامك. ما زال بإمكانك إسنادها أو طرحها.",
        )}
      </p>
      <button
        type="button"
        className="btn btn-solid sealed-read"
        aria-disabled={busy}
        aria-busy={busy}
        onClick={() => void read()}
      >
        <Mail size={18} />
        <span>
          <strong>
            {busy
              ? t("Opening them", "جارٍ الفتح")
              : t("Read the earlier points and bids", "اقرأ النقاط والعروض السابقة")}
          </strong>
          <small>
            {t("Ends your chance to bid on this task", "ينهي فرصتك في التقديم على هذه المهمة")}
          </small>
        </span>
      </button>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const ASKS: ErrorField[] = ["person", "points", "reason"];
function GiveAgain({
  house,
  task,
  returned,
  draft,
  set,
  onGiven,
}: {
  house: HouseCard;
  task: TaskDetail;
  returned: Returned;
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  onGiven: () => void;
}) {
  const { t, l, date, points } = useText();
  const { notify } = useAuction();
  const { assign } = useTaskActions(house.id);
  const form = useTaskForm(house.id, task.id);
  const { attempt, refused, show, clear, refuse } = useRefusals((field) => ASKS.includes(field));
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  if (!form.data)
    return form.isPending ? (
      <PanelWaiting />
    ) : (
      <FailedWith error={form.error} onRetry={() => void form.refetch()} />
    );
  const { settings, members } = form.data;
  const chosen = members.find((one) => one.id === draft.personId);
  const reasonNeeded = reasonFor !== null && reasonFor === draft.personId;
  const asksWhy = Boolean(chosen && limitState(settings, chosen) === "warn") || reasonNeeded;
  const problems = () => checkAssignment(draft, { settings, members, reasonNeeded });
  const errors = { ...(attempt ? problems() : {}), ...refused.errors };
  const change = (next: Partial<Draft>) => {
    clear();
    set(next);
  };
  const half = settings["points.precision"] === "half";
  const canTake = (id: string) => {
    const member = members.find((one) => one.id === id);
    return Boolean(member && !member.is_you && limitState(settings, member) !== "block");
  };
  return (
    <PanelForm
      look="cameback-form"
      attempt={attempt}
      error={refused.general}
      submit={
        chosen
          ? t(`Give it to ${chosen.name}`, `امنحه إلى ${chosen.name}`)
          : t("Give the work", "امنح العمل")
      }
      busyText={t("Saving", "جارٍ الحفظ")}
      onSubmit={async () => {
        clear();
        if (Object.keys(problems()).length) return show();
        try {
          const saved = await assign.mutateAsync({ taskId: task.id, body: assignmentBody(draft) });
          notify({
            title: t("Work given", "مُنح العمل"),
            body:
              saved.holder && saved.points !== null
                ? t(
                    `${saved.holder.name} holds it for ${points(saved.points)}.`,
                    `ينفّذه ${saved.holder.name} مقابل ${points(saved.points)}.`,
                  )
                : undefined,
            house,
          });
          onGiven();
        } catch (error) {
          if (error instanceof HouseError && error.code === "LIMIT_REASON_REQUIRED")
            setReasonFor(draft.personId);
          refuse(error);
          void form.refetch();
        }
      }}
    >
      {returned.earlier.length > 0 && (
        <>
          <h3>{t("Give it to someone who bid before", "امنحه لمن سبق أن قدّم")}</h3>
          <ul className="earlier">
            {returned.earlier.map((bid) => {
              const able = canTake(bid.person.id);
              const facts = [
                bid.had_it && t("had it before", "كان لديه من قبل"),
                bid.deadline && t(`by ${date(bid.deadline)}`, `حتى ${date(bid.deadline)}`),
                bid.unit_points !== null &&
                  t(`${figure(bid.unit_points)} each`, `${figure(bid.unit_points)} للوحدة`),
                !bid.still_member
                  ? t("no longer in this house", "لم يعد ضمن الدار")
                  : bid.at_limit && t("at the limit of open tasks", "بلغ حد المهام المفتوحة"),
                bid.banned && t("cannot bid", "لا يستطيع التقديم"),
              ].filter(Boolean);
              return (
                <li key={bid.person.id}>
                  <button
                    type="button"
                    aria-pressed={draft.personId === bid.person.id}
                    disabled={!able}
                    onClick={() => change({ personId: bid.person.id, points: String(bid.points) })}
                  >
                    <Face who={bid.person} size={44} />
                    <span>
                      <bdi>{bid.person.name}</bdi>
                      {facts.length > 0 && <small>{facts.join(t(", ", "، "))}</small>}
                    </span>
                    <b className="num">
                      <span aria-hidden="true">{figure(bid.points)}</span>
                      <span className="sr">{points(bid.points)}</span>
                    </b>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {returned.earlier.length === 0 && <h3>{t("Give it to someone", "امنحه لأحد الأعضاء")}</h3>}
      <div className="cameback-give">
        <Field label={t("Person", "الشخص")} error={errors.person && l(errors.person)}>
          {(id, note) => (
            <select
              id={id}
              aria-describedby={note}
              aria-invalid={Boolean(errors.person)}
              aria-required
              className="input"
              value={draft.personId ?? ""}
              onChange={(event) => change({ personId: event.target.value || null })}
            >
              <option value="">{t("Choose a person", "اختر شخصًا")}</option>
              {members.map((one) => {
                const at = limitState(settings, one);
                const notes = [
                  one.is_you && t("you", "أنت"),
                  at !== "ok" && t("at the limit", "بلغ الحد"),
                  one.banned && t("banned from bidding", "محظور من التقديم"),
                ].filter(Boolean);
                return (
                  <option key={one.id} value={one.id} disabled={one.is_you || at === "block"}>
                    {one.name}
                    {notes.length > 0 && ` (${notes.join(t(", ", "، "))})`}
                  </option>
                );
              })}
            </select>
          )}
        </Field>
        <Field label={t("Points", "النقاط")} error={errors.points && l(errors.points)}>
          {(id, note) => (
            <input
              id={id}
              aria-describedby={note}
              aria-invalid={Boolean(errors.points)}
              aria-required
              className="input num"
              inputMode={half ? "decimal" : "numeric"}
              autoComplete="off"
              value={draft.points}
              onChange={(event) => change({ points: event.target.value })}
            />
          )}
        </Field>
      </div>
      {chosen && asksWhy && (
        <Field
          label={t(
            `Why should ${chosen.name} take one more?`,
            `لماذا تُسند مهمة إضافية إلى ${chosen.name}؟`,
          )}
          error={errors.reason && l(errors.reason)}
          hint={t(
            "Kept with the assignment. Only managers and admins see it.",
            "يُحفظ مع قرار الإسناد ولا يراه إلا المديرون والمسؤولون.",
          )}
        >
          {(id, note) => (
            <textarea
              id={id}
              aria-describedby={note}
              aria-invalid={Boolean(errors.reason)}
              aria-required
              className="input"
              rows={2}
              dir="auto"
              value={draft.reason}
              onChange={(event) => change({ reason: event.target.value })}
            />
          )}
        </Field>
      )}
    </PanelForm>
  );
}
