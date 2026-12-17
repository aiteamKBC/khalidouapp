// Spec 019 part C: one filter row for a list, in the Overview filter bar's
// style. Values live in the URL; these pieces only edit them. The search box
// waits 300 ms after the last key (Enter applies at once); dates read and type
// as day/month/year whatever the browser language.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/admin/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import type { TableStrings } from "../../../i18n/admin-table-en";
import { MAX_RANGE_DAYS, addDays, clampRange, cleanSearch } from "../../../model/list-search";
import { Field } from "../AdminParts";
import { useDebounced } from "../admin-ui";
import "./table.css";

export const ALL = "all";

export function FilterBar({
  t,
  label,
  canReset,
  onReset,
  updating,
  children,
}: {
  t: TableStrings;
  /** Region name, e.g. "Filters". */
  label: string;
  canReset: boolean;
  onReset: () => void;
  updating?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="asm-fb" aria-label={label}>
      {children}
      <div className="asm-fb-end">
        <Button variant="outline" size="sm" onClick={onReset} disabled={!canReset}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t.reset}
        </Button>
        <span className="asm-fb-updating" role="status" aria-live="polite">
          {updating ? t.updating : ""}
        </span>
      </div>
    </section>
  );
}

/** Search box: applies 300 ms after the last change, or at once on Enter. */
export function SearchFilter({
  id,
  label,
  placeholder,
  value,
  onChange,
  maxLength = 120,
}: {
  id: string;
  label: string;
  placeholder?: string;
  /** The applied search (from the URL). */
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  maxLength?: number;
}) {
  const applied = value ?? "";
  const [text, setText] = useState(applied);
  const settled = useDebounced(text, 300);
  // The latest applied value and callback, read by the effects without re-running them.
  const latest = useRef({ applied, onChange });
  latest.current = { applied, onChange };
  // What this box last sent, in the form the URL keeps (trimmed, spaces collapsed).
  const committed = useRef(applied);

  // The text itself is never rewritten while typing; it is cleaned only here.
  const commit = (raw: string) => {
    const clean = cleanSearch(raw) ?? "";
    if (clean === latest.current.applied) return;
    committed.current = clean;
    latest.current.onChange(clean || undefined);
  };

  useEffect(() => {
    commit(settled);
  }, [settled]);

  // Only a change from elsewhere (Reset filters, a link) replaces the text; the
  // URL echoing what this box sent leaves the typing alone.
  useEffect(() => {
    if (applied === committed.current) return;
    committed.current = applied;
    setText(applied);
  }, [applied]);

  return (
    <Field label={label} htmlFor={id}>
      <div className="asm-fb-search">
        <Search className="asm-fb-search-icon" aria-hidden="true" />
        <Input
          id={id}
          type="search"
          value={text}
          maxLength={maxLength}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit(text);
          }}
        />
      </div>
    </Field>
  );
}

export type Option = { value: string; label: string };

/** A labelled select; "all" means no filter. */
export function SelectFilter({
  id,
  label,
  value,
  allLabel,
  options,
  onChange,
  error,
  className = "w-44",
}: {
  id: string;
  label: string;
  value: string | undefined;
  /** The "no filter" choice; leave out when the filter always has a value. */
  allLabel?: string;
  options: Option[];
  onChange: (value: string | undefined) => void;
  error?: string | null;
  className?: string;
}) {
  return (
    <Field label={label} htmlFor={id} error={error}>
      <Select
        value={value ?? ALL}
        onValueChange={(next) => onChange(next === ALL ? undefined : next)}
      >
        <SelectTrigger id={id} className={className}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {allLabel ? <SelectItem value={ALL}>{allLabel}</SelectItem> : null}
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

/**
 * Two day/month/year fields. Either end may stay empty; when both are set the
 * other end moves so the range stays in order and at most MAX_RANGE_DAYS long.
 */
export function DateRangeFilter({
  t,
  idPrefix,
  fromLabel,
  toLabel,
  from,
  to,
  onChange,
}: {
  t: TableStrings;
  idPrefix: string;
  fromLabel: string;
  toLabel: string;
  from: string | undefined;
  to: string | undefined;
  onChange: (range: { from?: string; to?: string }) => void;
}) {
  const hintId = `${idPrefix}-range-hint`;
  const set = (changed: "from" | "to", value: string) => {
    const next =
      changed === "from" ? { from: value || undefined, to } : { from, to: value || undefined };
    onChange(clampRange(next.from, next.to, changed));
  };
  return (
    <>
      <span id={hintId} className="sr-only">
        {t.dateFormat}. {t.maxRange(MAX_RANGE_DAYS)}
      </span>
      <Field label={fromLabel} htmlFor={`${idPrefix}-from`}>
        <div className="w-40">
          <DateInput
            id={`${idPrefix}-from`}
            value={from ?? ""}
            min={to ? addDays(to, -(MAX_RANGE_DAYS - 1)) : undefined}
            aria-describedby={hintId}
            onChange={(event) => set("from", event.target.value)}
          />
        </div>
      </Field>
      <Field label={toLabel} htmlFor={`${idPrefix}-to`}>
        <div className="w-40">
          <DateInput
            id={`${idPrefix}-to`}
            value={to ?? ""}
            max={from ? addDays(from, MAX_RANGE_DAYS - 1) : undefined}
            aria-describedby={hintId}
            onChange={(event) => set("to", event.target.value)}
          />
        </div>
      </Field>
    </>
  );
}
