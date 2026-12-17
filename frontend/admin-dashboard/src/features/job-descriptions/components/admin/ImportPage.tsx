// Spec 022: import job descriptions from the handbook file. Upload, then one
// row per record with the suggested employee, a confidence label and a picker
// to change it, keep it Unassigned or skip it. People with the same name show
// team, job title and status. Nothing is created and nobody is notified until
// Confirm; the result says how many drafts and unassigned records were made.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileUp, RotateCcw } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Input } from "@/components/ui/input";
import type { JdAdminStrings } from "../../i18n/admin-en";
import {
  MAX_IMPORT_BYTES,
  choiceSummary,
  choiceValue,
  confidenceLabel,
  decisions,
  duplicateChoices,
  initialChoices,
  isAmbiguous,
  parseChoiceValue,
  type Choices,
} from "../../model/import";
import type { ImportPreview, ImportRecord, ImportResult } from "../../model/types";
import {
  errorCode,
  errorDetails,
  errorText,
  useJdImport,
  usePeople,
  useTeams,
  type PersonOption,
} from "../../queries/admin";
import { JdPage } from "./JdShell";
import { useJdStrings } from "./strings";
import { PersonPicker, type PickerGroup } from "./PersonPicker";

export function ImportPage() {
  const t = useJdStrings();
  return (
    <JdPage back={t.import.back} title={t.import.title} description={t.import.description}>
      <ImportFlow t={t} />
    </JdPage>
  );
}

function ImportFlow({ t }: { t: JdAdminStrings }) {
  const flow = useJdImport();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Choices>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setChoices({});
    setResult(null);
    setConfirmError(null);
    setFileError(null);
    if (input.current) input.current.value = "";
    requestAnimationFrame(() => input.current?.focus());
  };

  const check = () => {
    if (!file) {
      setFileError(t.import.notJson);
      return;
    }
    if (!/\.json$/i.test(file.name)) {
      setFileError(t.import.notJson);
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setFileError(t.import.tooBig);
      return;
    }
    setFileError(null);
    flow.preview.mutate(file, {
      onSuccess: (next) => {
        setPreview(next);
        setChoices(initialChoices(next));
      },
      onError: (error) => setFileError(errorText(error, t.import.failed)),
    });
  };

  if (result) return <ImportDone t={t} result={result} onAgain={reset} />;

  return (
    <div className="jd-import">
      {!preview ? (
        <section className="jd-editor-card jd-upload" aria-labelledby="jd-upload-h">
          <h2 id="jd-upload-h" className="jd-side-h">
            {t.import.file}
          </h2>
          <div className="jd-upload-row">
            <div className="jd-field">
              <label htmlFor="jd-import-file" className="sr-only">
                {t.import.file}
              </label>
              <Input
                ref={input}
                id="jd-import-file"
                type="file"
                accept=".json,application/json"
                aria-invalid={fileError ? true : undefined}
                aria-describedby={fileError ? "jd-import-file-error" : undefined}
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setFileError(null);
                }}
              />
            </div>
            <Button
              onClick={check}
              disabled={flow.preview.isPending}
              aria-busy={flow.preview.isPending || undefined}
            >
              <FileUp className="h-4 w-4" aria-hidden="true" />{" "}
              {flow.preview.isPending ? t.import.checking : t.import.check}
            </Button>
          </div>
          {fileError ? (
            <p id="jd-import-file-error" role="alert" className="jd-field-error">
              {fileError}
            </p>
          ) : null}
        </section>
      ) : (
        <ImportReview
          t={t}
          preview={preview}
          choices={choices}
          onChoose={(index, value) => {
            setChoices((current) => ({ ...current, [index]: parseChoiceValue(value) }));
            setConfirmError(null);
          }}
          busy={flow.confirm.isPending}
          error={confirmError}
          onStartOver={reset}
          onConfirm={() =>
            flow.confirm.mutate(
              { fileToken: preview.file_token, decisions: decisions(preview, choices) },
              {
                onSuccess: setResult,
                onError: (error) => setConfirmError(confirmMessage(t, preview, error)),
              },
            )
          }
        />
      )}
    </div>
  );
}

