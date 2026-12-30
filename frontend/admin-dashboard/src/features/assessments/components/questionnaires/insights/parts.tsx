// Spec 024: controls and states shared by Survey insights and Team analysis.
import { RefreshCw } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Button } from "@/components/admin/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import type { InsightsStrings } from "../../../i18n/questionnaires-insights-en";
import type { Lang, Reading } from "../../../model/questionnaire-insights";
import { errorStatus } from "../../../queries/admin-common";
import "../../admin/overview/overview.css";
import "../figures.css";

export function PickOne({
  lang,
  label,
  hint,
  value,
  options,
  onChange,
}: {
  lang: Lang;
  label: string;
  hint?: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  const dir = lang === "ar" ? "rtl" : "ltr";
  return (
    <div className="qz-field">
      <label htmlFor={id} title={hint}>
        {label}
      </label>
      <Select value={value} onValueChange={onChange} dir={dir}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent dir={dir} lang={lang}>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              <bdi>{option.label}</bdi>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="qz-choice" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function PageSkeleton({ label }: { label: string }) {
  return (
    <div className="qz-body" role="status" aria-label={label}>
      <span className="qz-skel" style={{ height: 58 }} />
      <span className="qz-skel qz-skel-block" />
      <span className="qz-skel" style={{ height: 320 }} />
    </div>
  );
}

export function PageError({
  t,
  error,
  retry,
}: {
  t: InsightsStrings;
  error: unknown;
  retry: () => void;
}) {
  const refused = errorStatus(error) === 403;
  return (
    <div role="alert" className="qz-empty">
      <h2>{t.error.title}</h2>
      <p>{refused ? t.error.refused : t.error.body}</p>
      {refused ? null : (
        <Button variant="outline" size="sm" onClick={retry}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t.error.retry}
        </Button>
      )}
    </div>
  );
}

/**
 * One AI reading: its state in words, a button to ask, and the last ready text,
 * which stays on screen while a newer one is written or after one failed.
 */
export function ReadingPanel<Result>({
  t,
  title,
  note,
  control,
  reading,
  loading,
  failed,
  asking,
  askFailed,
  blocked,
  onAsk,
  children,
}: {
  t: InsightsStrings;
  title: string;
  note: string;
  control?: ReactNode;
  reading: Reading<Result> | undefined;
  loading: boolean;
  failed: boolean;
  asking: boolean;
  askFailed: string | null;
  /** Shown instead of a reading (a group that has none). */
  blocked?: string;
  onAsk: () => void;
  children: (result: Result) => ReactNode;
}) {
  const id = useId();
  const state = reading?.state;
  const busy = state === "queued" || state === "working";
  const mayAsk = !blocked && reading && !["not_configured", "too_small"].includes(state ?? "");
  const written = reading?.generated_at
    ? new Date(reading.generated_at).toLocaleString(t.lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;
  return (
    <section className="qz-card" aria-labelledby={id}>
      <div className="qz-head">
        <div>
          <h2 id={id}>{title}</h2>
          <p className="qz-note">{note}</p>
        </div>
        <div className="qz-head-actions">
          {control}
          {mayAsk ? (
            <Button
              variant="outline"
              size="sm"
              loading={asking || busy}
              disabled={asking || busy}
              onClick={onAsk}
            >
              {reading.result ? t.reading.again : t.reading.write}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="qz-body" aria-live="polite">
        {blocked ? (
          <p className="qz-note">{blocked}</p>
        ) : loading ? (
          <p className="qz-note">{t.reading.loading}</p>
        ) : failed || !reading ? (
          <p className="qz-note">{t.error.body}</p>
        ) : (
          <>
            {reading.state === "ready" ? null : (
              <p className={reading.state === "error" ? "qz-alert" : "qz-note"}>
                {t.reading.states[reading.state]}
              </p>
            )}
            {reading.result ? (
              <div className="qz-text" lang={reading.language} dir="auto">
                {children(reading.result)}
              </div>
            ) : null}
            {reading.result && written ? (
              <p className="qz-note">
                {t.reading.written(written)}
                {reading.stale ? `. ${t.reading.stale}` : ""}
              </p>
            ) : null}
          </>
        )}
        {askFailed ? (
          <p role="alert" className="qz-alert">
            {askFailed}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** A titled list of the reading; nothing when it has no points. */
export function Points({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3>{title}</h3>
      <ul>
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
