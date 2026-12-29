import { useRef, useState, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Layers, Plus, Ruler, ScrollText, X } from "../kit/icons";
import { Button, Field, NameInputs, Switch } from "../kit/kit";
import { figure, useUnits } from "../kit/lots";
import {
  MAX_PARTS,
  checkTerms,
  costOf,
  kindOf,
  kindsIn,
  quantityOf,
  usesPoints,
  wholeBidsOf,
} from "../model/auction-terms";
import {
  emptyPart,
  type Draft,
  type ErrorField,
  type FormErrors,
  type FormSettings,
  type PartDraft,
  type Rules,
} from "../model/task-form";
import type { Kind, Name } from "../model/types";
import { Group } from "./form-parts";
import { shows } from "./task-fields";
import { PointsFields } from "./terms-fields";

const KINDS: Record<Kind, { name: Name; about: Name; look: string; mark: ReactNode }> = {
  single: {
    name: { en: "One task", ar: "مهمة واحدة" },
    about: { en: "One person wins it", ar: "يفوز بها شخص واحد" },
    look: "one",
    mark: <ScrollText size={30} />,
  },
  bulk: {
    name: { en: "Many of the same", ar: "كمية من الشيء نفسه" },
    about: { en: "Several people share the quantity", ar: "يتقاسم الكمية عدة أشخاص" },
    look: "bulk",
    mark: <Ruler size={30} />,
  },
  split: {
    name: { en: "In parts", ar: "على أجزاء" },
    about: { en: "Each part can go to someone else", ar: "قد يذهب كل جزء إلى شخص" },
    look: "parts",
    mark: <Layers size={30} />,
  },
};
/** One task, many of the same, or in parts. A house that offers only one kind asks nothing. */
export function KindPicker({
  draft,
  set,
  settings,
}: {
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  settings: FormSettings;
}) {
  const { t, l } = useText();
  const kinds = kindsIn(settings),
    value = kindOf(draft, settings);
  if (kinds.length < 2) return null;
  return (
    <div className="kinds" role="group" aria-label={t("Kind of task", "نوع المهمة")}>
      {kinds.map((kind) => (
        <button
          key={kind}
          type="button"
          aria-pressed={value === kind}
          onClick={() => set({ kind })}
        >
          <span className="kinds-mark" data-kind={KINDS[kind].look} aria-hidden="true">
            {KINDS[kind].mark}
          </span>
          <strong>{l(KINDS[kind].name)}</strong>
          <small>{l(KINDS[kind].about)}</small>
        </button>
      ))}
    </div>
  );
}

type Props = {
  draft: Draft;
  set: (change: Partial<Draft>) => void;
  errors: FormErrors;
  settings: FormSettings;
  rules: Rules;
  /** A lot cut from a larger task keeps its quantity. */
  fixed?: boolean;
};
/** What is offered and for how many points, asked in the way its kind needs. */
export function OfferFields(props: Props) {
  const { draft, errors, settings, rules } = props;
  // A box says what is wrong with it once the person has left it; submitting shows every one.
  const [visited, setVisited] = useState<ErrorField[]>([]);
  const found: FormErrors = visited.length ? checkTerms(draft, { settings, rules }) : {};
  const shown: FormErrors = {
    ...Object.fromEntries(visited.map((field) => [field, found[field]])),
    ...errors,
  };
  const leave = (field: ErrorField) => {
    if (!visited.includes(field)) setVisited([...visited, field]);
  };
  const kind = kindOf(draft, settings);
  if (kind === "bulk") return <BulkFields {...props} errors={shown} leave={leave} />;
  if (kind === "split")
    return (
      <PartsFields
        {...props}
        errors={shown}
        leave={leave}
        forget={() => setVisited(visited.filter((field) => !field.startsWith("part")))}
      />
    );
  return <PointsFields draft={draft} set={props.set} errors={errors} settings={settings} />;
}
type Asking = Props & { leave: (field: ErrorField) => void };

