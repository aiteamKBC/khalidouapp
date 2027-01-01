export type View = "today" | "late" | "blocked" | "review" | "decide" | "week" | "capacity";
export type Workday = {
  from_day: string;
  through: string;
  more?: boolean;
  week?: { sent: number; completed: number; returned: number };
  tasks?: {
    id: string;
    title: string;
    owner: string | null;
    reason: View | "due" | "extension";
    date: string | null;
    time: string | null;
    late: boolean;
  }[];
  people?: {
    id: string;
    name: string;
    weight: number;
    sized: number;
    open: number;
    away: boolean;
  }[];
};
export function matchQuestion(question: string): View | undefined {
  const words = question.toLowerCase().replace(/[أآإ]/g, "ا");
  const keys: [View, RegExp][] = [
    ["late", /تاخر|متاخر|overdue|\blate\b/],
    ["blocked", /متعطل|مستني مين|متوقف|واقف|block|stuck/],
    ["capacity", /فاضي|مساح|متاح|مضغوط|available|capacity|room|free/],
    ["review", /مراجع|اعتماد|review|approve/],
    ["decide", /مزاد|auction/],
    ["week", /اسبوع|week/],
    ["today", /نهارد|اليوم|تدخ|مطلوب مني|today/],
  ];
  return keys.find(([, re]) => re.test(words))?.[0];
}
export function cairoMinute(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const val = (k: string) => parts.find((p) => p.type === k)?.value;
  return (
    val("year") + "-" + val("month") + "-" + val("day") + "T" + val("hour") + ":" + val("minute")
  );
}
