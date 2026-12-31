import type { CSSProperties } from "react";
import { SHARE_STATES, drawn, exact, ownerKeeps } from "../model/helper-shares";
import type { MaybeHidden, Person, Shares, ShareState, ShareTerms } from "../model/types";
import { paint } from "./arms";
import { useText } from "./i18n";
import { ArrowRight, Check } from "./icons";
import { Face } from "./kit";
import "./shares.css";

type Hung = {
  person: Person;
  percent: number;
  points: MaybeHidden;
  state: ShareState;
  change: ShareTerms<MaybeHidden> | null;
  owner?: boolean;
};

/** One task's points, hung from one rail. A share in force stays drawn at its own width while a change to it
 *  waits; the change is a slip on it. A helper who may not see the others gets only their own pennon. */
export function Pennons({
  shares,
  me,
  low,
}: {
  shares: Shares<MaybeHidden>;
  me?: string;
  low?: boolean;
}) {
  const { t, l, points } = useText();
  // Hidden from a manager who may still bid on related work: the parts stay, the amounts are named as hidden.
  const worthOf = (n: MaybeHidden) => (n === null ? t("Points hidden", "النقاط مخفية") : points(n));
  const kept = ownerKeeps(shares);
  const all: Hung[] = [
    ...(shares.owner
      ? [
          {
            person: shares.owner.person,
            ...kept,
            state: "accepted" as const,
            change: null,
            owner: true,
          },
        ]
      : []),
    ...shares.helpers.map((line) => {
      const { percent, points: worth, state } = drawn(line);
      return {
        person: line.person,
        percent,
        points: worth,
        state: line.now ? ("accepted" as const) : state,
        change: line.now && line.offer,
      };
    }),
  ];
  const words = (one: Hung) =>
    [
      `${one.person.name}: ${one.percent}%${t(", ", "، ")}${worthOf(one.points)}`,
      ...(one.owner ? [] : [l(SHARE_STATES[one.state].name)]),
      ...(one.change
        ? [
            t(
              `change to ${one.change.percent}%, ${one.change.points === null ? "points hidden" : `${exact(one.change.points)} points`}: ${SHARE_STATES[one.change.state].name.en}`,
              `تغيير إلى ${one.change.percent}%، ${one.change.points === null ? "النقاط مخفية" : `${exact(one.change.points)} نقطة`}: ${SHARE_STATES[one.change.state].name.ar}`,
            ),
          ]
        : []),
    ].join(t(", ", "، "));
  const rest = shares.owner ? 0 : 100 - all.reduce((sum, one) => sum + one.percent, 0);
  return (
    <div
      className={`pennons${low ? " is-low" : ""}`}
      role="img"
      aria-label={all.map(words).join(t("; ", "؛ "))}
    >
      {all.map((one) => (
        <div
          key={one.person.id}
          className="pennon"
          data-state={one.state}
          data-me={one.person.id === me || undefined}
          style={{ flexGrow: one.percent }}
        >
          <div
            className="pennon-cloth cloth"
            style={
              {
                "--p": one.person.arms ? paint(one.person.arms) : "var(--house-navy)",
              } as CSSProperties
            }
          >
            <Face who={one.person} size={low ? 26 : 34} />
            <strong className="num">{one.percent}%</strong>
            <span>{one.state === "declined" ? t("Declined", "مرفوضة") : worthOf(one.points)}</span>
          </div>
          {one.owner && shares.owner?.job && <small dir="auto">{shares.owner.job}</small>}
          {one.change ? (
            <span className="pennon-change num" data-state={one.change.state}>
              <ArrowRight size={13} className="flip" />
              {one.change.percent}%
            </span>
          ) : (
            !one.owner &&
            one.state === "accepted" && (
              <span className="pennon-seal">
                <Check size={15} />
              </span>
            )
          )}
        </div>
      ))}
      {rest > 0 && <div className="pennon is-rest" style={{ flexGrow: rest }} />}
    </div>
  );
}

/** One person's part as figures: 30% and exactly what that is. */
export function ShareFigure({ percent, points: worth }: { percent: number; points: number }) {
  const { points } = useText();
  return (
    <p className="share-figure">
      <b className="num">{percent}%</b>
      <small>{points(worth)}</small>
    </p>
  );
}
