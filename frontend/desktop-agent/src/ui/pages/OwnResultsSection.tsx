// Spec 024: the employee's own questionnaire results on the Assessments page:
// this month, AI analysis, profile, trends and every result. It reads one
// answer from the main process when the page opens and every ten minutes after
// that, and holds nothing that tracking uses.
import { Fragment, useEffect, useId, useState } from "react";
import { useT, type Language, type MessageKey } from "../../i18n";
import { changeText, keepResults, keptResults, readOwnResults, scoreText, type KeptResults } from "../../ownResults";
import {
  PROFILE_PARTS,
  type OwnAnalysis,
  type OwnFigure,
  type OwnResults,
  type OwnStatistics,
} from "../../types/ownResults";
import { Figure, ScaleList, ScaleTable, TrendPlot, TrendTable, useMonth, useNames } from "./OwnResultsCharts";
import { Section } from "./Spec022Common";
import { spec022ErrorText } from "./spec022Errors";
import "./ownResults.css";

const RESULTS_STEP = 10;
const REFRESH_MS = 10 * 60_000;
const ANALYSIS_STATES = ["none", "waiting_for_answers", "queued", "working", "error", "not_configured"];

type Load = "loading" | "ok" | "absent" | { code?: string; message?: string };

export function OwnResultsSection({ identity, zone }: { identity: string; zone: string | null }) {
  const { t, language, dateTime } = useT();
  const ids = useId();
  const [kept, setKept] = useState<KeptResults | null>(() => keptResults(identity));
  const [load, setLoad] = useState<Load>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let busy = false;
    setKept(keptResults(identity));
    const read = async () => {
      if (busy) return;
      busy = true;
      try {
        const answer = await window.khaliduo?.questionnaireResults?.();
        if (!active) return;
        if (!answer?.success) {
          setLoad(answer ? { code: answer.code, message: answer.message } : "absent");
          return;
        }
        const data = readOwnResults(answer.data);
        if (!data) {
          setLoad("absent");
          return;
        }
        const value = { identity, data, at: new Date().toISOString() };
        keepResults(value);
        setKept(value);
        setLoad("ok");
      } catch {
        if (active) setLoad({});
      } finally {
        busy = false;
      }
    };
    void read();
    const timer = window.setInterval(() => {
      if (!document.hidden) void read();
    }, REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [identity, attempt]);

  if (load === "absent") return null;
  const failed = typeof load === "object" ? load : null;
  const retry = (
    <button type="button" className="pg-btn pg-btn-sm" onClick={() => setAttempt((value) => value + 1)}>
      {t("common.retry")}
    </button>
  );

  if (!kept) {
    return (
      <Section id={`${ids}-own`} title={t("qr.heading")}>
        {failed ? (
          <div className="s22-row-line">
            <p className="k-error" role="alert">{spec022ErrorText(failed, t, language, "qr.failed")}</p>
            {retry}
          </div>
        ) : (
          <p className="pg-muted" role="status">{t("common.loading")}</p>
        )}
      </Section>
    );
  }

  const { data } = kept;
  return (
    <div className="s24-own" role="region" aria-label={t("qr.heading")}>
      {failed ? (
        <div className="s22-callout s22-callout-quiet" role="status">
          <i className="ri-wifi-off-line" aria-hidden="true" />
          <span>
            {t(failed.code === "NETWORK" ? "qr.offline" : "qr.stale", { time: dateTime(kept.at) })}
          </span>
          {retry}
        </div>
      ) : null}
      {data.results.length === 0 ? (
        <Section id={`${ids}-own`} title={t("qr.heading")} description={t("qr.intro")}>
          <p className="pg-empty">{t("qr.empty")}</p>
        </Section>
      ) : (
        <Loaded data={data} zone={zone} />
      )}
    </div>
  );
}

