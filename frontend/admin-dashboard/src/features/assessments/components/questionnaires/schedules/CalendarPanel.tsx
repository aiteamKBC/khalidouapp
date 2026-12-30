// The month: one row per week, every opening drawn on the days it is open, and
// beside each week how many questions one person gets. Below, the same load
// person by person. Shades are one hue (more = darker) and always carry the number.
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import { Input } from "@/components/ui/input";
import type { SchedulesStrings } from "../../../i18n/questionnaires-schedules-en";
import {
  addMonths,
  calendarRows,
  dayIn,
  dayText,
  filterPeople,
  heaviestWeek,
  lastDay,
  loadStep,
  monthText,
  weekdayNames,
  type CalendarOpening,
  type CalendarWeek,
  type ScheduleCalendar,
} from "../../../model/schedules";
import { useScheduleCalendar } from "../../../queries/schedules";
import { Empty } from "../../admin/AdminParts";
import { LoadError } from "../assign/states";
import { useAssignStrings } from "../assign/strings";

const FIRST_PEOPLE = 20;
const GROUPS = 2;

export function CalendarPanel({ s, thisMonth }: { s: SchedulesStrings; thisMonth: string }) {
  const { t, language } = useAssignStrings();
  const c = s.calendar;
  const [month, setMonth] = useState(thisMonth);
  const calendar = useScheduleCalendar(month);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <div className="qs-month-bar">
          <Button
            size="sm"
            variant="outline"
            aria-label={c.previous}
            onClick={() => setMonth(addMonths(month, -1))}
          >
            <ChevronLeft className="qs-flip h-4 w-4" />
          </Button>
          <h2 aria-live="polite">{monthText(month, language)}</h2>
          <Button
            size="sm"
            variant="outline"
            aria-label={c.next}
            onClick={() => setMonth(addMonths(month, 1))}
          >
            <ChevronRight className="qs-flip h-4 w-4" />
          </Button>
          {month === thisMonth ? null : (
            <Button size="sm" variant="ghost" onClick={() => setMonth(thisMonth)}>
              {c.today}
            </Button>
          )}
        </div>
        {calendar.isError ? (
          <LoadError
            t={t}
            error={calendar.error}
            subject={c.subject}
            retry={() => void calendar.refetch()}
            stale={calendar.data !== undefined}
          />
        ) : null}
        {calendar.data ? (
          <MonthGrid
            data={calendar.data}
            stale={calendar.isPlaceholderData}
            c={c}
            language={language}
          />
        ) : calendar.isPending ? (
          <Card className="h-80 animate-pulse" role="status" aria-label={t.loading} />
        ) : null}
      </div>
      {calendar.data && !calendar.isPlaceholderData ? (
        calendar.data.openings.length === 0 ? (
          <Empty title={c.empty}>{c.emptyHint}</Empty>
        ) : (
          <>
            <Openings data={calendar.data} c={c} language={language} />
            <PeopleLoad data={calendar.data} c={c} language={language} />
          </>
        )
      ) : null}
    </div>
  );
}

type Parts = { c: SchedulesStrings["calendar"]; language: "en" | "ar" };

const openingDays = (opening: CalendarOpening, zone: string, language: "en" | "ar") =>
  [
    dayText(dayIn(Date.parse(opening.opens_at), zone), language),
    dayText(lastDay(opening.closes_at, zone), language),
  ] as const;

const weekText = (week: CalendarWeek, { c, language }: Parts) =>
  c.week(dayText(week.start, language), dayText(week.end, language));

