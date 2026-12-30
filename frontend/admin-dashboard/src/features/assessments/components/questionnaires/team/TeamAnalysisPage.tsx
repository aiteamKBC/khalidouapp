// Spec 024 phase 5: the mix of a team. HR and General Admin only. Shows how far
// people are spread, beside another team and the company; nobody is named.
import { ChartPanel } from "../../admin/overview/ChartPanel";
import { AssessmentsPage } from "../../admin/AdminParts";
import { pickAdminStrings, useAdminLanguage } from "../../../i18n/admin";
import { insightsAr } from "../../../i18n/questionnaires-insights-ar";
import { insightsEn, type InsightsStrings } from "../../../i18n/questionnaires-insights-en";
import { teamAr } from "../../../i18n/questionnaires-team-ar";
import { teamEn, type TeamStrings } from "../../../i18n/questionnaires-team-en";
import { overviewStrings } from "../../../model/overview";
import {
  monthName,
  position,
  score,
  teamIdOf,
  type Figure,
} from "../../../model/questionnaire-insights";
import {
  mixGroups,
  realTeams,
  widestSpread,
  type MixCompare,
  type MixRow,
  type TeamAnalysis,
  type TeamSearch,
} from "../../../model/team-analysis";
import {
  useRequestTeamReading,
  useTeamAnalysis,
  useTeamReading,
} from "../../../queries/questionnaire-insights";
import { FigureTable, ScaleEnds, ScaleLine } from "../charts/marks";
import { LineLegend, TrendGrid } from "../charts/TrendGrid";
import type { TrendLine } from "../charts/TrendChart";
import { PageError, PageSkeleton, PickOne, Points, ReadingPanel } from "../insights/parts";

const NONE = "none";
const SLOT = { team: 0, other: 1, company: null } as const;
type SideKey = keyof typeof SLOT;

export function TeamAnalysisPage({
  search,
  onSearch,
}: {
  search: TeamSearch;
  onSearch: (next: TeamSearch) => void;
}) {
  const { language } = useAdminLanguage();
  const t = pickAdminStrings<TeamStrings>(language, teamEn, teamAr);
  const s = pickAdminStrings<InsightsStrings>(language, insightsEn, insightsAr);
  const query = useTeamAnalysis(search);
  const data = query.data;
  return (
    <AssessmentsPage translated title={t.title} description={t.description}>
      <div className="qz" lang={language}>
        {query.isPending ? (
          <PageSkeleton label={t.loading} />
        ) : !data ? (
          <PageError t={s} error={query.error} retry={() => void query.refetch()} />
        ) : realTeams(data).length === 0 ? (
          <div className="qz-empty">
            <h2>{t.empty.title}</h2>
            <p>{t.empty.body}</p>
          </div>
        ) : (
          <>
            <Filters
              t={t}
              data={data}
              search={search}
              onSearch={onSearch}
              updating={query.isPlaceholderData}
            />
            {query.isError ? (
              <p role="alert" className="qz-alert">
                {s.error.stale}
              </p>
            ) : null}
            <div className="qz-body" data-stale={query.isPlaceholderData || undefined}>
              <Analysis t={t} s={s} data={data} />
            </div>
          </>
        )}
      </div>
    </AssessmentsPage>
  );
}

function Filters({
  t,
  data,
  search,
  onSearch,
  updating,
}: {
  t: TeamStrings;
  data: TeamAnalysis;
  search: TeamSearch;
  onSearch: (next: TeamSearch) => void;
  updating: boolean;
}) {
  const options = realTeams(data).map((team) => ({
    value: team.key,
    // The mark and the isolate keep an Arabic label right to left after an English name.
    label: `${t.lang === "ar" ? "\u200f" : ""}\u2068${team.name}\u2069 (${t.people(team.people)})`,
  }));
  return (
    <div className="qz-filters">
      <PickOne
        lang={t.lang}
        label={t.team}
        value={data.team.key}
        options={options}
        onChange={(team) =>
          onSearch({ ...search, team, other: search.other === team ? undefined : search.other })
        }
      />
      <PickOne
        lang={t.lang}
        label={t.other}
        value={data.other?.key ?? NONE}
        options={[
          { value: NONE, label: t.noOther },
          ...options.filter((option) => option.value !== data.team.key),
        ]}
        onChange={(other) =>
          onSearch({ ...search, team: data.team.key, other: other === NONE ? undefined : other })
        }
      />
      {data.periods.length > 0 ? (
        <PickOne
          lang={t.lang}
          label={t.month}
          value={data.period}
          options={data.periods.map(({ period }) => ({
            value: period,
            label: monthName(period, t.lang),
          }))}
          onChange={(period) => onSearch({ ...search, period })}
        />
      ) : null}
      <span role="status" className="qz-note">
        {updating ? t.updating : ""}
      </span>
    </div>
  );
}

