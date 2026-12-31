import { useId, useRef, useState } from "react";
import { useText } from "../kit/i18n";
import { FileText, Paperclip, X } from "../kit/icons";
import { Button, Field } from "../kit/kit";
import { figure } from "../kit/lots";
import { addDays, addFiles, asksReason, type BidField, type Draft } from "../model/auctions";
import type { AuctionDetail, FieldRule, Name } from "../model/types";
import { fileSize } from "../model/work";

/** What every piece of the form works with. A box says which field it is with `data-field`, so the form can go to it. */
export type Writing = {
  lot: AuctionDetail;
  draft: Draft;
  /** yyyy-mm-dd, by the server's clock. */
  today: string;
  set: (change: Partial<Draft>) => void;
  /** What is wrong with a field, once the person has left it or tried to continue. */
  problem: (field: BidField) => string | undefined;
  leave: (field: BidField) => void;
};

export function useRequired() {
  const { t } = useText();
  return (rule: FieldRule, en: string, ar: string) =>
    rule === "required" ? t(en, ar) : t(`${en} (optional)`, `${ar} (اختياري)`);
}

/** The date asked for, moved a day at a time or picked from a calendar. An empty `value` is the asked date. */
export function DateStep({
  field,
  name,
  asked,
  value,
  writing: { today, problem, leave },
  onChange,
}: {
  field: BidField;
  name: string;
  asked: string | null;
  value: string;
  writing: Writing;
  onChange: (date: string) => void;
}) {
  const { t, date } = useText();
  const picker = useRef<HTMLInputElement>(null);
  const day = value || asked;
  const wrong = problem(field);
  const later = () => {
    const next = day ? addDays(day, 1) : today;
    onChange(next < today ? today : next);
  };
  return (
    <div
      className="date-field"
      data-field={field}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) leave(field);
      }}
    >
      <div
        className="date-step"
        role="group"
        aria-label={t(`Deliver ${name} by`, `موعد تسليم ${name}`)}
      >
        {/* With no date asked for, going back past today means proposing none again. */}
        <button
          type="button"
          aria-label={t("One day sooner", "أبكر بيوم")}
          disabled={!day || (day <= today && asked !== null)}
          onClick={() => onChange(day! <= today ? "" : addDays(day!, -1))}
        >
          −
        </button>
        <button
          type="button"
          className="date-step-day"
          onClick={() => picker.current?.showPicker()}
        >
          <small>
            {!day
              ? t("No date is asked for", "لا يوجد موعد محدد")
              : day === asked
                ? t("Deliver by", "التسليم في")
                : t("You propose", "تقترح")}
          </small>
          <span>{day ? date(day) : t("Propose one", "اقتراح موعد")}</span>
        </button>
        <button type="button" aria-label={t("One day later", "أبعد بيوم")} onClick={later}>
          +
        </button>
        {/* Only its calendar is used; the button above says the date in words. */}
        <input
          ref={picker}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          min={today}
          value={day ?? ""}
          onChange={(event) => {
            if (event.target.value) onChange(event.target.value);
          }}
        />
      </div>
      {wrong && (
        <p className="field-error" role="alert">
          {wrong}
        </p>
      )}
    </div>
  );
}

export function ReasonField({
  writing: { lot, draft, set, problem, leave },
}: {
  writing: Writing;
}) {
  const { t } = useText();
  if (!asksReason(draft, lot)) return null;
  return (
    <Field
      label={t("Why another date", "سبب اقتراح موعد آخر")}
      hint={t("The manager reads it before choosing.", "يُقرأ هذا السبب قبل الاختيار.")}
      error={problem("reason")}
    >
      {(id, note) => (
        <input
          data-field="reason"
          id={id}
          aria-describedby={note}
          aria-invalid={Boolean(problem("reason"))}
          required
          className="input"
          dir="auto"
          maxLength={1000}
          value={draft.reason}
          onBlur={() => leave("reason")}
          onChange={(event) => set({ reason: event.target.value })}
        />
      )}
    </Field>
  );
}

