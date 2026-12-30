// Spec 024 phase 4: one person's questionnaire results, drawn from one payload.
// The portal and the HR tab render exactly this, so text and figures cannot
// differ. No colleague, team or company figure exists in the payload.
import { useState, type ReactNode } from "react";
import { ownAr } from "../../../i18n/questionnaires-own-ar";
import { ownEn, type OwnStrings } from "../../../i18n/questionnaires-own-en";
import {
  monthName,
  position,
  score,
  signed,
  type Lang,
} from "../../../model/questionnaire-insights";
import {
  analysisBody,
  byMonth,
  drawable,
  looseNotices,
  nothingYet,
  profileParts,
  titleIn,
  topicName,
  trendFamilies,
  type OwnTopic,
  type OwnTrend,
  type OwnView,
  type StatMove,
  type StatTopic,
} from "../../../model/own-results";
import { ChangeMark, FigureTable, ScaleEnds, ScaleLine } from "../charts/marks";
import { TrendGrid } from "../charts/TrendGrid";
import { FigurePanel } from "./FigurePanel";
import "../figures.css";

export type OwnReader = "self" | "hr";
export const ownStrings = (lang: Lang): OwnStrings => (lang === "ar" ? ownAr : ownEn);

const dayOf = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/** The section's shell: heading, who can read it and the language choice. */
export function OwnFrame({
  lang,
  setLang,
  reader,
  children,
}: {
  lang: Lang;
  setLang: (lang: Lang) => void;
  reader: OwnReader;
  children: ReactNode;
}) {
  const t = ownStrings(lang);
  return (
    <section className="qz" dir={t.dir} lang={lang} aria-label={t.heading}>
      <div className="qz-head" style={{ marginBlockEnd: 0 }}>
        <div>
          <h2 style={{ fontSize: 17 }}>{t.heading}</h2>
          <p className="qz-note">{t.reader[reader].intro}</p>
        </div>
        <div className="qz-toggle" role="group" aria-label={t.language}>
          <button
            type="button"
            lang="en"
            aria-pressed={lang === "en"}
            onClick={() => setLang("en")}
          >
            English
          </button>
          <button
            type="button"
            lang="ar"
            aria-pressed={lang === "ar"}
            onClick={() => setLang("ar")}
          >
            عربي
          </button>
        </div>
      </div>
      {children}
    </section>
  );
}

export function OwnResultsView({
  view,
  lang,
  reader,
  analysisAction,
}: {
  view: OwnView;
  lang: Lang;
  reader: OwnReader;
  analysisAction?: ReactNode;
}) {
  const t = ownStrings(lang);
  const hidden = view.hidden.includes("wellbeing") ? (
    <p className="qz-note">{t.hidden.wellbeing}</p>
  ) : null;
  return (
    <>
      {looseNotices(view).map((notice) => (
        <p key={notice.instrument_id} className="qz-alert">
          <bdi>{titleIn(notice, lang).text}</bdi>:{" "}
          {t.trends.stopped(monthName(notice.period!, lang))}
        </p>
      ))}
      {nothingYet(view) ? (
        <div className="qz-empty">
          <h2>{t.emptyTitle}</h2>
          <p>{t.reader[reader].empty}</p>
        </div>
      ) : (
        <>
          <Statistics t={t} view={view} />
          <Trends t={t} trends={view.trends} />
          <Profile t={t} view={view} />
          <Analysis t={t} view={view} reader={reader} action={analysisAction} />
          <Results t={t} view={view} />
        </>
      )}
      {hidden}
    </>
  );
}

// ---- statistics ----------------------------------------------------------------------

function TopicStat({ t, item }: { t: OwnStrings; item: StatTopic | null }) {
  if (!item) return <span className="qz-muted">{t.stats.noneMonth}</span>;
  const title = titleIn(item, t.lang);
  return (
    <>
      <b>{score(item.score)}</b> <small>{t.stats.outOf(String(item.scale_max))}</small>
      <span>
        <bdi>{topicName(item, t.lang)}</bdi>
      </span>
      <small lang={title.lang}>
        <bdi>{title.text}</bdi>
      </small>
    </>
  );
}

function MoveStat({ t, item }: { t: OwnStrings; item: StatMove | null }) {
  if (!item) return <span className="qz-muted">{t.stats.noneChange}</span>;
  return (
    <>
      <b>{signed(item.change)}</b>{" "}
      <small>{t.stats.moved(score(item.previous), score(item.score))}</small>
      <span>
        <bdi>{topicName(item, t.lang)}</bdi>
      </span>
      <small>
        <bdi>{titleIn(item, t.lang).text}</bdi>
      </small>
    </>
  );
}

