/** The tracker's own list of notices: what is read, what is not, and in which language. */
import type { HouseNotice, HouseNotices, Lang } from "./types.ts";

/** English when the server sent no Arabic. */
export const noticeSays = (
  notice: Pick<HouseNotice, "title" | "message" | "title_ar" | "message_ar">,
  lang: Lang,
) =>
  lang === "ar" && notice.title_ar
    ? { title: notice.title_ar, message: notice.message_ar || notice.message, lang: "ar" as const }
    : { title: notice.title, message: notice.message, lang: "en" as const };

/** The newest page read again, with the older ones already on the screen kept under it. */
type Page = { items: { id: string }[]; next: string | null };
export function withNewest<T extends Page>(old: T | null, fresh: T): T {
  if (!old) return fresh;
  const known = new Set(fresh.items.map((one) => one.id));
  const last = fresh.items.at(-1);
  // Nothing in common: a whole page arrived meanwhile, and keeping both would hide the gap between them.
  if (!last || !old.items.some((one) => known.has(one.id))) return fresh;
  const older = old.items
    .slice(old.items.findIndex((one) => one.id === last.id) + 1)
    .filter((one) => !known.has(one.id));
  return older.length ? { ...fresh, items: [...fresh.items, ...older], next: old.next } : fresh;
}
export function withOlder<T extends Page>(old: T, page: T): T {
  const known = new Set(old.items.map((one) => one.id));
  return { ...page, items: [...old.items, ...page.items.filter((one) => !known.has(one.id))] };
}

export type Read = { notice_id: string } | { task_id: string } | { all: true };
/** What the list says at once, before the server has answered. Older unread ones are still in the count. */
export function markRead(list: HouseNotices, read: Read): HouseNotices {
  if ("all" in read)
    return { ...list, unread_count: 0, items: list.items.map((one) => ({ ...one, read: true })) };
  const hit = (one: HouseNotice) =>
    !one.read && ("notice_id" in read ? one.id === read.notice_id : one.task_id === read.task_id);
  const count = list.items.filter(hit).length;
  return count
    ? {
        ...list,
        unread_count: Math.max(0, list.unread_count - count),
        items: list.items.map((one) => (hit(one) ? { ...one, read: true } : one)),
      }
    : list;
}
/** News about the reader's own strikes and lost work opens My points, with or without a task. */
export const opensPoints = (type?: string) =>
  type === "my_task_points" ||
  type === "house_strike" ||
  type === "house_ban" ||
  type === "house_ban_lifted" ||
  type === "house_work_returned";
export const unreadLabel = (count: number) => (count > 99 ? "99+" : String(count));
