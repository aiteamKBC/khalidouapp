/** House notifications in the dashboard's own list. Other kinds pass through unchanged. */
type Item = { type: string; title: string; message: string; titleAr?: string; messageAr?: string };

export const isHouseNotice = (type: string): boolean => type.startsWith("house_");
/** Both languages travel with a house notice, so it follows the language on screen. */
export function noticeWords(
  item: Item,
  lang: "en" | "ar",
): { title: string; message: string; lang: "en" | "ar" } {
  if (lang === "ar" && isHouseNotice(item.type) && item.titleAr)
    return { title: item.titleAr, message: item.messageAr || item.message, lang: "ar" };
  return { title: item.title, message: item.message, lang: "en" };
}
/** Work asked for and not agreed: there is no task to open yet. */
const REQUESTS = new Set([
  "house_requested",
  "house_request_offered",
  "house_request_declined",
  "house_request_refused",
  "house_request_withdrawn",
]);
const STRIKES = new Set(["house_strike", "house_ban", "house_ban_lifted"]);
/** Strikes, bans and lifted bans often have no task, so they open the strikes page. A closed auction waits for a choice, so it opens the bids. Work handed in opens the review. The rest, shares,
 *  tickets and accepted work among them, open the task. */
export const noticeOpens = (type: string): "bids" | "request" | "review" | "strikes" | "task" =>
  STRIKES.has(type)
    ? "strikes"
    : REQUESTS.has(type)
      ? "request"
      : type === "house_auction_closed" || type === "house_bid_received"
        ? "bids"
        : type === "house_review_waiting" || type === "house_work_passed"
          ? "review"
          : "task";
