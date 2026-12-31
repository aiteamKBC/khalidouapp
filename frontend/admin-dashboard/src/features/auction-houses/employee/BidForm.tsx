import { BidCrew, ReviewCrew } from "./TeamBid";
import { complete, validWeight } from "../model/plan";
import type { EmployeeClient } from "../model/types";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useText } from "../kit/i18n";
import { FileText } from "../kit/icons";
import { Button } from "../kit/kit";
import { figure } from "../kit/lots";
import {
  bidFrom,
  bidProblems,
  bidTotal,
  dayOf,
  type BidField,
  type Draft,
  type Refusal,
} from "../model/auctions";
import type { AuctionDetail } from "../model/types";
import { fileSize } from "../model/work";
import { BidContents } from "./BidContents";
import { Pitch, type Writing } from "./BidFields";
import { BidParts } from "./BidParts";
import { BidQuantity } from "./BidQuantity";
import { BidSingle } from "./BidSingle";
import { MyVersions } from "./Versions";

/** The bid slip: written, then read once more, then sealed. The draft belongs to the caller, so it
 *  survives leaving the page and a failed send. */
export function BidForm({
  client,
  lot,
  today: now,
  draft,
  onDraft,
  restored,
  onDiscard,
  sending,
  blocked,
  onSend,
}: {
  client: EmployeeClient;
  lot: AuctionDetail;
  /** The server's time now. */
  today: number;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  /** The draft came back from an earlier visit. */
  restored: boolean;
  onDiscard: () => void;
  sending: boolean;
  blocked: boolean;
  onSend: (draft: Draft) => Promise<Refusal | null>;
}) {
  const { t, l, points: worth } = useText();
  const { form, kind } = lot;
  const today = dayOf(now);
  const [names, setNames] = useState<Record<string, string>>({});
  const badTeam =
    draft.crew?.members.some((row) => !names[row.employee_id]) ||
    ((lot.execution_mode === "team" || !!draft.crew) &&
      !complete(draft.crew, lot.me.id, lot.keep_percent ?? 1, lot.max_people ?? 20));
  const badWeight = !!lot.execution_mode && !validWeight(bidTotal(draft, lot));
  const problems = bidProblems(draft, lot, today);
  const first = (Object.keys(problems) as BidField[])[0];
  const [left, setLeft] = useState<Set<BidField>>(new Set());
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const [reviewing, setReviewing] = useState(sending);
  /** Goes up at "Start over", so that nothing half typed stays in a box. */
  const [round, setRound] = useState(0);
  const slip = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [wanted, setWanted] = useState<BidField | "start" | "review" | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const place =
      wanted === "review"
        ? null
        : slip.current?.querySelector<HTMLElement>(
            wanted === "start" ? "[data-field]" : `[data-field="${CSS.escape(wanted)}"]`,
          );
    const inside = (what: string) => place?.querySelector<HTMLElement>(what);
    const box = place?.matches("input, textarea")
      ? place
      : (inside("input:not([type=date])") ?? inside(".date-step-day") ?? inside("button"));
    (wanted === "review" ? heading.current : box)?.focus();
    setWanted(null);
  }, [wanted]);

  /** A problem shows after the person has left the field, or after trying to continue. */
  const problem = (field: BidField) =>
    (tried || left.has(field)) && problems[field]
      ? l(problems[field])
      : refused?.field === field
        ? l(refused.text)
        : undefined;
  const set = (change: Partial<Draft>) => {
    setRefused(null);
    onDraft({ ...draft, ...change });
  };
  const back = (field: BidField | null) => {
    setReviewing(false);
    setWanted(field ?? "start");
  };

  const review = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (first) return setWanted(first);
    if (badTeam || badWeight) return;
    setRefused(null);
    setReviewing(true);
    setWanted("review");
  };
  const send = async () => {
    if (sending || blocked) return;
    // The rules or the day may have changed since the form was read.
    if (first || badTeam || badWeight) return back(first ?? null);
    setRefused(null);
    const answer = await onSend(draft);
    setRefused(answer);
    if (answer?.field) back(answer.field);
  };

  if (reviewing) {
    const total = bidTotal(draft, lot);
    return (
      <div className="slip slip-review" aria-busy={sending}>
        <h2 ref={heading} tabIndex={-1}>
          {t("Check your bid", "مراجعة عرضك")}
        </h2>
        <p className="review-points">
          <b className="num">{figure(total)}</b>
          <small>{t("points", "نقطة")}</small>
        </p>
        {draft.crew && <ReviewCrew crew={draft.crew} total={total} names={names} />}
        <BidContents
          lot={lot}
          bid={bidFrom(draft, lot)}
          files={
            form.files !== "off" &&
            draft.files.length > 0 && (
              <ul className="bid-files">
                {draft.files.map((file, i) => (
                  <li key={`${file.name}${i}`}>
                    <FileText size={15} />
                    <bdi>{file.name}</bdi>
                    <small>
                      <bdi>{fileSize(file.size)}</bdi>
                    </small>
                  </li>
                ))}
              </ul>
            )
          }
        />
        {refused && !refused.field && (
          <p className="form-refused" role="alert">
            {l(refused.text)}
          </p>
        )}
        <div className="confirm">
          <p>
            {t(
              "A sealed bid is final and cannot be changed. If you withdraw it later, you cannot bid on this task again.",
              "العرض المغلق نهائي ولا يمكن تعديله. وبعد سحبه لا يمكنك التقديم على هذه المهمة مرة أخرى.",
            )}
          </p>
          <div className="row">
            <Button kind="solid" aria-disabled={sending || blocked} onClick={() => void send()}>
              {sending
                ? t("Sealing your bid…", "جارٍ إغلاق عرضك…")
                : t(`Seal my bid of ${worth(total)}`, `إغلاق عرضي: ${worth(total)}`)}
            </Button>
            {!sending && (
              <Button kind="quiet" onClick={() => back(null)}>
                {t("Keep editing", "متابعة التعديل")}
              </Button>
            )}
          </div>
          <p className="hint" role="status">
            {sending && draft.files.length > 0
              ? t(
                  "Your files go with the bid. Large ones can take a few minutes.",
                  "تُرسل الملفات مع العرض، وقد تستغرق الكبيرة منها بضع دقائق.",
                )
              : blocked
                ? t(
                    "Another bid of yours is still being sent. This one can go right after it.",
                    "ما زال عرض آخر لك قيد الإرسال. يمكن إرسال هذا بعده مباشرة.",
                  )
                : ""}
          </p>
        </div>
      </div>
    );
  }

  const writing: Writing = {
    lot,
    draft,
    today,
    set,
    problem,
    leave: (field) => setLeft((all) => new Set(all).add(field)),
  };
  const restart = () => {
    setLeft(new Set());
    setTried(false);
    setRefused(null);
    setRound((n) => n + 1);
    onDiscard();
    setWanted("start");
  };
  const unplaced = refused && !refused.field ? l(refused.text) : undefined;
  const kept = restored && (
    <p className="slip-restored" role="status">
      {t("Your unfinished bid is back.", "استُعيد عرضك غير المكتمل.")}
      <Button kind="quiet" onClick={restart}>
        {t("Start over", "ابدأ من جديد")}
      </Button>
    </p>
  );
  return (
    <form
      key={round}
      ref={slip}
      className={`slip${kind === "single" ? "" : " kind-slip"}`}
      noValidate
      onSubmit={review}
    >
      {kind === "single" && <h2>{t("Your bid", "عرضك")}</h2>}
      {kind !== "split" && kept}
      {kind === "bulk" ? (
        <BidQuantity writing={writing} note={unplaced} />
      ) : kind === "split" ? (
        <BidParts writing={writing} above={kept} note={problem("parts") ?? unplaced} />
      ) : (
        <BidSingle writing={writing} />
      )}
      {/* An ordinary task has them beside the form, with what the task is about. */}
      {kind !== "single" && <MyVersions versions={lot.my_versions} />}
      {(lot.execution_mode === "team" || lot.execution_mode === "either") && (
        <BidCrew onNames={setNames} client={client} lot={lot} draft={draft} set={set} />
      )}
      {tried && (badTeam || badWeight) && (
        <p role="alert" className="crew-bad">
          {badWeight
            ? t("Choose 1–100 whole points.", "اختر نقاطا صحيحة من ١ إلى ١٠٠.")
            : t(
                "Add your team and check responsibilities and shares.",
                "أضف فريقك وراجع الأدوار والحصص.",
              )}
        </p>
      )}
      <Pitch writing={writing} />
      {kind === "single" && (
        <>
          {unplaced && (
            <p className="form-refused" role="alert">
              {unplaced}
            </p>
          )}
          <Button kind="solid" type="submit" className="btn-wide">
            {t("Review my bid", "مراجعة العرض")}
          </Button>
        </>
      )}
      <p className="hint slip-foot">{t("Nothing is sent yet.", "لن يُرسل شيء قبل المراجعة.")}</p>
    </form>
  );
}
