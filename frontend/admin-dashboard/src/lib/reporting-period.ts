function dateKey(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

/** Inclusive reporting month containing a local day: 26 through 25. */
export function reportingPeriod(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const offset = date >= 26 ? 0 : -1;
  return {
    start: dateKey(new Date(year, month - 1 + offset, 26)),
    end: dateKey(new Date(year, month + offset, 25)),
  };
}

export function reportingMonth(day = dateKey(new Date())): string {
  return reportingPeriod(day).end.slice(0, 7);
}

/** Month pickers label the month in which the cycle ends. */
export function reportingMonthBounds(month: string) {
  return reportingPeriod(`${month}-25`);
}
