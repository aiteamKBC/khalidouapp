/** House notifications in the dashboard's own list. Other kinds pass through unchanged. */
type Item = { type: string; title: string; message: string; titleAr?: string; messageAr?: string };

export const isHouseNotice = (type: string): boolean => type.startsWith("house_");
/** Both languages travel with a house notice, so it follows the language on screen. */
export function noticeWords(item: Item, lang: "en" | "ar"): { title: string; message: string; lang: "en" | "ar" } {
  if (lang === "ar" && isHouseNotice(item.type) && item.titleAr)
    return { title: item.titleAr, message: item.messageAr || item.message, lang: "ar" };
  return { title: item.title, message: item.message, lang: "en" };
}
/** A closed auction waits for a choice, so it opens the bids. Work handed in opens the review. The rest, shares,
 *  tickets and accepted work among them, open the task. */
export const noticeOpens = (type: string): "bids" | "review" | "task" =>
  type === "house_auction_closed" ? "bids" : type === "house_review_waiting" ? "review" : "task";
