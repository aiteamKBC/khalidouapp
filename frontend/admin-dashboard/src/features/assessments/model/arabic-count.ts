// "3 أسئلة", "11 سؤالًا", "100 سؤال": the counted noun after a Western-digit number.
export function arabicCount(
  count: number,
  one: string,
  two: string,
  /** 3 to 10 */
  few: string,
  /** 11 to 99 */
  many: string,
  /** 0, and round hundreds */
  other: string,
): string {
  if (count === 1) return one;
  if (count === 2) return two;
  const rest = count % 100;
  const noun = rest >= 3 && rest <= 10 ? few : rest >= 11 ? many : other;
  return `${count} ${noun}`;
}
