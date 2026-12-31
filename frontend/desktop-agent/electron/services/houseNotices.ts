// Spec 023: which auction-house notices become a Windows notification, in which language, and what a
// click on one opens. No Electron imports, so it can be tested alone.
import type { TaskNotice } from "./taskDeliveryTypes.js";

export type NoticeLanguage = "en" | "ar";
export const MAX_HOUSE_NOTICES = 3;
const SUMMARY = "house_summary";

export const isHouseNotice = (notice: { type: string }) => notice.type.startsWith("house_");

/** The words in this language. English when the server sent no Arabic. */
export function noticeText(notice: TaskNotice, language: NoticeLanguage) {
  return language === "ar" && notice.title_ar && notice.message_ar
    ? { title: notice.title_ar, body: notice.message_ar }
    : { title: notice.title, body: notice.message };
}

/** At most three of the new notices, comments last, then one that counts the rest. */
export function pickHouseNotices(fresh: TaskNotice[]): TaskNotice[] {
  const isComment = (notice: TaskNotice) => notice.type === "house_comment";
  const ordered = [...fresh.filter((one) => !isComment(one)), ...fresh.filter(isComment)];
  const shown = ordered.slice(0, MAX_HOUSE_NOTICES);
  const rest = ordered.length - shown.length;
  if (rest <= 0) return shown;
  return [
    ...shown,
    {
      id: `${SUMMARY}:${ordered[MAX_HOUSE_NOTICES].id}`,
      task_id: null,
      type: SUMMARY,
      title: rest === 1 ? "1 more update in Work" : `${rest} more updates in Work`,
      message: "Open Work to see your tasks and auctions.",
      title_ar: rest === 1 ? "تحديث آخر في العمل" : `تحديثات أخرى في العمل: ${rest}`,
      message_ar: "افتح «العمل» لترى مهامك والمزادات.",
      created_at: ordered[MAX_HOUSE_NOTICES].created_at,
    },
  ];
}

/** What marking a clicked notice as read sends. Null for the summary, which is no single notice. */
export const seenBody = (notice: { id: string; type: string }) =>
  isHouseNotice(notice) && !notice.type.startsWith(SUMMARY) ? { notice_id: notice.id } : null;

/** `type` is the notice's kind: an answered share opens the shares, not only the task. */
export type OpenWork = { taskId: string | null; at: number; type?: string };

/** The last thing a click asked to open, kept until the window is ready to take it. */
export class OpenWorkRequest {
  private waiting: (OpenWork & { owner: string }) | null = null;

  ask(owner: string, taskId: string | null, at: number, type?: string) {
    this.waiting = { owner, taskId, at, ...(type && { type }) };
  }

  /** Handed out once, and only to the person whose notice it was. */
  take(owner: string | null): OpenWork | null {
    const asked = this.waiting;
    this.waiting = null;
    if (!asked || asked.owner !== owner) return null;
    const { owner: _owner, ...open } = asked;
    return open;
  }
}

/** Keeps notifications alive so that their click still works, also later from the Action Center:
 *  Electron drops the handler with the object. "close" also comes when Windows only hides one. */
export class LiveNotices<T> {
  private items: T[] = [];
  private limit: number;
  constructor(limit = 30) {
    this.limit = limit;
  }
  get size() {
    return this.items.length;
  }
  keep(item: T) {
    this.items = [...this.items, item].slice(-this.limit);
  }
  drop(item: T) {
    this.items = this.items.filter((one) => one !== item);
  }
}
