// Spec 022: one job description. A draft opens in the editor with a preview of
// exactly what the employee will see; a sent or approved version is read only
// and is edited "as a new version" (a new draft copied from it). Before a
// version that follows an earlier one or a request is sent, "What changed" is
// required and the employee's comment stays beside the editor. The side
// column holds requests, "Signed on paper", the versions and the timeline.
import { useMemo, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { FileDown, Link2, PencilLine, Save, Send, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import type { JdAdminStrings } from "../../i18n/admin-en";
import { cleanDraft, draftFromVersion, draftProblems, sameDraft } from "../../model/content";
import { staysOnDraft, type DetailSearch } from "../../model/detail-search";
import { documentView } from "../../model/document-view";
import {
  answeringRequest,
  canStartNewVersion,
  draftOf,
  inForceOf,
  latestOf,
  needsWhatChanged,
  sentOf,
} from "../../model/states";
import type { DraftInput, JdDetail, JdVersion } from "../../model/types";
import { errorStatus, errorText, useJdActions, useJdDetail, useJdFiles } from "../../queries/admin";
import { JobDescriptionDocument } from "../JobDescriptionDocument";
import { AttachDialog } from "./AttachDialog";
import { RequestCards, SignedOnPaper, Timeline, VersionHistory } from "./DetailAside";
import { DraftEditor } from "./DraftEditor";
import { ConfirmDialog, JdPage, StateChip } from "./JdShell";
import { useJdDates, useJdStrings } from "./strings";

export function JobDescriptionDetailPage({
  id,
  search,
  onSearch,
}: {
  id: string;
  search: DetailSearch;
  onSearch: (next: DetailSearch) => void;
}) {
  const t = useJdStrings();
  const detail = useJdDetail(id);
  const data = detail.data;
  const files = useJdFiles();
  const [attaching, setAttaching] = useState(false);
  const name = data
    ? (data.employee?.name ?? t.detail.unassignedTitle(data.source_name ?? t.list.row.unnamed))
    : t.title;
  const inForce = data ? inForceOf(data.versions) : null;
  const subtitle = data
    ? [
        data.employee?.team ? t.detail.team(data.employee.team) : null,
        data.employee?.job_title ? t.detail.currentTitle(data.employee.job_title) : null,
        data.handbook_ref ? t.detail.handbookRef(data.handbook_ref) : null,
      ]
        .filter(Boolean)
        .join(". ")
    : undefined;

  const pdf = (version: JdVersion) => {
    const toastId = toast.loading(t.files.pdfPreparing);
    files.pdf.mutate(
      { versionId: version.id, name: `${name} - ${t.title} v${version.number}.pdf` },
      {
        onSuccess: () => toast.dismiss(toastId),
        onError: (error) => toast.error(errorText(error, t.files.pdfFailed), { id: toastId }),
      },
    );
  };

  return (
    <JdPage
      back={t.detail.back}
      title={name}
      description={subtitle || undefined}
      actions={
        data ? (
          <>
            {!data.employee ? (
              <Button size="sm" onClick={() => setAttaching(true)}>
                <Link2 className="h-4 w-4" aria-hidden="true" /> {t.list.actions.attach}
              </Button>
            ) : null}
            {inForce ? (
              <Button
                size="sm"
                variant="outline"
                disabled={files.pdf.isPending}
                onClick={() => pdf(inForce)}
              >
                <FileDown className="h-4 w-4" aria-hidden="true" /> {t.detail.pdf}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {detail.isPending ? (
        <p role="status" className="jd-hint">
          {t.detail.loading}
        </p>
      ) : detail.isError && !data ? (
        <div role="alert" className="jd-note" data-tone="bad">
          <p className="font-medium">{t.detail.loadFailed}</p>
          <p>{errorText(detail.error, t.detail.loadFailed)}</p>
          {errorStatus(detail.error) !== 404 && errorStatus(detail.error) !== 403 ? (
            <Button size="sm" variant="outline" onClick={() => void detail.refetch()}>
              {t.detail.tryAgain}
            </Button>
          ) : null}
        </div>
      ) : data ? (
        <DetailBody t={t} detail={data} search={search} onSearch={onSearch} onPdf={pdf} />
      ) : null}
      {attaching && data ? (
        <AttachDialog
          jdId={data.id}
          recordName={data.source_name ?? t.list.row.unnamed}
          onClose={() => setAttaching(false)}
        />
      ) : null}
    </JdPage>
  );
}

function DetailBody({
  t,
  detail,
  search,
  onSearch,
  onPdf,
}: {
  t: JdAdminStrings;
  detail: JdDetail;
  search: DetailSearch;
  onSearch: (next: DetailSearch) => void;
  onPdf: (version: JdVersion) => void;
}) {
  const actions = useJdActions();
  const dates = useJdDates();
  const draft = draftOf(detail.versions);
  const sent = sentOf(detail.versions);
  const shown =
    detail.versions.find((version) => version.id === search.v) ??
    draft ??
    sent ??
    latestOf(detail.versions);
  const request = answeringRequest(detail);
  const [pending, setPending] = useState<"withdraw" | null>(null);
  const show = (versionId: string) => onSearch({ ...search, v: versionId });

  const startNew = () =>
    actions.createVersion.mutate(detail.id, {
      onSuccess: (version) => {
        toast.success(t.detail.created);
        onSearch({ v: version.id });
      },
      onError: (error) => toast.error(errorText(error, t.detail.createFailed)),
    });

  return (
    <div className="jd-detail">
      <div className="jd-detail-main">
        {!detail.employee ? (
          <p className="jd-note" data-tone="wait">
            {t.detail.unassignedNote}
          </p>
        ) : null}
        {!shown ? (
          <p className="jd-hint">{t.detail.noVersions}</p>
        ) : shown.state === "draft" ? (
          <DraftWorkspace
            key={`${shown.id}-${shown.updated_at ?? ""}`}
            t={t}
            detail={detail}
            version={shown}
            preview={search.mode === "preview"}
            onMode={(mode) =>
              onSearch({ ...search, v: shown.id, mode: mode === "preview" ? "preview" : undefined })
            }
          />
        ) : (
          <section aria-labelledby="jd-version-h">
            <div className="jd-version-bar">
              <div className="jd-version-id">
                <h2 id="jd-version-h">{t.detail.viewing(shown.number)}</h2>
                <StateChip state={shown.state} label={t.versionStates[shown.state]} />
              </div>
              <p className="jd-side-meta">
                {shown.approved_at
                  ? `${t.detail.approvedState(dates.day(shown.approved_at))}${
                      shown.approved_via ? ` (${t.detail.approvedVia[shown.approved_via]})` : ""
                    }`
                  : shown.sent_at
                    ? `${t.detail.sentState(dates.day(shown.sent_at))}${
                        shown.viewed_at
                          ? ` ${t.detail.viewedState(dates.day(shown.viewed_at))}`
                          : ""
                      }`
                    : null}
              </p>
              <div className="jd-version-actions">
                {shown.state === "sent" ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={actions.remind.isPending}
                      onClick={() =>
                        actions.remind.mutate(detail.id, {
                          onSuccess: () =>
                            toast.success(t.remind.done(detail.employee?.name ?? "")),
                          onError: (error) => toast.error(errorText(error, t.remind.failed)),
                        })
                      }
                    >
                      {t.detail.remind}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setPending("withdraw")}>
                      <Undo2 className="h-4 w-4" aria-hidden="true" /> {t.detail.withdraw}
                    </Button>
                  </>
                ) : null}
                {shown.state === "approved" || shown.state === "superseded" ? (
                  <Button size="sm" variant="outline" onClick={() => onPdf(shown)}>
                    <FileDown className="h-4 w-4" aria-hidden="true" /> {t.detail.pdf}
                  </Button>
                ) : null}
                {draft ? (
                  <Button size="sm" onClick={() => show(draft.id)}>
                    <PencilLine className="h-4 w-4" aria-hidden="true" />{" "}
                    {t.detail.openDraft(draft.number)}
                  </Button>
                ) : canStartNewVersion(detail) ? (
                  <Button
                    size="sm"
                    disabled={actions.createVersion.isPending}
                    title={t.detail.editAsNewHint}
                    onClick={startNew}
                  >
                    <PencilLine className="h-4 w-4" aria-hidden="true" /> {t.detail.editAsNew}
                  </Button>
                ) : null}
              </div>
            </div>
            {shown.what_changed ? (
              <div className="jd-what-changed">
                <p className="jd-field-label">{t.editor.whatChanged}</p>
                <p dir="auto">{shown.what_changed}</p>
              </div>
            ) : null}
            <JobDescriptionDocument
              view={documentView(shown)}
              versionNumber={shown.number}
              highlightSection={request?.version_id === shown.id ? request.section : null}
            />
          </section>
        )}
      </div>
      <aside className="jd-detail-side">
        <RequestCards t={t} detail={detail} />
        {detail.employee ? (
          <SignedOnPaper key={detail.signed_on_paper_on ?? ""} t={t} detail={detail} />
        ) : null}
        <VersionHistory t={t} detail={detail} shown={shown?.id ?? null} onShow={show} />
        <Timeline t={t} detail={detail} />
      </aside>

      {pending === "withdraw" && sent ? (
        <ConfirmDialog
          open
          destructive
          title={t.withdraw.title}
          body={t.withdraw.body(detail.employee?.name ?? "")}
          confirm={t.withdraw.confirm}
          cancel={t.send.cancel}
          busy={actions.withdraw.isPending}
          onClose={() => setPending(null)}
          onConfirm={() =>
            actions.withdraw.mutate(
              { jd: detail.id, versionId: sent.id },
              {
                onSuccess: () => {
                  toast.success(t.withdraw.done);
                  setPending(null);
                  onSearch({ v: sent.id });
                },
                onError: (error) => toast.error(errorText(error, t.withdraw.failed)),
              },
            )
          }
        />
      ) : null}
    </div>
  );
}

function DraftWorkspace({
  t,
  detail,
  version,
  preview,
  onMode,
}: {
  t: JdAdminStrings;
  detail: JdDetail;
  version: JdVersion;
  preview: boolean;
  onMode: (mode: "edit" | "preview") => void;
}) {
  const actions = useJdActions();
  const saved = useMemo(() => draftFromVersion(version), [version]);
  const [draft, setDraft] = useState<DraftInput>(saved);
  const [tried, setTried] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [compare, setCompare] = useState(true);
  const dirty = !sameDraft(draft, saved);
  const whatChangedRequired = needsWhatChanged(detail, version);
  const problems = draftProblems(draft, { forSend: tried, whatChangedRequired });
  const sendProblems = draftProblems(draft, { forSend: true, whatChangedRequired });
  // The version the employee saw before this one (for the preview comparison).
  const earlier = detail.versions.find(
    (other) => other.number < version.number && other.state !== "draft",
  );
  const busy = actions.saveDraft.isPending || actions.send.isPending;

  // Leaving with unsaved edits asks first: in-app (another version, Back, the
  // sidebar) with our dialog; closing or reloading the tab with the browser's.
  // Switching Edit/Preview keeps the draft open and is not blocked.
  const leaving = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      dirty && !staysOnDraft(current, { pathname: next.pathname, search: next.search }, version.id),
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });

  // A saved draft is refetched with a new updated_at, which remounts this
  // workspace; the promise still runs `then` (Send after Save) afterwards.
  const save = (then?: () => void) =>
    void actions.saveDraft
      .mutateAsync({ jd: detail.id, versionId: version.id, body: cleanDraft(draft) })
      .then(
        () => {
          if (then) then();
          else toast.success(t.detail.saved);
        },
        (error: unknown) => toast.error(errorText(error, t.detail.saveFailed)),
      );

  const trySend = () => {
    setTried(true);
    if (sendProblems.length > 0) {
      if (preview) onMode("edit");
      toast.error(t.detail.fixFirst);
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(".jd-editor [aria-invalid='true']")?.focus(),
      );
      return;
    }
    setConfirming(true);
  };

  const send = () => {
    // The promise, not mutate's callbacks: once sent, this draft workspace is
    // replaced by the sent version, and per-call callbacks of an unmounted
    // observer never run (the confirmation toast would be lost).
    const go = () =>
      void actions.send.mutateAsync({ jd: detail.id, versionId: version.id }).then(
        () => {
          toast.success(t.send.sentOne(detail.employee?.name ?? ""));
          setConfirming(false);
        },
        (error: unknown) => toast.error(errorText(error, t.send.failed)),
      );
    if (dirty) save(go);
    else go();
  };

  const clean = cleanDraft(draft);
  const doc = { ...clean, content: clean.content };

  return (
    <section aria-labelledby="jd-version-h">
      <div className="jd-version-bar" data-sticky="">
        <div className="jd-version-id">
          <h2 id="jd-version-h">{t.detail.viewing(version.number)}</h2>
          <StateChip state="draft" label={t.versionStates.draft} />
          <span id="jd-save-state" className="jd-save-state" role="status" aria-live="polite">
            {dirty ? t.detail.unsaved : t.detail.allSaved}
          </span>
        </div>
        <div className="jd-modes" role="group" aria-label={t.detail.modes}>
          <button type="button" aria-pressed={!preview} onClick={() => onMode("edit")}>
            {t.detail.tabEdit}
          </button>
          <button type="button" aria-pressed={preview} onClick={() => onMode("preview")}>
            {t.detail.tabPreview}
          </button>
        </div>
        <div className="jd-version-actions">
          <Button
            size="sm"
            variant="outline"
            disabled={!dirty || busy}
            aria-describedby="jd-save-state"
            onClick={() => save()}
          >
            <Save className="h-4 w-4" aria-hidden="true" />{" "}
            {actions.saveDraft.isPending ? t.detail.saving : t.detail.save}
          </Button>
          <Button size="sm" disabled={busy || !detail.employee} onClick={trySend}>
            <Send className="h-4 w-4" aria-hidden="true" />{" "}
            {actions.send.isPending ? t.detail.sending : t.detail.send}
          </Button>
        </div>
      </div>
      {tried && sendProblems.length > 0 ? (
        <p className="jd-note" data-tone="bad" role="alert">
          {t.editor.problems(sendProblems.length)}
        </p>
      ) : null}

      {preview ? (
        <div className="jd-preview">
          <p className="jd-hint">{t.detail.previewNote}</p>
          {earlier ? (
            <label className="jd-check">
              <input
                type="checkbox"
                checked={compare}
                onChange={(event) => setCompare(event.target.checked)}
              />
              {t.detail.compare(earlier.number)}
            </label>
          ) : null}
          {clean.what_changed ? (
            <div className="jd-what-changed">
              <p className="jd-field-label">{t.editor.whatChanged}</p>
              <p dir="auto">{clean.what_changed}</p>
            </div>
          ) : null}
          <JobDescriptionDocument
            view={documentView(doc, earlier && compare ? earlier : null)}
            versionNumber={version.number}
          />
        </div>
      ) : (
        <DraftEditor
          t={t}
          draft={draft}
          onChange={setDraft}
          problems={problems}
          whatChangedRequired={whatChangedRequired}
          currentTitle={detail.employee?.job_title ?? null}
        />
      )}

      {leaving.status === "blocked" ? (
        <ConfirmDialog
          open
          destructive
          title={t.detail.leaveTitle}
          body={t.detail.leaveBody}
          confirm={t.detail.leaveConfirm}
          cancel={t.detail.leaveStay}
          onConfirm={() => leaving.proceed()}
          onClose={() => leaving.reset()}
        />
      ) : null}

      {confirming && detail.employee ? (
        <ConfirmDialog
          open
          title={t.detail.sendTitle(version.number, detail.employee.name)}
          body={t.send.bodyOne(detail.employee.name)}
          confirm={t.send.confirmOne}
          cancel={t.send.cancel}
          busy={busy}
          onClose={() => setConfirming(false)}
          onConfirm={send}
        />
      ) : null}
    </section>
  );
}