function Analysis({ t, s, data }: { t: TeamStrings; s: InsightsStrings; data: TeamAnalysis }) {
  const small = data.team.too_small;
  const widest = small ? null : widestSpread(data.team);
  const sides: Omit<TrendLine, "points">[] = [
    ...(small ? [] : [{ key: "team", name: data.team.name, slot: SLOT.team }]),
    ...(data.other && !data.other.too_small
      ? [{ key: "other", name: data.other.name, slot: SLOT.other }]
      : []),
    { key: "company", name: t.company, slot: SLOT.company },
  ];
  return (
    <>
      <div className="qz-status">
        <p>
          <bdi>{data.team.name}</bdi>: {t.profiles(data.team.profiled)}
        </p>
        {widest ? <p>{t.widest(widest.name, score(widest.min), score(widest.max))}</p> : null}
      </div>
      {small ? (
        <div className="qz-empty">
          <h2>{t.tooSmallTitle(data.team.name)}</h2>
          <p>{t.tooSmall(data.team.profiled)}</p>
        </div>
      ) : (
        <TeamReading t={t} s={s} data={data} />
      )}
      {data.other?.too_small ? (
        <p className="qz-alert">
          {t.tooSmallTitle(data.other.name)}. {t.tooSmall(data.other.profiled)}
        </p>
      ) : null}
      {small
        ? null
        : mixGroups(data).map(({ group, traits }) => (
            <MixPanel key={group} t={t} title={t.groups[group]} traits={traits} sides={sides} />
          ))}
      <CheckinPanel t={t} data={data} />
    </>
  );
}

const place = (row: MixRow, value: number | null) => position(value, row.scale_min, row.scale_max);
const nameFor = (t: TeamStrings, side: SideKey, name: string) =>
  side === "company" ? t.company : name;

function MixPanel({
  t,
  title,
  traits,
  sides,
}: {
  t: TeamStrings;
  title: string;
  traits: MixCompare[];
  sides: Omit<TrendLine, "points">[];
}) {
  return (
    <ChartPanel
      t={overviewStrings(t.lang)}
      title={title}
      note={t.mix.note}
      empty={traits.length === 0}
      emptyText={t.empty.body}
      chart={
        <>
          <LineLegend lines={sides} label={t.mix.group} />
          <div className="qz-rows">
            {traits.map((trait, index) => (
              <div key={trait.key} className="qz-row">
                <span className="qz-row-name">
                  <bdi>{trait.name}</bdi>
                </span>
                <span className="qz-sides">
                  {trait.sides.map(({ side, name, row }) => (
                    <span
                      key={side}
                      title={`${nameFor(t, side, name)}: ${score(row.min)} – ${score(row.max)}, ${t.mix.average} ${score(row.mean)}`}
                    >
                      <ScaleLine
                        from={place(row, row.min)}
                        to={place(row, row.max)}
                        at={place(row, row.mean)}
                        tone={SLOT[side]}
                      />
                    </span>
                  ))}
                  <ScaleEnds rows={traits} index={index} />
                </span>
                <span className="qz-row-end qz-side-values">
                  {trait.sides.map(({ side, row }) =>
                    side === "team" ? (
                      <b key={side}>{score(row.mean)}</b>
                    ) : (
                      <span key={side}>{score(row.mean)}</span>
                    ),
                  )}
                </span>
              </div>
            ))}
          </div>
        </>
      }
      table={
        <FigureTable
          caption={title}
          head={[t.mix.trait, t.mix.group, t.mix.range, t.mix.average, t.mix.spread, t.mix.count]}
          rows={traits.flatMap((trait) =>
            trait.sides.map(({ side, name, row }) => ({
              key: `${trait.key}|${side}`,
              cells: [
                trait.name,
                <bdi key="g">{nameFor(t, side, name)}</bdi>,
                <bdi key="r" dir="ltr">
                  {score(row.min)} – {score(row.max)}
                </bdi>,
                score(row.mean),
                <bdi key="s">{`${row.low}, ${row.middle}, ${row.high}`}</bdi>,
                row.count,
              ],
            })),
          )}
        />
      }
    />
  );
}

