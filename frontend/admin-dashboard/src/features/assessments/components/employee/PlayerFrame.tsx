// The reading frame shared by the open-track player and the staff survey: a
// centred column, a visible progress bar and a footer that stays in view.
// ``dir`` on the frame mirrors everything for Arabic, so Previous sits on the
// right and Next on the left without per-button rules.
import type { ReactNode } from "react";
import type { Strings } from "../../i18n";

export function PlayerFrame({
  t,
  title,
  titleLang,
  kind,
  purpose,
  meta,
  status,
  onBack,
  backDisabled,
  progress,
  children,
  footer,
  labelledBy,
}: {
  t: Strings;
  title: ReactNode;
  titleLang?: string;
  kind?: string | null;
  purpose?: ReactNode;
  meta?: ReactNode;
  status?: ReactNode;
  onBack: () => void;
  backDisabled?: boolean;
  progress?: { value: number; max: number; label: string } | null;
  children: ReactNode;
  footer?: ReactNode;
  labelledBy: string;
}) {
  return (
    <section className="ea-paper" dir={t.dir} lang={t.lang} aria-labelledby={labelledBy}>
      <header className="ea-paper-head">
        <div className="ea-paper-bar">
          <button
            type="button"
            className="ea-button-ghost ea-back"
            onClick={onBack}
            disabled={backDisabled}
          >
            <span aria-hidden="true" className="ea-back-arrow">
              {t.dir === "rtl" ? "→" : "←"}
            </span>
            {t.back}
          </button>
          {status}
        </div>
        <div className="ea-paper-title">
          <h2 id={labelledBy} lang={titleLang}>
            {title}
          </h2>
          {kind && <span className="ea-kind">{kind}</span>}
        </div>
        {purpose && <p className="ea-purpose">{purpose}</p>}
        {meta && <div className="ea-meta">{meta}</div>}
      </header>
      {progress && (
        <div className="ea-paper-progress">
          <span className="ea-progress-label">{progress.label}</span>
          <div
            className="ea-progress-track"
            role="progressbar"
            aria-label={t.progress}
            aria-valuemin={0}
            aria-valuemax={progress.max}
            aria-valuenow={progress.value}
            aria-valuetext={progress.label}
          >
            <span
              style={{ inlineSize: `${(100 * progress.value) / Math.max(1, progress.max)}%` }}
            />
          </div>
        </div>
      )}
      <div className="ea-paper-body">{children}</div>
      {footer && <footer className="ea-paper-foot">{footer}</footer>}
    </section>
  );
}

/** Server text that fell back to English inside an Arabic page. */
export function Localized({
  text,
  fallback,
  t,
  className,
  as = "p",
}: {
  text: string;
  fallback: boolean;
  t: Strings;
  className?: string;
  as?: "p" | "div";
}) {
  const Tag = as;
  if (!text) return null;
  if (!fallback)
    return (
      <Tag className={className} style={{ whiteSpace: "pre-wrap" }}>
        {text}
      </Tag>
    );
  return (
    <Tag className={className}>
      <span dir="ltr" lang="en" style={{ display: "block", whiteSpace: "pre-wrap" }}>
        {text}
      </span>
      <span className="ea-fallback-note">{t.englishFallback}</span>
    </Tag>
  );
}
