import type { CSSProperties, ReactNode } from "react";
import { cracksFor, strikesOf } from "../model/seal";
import type { Strike } from "../model/types";
import { useText } from "./i18n";
import "./strikes.css";

const CRACKS = [
  "M32 32 L26 21 L29 13 L24 5",
  "M32 32 L45 36 L49 45 L58 48",
  "M32 32 L22 41 L20 50 L12 55",
  "M32 32 L43 23 L46 15 L53 11",
  "M32 32 L21 30 L14 34 L5 30",
  "M32 32 L35 42 L32 50 L37 60",
  "M32 32 L42 30 L49 33 L60 28",
  "M32 32 L34 21 L38 13 L36 4",
];
const FACE = (
  <>
    <path
      d="M32 3c5 0 6 4 11 5s8-1 11 3 0 7 2 12 5 5 5 10-4 5-5 10 1 8-3 11-7 0-12 2-5 5-10 5-5-4-10-5-8 1-11-3 0-7-2-12-5-5-5-10 4-5 5-10-1-8 3-11 7 0 12-2 4-5 9-5Z"
      className="wax"
    />
    <circle cx="32" cy="32" r="19" className="wax-ring" />
    <path d="M22 38 34 26M30 22l8 8M27 25l3-3M35 33l3-3M20 42h10" className="wax-mark" />
  </>
);

/** The right to bid, as a wax seal. Each strike cracks it; a ban breaks it in two. Write the number beside it.
 *  `of` is the company's own limit, `ban_at`, 1 to 20. For a person who exists, say with `broken` whether they
 *  are banned: a limit that changed later bans and frees nobody, so the count alone does not tell. */
export function Seal({
  count,
  of,
  size = 72,
  broken = count >= of,
}: {
  count: number;
  of: number;
  size?: number;
  broken?: boolean;
}) {
  const { t, l } = useText();
  return (
    <span
      className={`seal${broken ? " is-broken" : ""}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={
        broken
          ? t("Seal broken: banned from bidding", "الختم مكسور: محظور من التقديم")
          : l(strikesOf(count, of))
      }
    >
      <svg viewBox="-4 -2 72 70" width={size} height={size} aria-hidden="true">
        {broken ? (
          <>
            <g
              className="half-a"
              style={{
                clipPath: "polygon(-10% -10%, 52% -10%, 44% 34%, 56% 60%, 42% 110%, -10% 110%)",
              }}
            >
              {FACE}
            </g>
            <g
              className="half-b"
              style={{
                clipPath: "polygon(54% -10%, 110% -10%, 110% 110%, 45% 110%, 59% 60%, 47% 34%)",
              }}
            >
              {FACE}
            </g>
          </>
        ) : (
          <>
            {FACE}
            {cracksFor(count, of).map((grown, at) => (
              <path
                key={at}
                d={CRACKS[at]}
                pathLength={1}
                className="crack"
                style={{ "--grown": grown } as CSSProperties}
              />
            ))}
          </>
        )}
      </svg>
    </span>
  );
}

/** What each strike was for. The server decides who may read a reason; a hidden one says so.
 *  `act`: what may be done about one of them. */
export function Reasons({ own, act }: { own: Strike[]; act?: (strike: Strike) => ReactNode }) {
  const { t, l, day } = useText();
  const comma = t(", ", "، ");
  return (
    <ol className="reasons">
      {own.map((one) => {
        const facts = [one.by, one.house && l(one.house.name), day(one.at)].filter(Boolean);
        return (
          <li key={one.id}>
            {one.reason?.trim() ? (
              <p dir="auto">{one.reason}</p>
            ) : (
              <p className="is-unsaid">
                {one.reason_hidden
                  ? t(
                      "Only the house that gave this strike can read the reason.",
                      "لا يطّلع على السبب إلا الدار التي أعطت الإنذار.",
                    )
                  : t("No reason was written.", "لم يُكتب سبب.")}
              </p>
            )}
            <small>
              {one.task && (
                <>
                  {t("For", "بخصوص")} <bdi>{one.task.title}</bdi>
                  {comma}
                </>
              )}
              {facts.map((fact, at) => (
                <span key={at}>
                  {at > 0 && comma}
                  <bdi>{fact}</bdi>
                </span>
              ))}
            </small>
            {act?.(one)}
          </li>
        );
      })}
    </ol>
  );
}
