/** Exact points, in whole cents so nothing is lost to decimals. The server posts with the same sums
 *  (`backend/app/domain/auction_houses/points.py`); the two share `backend/tests/data/auction_points.json`. */
const cents = (points: number) => Math.round(points * 100);

/** Every sum here passes a hidden amount on as null: a manager who may still bid on related work sees none of them,
 *  and a 0 in its place would be a lie. A number in always gives a number out. */
type Hidden = number | null;

/** Agreed points with a bonus, rounded half up to the cent. */
export function withBonus(agreed: number, bonusPercent?: number): number;
export function withBonus(agreed: Hidden, bonusPercent?: number): Hidden;
export function withBonus(agreed: Hidden, bonusPercent = 0): Hidden {
  return agreed === null
    ? null
    : Math.floor((cents(agreed) * (100 + bonusPercent) + 50) / 100) / 100;
}

/** A helper's part, cut to the cent. */
export function shareOf(total: number, percent: number): number;
export function shareOf(total: Hidden, percent: number): Hidden;
export function shareOf(total: Hidden, percent: number): Hidden {
  return total === null ? null : Math.floor((cents(total) * percent) / 100) / 100;
}

/** What stays with the winner: the rest, with every leftover cent. */
export function keptPoints(total: number, percents: number[]): number;
export function keptPoints(total: Hidden, percents: number[]): Hidden;
export function keptPoints(total: Hidden, percents: number[]): Hidden {
  return total === null
    ? null
    : (cents(total) - percents.reduce((sum, one) => sum + cents(shareOf(total, one)), 0)) / 100;
}

export const keptPercent = (percents: number[]) =>
  100 - percents.reduce((sum, one) => sum + one, 0);

/** What a person types as a number, with Arabic digits and either decimal mark turned into the plain ones. */
export const latinNumber = (text: string) =>
  text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/[,\u066b]/g, ".");
