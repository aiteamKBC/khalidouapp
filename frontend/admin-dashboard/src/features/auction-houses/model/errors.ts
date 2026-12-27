/** What went wrong, in words a person can act on. The server's codes never reach the screen. */
import { HouseError, type Name } from "./types.ts";

const SAY: Record<string, Name> = {
  ONLY_HOLDER_MOVES: { en: "Only the person doing the work can move it.", ar: "لا ينقل البطاقة إلا من ينفّذ المهمة." },
  MOVE_IS_A_DECISION: { en: "This step has its own button inside the task. A card cannot be dragged there.", ar: "لهذه الخطوة زر خاص داخل المهمة، ولا تتم بسحب البطاقة." },
  TASK_BLOCKED: { en: "This task is blocked. Remove the block first.", ar: "هذه المهمة متوقفة. أزل سبب التوقف أولًا." },
  WAITING_FOR_DEPENDENCIES: { en: "This task waits for other work. Open it to see which tasks must finish first.", ar: "تنتظر هذه المهمة عملًا آخر. افتحها لترى المهام التي يجب أن تكتمل أولًا." },
  NOT_FOUND: { en: "This is no longer available to you. It may have been given to someone else or archived.", ar: "لم يعد هذا متاحًا لك. ربما أُسند إلى شخص آخر أو أُرشف." },
  ATTACHMENT_TOO_LARGE: { en: "A file can be up to 20 MB. Choose a smaller one.", ar: "الحد الأقصى لحجم الملف 20 ميغابايت. اختر ملفًا أصغر." },
  EMPTY_ATTACHMENT: { en: "This file is empty. Choose another one.", ar: "هذا الملف فارغ. اختر ملفًا آخر." },
  DEPENDENCY_CYCLE: { en: "These tasks would wait for each other. Choose another task.", ar: "ستنتظر المهمتان بعضهما. اختر مهمة أخرى." },
  NETWORK_ERROR: { en: "The server could not be reached. Check your connection and try again.", ar: "تعذّر الوصول إلى الخادم. تحقق من اتصالك ثم حاول مرة أخرى." },
  NETWORK_TIMEOUT: { en: "The server took too long to answer. Try again.", ar: "تأخر رد الخادم. حاول مرة أخرى." },
};
const UNKNOWN: Name = { en: "The change could not be completed. Try again in a moment.", ar: "تعذّر إتمام العملية. حاول مرة أخرى بعد قليل." };

/** Any host's failure as the one error the screens understand. */
export function toHouseError(error: unknown): HouseError {
  if (error instanceof HouseError) return error;
  const { code, message, details } = (error ?? {}) as { code?: unknown; message?: unknown; details?: unknown };
  if (typeof code !== "string" || typeof message !== "string") return new HouseError("UNKNOWN", UNKNOWN.en);
  return new HouseError(code, message, details && typeof details === "object" ? (details as Record<string, unknown>) : {});
}

/** Known codes read naturally in both languages. Otherwise English keeps the server's own sentence. */
export function explain(error: unknown): Name {
  const known = toHouseError(error);
  const said = SAY[known.code];
  if (said) return said;
  // "API 502: Bad Gateway" is a proxy talking, not a sentence for a person.
  if (known.code === "API_ERROR" || !known.message.trim()) return UNKNOWN;
  return { en: known.message, ar: UNKNOWN.ar };
}
