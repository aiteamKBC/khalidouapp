import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useText } from "../kit/i18n";
import { FileText, Paperclip, X } from "../kit/icons";
import { Button, Field } from "../kit/kit";
import {
  BID_FIELDS, addDays, addFiles, asksDeadline, asksReason, bidFrom, bidProblems, dayOf, daysBetween, pointsRange, readPoints, stepPoints,
  type BidField, type Draft, type Refusal,
} from "../model/auctions";
import type { AuctionDetail, Name } from "../model/types";
import { fileSize } from "../model/work";
import { BidContents } from "./OwnBid";

/** The bid slip: written, then read once more, then sealed. The draft belongs to the caller, so it
 *  survives leaving the page and a failed send. */
export function BidForm({ lot, today: now, draft, onDraft, restored, onDiscard, sending, blocked, onSend }: {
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
  const { t, l, date, count, points: worth } = useText();
  const id = useId();
  const { form } = lot;
  const { low, high, step } = pointsRange(lot);
  const today = dayOf(now);
  const problems = bidProblems(draft, lot, today);
  const [left, setLeft] = useState<Set<BidField>>(new Set());
  const [refused, setRefused] = useState<Refusal | null>(null);
  const [filesNote, setFilesNote] = useState<Name | null>(null);
  const [reviewing, setReviewing] = useState(sending);
  const boxes = useRef<Partial<Record<BidField, HTMLElement | null>>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const [wanted, setWanted] = useState<BidField | "review" | null>(null);
  useEffect(() => {
    if (!wanted) return;
    (wanted === "review" ? heading.current : boxes.current[wanted])?.focus();
    setWanted(null);
  }, [wanted]);

  /** A problem shows after the person has left the field, or after trying to continue. */
  const problem = (field: BidField) => (left.has(field) && problems[field] ? l(problems[field]) : refused?.field === field ? l(refused.text) : undefined);
  const leave = (field: BidField) => setLeft((all) => new Set(all).add(field));
  const set = (change: Partial<Draft>) => { setRefused(null); onDraft({ ...draft, ...change }); };
  const back = (field: BidField | null) => { setReviewing(false); setWanted(field ?? "points"); };

  const review = (event: FormEvent) => {
    event.preventDefault();
    setLeft(new Set(BID_FIELDS));
    const first = BID_FIELDS.find((field) => problems[field]);
    if (first) return setWanted(first);
    setRefused(null);
    setReviewing(true);
    setWanted("review");
  };
  const send = async () => {
    if (sending || blocked) return;
    // The rules or the day may have changed since the form was read.
    const first = BID_FIELDS.find((field) => problems[field]);
    if (first) return back(first);
    setRefused(null);
    const answer = await onSend(draft);
    setRefused(answer);
    if (answer?.field) back(answer.field);
  };

  const bid = bidFrom(draft, lot);
  if (reviewing)
    return (
      <div className="slip slip-review" aria-busy={sending}>
        <h2 ref={heading} tabIndex={-1}>{t("Check your bid", "مراجعة عرضك")}</h2>
        <p className="review-points"><b className="num">{bid.points.toLocaleString("en-GB")}</b><small>{t("points", "نقطة")}</small></p>
        <BidContents points={null} deadline={bid.proposed_deadline ?? lot.deadline} managersDate={bid.proposed_deadline ? lot.deadline : null} reason={bid.deadline_reason} proposal={bid.proposal} link={bid.link}
          files={form.files !== "off" && draft.files.length > 0 && <ul className="bid-files">{draft.files.map((file, i) => <li key={`${file.name}${i}`}><FileText size={15} /><bdi>{file.name}</bdi><small><bdi>{fileSize(file.size)}</bdi></small></li>)}</ul>} />
        {refused && !refused.field && <p className="form-refused" role="alert">{l(refused.text)}</p>}
        <div className="confirm">
          <p>{t("A sealed bid is final and cannot be changed. If you withdraw it later, you cannot bid on this task again.", "العرض المغلق نهائي ولا يمكن تعديله. وبعد سحبه لا يمكنك التقديم على هذه المهمة مرة أخرى.")}</p>
          <div className="row">
            <Button kind="solid" aria-disabled={sending || blocked} onClick={() => void send()}>{sending ? t("Sealing your bid…", "جارٍ إغلاق عرضك…") : t(`Seal my bid of ${worth(bid.points)}`, `إغلاق عرضي: ${worth(bid.points)}`)}</Button>
            {!sending && <Button kind="quiet" onClick={() => back(null)}>{t("Keep editing", "متابعة التعديل")}</Button>}
          </div>
          <p className="hint" role="status">{sending && draft.files.length > 0 ? t("Your files go with the bid. Large ones can take a few minutes.", "تُرسل الملفات مع العرض، وقد تستغرق الكبيرة منها بضع دقائق.")
            : blocked ? t("Another bid of yours is still being sent. This one can go right after it.", "ما زال عرض آخر لك قيد الإرسال. يمكن إرسال هذا بعده مباشرة.") : ""}</p>
        </div>
      </div>
    );

  const typed = readPoints(draft.points);
  const slides = lot.min_points !== null && high !== null && high > low;
  const pointsNote = problem("points");
  const required = (rule: AuctionDetail["form"]["text"], en: string, ar: string) => (rule === "required" ? t(en, ar) : t(`${en} (optional)`, `${ar} (اختياري)`));
  const shift = draft.deadline && lot.deadline ? daysBetween(lot.deadline, draft.deadline) : 0;
  const days = (n: number) => count(n, ["day", "days"], ["يوم واحد", "يومين", "أيام", "يومًا"]);
  const deadlineNote = !draft.deadline ? t("The manager's date applies if this stays empty.", "يسري الموعد الأصلي إذا تُرك الحقل فارغًا.")
    : shift === 0 ? t(`${date(draft.deadline)}, the manager's date.`, `${date(draft.deadline)}، الموعد الأصلي للمهمة.`)
    : shift < 0 ? t(`${date(draft.deadline)}, ${days(-shift)} earlier than the manager's date.`, `${date(draft.deadline)}، قبل الموعد الأصلي بـ ${days(-shift)}.`)
    : t(`${date(draft.deadline)}, ${days(shift)} later than the manager's date.`, `${date(draft.deadline)}، بعد الموعد الأصلي بـ ${days(shift)}.`);
  const filesProblem = problem("files") ?? (filesNote ? l(filesNote) : undefined);
  const move = (by: 1 | -1) => { if (lot.deadline) set({ deadline: addDays(draft.deadline || lot.deadline, by) }); };

  return (
    <form className="slip" noValidate onSubmit={review}>
      <h2>{t("Your bid", "عرضك")}</h2>
      {restored && <p className="slip-restored" role="status">{t("Your unfinished bid is back.", "استُعيد عرضك غير المكتمل.")}
        <Button kind="quiet" onClick={() => { setLeft(new Set()); setRefused(null); setFilesNote(null); onDiscard(); setWanted("points"); }}>{t("Start over", "ابدأ من جديد")}</Button></p>}
      <div className="bid-points">
        <label htmlFor={`${id}-points`}>{t("I will do it for", "أنفّذها مقابل")}</label>
        <div className="stepper">
          <button type="button" aria-label={t("Fewer points", "نقاط أقل")} disabled={typed !== null && typed <= low} onClick={() => set({ points: stepPoints(draft.points, -1, lot) })}>−</button>
          <input ref={(box) => { boxes.current.points = box; }} id={`${id}-points`} className="num" inputMode={step === 1 ? "numeric" : "decimal"} autoComplete="off" maxLength={9} required
            value={draft.points} aria-invalid={Boolean(pointsNote)} aria-describedby={`${id}-points-note`} onBlur={() => leave("points")} onChange={(event) => set({ points: event.target.value })} />
          <button type="button" aria-label={t("More points", "نقاط أكثر")} disabled={typed !== null && high !== null && typed >= high} onClick={() => set({ points: stepPoints(draft.points, 1, lot) })}>+</button>
        </div>
        {slides && <input type="range" aria-label={t("Points", "النقاط")} min={low} max={high} step={step} value={Math.min(high, Math.max(low, typed ?? low))} onChange={(event) => set({ points: event.target.value })} />}
        <p id={`${id}-points-note`} className={pointsNote ? "field-error" : "range-ends"} role={pointsNote ? "alert" : undefined}>
          {pointsNote ?? <>{lot.min_points !== null && <span>{t(`Lowest ${lot.min_points}`, `الأدنى ${lot.min_points}`)}</span>}{lot.max_points !== null && <span>{t(`Highest ${lot.max_points}`, `الأقصى ${lot.max_points}`)}</span>}
            {lot.min_points === null && lot.max_points === null && <span>{t("No limits are set for this task.", "لا حدود للنقاط في هذه المهمة.")}</span>}</>}
        </p>
      </div>
      {asksDeadline(lot) && (
        <Field label={required(form.deadline, "I will deliver by", "موعد تسليمي")} hint={deadlineNote} error={problem("deadline")}>
          {(field, note) => (
            <div className="stepper stepper-small">
              <button type="button" aria-label={t("One day earlier", "أبكر بيوم")} disabled={draft.deadline !== "" && draft.deadline <= today} onClick={() => move(-1)}>−</button>
              <input ref={(box) => { boxes.current.deadline = box; }} id={field} type="date" min={today} required={form.deadline === "required"} aria-describedby={note} aria-invalid={Boolean(problem("deadline"))}
                value={draft.deadline} onBlur={() => leave("deadline")} onChange={(event) => set({ deadline: event.target.value })} />
              <button type="button" aria-label={t("One day later", "أبعد بيوم")} onClick={() => move(1)}>+</button>
            </div>
          )}
        </Field>
      )}
      {asksReason(draft, lot) && (
        <Field label={t("Why this date", "سبب هذا الموعد")} hint={t("The manager reads it before choosing.", "يُقرأ هذا السبب قبل الاختيار.")} error={problem("reason")}>
          {(field, note) => <textarea ref={(box) => { boxes.current.reason = box; }} id={field} aria-describedby={note} aria-invalid={Boolean(problem("reason"))} required className="input" rows={2} dir="auto" maxLength={1000}
            value={draft.reason} onBlur={() => leave("reason")} onChange={(event) => set({ reason: event.target.value })} />}
        </Field>
      )}
      {form.text !== "off" && (
        <Field label={required(form.text, "Why you", "لماذا أنت")} hint={t("The manager reads this next to your points.", "يُقرأ هذا النص بجانب نقاطك.")} error={problem("proposal")}>
          {(field, note) => <textarea ref={(box) => { boxes.current.proposal = box; }} id={field} aria-describedby={note} aria-invalid={Boolean(problem("proposal"))} required={form.text === "required"} className="input" rows={4} dir="auto" maxLength={4000}
            value={draft.proposal} onBlur={() => leave("proposal")} onChange={(event) => set({ proposal: event.target.value })} />}
        </Field>
      )}
      {form.link !== "off" && (
        <Field label={required(form.link, "Link to similar work", "رابط لعمل مشابه")} error={problem("link")}>
          {(field, note) => <input ref={(box) => { boxes.current.link = box; }} id={field} aria-describedby={problem("link") ? note : undefined} aria-invalid={Boolean(problem("link"))} required={form.link === "required"} className="input" dir="ltr" type="url" inputMode="url" autoComplete="off" maxLength={990}
            value={draft.link} onBlur={() => leave("link")} onChange={(event) => set({ link: event.target.value })} />}
        </Field>
      )}
      {form.files !== "off" && (
        <div className="files" role="group" aria-labelledby={`${id}-files`}>
          <strong id={`${id}-files`}>{required(form.files, "Files", "الملفات")}</strong>
          <label className="btn btn-plain file"><Paperclip size={16} />{t("Attach files", "إرفاق ملفات")}
            <input ref={(box) => { boxes.current.files = box; }} type="file" multiple aria-describedby={`${id}-files-note`} aria-invalid={Boolean(problem("files"))}
              onChange={(event) => {
                const result = addFiles(draft.files, Array.from(event.target.files ?? []), form);
                event.target.value = "";
                setFilesNote(result.left);
                set({ files: result.files });
              }} /></label>
          <span id={`${id}-files-note`} className={filesProblem ? "field-error" : "hint"} role={filesProblem ? "alert" : undefined} dir="auto">
            {filesProblem ?? t(`${draft.files.length} of ${form.max_files} files, up to ${form.max_file_mb} MB each.`, `${draft.files.length} من ${form.max_files} ملفات، حتى ${form.max_file_mb} ميغابايت لكل ملف.`)}</span>
          {draft.files.length > 0 && (
            <ul>{draft.files.map((file, i) => (
              <li key={`${file.name}${i}`}><FileText size={15} /><bdi>{file.name}</bdi><small><bdi>{fileSize(file.size)}</bdi></small>
                <button type="button" className="icon" aria-label={t(`Remove ${file.name}`, `إزالة ${file.name}`)} onClick={() => { setFilesNote(null); set({ files: draft.files.filter((_, j) => j !== i) }); boxes.current.files?.focus(); }}><X size={15} /></button></li>
            ))}</ul>
          )}
        </div>
      )}
      {refused && !refused.field && <p className="form-refused" role="alert">{l(refused.text)}</p>}
      <Button kind="solid" type="submit" className="btn-wide">{t("Review my bid", "مراجعة العرض")}</Button>
      <p className="hint slip-foot">{t("Nothing is sent yet.", "لن يُرسل شيء قبل المراجعة.")}</p>
    </form>
  );
}
