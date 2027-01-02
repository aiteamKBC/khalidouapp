import { ManagerBrief } from "./ManagerBrief";
import { useState, type CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { HouseEmblem } from "./crests/HouseEmblem";
import { houseIdentity } from "../model/house-identity";
import { houseFill } from "../kit/arms";
import { Count, Hero, HeroStats } from "../kit/hero";
import { useText } from "../kit/i18n";
import { Mail, Plus, Settings2 } from "../kit/icons";
import { Choice, Crest, Empty, Face, Skeleton } from "../kit/kit";
import {
  MEANINGS,
  houseFigures,
  managedBy,
  scopeHelps,
  summaryFigures,
  type FigureId,
  type SummaryId,
} from "../model/house-list";
import type { HouseCard as House, Meaning, Name } from "../model/types";
import { useHouses } from "../queries/houses";
import { Clock } from "./auction-parts";
import { FailedWith, LanguageButton, useAuction } from "./AuctionLayout";
import { RequestsLink } from "./RequestsPage";
import { ReviewsLink } from "./ReviewsPage";
import { PerformanceLinks } from "./performance-links";
import { useTeamsLine } from "./teams-line";

const SUMMARY: Record<SummaryId, Name> = {
  auctions: { en: "Open auctions", ar: "مزادات مفتوحة" },
  closing: { en: "Closing soon", ar: "تُغلق قريبًا" },
  decisions: { en: "Waiting for a choice", ar: "بانتظار الاختيار" },
  underway: { en: "Tasks underway", ar: "مهام جارية" },
  review: { en: "Waiting for review", ar: "بانتظار المراجعة" },
  points: { en: "Points this month", ar: "نقاط هذا الشهر" },
};
const FIGURE: Record<FigureId, Name> = {
  auctions: { en: "open", ar: "مفتوح" },
  waiting: { en: "not started", ar: "لم تبدأ" },
  underway: { en: "underway", ar: "جارٍ" },
  review: { en: "in review", ar: "للمراجعة" },
};
const MEANING: Record<Meaning, Name> = {
  auction: { en: "open for bids", ar: "مفتوحة للعروض" },
  held: { en: "not started", ar: "لم تبدأ" },
  working: { en: "being worked on", ar: "قيد العمل" },
  submitted: { en: "handed in", ar: "سُلّمت" },
  review: { en: "with an acceptor", ar: "لدى المراجع" },
  done: { en: "accepted", ar: "مقبولة" },
};

/** The hall: one rich card per house, hung from its rail. */
export function HouseList() {
  const { t, l } = useText();
  const { status } = useAuction();
  const houses = useHouses();
  const [scope, setScope] = useState<"all" | "mine">("all");
  const all = houses.data?.houses ?? [];
  const canSplit = scopeHelps(all, status.account_id);
  const list =
    canSplit && scope === "mine" ? all.filter((house) => managedBy(house, status.account_id)) : all;
  const newHouse = (
    <Link to="/auction-houses/settings" search={{ new: true }} className="btn btn-solid">
      <Plus size={16} />
      {t("New house", "دار جديدة")}
    </Link>
  );
  return (
    <div className="page" aria-busy={houses.isPending}>
      <Hero
        art="gavel"
        title={t("Auction houses", "دور المزادات")}
        sub={t(
          "Each crest carries the colours of the teams inside the house.",
          "يحمل شعار كل دار ألوان الفرق المشاركة فيها.",
        )}
      >
        {houses.data
          ? all.length > 0 && (
              <HeroStats
                items={summaryFigures(houses.data).map(({ id, ...figure }) => ({
                  label: l(SUMMARY[id]),
                  ...figure,
                }))}
              />
            )
          : houses.isPending && (
              <div className="hero-wait" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span key={i}>
                    <Skeleton style={{ width: 72, height: 46 }} />
                    <Skeleton style={{ width: 104 }} />
                  </span>
                ))}
              </div>
            )}
        <div className="row">
          {canSplit && (
            <Choice
              label={t("Houses to show", "الدور المعروضة")}
              value={scope}
              onChange={setScope}
              options={[
                { value: "all", label: t("All houses", "كل الدور") },
                { value: "mine", label: t("I manage", "التي أديرها") },
              ]}
            />
          )}
          {status.is_admin && all.length > 0 && newHouse}
          <RequestsLink />
          <ReviewsLink />
          <PerformanceLinks />
          <Link to="/auction-houses/settings" className="btn btn-plain">
            <Settings2 size={16} />
            {t("Settings", "الإعدادات")}
          </Link>
          <LanguageButton />
        </div>
      </Hero>
      {all.length > 0 && (
        <ManagerBrief visible={scope === "mine" && canSplit ? list.map((h) => h.id) : undefined} />
      )}
      {houses.data ? (
        list.length ? (
          <ul className="hall">
            {list.map((house, i) => (
              <HouseCard key={house.id} house={house} i={i} onEnded={() => void houses.refetch()} />
            ))}
          </ul>
        ) : (
          <Empty
            art="banners"
            title={t("No house has been opened yet", "لم تُفتح أي دار بعد")}
            action={status.is_admin ? newHouse : undefined}
          >
            {status.is_admin
              ? t(
                  "A house is where teams receive tasks for points. Choose its teams and managers to open the first one.",
                  "الدار هي المكان الذي تستلم فيه الفرق المهام مقابل نقاط. اختر فرقها ومديريها لافتتاح أول دار.",
                )
              : t(
                  "A house appears here when an admin names you as its manager.",
                  "تظهر الدار هنا عندما يعيّنك أحد المسؤولين مديرًا لها.",
                )}
          </Empty>
        )
      ) : houses.isPending ? (
        <>
          <p className="sr" role="status">
            {t("Loading the houses", "جارٍ تحميل الدور")}
          </p>
          <ul className="hall" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <HouseWaiting key={i} />
            ))}
          </ul>
        </>
      ) : (
        <FailedWith error={houses.error} onRetry={() => void houses.refetch()} />
      )}
    </div>
  );
}

