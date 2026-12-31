import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import {
  BadgeCheck,
  CalendarDays,
  Coins,
  FileText,
  SlidersHorizontal,
  TriangleAlert,
} from "../kit/icons";
import { Button, Field } from "../kit/kit";
import { visible } from "../model/settings";
import { fieldMode, type Draft, type FormSettings } from "../model/task-form";
import {
  ACCEPTORS,
  answerBody,
  changedRules,
  checkAnswer,
  goesBack,
  lostMetrics,
  requestRules,
  rulesAt,
  setRule,
  type Answer,
} from "../model/task-requests";
import type { AnswerBody, ManagedRequest, SettingValue } from "../model/types";
import { useDirectory } from "../queries/houses";
import { useCatalogue } from "../queries/settings";
import { ListInput, focusFirstError } from "./form-parts";
import { Control } from "./settings/controls";
import {
  DatesFields,
  DescriptionField,
  EstimateField,
  LabelsField,
  MetricsField,
  PriorityField,
  TitleField,
  shows,
} from "./task-fields";
import { AcceptanceField } from "./terms-fields";

const Part = ({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) => (
  <section>
    <h3 className="section-title">
      <span className="section-icon">{icon}</span>
      {title}
    </h3>
    {children}
  </section>
);

/** Everything a manager may change before agreeing: the points first, then the work, who accepts it and its rules. */
export function AnswerForm({
  request,
  settings,
  value,
  onChange,
  asked,
  busy,
  blocked,
  reasonNeeded,
  refused,
  onInvalid,
  onSend,
  onBack,
}: {
  request: ManagedRequest;
  settings: FormSettings;
  value: Answer;
  onChange: (next: Answer) => void;
  /** They tried to send, so what is wrong is marked. */
  asked: boolean;
  busy: boolean;
  blocked: boolean;
  reasonNeeded: boolean;
  refused: string | null;
  onInvalid: () => void;
  onSend: (body: AnswerBody) => void;
  onBack: () => void;
}) {
  const { t, l } = useText();
  const root = useRef<HTMLFormElement>(null);
  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>(asked ? '[aria-invalid="true"]' : "input")
      ?.focus(); /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  const catalogue = useCatalogue();
  const directory = useDirectory();
  const { draft, rules } = value;
  const problems = checkAnswer(request, value, settings, reasonNeeded);
  const errors = asked ? problems : {};
  const set = (change: Partial<Draft>) => onChange({ ...value, draft: { ...draft, ...change } });
  const rule = (key: string, next: SettingValue) =>
    onChange({ ...value, rules: setRule(rules, settings, key, next) });
  const name = request.person?.name ?? t("the employee", "الموظف");
  const shared = { draft, set, errors, settings };
  const valid = Object.keys(problems).length === 0;
  const back = !valid || goesBack(request, answerBody(request, value, settings), settings);
  const lost = lostMetrics(request, settings);
  const at = rulesAt(rules, settings);
  const items = catalogue.data
    ? requestRules(catalogue.data).filter(
        (item) => item.key in settings && visible(item, catalogue.data, at, {}),
      )
    : [];
  const changed = changedRules(rules, settings).filter((key) => key !== ACCEPTORS).length;

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (busy || blocked) return;
    if (!valid) {
      onInvalid();
      return void requestAnimationFrame(() => focusFirstError(root.current));
    }
    onSend(answerBody(request, value, settings));
  };
  return (
    <form ref={root} className="answer-form" noValidate onSubmit={send}>
      <Part icon={<Coins size={19} />} title={t("Points", "النقاط")}>
        <Field
          label={t("Points for this work (required)", "نقاط هذا العمل (إلزامي)")}
          error={errors.points && l(errors.points)}
          hint={
            request.asked_points === null
              ? t(`${name} asked for no number.`, `لم يحدد ${name} رقمًا.`)
              : t(
                  `${name} asked for ${request.asked_points.toLocaleString("en-GB")}.`,
                  `الرقم المطلوب من ${name}: ${request.asked_points.toLocaleString("en-GB")}.`,
                )
          }
        >
          {(id, note) => (
            <input
              id={id}
              aria-describedby={note}
              aria-required
              aria-invalid={Boolean(errors.points)}
              className="input num ask-points"
              autoComplete="off"
              inputMode={settings["points.precision"] === "half" ? "decimal" : "numeric"}
              value={draft.points}
              onChange={(event) => set({ points: event.target.value })}
            />
          )}
        </Field>
        {reasonNeeded && (
          <div className="over-limit">
            <Field
              label={t("Reason for going over the limit (required)", "سبب تجاوز الحد (إلزامي)")}
              error={errors.reason && l(errors.reason)}
              hint={t(
                `${name} is already at the open-task limit of this house.`,
                `بلغ ${name} حد المهام المفتوحة في هذه الدار.`,
              )}
            >
              {(id, note) => (
                <textarea
                  id={id}
                  aria-describedby={note}
                  aria-required
                  aria-invalid={Boolean(errors.reason)}
                  className="input"
                  rows={2}
                  dir="auto"
                  maxLength={1000}
                  value={value.reason}
                  onChange={(event) => onChange({ ...value, reason: event.target.value })}
                />
              )}
            </Field>
          </div>
        )}
      </Part>
      <Part icon={<FileText size={19} />} title={t("The task", "المهمة")}>
        <TitleField {...shared} />
        <DescriptionField {...shared} />
        {errors.attachments && (
          <p className="field-error" role="alert">
            {t(
              "This house requires a photo or file on every task, and this request has none. Decline it and ask for one.",
              "تشترط هذه الدار صورة أو ملفًا لكل مهمة، ولا يوجد في هذا الطلب شيء منها. ارفضه واطلب إرفاق ملف.",
            )}
          </p>
        )}
        {shows(settings, "checklist") && (
          <Field
            label={
              fieldMode(settings, "checklist") === "required"
                ? t("Steps to tick off (required)", "خطوات تُعلَّم عند إنجازها (إلزامي)")
                : t("Steps to tick off", "خطوات تُعلَّم عند إنجازها")
            }
            error={errors.checklist && l(errors.checklist)}
          >
            {(id, note) => (
              <ListInput
                id={id}
                describedBy={note}
                invalid={Boolean(errors.checklist)}
                limit={500}
                add={t("Add step", "أضف خطوة")}
                items={draft.checklist}
                text={draft.checkText}
                onChange={(checklist, checkText) => set({ checklist, checkText })}
              />
            )}
          </Field>
        )}
      </Part>
      {["deadline", "estimate", "priority", "labels", "metrics"].some((field) =>
        shows(settings, field as "deadline"),
      ) && (
        <Part
          icon={<CalendarDays size={19} />}
          title={t("Dates and details", "المواعيد والتفاصيل")}
        >
          <DatesFields {...shared} />
          <EstimateField {...shared} />
          <PriorityField {...shared} />
          <LabelsField {...shared} />
          <MetricsField {...shared} />
          {lost.length > 0 && (
            <p className="limit-note">
              <TriangleAlert size={16} />
              {t(
                `This house no longer uses ${lost.map((one) => l(one.name)).join(", ")}, so that score is left out.`,
                `لم تعد هذه الدار تستخدم ${lost.map((one) => l(one.name)).join("، ")}، لذلك يُحذف تقييمه.`,
              )}
            </p>
          )}
        </Part>
      )}
      <Part icon={<BadgeCheck size={19} />} title={t("Who accepts the work", "من يقبل العمل")}>
        <AcceptanceField
          settings={settings}
          rules={
            ACCEPTORS in rules ? { [ACCEPTORS]: { value: rules[ACCEPTORS]!, scope: "task" } } : {}
          }
          setRule={rule}
        />
        {errors.acceptors && (
          <p className="field-error" role="alert" data-invalid>
            {l(errors.acceptors)}
          </p>
        )}
      </Part>
      {items.length > 0 && (
        <details className="answer-rules">
          <summary>
            <SlidersHorizontal size={18} />
            {t("Rules for this task", "قواعد هذه المهمة")}
            <small>
              {changed
                ? t(`${changed} changed`, `عدد ما تغيّر: ${changed}`)
                : t("As the house has them", "كما هي في الدار")}
            </small>
          </summary>
          {items.map((item) => (
            <div key={item.key} className={`setting${item.key in rules ? " is-changed" : ""}`}>
              <div className="setting-text">
                <strong>{l(item.label)}</strong>
                {item.help && <p>{l(item.help)}</p>}
              </div>
              <div className="setting-control">
                <Control
                  item={item}
                  value={rules[item.key] ?? settings[item.key] ?? null}
                  onChange={(next) => rule(item.key, next)}
                  catalogue={catalogue.data!}
                  directory={directory.data}
                  invalid={false}
                />
                {item.key in rules && (
                  <Button kind="quiet" onClick={() => rule(item.key, settings[item.key] ?? null)}>
                    {t("Use the house's value", "استخدم قيمة الدار")}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </details>
      )}
      <section>
        <Field
          label={t("Note for the employee (optional)", "ملاحظة للموظف (اختياري)")}
          error={errors.note && l(errors.note)}
        >
          {(id, note) => (
            <textarea
              id={id}
              aria-describedby={note}
              aria-invalid={Boolean(errors.note)}
              className="input"
              rows={2}
              dir="auto"
              maxLength={2000}
              value={value.note}
              onChange={(event) => onChange({ ...value, note: event.target.value })}
            />
          )}
        </Field>
        {blocked && (
          <p className="limit-note">
            <TriangleAlert size={16} />
            {t(
              "This house does not give more work to someone at the limit. They have to finish something first.",
              "لا تُسند هذه الدار عملًا إضافيًا لمن بلغ الحد. يجب إنهاء عمل آخر أولًا.",
            )}
          </p>
        )}
        {refused && (
          <p className="form-refused" role="alert">
            {refused}
          </p>
        )}
        <div className="row form-end">
          <Button kind="solid" type="submit" aria-disabled={busy || blocked}>
            {busy
              ? t("Saving…", "جارٍ الحفظ…")
              : back
                ? t(`Send to ${name}`, `أرسل إلى ${name}`)
                : t("Agree as asked", "وافق كما هو")}
          </Button>
          <Button kind="quiet" onClick={onBack}>
            {t("Go back", "رجوع")}
          </Button>
        </div>
        <p className="hint mid" role="status">
          {back
            ? t(
                `${name} sees what changed and says yes or no.`,
                `يظهر ما تغيّر لـ ${name} مع خيار القبول أو الرفض.`,
              )
            : t(
                "Nothing is different from the request, so the work can start at once.",
                "لا يوجد اختلاف عن الطلب، لذلك يمكن بدء العمل فورًا.",
              )}
        </p>
      </section>
    </form>
  );
}
