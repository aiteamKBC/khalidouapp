// Spec 022: the employee's job description (Profile page in the portal). A
// sent version is shown in full with HR's "What changed" and the changes
// since the version he last saw highlighted; one Approve with a single
// confirmation, or Request changes with a comment. A banner stays until he
// answers. After approval the version in force stays visible with its date
// and PDF, and "Request an edit" uses the same comment box.
import { useState } from "react";
import { Check, FileDown, MessageSquareText } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDisplayDay } from "@/lib/display-dates";
import { JobDescriptionDocument } from "../components/JobDescriptionDocument";
import { stringsFor, type EmployeeJdStrings } from "../i18n";
import { LIMITS, commentProblem } from "../model/content";
import { documentView, sectionHeadings } from "../model/document-view";
import type { DocLanguage, EmployeeVersion } from "../model/types";
import {
  errorCode,
  errorText,
  useMyJobDescription,
  useMyJobDescriptionActions,
} from "../queries/employee";
import "./jd-employee.css";

const ANY_SECTION = "__all__";

export function JobDescriptionSection({
  source,
  language,
}: {
  source: "portal";
  /** The screen's language; by default the language of the job description itself. */
  language?: DocLanguage;
}) {
  const query = useMyJobDescription(source);
  const data = query.data;
  const docLanguage = data?.pending?.language ?? data?.in_force?.language ?? "en";
  const t = stringsFor(language ?? docLanguage);

  return (
    <section className="jd-emp" dir={t.dir} lang={t.lang} aria-labelledby="jd-emp-h">
      <h2 id="jd-emp-h" className="jd-emp-title">
        {t.heading}
      </h2>
      {query.isPending ? (
        <p role="status" className="jd-emp-muted">
          {t.loading}
        </p>
      ) : query.isError ? (
        <div role="alert" className="jd-emp-banner" data-tone="bad">
          <p>{t.loadFailed}</p>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            {t.tryAgain}
          </Button>
        </div>
      ) : !data || (!data.pending && !data.in_force) ? (
        <>{data?.open_request ? <OpenRequest t={t} /> : <p className="jd-emp-muted">{t.none}</p>}</>
      ) : (
        <Content t={t} />
      )}
    </section>
  );
}

function OpenRequest({ t }: { t: EmployeeJdStrings }) {
  const { data } = useMyJobDescription("portal");
  const request = data?.open_request;
  if (!request) return null;
  const day = formatDisplayDay(request.created_at, t.lang) ?? "";
  return (
    <div className="jd-emp-banner" data-tone="wait" role="status">
      <p>{request.kind === "edit" ? t.editWaitingBanner(day) : t.waitingBanner(day)}</p>
      <p className="jd-emp-label">{t.yourComment}</p>
      <blockquote className="jd-emp-quote" dir="auto">
        {request.comment}
      </blockquote>
    </div>
  );
}