function MonthGrid({
  data,
  stale,
  c,
  language,
}: Parts & { data: ScheduleCalendar; stale: boolean }) {
  const max = heaviestWeek(data.weeks);
  const today = dayIn(Date.now(), data.timezone);
  return (
    <>
      <Card
        className="qs-month p-0"
        role="group"
        aria-label={c.grid(monthText(data.month, language))}
        data-stale={stale}
      >
        <div className="qs-week qs-week-names" aria-hidden="true">
          <div className="qs-week-days">
            {weekdayNames(language).map((name) => (
              <span key={name}>{name}</span>
            ))}
          </div>
          <span>{c.perPerson}</span>
        </div>
        {calendarRows(data).map((row) => (
          <div key={row.days[0].day} className="qs-week">
            {/* The openings are listed in words below; this is their drawing. */}
            <div
              className="qs-week-days"
              aria-hidden="true"
              style={{ gridTemplateRows: `28px repeat(${Math.max(1, row.lanes)}, 26px) 6px` }}
            >
              {row.days.map(({ day, inMonth }, index) => (
                <span
                  key={day}
                  className="qs-day"
                  data-out={!inMonth}
                  data-today={day === today}
                  style={{ gridColumn: index + 1, gridRow: "1 / -1" }}
                >
                  <b className="font-normal">{Number(day.slice(8))}</b>
                </span>
              ))}
              {row.bars.map((bar) => (
                <span
                  key={bar.opening.schedule_id + bar.opening.opens_at}
                  className="qs-open"
                  data-start={bar.startsHere}
                  data-end={bar.endsHere}
                  style={{ gridColumn: `${bar.from} / ${bar.to + 1}`, gridRow: bar.lane + 2 }}
                  title={c.barLabel(
                    bar.opening.name,
                    ...openingDays(bar.opening, data.timezone, language),
                  )}
                >
                  <bdi>{bar.opening.name}</bdi>
                </span>
              ))}
            </div>
            {row.week ? (
              <div className="qs-load">
                <span className="sr-only">{weekText(row.week, { c, language })}</span>
                <b>{c.weekLoad(row.week.max_questions)}</b>
                <span className="asm-bar" aria-hidden="true">
                  <span style={{ width: `${max ? (row.week.max_questions / max) * 100 : 0}%` }} />
                </span>
                {row.week.max_questions > 0 ? (
                  <small>
                    {row.week.groups
                      .slice(0, GROUPS)
                      .map((group) => c.group(group.questions, group.people))
                      .join(language === "ar" ? "، " : ", ")}{" "}
                    {row.week.groups.length > GROUPS
                      ? c.moreGroups(row.week.groups.length - GROUPS)
                      : ""}
                  </small>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
      </Card>
      <p className="mt-2 text-xs text-muted-foreground">{c.zone(data.timezone)}</p>
    </>
  );
}

function Openings({ data, c, language }: Parts & { data: ScheduleCalendar }) {
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">{c.openings}</h2>
      <ul className="mt-3 grid gap-4">
        {[...data.openings]
          .sort((a, b) => Date.parse(a.opens_at) - Date.parse(b.opens_at))
          .map((opening) => (
            <li key={opening.schedule_id + opening.opens_at} className="grid gap-0.5 text-sm">
              <span>
                <b className="font-medium">
                  <bdi>{opening.name}</bdi>
                </b>
                <span className="ms-2 inline-block text-muted-foreground">
                  {c.week(...openingDays(opening, data.timezone, language))}
                </span>
              </span>
              <span className="text-muted-foreground">
                {c.openingLoad(opening.test_count, opening.question_count, opening.people_count)}
              </span>
              <span className="text-xs text-muted-foreground">
                {opening.tests
                  .map((test) => `${test.title} (${test.item_count})`)
                  .join(language === "ar" ? "، " : ", ")}
              </span>
            </li>
          ))}
      </ul>
    </Card>
  );
}

function PeopleLoad({ data, c, language }: Parts & { data: ScheduleCalendar }) {
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const max = heaviestWeek(data.weeks);
  const people = filterPeople(data.people, search);
  const shown = all ? people : people.slice(0, FIRST_PEOPLE);
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 className="text-sm font-semibold">{c.peopleTitle}</h2>
          <p className="text-xs text-muted-foreground">{c.peopleHint}</p>
        </div>
        <Input
          type="search"
          className="w-60"
          aria-label={c.search}
          placeholder={c.search}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {people.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">{search.trim() ? c.noMatch : c.nobody}</p>
      ) : (
        <Table className="qs-heat">
          <TableHeader>
            <TableRow>
              <TableHead>{c.person}</TableHead>
              <TableHead className="qs-text">{c.team}</TableHead>
              {data.weeks.map((week) => (
                <TableHead key={week.start} className="whitespace-nowrap">
                  {weekText(week, { c, language })}
                </TableHead>
              ))}
              <TableHead>{c.total}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((person) => (
              <TableRow key={person.employee_id}>
                <TableCell className="font-medium">{person.name}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {person.team_name || c.noTeam}
                </TableCell>
                {data.weeks.map((week, index) => (
                  <TableCell key={week.start} data-step={loadStep(person.weeks[index] ?? 0, max)}>
                    <span>{person.weeks[index] ?? 0}</span>
                  </TableCell>
                ))}
                <TableCell className="text-center font-medium tabular-nums">
                  {person.weeks.reduce((sum, value) => sum + value, 0)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {people.length > shown.length ? (
        <div className="flex items-center gap-3 px-5 py-3 text-xs text-muted-foreground">
          {c.more(shown.length, people.length)}
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {c.showAll}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