function Statistics({ t, view }: { t: OwnStrings; view: OwnView }) {
  const stats = view.statistics;
  const cells: { label: string; value: ReactNode }[] = [
    { label: t.stats.completed, value: <b>{stats.completed_this_month}</b> },
    { label: t.stats.due, value: <b>{stats.due_this_month}</b> },
    { label: t.stats.streak, value: <b>{stats.months_in_a_row}</b> },
    { label: t.stats.highest, value: <TopicStat t={t} item={stats.highest} /> },
    { label: t.stats.lowest, value: <TopicStat t={t} item={stats.lowest} /> },
    { label: t.stats.rise, value: <MoveStat t={t} item={stats.rise} /> },
    { label: t.stats.fall, value: <MoveStat t={t} item={stats.fall} /> },
  ];
  return (
    <FigurePanel
      t={t}
      title={`${t.stats.title}, ${monthName(view.period, t.lang)}`}
      chart={
        <dl className="qz-stats">
          {cells.map((cell) => (
            <div key={cell.label}>
              <dt>{cell.label}</dt>
              <dd>{cell.value}</dd>
            </div>
          ))}
        </dl>
      }
    />
  );
}

// ---- trends --------------------------------------------------------------------------

function Trends({ t, trends }: { t: OwnStrings; trends: OwnTrend[] }) {
  if (trends.length === 0)
    return (
      <FigurePanel
        t={t}
        title={t.trends.title}
        chart={<p className="qz-note">{t.trends.empty}</p>}
      />
    );
  const months = [
    ...new Set(
      trends.flatMap((trend) =>
        trend.topics.flatMap((topic) => topic.points.map((point) => point.period)),
      ),
    ),
  ].sort();
  return (
    <FigurePanel
      t={t}
      title={t.trends.title}
      note={t.trends.note}
      chart={trendFamilies(trends).map(({ family, items }) => (
        <div key={family} className="qz-block">
          <h3>{t.trends.families[family]}</h3>
          {items.map((trend) =>
            trend.stopped_after ? (
              <p key={trend.instrument_id} className="qz-alert" style={{ marginBlockEnd: 14 }}>
                <bdi>{titleIn(trend, t.lang).text}</bdi>:{" "}
                {t.trends.stopped(monthName(trend.stopped_after, t.lang))}
              </p>
            ) : null,
          )}
          <TrendGrid
            lang={t.lang}
            loading={t.loading}
            noValue={t.none}
            items={items.filter(drawable).flatMap((trend) =>
              trend.topics.map((topic) => ({
                key: `${trend.instrument_id}|${topic.name}`,
                name: topicName(topic, t.lang),
                from: titleIn(trend, t.lang).text,
                min: topic.scale_min,
                max: topic.scale_max,
                latest: topic.points.at(-1)?.score ?? null,
                change: topic.change,
                lines: [
                  {
                    key: topic.name,
                    name: topicName(topic, t.lang),
                    slot: 0,
                    points: topic.points.map((point) => ({
                      period: point.period,
                      value: point.score,
                    })),
                  },
                ],
              })),
            )}
          />
        </div>
      ))}
      table={
        <>
          {trends.some((trend) => trend.stopped_after) ? (
            <ul className="qz-note" style={{ marginBlock: "0 12px", padding: 0 }}>
              {trends.flatMap((trend) =>
                trend.stopped_after
                  ? [
                      <li key={trend.instrument_id}>
                        <bdi>{titleIn(trend, t.lang).text}</bdi>:{" "}
                        {t.trends.stopped(monthName(trend.stopped_after, t.lang))}
                      </li>,
                    ]
                  : [],
              )}
            </ul>
          ) : null}
          <FigureTable
            caption={t.trends.title}
            head={[t.topic, ...months.map((month) => monthName(month, t.lang)), t.change]}
            rows={trends.flatMap((trend) =>
              trend.topics.map((topic) => ({
                key: `${trend.instrument_id}|${topic.name}`,
                cells: [
                  <span key="n">
                    {topicName(topic, t.lang)}
                    <span className="qz-muted" style={{ display: "block", fontSize: 12 }}>
                      {titleIn(trend, t.lang).text}
                    </span>
                  </span>,
                  ...months.map((month) =>
                    score(topic.points.find((point) => point.period === month)?.score),
                  ),
                  <ChangeMark key="c" value={topic.change} text={signed(topic.change)} />,
                ],
              })),
            )}
          />
        </>
      }
    />
  );
}

// ---- topic scores (profile and results) ------------------------------------------------