function BulkFields({ draft, set, errors, settings, leave, fixed }: Asking) {
  const { t, l } = useText();
  const { unit, least, most } = quantityOf(draft, settings);
  const low = usesPoints(settings, "minimum"),
    high = usesPoints(settings, "maximum");
  const box = (
    field: "units" | "min" | "max" | "least" | "most",
    label: string,
    value: string,
    hint?: string,
    decimal?: boolean,
  ) => (
    <Field
      label={field === "most" ? label : t(`${label} (required)`, `${label} (إلزامي)`)}
      error={errors[field] && l(errors[field])}
      hint={hint}
    >
      {(id, note) => (
        <input
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(errors[field])}
          aria-required={field !== "most"}
          readOnly={field === "units" && fixed}
          className="input num"
          inputMode={decimal ? "decimal" : "numeric"}
          autoComplete="off"
          value={value}
          onBlur={() => leave(field)}
          onChange={(event) => set({ [field]: event.target.value })}
        />
      )}
    </Field>
  );
  const counted = t("Counted in (required)", "وحدة العد (إلزامي)");
  return (
    <>
      <div className="pair">
        {box(
          "units",
          t("How many", "الكمية"),
          draft.units,
          fixed
            ? t(
                "Cut from a larger task, so this stays as it is.",
                "اقتُطعت من مهمة أكبر، لذلك لا تتغير.",
              )
            : undefined,
        )}
        <Group
          label={counted}
          error={errors.unit && l(errors.unit)}
          hint={t("As you write it after a number: 300 photos.", "كما تكتبها بعد الرقم: 300 صورة.")}
        >
          <span
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) leave("unit");
            }}
          >
            <NameInputs
              label={counted}
              value={unit}
              invalid={Boolean(errors.unit)}
              onChange={(next) => set({ unit: next })}
            />
          </span>
        </Group>
      </div>
      {low || high ? (
        <div className="pair">
          {low &&
            box(
              "min",
              t("Lowest points each", "أقل نقاط للوحدة"),
              draft.min,
              t("For example 0.15", "مثل 0.15"),
              true,
            )}
          {high &&
            box(
              "max",
              t("Highest points each", "أعلى نقاط للوحدة"),
              draft.max,
              t("For example 0.25", "مثل 0.25"),
              true,
            )}
        </div>
      ) : (
        <NoLimits />
      )}
      <div className="pair">
        {box("least", t("Least one person may take", "أقل كمية للشخص"), least)}
        {box(
          "most",
          t("Most one person may take", "أكبر كمية للشخص"),
          most,
          t("Leave empty for no limit.", "اتركه فارغًا لعدم وضع حد."),
        )}
      </div>
      <Cost draft={draft} settings={settings} />
    </>
  );
}

