import { DirectionProvider } from "@radix-ui/react-direction";
import { useLayoutEffect, type ReactNode } from "react";
import { adminAreaProps, useAdminLanguage } from "@/features/assessments/i18n/admin";
import { adminArabic } from "./admin-ar";
import { AdminTextContext, createAdminText, english } from "./admin-text";

const arabic = createAdminText(adminArabic);

export function AdminLocale({ children }: { children: ReactNode }) {
  const { language } = useAdminLanguage();
  const { dir, lang } = adminAreaProps(language);

  // Dialogs and menus are portalled to body. Restore the previous document
  // settings on the way out to the employee portal or the exam station.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = { lang: root.lang, dir: root.getAttribute("dir") };
    root.lang = lang;
    root.dir = dir;
    return () => {
      root.lang = previous.lang;
      if (previous.dir === null) root.removeAttribute("dir");
      else root.dir = previous.dir;
    };
  }, [dir, lang]);

  return (
    <AdminTextContext.Provider value={lang === "ar" ? arabic : english}>
      <DirectionProvider dir={dir}>{children}</DirectionProvider>
    </AdminTextContext.Provider>
  );
}