function TopicRows({ t, topics }: { t: OwnStrings; topics: OwnTopic[] }) {
  return (
    <div className="qz-rows">
      {topics.map((topic, index) => (
        <div key={topic.name} className="qz-row">
          <span className="qz-row-name">
            <bdi>{topicName(topic, t.lang)}</bdi>
          </span>
          <span>
            <ScaleLine at={position(topic.score, topic.scale_min, topic.scale_max)} tone={0} />
            <ScaleEnds rows={topics} index={index} />
          </span>
          <span className="qz-row-end">
            <b>{score(topic.score)}</b>
          </span>
        </div>
      ))}
    </div>
  );
}

const topicCells = (t: OwnStrings, topic: OwnTopic) => [
  score(topic.score),
  t.scale(String(topic.scale_min), String(topic.scale_max)),
];

function Profile({ t, view }: { t: OwnStrings; view: OwnView }) {
  const parts = profileParts(view);
  if (parts.length === 0) return null;
  return (
    <FigurePanel
      t={t}
      title={t.profile.title}
      note={t.profile.note}
      chart={parts.map(({ key, part }) => (
        <div key={key} className="qz-block">
          <h3>
            {t.profile.parts[key]}
            <small>{t.profile.submitted(dayOf(part.submitted_at, t.lang))}</small>
          </h3>
          <TopicRows t={t} topics={part.topics} />
        </div>
      ))}
      table={
        <FigureTable
          caption={t.profile.title}
          head={[t.topic, t.score, ""]}
          rows={parts.flatMap(({ key, part }) =>
            part.topics.map((topic) => ({
              key: `${key}|${topic.name}`,
              cells: [
                <span key="n">
                  {topicName(topic, t.lang)}
                  <span className="qz-muted" style={{ display: "block", fontSize: 12 }}>
                    {t.profile.parts[key]}
                  </span>
                </span>,
                ...topicCells(t, topic),
              ],
            })),
          )}
        />
      }
    />
  );
}

// ---- analysis ------------------------------------------------------------------------

function Analysis({
  t,
  view,
  reader,
  action,
}: {
  t: OwnStrings;
  view: OwnView;
  reader: OwnReader;
  action?: ReactNode;
}) {
  const { analysis } = view;
  const shown = analysisBody(analysis, t.lang);
  const list = (title: string, items: string[]) =>
    items.length ? (
      <div>
        <h3>{title}</h3>
        <ul>
          {items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      </div>
    ) : null;
  const text = (title: string, value: string) =>
    value.trim() ? (
      <div>
        <h3>{title}</h3>
        <p>{value}</p>
      </div>
    ) : null;
  // The headings follow the language the text was written in.
  const h = shown ? ownStrings(shown.lang).analysis : t.analysis;
  return (
    <FigurePanel
      t={t}
      title={t.analysis.title}
      note={t.analysis.note}
      actions={action}
      chart={
        <div className="qz-body" aria-live="polite">
          {analysis.state === "ready" ? null : (
            <p className={analysis.state === "error" ? "qz-alert" : "qz-note"}>
              {t.analysis.states[analysis.state]}
            </p>
          )}
          {shown ? (
            <>
              {shown.other ? (
                <p className="qz-note">{t.analysis.otherLanguage[shown.lang]}</p>
              ) : null}
              <div className="qz-text" lang={shown.lang} dir={shown.lang === "ar" ? "rtl" : "ltr"}>
                <p className="qz-lead">{shown.body.overview}</p>
                {list(h.strengths, shown.body.strengths)}
                {text(h.working_style, shown.body.working_style)}
                {list(h.suits[reader], shown.body.suits_him)}
                {list(h.growth_areas, shown.body.growth_areas)}
                {list(h.next_steps, shown.body.next_steps)}
                {text(h.changes, shown.body.changes)}
              </div>
              {analysis.generated_at ? (
                <p className="qz-note">
                  {t.analysis.written(dayOf(analysis.generated_at, t.lang))}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      }
    />
  );
}

// ---- results list ----------------------------------------------------------------------

function Results({ t, view }: { t: OwnStrings; view: OwnView }) {
  return (
    <FigurePanel
      t={t}
      title={t.results.title}
      note={t.results.note}
      chart={byMonth(view.results).map((month, index) => (
        <details key={month.period} className="qz-month" open={index === 0}>
          <summary>
            {monthName(month.period, t.lang)}{" "}
            <span className="qz-muted">({month.items.length})</span>
          </summary>
          <div>
            {month.items.map((item) => (
              <div key={item.attempt_id} className="qz-block">
                <h3>
                  <bdi>{titleIn(item, t.lang).text}</bdi>
                  <small>{t.results.submitted(dayOf(item.submitted_at, t.lang))}</small>
                </h3>
                <TopicRows t={t} topics={item.topics} />
              </div>
            ))}
          </div>
        </details>
      ))}
    />
  );
}
