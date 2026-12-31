export type Punch = { number: string; occurred_at: string; kind: number };
export type Period = { period: string; page: number; search: string; employee_id?: string };
export type Sheet = {
  mode: string;
  last_seen: string | null;
  last_delivery_at?: string | null;
  last_device_at?: string | null;
  total: number;
  more: boolean;
  rows: {
    number: string;
    time: string;
    kind: number;
    employee: string | null;
    id: string | null;
    position: number;
    punches: number;
    origin: string;
  }[];
};

// 26–29 December use the existing tracker records. No synthetic punches.
export function regularPeriod(period: string) {
  if (period === "2026-12")
    return "26–29 Dec · Regular days. Khaliduo time applies. Fingerprint records start on 30 Dec.";
  return period >= "2026-12-26" && period < "2026-12-30"
    ? "Regular day · Khaliduo time applies. No terminal punch required."
    : null;
}

export function cairoDate() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Deliberately use one explicit interchange format. Vendor-specific columns can
// otherwise confuse the verification method with the attendance code.
export function readPunches(input: string): Punch[] {
  const lines = input
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (
    lines.shift()?.trim().toLowerCase() !== "number,occurred_at,kind" ||
    !lines.length ||
    lines.length > 2000
  )
    throw Error("Expected number,occurred_at,kind and 1–2,000 rows.");
  return lines.map((line, index) => {
    const fields = line.split(",").map((v) => v.trim());
    const [number, stamp, code] = fields;
    const time = (stamp ?? "").replace(" ", "T");
    const parsed = new Date(time + "Z");
    if (
      fields.length !== 3 ||
      !/^[a-zA-Z0-9_-]{1,32}$/.test(number) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(time) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 19) !== time ||
      time < "2026-12-30T00:00:00" ||
      !/^\d{1,3}$/.test(code) ||
      Number(code) > 255
    )
      throw Error("Check the ID, date and device code on row " + (index + 2) + ".");
    return { number, occurred_at: time, kind: Number(code) };
  });
}
