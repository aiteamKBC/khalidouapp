import { houseFill } from "../kit/arms";
import { useText } from "../kit/i18n";
import { CalendarDays } from "../kit/icons";
import { Crest, clock } from "../kit/kit";
import { KindLine } from "../kit/lots";
import { VersionMark } from "../kit/routines";
import { costOf, kindOf, lengthOf, lotOf, usesPoints } from "../model/auction-terms";
import { HOUR } from "../model/compare";
import { toNumber, type Draft, type FormSettings, type Rules } from "../model/task-form";
import type { HouseCard, RoutineRef } from "../model/types";
import { Envelopes, PointsRange } from "./auction-parts";

/** The auction as bidders will meet it, drawn while it is written. */
export function LotPreview({
  house,
  draft,
  settings,
  rules,
  deadline,
  negotiable,
  routine,
}: {
  house: HouseCard;
  draft: Draft;
  settings: FormSettings;
  rules: Rules;
  deadline: string | null;
  negotiable: boolean;
  routine: RoutineRef | null;
}) {
  const { t, l, lang, date } = useText();
  const hours = lengthOf(draft, settings, rules);
  // Bidders on a quantity think in points for one unit; the parts are added up.
  const each = kindOf(draft, settings) === "bulk";
  const { low, high } = costOf(draft, settings);
  const min = each && usesPoints(settings, "minimum") ? toNumber(draft.min) : low,
    max = each && usesPoints(settings, "maximum") ? toNumber(draft.max) : high;
  const waiting =
    (usesPoints(settings, "minimum") && min === null) ||
    (usesPoints(settings, "maximum") && max === null);
  return (
    <article className="lot" inert>
      <div className="lot-cloth cloth" style={{ background: houseFill(house) }}>
        <Crest house={house} size={46} rim="#fff" />
        <span dir="auto">{l(house.name)}</span>
      </div>
      <span className="countdown is-plate">
        <span className="countdown-label">{t("Closes in", "يُغلق خلال")}</span>
        <span className="num" dir={lang === "ar" ? undefined : "ltr"}>
          {hours === null ? "–" : clock(hours * HOUR, lang)}
        </span>
      </span>
      <h3 dir="auto">{draft.title.trim() || t("Your task title", "عنوان المهمة")}</h3>
      <VersionMark routine={routine} />
      <KindLine lot={lotOf(draft, settings)} />
      {waiting ? (
        <span className="range is-open">{t("Points not set yet", "لم تُحدد النقاط بعد")}</span>
      ) : (
        <PointsRange min={min} max={max} each={each} />
      )}
      {settings["auction.show_bidder_count"] !== false && <Envelopes count={0} />}
      <p className="lot-due">
        <CalendarDays size={15} />
        {deadline ? (
          <>
            {t("Due ", "التسليم ")}
            {date(deadline)}
            {negotiable && t(", negotiable", "، قابل للتفاوض")}
          </>
        ) : (
          t("No deadline", "بدون موعد تسليم")
        )}
      </p>
    </article>
  );
}
