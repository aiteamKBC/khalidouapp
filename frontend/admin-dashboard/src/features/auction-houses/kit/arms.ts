import type { Arms, ColorId, HouseBadge, ShapeId } from "../model/types";

/** The server picks the defaults (domain/auction_houses/arms.py); this file only draws them. */
export const COLORS: ColorId[] = [
  "violet",
  "magenta",
  "green",
  "amber",
  "blue",
  "crimson",
  "plum",
  "graphite",
];
export const SHAPES: Record<ShapeId, string> = {
  chevron: "M0 82 L50 40 L100 82 L100 104 L50 62 L0 104Z",
  bend: "M-6 10 L16 -4 L106 92 L84 108Z",
  pale: "M38 0 H62 V120 H38Z",
  fess: "M0 46 H100 V72 H0Z",
  lozenge: "M50 24 L80 60 L50 96 L20 60Z",
  saltire: "M10 8 L50 46 L90 8 L104 24 L66 60 L104 98 L90 112 L50 75 L10 112 L-4 98 L34 60 L-4 24Z",
  cross: "M39 0 H61 V46 H100 V68 H61 V120 H39 V68 H0 V46 H39Z",
  chief: "M0 0 H100 V44 H0Z",
  pile: "M14 0 H86 L50 92Z",
  roundel: "M50 32 A28 28 0 1 1 49.9 32Z",
};
export const SHAPE_IDS = Object.keys(SHAPES) as ShapeId[];

export type Badge = Pick<HouseBadge, "everyone" | "teams">;
export const paint = (arms: Arms) => `var(--arms-${arms.color})`;
/** Five or more teams, or a house open to everyone, carry the company horse. */
export const isCompany = (house: Badge) =>
  house.everyone || house.teams.length === 0 || house.teams.length > 4;
/** Bar and banner fill for a house: one colour per team, in crest order. */
export function houseFill(house: Badge, direction = "105deg") {
  if (isCompany(house)) return "var(--house-navy)";
  if (house.teams.length === 1) return paint(house.teams[0]!.arms);
  const step = 100 / house.teams.length;
  return `linear-gradient(${direction}, ${house.teams
    .map((team, i) => `${paint(team.arms)} ${i * step}% ${(i + 1) * step}%`)
    .join(", ")})`;
}