/** The total and the way forward stay together, directly under what is priced. */
export function Finish({
  total,
  what,
  note,
}: {
  total: number;
  what: string;
  note: string | undefined;
}) {
  const { t } = useText();
  return (
    <div className="kind-foot">
      <output className="kind-total">
        <b className="count num">{figure(total)}</b>
        <span>{what}</span>
      </output>
      {note && (
        <p className="field-error" role="alert">
          {note}
        </p>
      )}
      <Button kind="solid" type="submit">
        {t("Review and seal", "مراجعة العرض وإغلاقه")}
      </Button>
    </div>
  );
}

/** What the house asks for beside the price: a few words, a link and files. */
export function Pitch({
  writing: {
    lot: { form },
    draft,
    set,
    problem,
    leave,
  },
}: {
  writing: Writing;
}) {
  const { t, l } = useText();
  const required = useRequired();
  const id = useId();
  const [note, setNote] = useState<Name | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const filesProblem = problem("files") ?? (note ? l(note) : undefined);
  return (
    <>
      {form.text !== "off" && (
        <Field
          label={required(form.text, "Why you", "لماذا أنت")}
          hint={t("The manager reads this next to your points.", "يُقرأ هذا النص بجانب نقاطك.")}
          error={problem("proposal")}
        >
          {(field, about) => (
            <textarea
              data-field="proposal"
              id={field}
              aria-describedby={about}
              aria-invalid={Boolean(problem("proposal"))}
              required={form.text === "required"}
              className="input"
              rows={4}
              dir="auto"
              maxLength={4000}
              value={draft.proposal}
              onBlur={() => leave("proposal")}
              onChange={(event) => set({ proposal: event.target.value })}
            />
          )}
        </Field>
      )}
      {form.link !== "off" && (
        <Field
          label={required(form.link, "Link to similar work", "رابط لعمل مشابه")}
          error={problem("link")}
        >
          {(field, about) => (
            <input
              data-field="link"
              id={field}
              aria-describedby={problem("link") ? about : undefined}
              aria-invalid={Boolean(problem("link"))}
              required={form.link === "required"}
              className="input"
              dir="ltr"
              type="url"
              inputMode="url"
              autoComplete="off"
              maxLength={990}
              value={draft.link}
              onBlur={() => leave("link")}
              onChange={(event) => set({ link: event.target.value })}
            />
          )}
        </Field>
      )}
      {form.files !== "off" && (
        <div className="files" role="group" aria-labelledby={`${id}-files`}>
          <strong id={`${id}-files`}>{required(form.files, "Files", "الملفات")}</strong>
          <label className="btn btn-plain file">
            <Paperclip size={16} />
            {t("Attach files", "إرفاق ملفات")}
            <input
              ref={files}
              data-field="files"
              type="file"
              multiple
              aria-describedby={`${id}-files-note`}
              aria-invalid={Boolean(problem("files"))}
              onChange={(event) => {
                const result = addFiles(draft.files, Array.from(event.target.files ?? []), form);
                event.target.value = "";
                setNote(result.left);
                set({ files: result.files });
              }}
            />
          </label>
          <span
            id={`${id}-files-note`}
            className={filesProblem ? "field-error" : "hint"}
            role={filesProblem ? "alert" : undefined}
            dir="auto"
          >
            {filesProblem ??
              t(
                `${draft.files.length} of ${form.max_files} files, up to ${form.max_file_mb} MB each.`,
                `${draft.files.length} من ${form.max_files} ملفات، حتى ${form.max_file_mb} ميغابايت لكل ملف.`,
              )}
          </span>
          {draft.files.length > 0 && (
            <ul>
              {draft.files.map((file, i) => (
                <li key={`${file.name}${i}`}>
                  <FileText size={15} />
                  <bdi>{file.name}</bdi>
                  <small>
                    <bdi>{fileSize(file.size)}</bdi>
                  </small>
                  <button
                    type="button"
                    className="icon"
                    aria-label={t(`Remove ${file.name}`, `إزالة ${file.name}`)}
                    onClick={() => {
                      setNote(null);
                      set({ files: draft.files.filter((_, j) => j !== i) });
                      files.current?.focus();
                    }}
                  >
                    <X size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
