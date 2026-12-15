import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import { adminAreaProps, pickAdminStrings, useAdminLanguage } from "../../i18n/admin";
import { overviewAr } from "../../i18n/admin-overview-ar";
import { overviewEn, type OverviewStrings } from "../../i18n/admin-overview-en";
import { canSeeMarking, has } from "../../model/admin-access";
import { candidatesSectionVisible } from "../../model/candidate-view";
import { PHASE_TEXT, participationText } from "../../model/admin-survey";
import {
  WIDE_PERIOD_DAYS,
  defaultPeriod,
  hasActiveFilters,
  hasAnyResults,
  periodPhrase,
  resolveFilters,
  type OverviewSearch,
} from "../../model/overview";
import { useAssessmentAccess } from "../../queries/access";
import { errorMessage, errorStatus } from "../../queries/admin-common";
import { useOverviewStats } from "../../queries/admin-overview";
import { useSurveyWindows } from "../../queries/admin-survey";
import { AssessmentsPage } from "./AdminParts";
import { formatDay } from "./admin-ui";
import { ChartsSection } from "./overview/ChartsSection";
import { NeedsAction } from "./overview/NeedsAction";
import { OverviewFilterBar } from "./overview/OverviewFilterBar";
import { OverviewTiles } from "./overview/OverviewTiles";
import { RecentResults } from "./overview/RecentResults";
import "./overview/overview.css";

/** Spec 013 survey status, unchanged by spec 019 (English, as before). */
function SurveyCard() {
  const access = useAssessmentAccess().data;
  const canManage = has(access, "assessments.schedule.manage");
  const windows = useSurveyWindows(canManage);
  const current =
    windows.data?.find((window) => window.status === "open") ??
    windows.data?.find((window) => window.status === "scheduled");
  if (!canManage) return null;
  return (
    <Card className="p-5" {...adminAreaProps("en")}>
      <h2 className="text-sm font-semibold">Staff survey</h2>
      {windows.isPending ? (
        <p className="mt-2 text-sm text-muted-foreground">Loading survey windows…</p>
      ) : windows.isError ? (
        <p className="mt-2 text-sm text-destructive">
          Couldn't load survey windows.{" "}
          <button type="button" className="underline" onClick={() => void windows.refetch()}>
            Try again
          </button>
        </p>
      ) : current ? (
        <div className="mt-2 text-sm">
          <p>
            <b>{PHASE_TEXT[current.status]}</b>: {formatDay(current.opens_at)} to{" "}
            {formatDay(current.closes_at)}
          </p>
          <p className="mt-1 text-muted-foreground">
            {participationText(current.participation_count, current.eligible_count)},{" "}
            {current.response_count} {current.response_count === 1 ? "response" : "responses"}.
          </p>
          <Link to="/assessments/schedule" className="mt-2 inline-block text-sm underline">
            Open the schedule
          </Link>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          No survey window is scheduled. The survey opens on the 10th for 7 days once it is switched
          on in the schedule.
        </p>
      )}
    </Card>
  );
}

/** Skeleton in the real layout: tile band, needs card, four chart cards, recent table. */
function OverviewSkeleton({ t }: { t: OverviewStrings }) {
  return (
    <div className="asm-ov-body" role="status" aria-label={t.page.updating}>
      <div className="asm-ov-skel asm-ov-skel-band" />
      <div className="asm-ov-work">
        <div className="asm-ov-skel" style={{ height: 196 }} />
      </div>
      <div className="asm-ov-charts">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="asm-ov-skel" style={{ height: 330 }} />
        ))}
      </div>
      <div className="asm-ov-skel" style={{ height: 280 }} />
    </div>
  );
}

function OverviewError({
  t,
  error,
  retry,
}: {
  t: OverviewStrings;
  error: unknown;
  retry: () => void;
}) {
  return (
    <div role="alert" className="asm-ov-error">
      <p className="font-medium">{t.error.title}</p>
      <p className="mt-1 text-muted-foreground">
        {errorStatus(error) === 403 ? t.error.forbidden : errorMessage(error, t.error.fallback)}
      </p>
      <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t.error.retry}
      </Button>
    </div>
  );
}

/**
 * Spec 019 Overview: filters in the URL, one statistics read, headline tiles,
 * work that needs this admin, four lazy charts and the latest results.
 */
export function OverviewPage({
  search = {},
  onSearch,
}: {
  search?: OverviewSearch;
  onSearch?: (next: OverviewSearch) => void;
}) {
  const { language } = useAdminLanguage();
  const t = pickAdminStrings<OverviewStrings>(language, overviewEn, overviewAr);
  const access = useAssessmentAccess().data;
  const isHr = Boolean(access?.is_hr);
  const canSeeCandidates = candidatesSectionVisible(access);
  const filters = resolveFilters(search, {
    canSeeCandidates,
    leaderTeamIds: isHr ? null : (access?.leader_team_ids ?? []),
  });
  const stats = useOverviewStats(filters);
  const period = periodPhrase(t, filters);
  const setSearch = (next: OverviewSearch) => onSearch?.(next);
  const widen = () => {
    const wide = defaultPeriod(new Date(), WIDE_PERIOD_DAYS);
    setSearch({ ...search, from: wide.from, to: wide.to });
  };

  return (
    <AssessmentsPage
      translated
      title={t.page.title}
      description={isHr ? t.page.descriptionHr : t.page.descriptionLeader}
    >
      <div className="asm-ov">
        <OverviewFilterBar
          t={t}
          search={search}
          filters={filters}
          canSeeCandidates={canSeeCandidates}
          updating={stats.isFetching && stats.isPlaceholderData}
          onChange={setSearch}
        />

        {stats.isPending ? (
          <OverviewSkeleton t={t} />
        ) : stats.isError && stats.data === undefined ? (
          <OverviewError t={t} error={stats.error} retry={() => void stats.refetch()} />
        ) : stats.data ? (
          <div
            className="asm-ov-body"
            aria-busy={stats.isFetching || undefined}
            data-stale={stats.isPlaceholderData || undefined}
          >
            {stats.isError ? (
              <p role="alert" className="asm-ov-stale">
                {t.page.staleNote}{" "}
                <button type="button" className="underline" onClick={() => void stats.refetch()}>
                  {t.error.retry}
                </button>
              </p>
            ) : null}
            <OverviewTiles
              t={t}
              stats={stats.data}
              filters={filters}
              canOpenMarking={canSeeMarking(access)}
            />
            <div className="asm-ov-work">
              <NeedsAction t={t} needs={stats.data.needs_action} />
              <SurveyCard />
            </div>
            {hasAnyResults(stats.data) ? (
              <>
                <ChartsSection t={t} stats={stats.data} period={period} />
                <RecentResults t={t} rows={stats.data.recent} />
              </>
            ) : (
              <section className="asm-ov-empty" aria-labelledby="asm-ov-empty-title">
                <h2 id="asm-ov-empty-title">{t.empty.title}</h2>
                <p>{t.empty.body}</p>
                <div className="asm-ov-empty-actions">
                  <Button onClick={widen}>{t.empty.widen}</Button>
                  {hasActiveFilters(search) ? (
                    <Button variant="outline" onClick={() => setSearch({})}>
                      {t.empty.reset}
                    </Button>
                  ) : null}
                </div>
              </section>
            )}
          </div>
        ) : null}
      </div>
    </AssessmentsPage>
  );
}
