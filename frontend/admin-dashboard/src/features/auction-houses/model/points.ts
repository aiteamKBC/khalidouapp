/** Exact points, in whole cents so nothing is lost to decimals. The server posts with the same sums
 *  (`backend/app/domain/auction_houses/points.py`); the two share `backend/tests/data/auction_points.json`. */
const cents = (points: number) => Math.round(points * 100);

/** Agreed points with a bonus, rounded half up to the cent. */
export const withBonus = (agreed: number, bonusPercent = 0) =>
  Math.floor((cents(agreed) * (100 + bonusPercent) + 50) / 100) / 100;

/** A helper's part, cut to the cent. */
export const shareOf = (total: number, percent: number) => Math.floor((cents(total) * percent) / 100) / 100;

/** What stays with the winner: the rest, with every leftover cent. */
export const keptPoints = (total: number, percents: number[]) =>
  (cents(total) - percents.reduce((sum, one) => sum + cents(shareOf(total, one)), 0)) / 100;

export const keptPercent = (percents: number[]) => 100 - percents.reduce((sum, one) => sum + one, 0);
