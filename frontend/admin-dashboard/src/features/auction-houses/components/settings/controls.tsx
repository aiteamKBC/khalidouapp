import { useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, GripVertical, Lock, Plus, Trash2 } from "../../kit/icons";
import { useText } from "../../kit/i18n";
import { Button, Choice, NameInputs, Switch, Who } from "../../kit/kit";
import { FIELD_LABELS, FIELD_VALUES } from "../../model/settings";
import type {
  Catalogue,
  Column,
  Directory,
  Meaning,
  Metric,
  Name,
  Person,
  Setting,
  SettingValue,
} from "../../model/types";

type ControlProps = {
  item: Setting;
  value: SettingValue;
  onChange: (value: SettingValue) => void;
  catalogue: Catalogue;
  directory: Directory | undefined;
  invalid: boolean;
};

/** One control per kind of rule. A new rule of a known kind needs no new code. */
export function Control({ item, value, onChange, catalogue, directory, invalid }: ControlProps) {
  const { l, t } = useText();
  const label = l(item.label);
  switch (item.kind) {
    case "switch":
      return (
        <Switch
          on={value === true}
          onChange={onChange}
          label={value ? t("On", "مفعّل") : t("Off", "متوقف")}
          name={label}
        />
      );
    case "field":
      return (
        <Choice
          small
          label={label}
          value={value as string}
          onChange={onChange}
          options={FIELD_VALUES.map((one) => ({ value: one, label: l(FIELD_LABELS[one]!) }))}
        />
      );
    case "choice":
      return (
        <Choice
          small
          label={label}
          value={value as string}
          onChange={onChange}
          options={item.options.map((one) => ({ value: one.value, label: l(one.label) }))}
        />
      );
    case "name":
      return (
        <NameInputs label={label} value={value as Name} onChange={onChange} invalid={invalid} />
      );
    case "number":
      return (
        <span className="number">
          {item.none && (
            <Choice
              small
              label={label}
              value={value === null ? "none" : "set"}
              onChange={(next) =>
                onChange(
                  next === "none"
                    ? null
                    : typeof item.default === "number"
                      ? item.default
                      : Math.max(item.minimum!, Math.min(3, item.maximum!)),
                )
              }
              options={[
                { value: "none", label: l(item.none) },
                { value: "set", label: t("Set a number", "حدّد رقمًا") },
              ]}
            />
          )}
          {value !== null && (
            <span>
              <input
                className="input num"
                type="number"
                aria-label={label}
                aria-invalid={invalid}
                min={item.minimum!}
                max={item.maximum!}
                value={Number.isNaN(value) ? "" : (value as number)}
                onChange={(event) =>
                  onChange(event.target.value === "" ? Number.NaN : Number(event.target.value))
                }
              />
              {item.unit && l(item.unit)}
            </span>
          )}
        </span>
      );
    case "event": {
      const chosen = value as string[];
      const all = item.options.map((option) => option.value);
      return (
        <div className="ticks">
          {item.options.map((one) => (
            <label key={one.value} className="check">
              <input
                type="checkbox"
                checked={chosen.includes(one.value)}
                onChange={() =>
                  onChange(
                    all.filter((role) =>
                      role === one.value ? !chosen.includes(role) : chosen.includes(role),
                    ),
                  )
                }
              />
              {l(one.label)}
            </label>
          ))}
        </div>
      );
    }
    case "people":
      return <Steps value={value as string[]} onChange={onChange} directory={directory} />;
    case "metrics":
      return <Metrics value={value as Metric[]} onChange={onChange} />;
    case "columns":
      return <Columns value={value as Column[]} onChange={onChange} catalogue={catalogue} />;
  }
}

const freshId = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function useOrder<Item>(value: Item[], onChange: (value: Item[]) => void) {
  const [held, setHeld] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= value.length || from === to) return;
    const next = [...value];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return {
    move,
    drag: (i: number) => ({
      onDragOver: (event: DragEvent) => event.preventDefault(),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        if (held !== null) move(held, i);
        setHeld(null);
      },
      "data-held": held === i || undefined,
    }),
    grip: (i: number) => ({
      draggable: true,
      onDragStart: () => setHeld(i),
      onDragEnd: () => setHeld(null),
    }),
  };
}

