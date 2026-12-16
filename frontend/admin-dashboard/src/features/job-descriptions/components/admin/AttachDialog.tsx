// Spec 022: attach an Unassigned handbook record to an employee. He gets it as
// a draft; nothing is sent. The server refuses an employee who already has a
// job description.
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Button } from "@/components/admin/button";
import { adminAreaProps } from "../../../assessments/i18n/admin";
import { errorText, useJdActions, usePeople, useTeams } from "../../queries/admin";
import { PersonPicker } from "./PersonPicker";
import { useJdStrings } from "./strings";

export function AttachDialog({
  jdId,
  recordName,
  onClose,
  onDone,
}: {
  jdId: string;
  recordName: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useJdStrings();
  const people = usePeople();
  const teams = useTeams();
  const { attach } = useJdActions();
  const [employee, setEmployee] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groups = useMemo(() => {
    const teamName = (id: string) => teams.data?.find((team) => team.id === id)?.name;
    return [
      {
        options: (people.data ?? []).map((person) => ({
          value: person.id,
          label: person.name,
          hint: t.import.candidate(
            person.teamIds.map(teamName).filter(Boolean).join(", ") || null,
            person.jobTitle,
            null,
          ),
        })),
      },
    ];
  }, [people.data, teams.data, t]);
  const chosen = people.data?.find((person) => person.id === employee);
  const dir = t.lang === "ar" ? "rtl" : "ltr";

  const submit = () => {
    if (!employee) {
      setError(t.attach.choose);
      return;
    }
    attach.mutate(
      { jd: jdId, employeeId: employee },
      {
        onSuccess: () => {
          toast.success(t.attach.done(chosen?.name ?? ""));
          onDone?.();
          onClose();
        },
        onError: (failure) => setError(errorText(failure, t.attach.failed)),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => (!open && !attach.isPending ? onClose() : undefined)}>
      <DialogContent {...adminAreaProps(t.lang)}>
        <DialogHeader>
          <DialogTitle>{t.attach.title}</DialogTitle>
          <DialogDescription>{t.attach.body(recordName)}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <span id="jd-attach-label" className="text-xs font-medium text-muted-foreground">
            {t.attach.employee}
          </span>
          <PersonPicker
            id="jd-attach-person"
            labelledBy="jd-attach-label"
            value={employee}
            groups={groups}
            onChange={(value) => {
              setEmployee(value);
              setError(null);
            }}
            placeholder={t.attach.choose}
            searchLabel={t.attach.search}
            empty={people.isError ? t.attach.loadFailed : t.attach.noMatch}
            invalid={Boolean(error)}
            describedBy={error ? "jd-attach-error" : undefined}
            dir={dir}
            lang={t.lang}
          />
          {error ? (
            <p id="jd-attach-error" role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={attach.isPending}>
            {t.send.cancel}
          </Button>
          <Button
            onClick={submit}
            disabled={attach.isPending}
            aria-busy={attach.isPending || undefined}
          >
            {t.attach.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
