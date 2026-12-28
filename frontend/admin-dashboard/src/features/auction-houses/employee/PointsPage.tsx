import { useEffect, useRef, type ReactNode } from "react";
import { Bar, Count } from "../kit/hero";
import { useText } from "../kit/i18n";
import { ChevronLeft, Coins, RefreshCw } from "../kit/icons";
import { Button, Failed, Skeleton } from "../kit/kit";
import type { MyPoints, Name, Standing } from "../model/types";
import { StandingNote } from "./StandingNote";
import { PointsLine } from "./WorkDelivery";
import "./employee.css";

/** The reader's own balance and strikes. News about a strike, a ban or work taken back opens this. */
export function PointsPage({ mine, standing, trouble, onRetry, onBack, tabs, toasts }: {
  mine: MyPoints | null;
  /** Undefined until they are read. */
  standing: Standing | null | undefined;
  trouble: Name | null;
  onRetry: () => void;
  onBack: () => void;
  tabs: ReactNode;
  toasts: ReactNode;
}) {
  const { t, l } = useText();
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => { page.current?.focus({ preventScroll: true }); page.current?.scrollIntoView({ block: "start" }); }, []);
  return (
    <div className="page points-page" ref={page} tabIndex={-1} role="group" aria-label={t("My points", "نقاطي")}>
      <Bar icon={<Coins size={24} />} title={t("My points", "نقاطي")}
        back={<Button kind="quiet" className="back" aria-label={t("Back to my work", "العودة إلى أعمالي")} icon={<ChevronLeft size={18} />} onClick={onBack}><span>{t("My work", "أعمالي")}</span></Button>}>{tabs}</Bar>
      {mine && trouble && (
        <p className="work-stale" role="status">{standing === undefined ? t("Any strikes you have could not be loaded.", "تعذّر تحميل إنذاراتك إن وُجدت.") : t("This could not be refreshed. You are seeing the last copy.", "تعذّر التحديث. ما تراه هو آخر نسخة.")}
          <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={onRetry}>{t("Try again", "حاول مرة أخرى")}</Button></p>
      )}
      {mine ? <p className="balance"><Count value={mine.balance} /><span>{t("points in your balance", "نقطة في رصيدك")}</span><small>{t("Recognition only. Points never change attendance, hours or pay.", "تقدير فقط. لا تؤثر النقاط في الحضور أو الساعات أو الراتب.")}</small></p>
        : !trouble && <div className="balance" role="status" aria-busy="true"><span className="sr">{t("Loading your points", "جارٍ تحميل نقاطك")}</span><Skeleton style={{ width: 190, height: 96, borderRadius: 16 }} /></div>}
      <StandingNote key={standing?.banned_since ?? "open"} standing={standing ?? null} at="page" />
      {mine ? <PointsLine mine={mine} /> : trouble && <Failed message={l(trouble)} onRetry={onRetry} />}
      {toasts}
    </div>
  );
}
