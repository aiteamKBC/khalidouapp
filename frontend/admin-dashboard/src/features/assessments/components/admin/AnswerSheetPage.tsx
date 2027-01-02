import { useAdminText } from "@/i18n/admin-text";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, FileDown, History, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/admin/button";
import type { AnswerSheet } from "../../model/admin-types";
import { pdfFileName } from "../../model/answer-sheet";
import { errorMessage } from "../../queries/admin-common";
import { useAnswerSheet, useResetAttempt } from "../../queries/admin-exams";
import { useAssessmentAccess } from "../../queries/access";
import { TimelineDialog } from "./logs/TimelineDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { AssessmentsPage, QueryState } from "./AdminParts";
import { AnswerSheetBody } from "./AnswerSheetBody";
import { CorrectionBar, CorrectionForm } from "./CorrectionPanel";
import { ExitLogBlock } from "./ExitLogBlock";
import { TestImageScope } from "./test-image-scope";
import "./answer-sheet.css";

// One submitted exam, question by question, for HR and the leader of the
// request's team (employees and candidates alike). What is sent is decided on
// the server: correct answers only for HR, nothing but scores for a test the
// leader can be given himself. "Save as PDF" prints the sheet alone; the
// browser names the PDF after the document title, set here for the print.

export function AnswerSheetPage({ attemptId }: { attemptId: string }) {
  const tx = useAdminText();
  const sheet = useAnswerSheet(attemptId);
  // Spec 020: HR's correction mode replaces the sheet until saved or cancelled.
  const [correcting, setCorrecting] = useState(false);
  const router = useRouter();
  const back = () => {
    if (window.history.length > 1) router.history.back();
    else void router.navigate({ to: "/assessments/results" });
  };
  return (
    <AssessmentsPage
      title={tx("Answer sheet")}
      description={tx("Each question with the answer given. Only HR sees the correct answers.")}
      actions={
        <div className="flex gap-2">
          <Button variant="outline" onClick={back}>
            <ArrowLeft className="h-4 w-4" /> {tx("Back")}
          </Button>
          {sheet.data ? <ViewLogButton sheet={sheet.data} /> : null}
          {sheet.data?.can_reset ? <ResetAttemptButton sheet={sheet.data} /> : null}
          {sheet.data ? <SavePdfButton sheet={sheet.data} /> : null}
        </div>
      }
    >
      <QueryState query={sheet} subject={tx("the answer sheet")}>
        {(data) => (
          <TestImageScope.Provider value={data.exam.instrument_id}>
            {data.exit_log ? <ExitLogBlock log={data.exit_log} /> : null}
            {data.can_correct && correcting ? (
              <CorrectionForm sheet={data} onDone={() => setCorrecting(false)} />
            ) : (
              <>
                {data.can_correct ? (
                  <CorrectionBar sheet={data} onCorrect={() => setCorrecting(true)} />
                ) : null}
                <AnswerSheetBody sheet={data} />
              </>
            )}
            <PrintCopy sheet={data} />
          </TestImageScope.Provider>
        )}
      </QueryState>
    </AssessmentsPage>
  );
}

/** Spec 021: HR opens this attempt's log (activity, errors, problem reports). */
function ViewLogButton({ sheet }: { sheet: AnswerSheet }) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const [open, setOpen] = useState(false);
  if (!access?.is_hr) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <History className="h-4 w-4" aria-hidden="true" /> {tx("View log")}
      </Button>
      {open ? (
        <TimelineDialog
          attemptId={sheet.attempt_id}
          name={sheet.person.name}
          close={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ResetAttemptButton({ sheet }: { sheet: AnswerSheet }) {
  const tx = useAdminText();
  const reset = useResetAttempt();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const name = sheet.person.name;
  const confirm = () =>
    reset.mutate(
      { attemptId: sheet.attempt_id, reason: reason.trim(), revision: sheet.revision ?? 1 },
      {
        onSuccess: () => {
          toast.success(
            tx(
              "Attempt reset. {0} can take this exam again with a new code from Codes & sessions.",
              name,
            ),
          );
          setOpen(false);
        },
        onError: (error) => toast.error(errorMessage(error, tx("The attempt could not be reset."))),
      },
    );
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <RotateCcw className="h-4 w-4" /> {tx("Reset attempt")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {tx("Reset")} {name}
              {tx("'s attempt?")}
            </DialogTitle>
            <DialogDescription>
              {tx(
                "The answers and result stay on record, but this attempt no longer counts. The exam is ready again for",
              )}{" "}
              {name}
              {tx("; reveal a new code when they should take it. If")} {name}{" "}
              {tx("is signed in at the exam link now, that session ends.")}
            </DialogDescription>
          </DialogHeader>
          <label className="grid gap-1 text-sm">
            {tx("Reason (kept in the record)")}
            <Input
              value={reason}
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tx("Keep the attempt")}
            </Button>
            <Button
              onClick={confirm}
              disabled={!reason.trim() || reset.isPending}
              loading={reset.isPending}
            >
              {tx("Reset attempt")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SavePdfButton({ sheet }: { sheet: AnswerSheet }) {
  const tx = useAdminText();
  const save = () => {
    const previous = document.title;
    const restore = () => {
      document.title = previous;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    document.title = pdfFileName(sheet);
    window.print();
  };
  return (
    <Button onClick={save}>
      <FileDown className="h-4 w-4" /> {tx("Save as PDF")}
    </Button>
  );
}

/** The same sheet, mounted straight under <body> so printing shows it alone. */
function PrintCopy({ sheet }: { sheet: AnswerSheet }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const root = document.createElement("div");
    root.className = "admin-ui asm-print-root";
    root.setAttribute("aria-hidden", "true");
    document.body.appendChild(root);
    document.body.classList.add("asm-printing-sheet");
    setTarget(root);
    return () => {
      document.body.classList.remove("asm-printing-sheet");
      root.remove();
    };
  }, []);
  return target ? createPortal(<AnswerSheetBody sheet={sheet} print />, target) : null;
}
