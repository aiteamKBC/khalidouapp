import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Plus, Search, X } from "../kit/icons";
import { Button, Choice } from "../kit/kit";
import { addItems, type Scope } from "../model/task-form";

/** A labelled group of controls: the same look as the kit's Field, for more than one input. */
export function Group({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div
      className="field"
      role="group"
      aria-labelledby={id}
      aria-describedby={(error ?? hint) ? `${id}-note` : undefined}
      data-invalid={error ? true : undefined}
    >
      <span className="group-label" id={id}>
        {label}
      </span>
      {children}
      {(error ?? hint) && (
        <p
          id={`${id}-note`}
          className={error ? "field-error" : "field-hint"}
          role={error ? "alert" : undefined}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

/** Moves to the first thing that needs correcting, in reading order. */
export function focusFirstError(root: HTMLElement | null) {
  const first = root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid]');
  const target = first?.matches("input, select, textarea")
    ? first
    : first?.querySelector<HTMLElement>(
        "input:not(:disabled), select, textarea, button:not(:disabled)",
      );
  (target ?? first)?.focus();
  (target ?? first)?.scrollIntoView({ block: "center" });
}

export type PickItem = {
  id: string;
  name: string;
  face?: ReactNode;
  sub?: ReactNode;
  badge?: ReactNode;
  disabled?: boolean;
};
/** Choosing people or tasks: a list with a search when it is long. One choice, or several. */
export function PickList({
  label,
  items,
  value,
  onChange,
  many,
  search,
  none,
}: {
  label: string;
  items: PickItem[];
  value: string[];
  onChange: (value: string[]) => void;
  many?: boolean;
  search: string;
  none: string;
}) {
  const { t } = useText();
  const name = useId();
  const [typed, setTyped] = useState("");
  const wanted = typed.trim().toLocaleLowerCase();
  const found = wanted
    ? items.filter((item) => item.name.toLocaleLowerCase().includes(wanted))
    : items;
  const pick = (id: string) =>
    onChange(
      many ? (value.includes(id) ? value.filter((one) => one !== id) : [...value, id]) : [id],
    );
  if (!items.length) return <p className="pick-none">{none}</p>;
  return (
    <div className="pick-box">
      {items.length > 7 && (
        <label className="search">
          <Search size={17} />
          <span className="sr">{search}</span>
          <input
            type="search"
            value={typed}
            placeholder={search}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
          />
        </label>
      )}
      <div className="picks" role={many ? "group" : "radiogroup"} aria-label={label}>
        {found.map((item) => (
          <label key={item.id} className="pick" data-off={item.disabled || undefined}>
            <input
              type={many ? "checkbox" : "radio"}
              name={name}
              checked={value.includes(item.id)}
              disabled={item.disabled}
              onChange={() => pick(item.id)}
            />
            {item.face}
            <span className="pick-text">
              <strong dir="auto">{item.name}</strong>
              {item.sub && <small>{item.sub}</small>}
            </span>
            {item.badge}
          </label>
        ))}
        {!found.length && (
          <p className="pick-none" role="status">
            {t(`Nothing matches “${typed.trim()}”`, `لا توجد نتيجة لـ «${typed.trim()}»`)}
          </p>
        )}
      </div>
    </div>
  );
}

/** Items typed one by one. Enter adds, a pasted list becomes several, and what is still typed counts on save. */
export function ListInput({
  id,
  describedBy,
  invalid,
  items,
  text,
  onChange,
  add,
  chips,
  limit,
}: {
  id: string;
  describedBy: string;
  invalid?: boolean;
  items: string[];
  text: string;
  onChange: (items: string[], text: string) => void;
  add: string;
  chips?: boolean;
  limit: number;
}) {
  const { t } = useText();
  const input = useRef<HTMLInputElement>(null);
  const commit = (typed = text) => {
    if (typed.trim()) onChange(addItems(items, typed, chips), "");
    input.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    commit();
  };
  const remove = (index: number) => {
    onChange(
      items.filter((_, i) => i !== index),
      text,
    );
    input.current?.focus();
  };
  return (
    <div className="list-input">
      {items.length > 0 && (
        <ul className={chips ? "chips" : "check-list"}>
          {items.map((item, i) => (
            <li key={chips ? item : i}>
              {chips ? (
                <span dir="auto">{item}</span>
              ) : (
                <input
                  className="input"
                  dir="auto"
                  maxLength={limit}
                  aria-label={t(`Item ${i + 1}`, `البند ${i + 1}`)}
                  value={item}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      input.current?.focus();
                    }
                  }}
                  onChange={(event) =>
                    onChange(
                      items.map((one, k) => (k === i ? event.target.value : one)),
                      text,
                    )
                  }
                />
              )}
              <button
                type="button"
                className="icon"
                aria-label={t(`Remove ${item}`, `إزالة ${item}`)}
                onClick={() => remove(i)}
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="list-add">
        <input
          ref={input}
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className="input"
          dir="auto"
          maxLength={limit}
          value={text}
          onKeyDown={onKeyDown}
          onChange={(event) => onChange(items, event.target.value)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            if (!/\n/.test(pasted.trim())) return;
            event.preventDefault();
            commit(`${text}${pasted}`);
          }}
        />
        <Button icon={<Plus size={16} />} onClick={() => commit()}>
          {add}
        </Button>
      </div>
    </div>
  );
}

/** Appears only when a rule differs from the house's own (spec 1.2). */
export function Layer({
  scope,
  onScope,
  onUndo,
}: {
  scope: Scope;
  /** None: the change can only be for this task. */ onScope?: (scope: Scope) => void;
  onUndo: () => void;
}) {
  const { t } = useText();
  return (
    <div className="layer">
      <span>
        {onScope
          ? t("Changed from the house default. Use it for:", "يختلف عن إعداد الدار. طبّقه على:")
          : t(
              "Changed from the house default, for this task only.",
              "يختلف عن إعداد الدار لهذه المهمة فقط.",
            )}
      </span>
      {onScope && (
        <Choice
          small
          label={t("Apply the change to", "تطبيق التغيير على")}
          value={scope}
          onChange={onScope}
          options={[
            { value: "task", label: t("This task only", "هذه المهمة فقط") },
            { value: "house", label: t("House default", "إعداد الدار") },
          ]}
        />
      )}
      <Button kind="quiet" onClick={onUndo}>
        {t("Undo", "تراجع")}
      </Button>
    </div>
  );
}
