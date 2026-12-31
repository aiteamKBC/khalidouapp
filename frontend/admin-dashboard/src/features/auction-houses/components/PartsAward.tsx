import { useState } from "react";
import { useText } from "../kit/i18n";
import { Button, Face } from "../kit/kit";
import { Panel, Panels, Proposed, figure } from "../kit/lots";
import {
  blocksOneMore,
  cheapestSet,
  linesFor,
  partsAward,
  partsBody,
  wholeBids,
} from "../model/award";
import { awardBody, choiceOf, sortBids } from "../model/compare";
import type { ManagedBid } from "../model/types";
import { useAuctionActions } from "../queries/tasks";
import { useAuction } from "./AuctionLayout";
import { AwardBar, overLimitQuestion, useNames } from "./AwardBar";
import { OfferWho, type LotData } from "./lot-bids";

/** Choosing a bid under each part, or one for the whole task. The two never mix: taking one side clears the other. */
export function PartsAward({ data, open }: { data: LotData; open: boolean }) {
  const { t, points } = useText();
  const { notify } = useAuction();
  const names = useNames();
  const { award, awardParts } = useAuctionActions(data.task.id);
  const [wanted, setPicks] = useState<Record<string, string>>({});
  const [wantedWhole, setWhole] = useState<string | null>(null);
  const { lot, rules, task } = data;
  const { parts } = lot;
  const standing = sortBids(data.bids).standing,
    wholes = wholeBids(standing);
  // A choice stands only while its bid can still be awarded: someone may leave the house after it was made.
  const able = (id: string | null) =>
    standing.some((bid) => bid.id === id && !choiceOf(bid, rules).refused);
  const picks = Object.fromEntries(Object.entries(wanted).filter(([, bid]) => able(bid)));
  const whole = able(wantedWhole) ? wantedWhole : null;
  const cheapest = cheapestSet(data);
  const priced = parts.length - cheapest.without.length;
  const unbid = cheapest.without.every((part) => !linesFor(standing, part.id).length);
  const { points: sum, missing, dearer, instead, needs, over } = partsAward(data, picks, whole);
  const winner = standing.find((bid) => bid.id === whole);
  const taken = Object.keys(picks).length;
  const titles = (ones: typeof parts) => ones.map((part) => part.title).join(t(", ", "، "));
  const clear = () => {
    setPicks({});
    setWhole(null);
  };
  const choose = (part: string, bid: string) => {
    setWhole(null);
    const { [part]: had, ...rest } = picks;
    setPicks(had === bid ? rest : { ...rest, [part]: bid });
  };
  const button = (
    bid: ManagedBid,
    value: number,
    on: boolean,
    act: () => void,
    lowest: boolean,
    asked: string | null,
    wish: string | null,
    others: string[],
  ) => {
    const { refused } = choiceOf(bid, rules);
    const full = refused === "limit" || (!on && blocksOneMore(bid, others, rules));
    return (
      <button
        key={bid.id}
        type="button"
        className="part-bid"
        aria-pressed={on}
        disabled={refused !== null || full}
        onClick={act}
      >
        <Face who={bid.person} size={30} />
        <span>
          <strong dir="auto">{bid.person.name}</strong>
          {lowest && <small>{t("Lowest", "الأقل")}</small>}
          {refused === "banned" ? (
            <small className="ink-warn">{t("Banned, set aside", "محظور، وُضع جانبًا")}</small>
          ) : refused === "left" ? (
            <small className="ink-warn">{t("Left the house", "لم يعد ضمن الدار")}</small>
          ) : (
            (full || bid.at_limit) && (
              <small className="ink-warn">{t("At the limit", "بلغ الحد")}</small>
            )
          )}
          <Proposed asked={asked} wish={wish} />
        </span>
        <b className="num">{figure(value)}</b>
      </button>
    );
  };
  const why =
    dearer === "parts"
      ? t(
          `Why not part by part for ${figure(instead!)}?`,
          `لماذا لم تختر الأجزاء منفصلة مقابل ${figure(instead!)}؟`,
        )
      : dearer === "whole"
        ? whole
          ? t(
              `Why not the lowest bid of ${figure(instead!)} for the whole task?`,
              `لماذا لم تختر أقل عرض للمهمة كاملة (${figure(instead!)})؟`,
            )
          : t(
              `Why not the whole task for ${figure(instead!)}?`,
              `لماذا لم تختر المهمة كاملة مقابل ${figure(instead!)}؟`,
            )
        : dearer
          ? t(
              `Why not the lowest bid for ${names(dearer.map((part) => part.title))}?`,
              `لماذا لم تختر أقل عرض في: ${titles(dearer)}؟`,
            )
          : t("Why this choice and not a lower one?", "لماذا هذا الاختيار وليس الأقل؟");
  return (
    <>
      <div className="parts-stage">
        <Panels sewn={Boolean(winner)}>
          {parts.map((part) => {
            const lines = linesFor(standing, part.id);
            const chosen = lines.find((line) => line.bid.id === picks[part.id]);
            const others = Object.entries(picks).flatMap(([id, bid]) =>
              id === part.id ? [] : [bid],
            );
            return (
              <Panel
                key={part.id}
                part={part}
                who={winner?.person ?? chosen?.bid.person}
                points={chosen?.points}
              >
                {lines.map((line) =>
                  button(
                    line.bid,
                    line.points,
                    chosen === line,
                    () => choose(part.id, line.bid.id),
                    lines.length > 1 && !line.bid.set_aside && line.points === lines[0]!.points,
                    part.deadline,
                    line.proposed,
                    others,
                  ),
                )}
                {!lines.length && (
                  <p className="part-none">
                    {t("Nobody bid on this part", "لم يتقدم أحد لهذا الجزء")}
                  </p>
                )}
              </Panel>
            );
          })}
        </Panels>
        <section
          className="whole-side raised"
          aria-label={t("Compare with the whole task", "المقارنة بالمهمة كاملة")}
        >
          <div className={`parts-sum${cheapest.without.length ? " is-short" : ""}`}>
            <span>{t("Cheapest bid on each part", "أقل عرض في كل جزء")}</span>
            <b className="num">{figure(cheapest.total)}</b>
            <small>
              {cheapest.without.length
                ? t(
                    `Covers ${priced} of ${parts.length} parts. ${unbid ? "No bid on" : "No bid you can choose on"}: ${titles(cheapest.without)}`,
                    `عدد الأجزاء المشمولة ${priced} من ${parts.length}. ${unbid ? "بلا عروض" : "بلا عروض يمكن اختيارها"}: ${titles(cheapest.without)}`,
                  )
                : t("Covers every part", "يشمل كل الأجزاء")}
            </small>
            {Object.keys(cheapest.picks).length > 0 && (
              <Button
                kind="quiet"
                onClick={() => {
                  setWhole(null);
                  setPicks(cheapest.picks);
                }}
              >
                {t("Choose these", "اختر هذه")}
              </Button>
            )}
          </div>
          <h2>{t("Whole task", "المهمة كاملة")}</h2>
          {wholes.map((bid) =>
            button(
              bid,
              bid.points,
              whole === bid.id,
              () => {
                setPicks({});
                setWhole(whole === bid.id ? null : bid.id);
              },
              wholes.length > 1 && bid.lowest,
              task.deadline,
              bid.proposed_deadline,
              [],
            ),
          )}
          <p className="hint">
            {wholes.length
              ? t("One person does every part.", "شخص واحد ينفذ كل الأجزاء.")
              : lot.whole_bids
                ? t("Nobody bid on the whole task.", "لم يتقدم أحد للمهمة كاملة.")
                : t(
                    "This auction takes bids on parts only.",
                    "يقبل هذا المزاد عروضًا على الأجزاء فقط.",
                  )}
          </p>
        </section>
      </div>
      <ul className="offers-list is-people">
        {standing.map((bid) => (
          <li key={bid.id}>
            <Face who={bid.person} size={40} />
            <OfferWho bid={bid} data={data} />
          </li>
        ))}
      </ul>
      {(winner || taken > 0) && (
        <AwardBar
          data={data}
          open={open}
          lot
          choice={wantedWhole ?? JSON.stringify(wanted)}
          needs={needs}
          onLeave={clear}
          label={
            winner
              ? t("Award the whole task", "أرسِ المهمة كاملة")
              : taken === 1
                ? t("Award this part", "أرسِ هذا الجزء")
                : t(`Award these ${taken} parts`, "أرسِ الأجزاء المختارة")
          }
          head={
            winner
              ? t(
                  `${winner.person.name}, everything for ${points(sum)}`,
                  `${winner.person.name}، كل الأجزاء مقابل ${points(sum)}`,
                )
              : t(
                  `${taken} of ${parts.length} parts for ${points(sum)}`,
                  `${taken} من ${parts.length} أجزاء مقابل ${points(sum)}`,
                )
          }
          sub={
            winner || !missing.length
              ? t("Nothing is left open.", "لا يبقى أي جزء مفتوح.")
              : t(
                  `Still open: ${titles(missing)}. You decide about ${missing.length === 1 ? "it" : "them"} next.`,
                  `ما زال مفتوحًا: ${titles(missing)}. تقرر بشأن ذلك في الخطوة التالية.`,
                )
          }
          why={{
            choice: why,
            limit: (found) =>
              overLimitQuestion(
                t,
                names,
                over.length ? over.map((bid) => bid.person.name) : found,
                rules.max_open_tasks,
              ),
          }}
          onAward={async (asked, reasons) => {
            if (whole) await award.mutateAsync(awardBody(whole, asked, reasons));
            else await awardParts.mutateAsync(partsBody(picks, asked, reasons));
            notify({
              title: t("Awarded", "تمت الترسية"),
              house: data.house,
              body: winner
                ? t(
                    `${winner.person.name} now holds “${task.title}” for ${points(sum)}.`,
                    `أُسندت «${task.title}» إلى ${winner.person.name} مقابل ${points(sum)}.`,
                  )
                : t("Everyone who bid has been told.", "أُبلغ جميع المتقدمين بالنتيجة."),
            });
          }}
        />
      )}
    </>
  );
}