function Arrows({
  i,
  last,
  name,
  move,
}: {
  i: number;
  last: number;
  name: string;
  move: (from: number, to: number) => void;
}) {
  const { t } = useText();
  return (
    <span className="arrows">
      <button
        type="button"
        aria-label={t(`Move ${name} earlier`, `قدّم ${name}`)}
        disabled={i === 0}
        onClick={() => move(i, i - 1)}
      >
        <ArrowUp size={16} />
      </button>
      <button
        type="button"
        aria-label={t(`Move ${name} later`, `أخّر ${name}`)}
        disabled={i === last}
        onClick={() => move(i, i + 1)}
      >
        <ArrowDown size={16} />
      </button>
    </span>
  );
}

export const personKey = (one: Person) => `${one.kind}:${one.id}`;
export const allPeople = (directory: Directory | undefined) => [
  ...(directory?.admins ?? []),
  ...(directory?.employees ?? []),
];

/** Who accepts, in order. The house manager is always the last one and cannot be moved. */
export function Steps({
  value,
  onChange,
  directory,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  directory: Directory | undefined;
}) {
  const { t } = useText();
  const { move, drag, grip } = useOrder(value, onChange);
  const people = allPeople(directory);
  return (
    <div className="editor">
      <ol>
        {value.map((id, i) => {
          const who = people.find((one) => personKey(one) === id);
          const name =
            who?.name ??
            (directory
              ? t("Someone not on your list", "شخص ليس في قائمتك")
              : t("Loading the name", "جارٍ تحميل الاسم"));
          return (
            <li key={id} {...drag(i)}>
              <span className="grip" {...grip(i)}>
                <GripVertical size={16} />
              </span>
              <span className="num step-place" aria-hidden="true">
                {i + 1}
              </span>
              {who ? (
                <Who who={who} />
              ) : (
                <span className="who">
                  <span>
                    <strong>{name}</strong>
                    {directory && (
                      <small>
                        {t(
                          "They left, or belong to a house you do not manage",
                          "غادر الشركة أو ينتمي إلى دار لا تديرها",
                        )}
                      </small>
                    )}
                  </span>
                </span>
              )}
              <Arrows i={i} last={value.length - 1} name={name} move={move} />
              <button
                type="button"
                className="icon"
                aria-label={t(`Remove ${name}`, `أزل ${name}`)}
                onClick={() => onChange(value.filter((one) => one !== id))}
              >
                <Trash2 size={16} />
              </button>
            </li>
          );
        })}
        <li className="is-fixed">
          <Lock size={15} />
          <strong>{t("House manager", "مدير الدار")}</strong>
          <small>{t("Always last", "دائمًا في النهاية")}</small>
        </li>
      </ol>
      <PersonPicker
        label={t("Add a person before the manager", "أضف شخصًا قبل المدير")}
        directory={directory}
        taken={value}
        onPick={(id) => onChange([...value, id])}
      />
    </div>
  );
}

export function PersonPicker({
  label,
  directory,
  taken,
  onPick,
}: {
  label: string;
  directory: Directory | undefined;
  taken: string[];
  onPick: (id: string) => void;
}) {
  const { t } = useText();
  const free = (list: Person[]) =>
    list
      .filter((one) => !taken.includes(personKey(one)))
      .map((one) => (
        <option key={personKey(one)} value={personKey(one)}>
          {one.name}
        </option>
      ));
  return (
    <select
      className="input input-short"
      aria-label={label}
      value=""
      disabled={!directory}
      onChange={(event) => event.target.value && onPick(event.target.value)}
    >
      <option value="">{label}</option>
      <optgroup label={t("Employees", "الموظفون")}>{free(directory?.employees ?? [])}</optgroup>
      <optgroup label={t("Dashboard accounts", "حسابات لوحة التحكم")}>
        {free(directory?.admins ?? [])}
      </optgroup>
    </select>
  );
}

