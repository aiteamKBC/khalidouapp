import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import {
  blankCandidateForm,
  candidateErrorText,
  candidatesOnPeople,
  createBody,
  formProblems,
  hasProblems,
  type CandidateForm,
} from "../../model/candidate-view";
import { useAssessmentAccess } from "../../queries/access";
import { errorCode, newRequestKey } from "../../queries/admin-common";
import { useCreateCandidate } from "../../queries/candidates";
import { Field } from "../admin/AdminParts";
import { CandidateFields, ExamPicker } from "./CandidateForm";
import { PasswordPanel } from "./OneTimeSecret";

/** People page hook: renders nothing unless HR and the candidates switch is on. */
export function AddCandidateButton({ className }: { className?: string }) {
  const tx = useAdminText();
  const access = useAssessmentAccess();
  const [open, setOpen] = useState(false);
  // The one-time password lives here, in component state only, until closed.
  const [secret, setSecret] = useState<{ id: string; name: string; password: string } | null>(null);
  const navigate = useNavigate();
  if (!candidatesOnPeople(access.data)) return null;
  return (
    <>
      <Button variant="outline" className={className} onClick={() => setOpen(true)}>
        <UserPlus className="mr-2 h-4 w-4" /> {tx("Add candidate")}
      </Button>
      {open ? (
        <AddCandidateDialog
          close={() => setOpen(false)}
          created={(value) => {
            setOpen(false);
            setSecret(value);
          }}
        />
      ) : null}
      {secret ? (
        <PasswordPanel
          fresh
          candidateName={secret.name}
          password={secret.password}
          onClose={() => {
            const { id, name } = secret;
            setSecret(null);
            toast.success(tx("{0} is on the Candidates list.", name), {
              action: {
                label: tx("Open"),
                onClick: () =>
                  void navigate({
                    to: "/assessments/candidates/$candidateId",
                    params: { candidateId: id },
                  }),
              },
            });
          }}
        />
      ) : null}
    </>
  );
}

function AddCandidateDialog({
  close,
  created,
}: {
  close: () => void;
  created: (value: { id: string; name: string; password: string }) => void;
}) {
  const tx = useAdminText();
  const create = useCreateCandidate();
  const [form, setForm] = useState<CandidateForm>(blankCandidateForm);
  const [exams, setExams] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // One key per dialog: a retry after a dropped connection can't create him twice.
  const [requestKey] = useState(newRequestKey);
  const problems = formProblems(form);

  const save = async () => {
    setTried(true);
    setFailure(null);
    if (hasProblems(problems)) return;
    try {
      const result = await create.run(createBody(form, exams, requestKey));
      if (result)
        created({
          id: result.candidate.id,
          name: result.candidate.name,
          password: result.temporary_password,
        });
    } catch (error) {
      setFailure(
        candidateErrorText(errorCode(error), error instanceof Error ? error.message : undefined),
      );
    }
  };

  return (
    <Dialog open onOpenChange={(value) => (!value && !create.pending ? close() : undefined)}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Add candidate")}</DialogTitle>
          <DialogDescription>
            {tx(
              "For interview testing only. He is not staff: he signs in only at the exam link, with his email and a temporary password, until his sign-in expires (14 days by default) or his last exam is submitted. No email is ever sent to him.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <CandidateFields
            form={form}
            set={(patch) => setForm((current) => ({ ...current, ...patch }))}
            problems={tried ? problems : null}
            idPrefix="add-candidate"
          />
          <Field
            label={tx("Exams to take (optional)")}
            hint={tx("You can add or remove exams later.")}
          >
            <ExamPicker selected={exams} onChange={setExams} idPrefix="add-candidate" />
          </Field>
          {failure ? (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.pending} onClick={close}>
              {tx("Cancel")}
            </Button>
            <Button type="submit" loading={create.pending}>
              {tx("Add candidate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
