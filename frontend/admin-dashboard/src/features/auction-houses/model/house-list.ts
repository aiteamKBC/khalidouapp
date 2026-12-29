import type { HouseCard, HouseList, Meaning } from "./types";

export const MEANINGS: Meaning[] = ["auction", "held", "working", "submitted", "review", "done"];

export const managedBy = (
  house: Pick<HouseCard, "managers">,
  adminId: string | undefined,
): boolean => house.managers.some((person) => person.kind === "admin" && person.id === adminId);

/** "All / I manage" helps only when it would change the list and leave something in it. */
export function scopeHelps(houses: HouseCard[], adminId: string | undefined): boolean {
  const mine = houses.filter((house) => managedBy(house, adminId)).length;
  return mine > 0 && mine < houses.length;
}

export type FigureId = "auctions" | "waiting" | "underway" | "review";
/** Three figures per house. Auctions take the first place as soon as one is open. */
export function houseFigures(house: HouseCard): { id: FigureId; value: number }[] {
  const { counts } = house;
  return [
    house.open_auctions > 0
      ? { id: "auctions", value: house.open_auctions }
      : { id: "waiting", value: counts.held },
    {
      id: "underway",
      value: house.open_auctions > 0 ? counts.held + counts.working : counts.working,
    },
    { id: "review", value: counts.submitted + counts.review },
  ];
}

export type SummaryId = "auctions" | "closing" | "decisions" | "underway" | "review" | "points";
/** The strip in the hero. Before any auction exists it speaks about the work instead of showing zeros. */
export function summaryFigures(
  list: HouseList,
): { id: SummaryId; value: number; live?: boolean }[] {
  const { summary, houses } = list;
  const points = { id: "points" as const, value: summary.points_this_month };
  const sum = (pick: (house: HouseCard) => number) =>
    houses.reduce((all, house) => all + pick(house), 0);
  const decisions = sum((house) => house.waiting_decisions);
  if (summary.open_auctions > 0 || decisions > 0)
    return [
      { id: "auctions", value: summary.open_auctions },
      { id: "closing", value: summary.closing_soon, live: summary.closing_soon > 0 },
      ...(decisions > 0 ? [{ id: "decisions" as const, value: decisions }] : []),
      points,
    ];
  return [
    { id: "underway", value: sum(({ counts }) => counts.held + counts.working) },
    { id: "review", value: sum(({ counts }) => counts.submitted + counts.review) },
    points,
  ];
}
