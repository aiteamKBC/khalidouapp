// Pure countdown and display rules for one-use exam codes (15 minutes), plus
// the wording of the spec 015 "Codes & sessions" page. Time comes from the
// server's expires_at; the browser clock only drives the visible countdown.

export const EXAM_CODE_TTL_MS = 15 * 60_000;

/** Spec 015: exams open at this link in any browser (no exam devices). */
export const EXAM_PATH = "/exam";

/** "1 exam", "3 exams". */
export const examCountText = (count: number) => (count === 1 ? "1 exam" : `${count} exams`);

/** Active session column: "2 exams left", "1 exam left", "All taken". */
export const examsLeftText = (count: number) =>
  count <= 0 ? "All taken" : `${examCountText(count)} left`;

export const sessionPersonText = (person: "employee" | "candidate") =>
  person === "candidate" ? "Candidate" : "Employee";

export type Countdown = {
  remainingMs: number;
  /** "14:59"; "0:00" once expired. */
  label: string;
  /** 1 = full time left, 0 = expired. Clamped to [0, 1]. */
  fraction: number;
  expired: boolean;
  /** True in the last minute so the UI can warn. */
  urgent: boolean;
};

export function countdown(expiresAt: string, nowMs: number, ttlMs: number): Countdown {
  const end = Date.parse(expiresAt);
  const remainingMs = Number.isFinite(end) ? Math.max(0, end - nowMs) : 0;
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return {
    remainingMs,
    label: `${minutes}:${String(seconds).padStart(2, "0")}`,
    fraction: ttlMs > 0 ? Math.min(1, Math.max(0, remainingMs / ttlMs)) : 0,
    expired: remainingMs <= 0,
    urgent: remainingMs > 0 && remainingMs <= 60_000,
  };
}

/** Splits a code into readable groups ("48217730" -> ["4821", "7730"]). */
export function codeGroups(code: string): string[] {
  const clean = code.replace(/\s+/g, "");
  // Codes the server already groups (e.g. "ABCD-EF23") keep their groups.
  if (clean.includes("-")) return clean.split("-").filter(Boolean);
  if (clean.length <= 4) return [clean];
  const size = clean.length % 4 === 0 ? 4 : clean.length % 3 === 0 ? 3 : 4;
  const groups: string[] = [];
  for (let index = 0; index < clean.length; index += size)
    groups.push(clean.slice(index, index + size));
  return groups;
}

/** Spoken form for screen readers: "4 8 2 1, 7 7 3 0". */
export const spokenCode = (code: string) =>
  codeGroups(code)
    .map((group) => group.split("").join(" "))
    .join(", ");
