/** Everything in one column of a house, on a page of its own: the dashboard, the portal and the tracker. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  KINDS,
  KIND_NAMES,
  NOBODY,
  PRIORITIES,
  SORTS,
  SORT_NAMES,
  isFiltered,
  kindOf,
  nextSort,
  parseColumnSearch,
  rowStatus,
  withoutFilters,
  worthOf,
} from "../model/column-page";
import { exact } from "../model/helper-shares";
import type {
  Card,
  ColumnLook,
  ColumnPage as Page,
  ColumnSearch,
  ColumnSort,
  HouseBadge,
  Name,
} from "../model/types";
import { PRIORITY_NAMES, due } from "../model/work";
import { MEANING_LOOK } from "../employee/HouseBoard";
import { Bar } from "./hero";
import { daysUntil, useText } from "./i18n";
import { ArrowDown, ArrowUp, LayoutGrid, ListChecks, Lock, Search } from "./icons";
import { Badge, Button, Choice, Empty, Face, Failed, Skeleton } from "./kit";
import { HiddenValue } from "./routines";
import "./column.css";

const useTasks = () => {
  const { count } = useText();
  return (n: number) => count(n, ["task", "tasks"], ["مهمة واحدة", "مهمتان", "مهام", "مهمة"]);
};

export type ColumnData = Pick<Page, "column" | "total" | "found" | "holders" | "labels"> & {
  house: HouseBadge;
  cards: Card[];
};

/** Its parts are laid out by the page around it: `<div className="page page-column">`. */
export function ColumnPage({
  data,
  search,
  look,
  onSearch,
  more,
  adding,
  stale,
  failure,
  onMore,
  onRetry,
  onOpen,
  drawCard,
  back,
  actions,
  above,
}: {
  /** Null until the first answer. */
  data: ColumnData | null;
  search: ColumnSearch;
  look: ColumnLook;
  onSearch: (next: ColumnSearch) => void;
  more: boolean;
  /** The next 50 are on their way. */
  adding: boolean;
  /** What is shown answers an earlier question; the new answer is on its way. */
  stale: boolean;
  failure: Name | null;
  onMore: () => void;
  onRetry: () => void;
  onOpen: (card: Card) => void;
  drawCard: (card: Card, open: () => void) => ReactNode;
  back: ReactNode;
  actions?: ReactNode;
  above?: ReactNode;
}) {
  const { t, l } = useText();
  const tasks = useTasks();
  const name = data && l(data.column.name);
  const title = name
    ? t(`All work in ${name}`, `كل الأعمال في ${name}`)
    : t("All work", "كل الأعمال");
  let body: ReactNode;
  if (!data)
    body = failure ? <Failed message={l(failure)} onRetry={onRetry} /> : <Waiting look={look} />;
  else if (data.total === 0)
    body = (
      <Empty
        art={MEANING_LOOK[data.column.meaning].art}
        title={l(MEANING_LOOK[data.column.meaning].empty)}
      >
        {t(
          "Work appears here as soon as it reaches this column.",
          "تظهر الأعمال هنا بمجرد وصولها إلى هذا العمود.",
        )}
      </Empty>
    );
  else if (data.found === 0)
    body = (
      <Empty
        art="lens"
        title={t("No task matches", "لا توجد مهمة مطابقة")}
        action={
          <Button kind="solid" onClick={() => onSearch(withoutFilters(search))}>
            {t("Clear search and filters", "امسح البحث والتصفية")}
          </Button>
        }
      >
        {t(
          `None of the ${tasks(data.total)} in this column fits what you chose.`,
          `لا شيء من ${tasks(data.total)} في هذا العمود يطابق اختيارك.`,
        )}
      </Empty>
    );
  else
    body = (
      <>
        {look === "list" ? (
          <Rows cards={data.cards} search={search} onSearch={onSearch} onOpen={onOpen} />
        ) : (
          <div className="column-cards" onDragStart={(event) => event.preventDefault()}>
            {data.cards.map((card) => (
              <div key={card.id} className="column-card">
                {drawCard(card, () => onOpen(card))}
              </div>
            ))}
          </div>
        )}
        {more && <Next adding={adding} failure={failure} onMore={onMore} />}
      </>
    );
  return (
    <>
      <Bar
        {...(data ? { house: data.house } : { icon: <LayoutGrid size={22} /> })}
        title={title}
        back={back}
        fact={data && l(data.house.name)}
      >
        {actions}
      </Bar>
      {above}
      {data && data.total > 0 && (
        <Tools data={data} search={search} look={look} onSearch={onSearch} />
      )}
      {data && failure && !more && (
        <p className="work-stale" role="status">
          {t(
            "This could not be refreshed. You are seeing the last copy.",
            "تعذّر التحديث. ما تراه هو آخر نسخة.",
          )}
          <Button kind="quiet" onClick={onRetry}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        </p>
      )}
      <div className={`column-body${stale ? " is-waiting" : ""}`} aria-busy={stale || !data}>
        {body}
      </div>
    </>
  );
}

