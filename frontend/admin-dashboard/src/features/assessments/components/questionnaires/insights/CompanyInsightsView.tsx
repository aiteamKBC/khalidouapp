// Spec 024 phases 3 and 6: monthly insights over the assigned questionnaires.
// HR and General Admin only. Averages and counts, never a person.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/admin/dropdown-menu";
import type { InsightsStrings } from "../../../i18n/questionnaires-insights-en";
import {
  COMPANY,
  TEAM_SLOTS,
  chosenTest,
  comparePeriods,
  dimensionsOf,
  hasAnswers,
  monthName,
  nameGroups,
  teamIdOf,
  toggleSlot,
  type CompanyInsights,
  type InsightsSearch,
  type Lang,
} from "../../../model/questionnaire-insights";
import { errorStatus } from "../../../queries/admin-common";
import {
  useCompanyInsights,
  useMonthReading,
  useMonthReport,
  useRequestMonthReading,
} from "../../../queries/questionnaire-insights";
import { InsightActions, newDraft, type ActionDraft } from "./InsightActions";
import { MoversPanel, ParticipationPanel } from "./MonthOverview";
import { PageError, PageSkeleton, PickOne, Points, ReadingPanel } from "./parts";
import { ChangePanel, HeatPanel, SpreadPanel, TrendPanel, groupNameOf } from "./TestFigures";

type Shared = {
  t: InsightsStrings;
  search: InsightsSearch;
  onSearch: (next: InsightsSearch) => void;
};

export function CompanyInsightsView({ t, search, onSearch }: Shared) {
  const query = useCompanyInsights({
    period: search.period,
    compare: search.compare,
    variant: search.variant ?? "all",
  });
  if (query.isPending) return <PageSkeleton label={t.loading} />;
  if (!query.data)
    return <PageError t={t} error={query.error} retry={() => void query.refetch()} />;
  const data = nameGroups(query.data, { company: t.company, noTeam: t.noTeam });
  return (
    <>
      {data.periods.length > 0 ? (
        <Filters
          t={t}
          data={data}
          search={search}
          onSearch={onSearch}
          updating={query.isPlaceholderData}
        />
      ) : null}
      {query.isError ? (
        <p role="alert" className="qz-alert">
          {t.error.stale}{" "}
          <button type="button" className="qz-link" onClick={() => void query.refetch()}>
            {t.error.retry}
          </button>
        </p>
      ) : null}
      {hasAnswers(data) ? (
        <div className="qz-body" data-stale={query.isPlaceholderData || undefined}>
          <Month key={data.period} t={t} data={data} search={search} onSearch={onSearch} />
        </div>
      ) : (
        <div className="qz-empty">
          <h2>{t.empty.title}</h2>
          <p>
            {data.periods.length > 1 ? t.empty.month(monthName(data.period, t.lang)) : t.empty.body}
          </p>
          <Button asChild variant="outline" size="sm">
            <Link to="/assessments/schedule">{t.empty.link}</Link>
          </Button>
        </div>
      )}
    </>
  );
}

function Filters({
  t,
  data,
  search,
  onSearch,
  updating,
}: Shared & { data: CompanyInsights; updating: boolean }) {
  const month = (period: string) => ({ value: period, label: monthName(period, t.lang) });
  return (
    <div className="qz-filters">
      <PickOne
        lang={t.lang}
        label={t.month}
        value={data.period}
        options={data.periods.map((entry) => month(entry.period))}
        // Another month brings back its own "month before".
        onChange={(period) => onSearch({ ...search, period, compare: undefined })}
      />
      <PickOne
        lang={t.lang}
        label={t.compare}
        value={data.compare ?? "none"}
        options={[
          ...comparePeriods(data, data.period).map(month),
          { value: "none", label: t.noCompare },
        ]}
        onChange={(compare) => onSearch({ ...search, compare })}
      />
      <PickOne
        lang={t.lang}
        label={t.answersFilter}
        value={data.variant}
        options={[
          { value: "all", label: t.allAnswers },
          { value: "clean", label: t.cleanAnswers },
        ]}
        onChange={(variant) =>
          onSearch({ ...search, variant: variant === "clean" ? "clean" : undefined })
        }
      />
      <div className="qz-end">
        <span role="status" className="qz-note">
          {updating ? t.updating : ""}
        </span>
        <ReportButton t={t} period={data.period} />
      </div>
    </div>
  );
}

