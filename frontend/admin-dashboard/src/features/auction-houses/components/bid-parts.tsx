import { useState } from "react";
import { useText } from "../kit/i18n";
import { Download, Link2 } from "../kit/icons";
import { Button, Face } from "../kit/kit";
import { safeLink, shiftOf } from "../model/compare";
import { explain } from "../model/messages";
import type { Comparison, ManagedBid } from "../model/types";
import { saveBidFile } from "../queries/tasks";
import { useAuction } from "./AuctionLayout";

/** What a bid says, drawn the same way whatever kind of task it is for. */
export const shown = (points: number) => points.toLocaleString("en-GB");

/** The date this bidder promises, measured against the task's own. */
export function PromisedDate({
  bid,
  deadline,
  own,
}: {
  bid: ManagedBid;
  deadline: string | null;
  own: boolean;
}) {
  const { t, date, count } = useText();
  // The server sends the deadline bidders were shown, also after an award has moved the task's own.
  const shift = shiftOf(bid.proposed_deadline, deadline);
  const days = (n: number) => count(n, ["day", "days"], ["يوم واحد", "يومين", "أيام", "يومًا"]);
  const when = bid.proposed_deadline ?? deadline;
  return (
    <div className="bid-date">
      {when ? date(when) : t("No deadline", "بدون موعد تسليم")}
      {when && (
        <span className={shift && shift > 0 ? "ink-warn" : shift && shift < 0 ? "ink-good" : ""}>
          {bid.proposed_deadline === null || shift === 0
            ? own
              ? t("The task's date", "موعد المهمة")
              : t("Your date", "الموعد الذي حددته")
            : shift === null || own
              ? t("Proposed date", "موعد مقترح")
              : shift < 0
                ? t(`${days(-shift)} earlier than your date`, `أبكر من موعدك بـ ${days(-shift)}`)
                : t(`${days(shift)} later than your date`, `بعد موعدك بـ ${days(shift)}`)}
        </span>
      )}
      {bid.deadline_reason && <q dir="auto">{bid.deadline_reason}</q>}
    </div>
  );
}

export function Proposal({ text }: { text: string | null }) {
  const { t } = useText();
  const [all, setAll] = useState(false);
  if (!text) return <p className="bid-text is-none">{t("No written proposal", "بدون نص مكتوب")}</p>;
  const long = text.length > 320 || text.split("\n").length > 7;
  return (
    <div className="bid-text">
      <p dir="auto" className={long && !all ? "is-cut" : ""}>
        {text}
      </p>
      {long && (
        <Button kind="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t("Show less", "عرض أقل") : t("Read all of it", "اقرأ النص كاملًا")}
        </Button>
      )}
    </div>
  );
}

export function BidLinks({
  bid,
  taskId,
  house,
}: {
  bid: ManagedBid;
  taskId: string;
  house: Comparison["house"];
}) {
  const { t, l } = useText();
  const { notify } = useAuction();
  const [saving, setSaving] = useState<string | null>(null);
  const link = safeLink(bid.link);
  const save = async (file: ManagedBid["files"][number]) => {
    if (saving) return;
    setSaving(file.id);
    try {
      await saveBidFile(taskId, bid.id, file.id, file.file_name);
    } catch (error) {
      notify({
        bad: true,
        house,
        title: t("The file was not downloaded", "لم يُنزَّل الملف"),
        body: l(explain(error)),
      });
    } finally {
      setSaving(null);
    }
  };
  return (
    <ul className="bid-links">
      {link && (
        <li>
          <a href={link.href} target="_blank" rel="noopener noreferrer" title={link.href}>
            <Link2 size={15} />
            <bdi>{link.host}</bdi>
            <span className="sr">{t("(opens in a new tab)", "(يُفتح في تبويب جديد)")}</span>
          </a>
        </li>
      )}
      {!link && bid.link && (
        <li>
          <Link2 size={15} />
          <bdi>{bid.link}</bdi>
        </li>
      )}
      {bid.files.map((file) => (
        <li key={file.id}>
          <button
            type="button"
            aria-busy={saving === file.id}
            aria-label={t(`Download ${file.file_name}`, `نزّل ${file.file_name}`)}
            onClick={() => void save(file)}
          >
            <Download size={15} />
            <bdi>{file.file_name}</bdi>
          </button>
        </li>
      ))}
      {!bid.link && !bid.files.length && (
        <li className="is-none">{t("No link or file", "لا يوجد رابط أو ملف")}</li>
      )}
    </ul>
  );
}

export function Withdrawn({ bids, own }: { bids: ManagedBid[]; own: boolean }) {
  const { t, points, dateTime } = useText();
  return (
    <section className="withdrawn" aria-label={t("Withdrawn bids", "عروض مسحوبة")}>
      <h2>{t("Withdrawn", "عروض مسحوبة")}</h2>
      <ul>
        {bids.map((bid) => (
          <li key={bid.id}>
            <Face who={bid.person} size={32} />
            <strong dir="auto">{bid.person.name}</strong>
            <span>{points(bid.points)}</span>
            {bid.withdrawn_at && (
              <small>
                {t(
                  `Withdrawn ${dateTime(bid.withdrawn_at)}`,
                  `سُحب في ${dateTime(bid.withdrawn_at)}`,
                )}
              </small>
            )}
          </li>
        ))}
      </ul>
      <p className="hint">
        {own
          ? t(
              "You withdrew this bid, so you cannot bid on this task again.",
              "سحبت هذا العرض، فلا يمكنك التقديم على هذه المهمة مرة أخرى.",
            )
          : t(
              "These can no longer be chosen, and the same person cannot bid on this task again.",
              "لا يمكن اختيار هذه العروض، ولا يمكن لأصحابها التقديم على هذه المهمة مرة أخرى.",
            )}
      </p>
    </section>
  );
}
