// People page: "Assign tests" for the ticked employees, or for everyone the
// current filters show. Rendered only when assessments are on and the viewer
// may assign (HR, General Admin, or a team leader for his teams).
import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { ClipboardList, X } from "lucide-react";
import { Button } from "@/components/admin/button";
import { BULK_LIMITS } from "../../model/assignments";
import { AssignTestsDialog } from "./AssignTestsDialog";

export function AssignTestsBar({
  selectedIds,
  filteredIds,
  filtered,
  clear,
}: {
  selectedIds: string[];
  /** Employees shown by the current filters (every page). */
  filteredIds: string[];
  filtered: boolean;
  clear: () => void;
}) {
  const tx = useAdminText();
  const [target, setTarget] = useState<string[] | null>(null);
  const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;
  const tooMany = (ids: string[]) => ids.length > BULK_LIMITS.people;
  return (
    <div
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-2 text-sm"
      role="region"
      aria-label={tx("Assign tests")}
    >
      <span className="text-muted-foreground">
        {selectedIds.length > 0
          ? tx("{0} ticked.", people(selectedIds.length))
          : filtered
            ? tx(
                "Tick people to assign them tests, or assign tests to all {0} shown.",
                people(filteredIds.length),
              )
            : tx("Tick people to assign them tests, or filter the list first.")}
      </span>
      <div className="flex flex-wrap gap-2">
        {selectedIds.length > 0 ? (
          <>
            <Button size="sm" variant="ghost" onClick={clear}>
              <X className="h-4 w-4" /> {tx("Clear")}
            </Button>
            <Button
              size="sm"
              disabled={tooMany(selectedIds)}
              title={
                tooMany(selectedIds)
                  ? tx("Tick at most {0} people.", BULK_LIMITS.people)
                  : undefined
              }
              onClick={() => setTarget(selectedIds)}
            >
              <ClipboardList className="h-4 w-4" /> {tx("Assign tests")}
            </Button>
          </>
        ) : filtered && filteredIds.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={tooMany(filteredIds)}
            title={
              tooMany(filteredIds)
                ? tx("Narrow the filters to {0} people or fewer.", BULK_LIMITS.people)
                : undefined
            }
            onClick={() => setTarget(filteredIds)}
          >
            <ClipboardList className="h-4 w-4" /> {tx("Assign tests to all")}{" "}
            {people(filteredIds.length)}
          </Button>
        ) : null}
      </div>
      {target ? (
        <AssignTestsDialog
          target={{ employeeIds: target }}
          who={people(target.length)}
          close={() => setTarget(null)}
          onDone={clear}
        />
      ) : null}
    </div>
  );
}
