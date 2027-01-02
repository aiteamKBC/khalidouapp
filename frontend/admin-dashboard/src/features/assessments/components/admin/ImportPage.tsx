import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Copy, Download, FileSpreadsheet, FileText, Sparkles, Upload } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import type { AssessmentKind, BankRow, ImportResult, Track } from "../../model/contracts";
import { KIND_TEXT, TRACK_TEXT } from "../../model/admin-labels";
import { promptFileName, spreadsheetPrompt, wordPrompt } from "../../model/import-prompts";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useBank, useImport, useTemplateDownload } from "../../queries/admin-bank";
import { AssessmentsPage, Field } from "./AdminParts";
import { CODE_PATTERN, CopyTestDialog } from "./CopyTestDialog";
import { downloadBlob, useDebounced } from "./admin-ui";
import "./import-prompt.css";

type Outcome = { source: string; result: ImportResult; copied?: boolean };

export function ImportPage() {
  const tx = useAdminText();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  return (
    <AssessmentsPage
      title={tx("Import a test")}
      description={tx(
        "Every import creates a draft you can fix in the editor. Nothing is published until you publish it.",
      )}
    >
      {outcome ? <ImportOutcome outcome={outcome} clear={() => setOutcome(null)} /> : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <SpreadsheetCard done={setOutcome} />
        <WordCard done={setOutcome} />
        <CopyCard done={setOutcome} />
      </div>
    </AssessmentsPage>
  );
}

function ImportOutcome({ outcome, clear }: { outcome: Outcome; clear: () => void }) {
  const tx = useAdminText();
  const { result } = outcome;
  return (
    <Card className="mb-4 p-5" role="status">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">
            {result.problems.length === 0
              ? tx("Draft created from {0}", outcome.source)
              : tx(
                  "Draft created from {0} with {1} {2}",
                  outcome.source,
                  result.problems.length,
                  result.problems.length === 1 ? "problem" : "problems",
                )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {result.code}: {result.item_count}{" "}
            {result.item_count === 1 ? tx("question") : tx("questions")}
            {outcome.copied
              ? ". "
              : `, ${result.key_count} ${result.key_count === 1 ? tx("answer key") : tx("answer keys")}. `}
            {result.problems.length === 0
              ? tx("Check the preview and the answer keys, then publish.")
              : tx("Fix these in the editor before publishing.")}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild>
            <Link
              to="/assessments/bank/$instrumentId"
              params={{ instrumentId: result.instrument_id }}
            >
              {tx("Open the draft")}
            </Link>
          </Button>
          <Button variant="outline" onClick={clear}>
            {tx("Dismiss")}
          </Button>
        </div>
      </div>
      {result.problems.length > 0 ? (
        <ul className="mt-3 grid max-h-64 gap-1 overflow-auto text-sm">
          {result.problems.map((problem, index) => (
            <li key={index}>
              {problem.row !== undefined ? (
                <b>
                  {tx("Row")} {problem.row}:{" "}
                </b>
              ) : problem.item_id ? (
                <b>{problem.item_id}: </b>
              ) : null}
              {problem.message}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

function FilePicker({
  accept,
  label,
  busy,
  disabled = false,
  onPick,
}: {
  accept: string;
  label: string;
  busy: boolean;
  disabled?: boolean;
  onPick: (file: File) => void;
}) {
  const tx = useAdminText();
  return (
    <label
      aria-disabled={disabled || busy}
      className={`inline-flex w-fit items-center gap-2 rounded-[10px] bg-primary px-4 py-2 text-sm font-bold text-primary-foreground focus-within:ring-2 focus-within:ring-ring/40 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
    >
      <Upload className="h-4 w-4" />
      {busy ? tx("Importing…") : label}
      <input
        type="file"
        accept={accept}
        className="sr-only"
        disabled={busy || disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPick(file);
        }}
      />
    </label>
  );
}

type Details = { code: string; title: string; track: Track; kind: AssessmentKind };

/**
 * A ready prompt for ChatGPT or Claude that produces a file this importer reads
 * first time. It follows the code, title and kind typed on the card, so fill
 * those first for a tailored prompt.
 */
function AiPromptPanel({ source, details }: { source: "spreadsheet" | "word"; details: Details }) {
  const tx = useAdminText();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const text = source === "spreadsheet" ? spreadsheetPrompt(details) : wordPrompt(details);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setFailed(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  };
  const download = () =>
    downloadBlob(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
      promptFileName(source, details.code),
    );
  return (
    <section className="ai-prompt" aria-labelledby={`ai-prompt-${source}`}>
      <div className="ai-prompt-head">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        <h3 id={`ai-prompt-${source}`}>{tx("Have ChatGPT or Claude write it")}</h3>
      </div>
      <p>
        {source === "spreadsheet"
          ? tx(
              "Copy this prompt into the chat, edit the brief at the top, and upload the file it gives you here. It names every column and what goes in it.",
            )
          : tx(
              "Copy this prompt into the chat, edit the brief at the top, and upload the paper and its key file it gives you here. It spells out the layout the importer reads.",
            )}{" "}
        {tx("Fill in the code, title and kind below first and the prompt uses them.")}
      </p>
      <div className="ai-prompt-actions">
        <Button size="sm" onClick={() => void copy()}>
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? tx("Copied") : tx("Copy prompt")}
        </Button>
        <Button size="sm" variant="ghost" onClick={download}>
          <Download className="h-4 w-4" /> {tx("Download as .txt")}
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="ai-prompt-note">
          {tx(
            "Your browser blocked copying. Open the prompt below, select it and copy it by hand.",
          )}
        </p>
      ) : null}
      <details className="ai-prompt-text">
        <summary>{tx("Show the prompt")}</summary>
        <pre tabIndex={0}>{text}</pre>
      </details>
    </section>
  );
}
const blankDetails = (): Details => ({ code: "", title: "", track: "exam", kind: "exam" });

const importError = (error: unknown, fallback: string) =>
  errorCode(error) === "ASSESSMENT_CODE_EXISTS"
    ? "A test with this code already exists. Choose another code."
    : errorMessage(error, fallback);

/** Code, title, track and kind of the draft the import creates. */
function DetailsFields({
  id,
  value,
  onChange,
  optional,
}: {
  id: string;
  value: Details;
  onChange: (next: Details) => void;
  optional: boolean;
}) {
  const tx = useAdminText();
  const codeError =
    value.code && !CODE_PATTERN.test(value.code)
      ? tx("Capital letters, digits, - and _ only, starting with a letter.")
      : null;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Field
        label={optional ? tx("Code (optional)") : tx("Code")}
        htmlFor={`${id}-code`}
        error={codeError}
        hint={optional ? tx("Read from the file name when empty.") : tx("For example PYS-02")}
      >
        <Input
          id={`${id}-code`}
          value={value.code}
          maxLength={40}
          onChange={(event) => onChange({ ...value, code: event.target.value.toUpperCase() })}
        />
      </Field>
      <Field label={optional ? tx("Title (optional)") : tx("Title")} htmlFor={`${id}-title`}>
        <Input
          id={`${id}-title`}
          value={value.title}
          maxLength={240}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
        />
      </Field>
      <Field label={tx("Where it is taken")}>
        <Select
          value={value.track}
          onValueChange={(track) => onChange({ ...value, track: track as Track })}
        >
          <SelectTrigger aria-label={tx("Track")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(TRACK_TEXT).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={tx("Kind")}>
        <Select
          value={value.kind}
          onValueChange={(kind) => onChange({ ...value, kind: kind as AssessmentKind })}
        >
          <SelectTrigger aria-label={tx("Kind")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(KIND_TEXT).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}

function SpreadsheetCard({ done }: { done: (outcome: Outcome) => void }) {
  const tx = useAdminText();
  const upload = useImport();
  const template = useTemplateDownload();
  const [details, setDetails] = useState(blankDetails);
  const ready = CODE_PATTERN.test(details.code) && details.title.trim().length > 0;
  const pick = (file: File) =>
    upload.mutate(
      { source: "spreadsheet", input: { file, ...details, title: details.title.trim() } },
      {
        onSuccess: (result) => {
          setDetails(blankDetails());
          done({ source: file.name, result });
        },
        onError: (error) => toast.error(importError(error, tx("Couldn't import the spreadsheet."))),
      },
    );
  const get = (format: "xlsx" | "csv") =>
    template.mutate(format, {
      onSuccess: ({ blob }) => downloadBlob(blob, `assessment-template.${format}`),
      onError: (error) => toast.error(errorMessage(error, tx("Couldn't download the template."))),
    });
  return (
    <Card className="grid content-start gap-3 p-5">
      <FileSpreadsheet className="h-5 w-5 text-[var(--admin-plum-2)]" aria-hidden="true" />
      <h2 className="text-sm font-semibold">{tx("Excel or CSV")}</h2>
      <p className="text-sm text-muted-foreground">
        {tx(
          "One question per row, using the template's columns. Answer keys in the sheet are stored as keys and never shown to employees. Scale questions can name every point in label_1 to label_10.",
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          loading={template.isPending && template.variables === "xlsx"}
          onClick={() => get("xlsx")}
        >
          <Download className="h-4 w-4" /> {tx("Template (.xlsx)")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          loading={template.isPending && template.variables === "csv"}
          onClick={() => get("csv")}
        >
          <Download className="h-4 w-4" /> {tx("Template (.csv)")}
        </Button>
      </div>
      <AiPromptPanel source="spreadsheet" details={details} />
      <DetailsFields id="sheet" value={details} onChange={setDetails} optional={false} />
      <FilePicker
        accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        label={ready ? tx("Upload spreadsheet") : tx("Give a code and title first")}
        busy={upload.isPending}
        disabled={!ready}
        onPick={pick}
      />
    </Card>
  );
}

function WordCard({ done }: { done: (outcome: Outcome) => void }) {
  const tx = useAdminText();
  const upload = useImport();
  const [details, setDetails] = useState(blankDetails);
  const [keysFile, setKeysFile] = useState<File | null>(null);
  const ready = !details.code || CODE_PATTERN.test(details.code);
  const pick = (file: File) =>
    upload.mutate(
      {
        source: "word",
        input: {
          file,
          keys_file: keysFile,
          code: details.code || undefined,
          title: details.title.trim() || undefined,
          track: details.track,
          kind: details.kind,
        },
      },
      {
        onSuccess: (result) => {
          setDetails(blankDetails());
          setKeysFile(null);
          done({ source: file.name, result });
        },
        onError: (error) => toast.error(importError(error, tx("Couldn't import the Word file."))),
      },
    );
  return (
    <Card className="grid content-start gap-3 p-5">
      <FileText className="h-5 w-5 text-[var(--admin-plum-2)]" aria-hidden="true" />
      <h2 className="text-sm font-semibold">{tx("Word (KBC layout)")}</h2>
      <p className="text-sm text-muted-foreground">
        {tx(
          "A .docx paper in the KBC layout: numbered questions, 2 to 8 options A to H. Whatever can't be read is listed as a problem instead of guessed. Check the answer keys in the editor afterwards.",
        )}
      </p>
      <AiPromptPanel source="word" details={details} />
      <DetailsFields id="word" value={details} onChange={setDetails} optional />
      <label className="grid gap-1.5 text-sm">
        <span className="text-xs font-medium text-muted-foreground">
          {tx("Answer key file (optional .docx)")}
        </span>
        <input
          type="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="text-sm"
          onChange={(event) => setKeysFile(event.target.files?.[0] ?? null)}
        />
        {keysFile ? (
          <span className="text-xs text-muted-foreground">
            {tx("Keys from")} {keysFile.name}
          </span>
        ) : null}
      </label>
      <FilePicker
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        label={tx("Upload Word file")}
        busy={upload.isPending}
        disabled={!ready}
        onPick={pick}
      />
    </Card>
  );
}

function CopyCard({ done }: { done: (outcome: Outcome) => void }) {
  const tx = useAdminText();
  const [text, setText] = useState("");
  const [copying, setCopying] = useState<BankRow | null>(null);
  const search = useDebounced(text, 300);
  const bank = useBank(
    { search, subject_id: "", level: "", track: "", kind: "", state: "", mine: false, page: 1 },
    search.trim().length >= 2,
  );
  return (
    <Card className="grid content-start gap-3 p-5">
      <Copy className="h-5 w-5 text-[var(--admin-plum-2)]" aria-hidden="true" />
      <h2 className="text-sm font-semibold">{tx("Copy another test")}</h2>
      <p className="text-sm text-muted-foreground">
        {tx(
          "A test you can see in the bank becomes a new draft of yours. Keys come along only if you may see the original's keys.",
        )}
      </p>
      <Input
        aria-label={tx("Search the bank")}
        placeholder={tx("Type at least two letters")}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {search.trim().length >= 2 ? (
        bank.isPending ? (
          <p className="text-sm text-muted-foreground">{tx("Searching…")}</p>
        ) : bank.isError ? (
          <p className="text-sm text-destructive">
            {tx("Couldn't search the bank.")}{" "}
            <button type="button" className="underline" onClick={() => void bank.refetch()}>
              {tx("Try again")}
            </button>
          </p>
        ) : bank.data.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tx("No tests match.")}</p>
        ) : (
          <ul className="grid max-h-60 gap-1 overflow-auto">
            {bank.data.data.map((row) => (
              <li
                key={row.instrument_id}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <span className="truncate">
                  {row.title} <span className="text-muted-foreground">({row.code})</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => setCopying(row)}>
                  {tx("Copy")}
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {copying ? (
        <CopyTestDialog
          source={copying}
          close={() => setCopying(null)}
          copied={(detail) => {
            setCopying(null);
            done({
              source: copying.code,
              copied: true,
              result: {
                instrument_id: detail.instrument_id,
                version_id: detail.current_version?.id ?? "",
                code: detail.code,
                item_count: detail.current_version?.item_count ?? 0,
                key_count: 0,
                problems: detail.current_version?.problems ?? [],
              },
            });
          }}
        />
      ) : null}
    </Card>
  );
}
