/** Percentages are calculated as hundredths, so valid shares stay valid on the wire. */
export function ownerSharePercent(helpers: ReadonlyArray<{ percent: number | string }>): number {
  return (
    (10_000 - helpers.reduce((total, row) => total + Math.round(Number(row.percent) * 100), 0)) /
    100
  );
}
