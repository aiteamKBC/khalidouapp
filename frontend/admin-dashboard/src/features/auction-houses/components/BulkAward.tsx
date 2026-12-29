import { useState } from "react";
import { useText } from "../kit/i18n";
import { Check } from "../kit/icons";
import { Button, Face } from "../kit/kit";
import { Roll, figure, useUnits } from "../kit/lots";
import { unitsAward, unitsBody, wouldGet } from "../model/award";
import { choiceOf, sortBids } from "../model/compare";
import { worth } from "../model/lots";
import { useAuctionActions } from "../queries/tasks";
import { useAuction } from "./AuctionLayout";
import { AwardBar, overLimitQuestion, useNames } from "./AwardBar";
import { OfferWho, Priced, Stuck, type LotData } from "./lot-bids";

/** Accepting bids on a quantity. Each one is measured off the roll in the order it was accepted. */
export function BulkAward({ data, open }: { data: LotData; open: boolean }) {
  const { t, points } = useText();
  const { notify } = useAuction();
  const units = useUnits(),
    names = useNames();
  const { awardUnits } = useAuctionActions(data.task.id);
  const [order, setOrder] = useState<string[]>([]);
  const { lot, rules } = data;
  const { cuts, left, points: sum, skipped, over, needs } = unitsAward(data, order);
  const accepted = cuts.map((one) => one.bid.id),
    taken = (lot.units ?? 0) - left;
  return (
    <>
      <div className="roll-stage raised">
        <Roll
          total={lot.units ?? 0}
          unit={lot.unit}
          cuts={cuts.map(({ bid, units: got }) => ({ who: bid.person, units: got }))}
        />
      </div>
      <ul className="offers-list">
        {sortBids(data.bids).standing.map((bid) => {
          const got = cuts.find((one) => one.bid.id === bid.id)?.units;
          const on = got !== undefined;
          const { refused } = choiceOf(bid, rules);
          const asks = bid.units ?? 0,
            gets = got ?? wouldGet(bid, left, lot.rules.award_fewer);
          return (
            <li key={bid.id} className={on ? "is-on" : ""}>
              <Face who={bid.person} size={44} />
              <OfferWho bid={bid} data={data} dated />
              <Priced bid={bid} units={worth(on ? gets : asks, bid.unit_points ?? 0)} lot={lot} />
              <div className="offers-do">
                {refused === "banned" ? (
                  <Stuck>
                    {t(
                      "Banned from bidding, so this bid is set aside until the ban is lifted",
                      "محظور من التقديم، والعرض موضوع جانبًا حتى رفع الحظر",
                    )}
                  </Stuck>
                ) : refused === "left" ? (
                  <Stuck>{t("No longer takes part in this house", "لم يعد ضمن هذه الدار")}</Stuck>
                ) : refused ? (
                  <Stuck>
                    {t("At the house limit of open tasks", "بلغ عدد المهام المفتوحة حد الدار")}
                  </Stuck>
                ) : !on && gets === 0 ? (
                  <Stuck>
                    {left === 0
                      ? t("Nothing left", "لم يبقَ شيء")
                      : t(
                          `Wants all ${figure(asks)}, only ${figure(left)} left`,
                          `المطلوب ${figure(asks)} كاملة والمتبقي ${figure(left)}`,
                        )}
                  </Stuck>
                ) : (
                  <Button
                    kind={on ? "solid" : "plain"}
                    aria-pressed={on}
                    aria-label={`${bid.person.name}: ${on ? t(`accepted ${figure(gets)}`, `مقبول ${figure(gets)}`) : t(`accept ${figure(gets)} of ${figure(asks)}`, `اقبل ${figure(gets)} من ${figure(asks)}`)}`}
                    icon={on ? <Check size={16} /> : undefined}
                    onClick={() =>
                      setOrder(on ? accepted.filter((id) => id !== bid.id) : [...accepted, bid.id])
                    }
                  >
                    {on
                      ? t(`Accepted: ${figure(gets)}`, `مقبول: ${figure(gets)}`)
                      : gets < asks
                        ? t(
                            `Accept ${figure(gets)} of ${figure(asks)}`,
                            `اقبل ${figure(gets)} من ${figure(asks)}`,
                          )
                        : t(`Accept ${figure(gets)}`, `اقبل ${figure(gets)}`)}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {cuts.length > 0 && (
        <AwardBar
          data={data}
          open={open}
          lot
          choice={order.join()}
          needs={needs}
          onLeave={() => setOrder([])}
          label={
            cuts.length === 1
              ? t("Award this bid", "أرسِ هذا العرض")
              : t(`Award these ${cuts.length} bids`, "أرسِ العروض المقبولة")
          }
          head={t(
            `${units(taken, lot.unit)} for ${points(sum)}`,
            `${units(taken, lot.unit)} مقابل ${points(sum)}`,
          )}
          sub={
            left
              ? t(
                  `${figure(left)} left. You decide about them next.`,
                  `يتبقى ${figure(left)}، وتقرر بشأنها في الخطوة التالية.`,
                )
              : t("Everything is taken.", "اكتمل توزيع كل الوحدات.")
          }
          why={{
            choice: skipped.length
              ? t(
                  `Why skip the cheaper bid of ${names(skipped.map((bid) => bid.person.name))}?`,
                  `لماذا تجاوزت العرض الأقل من ${names(skipped.map((bid) => bid.person.name))}؟`,
                )
              : t("Why these bids and not lower ones?", "لماذا هذه العروض وليست عروضًا أقل؟"),
            limit: (found) =>
              overLimitQuestion(
                t,
                names,
                over.length ? over.map((bid) => bid.person.name) : found,
                rules.max_open_tasks,
              ),
          }}
          onAward={async (asked, reasons) => {
            await awardUnits.mutateAsync(unitsBody(cuts, asked, reasons));
            notify({
              title: t("Awarded", "تمت الترسية"),
              house: data.house,
              body: t(
                `${names(cuts.map((one) => one.bid.person.name))} won ${units(taken, lot.unit)}. Everyone who bid has been told.`,
                `رست ${units(taken, lot.unit)} على ${names(cuts.map((one) => one.bid.person.name))}، وأُبلغ جميع المتقدمين.`,
              ),
            });
          }}
        />
      )}
    </>
  );
}