function Loaded({ data, zone }: { data: OwnResults; zone: string | null }) {
  const { t, date } = useT();
  const { title } = useNames();
  const month = useMonth();
  const ids = useId();
  const [shown, setShown] = useState(RESULTS_STEP);
  const parts = PROFILE_PARTS.flatMap((part) => (data.profile[part] ? [{ part, value: data.profile[part] }] : []));
  return (
    <>
      <Section id={`${ids}-month`} title={t("qr.heading")} description={t("qr.intro")}>
        <Statistics value={data.statistics} />
      </Section>

      <Section id={`${ids}-analysis`} title={t("qr.analysis.title")} description={t("qr.analysis.note")}>
        <Analysis value={data.analysis} zone={zone} />
      </Section>

      {parts.length ? (
        <Section id={`${ids}-profile`} title={t("qr.profile.title")} description={t("qr.profile.note")}>
          <div className="s24-profile">
            {parts.map(({ part, value }) => (
              <Figure
                key={part}
                title={t(`qr.profile.${part}` as MessageKey)}
                note={value.submitted_at ? t("qr.profile.answered", { date: date(value.submitted_at, zone) }) : undefined}
                chart={<ScaleList topics={value.topics} />}
                table={<ScaleTable topics={value.topics} />}
              />
            ))}
          </div>
        </Section>
      ) : null}

      <Section id={`${ids}-trends`} title={t("qr.trends.title")} description={t("qr.trends.note")}>
        {data.trends.length === 0 ? <p className="pg-empty">{t("qr.trends.empty")}</p> : null}
        <div className="s24-trends">
          {data.trends.map((trend) => (
            <Figure
              key={trend.instrument_id}
              title={title(trend)}
              columns={trend.topics.length}
              chart={
                <div className="s24-plots">
                  {trend.topics.map((topic) => <TrendPlot key={topic.name} topic={topic} />)}
                </div>
              }
              table={<TrendTable topics={trend.topics} />}
            />
          ))}
        </div>
      </Section>

      <Section id={`${ids}-all`} title={t("qr.results.title")} description={t("qr.results.note")}>
        {data.stopped.map((item) => (
          <p key={`${item.title}-${item.period}`} className="s22-callout s22-callout-quiet">
            <i className="ri-eye-off-line" aria-hidden="true" />
            <span>{t("qr.stopped", { title: title(item), month: month.long(item.period) })}</span>
          </p>
        ))}
        <div className="s24-results">
          {data.results.slice(0, shown).map((result, index) => (
            <details key={result.attempt_id} open={index === 0}>
              <summary>
                <i className="ri-arrow-down-s-line" aria-hidden="true" />
                <strong>{title(result)}</strong>
                <span>{t("qr.results.submitted", { date: date(result.submitted_at, zone) })}</span>
              </summary>
              <ScaleList topics={result.topics} />
            </details>
          ))}
        </div>
        {data.results.length > shown ? (
          <button type="button" className="pg-btn pg-btn-sm s24-more" onClick={() => setShown(shown + RESULTS_STEP)}>
            {t("qr.results.more")}
          </button>
        ) : null}
      </Section>
    </>
  );
}

function Statistics({ value }: { value: OwnStatistics }) {
  const { t } = useT();
  const { title, name } = useNames();
  const topicFact = (label: MessageKey, item: OwnFigure | null, changed: boolean) => (
    <div>
      <dt>{t(label)}</dt>
      {item ? (
        <dd>
          <strong>{name(item)}</strong>
          <span>{title(item)}</span>
          <span>
            {changed && item.change !== null ? <bdi dir="ltr">{changeText(item.change)}</bdi> : scoreText(item.score ?? 0)}{" "}
            <span className="pg-muted">({t("qr.scale", { min: scoreText(item.scale_min), max: scoreText(item.scale_max) })})</span>
          </span>
        </dd>
      ) : (
        <dd><span className="pg-muted">{t(changed ? "qr.stats.noneChange" : "qr.stats.noneMonth")}</span></dd>
      )}
    </div>
  );
  return (
    <>
      <dl className="s24-counts">
        <div><dt>{t("qr.stats.completed")}</dt><dd>{value.completed_this_month}</dd></div>
        <div><dt>{t("qr.stats.due")}</dt><dd>{value.due_this_month}</dd></div>
        <div><dt>{t("qr.stats.streak")}</dt><dd>{value.months_in_a_row}</dd></div>
      </dl>
      <dl className="s24-facts">
        {topicFact("qr.stats.highest", value.highest, false)}
        {topicFact("qr.stats.lowest", value.lowest, false)}
        {topicFact("qr.stats.rise", value.rise, true)}
        {topicFact("qr.stats.fall", value.fall, true)}
      </dl>
    </>
  );
}

function Analysis({ value, zone }: { value: OwnAnalysis; zone: string | null }) {
  const { t, language, date } = useT();
  const written: Language | null = value.bodies[language] ? language : value.bodies.en ? "en" : value.bodies.ar ? "ar" : null;
  const body = written ? value.bodies[written] : undefined;
  const state = ANALYSIS_STATES.includes(value.state) ? value.state : null;
  const texts: [MessageKey, string][] = body ? [["qr.analysis.working_style", body.working_style]] : [];
  const lists: [MessageKey, string[]][] = body
    ? [
        ["qr.analysis.strengths", body.strengths],
        ["qr.analysis.suits", body.suits_him],
        ["qr.analysis.growth_areas", body.growth_areas],
        ["qr.analysis.next_steps", body.next_steps],
      ]
    : [];
  return (
    <>
      {state && !(state === "none" && body) ? (
        <p className="pg-muted" role="status">{t(`qr.analysis.state.${state}` as MessageKey)}</p>
      ) : null}
      {body && written ? (
        <>
          <p className="pg-muted">
            {value.generated_at ? t("qr.analysis.written", { date: date(value.generated_at, zone) }) : null}{" "}
            {written === language ? null : t(written === "en" ? "qr.analysis.inEnglish" : "qr.analysis.inArabic")}
          </p>
          <div className="s24-analysis" lang={written} dir={written === "ar" ? "rtl" : "ltr"}>
            <p className="s24-overview">{body.overview}</p>
            {lists.map(([label, items]) =>
              items.length ? (
                <div key={label}>
                  <h3 lang={language} dir="auto">{t(label)}</h3>
                  <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
                </div>
              ) : (
                <Fragment key={label} />
              ),
            )}
            {[...texts, ["qr.analysis.changes", body.changes] as [MessageKey, string]].map(([label, text]) =>
              text ? (
                <div key={label}>
                  <h3 lang={language} dir="auto">{t(label)}</h3>
                  <p>{text}</p>
                </div>
              ) : null,
            )}
          </div>
        </>
      ) : null}
    </>
  );
}