function CheckinPanel({ t, data }: { t: TeamStrings; data: TeamAnalysis }) {
  const lineFor = (
    side: SideKey,
    name: string,
    months: TeamAnalysis["checkins"][number]["months"],
  ): TrendLine => ({
    key: side,
    name,
    slot: SLOT[side],
    points: months.map((month) => {
      const figure: Figure | null = month[side];
      return { period: month.period, value: figure?.mean ?? null, count: figure?.count };
    }),
  });
  const items = data.checkins.map((entry) => {
    const lines = [
      lineFor("company", t.company, entry.months),
      ...(data.team.too_small ? [] : [lineFor("team", data.team.name, entry.months)]),
      ...(data.other && !data.other.too_small
        ? [lineFor("other", data.other.name, entry.months)]
        : []),
    ];
    const main = data.team.too_small ? lines[0] : lines[1];
    const values = main.points.flatMap((point) => (point.value === null ? [] : [point.value]));
    return {
      key: entry.key,
      name: entry.name === entry.title ? entry.name : `${entry.title}: ${entry.name}`,
      min: entry.scale_min,
      max: entry.scale_max,
      latest: values.at(-1) ?? null,
      change: null,
      lines,
    };
  });
  const months = [
    ...new Set(data.checkins.flatMap((entry) => entry.months.map((month) => month.period))),
  ].sort();
  return (
    <ChartPanel
      t={overviewStrings(t.lang)}
      title={t.checkins.title}
      note={
        data.hidden?.includes("wellbeing")
          ? `${t.checkins.note} ${t.checkins.hidden}`
          : t.checkins.note
      }
      empty={items.length === 0}
      emptyText={t.checkins.empty}
      chart={
        <>
          <LineLegend lines={items[0]?.lines ?? []} label={t.mix.group} />
          <TrendGrid lang={t.lang} items={items} loading={t.loading} noValue={t.checkins.noValue} />
        </>
      }
      table={
        <FigureTable
          caption={t.checkins.title}
          head={[t.mix.trait, t.mix.group, ...months.map((month) => monthName(month, t.lang))]}
          rows={items.flatMap((item) =>
            item.lines.map((line) => ({
              key: `${item.key}|${line.key}`,
              cells: [
                item.name,
                <bdi key="g">{line.name}</bdi>,
                ...months.map((month) => {
                  const point = line.points.find((entry) => entry.period === month);
                  return point?.value === null || point === undefined
                    ? t.checkins.noValue
                    : score(point.value);
                }),
              ],
            })),
          )}
        />
      }
    />
  );
}

function TeamReading({ t, s, data }: { t: TeamStrings; s: InsightsStrings; data: TeamAnalysis }) {
  const teamId = teamIdOf(data.team.key);
  const reading = useTeamReading(teamId, data.period, t.lang, !data.team.too_small);
  const ask = useRequestTeamReading();
  return (
    <ReadingPanel
      t={s}
      title={t.reading.title}
      note={t.reading.note}
      reading={reading.data}
      loading={reading.isPending}
      failed={reading.isError}
      blocked={teamId ? undefined : s.reading.noTeam}
      asking={ask.isPending}
      askFailed={ask.isError ? s.reading.failed : null}
      onAsk={() => {
        if (teamId) ask.mutate({ team_id: teamId, period: data.period, language: t.lang });
      }}
    >
      {(result) => (
        <>
          <p className="qz-lead">{result.summary}</p>
          <Points title={t.reading.strengths} items={result.strengths} />
          <Points title={t.reading.gaps} items={result.gaps} />
          <Points title={t.reading.watch} items={result.watch} />
        </>
      )}
    </ReadingPanel>
  );
}
