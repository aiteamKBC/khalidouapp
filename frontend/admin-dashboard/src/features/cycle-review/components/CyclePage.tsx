import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Download,
  RefreshCw,
  ArrowRight,
  Search,
  PanelRightOpen,
  PanelRightClose,
  Columns3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ColumnHelp } from "./ColumnHelp";
import { columnNotes } from "../model/column-help";
import { PageHeader } from "@/components/admin/PageHeader";
import { useAuth } from "@/lib/auth";
import { reportingMonthBounds, reportingMonth } from "@/lib/reporting-period";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { useCycle, useExport } from "../queries/useCycle";
import {
  columns,
  duration,
  filters,
  matches,
  validRange,
  type Detail,
  type Range,
  type Filter,
  type Metric,
} from "../model/ledger";
import { LedgerTable } from "./LedgerTable";
import { DaySheet } from "./DaySheet";
import { hasHrAuthority, permissions } from "@/lib/permissions";
import { cairoDate } from "../../terminal-roster/model/punches";
import { SourcePicker } from "./AttendanceDays";
import { OverviewTable } from "./OverviewTable";
import { choices, type Choice, type Mode } from "../model/overview";
import "./cycle.css";

function currentCycle() {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Cairo" }).format(new Date());
  return reportingMonthBounds(reportingMonth(today));
}

