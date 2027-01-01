import type { ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Badge, Button, Choice, Face, Field } from "../kit/kit";
import {
  PRIORITIES,
  changesAgreed,
  fieldMode,
  limitState,
  metricsIn,
  type Draft,
  type ErrorField,
  type FormErrors,
  type FormField,
  type FormSettings,
  type Rules,
} from "../model/task-form";
import type { Member, Name, Priority } from "../model/types";
import { BannedBadge } from "./BannedBadge";
import { Group, ListInput, PickList } from "./form-parts";

/** The fields a new task and an edited task share, so both ask the same way. */
export type FieldsProps = {
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  errors: FormErrors;
  settings: FormSettings;
  rules?: Rules;
};
export const PRIORITY_NAME: Record<Priority, Name> = {
  low: { en: "Low", ar: "منخفضة" },
  medium: { en: "Medium", ar: "متوسطة" },
  high: { en: "High", ar: "عالية" },
  urgent: { en: "Urgent", ar: "عاجلة" },
};
export const shows = (settings: FormSettings, field: FormField) =>
  fieldMode(settings, field) !== "off";

function useField(errors: FormErrors, settings: FormSettings) {
  const { t, l } = useText();
  return {
    error: (field: ErrorField) => (errors[field] ? l(errors[field]) : undefined),
    named: (field: FormField | null, name: string) =>
      field === null || fieldMode(settings, field) === "required"
        ? t(`${name} (required)`, `${name} (إلزامي)`)
        : name,
  };
}

export function TitleField({ draft, set, errors, settings }: FieldsProps) {
  const { t } = useText();
  const { error, named } = useField(errors, settings);
  return (
    <Field label={named(null, t("Title", "العنوان"))} error={error("title")}>
      {(id, note) => (
        <input
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(errors.title)}
          aria-required
          maxLength={255}
          className="input input-title"
          dir="auto"
          value={draft.title}
          onChange={(e) => set({ title: e.target.value })}
        />
      )}
    </Field>
  );
}
export function DescriptionField({ draft, set, errors, settings }: FieldsProps) {
  const { t } = useText();
  const { error, named } = useField(errors, settings);
  if (!shows(settings, "description")) return null;
  const left = 1000 - draft.description.trim().length;
  return (
    <Field
      label={named("description", t("Description", "الوصف"))}
      error={error("description")}
      hint={
        left < 100
          ? left >= 0
            ? t(`${left} letters left`, `يتبقى ${left} حرف`)
            : t(`${-left} letters over the limit`, `تجاوزت الحد بمقدار ${-left} حرف`)
          : undefined
      }
    >
      {(id, note) => (
        <textarea
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(errors.description)}
          className="input"
          rows={4}
          dir="auto"
          value={draft.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      )}
    </Field>
  );
}
export function LabelsField({ draft, set, errors, settings }: FieldsProps) {
  const { t } = useText();
  const { error, named } = useField(errors, settings);
  if (!shows(settings, "labels")) return null;
  return (
    <Field label={named("labels", t("Labels", "التصنيفات"))} error={error("labels")}>
      {(id, note) => (
        <ListInput
          id={id}
          describedBy={note}
          invalid={Boolean(errors.labels)}
          chips
          limit={40}
          add={t("Add label", "أضف تصنيفًا")}
          items={draft.labels}
          text={draft.labelText}
          onChange={(labels, labelText) => set({ labels, labelText })}
        />
      )}
    </Field>
  );
}
export function PriorityField({ draft, set, errors, settings }: FieldsProps) {
  const { t, l } = useText();
  const { error, named } = useField(errors, settings);
  if (!shows(settings, "priority")) return null;
  const label = named("priority", t("Priority", "الأولوية"));
  return (
    <Group label={label} error={error("priority")}>
      <Choice
        label={label}
        value={draft.priority ?? "none"}
        onChange={(value) => set({ priority: value === "none" ? null : value })}
        options={[
          { value: "none", label: t("None", "بدون") },
          ...PRIORITIES.map((value) => ({ value, label: l(PRIORITY_NAME[value]) })),
        ]}
      />
    </Group>
  );
}