function Content({ t }: { t: EmployeeJdStrings }) {
  const { data } = useMyJobDescription("portal");
  const actions = useMyJobDescriptionActions();
  const [asking, setAsking] = useState<"changes" | "edit" | null>(null);
  const [approving, setApproving] = useState(false);
  const [compare, setCompare] = useState(true);
  if (!data) return null;
  const { pending, in_force: inForce } = data;
  const seen =
    data.previous_seen ?? (pending && inForce && inForce.id !== pending.id ? inForce : null);
  const whatChanged = data.what_changed ?? pending?.what_changed ?? null;

  const pdf = (version: EmployeeVersion) =>
    actions.pdf.mutate(
      { versionId: version.id, name: version.job_title || t.heading },
      { onError: (error) => toast.error(errorText(error, t.downloadFailed)) },
    );

  return (
    <>
      {pending ? (
        <div className="jd-emp-pending">
          <div className="jd-emp-banner" data-tone="action" role="status">
            <p className="jd-emp-banner-text">
              {seen ? t.pendingBannerNew(pending.number) : t.pendingBanner}
            </p>
            {pending.sent_at ? (
              <p className="jd-emp-muted">
                {t.sentOn(formatDisplayDay(pending.sent_at, t.lang) ?? "")}
              </p>
            ) : null}
            <div className="jd-emp-actions">
              <Button onClick={() => setApproving(true)}>
                <Check className="h-4 w-4" aria-hidden="true" /> {t.approve}
              </Button>
              <Button variant="outline" onClick={() => setAsking("changes")}>
                <MessageSquareText className="h-4 w-4" aria-hidden="true" /> {t.requestChanges}
              </Button>
            </div>
          </div>
          {whatChanged ? (
            <div className="jd-emp-changed">
              <p className="jd-emp-label">{t.whatChanged}</p>
              <p dir="auto">{whatChanged}</p>
            </div>
          ) : null}
          {seen ? (
            <label className="jd-emp-check">
              <input
                type="checkbox"
                checked={compare}
                onChange={(event) => setCompare(event.target.checked)}
              />
              <span>
                {t.compare}
                <span className="jd-emp-muted jd-emp-legend">{t.compareLegend}</span>
              </span>
            </label>
          ) : null}
          <PendingDocument t={t} pending={pending} seen={seen && compare ? seen : null} />
          {/* The same answer again after the document: no scrolling back up to approve. */}
          <div className="jd-emp-actions jd-emp-actions-end">
            <Button onClick={() => setApproving(true)}>
              <Check className="h-4 w-4" aria-hidden="true" /> {t.approve}
            </Button>
            <Button variant="outline" onClick={() => setAsking("changes")}>
              <MessageSquareText className="h-4 w-4" aria-hidden="true" /> {t.requestChanges}
            </Button>
          </div>
        </div>
      ) : null}

      {!pending && data.open_request ? <OpenRequest t={t} /> : null}

      {!pending && inForce ? (
        <div className="jd-emp-inforce">
          <div className="jd-emp-inforce-bar">
            <p className="jd-emp-status">
              <span className="jd-emp-pill">{t.inForce}</span>
              {inForce.approved_at
                ? t.approvedOn(formatDisplayDay(inForce.approved_at, t.lang) ?? "")
                : null}
            </p>
            <div className="jd-emp-actions">
              <Button
                variant="outline"
                size="sm"
                disabled={actions.pdf.isPending}
                onClick={() => pdf(inForce)}
              >
                <FileDown className="h-4 w-4" aria-hidden="true" />{" "}
                {actions.pdf.isPending ? t.downloading : t.downloadPdf}
              </Button>
              {!data.open_request ? (
                <Button variant="outline" size="sm" onClick={() => setAsking("edit")}>
                  <MessageSquareText className="h-4 w-4" aria-hidden="true" /> {t.requestEdit}
                </Button>
              ) : null}
            </div>
          </div>
          <JobDescriptionDocument
            view={documentView(inForce)}
            versionNumber={inForce.number}
            headingLevel={3}
          />
        </div>
      ) : null}

      {approving && pending ? (
        <AlertDialog
          open
          onOpenChange={(open) =>
            !open && !actions.approve.isPending ? setApproving(false) : undefined
          }
        >
          <AlertDialogContent dir={t.dir} lang={t.lang}>
            <AlertDialogHeader>
              <AlertDialogTitle>{t.approveTitle}</AlertDialogTitle>
              <AlertDialogDescription>
                {t.approveBody(pending.job_title, pending.number)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={actions.approve.isPending}>{t.cancel}</AlertDialogCancel>
              <Button
                disabled={actions.approve.isPending}
                aria-busy={actions.approve.isPending || undefined}
                onClick={() =>
                  actions.approve.mutate(
                    { versionId: pending.id, contentHash: pending.content_hash },
                    {
                      onSuccess: () => {
                        toast.success(t.approved);
                        setApproving(false);
                      },
                      onError: (error) => {
                        // The text changed after he opened it: the list reloads (the
                        // action refreshes it); he reads the new text before approving.
                        if (errorCode(error) === "JD_CHANGED") {
                          setApproving(false);
                          toast.error(t.changedSinceOpened);
                        } else toast.error(errorText(error, t.approveFailed));
                      },
                    },
                  )
                }
              >
                {actions.approve.isPending ? t.approving : t.approveConfirm}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}

      {asking ? (
        <RequestDialog
          t={t}
          kind={asking}
          sections={headingsOf(asking === "changes" ? pending : (inForce ?? pending))}
          busy={actions.requestChanges.isPending || actions.requestEdit.isPending}
          onClose={() => setAsking(null)}
          onSend={(comment, section) => {
            const done = {
              onSuccess: () => {
                toast.success(t.sentToHr);
                setAsking(null);
              },
              onError: (error: unknown) => toast.error(errorText(error, t.sendFailed)),
            };
            if (asking === "changes" && pending)
              actions.requestChanges.mutate({ versionId: pending.id, comment, section }, done);
            else actions.requestEdit.mutate({ comment, section }, done);
          }}
        />
      ) : null}
    </>
  );
}

const headingsOf = (version: EmployeeVersion | null) =>
  version ? [...new Set(sectionHeadings(version))] : [];

function PendingDocument({
  t,
  pending,
  seen,
}: {
  t: EmployeeJdStrings;
  pending: EmployeeVersion;
  seen: EmployeeVersion | null;
}) {
  const view = documentView(pending, seen);
  return (
    <>
      {seen && !view.changed ? <p className="jd-emp-muted">{t.noChanges}</p> : null}
      <JobDescriptionDocument view={view} versionNumber={pending.number} headingLevel={3} />
    </>
  );
}

function RequestDialog({
  t,
  kind,
  sections,
  busy,
  onClose,
  onSend,
}: {
  t: EmployeeJdStrings;
  kind: "changes" | "edit";
  sections: string[];
  busy: boolean;
  onClose: () => void;
  onSend: (comment: string, section?: string) => void;
}) {
  const [comment, setComment] = useState("");
  const [section, setSection] = useState(ANY_SECTION);
  const [touched, setTouched] = useState(false);
  const problem = commentProblem(comment);
  const shownProblem = touched ? problem : null;
  const message =
    shownProblem === "short"
      ? t.commentShort(LIMITS.comment.min)
      : shownProblem === "long"
        ? t.commentLong(LIMITS.comment.max)
        : null;
  const length = comment.trim().length;
  return (
    <Dialog open onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <DialogContent dir={t.dir} lang={t.lang}>
        <DialogHeader>
          <DialogTitle>{kind === "edit" ? t.editTitle : t.changesTitle}</DialogTitle>
          <DialogDescription>{kind === "edit" ? t.editBody : t.changesBody}</DialogDescription>
        </DialogHeader>
        <form
          className="jd-emp-form"
          onSubmit={(event) => {
            event.preventDefault();
            setTouched(true);
            if (problem) {
              document.getElementById("jd-emp-comment")?.focus();
              return;
            }
            onSend(comment.trim(), section === ANY_SECTION ? undefined : section);
          }}
        >
          <div className="jd-emp-field">
            <label htmlFor="jd-emp-comment" className="jd-emp-label">
              {t.comment}
            </label>
            <Textarea
              id="jd-emp-comment"
              dir="auto"
              rows={5}
              value={comment}
              maxLength={LIMITS.comment.max + 200}
              aria-invalid={message ? true : undefined}
              aria-describedby="jd-emp-comment-hint jd-emp-comment-count"
              onChange={(event) => setComment(event.target.value)}
              onBlur={() => setTouched(comment.length > 0)}
            />
            <div className="jd-emp-field-foot">
              <p id="jd-emp-comment-hint" className={message ? "jd-emp-error" : "jd-emp-muted"}>
                {message ?? t.commentHint(LIMITS.comment.min, LIMITS.comment.max)}
              </p>
              <p
                id="jd-emp-comment-count"
                className="jd-emp-muted"
                data-over={length > LIMITS.comment.max || undefined}
              >
                {t.commentCount(length, LIMITS.comment.max)}
              </p>
            </div>
          </div>
          {sections.length > 0 ? (
            <div className="jd-emp-field">
              <label htmlFor="jd-emp-section" className="jd-emp-label">
                {t.section}
              </label>
              <Select value={section} onValueChange={setSection} dir={t.dir}>
                <SelectTrigger id="jd-emp-section">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY_SECTION}>{t.anySection}</SelectItem>
                  {sections.map((heading) => (
                    <SelectItem key={heading} value={heading}>
                      {heading}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {busy ? t.sending : t.send}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
