import { useEffect, useId, useRef, useState } from "react";
import { useText } from "../kit/i18n";
import { History, Pencil } from "../kit/icons";
import { Button } from "../kit/kit";
import { Reasons, Seal } from "../kit/seal";
import { strikesOf } from "../model/seal";
import type { Standing } from "../model/types";
import "./employee.css";

/** The reader's own strikes, and only theirs. Without strikes there is nothing to say, so nothing is drawn.
 *  `page`: on My points, the whole story. `strip`: above the open auctions, only while banned. `slip`: in place
 *  of the bid form, which the server refused, so it is drawn even when the strikes could not be read. */
export function StandingNote({
  standing,
  at,
  kept = false,
}: {
  standing: Standing | null;
  at: "page" | "strip" | "slip";
  /** A half-written bid waits here for the day the ban is lifted. */
  kept?: boolean;
}) {
  const { t, l, day } = useText();
  const banned = at === "slip" || Boolean(standing?.banned_since);
  const [open, setOpen] = useState(at === "page" && banned);
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  // The form that had the focus is gone; the heading says why.
  useEffect(() => {
    if (at === "slip" && document.activeElement === document.body)
      title.current?.focus({ preventScroll: true });
  }, [at]);
  if (at !== "slip" && (!standing || (at === "strip" && !banned))) return null;
  const count = standing?.count ?? 0,
    limit = standing?.ban_at ?? 1;
  return (
    <div
      className={`standing-note raised is-${at}${banned ? " is-ban" : ""}`}
      role="group"
      aria-labelledby={id}
    >
      <Seal count={count} of={limit} size={banned && at !== "strip" ? 104 : 72} broken={banned} />
      <div>
        <h2 id={id} ref={title} tabIndex={-1}>
          {banned
            ? t("You cannot bid at the moment", "لا يمكنك التقديم حاليًا")
            : l(strikesOf(count, limit))}
        </h2>
        <p>
          {banned
            ? t(
                "You have reached the limit of strikes, so bidding is closed to you in every house. Finish the work you hold as usual. An admin can lift this.",
                "بلغت حد الإنذارات، لذلك أُغلق التقديم أمامك في كل الدور. أكمل العمل الذي لديك كالمعتاد. يمكن لمسؤول رفع الحظر.",
              )
            : count + 1 >= limit
              ? t(
                  "You can still bid. With one more strike you cannot, until an admin lifts it.",
                  "ما زال بإمكانك التقديم. مع إنذار آخر يتوقف حتى يرفعه مسؤول.",
                )
              : t(
                  `You can still bid. At ${limit} you cannot, until an admin lifts it.`,
                  `ما زال بإمكانك التقديم. عند ${limit} يتوقف حتى يرفعه مسؤول.`,
                )}
        </p>
        {kept && (
          <p className="standing-kept">
            <Pencil size={17} />
            <span>
              {t(
                "The bid you were writing is kept on this device. If the ban is lifted before this auction closes, you can finish it here.",
                "العرض الذي كنت تكتبه محفوظ على هذا الجهاز. إذا رُفع الحظر قبل إغلاق المزاد يمكنك إكماله هنا.",
              )}
            </span>
          </p>
        )}
        {standing?.banned_since && (
          <p className="standing-since">
            {count > 0 && `${l(strikesOf(count, limit))}${t(", ", "، ")}`}
            {t(
              `bidding closed since ${day(standing.banned_since)}`,
              `التقديم مغلق منذ ${day(standing.banned_since)}`,
            )}
          </p>
        )}
        {standing && standing.strikes.length > 0 && (
          <>
            <Button
              kind="quiet"
              icon={<History size={16} />}
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {open
                ? t("Hide the reasons", "إخفاء الأسباب")
                : t("Read the reasons", "قراءة الأسباب")}
            </Button>
            {open && <Reasons own={standing.strikes} />}
          </>
        )}
      </div>
    </div>
  );
}