/* ---------- search, filters and the switch ---------- */

function Tools({
  data,
  search,
  look,
  onSearch,
}: {
  data: ColumnData;
  search: ColumnSearch;
  look: ColumnLook;
  onSearch: (next: ColumnSearch) => void;
}) {
  const { t, l } = useText();
  const tasks = useTasks();
  const id = useId();
  const set = (change: Record<string, unknown>) =>
    onSearch(parseColumnSearch({ ...search, ...change }));
  const pick = (
    key: "holder" | "label" | "priority" | "due" | "kind",
    label: string,
    any: string,
    options: { value: string; text: string }[],
  ) => (
    <label className="column-pick" data-on={search[key] ? "" : undefined}>
      <span>{label}</span>
      <select
        className="input"
        value={search[key] ?? ""}
        onChange={(event) => set({ [key]: event.target.value || undefined })}
      >
        <option value="">{any}</option>
        {options.map((one) => (
          <option key={one.value} value={one.value}>
            {one.text}
          </option>
        ))}
        {/* A link may name someone or a label that has left the column. */}
        {search[key] && !options.some((one) => one.value === search[key]) && (
          <option value={search[key]}>
            {key === "label" ? search[key] : t("No longer in this column", "لم يعد في هذا العمود")}
          </option>
        )}
      </select>
    </label>
  );
  return (
    <div className="column-tools" role="search" aria-label={t("Find work", "البحث عن عمل")}>
      <div className="column-tools-top">
        <SearchBox value={search.q ?? ""} onChange={(q) => set({ q })} />
        <Choice
          label={t("Choose how to show the work", "اختر طريقة العرض")}
          value={look}
          onChange={(show) => set({ show })}
          options={[
            {
              value: "cards",
              label: (
                <>
                  <LayoutGrid size={16} />
                  {t("Cards", "بطاقات")}
                </>
              ),
            },
            {
              value: "list",
              label: (
                <>
                  <ListChecks size={16} />
                  {t("List", "قائمة")}
                </>
              ),
            },
          ]}
        />
      </div>
      <div className="column-filters">
        {pick("holder", l(SORT_NAMES.holder), t("Everyone", "الجميع"), [
          ...data.holders.map((one) => ({ value: one.id, text: one.name })),
          { value: NOBODY, text: t("Nobody yet", "لا أحد بعد") },
        ])}
        {pick(
          "label",
          t("Label", "التصنيف"),
          t("Any", "الكل"),
          data.labels.map((one) => ({ value: one, text: one })),
        )}
        {pick(
          "priority",
          l(SORT_NAMES.priority),
          t("Any", "الكل"),
          PRIORITIES.map((one) => ({ value: one, text: l(PRIORITY_NAMES[one]) })),
        )}
        {pick("due", l(SORT_NAMES.deadline), t("Any", "الكل"), [
          { value: "overdue", text: t("Overdue", "متأخرة") },
          { value: "week", text: t("In the next 7 days", "خلال 7 أيام") },
        ])}
        {pick(
          "kind",
          l(SORT_NAMES.kind),
          t("Any", "الكل"),
          KINDS.map((one) => ({ value: one, text: l(KIND_NAMES[one]) })),
        )}
        {look === "cards" && (
          <label className="column-pick" data-on={search.sort ? "" : undefined}>
            <span>{t("Order", "الترتيب")}</span>
            <select
              className="input"
              value={search.sort ?? ""}
              onChange={(event) => {
                const { sort: _sort, descending: _descending, ...rest } = search;
                const next = event.target.value;
                onSearch(next ? nextSort(rest, next as ColumnSort) : rest);
              }}
            >
              <option value="">{t("Board order", "ترتيب اللوحة")}</option>
              {SORTS.map((one) => (
                <option key={one} value={one}>
                  {l(SORT_NAMES[one])}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="column-check" htmlFor={`${id}-blocked`}>
          <input
            id={`${id}-blocked`}
            type="checkbox"
            checked={search.blocked ?? false}
            onChange={(event) => set({ blocked: event.target.checked })}
          />
          <Lock size={14} />
          {t("Blocked only", "المتوقفة فقط")}
        </label>
      </div>
      <p className="column-count" role="status">
        <span>
          {t(`${data.found} of ${tasks(data.total)}`, `${data.found} من ${tasks(data.total)}`)}
        </span>
        {isFiltered(search) && (
          <Button kind="quiet" onClick={() => onSearch(withoutFilters(search))}>
            {t("Clear search and filters", "امسح البحث والتصفية")}
          </Button>
        )}
      </p>
    </div>
  );
}

/** What is typed waits a moment before it is asked, and follows the address when that changes by itself. */
function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useText();
  const [typed, setTyped] = useState(value);
  const sent = useRef(value);
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setTyped(value);
  }, [value]);
  useEffect(() => {
    const next = typed.trim();
    if (next === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = next;
      latest.current(next);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const label = t("Search by task, holder or label", "ابحث باسم المهمة أو المنفّذ أو التصنيف");
  return (
    <label className="search">
      <Search size={17} />
      <span className="sr">{label}</span>
      <input
        type="search"
        value={typed}
        maxLength={200}
        placeholder={label}
        onChange={(event) => setTyped(event.target.value)}
      />
    </label>
  );
}

/* ---------- one task per row ---------- */

function Rows({
  cards,
  search,
  onSearch,
  onOpen,
}: {
  cards: Card[];
  search: ColumnSearch;
  onSearch: (next: ColumnSearch) => void;
  onOpen: (card: Card) => void;
}) {
  const { t, l } = useText();
  return (
    <div className="table-wrap column-rows">
      <table className="ah-table">
        <thead>
          <tr>
            {SORTS.map((sort) => {
              const on = search.sort === sort;
              const Arrow = search.descending ? ArrowDown : ArrowUp;
              return (
                <th
                  key={sort}
                  scope="col"
                  className={sort === "points" ? "n" : undefined}
                  aria-sort={on ? (search.descending ? "descending" : "ascending") : "none"}
                >
                  <button
                    type="button"
                    title={t(
                      `Order by ${l(SORT_NAMES[sort]).toLowerCase()}`,
                      `رتّب حسب ${l(SORT_NAMES[sort])}`,
                    )}
                    onClick={() => onSearch(nextSort(search, sort))}
                  >
                    {l(SORT_NAMES[sort])}
                    <span className="sort-mark">{on && <Arrow size={13} />}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {cards.map((card) => (
            <Row key={card.id} card={card} onOpen={() => onOpen(card)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({ card, onOpen }: { card: Card; onOpen: () => void }) {
  const { t, l, date } = useText();
  const button = useRef<HTMLButtonElement>(null);
  const when = card.deadline ? due(daysUntil(card.deadline), card.meaning) : null;
  const status = rowStatus(card);
  const worth = worthOf(card);
  const kind = l(KIND_NAMES[kindOf(card)]);
  const none = (
    <>
      <span aria-hidden="true" className="no-value">
        –
      </span>
      <span className="sr">{t("None", "لا يوجد")}</span>
    </>
  );
  return (
    <tr
      data-card={card.id}
      onClick={() => {
        // The panel returns focus to whatever had it, so give it the row's own button first.
        button.current?.focus({ preventScroll: true });
        onOpen();
      }}
    >
      <th scope="row">
        <button
          ref={button}
          type="button"
          className="card-open row-title"
          dir="auto"
          title={card.title}
        >
          {card.title}
        </button>
      </th>
      <td>
        {card.holder ? (
          <span className="row-who">
            <Face who={card.holder} size={26} />
            <bdi title={card.holder.name}>{card.holder.name}</bdi>
          </span>
        ) : (
          none
        )}
      </td>
      <td className="n num">
        {card.points_hidden ? <HiddenValue points /> : worth === null ? none : exact(worth)}
      </td>
      <td>
        {card.deadline ? (
          <span
            className={`row-date${when?.tone === "late" ? " is-late" : when?.tone === "soon" ? " is-soon" : ""}`}
          >
            {date(card.deadline)}
            {when && when.tone !== "calm" && <small>{l(when.text)}</small>}
          </span>
        ) : (
          none
        )}
      </td>
      <td>
        {card.priority ? (
          <span className={`row-priority is-${card.priority}`}>
            {l(PRIORITY_NAMES[card.priority])}
          </span>
        ) : (
          none
        )}
      </td>
      <td>
        {card.labels.length ? (
          <span className="row-labels" title={card.labels.join(t(", ", "، "))}>
            <bdi>{card.labels.slice(0, 2).join(t(", ", "، "))}</bdi>
            {card.labels.length > 2 && <small className="num">+{card.labels.length - 2}</small>}
          </span>
        ) : (
          none
        )}
      </td>
      <td>{card.routine ? t(`Routine, ${kind.toLowerCase()}`, `متكررة، ${kind}`) : kind}</td>
      <td>
        <Badge {...(status.tone !== "calm" && { tone: status.tone })}>{l(status.text)}</Badge>
      </td>
    </tr>
  );
}

/* ---------- the next 50 ---------- */

/** It asks by itself when it scrolls into sight; it is a button for the keyboard and after a failure. */
function Next({
  adding,
  failure,
  onMore,
}: {
  adding: boolean;
  failure: Name | null;
  onMore: () => void;
}) {
  const { t, l } = useText();
  const mark = useRef<HTMLDivElement>(null);
  const latest = useRef(onMore);
  useEffect(() => {
    latest.current = onMore;
  });
  const ready = !adding && !failure;
  useEffect(() => {
    if (!ready || !mark.current) return;
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((one) => one.isIntersecting)) latest.current();
      },
      { rootMargin: "300px" },
    );
    watch.observe(mark.current);
    return () => watch.disconnect();
  }, [ready]);
  return (
    <div ref={mark} className="column-next" role="status">
      {failure && <p>{l(failure)}</p>}
      <Button aria-disabled={adding} onClick={() => !adding && onMore()}>
        {adding
          ? t("Loading more", "جارٍ تحميل المزيد")
          : failure
            ? t("Try again", "حاول مرة أخرى")
            : t("Load more", "حمّل المزيد")}
      </Button>
    </div>
  );
}

function Waiting({ look }: { look: ColumnLook }) {
  const { t } = useText();
  return (
    <>
      <p className="sr" role="status">
        {t("Loading the work in this column", "جارٍ تحميل أعمال هذا العمود")}
      </p>
      <div
        className={look === "list" ? "column-rows is-waiting" : "column-cards"}
        aria-hidden="true"
      >
        {Array.from({ length: 8 }, (_, i) =>
          look === "list" ? (
            <Skeleton key={i} style={{ height: 30, margin: "10px 14px" }} />
          ) : (
            <div key={i} className="card is-bare">
              <Skeleton style={{ width: "80%" }} />
              <Skeleton style={{ width: 54, height: 34 }} />
              <Skeleton style={{ width: "56%" }} />
            </div>
          ),
        )}
      </div>
    </>
  );
}
