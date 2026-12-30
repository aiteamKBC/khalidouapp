// The bar over the test bank: what is ticked, then "Assign" or "Add to schedule".
import { useState } from "react";
import { CalendarPlus, ClipboardList, X } from "lucide-react";
import { Button } from "@/components/admin/button";
import { adminAreaProps } from "../../../i18n/admin";
import type { FormTest } from "../../../model/schedules";
import { AssignTestsDialog } from "../../admin/AssignTestsDialog";
import { AddToScheduleDialog } from "../schedules/AddToScheduleDialog";
import "./assign.css";
import { useAssignStrings } from "./strings";

export function BankSelection({ tests, clear }: { tests: FormTest[]; clear: () => void }) {
  const { t, language } = useAssignStrings();
  const [open, setOpen] = useState<"assign" | "schedule" | null>(null);
  const drafts = tests.filter((test) => test.state === "draft").length;
  const comma = language === "ar" ? "، " : ", ";
  // The dialogs keep their own copy of the ticks, so clearing them behind an
  // outcome screen doesn't empty it.
  return (
    <div
      className="qs-bar"
      role="region"
      aria-label={t.bar.label}
      data-on={tests.length > 0}
      {...adminAreaProps(language)}
    >
      <span aria-live="polite">
        {tests.length === 0
          ? t.bar.hint
          : [t.bar.ticked(tests.length), ...(drafts > 0 ? [t.bar.drafts(drafts)] : [])].join(comma)}
      </span>
      {tests.length > 0 ? (
        <div>
          <Button size="sm" variant="ghost" onClick={clear}>
            <X className="h-4 w-4" /> {t.bar.clear}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setOpen("schedule")}>
            <CalendarPlus className="h-4 w-4" /> {t.bar.addToSchedule}
          </Button>
          <Button size="sm" onClick={() => setOpen("assign")}>
            <ClipboardList className="h-4 w-4" /> {t.bar.assign}
          </Button>
        </div>
      ) : null}
      {open === "assign" ? (
        <AssignTestsDialog tests={tests} close={() => setOpen(null)} onDone={clear} />
      ) : null}
      {open === "schedule" ? (
        <AddToScheduleDialog tests={tests} close={() => setOpen(null)} onDone={clear} />
      ) : null}
    </div>
  );
}
