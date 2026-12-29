/** The seal of the right to bid: how far it is cracked, and the count in words. Any limit from 1 to 20. */
import type { Name } from "./types.ts";

/** As many cracks as the drawing has room for. */
export const MOST_CRACKS = 8;

/** How far each crack has grown, 0 to 1. Up to a limit of 9 each strike adds a whole crack; above that the same
 *  eight are spread over the way to the limit, so one strike of 20 never looks like the last warning. */
export function cracksFor(count: number, of: number): number[] {
  if (count <= 0) return [];
  const most = Math.min(Math.max(of - 1, 1), MOST_CRACKS);
  const grown =
    of - 1 <= most
      ? Math.min(count, most)
      : Math.min(1 + ((count - 1) * (most - 1)) / (of - 2), most);
  const whole = Math.floor(grown + 1e-9),
    rest = grown - whole;
  return [...Array<number>(whole).fill(1), ...(rest > 0.05 ? [0.3 + rest * 0.7] : [])];
}

/** "2 of 3 strikes". The Arabic noun follows the limit. With more strikes than a limit that was lowered later,
 *  only the count. */
export const strikesOf = (count: number, of: number): Name =>
  count > of
    ? {
        en: `${count} strikes`,
        ar: count === 2 ? "إنذاران" : `${count} ${count <= 10 ? "إنذارات" : "إنذارًا"}`,
      }
    : {
        en: `${count} of ${of} ${of === 1 ? "strike" : "strikes"}`,
        ar:
          of === 1
            ? `${count} من إنذار واحد`
            : of === 2
              ? `${count} من إنذارين`
              : `${count} من ${of} ${of <= 10 ? "إنذارات" : "إنذارًا"}`,
      };
