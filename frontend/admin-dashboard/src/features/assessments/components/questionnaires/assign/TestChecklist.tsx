// Published tests this admin may give, ticked one by one (at most 20). Leaders
// only get tests they wrote; the staff survey never takes a rule, and a
// schedule never takes an exam opened with a code (`openOnly`).
import { useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { BULK_LIMITS } from "../../../model/assignments";
import type { FormTest } from "../../../model/schedules";
import { useAssessmentAccess } from "../../../queries/access";
import { usePublishedTests } from "../../../queries/admin-bank";
import { useDebounced } from "../../admin/admin-ui";
import { useAssignStrings } from "./strings";

export function TestChecklist({
  chosen,
  onToggle,
  openOnly = false,
  hidden = [],
  max = BULK_LIMITS.tests,
  children,
}: {
  chosen: FormTest[];
  onToggle: (test: FormTest, on: boolean) => void;
  openOnly?: boolean;
  /** Tests not offered (already in the schedule). */
  hidden?: string[];
  max?: number;
  /** The chosen tests, shown the caller's own way instead of as chips. */
  children?: ReactNode;
}) {
  const { t } = useAssignStrings();
  const s = t.picker;
  const access = useAssessmentAccess().data;
  const [search, setSearch] = useState("");
  const settled = useDebounced(search, 300);
  const tests = usePublishedTests("", true, settled);
  const rows = (tests.data?.data ?? []).filter(
    (row) =>
      row.kind !== "staff_survey" &&
      (!openOnly || row.track === "open") &&
      !hidden.includes(row.instrument_id) &&
      (access?.is_hr || (row.can_edit && !row.content_withheld)),
  );
  const chosenIds = new Set(chosen.map((test) => test.id));
  const full = chosen.length >= max;
  return (
    <fieldset className="grid gap-2">
      <legend className="qs-legend">{s.legend}</legend>
      {chosen.length > 0 && children ? (
        children
      ) : chosen.length > 0 ? (
        <ul className="asm-chips" aria-label={s.chosen}>
          {chosen.map((test) => (
            <li key={test.id} className="asm-chip">
              {test.title}
              <button
                type="button"
                aria-label={t.who.remove(test.title)}
                onClick={() => onToggle(test, false)}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">{s.hint(max)}</p>
      )}
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          aria-label={s.search}
          placeholder={s.placeholder}
          className="ps-8"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="max-h-56 overflow-auto rounded-lg border border-border">
        {tests.isError ? (
          <p className="p-3 text-sm text-destructive">
            {s.failed}{" "}
            <button type="button" className="underline" onClick={() => void tests.refetch()}>
              {t.tryAgain}
            </button>
          </p>
        ) : tests.isPending ? (
          <p className="p-3 text-sm text-muted-foreground">{s.loading}</p>
        ) : rows.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">
            {settled ? s.noMatch : access?.is_hr ? s.none : s.noneOwn}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((row) => {
              const on = chosenIds.has(row.instrument_id);
              return (
                <li key={row.instrument_id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
                    <Checkbox
                      checked={on}
                      disabled={!on && full}
                      onCheckedChange={(value) =>
                        onToggle(
                          {
                            id: row.instrument_id,
                            code: row.code,
                            title: row.title,
                            itemCount: row.item_count,
                            track: row.track,
                            state: row.state,
                            once: false,
                          },
                          value === true,
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{row.title}</span>
                    <span className="text-xs text-muted-foreground">{row.code}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {full ? <p className="text-xs text-muted-foreground">{s.full(max)}</p> : null}
    </fieldset>
  );
}
