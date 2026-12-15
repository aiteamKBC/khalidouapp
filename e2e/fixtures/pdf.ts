// PDF text and page anchors, for the spec 016/017 report checks. No PDF library
// is in the e2e node_modules, so this asks the backend test Python (pypdf, from
// requirements-test.txt). The file is our own download.
import { execFileSync } from "node:child_process";
import { PYTHON, RUNTIME_DIR } from "../lib/env.ts";

function runPython(script: string, file: string): string {
  // -I: isolated, so nothing next to the file or in the cwd is imported.
  return execFileSync(PYTHON, ["-I", "-c", script, file], {
    cwd: RUNTIME_DIR,
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    maxBuffer: 64 * 1024 * 1024,
  });
}

const TEXT_SCRIPT = [
  "import json, sys",
  "from pypdf import PdfReader",
  "reader = PdfReader(sys.argv[1])",
  "print(json.dumps([page.extract_text() or '' for page in reader.pages]))",
].join("\n");

const ANCHOR_SCRIPT = [
  "import json, sys",
  "from pypdf import PdfReader",
  "reader = PdfReader(sys.argv[1])",
  "print(json.dumps({str(name): reader.get_destination_page_number(dest) + 1",
  "                  for name, dest in reader.named_destinations.items()}))",
].join("\n");

/** The text of every page of a PDF file, page 1 first. */
export function pdfPageTexts(file: string): string[] {
  return JSON.parse(runPython(TEXT_SCRIPT, file)) as string[];
}

/** Element id -> 1-based page. */
export type AnchorPages = Map<string, number>;

/**
 * Where each element id of the report sits. WeasyPrint writes every element
 * id as a PDF named destination (specs/017-report-design/contracts.md, "Page
 * anchors"): summary-start, summary-end, sheet-<id8>, start-q-<id8>-<n> /
 * end-q-<id8>-<n>, start-row-<id8> / end-row-<id8>, start-ai / end-ai.
 */
export function pdfAnchorPages(file: string): AnchorPages {
  const raw = JSON.parse(runPython(ANCHOR_SCRIPT, file)) as Record<string, number>;
  return new Map(Object.entries(raw));
}

/** Question block ids (q-<id8>-<n>) found as start-q-… anchors. */
export function questionBlocks(anchors: AnchorPages): string[] {
  return [...anchors.keys()].filter((id) => id.startsWith("start-q-")).map((id) => id.slice("start-".length));
}

/**
 * Paired blocks (start-<x> / end-<x>: questions, rows, the AI panel) whose
 * start and end are missing one side or on different pages.
 */
export function splitBlocks(anchors: AnchorPages): string[] {
  const blocks = new Set<string>();
  for (const id of anchors.keys()) {
    const match = /^(?:start|end)-(.+)$/.exec(id);
    if (match) blocks.add(match[1]);
  }
  return [...blocks]
    .filter((block) => anchors.get(`start-${block}`) === undefined || anchors.get(`start-${block}`) !== anchors.get(`end-${block}`))
    .map((block) => `${block}: starts on ${anchors.get(`start-${block}`) ?? "-"}, ends on ${anchors.get(`end-${block}`) ?? "-"}`);
}

/** Marker text that must never reach the PDF text layer. */
export const MARKER_TEXT = /[⟦⟧]/;
