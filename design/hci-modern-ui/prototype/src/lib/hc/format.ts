const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map((n) => Number(n));
  return [y ?? 1970, m ?? 1, d ?? 1];
}

/** "2026-12-09" becomes "9 Dec 2026". Missing dates are shown as an em dash, never invented. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = parts(iso);
  return `${d} ${MONTHS[m - 1] ?? ""} ${y}`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [, m, d] = parts(iso);
  return `${d} ${MONTHS[m - 1] ?? ""}`;
}

function toDayNumber(iso: string): number {
  const [y, m, d] = parts(iso);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Whole days from a to b; negative when b is before a. */
export function daysBetween(a: string, b: string): number {
  return toDayNumber(b) - toDayNumber(a);
}

export function addDays(iso: string, days: number): string {
  return new Date((toDayNumber(iso) + days) * 86_400_000).toISOString().slice(0, 10);
}

export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function initials(name: string): string {
  const words = name.split(/[\s-]+/).filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