function Metrics({ value, onChange }: { value: Metric[]; onChange: (value: Metric[]) => void }) {
  const { t, l } = useText();
  const { move, drag, grip } = useOrder(value, onChange);
  const patch = (id: string, next: Partial<Metric>) =>
    onChange(value.map((one) => (one.id === id ? { ...one, ...next } : one)));
  return (
    <div className="editor">
      <ol>
        {value.map((one, i) => (
          <li key={one.id} {...drag(i)} className={one.active ? "" : "is-off"}>
            <span className="grip" {...grip(i)}>
              <GripVertical size={16} />
            </span>
            <NameInputs
              label={t("Metric name", "اسم المقياس")}
              value={one.name}
              onChange={(name) => patch(one.id, { name })}
            />
            <Switch
              on={one.active}
              onChange={(active) => patch(one.id, { active })}
              label={one.active ? t("In use", "مستخدم") : t("Not used", "غير مستخدم")}
              name={l(one.name)}
            />
            <Arrows i={i} last={value.length - 1} name={l(one.name)} move={move} />
          </li>
        ))}
      </ol>
      <Button
        icon={<Plus size={16} />}
        onClick={() =>
          onChange([
            ...value,
            { id: freshId("m"), name: { en: "New metric", ar: "مقياس جديد" }, active: true },
          ])
        }
      >
        {t("Add a metric", "أضف مقياسًا")}
      </Button>
      <p className="hint">
        {t(
          "Turning a metric off keeps its scores on older tasks.",
          "إيقاف المقياس يُبقي درجاته على المهام السابقة.",
        )}
      </p>
    </div>
  );
}

function Columns({
  value,
  onChange,
  catalogue,
}: {
  value: Column[];
  onChange: (value: Column[]) => void;
  catalogue: Catalogue;
}) {
  const { t, l } = useText();
  const { move, drag, grip } = useOrder(value, onChange);
  const patch = (id: string, next: Partial<Column>) =>
    onChange(value.map((one) => (one.id === id ? { ...one, ...next } : one)));
  const only = t(
    "Every meaning needs at least one column",
    "كل معنى يحتاج إلى عمود واحد على الأقل",
  );
  const how: Record<Meaning, string> = {
    auction: t("Cards arrive when a task is published", "تصل البطاقات عند نشر المهمة"),
    held: t(
      "Cards arrive when a task is awarded or assigned",
      "تصل البطاقات عند الترسية أو الإسناد",
    ),
    working: t(
      "The person doing the work drags the card here",
      "ينقل المنفّذ بطاقته إلى هنا بالسحب",
    ),
    submitted: t("Cards arrive when the work is handed in", "تصل البطاقات عند تسليم العمل"),
    review: t("Cards arrive when an acceptor starts", "تصل البطاقات عندما يبدأ المراجع"),
    done: t("Cards arrive when the last acceptor accepts", "تصل البطاقات عند قبول آخر مراجع"),
  };
  const add = () => {
    const after =
      value.reduce((last, one, i) => (one.meaning === "working" ? i : last), value.length - 1) + 1;
    onChange([
      ...value.slice(0, after),
      { id: freshId("c"), name: { en: "New column", ar: "عمود جديد" }, meaning: "working" },
      ...value.slice(after),
    ]);
  };
  return (
    <div className="editor editor-columns">
      <ol>
        {value.map((one, i) => {
          const alone = value.filter((other) => other.meaning === one.meaning).length === 1;
          const name = l(one.name);
          return (
            <li key={one.id} data-meaning={one.meaning} {...drag(i)}>
              <span className="grip" {...grip(i)}>
                <GripVertical size={16} />
              </span>
              <NameInputs
                label={t("Column name", "اسم العمود")}
                value={one.name}
                onChange={(next) => patch(one.id, { name: next })}
              />
              <select
                className="input"
                aria-label={t(`What ${name} means`, `معنى عمود ${name}`)}
                value={one.meaning}
                disabled={alone}
                title={alone ? only : undefined}
                onChange={(event) => patch(one.id, { meaning: event.target.value as Meaning })}
              >
                {(Object.keys(catalogue.meanings) as Meaning[]).map((id) => (
                  <option key={id} value={id}>
                    {l(catalogue.meanings[id])}
                  </option>
                ))}
              </select>
              <Arrows i={i} last={value.length - 1} name={name} move={move} />
              <button
                type="button"
                className="icon"
                disabled={alone}
                title={alone ? only : undefined}
                aria-label={t(`Remove ${name}`, `أزل ${name}`)}
                onClick={() => onChange(value.filter((other) => other.id !== one.id))}
              >
                <Trash2 size={16} />
              </button>
              <small className={one.meaning === "working" ? "is-drag" : ""}>
                {how[one.meaning]}
              </small>
            </li>
          );
        })}
      </ol>
      <Button icon={<Plus size={16} />} onClick={add}>
        {t("Add a column", "أضف عمودًا")}
      </Button>
      <div className="mini-board" aria-hidden="true">
        {value.map((one) => (
          <span key={one.id} data-meaning={one.meaning}>
            <b>{l(one.name)}</b>
            <i />
            <i />
          </span>
        ))}
      </div>
    </div>
  );
}