/** Scores inform people about the task. One left alone stays unscored and is not sent. */
export function MetricsField({
  draft,
  set,
  errors,
  settings,
  rules,
  closed,
  children,
}: FieldsProps & { closed?: boolean; children?: ReactNode }) {
  const { t, l } = useText();
  const { error, named } = useField(errors, settings);
  if (!shows(settings, "metrics")) return null;
  const metrics = metricsIn(settings, rules).filter((metric) => metric.active);
  const score = (id: string, value: number | null) => {
    const scores = { ...draft.scores };
    if (value === null) delete scores[id];
    else scores[id] = value;
    set({ scores });
  };
  return (
    <Group
      label={named("metrics", t("Score from 0 to 10", "قيّم من 0 إلى 10"))}
      error={error("metrics")}
      hint={t(
        "Scores describe the task. They never change its points.",
        "التقييم يصف المهمة ولا يغيّر نقاطها.",
      )}
    >
      {metrics.length > 0 && (
        <div className="scores">
          {metrics.map((metric) => {
            const value = draft.scores[metric.id];
            const name = l(metric.name);
            return (
              <div key={metric.id} className="score">
                <span aria-hidden="true" dir="auto">
                  {name}
                </span>
                <input
                  type="range"
                  disabled={closed}
                  min={0}
                  max={10}
                  step={1}
                  value={value ?? 0}
                  aria-label={name}
                  data-unset={value === undefined || undefined}
                  aria-valuetext={
                    value === undefined
                      ? t("Not scored", "بدون تقييم")
                      : t(`${value} out of 10`, `${value} من 10`)
                  }
                  onChange={(e) => score(metric.id, Number(e.target.value))}
                  // Zero is where the slider rests, so pressing it there has to count as choosing zero.
                  onPointerUp={(e) => score(metric.id, Number(e.currentTarget.value))}
                  onKeyUp={(e) => {
                    if (/^(Arrow|Home|Page)/.test(e.key))
                      score(metric.id, Number(e.currentTarget.value));
                  }}
                />
                <output className="num" aria-hidden="true">
                  {value ?? "–"}
                </output>
                <Button
                  kind="quiet"
                  className="score-clear"
                  disabled={closed || value === undefined}
                  aria-label={t(`Clear the score for ${name}`, `مسح تقييم ${name}`)}
                  onClick={(e) => {
                    e.currentTarget.parentElement?.querySelector("input")?.focus();
                    score(metric.id, null);
                  }}
                >
                  {t("Clear", "مسح")}
                </Button>
              </div>
            );
          })}
        </div>
      )}
      {children}
    </Group>
  );
}

/** `closed`: this reader may not move the deadline. */
export function DatesFields({
  draft,
  set,
  errors,
  settings,
  closed,
}: FieldsProps & { closed?: boolean }) {
  const { t, date } = useText();
  const { error, named } = useField(errors, settings);
  if (!shows(settings, "deadline")) return null;
  const said = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? date(value) : undefined);
  return (
    <div className="pair">
      <Field label={t("Start date", "تاريخ البدء")} error={error("start")} hint={said(draft.start)}>
        {(id, note) => (
          <input
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(errors.start)}
            type="date"
            className="input"
            value={draft.start}
            onChange={(e) => set({ start: e.target.value })}
          />
        )}
      </Field>
      <Field
        label={named("deadline", t("Deadline", "موعد التسليم"))}
        error={error("deadline")}
        hint={said(draft.deadline)}
      >
        {(id, note) => (
          <input
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(errors.deadline)}
            type="date"
            disabled={closed}
            className="input"
            min={draft.start || undefined}
            value={draft.deadline}
            onChange={(e) => set({ deadline: e.target.value })}
          />
        )}
      </Field>
    </div>
  );
}
export function EstimateField({ draft, set, errors, settings }: FieldsProps) {
  const { t } = useText();
  const { error, named } = useField(errors, settings);
  if (!shows(settings, "estimate")) return null;
  return (
    <Field
      label={named("estimate", t("Expected hours", "الساعات المتوقعة"))}
      error={error("estimate")}
      hint={t("For example 2 or 1.5", "مثل 2 أو 1.5")}
    >
      {(id, note) => (
        <input
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(errors.estimate)}
          className="input num input-count"
          inputMode="decimal"
          autoComplete="off"
          value={draft.hours}
          onChange={(e) => set({ hours: e.target.value })}
        />
      )}
    </Field>
  );
}

