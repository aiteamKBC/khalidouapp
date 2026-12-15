// Spec 016: the file name a download is saved under. Pure, so it is tested in node.

/** Characters Windows and macOS refuse in a file name, and control characters. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]+/g;

/** A name safe to save: the last path part only, unsafe characters removed, no leading dots. */
export function safeFileName(name: string): string {
  const base =
    name
      .split(/[\\/]/)
      .filter((part) => part.trim())
      .pop() ?? "";
  return base
    .replace(UNSAFE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 180);
}

function decodeExtended(value: string): string | null {
  // RFC 5987: charset'language'percent-encoded, e.g. UTF-8''Zyad%20Walid.pdf
  const match = /^([^']*)'[^']*'(.*)$/.exec(value.trim().replace(/^"(.*)"$/, "$1"));
  if (!match) return null;
  const [, charset, encoded] = match;
  try {
    if (/^utf-8$/i.test(charset)) return decodeURIComponent(encoded);
    // ISO-8859-1 (the only other charset RFC 5987 requires): bytes are code points.
    return encoded.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
  } catch {
    return null;
  }
}

/**
 * The file name in a Content-Disposition header, or null when there is none.
 * `filename*` (UTF-8, e.g. an Arabic name) wins over the plain `filename`.
 */
export function fileNameFromDisposition(header: string | null | undefined): string | null {
  if (!header) return null;
  let plain: string | null = null;
  let extended: string | null = null;
  // Parameters: name=token or name="quoted \"string\"", separated by semicolons.
  const parameter = /;\s*([^=;\s]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/g;
  for (const match of header.matchAll(parameter)) {
    const key = match[1].toLowerCase();
    const raw = match[2].trim();
    if (key === "filename*") extended = decodeExtended(raw);
    else if (key === "filename")
      plain = raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(.)/g, "$1") : raw;
  }
  const chosen = safeFileName(extended ?? plain ?? "");
  return chosen || null;
}

/** What to tell HR when a report download fails (503 REPORT_PDF_UNAVAILABLE has its own line). */
export function downloadFailureMessage(code: string | undefined, fallback: string): string {
  if (code === "REPORT_PDF_UNAVAILABLE")
    return "PDF isn't available on this server yet; download HTML instead.";
  return fallback;
}
