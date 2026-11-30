type TimeRow = {
  activeMinutes: number;
  overtimeMinutes: number;
  idleMinutes: number;
  untrackedMinutes: number;
  observedSpanMinutes: number;
  activeSeconds?: number;
  overtimeSeconds?: number;
  idleSeconds?: number;
  untrackedSeconds?: number;
  observedSpanSeconds?: number;
  screenshotCount: number;
};

export function timesheetDurations(row: TimeRow) {
  const active = row.activeSeconds ?? row.activeMinutes * 60;
  const overtime = row.overtimeSeconds ?? row.overtimeMinutes * 60;
  return {
    active,
    overtime,
    regular: Math.max(0, active - overtime),
    idle: row.idleSeconds ?? row.idleMinutes * 60,
    untracked: row.untrackedSeconds ?? row.untrackedMinutes * 60,
    observedSpan: row.observedSpanSeconds ?? row.observedSpanMinutes * 60,
  };
}

export function summarizeTimesheets(rows: TimeRow[]) {
  return rows.reduce(
    (sum, row) => {
      const duration = timesheetDurations(row);
      return {
        regular: sum.regular + duration.regular,
        overtime: sum.overtime + duration.overtime,
        idle: sum.idle + duration.idle,
        untracked: sum.untracked + duration.untracked,
        screenshots: sum.screenshots + row.screenshotCount,
      };
    },
    { regular: 0, overtime: 0, idle: 0, untracked: 0, screenshots: 0 },
  );
}

export function timesheetBreakdown(row: TimeRow) {
  const duration = timesheetDurations(row);
  const percent = (seconds: number) =>
    duration.observedSpan > 0
      ? Math.min(100, Math.max(0, (seconds / duration.observedSpan) * 100))
      : 0;
  return {
    regular: percent(duration.regular),
    overtime: percent(duration.overtime),
    idle: percent(duration.idle),
    untracked: percent(duration.untracked),
  };
}
