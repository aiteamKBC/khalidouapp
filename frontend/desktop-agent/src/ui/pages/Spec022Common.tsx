import type { ReactNode } from "react";
import { useT, type Language } from "../../i18n";

/** EN / AR switch for the spec 022 screens (stored in localStorage). */
export function LanguageToggle() {
  const { t, language, setLanguage } = useT();
  const options: Language[] = ["en", "ar"];
  return (
    <div className="pg-chips s22-lang" role="group" aria-label={t("lang.label")}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          lang={option}
          className={language === option ? "active" : ""}
          aria-pressed={language === option}
          onClick={() => setLanguage(option)}
        >
          {t(option === "en" ? "lang.en" : "lang.ar")}
        </button>
      ))}
    </div>
  );
}

export function Section({
  id,
  title,
  action,
  children,
  description,
}: {
  id: string;
  title: string;
  action?: ReactNode;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="tp-card pg-card s22-section" aria-labelledby={id}>
      <div className="pg-card-head">
        <div>
          <h2 id={id}>{title}</h2>
          {description ? <p className="pg-muted">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Status pill; `tone` picks the existing pg-status colours. */
export function StatePill({ tone, children }: { tone: "ok" | "wait" | "bad" | "muted"; children: ReactNode }) {
  const toneClass = { ok: "approved", wait: "pending", bad: "rejected", muted: "cancelled" }[tone];
  return <span className={`pg-status ${toneClass} s22-pill`}>{children}</span>;
}

export function InlineMessage({ kind, children }: { kind: "error" | "success"; children: ReactNode }) {
  return kind === "error" ? (
    <p className="k-error" role="alert">
      {children}
    </p>
  ) : (
    <p className="k-success" role="status">
      {children}
    </p>
  );
}
