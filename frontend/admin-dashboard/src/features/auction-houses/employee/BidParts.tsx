import type { ReactNode } from "react";
import { useText } from "../kit/i18n";
import { Choice } from "../kit/kit";
import { Dial, Panel, Panels } from "../kit/lots";
import {
  asksDate,
  asksDeadline,
  bidTotal,
  chosenParts,
  middlePoints,
  pointsRange,
  pricedBy,
  rangeOf,
  readPoints,
  type PartPrice,
} from "../model/auctions";
import type { OpenPart } from "../model/types";
import { DateStep, Finish, ReasonField, type Writing } from "./BidFields";

/** Parts: the panels are the buttons, and each chosen one gets its own points and date. Or one total for everything. */
export function BidParts({
  writing,
  above,
  note,
}: {
  writing: Writing;
  above: ReactNode;
  note: string | undefined;
}) {
  const { t, count } = useText();
  const { me } = writing.lot;
  const { lot, draft, set, problem, leave } = writing;
  const step = lot.form.points_step;
  const whole = pricedBy(draft, lot) === "points";
  const chosen = chosenParts(draft, lot).length;
  const all = pointsRange(lot);
  const change = (part: OpenPart, price: Partial<PartPrice>) =>
    set({ parts: { ...draft.parts, [part.id]: { ...draft.parts[part.id]!, ...price } } });
  const toggle = (part: OpenPart) => {
    const { [part.id]: had, ...rest } = draft.parts;
    set({
      parts: had
        ? rest
        : { ...rest, [part.id]: { points: middlePoints(part, step), deadline: "" } },
    });
  };
  const panel = (part: OpenPart) => {
    const price = whole ? undefined : draft.parts[part.id];
    const range = rangeOf(part, step);
    return (
      <Panel
        key={part.id}
        part={part}
        who={whole || price ? me : null}
        points={price?.points}
        pick={whole ? undefined : { on: Boolean(price), toggle: () => toggle(part) }}
      >
        {(price || part.description) && (
          <>
            {price && (
              <div data-field={`part:${part.id}`} onBlur={() => leave(`part:${part.id}`)}>
                <Dial
                  small
                  label={t("Your points", "نقاطك")}
                  name={part.title}
                  value={price.points}
                  onChange={(points) => change(part, { points })}
                  min={range.low}
                  max={range.high}
                  step={step}
                  error={problem(`part:${part.id}`)}
                />
              </div>
            )}
            {price && asksDate(lot, part.deadline) && (
              <DateStep
                field={`date:${part.id}`}
                name={part.title}
                asked={part.deadline}
                value={price.deadline}
                writing={writing}
                onChange={(deadline) => change(part, { deadline })}
              />
            )}
            {part.description && (
              <details className="part-about">
                <summary>
                  {t("What it includes", "ما يشمله الجزء")}
                  <span className="sr">{`: ${part.title}`}</span>
                </summary>
                <p className="task-text" dir="auto">
                  {part.description}
                </p>
              </details>
            )}
          </>
        )}
      </Panel>
    );
  };
  return (
    <>
      {(above || lot.form.whole_bids) && (
        <div className="kind-top">
          {above}
          {lot.form.whole_bids && (
            <Choice
              label={t("Bid on", "التقديم على")}
              value={whole ? "whole" : "parts"}
              onChange={(mode) => set({ whole: mode === "whole" })}
              options={[
                { value: "parts", label: t("Parts I choose", "أجزاء أختارها") },
                { value: "whole", label: t("The whole task", "المهمة كاملة") },
              ]}
            />
          )}
        </div>
      )}
      <div data-field="parts">
        <Panels sewn={whole}>{lot.parts.map(panel)}</Panels>
      </div>
      {whole && (
        <div className="whole-price">
          <div data-field="points" onBlur={() => leave("points")}>
            <Dial
              slide={lot.min_points !== null}
              label={t("One total for everything", "إجمالي واحد لكل الأجزاء")}
              value={readPoints(draft.points)}
              onChange={(points) => set({ points: points === null ? "" : String(points) })}
              min={all.low}
              max={all.high}
              step={step}
              error={problem("points")}
            />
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
        </div>
      )}
      <ReasonField writing={writing} />
      <Finish
        total={bidTotal(draft, lot)}
        note={note}
        what={
          whole
            ? t("points, only if you win every part", "نقطة، بشرط الفوز بكل الأجزاء")
            : chosen === 0
              ? t("points. Press the parts you want.", "نقطة. يبدأ العرض باختيار الأجزاء.")
              : chosen === 1
                ? t("points if you win it", "نقطة عند الفوز بهذا الجزء")
                : t(
                    `points if you win all ${chosen}`,
                    `نقطة عند الفوز بما اخترته كله: ${count(chosen, ["", ""], ["جزء واحد", "جزءان", "أجزاء", "جزءًا"])}`,
                  )
        }
      />
      <p className="hint">
        {whole
          ? t(
              "The manager gives you every part or none.",
              "يمنحك المدير كل الأجزاء أو لا شيء منها.",
            )
          : t(
              "Each part is decided separately. You may win some and not others.",
              "يُحسم كل جزء على حدة، وقد تفوز ببعضها دون غيرها.",
            )}
      </p>
    </>
  );
}
