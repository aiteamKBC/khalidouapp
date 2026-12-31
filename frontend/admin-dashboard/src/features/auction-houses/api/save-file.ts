import { apiFile } from "@/api/client";
import { downloadFile } from "../../assessments/api/downloads";
import { portalManagerToken } from "./portal-manager";

/** Hands a file the browser already holds to the person. */
export function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke later: some browsers read the blob after click() returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A protected file for a manager, whichever sign-in they use. */
export async function saveFile(path: string, name: string): Promise<void> {
  const token = portalManagerToken();
  if (token) save(await apiFile(path, undefined, token), name);
  else await downloadFile(path, name);
}