function HouseCard({ house, i, onEnded }: { house: House; i: number; onEnded: () => void }) {
  const { t, l, count } = useText();
  const teams = useTeamsLine(house);
  const identity = houseIdentity(house);
  const shown = MEANINGS.filter((meaning) => house.counts[meaning] > 0);
  const total = shown.reduce((sum, meaning) => sum + house.counts[meaning], 0);
  return (
    <li style={{ "--i": i } as CSSProperties}>
      <Link to="/auction-houses/$houseId" params={{ houseId: house.id }} className="house-card">
        <span className="rail" aria-hidden="true" />
        <span className="banner-cloth cloth" style={{ background: houseFill(house) }}>
          {identity ? (
            <HouseEmblem identity={identity} arms={house.teams[0]?.arms} />
          ) : (
            <Crest house={house} size={86} rim="#fff" />
          )}
          <strong className="banner-name" dir="auto" title={l(house.name)}>
            {l(house.name)}
          </strong>
          <span className="banner-teams" title={teams}>
            {teams}
          </span>
        </span>
        {house.next_close && (
          <span className="house-clock">
            <Clock
              to={Date.parse(house.next_close)}
              soonHours={house.closing_soon_hours}
              onEnd={onEnded}
            />
          </span>
        )}
        {house.waiting_decisions > 0 && (
          <span className="house-decide">
            <Mail size={16} />
            {count(
              house.waiting_decisions,
              ["auction waits for your choice", "auctions wait for your choice"],
              [
                "مزاد واحد ينتظر اختيارك",
                "مزادان ينتظران اختيارك",
                "مزادات تنتظر اختيارك",
                "مزادًا ينتظر اختيارك",
              ],
            )}
          </span>
        )}
        <span className="house-figures">
          {houseFigures(house).map(({ id, value }) => (
            <span key={id}>
              <b>
                <Count value={value} />
              </b>
              {l(FIGURE[id])}
            </span>
          ))}
        </span>
        {total ? (
          <span
            className="house-flow"
            role="img"
            aria-label={`${count(total, ["task", "tasks"], ["مهمة واحدة", "مهمتان", "مهام", "مهمة"])}: ${shown.map((meaning) => `${house.counts[meaning]} ${l(MEANING[meaning])}`).join(t(", ", "، "))}`}
          >
            {shown.map((meaning) => (
              <i key={meaning} data-meaning={meaning} style={{ flexGrow: house.counts[meaning] }} />
            ))}
          </span>
        ) : (
          <span className="house-flow is-bare">{t("No tasks yet", "لا توجد مهام بعد")}</span>
        )}
        <span className="house-people">
          {house.managers.length > 0 && (
            <span className="faces">
              {house.managers.slice(0, 4).map((person) => (
                <Face key={person.id} who={person} size={30} />
              ))}
            </span>
          )}
          <span>
            <small>
              {house.managers.length === 1 ? t("Manager", "المدير") : t("Managers", "المديرون")}
            </small>
            <span className="house-managers" dir="auto">
              {house.managers.map((person) => person.name).join(t(", ", "، ")) ||
                t("Nobody yet", "لا أحد بعد")}
            </span>
          </span>
        </span>
      </Link>
    </li>
  );
}

const HouseWaiting = () => (
  <li>
    <div className="house-card is-waiting">
      <span className="rail" />
      <span className="banner-cloth cloth" />
      <span className="house-figures">
        {[0, 1, 2].map((i) => (
          <span key={i}>
            <Skeleton style={{ width: 34, height: 34 }} />
            <Skeleton style={{ width: 62, marginTop: 8 }} />
          </span>
        ))}
      </span>
      <Skeleton style={{ height: 10, marginInline: "var(--s5)" }} />
      <span className="house-people">
        <Skeleton style={{ width: 150, height: 30 }} />
      </span>
    </div>
  </li>
);