function Period({ range, apply }: { range: Range; apply: (value: Range) => void }) {
  const [draft, setDraft] = useState(range);
  const valid = validRange(draft);
  const dirty = draft.start !== range.start || draft.end !== range.end;
  const month = range.end.slice(0, 7);
  const regular = reportingMonthBounds(month);
  const today = cairoDate();
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const presets: [string, Range][] = [
    ["Today", { start: today, end: today }],
    ["Yesterday", { start: yesterday, end: yesterday }],
    ["Current cycle", currentCycle()],
    ["Last cycle", reportingMonthBounds(currentCycle().start.slice(0, 7))],
  ];
  return (
    <form
      className="km-controls"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) apply(draft);
      }}
    >
      <div className="ao-presets" role="group" aria-label="Date presets">
        {presets.map(([name, value]) => (
          <button
            key={name}
            type="button"
            aria-pressed={range.start === value.start && range.end === value.end}
            onClick={() => {
              setDraft(value);
              apply(value);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <label>
        Cycle ending
        <input
          type="month"
          min="1901-01"
          max="2200-12"
          value={regular.start === range.start && regular.end === range.end ? month : ""}
          onChange={(e) => {
            if (e.target.value && e.target.validity.valid)
              apply(reportingMonthBounds(e.target.value));
          }}
        />
      </label>
      <label>
        From
        <input
          type="date"
          required
          value={draft.start}
          onChange={(e) => setDraft({ ...draft, start: e.target.value })}
        />
      </label>
      <label>
        Through
        <input
          type="date"
          required
          value={draft.end}
          onChange={(e) => setDraft({ ...draft, end: e.target.value })}
        />
      </label>
      <Button type="submit" variant="outline" disabled={!valid || !dirty}>
        Apply dates
      </Button>

      {!valid && <span role="alert">Choose 1–62 days.</span>}
      {dirty && valid && <small>Apply to update the sheet</small>}
    </form>
  );
}

export function CyclePage({ initial }: { initial?: Range }) {
  const { user, accessToken, scopedTeamIds, can } = useAuth();
  const [range, setRange] = useState(() => initial ?? currentCycle());
  const canCombine =
    !!user &&
    hasHrAuthority(user) &&
    user.dataScope === "company" &&
    can(permissions.devicesManage) &&
    can(permissions.peopleView);
  const [mode, switchTo] = useState<Mode>("overview");
  const scope = JSON.stringify([
    canCombine,
    jwtSubjectScopeKey(accessToken ?? "", user?.id),
    user?.dataScope,
    scopedTeamIds()?.slice().sort(),
    user?.permissions?.slice().sort(),
  ]);
  return (
    <TooltipProvider delayDuration={140}>
      <Ledger
        key={scope + range.start + range.end}
        mode={canCombine ? mode : "tracker"}
        switchTo={switchTo}
        canCombine={canCombine}
        {...{ range, scope, setRange }}
        canExport={can("reports.export")}
        canSee={can("screenshots.view")}
        canMonitor={can("timesheets.view")}
      />
    </TooltipProvider>
  );
}

function Ledger({
  mode,
  switchTo,
  canCombine,
  range,
  scope,
  setRange,
  canExport,
  canSee,
  canMonitor,
}: {
  mode: Mode;
  switchTo: (mode: Mode) => void;
  canCombine: boolean;
  range: Range;
  scope: string;
  setRange: (v: Range) => void;
  canExport: boolean;
  canSee: boolean;
  canMonitor: boolean;
}) {
  const tracker = mode === "tracker";
  const query = useCycle(scope, range, canCombine);
  const { busy, download } = useExport(range);
  const [detail, open] = useState<Detail>();
  const [team, setTeam] = useState("");
  const [name, setName] = useState("");
  const [choice, pick] = useState<Choice>("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [calendar, setCalendar] = useState(false);
  const pref = "attendance.columns." + scope;
  const [hidden, setHidden] = useState<Set<Metric>>(() => {
    try {
      const keys = JSON.parse(localStorage.getItem(pref) ?? "null");
      if (Array.isArray(keys))
        return new Set(columns.filter(([k]) => keys.includes(k)).map(([k]) => k));
    } catch {
      /* Storage can be disabled. */
    }
    return new Set(columns.slice(16).map(([key]) => key));
  });
  function hide(keys: Set<Metric>) {
    setHidden(keys);
    try {
      localStorage.setItem(pref, JSON.stringify([...keys]));
    } catch {
      /* Keep this selection in memory. */
    }
  }
  const [sort, order] = useState<{ key: "name" | Metric; dir: number }>({ key: "name", dir: 1 });
  const rows = useMemo(() => {
    const q = name.trim().toLocaleLowerCase();
    return (query.data ?? [])
      .filter(
        (r) =>
          (!tracker || matches(r, filter)) &&
          (!team || r.teams.includes(team)) &&
          r.name.toLocaleLowerCase().includes(q),
      )
      .sort((a, b) => {
        const k = sort.key;
        return (
          sort.dir *
          (k === "name" ? a.name.localeCompare(b.name) : (a.totals[k] ?? -1) - (b.totals[k] ?? -1))
        );
      });
  }, [query.data, filter, team, name, sort, tracker]);
  const selected = query.data?.find((row) => row.id === detail?.id);
  const sum = (metric: Metric) => rows.reduce((total, row) => total + (row.totals[metric] ?? 0), 0);
  const teams = [...new Set((query.data ?? []).flatMap((r) => r.teams))].sort();
  const unresolved = rows.some((r) => r.totals.unknown);
  const month = range.end.slice(0, 7);
  const cycle = reportingMonthBounds(month);
  const isDefault = range.start === cycle.start && range.end === cycle.end;
  function sortBy(key: Metric | "name") {
    order({ key, dir: sort.key === key ? -sort.dir : key === "name" ? 1 : -1 });
  }
  const ready = query.isSuccess && !query.isFetching && !query.hasNextPage;
  return (
    <div className="studio-page-wide km">
      <PageHeader
        title="Attendance Overview"
        description={
          range.start +
          " – " +
          range.end +
          " · " +
          (tracker
            ? "Employee local time"
            : mode === "fingerprints"
              ? "Cairo time"
              : "Punches in Cairo time · Tracker in employee time")
        }
        actions={
          <>
            <Button
              variant="outline"
              disabled={query.isFetching || (query.hasNextPage && !query.isError)}
              onClick={() => query.refetch()}
              aria-label="Refresh sheet"
            >
              <RefreshCw className={query.isFetching ? "animate-spin" : ""} size={16} />
            </Button>
            {canExport && tracker && (
              <Button
                variant="outline"
                disabled={!ready || busy || !rows.length}
                onClick={() => download(rows.map((r) => r.id))}
              >
                <Download size={16} />
                {busy ? "Exporting…" : "Export Excel"}
              </Button>
            )}
            <Button asChild>
              <Link to="/payroll" search={{ month, ...(isDefault ? {} : range) }}>
                Go to payroll <ArrowRight size={15} />
              </Link>
            </Button>
          </>
        }
      />
      {canCombine && (
        <SourcePicker
          value={mode}
          select={(value) => {
            pick("all");
            switchTo(value);
          }}
        />
      )}
      <Period range={range} apply={setRange} />
      {query.isPending ? (
        <div className="km-message" role="status">
          Loading attendance and checking overtime…
        </div>
      ) : query.isError ? (
        <div className="km-message" role="alert">
          Couldn’t load the complete sheet.{" "}
          <Button variant="outline" onClick={() => query.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          {query.hasNextPage ? (
            <p className="km-warning" role="status">
              Loading more employees · {query.data.length} loaded. Totals and export will be
              available when the sheet is complete.
            </p>
          ) : (
            tracker && (
              <section className="km-stats" aria-label="Filtered totals">
                {(
                  [
                    ["Employees", rows.length, "all"],
                    ["Absent days", sum("absent"), "absent"],
                    ["Late arrivals", sum("late_days"), "late"],
                    ["Worked", duration(sum("worked")), null],
                    ["Shift OT", duration(sum("extra")), "overtime"],
                    ["Rest days worked", sum("rest_days"), "rest"],
                    ["Needs review", rows.filter((r) => r.review.length).length, "review"],
                  ] as const
                ).map(([label, value, key]) => (
                  <button
                    key={label}
                    disabled={!key}
                    aria-pressed={key === filter}
                    onClick={() => key && setFilter(filter === key ? "all" : key)}
                  >
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </button>
                ))}
              </section>
            )
          )}
          {tracker && unresolved && (
            <p role="status" className="km-warning">
              Some days need verification. Totals include available evidence only. Check the ? days
              before approval.
            </p>
          )}
          <section className="km-ledger">
            <div className="km-controls km-toolbar">
              <label className="km-find">
                <Search size={15} />
                <input
                  aria-label="Find employee"
                  type="search"
                  placeholder="Find employee"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)}>
                <option value="">All teams</option>
                {teams.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              {!tracker && (
                <select
                  aria-label="Attendance filter"
                  value={choice}
                  onChange={(e) => pick(e.target.value as Choice)}
                >
                  {(Object.keys(choices) as Choice[])
                    .filter((k) => mode === "overview" || ["all", "punched", "arrival"].includes(k))
                    .map((k) => (
                      <option key={k} value={k}>
                        {choices[k]}
                      </option>
                    ))}
                </select>
              )}
              {tracker && (
                <>
                  <select
                    aria-label="Attendance filter"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value as Filter)}
                  >
                    {Object.entries(filters).map(([value, title]) => (
                      <option key={value} value={value}>
                        {title}
                      </option>
                    ))}
                  </select>
                  <span className="mr-auto text-xs text-muted-foreground">
                    {rows.length} of {query.data.length}
                  </span>
                  <details className="km-choose">
                    <summary>
                      <Columns3 size={15} />
                      Columns
                    </summary>
                    <div>
                      <button onClick={() => hide(new Set())}>Show all</button>
                      <button onClick={() => hide(new Set(columns.slice(16).map(([k]) => k)))}>
                        Reset
                      </button>
                      {columns.map(([k, label]) => (
                        <ColumnHelp key={k} note={columnNotes[k]} side="left">
                          <label>
                            <input
                              type="checkbox"
                              aria-description={columnNotes[k][1]}
                              checked={!hidden.has(k)}
                              onChange={() => {
                                const next = new Set(hidden);
                                if (!next.delete(k)) next.add(k);
                                hide(next);
                              }}
                            />
                            {label}
                          </label>
                        </ColumnHelp>
                      ))}
                    </div>
                  </details>
                  <Button
                    variant={calendar ? "default" : "outline"}
                    aria-expanded={calendar}
                    onClick={() => setCalendar(!calendar)}
                  >
                    {calendar ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                    {calendar ? "Hide days" : "Show days"}
                  </Button>
                </>
              )}
            </div>
            {rows.length ? (
              tracker ? (
                <LedgerTable {...{ rows, calendar, hidden, sort, sortBy, open }} />
              ) : (
                <OverviewTable
                  key={mode}
                  rows={rows}
                  complete={!query.hasNextPage}
                  choice={choice}
                  pick={pick}
                  today={cairoDate()}
                  single={range.start === range.end}
                  terminal={mode === "fingerprints"}
                  open={open}
                />
              )
            ) : query.hasNextPage ? (
              <p className="km-message" role="status">
                Checking the remaining employees…
              </p>
            ) : (
              <div className="km-message">
                No employees match this selection.{" "}
                <Button
                  variant="outline"
                  onClick={() => {
                    setName("");
                    setTeam("");
                    setFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              </div>
            )}
          </section>
          {tracker ? (
            <p className="km-note">
              Deductions show automatic lateness penalties only. Approved payroll amounts stay
              fixed. Hours are shown as h:mm. Shift OT combines work before and after shifts. Each
              worked rest date counts once. All OT includes rest days. Only approved time enters
              payable hours. Punctuality includes grace and excludes flexible or unverified
              arrivals.
            </p>
          ) : (
            <p className="km-note">
              Fingerprint history starts 30 Dec 2026. Missing punches do not prove absence or
              checkout.{" "}
              {mode === "overview" &&
                "Present, absent and worked come from the tracker. Check flags a gap over 30 minutes, a missing source or one punch on a past day. These checks do not affect pay."}
            </p>
          )}
          {detail && selected && (
            <DaySheet
              key={detail.id}
              row={selected}
              detail={detail}
              close={() => open(undefined)}
              {...{ scope, canSee, canMonitor }}
            />
          )}
        </>
      )}
    </div>
  );
}
