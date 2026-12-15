// PDF text per page, for the spec 016 report checks. No PDF library is in the
// e2e node_modules, so this asks the backend test Python (pypdf, from
// requirements-test.txt) for each page's text. The file is our own download.
import { execFileSync } from "node:child_process";
import { PYTHON, RUNTIME_DIR } from "../lib/env.ts";

const SCRIPT = [
  "import json, sys",
  "from pypdf import PdfReader",
  "reader = PdfReader(sys.argv[1])",
  "print(json.dumps([page.extract_text() or '' for page in reader.pages]))",
].join("\n");

/** The text of every page of a PDF file, page 1 first. */
export function pdfPageTexts(file: string): string[] {
  // -I: isolated, so nothing next to the file or in the cwd is imported.
  const out = execFileSync(PYTHON, ["-I", "-c", SCRIPT, file], {
    cwd: RUNTIME_DIR,
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out) as string[];
}

export type MarkerPages = Map<string, { starts: number[]; ends: number[] }>;

/**
 * Where each block's invisible start and end markers sit: `⟦q-<attempt>-<n>⟧`
 * opens block q-<attempt>-<n> and `⟦/q-<attempt>-<n>⟧` closes it. Text
 * extraction may put spaces or line breaks inside tiny text, so whitespace
 * inside a marker is ignored. Page numbers are 1-based.
 */
export function markerPages(pages: string[]): MarkerPages {
  const found: MarkerPages = new Map();
  pages.forEach((text, index) => {
    for (const match of text.matchAll(/⟦\s*(\/?)\s*([^⟦⟧]+?)\s*⟧/g)) {
      const id = match[2].replace(/\s+/g, "");
      const entry = found.get(id) ?? { starts: [], ends: [] };
      (match[1] ? entry.ends : entry.starts).push(index + 1);
      found.set(id, entry);
    }
  });
  return found;
}

/**
 * Question blocks (ids starting "q-") whose start and end markers are not
 * exactly once each on one page. Single anchors such as ⟦/summary⟧ and
 * ⟦sheet-…⟧ are page landmarks, not blocks, and are checked separately.
 */
export function splitBlocks(markers: MarkerPages): string[] {
  return [...markers.entries()]
    .filter(([id]) => id.startsWith("q-"))
    .filter(
      ([, { starts, ends }]) => starts.length !== 1 || ends.length !== 1 || starts[0] !== ends[0],
    )
    .map(([id, { starts, ends }]) => `${id}: starts on ${starts.join(",") || "-"}, ends on ${ends.join(",") || "-"}`);
}
