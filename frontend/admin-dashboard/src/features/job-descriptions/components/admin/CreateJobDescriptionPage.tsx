// Spec 022: "Create job description" for an employee who has none. The same
// editor as a draft; Create draft writes it (POST /job-descriptions) and opens
// it, where HR previews and sends it. Nothing is sent from here.
import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import type { JdAdminStrings } from "../../i18n/admin-en";
import { cleanDraft, draftProblems, emptyContent } from "../../model/content";
import type { DraftInput } from "../../model/types";
import {
  errorCode,
  errorText,
  useJdActions,
  usePeople,
  type PersonOption,
} from "../../queries/admin";
import { DraftEditor } from "./DraftEditor";
import { JdPage } from "./JdShell";
import { useJdStrings } from "./strings";

export function CreateJobDescriptionPage({ employeeId }: { employeeId: string | null }) {
  const t = useJdStrings();
  const people = usePeople(Boolean(employeeId));
  const person = people.data?.find((entry) => entry.id === employeeId) ?? null;
  return (
    <JdPage
      back={t.detail.back}
      title={person ? t.create.title(person.name) : t.list.actions.create}
      description={t.create.description}
    >
      {!employeeId || (people.isSuccess && !person) ? (
        <p className="jd-note" data-tone="bad" role="alert">
          {t.create.noEmployee}
        </p>
      ) : people.isPending ? (
        <p role="status" className="jd-hint">
          {t.detail.loading}
        </p>
      ) : people.isError ? (
        <div role="alert" className="jd-note" data-tone="bad">
          <p>{errorText(people.error, t.detail.loadFailed)}</p>
          <Button size="sm" variant="outline" onClick={() => void people.refetch()}>
            {t.detail.tryAgain}
          </Button>
        </div>
      ) : person ? (
        <CreateForm t={t} person={person} />
      ) : null}
    </JdPage>
  );
}

function CreateForm({ t, person }: { t: JdAdminStrings; person: PersonOption }) {
  const navigate = useNavigate();
  const { create } = useJdActions();
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<DraftInput>(() => ({
    job_title: person.jobTitle ?? "",
    department: null,
    language: t.lang,
    effective_date: null,
    content: emptyContent(t.create.defaultAcknowledgement),
    update_job_title: true,
    what_changed: null,
  }));
  // Saving needs what the server requires of any draft: a title and the
  // acknowledgement text (draftProblems already reports the title).
  const problems = (() => {
    const found = draftProblems(draft);
    if (!draft.content.acknowledgement_text.trim())
      found.push({ field: "acknowledgement_text", problem: "required" });
    return found;
  })();
  // Before the first Create, only "too long" shows; afterwards everything.
  const shown = tried ? problems : problems.filter((problem) => problem.problem !== "required");

  const save = () => {
    setTried(true);
    if (problems.length > 0) {
      toast.error(t.detail.fixFirst);
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(".jd-editor [aria-invalid='true']")?.focus(),
      );
      return;
    }
    create.mutate(
      { employeeId: person.id, body: cleanDraft(draft) },
      {
        onSuccess: (detail) => {
          toast.success(t.create.created);
          const version = detail.versions.find((entry) => entry.state === "draft");
          void navigate({
            to: "/people/job-descriptions/$id",
            params: { id: detail.id },
            search: version ? { v: version.id } : {},
            replace: true,
          });
        },
        onError: (error) => {
          if (errorCode(error) === "JD_DUPLICATE_EMPLOYEE") {
            toast.error(t.create.exists);
            void navigate({ to: "/people/job-descriptions", search: { q: person.name } });
          } else toast.error(errorText(error, t.create.failed));
        },
      },
    );
  };

  return (
    <section aria-label={t.create.title(person.name)}>
      <div className="jd-version-bar" data-sticky="">
        <div className="jd-version-actions">
          <Button size="sm" disabled={create.isPending} onClick={save}>
            <Save className="h-4 w-4" aria-hidden="true" />{" "}
            {create.isPending ? t.create.saving : t.create.save}
          </Button>
        </div>
      </div>
      <DraftEditor
        t={t}
        draft={draft}
        onChange={setDraft}
        problems={shown}
        whatChangedRequired={false}
        currentTitle={person.jobTitle}
      />
    </section>
  );
}
