import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Copy, Download, FileSpreadsheet, FileText, Upload } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/admin/card";
import { Button } from "@/components/admin/button";
import { Input } from "@/components/ui/input";
import type { ImportResult } from "../../model/contracts";
import { errorMessage } from "../../queries/admin-common";
import { useBank, useCopyTest, useImport, useTemplateDownload } from "../../queries/admin-bank";
import { AssessmentsPage } from "./AdminParts";
import { downloadBlob, useDebounced } from "./admin-ui";

type Outcome = { source: string; result: ImportResult };

export function ImportPage() {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  return (
    <AssessmentsPage
      title="Import a test"
      description="Every import creates a draft you can fix in the editor. Nothing is published until you publish it."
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
  const { result } = outcome;
  return (
    <Card className="mb-4 p-5" role="status">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">
            {result.problems.length === 0
              ? `Draft created from ${outcome.source}`
              : `Draft created from ${outcome.source} with ${result.problems.length} ${result.problems.length === 1 ? "problem" : "problems"}`}
          </h2>
          <p className="text-sm text-muted-foreground">
            {result.problems.length === 0
              ? "Check the preview and the answer keys, then publish."
              : "Fix these in the editor before publishing."}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild>
            <Link
              to="/assessments/bank/$instrumentId"
              params={{ instrumentId: result.instrument_id }}
            >
              Open the draft
            </Link>
          </Button>
          <Button variant="outline" onClick={clear}>
            Dismiss
          </Button>
        </div>
      </div>
      {result.problems.length > 0 ? (
        <ul className="mt-3 grid max-h-64 gap-1 overflow-auto text-sm">
          {result.problems.map((problem, index) => (
            <li key={index}>
              {problem.row !== undefined ? (
                <b>Row {problem.row}: </b>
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
  onPick,
}: {
  accept: string;
  label: string;
  busy: boolean;
  onPick: (file: File) => void;
}) {
  return (
    <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-[10px] bg-primary px-4 py-2 text-sm font-bold text-primary-foreground focus-within:ring-2 focus-within:ring-ring/40">
      <Upload className="h-4 w-4" />
      {busy ? "Importing…" : label}
      <input
        type="file"
        accept={accept}
        className="sr-only"
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPick(file);
        }}
      />
    </label>
  );
}

function SpreadsheetCard({ done }: { done: (outcome: Outcome) => void }) {
  const upload = useImport();
  const template = useTemplateDownload();
  const pick = (file: File) =>
    upload.mutate(
      { kind: "spreadsheet", file },
      {
        onSuccess: (result) => done({ source: file.name, result }),
        onError: (error) => toast.error(errorMessage(error, "Couldn't import the spreadsheet.")),
      },
    );
  const get = (format: "xlsx" | "csv") =>
    template.mutate(format, {
      onSuccess: ({ blob }) => downloadBlob(blob, `assessment-template.${format}`),
      onError: (error) => toast.error(errorMessage(error, "Couldn't download the template.")),
    });
  return (
    <Card className="grid content-start gap-3 p-5">
      <FileSpreadsheet className="h-5 w-5 text-[var(--admin-plum-2)]" aria-hidden="true" />
      <h2 className="text-sm font-semibold">Excel or CSV</h2>
      <p className="text-sm text-muted-foreground">
        One question per row, using the template's columns. Answer keys in the sheet are stored as
        keys and never shown to employees.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          loading={template.isPending && template.variables === "xlsx"}
          onClick={() => get("xlsx")}
        >
          <Download className="h-4 w-4" /> Template (.xlsx)
        </Button>
        <Button
          size="sm"
          variant="outline"
          loading={template.isPending && template.variables === "csv"}
          onClick={() => get("csv")}
        >
          <Download className="h-4 w-4" /> Template (.csv)
        </Button>
      </div>
      <FilePicker
        accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        label="Upload spreadsheet"
        busy={upload.isPending}
        onPick={pick}
      />
    </Card>
  );
}

function WordCard({ done }: { done: (outcome: Outcome) => void }) {
  const upload = useImport();
  const pick = (file: File) =>
    upload.mutate(
      { kind: "word", file },
      {
        onSuccess: (result) => done({ source: file.name, result }),
        onError: (error) => toast.error(errorMessage(error, "Couldn't import the Word file.")),
      },
    );
  return (
    <Card className="grid content-start gap-3 p-5">
      <FileText className="h-5 w-5 text-[var(--admin-plum-2)]" aria-hidden="true" />
      <h2 className="text-sm font-semibold">Word (KBC layout)</h2>
      <p className="text-sm text-muted-foreground">
        A .docx paper in the KBC layout: numbered questions, options A to D. Whatever can't be read
        is listed as a problem instead of guessed. Check the answer keys in the editor afterwards.
      </p>
      <FilePicker
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        label="Upload Word file"
        busy={upload.isPending}
        onPick={pick}
      />
    </Card>
  );
}

function CopyCard({ done }: { done: (outcome: Outcome) => void }) {
  const [text, setText] = useState("");
  const search = useDebounced(text, 300);
  const bank = useBank(
    { search, subject_id: "", level: "", track: "", kind: "", state: "", mine: false, page: 1 },
    search.trim().length >= 2,
  );
  const copy = useCopyTest();
  return (
    <Card className="grid content-start gap-3 p-5">
      <Copy className="h-5 w-5 text-[var(--admin-plum-2)]" aria-hidden="true" />
      <h2 className="text-sm font-semibold">Copy another test</h2>
      <p className="text-sm text-muted-foreground">
        Any test in the bank becomes your own draft. Keys come along only if you may see the
        original's keys.
      </p>
      <Input
        aria-label="Search the bank"
        placeholder="Type at least two letters"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {search.trim().length >= 2 ? (
        bank.isPending ? (
          <p className="text-sm text-muted-foreground">Searching…</p>
        ) : bank.isError ? (
          <p className="text-sm text-destructive">
            Couldn't search the bank.{" "}
            <button type="button" className="underline" onClick={() => void bank.refetch()}>
              Try again
            </button>
          </p>
        ) : bank.data.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tests match.</p>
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
                <Button
                  size="sm"
                  variant="outline"
                  loading={copy.isPending && copy.variables === row.instrument_id}
                  onClick={() =>
                    copy.mutate(row.instrument_id, {
                      onSuccess: (detail) =>
                        done({
                          source: row.code,
                          result: {
                            instrument_id: detail.instrument_id,
                            version_id: detail.current?.version_id ?? "",
                            problems: [],
                          },
                        }),
                      onError: (error) =>
                        toast.error(errorMessage(error, "Couldn't copy the test.")),
                    })
                  }
                >
                  Copy
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </Card>
  );
}
