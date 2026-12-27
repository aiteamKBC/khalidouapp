/** The choices an admin has for a team's arms. A new team never needs new code. */
export const COLORS = ["violet", "magenta", "green", "amber", "blue", "crimson", "plum", "graphite"] as const;
export type ColorId = (typeof COLORS)[number];
export const SHAPES = {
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
} as const;
export type ShapeId = keyof typeof SHAPES;
export const SHAPE_IDS = Object.keys(SHAPES) as ShapeId[];
export type Arms = { color: ColorId; shape: ShapeId };

/** Default for the nth team (oldest first). The first 80 teams all get different pairs. */
export const defaultArms = (n: number): Arms => ({
  color: COLORS[(n + Math.floor(n / SHAPE_IDS.length)) % COLORS.length]!,
  shape: SHAPE_IDS[n % SHAPE_IDS.length]!,
});
