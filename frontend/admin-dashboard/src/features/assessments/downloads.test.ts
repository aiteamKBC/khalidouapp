// Spec 016: the name a report download is saved under (Content-Disposition).
import assert from "node:assert/strict";
import test from "node:test";
import {
  downloadFailureMessage,
  fileNameFromDisposition,
  safeFileName,
} from "./model/downloads.ts";

test("plain quoted and unquoted filename", () => {
  assert.equal(
    fileNameFromDisposition(
      'attachment; filename="Zyad Walid - Assessment report - 2026-12-15.pdf"',
    ),
    "Zyad Walid - Assessment report - 2026-12-15.pdf",
  );
  assert.equal(fileNameFromDisposition("attachment; filename=report.html"), "report.html");
  assert.equal(fileNameFromDisposition('attachment; filename="say \\"hi\\".pdf"'), "say hi .pdf");
});

test("filename* (UTF-8) wins over filename, in either order", () => {
  const arabic = "زياد - Assessment report - 2026-12-15.pdf";
  const encoded = encodeURIComponent(arabic);
  assert.equal(
    fileNameFromDisposition(`attachment; filename="report.pdf"; filename*=UTF-8''${encoded}`),
    arabic,
  );
  assert.equal(
    fileNameFromDisposition(`attachment; filename*=utf-8''${encoded}; filename="report.pdf"`),
    arabic,
  );
  assert.equal(fileNameFromDisposition("attachment; filename*=UTF-8'en'a%20b.html"), "a b.html");
  assert.equal(fileNameFromDisposition("attachment; filename*=iso-8859-1''caf%E9.pdf"), "café.pdf");
});

test("broken filename* falls back to filename", () => {
  assert.equal(
    fileNameFromDisposition("attachment; filename*=UTF-8''%E0%A4%A.pdf; filename=ok.pdf"),
    "ok.pdf",
  );
});

test("no name, empty or missing header gives null", () => {
  assert.equal(fileNameFromDisposition(null), null);
  assert.equal(fileNameFromDisposition(undefined), null);
  assert.equal(fileNameFromDisposition(""), null);
  assert.equal(fileNameFromDisposition("attachment"), null);
  assert.equal(fileNameFromDisposition('attachment; filename=""'), null);
  assert.equal(fileNameFromDisposition('inline; filename="///"'), null);
});

test("unsafe characters and paths are removed", () => {
  assert.equal(
    fileNameFromDisposition('attachment; filename="..\\\\..\\\\evil:name?.pdf"'),
    "evil name .pdf",
  );
  assert.equal(
    fileNameFromDisposition("attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd"),
    "passwd",
  );
  assert.equal(fileNameFromDisposition('attachment; filename="..pdf"'), "pdf");
  assert.equal(fileNameFromDisposition('attachment; filename=".."'), null);
  assert.equal(safeFileName("  a\u0000b\tc  "), "a b c");
});

test("PDF engine missing has its own message; other failures keep theirs", () => {
  assert.equal(
    downloadFailureMessage("REPORT_PDF_UNAVAILABLE", "x"),
    "PDF isn't available on this server yet; download HTML instead.",
  );
  assert.equal(downloadFailureMessage("API_ERROR", "Try again."), "Try again.");
  assert.equal(downloadFailureMessage(undefined, "Try again."), "Try again.");
});
