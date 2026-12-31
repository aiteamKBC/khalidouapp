/** What a guide is made of, and which chapter belongs to which screen. The words are in employee-guide.ts and
 *  manager-guide.ts. A real screen name or button is written [[like this]], in both languages, exactly as the
 *  screen writes it; guide.test.ts looks each pair up in the source. */
import type { ArtName } from "../kit/art";
import type { Name } from "../model/types";

export type EmployeeChapterId =
  | "start"
  | "find"
  | "bid"
  | "lots"
  | "work"
  | "helpers"
  | "handin"
  | "tickets"
  | "requests"
  | "points"
  | "strikes"
  | "review";
export type ManagerChapterId =
  | "houses"
  | "publish"
  | "award"
  | "lots"
  | "routines"
  | "requests"
  | "follow"
  | "accept"
  | "takeback"
  | "strikes"
  | "results"
  | "settings";
export type ChapterId = EmployeeChapterId | ManagerChapterId;
export type Audience = "employee" | "manager";

/** `steps` are done in order; `facts` are not. `path` draws the six stages of a task. */
export type Block =
  | { kind: "steps" | "facts"; title?: Name; items: Name[] }
  | { kind: "note"; text: Name }
  | { kind: "path" };
export type Chapter<Id extends ChapterId = ChapterId> = {
  id: Id;
  /** A drawing from the kit, the wax seal, or the rail of shares. */
  art: ArtName | "wax" | "rail";
  title: Name;
  lead: Name;
  blocks: Block[];
};

export const say = (en: string, ar: string): Name => ({ en, ar });

export type Piece = { text: string; label: boolean };
/** Splits a sentence into plain words and the names of things on the screen. */
export const pieces = (sentence: string): Piece[] =>
  sentence
    .split(/\[\[(.+?)\]\]/)
    .map((text, i) => ({ text, label: i % 2 === 1 }))
    .filter((one) => one.text !== "");

/** Every string of a chapter, for the tests. */
export const wordsOf = (chapter: Chapter): Name[] => [
  chapter.title,
  chapter.lead,
  ...chapter.blocks.flatMap((block) =>
    block.kind === "path"
      ? []
      : block.kind === "note"
        ? [block.text]
        : [...(block.title ? [block.title] : []), ...block.items],
  ),
];

/** The manager chapter for a dashboard address; none for an address that is not one of these screens. */
export function managerChapter(pathname: string): ManagerChapterId | undefined {
  if (!pathname.includes("/auction-houses")) return undefined;
  const parts = pathname.split("/auction-houses").at(-1)!.split("/").filter(Boolean);
  const [first, second] = parts;
  if (!first) return "houses";
  if (first === "settings" || first === "strikes" || first === "routines" || first === "requests")
    return first;
  if (first === "reviews") return "accept";
  if (first === "leaderboard" || first === "statistics") return "results";
  if (first === "task") return parts[2] === "bids" ? "award" : "follow";
  return second === "new" ? "publish" : second === "routines" ? "routines" : "houses";
}

/** The employee chapter for the view that is open, and for the page that stands in the place of My work. */
export function employeeChapter(
  view: "work" | "review" | "auctions" | "leaderboard" | "statistics",
  sub: "share" | "offers" | "points" | "requests" | "ask" | undefined,
): EmployeeChapterId {
  if (view === "auctions") return "find";
  if (view === "review") return "review";
  if (view !== "work" || sub === "points") return "points";
  if (sub === "requests" || sub === "ask") return "requests";
  return sub ? "helpers" : "work";
}