function PartsFields({
  draft,
  set,
  errors,
  settings,
  leave,
  forget,
}: Asking & { forget: () => void }) {
  const { t, l, date } = useText();
  const list = useRef<HTMLOListElement>(null);
  const { parts } = draft;
  const half = settings["points.precision"] === "half";
  const low = usesPoints(settings, "minimum"),
    high = usesPoints(settings, "maximum"),
    dated = shows(settings, "deadline");
  const change = (at: number, patch: Partial<PartDraft>) =>
    set({ parts: parts.map((one, i) => (i === at ? { ...one, ...patch } : one)) });
  const goTo = (at: number) =>
    requestAnimationFrame(() => list.current?.children[at]?.querySelector("input")?.focus());
  return (
    <>
      <ol className="part-rows" ref={list}>
        {parts.map((part, i) => {
          const n = i + 1;
          const wrong = (field: keyof PartDraft) => {
            const found = errors[`part.${n}.${field}`];
            return found && l(found);
          };
          const box = (field: "min" | "max", label: string) => (
            <Field label={label} error={wrong(field)}>
              {(id, note) => (
                <input
                  id={id}
                  aria-describedby={note}
                  aria-invalid={Boolean(wrong(field))}
                  aria-required
                  className="input num"
                  inputMode={half ? "decimal" : "numeric"}
                  autoComplete="off"
                  value={part[field]}
                  onBlur={() => leave(`part.${n}.${field}`)}
                  onChange={(event) => change(i, { [field]: event.target.value })}
                />
              )}
            </Field>
          );
          return (
            <li key={i} aria-label={t(`Part ${n}`, `الجزء ${n}`)}>
              <span className="panel-n num" aria-hidden="true">
                {n}
              </span>
              <div className="part-main">
                <Field label={t("Part name", "اسم الجزء")} error={wrong("title")}>
                  {(id, note) => (
                    <input
                      id={id}
                      aria-describedby={note}
                      aria-invalid={Boolean(wrong("title"))}
                      aria-required
                      maxLength={255}
                      className="input"
                      dir="auto"
                      value={part.title}
                      onBlur={() => leave(`part.${n}.title`)}
                      onChange={(event) => change(i, { title: event.target.value })}
                    />
                  )}
                </Field>
                {low && box("min", t("Minimum", "الأدنى"))}
                {high && box("max", t("Maximum", "الأقصى"))}
              </div>
              <button
                type="button"
                className="icon"
                aria-label={t(`Remove part ${n}`, `إزالة الجزء ${n}`)}
                disabled={parts.length <= 2}
                onClick={() => {
                  forget();
                  set({ parts: parts.filter((_, k) => k !== i) });
                  goTo(Math.max(0, i - 1));
                }}
              >
                <X size={17} />
              </button>
              <div className="part-more">
                <Field
                  label={t("What this part covers", "ما يشمله هذا الجزء")}
                  error={wrong("description")}
                >
                  {(id, note) => (
                    <textarea
                      id={id}
                      aria-describedby={note}
                      aria-invalid={Boolean(wrong("description"))}
                      rows={1}
                      className="input"
                      dir="auto"
                      value={part.description ?? ""}
                      onBlur={() => leave(`part.${n}.description`)}
                      onChange={(event) => change(i, { description: event.target.value || null })}
                    />
                  )}
                </Field>
                {dated && (
                  <Field label={t("Due", "التسليم")} error={wrong("deadline")}>
                    {(id, note) => (
                      <input
                        id={id}
                        aria-describedby={note}
                        aria-invalid={Boolean(wrong("deadline"))}
                        type="date"
                        className="input"
                        min={draft.start || undefined}
                        value={part.deadline}
                        onBlur={() => leave(`part.${n}.deadline`)}
                        onChange={(event) => change(i, { deadline: event.target.value })}
                      />
                    )}
                  </Field>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {errors.parts && (
        <p className="field-error" role="alert">
          {l(errors.parts)}
        </p>
      )}
      <Button
        className="part-add"
        icon={<Plus size={16} />}
        disabled={parts.length >= MAX_PARTS}
        onClick={() => {
          set({ parts: [...parts, emptyPart()] });
          goTo(parts.length);
        }}
      >
        {t("Add a part", "أضف جزءًا")}
      </Button>
      {!low && !high && <NoLimits />}
      <Cost draft={draft} settings={settings} />
      <Switch
        on={wholeBidsOf(draft, settings)}
        onChange={(wholeBids) => set({ wholeBids })}
        label={t("Also accept one bid for the whole task", "اقبل أيضًا عرضًا واحدًا للمهمة كاملة")}
      />
      <p className="hint">
        {dated
          ? draft.deadline
            ? t(
                `A part without its own date is due with the task, ${date(draft.deadline)}. An empty description uses the task's.`,
                `الجزء الذي لا موعد له يُسلَّم مع المهمة في ${date(draft.deadline)}، والوصف الفارغ يأخذ وصف المهمة.`,
              )
            : t(
                "A part without its own date or description uses the task's.",
                "الجزء الذي لا موعد له أو لا وصف له يأخذ ما في المهمة.",
              )
          : t("An empty description uses the task's.", "الوصف الفارغ يأخذ وصف المهمة.")}
      </p>
    </>
  );
}

function NoLimits() {
  const { t } = useText();
  return (
    <p className="hint">
      {t(
        "This house sets no limits, so people may ask for any number of points.",
        "لا تضع هذه الدار حدودًا، فيمكن طلب أي عدد من النقاط.",
      )}
    </p>
  );
}
/** The whole task's cost, as it is typed. Its line is always there, so nothing jumps when the figures appear. */
function Cost({ draft, settings }: { draft: Draft; settings: FormSettings }) {
  const { t } = useText();
  const units = useUnits();
  const { low, high } = costOf(draft, settings);
  const min = usesPoints(settings, "minimum"),
    max = usesPoints(settings, "maximum");
  if (!min && !max) return null;
  const quantity = quantityOf(draft, settings);
  const what =
    kindOf(draft, settings) === "bulk" ? units(quantity.units ?? 0, quantity.unit) : null;
  const ready = (!min || low !== null) && (!max || high !== null);
  return (
    <p className="kind-sum">
      {!ready ? (
        t(
          "Fill in the points to see what the whole task may cost.",
          "أدخل النقاط لتظهر تكلفة المهمة كاملة.",
        )
      ) : (
        <>
          {what ? (
            <>
              {t("All ", "تكلفة ")}
              <b>{what}</b>
              {": "}
            </>
          ) : (
            t("The whole task: ", "المهمة كاملة: ")
          )}
          {low !== null && high !== null ? (
            <>
              {t("", "من ")}
              <b className="num">{figure(low)}</b>
              {t(" to ", " إلى ")}
              <b className="num">{figure(high)}</b>
            </>
          ) : (
            <>
              {low !== null ? t("from ", "من ") : t("up to ", "حتى ")}
              <b className="num">{figure((low ?? high)!)}</b>
            </>
          )}
          {t(" points.", " نقطة.")}
        </>
      )}
    </p>
  );
}