/** The server's refusal in words that name the records (JD_DRAFT_EXISTS, JD_DUPLICATE_EMPLOYEE carry indexes). */
function confirmMessage(t: JdAdminStrings, preview: ImportPreview, error: unknown): string {
  const code = errorCode(error);
  if (code === "JD_IMPORT_EXPIRED") return t.import.expired;
  const details = errorDetails(error);
  const indexes = Array.isArray(details?.indexes)
    ? details.indexes.filter((value): value is number => typeof value === "number")
    : [];
  const refs = indexes
    .map((index) => {
      const record = preview.records.find((entry) => entry.index === index);
      return t.import.record(record?.handbook_ref ?? String(index + 1));
    })
    .join(", ");
  if (code === "JD_DRAFT_EXISTS" && refs) return t.import.draftExists(refs);
  if (code === "JD_DUPLICATE_EMPLOYEE" && refs) return t.import.duplicateServer(refs);
  return errorText(error, t.import.confirmFailed);
}

function ImportReview({
  t,
  preview,
  choices,
  onChoose,
  busy,
  error,
  onStartOver,
  onConfirm,
}: {
  t: JdAdminStrings;
  preview: ImportPreview;
  choices: Choices;
  onChoose: (index: number, value: string) => void;
  busy: boolean;
  error: string | null;
  onStartOver: () => void;
  onConfirm: () => void;
}) {
  const people = usePeople();
  const teams = useTeams();
  const duplicates = duplicateChoices(choices);
  const summary = choiceSummary(choices);
  const refOf = (index: number) => {
    const record = preview.records.find((entry) => entry.index === index);
    return t.import.record(record?.handbook_ref ?? String(index + 1));
  };
  const everyone = useMemo(() => {
    const teamName = (id: string) => teams.data?.find((team) => team.id === id)?.name;
    return (people.data ?? []).map((person: PersonOption) => ({
      value: `e:${person.id}`,
      label: person.name,
      hint: t.import.candidate(
        person.teamIds.map(teamName).filter(Boolean).join(", ") || null,
        person.jobTitle,
        null,
      ),
    }));
  }, [people.data, teams.data, t]);
  const c = preview.counts;

  return (
    <>
      <p className="jd-note" role="status">
        {t.import.counts(c.records || preview.records.length, c.matched, c.ambiguous, c.unmatched)}
      </p>
      {people.isError ? (
        <p className="jd-note" data-tone="wait">
          {t.import.employeesFailed}
        </p>
      ) : null}
      <div className="asm-dt-frame">
        <div className="asm-dt-scroll" tabIndex={0} role="region" aria-label={t.import.caption}>
          <table className="admin-table asm-dt jd-import-table">
            <caption className="sr-only">{t.import.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{t.import.columns.ref}</th>
                <th scope="col">{t.import.columns.name}</th>
                <th scope="col">{t.import.columns.jobTitle}</th>
                <th scope="col">{t.import.columns.department}</th>
                <th scope="col">{t.import.columns.match}</th>
                <th scope="col">{t.import.columns.employee}</th>
              </tr>
            </thead>
            <tbody>
              {preview.records.map((record) => (
                <ImportRow
                  key={record.index}
                  t={t}
                  record={record}
                  value={choiceValue(choices[record.index] ?? { kind: "unassigned" })}
                  everyone={everyone}
                  duplicateOf={(duplicates.get(record.index) ?? []).map(refOf)}
                  onChoose={(value) => onChoose(record.index, value)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="jd-import-foot">
        <p className="jd-hint" role="status">
          {t.import.summary(summary.drafts, summary.unassigned, summary.skipped)}
        </p>
        {duplicates.size > 0 ? (
          <p className="jd-field-error" role="alert">
            {t.import.fixDuplicates}
          </p>
        ) : null}
        {error ? (
          <p className="jd-field-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="jd-version-actions">
          <Button variant="outline" onClick={onStartOver} disabled={busy}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t.import.startOver}
          </Button>
          <Button
            onClick={onConfirm}
            disabled={busy || duplicates.size > 0 || summary.drafts + summary.unassigned === 0}
            aria-busy={busy || undefined}
          >
            {busy ? t.import.confirming : t.import.confirm}
          </Button>
        </div>
      </div>
    </>
  );
}

function ImportRow({
  t,
  record,
  value,
  everyone,
  duplicateOf,
  onChoose,
}: {
  t: JdAdminStrings;
  record: ImportRecord;
  value: string;
  everyone: { value: string; label: string; hint: string }[];
  duplicateOf: string[];
  onChoose: (value: string) => void;
}) {
  const label = confidenceLabel(record.confidence);
  const tone =
    label === "sure" || label === "confirmed" ? "pass" : label === "likely" ? "wait" : "none";
  const ambiguous = isAmbiguous(record);
  const name = record.name_in_handbook ?? t.list.row.unnamed;
  const id = `jd-imp-${record.index}`;
  const sameName = new Set(record.candidates.map((candidate) => candidate.id));
  const groups: PickerGroup[] = [
    {
      options: [
        { value: "unassigned", label: t.import.unassigned },
        { value: "skip", label: t.import.skip },
      ],
    },
    ...(record.candidates.length > 0
      ? [
          {
            label: t.import.sameName,
            options: record.candidates.map((candidate) => ({
              value: `e:${candidate.id}`,
              label: candidate.name,
              hint:
                [
                  t.import.candidate(candidate.team, candidate.job_title, candidate.status),
                  candidate.has_job_description ? t.import.hasJobDescription : null,
                ]
                  .filter(Boolean)
                  .join(". ") || null,
            })),
          },
        ]
      : []),
    {
      label: t.import.allEmployees,
      options: everyone.filter((option) => !sameName.has(option.value.slice(2))),
    },
  ];
  // The server's suggestion when the employee list didn't load: shown by the handbook name.
  if (
    value.startsWith("e:") &&
    !groups.some((group) => group.options.some((o) => o.value === value))
  )
    groups.push({ options: [{ value, label: name }] });
  const dir = t.lang === "ar" ? "rtl" : "ltr";
  return (
    <tr
      data-invalid={duplicateOf.length > 0 || undefined}
      data-skip={value === "skip" || undefined}
    >
      <td className="asm-dt-num">
        <bdi dir="ltr">{record.handbook_ref ?? record.index + 1}</bdi>
      </td>
      <td>
        <span id={`${id}-name`} dir="auto" className="jd-cell-strong">
          {name}
        </span>
        {ambiguous ? <p className="jd-cell-note">{t.import.severalPeople}</p> : null}
      </td>
      <td dir="auto">{record.job_title ?? "—"}</td>
      <td dir="auto">{record.department ?? "—"}</td>
      <td>
        <span className="jd-chip" data-tone={tone}>
          <span className="jd-chip-dot" aria-hidden="true" />
          {t.import.confidence[label]}
        </span>
      </td>
      <td className="jd-import-pick">
        <span id={`${id}-label`} className="sr-only">
          {t.import.pickFor(name)}
        </span>
        <PersonPicker
          id={`${id}-pick`}
          labelledBy={`${id}-label`}
          value={value}
          groups={groups}
          onChange={onChoose}
          placeholder={t.import.unassigned}
          searchLabel={t.import.search}
          empty={t.import.noMatch}
          invalid={duplicateOf.length > 0}
          describedBy={duplicateOf.length > 0 ? `${id}-dup` : undefined}
          dir={dir}
          lang={t.lang}
        />
        {duplicateOf.length > 0 ? (
          <p id={`${id}-dup`} className="jd-field-error">
            {t.import.duplicate(duplicateOf.join(", "))}
          </p>
        ) : null}
      </td>
    </tr>
  );
}

function ImportDone({
  t,
  result,
  onAgain,
}: {
  t: JdAdminStrings;
  result: ImportResult;
  onAgain: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="jd-editor-card jd-import-done" aria-labelledby="jd-import-done-h">
      <h2 id="jd-import-done-h" ref={heading} tabIndex={-1} className="jd-side-h">
        {t.import.resultTitle}
      </h2>
      <ul className="jd-result">
        <li>{t.import.result.drafts(result.created_drafts)}</li>
        {result.created_versions > 0 ? (
          <li>{t.import.result.versions(result.created_versions)}</li>
        ) : null}
        <li>{t.import.result.unassigned(result.unassigned)}</li>
        {result.skipped > 0 ? <li>{t.import.result.skipped(result.skipped)}</li> : null}
      </ul>
      <div className="jd-version-actions">
        <Button asChild>
          <Link to="/people/job-descriptions">{t.import.openList}</Link>
        </Button>
        {result.unassigned > 0 ? (
          <Button variant="outline" asChild>
            <Link to="/people/job-descriptions" search={{ state: "unassigned" }}>
              {t.import.openUnassigned}
            </Link>
          </Button>
        ) : null}
        <Button variant="ghost" onClick={onAgain}>
          {t.import.startOver}
        </Button>
      </div>
    </section>
  );
}
