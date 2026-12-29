import { Link } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { ChartBar, ChevronLeft, Trophy } from "../kit/icons";
import type { PageSearch } from "../model/access";
import { LanguageButton } from "./AuctionLayout";

/** The way to who leads and to how everyone does, for all houses or for one. */
export function PerformanceLinks({ house }: { house?: string }) {
  const { t } = useText();
  const search = house ? { house } : {};
  const leaderboard = t("Leaderboard", "لوحة الصدارة"),
    statistics = t("Statistics", "الإحصائيات");
  return (
    <>
      <Link
        to="/auction-houses/leaderboard"
        search={search}
        className="btn btn-plain performance-link"
        title={leaderboard}
      >
        <Trophy size={16} />
        <span>{leaderboard}</span>
      </Link>
      <Link
        to="/auction-houses/statistics"
        search={search}
        className="btn btn-plain performance-link"
        title={statistics}
      >
        <ChartBar size={16} />
        <span>{statistics}</span>
      </Link>
    </>
  );
}

/** The top line of both pages: back to where they were opened from, and to the other page for the same month and house. */
export function PerformanceTop({
  here,
  search: { period, house },
}: {
  here: "leaderboard" | "statistics";
  search: PageSearch;
}) {
  const { t } = useText();
  const same = { ...(period && { period }), ...(house && { house }) };
  const back = (
    <>
      <ChevronLeft size={18} />
      {house ? t("Board", "اللوحة") : t("Houses", "الدور")}
    </>
  );
  return (
    <>
      {house ? (
        <Link
          to="/auction-houses/$houseId"
          params={{ houseId: house }}
          className="btn btn-quiet back"
        >
          {back}
        </Link>
      ) : (
        <Link to="/auction-houses" className="btn btn-quiet back">
          {back}
        </Link>
      )}
      {here === "leaderboard" ? (
        <Link to="/auction-houses/statistics" search={same} className="btn btn-quiet">
          <ChartBar size={16} />
          {t("Statistics", "الإحصائيات")}
        </Link>
      ) : (
        <Link to="/auction-houses/leaderboard" search={same} className="btn btn-quiet">
          <Trophy size={16} />
          {t("Leaderboard", "لوحة الصدارة")}
        </Link>
      )}
      <LanguageButton />
    </>
  );
}
