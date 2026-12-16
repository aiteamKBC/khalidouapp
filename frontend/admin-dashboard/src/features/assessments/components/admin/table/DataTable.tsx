// Spec 019 part C: the list table shared by Results and Candidates. The table
// sits in its own framed box that scrolls sideways and keeps its header in
// view (the page itself never scrolls sideways). Sorting is server-side: a
// header is a button inside the th, and the th carries aria-sort. Loading,
// empty and error states render inside the same frame, so nothing jumps.
import type { ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/admin/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { PageMeta } from "../../../model/contracts";
import type { TableStrings } from "../../../i18n/admin-table-en";
import { ariaSort, type SortDirection } from "../../../model/list-search";
import { errorMessage } from "../../../queries/admin-common";
import "./table.css";

/** The framed list: optional bar above the table, the table box, then the pager. */
export function ListFrame({
  label,
  busy,
  children,
}: {
  label: string;
  /** A newer page is loading while the last one stays on screen. */
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="asm-dt-frame" aria-label={label} aria-busy={busy || undefined}>
      {children}
    </section>
  );
}

/** The scroll box and the table (sticky header inside it). */
export function ListTable({
  caption,
  stale,
  children,
}: {
  caption: string;
  /** Rows are the previous page's while the next loads. */
  stale?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="asm-dt-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table className="admin-table asm-dt" data-stale={stale || undefined}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

/** A sortable column header: a button in the th, aria-sort on the th. */
export function SortHeader<K extends string>({
  column,
  current,
  onSort,
  label,
  hint,
  align = "start",
  className,
  flex,
}: {
  column: K;
  current: { sort: K; dir: SortDirection };
  onSort: (column: K) => void;
  label: string;
  /** Screen-reader hint after the label ("Select to sort"). */
  hint: string;
  align?: "start" | "end";
  className?: string;
  /** A flexible column (shares the leftover width); others fit their content. */
  flex?: ColumnFlex;
}) {
  const sort = ariaSort(current, column);
  const Icon = sort === "ascending" ? ArrowUp : sort === "descending" ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={sort}
      className={columnClass(className, flex)}
      data-align={align}
      style={flex ? { width: flex.share } : undefined}
    >
      <button
        type="button"
        className="asm-dt-sort"
        data-active={sort !== "none"}
        onClick={() => onSort(column)}
      >
        <span>{label}</span>
        <Icon className="asm-dt-sort-icon" aria-hidden="true" />
        <span className="sr-only">, {hint}</span>
      </button>
      {flex ? <MinWidth min={flex.min} /> : null}
    </th>
  );
}

/** A plain column header. */
export function Header({
  children,
  align = "start",
  className,
  flex,
}: {
  children: ReactNode;
  align?: "start" | "end";
  className?: string;
  /** A flexible column (shares the leftover width); others fit their content. */
  flex?: ColumnFlex;
}) {
  return (
    <th
      scope="col"
      data-align={align}
      className={columnClass(className, flex)}
      style={flex ? { width: flex.share } : undefined}
    >
      {children}
      {flex ? <MinWidth min={flex.min} /> : null}
    </th>
  );
}

/**
 * Column sizing (spec 019): every column fits its content and does not grow,
 * except the flexible ones (name, test, position), which share the leftover
 * width by `share` and never go below `min` before cutting text.
 */
export type ColumnFlex = { share: string; min: string };

const columnClass = (className: string | undefined, flex: ColumnFlex | undefined) =>
  [className, flex ? "asm-dt-flexcol" : "asm-dt-fitcol"].filter(Boolean).join(" ");

/** Holds a flexible column open at its minimum width (no text, no height). */
function MinWidth({ min }: { min: string }) {
  return <span className="asm-dt-minw" style={{ width: min }} aria-hidden="true" />;
}

/** The select-all-on-this-page box (indeterminate when some rows are ticked). */
export function SelectAllHeader({
  t,
  state,
  onChange,
}: {
  t: TableStrings;
  state: boolean | "indeterminate";
  onChange: (on: boolean) => void;
}) {
  return (
    <th scope="col" className="asm-dt-check">
      <Checkbox
        aria-label={t.selectPage}
        checked={state}
        onCheckedChange={(value) => onChange(value === true)}
      />
    </th>
  );
}

export function SelectCell({
  t,
  name,
  on,
  onChange,
}: {
  t: TableStrings;
  name: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <td className="asm-dt-check">
      <Checkbox
        aria-label={t.selectRow(name)}
        checked={on}
        onCheckedChange={(value) => onChange(value === true)}
      />
    </td>
  );
}

/** Placeholder rows in the table's own geometry while the first page loads. */
export function SkeletonRows({
  columns,
  rows = 8,
  t,
}: {
  columns: number;
  rows?: number;
  t: TableStrings;
}) {
  return (
    <tbody>
      <tr className="sr-only">
        <td colSpan={columns} role="status">
          {t.loading}
        </td>
      </tr>
      {Array.from({ length: rows }, (_, row) => (
        <tr key={row} aria-hidden="true" className="asm-dt-skel-row">
          {Array.from({ length: columns }, (_, column) => (
            <td key={column}>
              <span className="asm-dt-skel" data-wide={column === 1 || undefined} />
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

/** A full-width row holding an empty or error message (keeps the header in place). */
export function MessageRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <tbody>
      <tr className="asm-dt-message-row">
        <td colSpan={columns}>{children}</td>
      </tr>
    </tbody>
  );
}

/**
 * Nothing to show. With filters in use it names them and offers Reset; a
 * first-use empty says what belongs here and offers the page's main action.
 */
export function TableEmpty({
  t,
  title,
  body,
  filterText,
  onReset,
  action,
}: {
  t: TableStrings;
  title: string;
  body?: ReactNode;
  /** "name “sam”, team AI" when filters are in use. */
  filterText?: string | null;
  onReset?: () => void;
  action?: ReactNode;
}) {
  return (
    <div className="asm-dt-empty">
      <p className="asm-dt-empty-title">{title}</p>
      {filterText ? (
        <p>
          {t.filteredBy(filterText)} {t.tryOtherFilters}
        </p>
      ) : body ? (
        <p>{body}</p>
      ) : null}
      {filterText && onReset ? (
        <Button variant="outline" size="sm" onClick={onReset}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t.reset}
        </Button>
      ) : (
        action
      )}
    </div>
  );
}

/** A failed read with Try again. ``stale`` keeps the last rows and says so. */
export function TableError({
  t,
  subject,
  error,
  retry,
  stale = false,
}: {
  t: TableStrings;
  subject: string;
  error: unknown;
  retry: () => void;
  stale?: boolean;
}) {
  return (
    <div role="alert" className="asm-dt-error" data-stale={stale || undefined}>
      <p className="font-medium">{stale ? t.refreshFailed(subject) : t.loadFailed(subject)}</p>
      <p className="asm-dt-error-detail">{errorMessage(error, t.serverSilent)}</p>
      <Button variant="outline" size="sm" onClick={retry}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t.tryAgain}
      </Button>
    </div>
  );
}

/** "3 selected · Clear selection" plus the bulk action. Shown only while rows are ticked. */
export function SelectionBar({
  t,
  count,
  onClear,
  children,
}: {
  t: TableStrings;
  count: number;
  onClear: () => void;
  children?: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <div className="asm-dt-selection">
      <span role="status" aria-live="polite" className="asm-dt-selection-count">
        {t.selected(count)}
      </span>
      <Button variant="ghost" size="sm" onClick={onClear}>
        {t.clearSelection}
      </Button>
      <div className="asm-dt-selection-actions">{children}</div>
    </div>
  );
}

/** Server-side pages, like AdminParts Pager, in the page language (arrows mirror in Arabic). */
export function TablePager({
  t,
  meta,
  onPage,
}: {
  t: TableStrings;
  meta: PageMeta;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(
    1,
    meta.total_pages || Math.ceil(meta.total / Math.max(1, meta.page_size)),
  );
  if (pages <= 1) return null;
  return (
    <nav className="admin-pagination asm-dt-pager" aria-label={t.pagination}>
      <span>{t.pageOf(meta.page, pages, meta.total)}</span>
      <div className="admin-pagination-controls flex gap-1">
        <button
          type="button"
          disabled={meta.page <= 1}
          onClick={() => onPage(meta.page - 1)}
          aria-label={t.previousPage}
        >
          <ChevronLeft aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={meta.page >= pages}
          onClick={() => onPage(meta.page + 1)}
          aria-label={t.nextPage}
        >
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