type PersonProps = FieldsProps & {
  members: Member[];
  holderId?: string | null;
  reasonNeeded?: boolean;
};
/** Who gets the work. A person at the limit either needs a written reason or cannot be chosen. */
export function PersonField({
  draft,
  set,
  errors,
  settings,
  members,
  holderId,
  reasonNeeded,
}: PersonProps) {
  const { t, count } = useText();
  const { error, named } = useField(errors, settings);
  const limit = settings["work.max_open_tasks"];
  const chosen = members.find((member) => member.id === draft.personId);
  const state = chosen ? limitState(settings, chosen, chosen.id === holderId) : "ok";
  const who = named(null, t("Who will do it", "من سينفّذها"));
  return (
    <>
      <Group
        label={who}
        error={error("person")}
        hint={
          typeof limit === "number"
            ? t(
                `House limit: ${count(limit, ["open task", "open tasks"], ["", "", "", ""])} for one person.`,
                `حد الدار للشخص الواحد: ${count(limit, ["", ""], ["مهمة مفتوحة واحدة", "مهمتان مفتوحتان", "مهام مفتوحة", "مهمة مفتوحة"])}.`,
              )
            : undefined
        }
      >
        <PickList
          label={who}
          value={draft.personId ? [draft.personId] : []}
          onChange={([personId]) => set({ personId: personId ?? null })}
          search={t("Search people", "ابحث عن شخص")}
          none={t(
            "Nobody can take work in this house yet. Add a team with members in the house settings.",
            "لا يوجد من يمكنه العمل في هذه الدار بعد. أضف فريقًا به أعضاء من إعدادات الدار.",
          )}
          items={members.map((member) => {
            const at = limitState(settings, member, member.id === holderId);
            return {
              id: member.id,
              name: member.name,
              face: <Face who={member} size={34} />,
              disabled: at === "block" || (member.is_you && !member.can_assign_self),
              sub:
                member.is_you && !member.can_assign_self ? (
                  t(
                    "This is you. Nobody gives work to themselves, so another manager or an admin has to do it.",
                    "هذا حسابك. لا يُسند أحد العمل إلى نفسه، لذلك يتولى ذلك مدير آخر أو أحد المسؤولين.",
                  )
                ) : (
                  <>
                    {member.away && <strong>{t("On leave today · ", "في إجازة اليوم · ")}</strong>}
                    {(member.workload?.open ?? member.open_tasks) === 0
                      ? t("No open tasks", "لا مهام مفتوحة")
                      : count(
                          member.workload?.open ?? member.open_tasks,
                          ["open task", "open tasks"],
                          ["مهمة مفتوحة واحدة", "مهمتان مفتوحتان", "مهام مفتوحة", "مهمة مفتوحة"],
                        )}
                    {member.workload && member.workload.sized > 0 && (
                      <strong>
                        {t(
                          ` · Size ${member.workload.weight} across ${member.workload.sized} estimated`,
                          ` · حجم ${member.workload.weight} لعدد ${member.workload.sized} بتقدير`,
                        )}
                      </strong>
                    )}
                    {member.id === holderId &&
                      t(", holds this task now", "، ينفّذ هذه المهمة الآن")}
                    {member.banned &&
                      t(
                        ". Banned from bidding, but can be given work",
                        ". محظور من التقديم ويمكن إسناد العمل إليه",
                      )}
                  </>
                ),
              badge: (
                <>
                  {member.banned && <BannedBadge />}
                  {at !== "ok" && !(member.is_you && !member.can_assign_self) && (
                    <Badge tone={at === "block" ? "bad" : "warn"}>
                      {at === "block"
                        ? t("At the limit, cannot be chosen", "بلغ الحد ولا يمكن اختياره")
                        : t("At the limit", "بلغ الحد")}
                    </Badge>
                  )}
                </>
              ),
            };
          })}
        />
      </Group>
      {chosen && (state === "warn" || reasonNeeded) && (
        <div className="over-limit">
          <Field
            label={named(
              null,
              t(
                `Why should ${chosen.name} take one more?`,
                `لماذا تُسند مهمة إضافية إلى ${chosen.name}؟`,
              ),
            )}
            error={error("reason")}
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
                onChange={(e) => set({ reason: e.target.value })}
              />
            )}
          </Field>
        </div>
      )}
    </>
  );
}

/** The person, and for how many points. New points for the present holder take a written reason (`agreed` is what they
 *  hold it for now). */
export function AssignFields({
  agreed,
  whyNeeded,
  ...props
}: PersonProps & { agreed?: number | null; whyNeeded?: boolean }) {
  const { t, points } = useText();
  const { draft, set, errors, settings, holderId } = props;
  const { error, named } = useField(errors, settings);
  const half = settings["points.precision"] === "half";
  return (
    <>
      <PersonField {...props} />
      <Field
        label={named(null, t("Points for this task", "نقاط هذه المهمة"))}
        error={error("points")}
        hint={
          half
            ? t("Whole or half points", "نقاط صحيحة أو أنصافها")
            : t("Whole points", "نقاط صحيحة")
        }
      >
        {(id, note) => (
          <input
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(errors.points)}
            aria-required
            className="input num input-count"
            inputMode={half ? "decimal" : "numeric"}
            autoComplete="off"
            value={draft.points}
            onChange={(e) => set({ points: e.target.value })}
          />
        )}
      </Field>
      {(changesAgreed(draft, holderId, agreed) || whyNeeded) && (
        <Field
          label={named(
            null,
            agreed == null
              ? t("Why change the agreed points?", "لماذا تتغير النقاط المتفق عليها؟")
              : t(
                  `Why change the agreed ${points(agreed)}?`,
                  `لماذا يتغير الاتفاق على ${points(agreed)}؟`,
                ),
          )}
          error={error("why")}
          hint={t(
            "Kept in the task's history. Only managers and admins see it.",
            "يُحفظ في سجل المهمة ولا يراه إلا المديرون والمسؤولون.",
          )}
        >
          {(id, note) => (
            <textarea
              id={id}
              aria-describedby={note}
              aria-invalid={Boolean(errors.why)}
              aria-required
              className="input"
              rows={2}
              dir="auto"
              value={draft.why}
              onChange={(e) => set({ why: e.target.value })}
            />
          )}
        </Field>
      )}
    </>
  );
}
