import { useEffect, useRef, useState } from "react";
import { AuctionRoot, Button, Failed, Skeleton } from "../../../../admin-dashboard/src/features/auction-houses/kit/kit";
import { useText } from "../../../../admin-dashboard/src/features/auction-houses/kit/i18n";
import { ArrowLeft } from "../../../../admin-dashboard/src/features/auction-houses/kit/icons";
import { lastLook, rememberLook } from "../../../../admin-dashboard/src/features/auction-houses/kit/column-look";
import type { Lang } from "../../../../admin-dashboard/src/features/auction-houses/model/types";
import { managerPlace } from "../../../electron/services/managerViewPolicy.ts";

type Guest = HTMLElement & { reload: () => void };
/** A connection that dies half way gives no event at all, so an opening that takes this long has failed. */
const OPENING_LIMIT_MS = 45_000;
type Moved = Event & { url: string; isMainFrame?: boolean };

/** The managers' screens of the portal, inside this window. "Back to my portal" in there leads back to Work. */
export function ManageHouses({ lang, dark, me, onBack }: { lang: Lang; dark: boolean; me: string; onBack: () => void }) {
  return (
    <AuctionRoot lang={lang} dark={dark}>
      <Screens lang={lang} me={`manager:${me}`} onBack={onBack} />
    </AuctionRoot>
  );
}

function Screens({ lang, me, onBack }: { lang: Lang; me: string; onBack: () => void }) {
  const { t } = useText();
  // A new try is a new guest: nothing of the failed one stays.
  const [turn, setTurn] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<"opening" | "open" | "failed">("opening");
  const [refused, setRefused] = useState(false);
  const guest = useRef<Guest>(null);
  useEffect(() => window.khaliduo?.onAuctionManageRefused(() => setRefused(true)), []);
  const latest = useRef({ lang, onBack });
  useEffect(() => { latest.current = { lang, onBack }; });
  useEffect(() => {
    const view = guest.current;
    if (!view) return;
    let gone = false, asked = false, inside = false;
    const late = setTimeout(() => setState((now) => (now === "opening" ? "failed" : now)), OPENING_LIMIT_MS);
    const ready = async () => {
      if (asked) return;
      asked = true;
      const result = await window.khaliduo?.auctionManage({ language: latest.current.lang, look: lastLook(me) });
      if (!gone && !result?.success) setState("failed");
    };
    const moved = (event: Event) => {
      const { url, isMainFrame } = event as Moved;
      if (isMainFrame === false) return;
      if (managerPlace(url) === "houses") {
        inside = true;
        setState("open");
        const look = new URL(url).searchParams.get("show");
        if (look === "cards" || look === "list") rememberLook(me, look);
      } else if (inside) {
        inside = false;
        // Not inside its own event: the guest is taken away with everything it is still doing.
        setTimeout(() => { if (!gone) latest.current.onBack(); });
      }
    };
    const failed = (event: Event) => {
      // -3 is a load that another one replaced.
      if ((event as Event & { errorCode?: number; isMainFrame?: boolean }).errorCode !== -3 && (event as Moved).isMainFrame) setState("failed");
    };
    const crashed = () => setState("failed");
    // The page closed itself: there is nothing left in here to look at.
    const closed = () => setTimeout(() => { if (!gone) latest.current.onBack(); });
    view.addEventListener("dom-ready", ready);
    view.addEventListener("did-navigate", moved);
    view.addEventListener("did-navigate-in-page", moved);
    view.addEventListener("did-fail-load", failed);
    view.addEventListener("render-process-gone", crashed);
    view.addEventListener("close", closed);
    return () => {
      gone = true;
      clearTimeout(late);
      view.removeEventListener("dom-ready", ready);
      view.removeEventListener("did-navigate", moved);
      view.removeEventListener("did-navigate-in-page", moved);
      view.removeEventListener("did-fail-load", failed);
      view.removeEventListener("render-process-gone", crashed);
      view.removeEventListener("close", closed);
    };
  }, [turn, me]);
  const back = (
    <Button kind="quiet" className="back" icon={<ArrowLeft size={16} className="flip" />} onClick={onBack}>
      <span>{t("Back to my work", "العودة إلى أعمالي")}</span>
    </Button>
  );
  return (
    <div className="manage-houses" data-state={state}>
      {state === "failed" ? (
        <div className="manage-note">
          <h1 className="sr">{t("Manage houses", "إدارة الدور")}</h1>
          <Failed
            message={t("The managers' screens did not open. Check your connection and try again.", "لم تُفتح شاشات الإدارة. تحقق من اتصالك ثم حاول مرة أخرى.")}
            onRetry={() => { setState("opening"); setTurn(crypto.randomUUID()); }}
          />
          <p className="mid">{back}</p>
        </div>
      ) : (
        <>
          {state === "opening" && (
            <div className="manage-note" role="status">
              <Skeleton style={{ width: 220, marginBottom: 12 }} />
              {t("Opening the houses you manage", "جارٍ فتح الدور التي تديرها")}
              {back}
            </div>
          )}
          {refused && (
            <div className="manage-refused" role="status">
              <span>{t("Links and files open only in the browser. Open your portal there and go to Manage houses.", "تُفتح الروابط والملفات في المتصفح فقط. افتح بوابتك هناك ثم انتقل إلى إدارة الدور.")}</span>
              <Button kind="quiet" onClick={() => setRefused(false)}>{t("Close", "إغلاق")}</Button>
            </div>
          )}
          {/* With popups allowed the main process hears of a link that wants a window. It always refuses, and says so. */}
          <webview key={turn} allowpopups={"true" as unknown as boolean} ref={guest} src="about:blank" partition={`houses-${turn}`} title={t("Manage houses", "إدارة الدور")} />
        </>
      )}
    </div>
  );
}
