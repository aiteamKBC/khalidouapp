import { Languages } from "lucide-react";
import { useAdminLanguage } from "@/features/assessments/i18n/admin";

export function AdminLanguageButton({ className = "" }: { className?: string }) {
  const { language, setLanguage, strings } = useAdminLanguage();
  const next = language === "en" ? "ar" : "en";
  return (
    <button
      type="button"
      lang={next}
      dir="auto"
      aria-label={next === "ar" ? strings.languageArabicName : strings.languageEnglishName}
      className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-current/25 px-2 text-xs font-semibold transition-colors hover:bg-current/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ${className}`}
      onClick={() => setLanguage(next)}
    >
      <Languages className="size-4" aria-hidden="true" />
      {next === "ar" ? "العربية" : "English"}
    </button>
  );
}