function ReportButton({ t, period }: { t: InsightsStrings; period: string }) {
  const report = useMonthReport();
  const start = (language: Lang, named = false) =>
    report.mutate(
      { period, language, named },
      {
        onSuccess: (name) => toast.success(t.report.done(name)),
        onError: () => toast.error(t.report.failed),
      },
    );
  const dir = t.lang === "ar" ? "rtl" : "ltr";
  return (
    <DropdownMenu dir={dir}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-9" loading={report.isPending}>
          <Download className="h-4 w-4" aria-hidden="true" /> {t.report.button}
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" lang={t.lang} className="max-w-[260px]">
        <DropdownMenuLabel className="text-xs font-normal">{t.report.note}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => start("en")}>{t.report.english}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => start("ar")}>{t.report.arabic}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal">{t.report.namedNote}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => start("en", true)}>
          {t.report.namedEnglish}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => start("ar", true)}>
          {t.report.namedArabic}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Month({ t, data, search, onSearch }: Shared & { data: CompanyInsights }) {
  const [slots, setSlots] = useState<(string | null)[]>(() =>
    Array.from({ length: TEAM_SLOTS }, () => null),
  );
  const [draft, setDraft] = useState<ActionDraft | null>(null);
  const test = chosenTest(data, search.test);
  const dimensions = test ? dimensionsOf(data, test.instrument_id) : [];
  const group = data.teams.some((team) => team.key === search.group) ? search.group! : COMPANY;
  const groupName = groupNameOf(t, data, group);
  const month = monthName(data.period, t.lang);
  const figures = { t, data, dimensions };
  const full = slots.every((slot) => slot !== null);
  return (
    <>
      <div className="qz-status">
        <p>{data.frozen ? t.frozen(month) : t.open(month)}</p>
        <p>
          {data.flagged_count === 0
            ? t.flaggedNone
            : data.variant === "clean"
              ? t.flaggedOut(data.flagged_count)
              : t.flaggedIn(data.flagged_count)}
        </p>
      </div>
      <MoversPanel
        t={t}
        data={data}
        onOpen={(dimension, key) => {
          onSearch({ ...search, test: dimension.instrument_id, group: key });
          document.getElementById("qz-by-test")?.scrollIntoView({ block: "start" });
        }}
        onFollow={(dimension, key) =>
          setDraft(newDraft(dimension.key, teamIdOf(key) ? key : COMPANY))
        }
      />
      <div className="qz-pair">
        <ParticipationPanel t={t} data={data} />
        <MonthReading t={t} data={data} />
      </div>
      <div className="qz-section-head" id="qz-by-test">
        <h2>{t.test.heading}</h2>
        <div className="qz-filters">
          <PickOne
            lang={t.lang}
            label={t.test.label}
            value={test?.instrument_id ?? ""}
            options={data.tests.map((entry) => ({
              value: entry.instrument_id,
              label: entry.title,
            }))}
            onChange={(value) => onSearch({ ...search, test: value })}
          />
          <PickOne
            lang={t.lang}
            label={t.test.group}
            hint={t.test.groupHint}
            value={group}
            options={[
              { value: COMPANY, label: t.company },
              ...data.teams.map((team) => ({ value: team.key, label: team.name })),
            ]}
            onChange={(value) =>
              onSearch({ ...search, group: value === COMPANY ? undefined : value })
            }
          />
        </div>
        {data.teams.length > 0 ? (
          <div className="qz-field">
            <span id="qz-team-lines">
              {t.test.teams}. {full ? t.test.full : t.test.teamsHint}
            </span>
            <div className="qz-chips" role="group" aria-labelledby="qz-team-lines">
              {data.teams.map((team) => {
                const slot = slots.indexOf(team.key);
                return (
                  <button
                    key={team.key}
                    type="button"
                    className="qz-chip"
                    aria-pressed={slot >= 0}
                    disabled={slot < 0 && full}
                    onClick={() => setSlots(toggleSlot(slots, team.key))}
                  >
                    {slot >= 0 ? (
                      <i style={{ background: `var(--q-series-${slot + 1})` }} aria-hidden="true" />
                    ) : null}
                    <bdi>{team.name}</bdi>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
      <TrendPanel {...figures} slots={slots} />
      <HeatPanel {...figures} />
      <div className="qz-pair">
        <ChangePanel {...figures} group={group} groupName={groupName} />
        <SpreadPanel {...figures} group={group} groupName={groupName} />
      </div>
      <InsightActions
        t={t}
        data={data}
        defaultDimension={dimensions[0]?.key ?? data.dimensions[0]?.key ?? ""}
        draft={draft}
        setDraft={setDraft}
      />
    </>
  );
}

function MonthReading({ t, data }: { t: InsightsStrings; data: CompanyInsights }) {
  const [group, setGroup] = useState(COMPANY);
  const teamId = teamIdOf(group);
  const reading = useMonthReading(data.period, teamId, t.lang);
  const ask = useRequestMonthReading();
  return (
    <ReadingPanel
      t={t}
      title={t.reading.title}
      note={t.reading.note}
      control={
        <PickOne
          lang={t.lang}
          label={t.reading.scope}
          value={group}
          options={[
            { value: COMPANY, label: t.company },
            ...data.teams
              .filter((team) => teamIdOf(team.key))
              .map((team) => ({ value: team.key, label: team.name })),
          ]}
          onChange={(value) => {
            ask.reset();
            setGroup(value);
          }}
        />
      }
      reading={reading.data}
      loading={reading.isPending}
      failed={reading.isError}
      asking={ask.isPending}
      askFailed={
        ask.isError ? (errorStatus(ask.error) === 429 ? t.reading.tooSoon : t.reading.failed) : null
      }
      onAsk={() =>
        ask.mutate({
          period: data.period,
          compare: data.compare,
          team_id: teamId,
          language: t.lang,
        })
      }
    >
      {(result) => (
        <>
          <p className="qz-lead">{result.summary}</p>
          <Points title={t.reading.changes} items={result.changes.map((item) => item.text)} />
          <Points title={t.reading.stands} items={result.stands_out.map((item) => item.text)} />
          <Points title={t.reading.watch} items={result.watch.map((item) => item.text)} />
        </>
      )}
    </ReadingPanel>
  );
}
