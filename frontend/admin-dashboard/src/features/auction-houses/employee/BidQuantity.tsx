import { useText } from "../kit/i18n";
import { Switch } from "../kit/kit";
import { Dial, Roll, useUnits } from "../kit/lots";
import { asksDeadline, bidTotal, pointsRange, unitsRange } from "../model/auctions";
import { DateStep, Finish, ReasonField, type Writing } from "./BidFields";

/** A quantity: how many, and the points for each one. The roll shows only the bidder's own length. */
export function BidQuantity({ writing, note }: { writing: Writing; note: string | undefined }) {
  const { t, l } = useText();
  const say = useUnits();
  const { me } = writing.lot;
  const { lot, draft, set, problem, leave } = writing;
  const { unit } = lot,
    all = lot.units ?? 0;
  const many = unitsRange(lot),
    price = pointsRange(lot);
  const units = draft.units ?? 0;
  return (
    <>
      <Roll
        total={all}
        unit={unit}
        cuts={units > 0 ? [{ who: me, units: Math.min(all, units) }] : []}
        low
        mine
      />
      <div className="dials">
        <div data-field="units" onBlur={() => leave("units")}>
          <Dial
            slide
            label={unit ? t(`How many ${l(unit)}`, `العدد (${l(unit)})`) : t("How many", "العدد")}
            value={draft.units}
            onChange={(value) => set({ units: value })}
            min={many.low}
            max={many.high}
            error={problem("units")}
          />
        </div>
        <div data-field="unit_points" onBlur={() => leave("unit_points")}>
          <Dial
            slide={lot.min_points !== null}
            label={t("Points for each one", "النقاط لكل وحدة")}
            value={draft.unit_points}
            onChange={(value) => set({ unit_points: value })}
            min={price.low}
            max={price.high}
            step={price.step}
            error={problem("unit_points")}
          />
        </div>
      </div>
      {asksDeadline(lot) && (
        <DateStep
          field="deadline"
          name={lot.title}
          asked={lot.deadline}
          value={draft.deadline}
          writing={writing}
          onChange={(deadline) => set({ deadline })}
        />
      )}
      <ReasonField writing={writing} />
      <Finish
        total={bidTotal(draft, lot)}
        what={
          unit
            ? t(`points for ${say(units, unit)}`, `نقطة مقابل ${say(units, unit)}`)
            : t(`points for all ${units}`, `نقطة مقابل العدد كله (${units})`)
        }
        note={note}
      />
      {lot.form.ask_fewer && (
        <Switch
          on={draft.take_fewer}
          onChange={(take_fewer) => set({ take_fewer })}
          label={t(
            "If fewer are left, I'll take what remains at the same points each",
            "إن بقي عدد أقل، آخذ المتبقي بالنقاط نفسها لكل وحدة",
          )}
        />
      )}
    </>
  );
}
