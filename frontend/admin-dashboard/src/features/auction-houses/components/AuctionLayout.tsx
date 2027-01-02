import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "@tanstack/react-router";
import { NotFoundPage } from "@/components/layout/NotFoundPage";
import { usePortalManager, useSectionLanguage } from "../api/portal-manager";
import { useText } from "../kit/i18n";
import { ManagerHelp } from "../guide/ManagerHelp";
import {
  AuctionRoot,
  Button,
  Empty,
  Failed,
  Skeleton,
  Toasts,
  useNotices,
  type Notice,
} from "../kit/kit";
import { entryTo } from "../model/access";
import { explain, isMissing } from "../model/messages";
import type { AdminStatus } from "../model/types";
import { useAuctionStatus } from "../queries/houses";
import { PortalFrame, PortalMissing, usePortalLook } from "./PortalFrame";
import { useDark } from "./use-dark";
// Every dashboard page needs these, whichever one is opened first. The page's own part comes last, so it wins.
import "../kit/lots.css";
import "../kit/shares.css";
import "../kit/auctions.css";
import "../performance/performance.css";
import "../kit/routines.css";
import "../kit/strikes.css";
import "../review/review.css";
import "../employee/employee.css";
import "./auction.css";
import "./people.css";

type Shared = {
  status: AdminStatus;
  notices: Notice[];
  notify: (notice: Omit<Notice, "id">) => void;
  dismiss: (id: number) => void;
};
const Context = createContext<Shared | null>(null);

/** What every auction-house screen in the dashboard shares. Results of an action survive a change of screen. */
export function useAuction(): Shared {
  const value = useContext(Context);
  if (!value) throw new Error("Auction house screens live inside AuctionLayout.");
  return value;
}

/** The frame of the section: colours, language, access and notices. While the feature is off for this
 *  account the address says what any unknown one says. Someone who only accepts work has the
 *  review page and no other. */
export function AuctionLayout({ children }: { children: ReactNode }) {
  const token = usePortalManager();
  return token ? (
    <FromPortal token={token}>{children}</FromPortal>
  ) : (
    <InDashboard>{children}</InDashboard>
  );
}
const InDashboard = ({ children }: { children: ReactNode }) => (
  <Section dark={useDark()}>{children}</Section>
);
/** The same screens for a house manager who came from the employee portal, in the portal's colours. */
const FromPortal = ({ token, children }: { token: string; children: ReactNode }) => (
  <Section {...usePortalLook(token)} portal>
    {children}
  </Section>
);

function Section({
  dark,
  style,
  portal = false,
  children,
}: {
  dark: boolean;
  style?: CSSProperties;
  portal?: boolean;
  children: ReactNode;
}) {
  const { language } = useSectionLanguage();
  const status = useAuctionStatus(true, true);
  const pathname = useLocation({ select: (place) => place.pathname });
  const { items, notify, dismiss } = useNotices();
  const entry = status.data && entryTo(status.data, pathname);
  // Drawn, not thrown: the router reports a thrown one as an error of this component.
  if (entry?.kind === "missing" && !portal) return <NotFoundPage />;
  if (entry?.kind === "reviews")
    return (
      <Navigate
        to="/auction-houses/reviews"
        search={entry.task ? { task: entry.task } : {}}
        replace
      />
    );
  const page = (
    <>
      {entry?.kind === "missing" ? (
        <PortalMissing />
      ) : status.data ? (
        <Context.Provider value={{ status: status.data, notices: items, notify, dismiss }}>
          {children}
        </Context.Provider>
      ) : (
        <div className="page" aria-busy={status.isPending}>
          <PageName />
          {status.isPending ? (
            <PageLoading />
          ) : (
            <div className="page-alone">
              <FailedWith error={status.error} onRetry={() => void status.refetch()} />
            </div>
          )}
        </div>
      )}
    </>
  );
  return (
    <AuctionRoot lang={language} dark={dark} style={style} dashboard>
      {portal ? <PortalFrame status={status.data}>{page}</PortalFrame> : page}
      <Toasts items={items} onDismiss={dismiss} />
    </AuctionRoot>
  );
}

/** A page with nothing on it yet still says which page it is. */
const PageName = () => {
  const { t } = useText();
  return <h1 className="sr">{t("Auction houses", "دور المزادات")}</h1>;
};

const PageLoading = () => {
  const { t } = useText();
  return (
    <p className="page-alone hint mid" role="status">
      <Skeleton style={{ width: 220, marginBottom: 12 }} />
      {t("Opening auction houses", "جارٍ فتح دور المزادات")}
    </p>
  );
};

/** The failure state, in words this person can act on. */
export function FailedWith({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { l } = useText();
  return <Failed message={l(explain(error))} onRetry={onRetry} />;
}

/** The same for a whole page. When the thing itself is gone, trying again cannot help, so the only way is on. */
export function PageFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t, l } = useText();
  const out = (kind: string) => (
    <Link to="/auction-houses" className={`btn ${kind}`}>
      {t("See your houses", "عرض دورك")}
    </Link>
  );
  if (isMissing(error))
    return (
      <div role="alert">
        <Empty
          art="torn"
          title={t("No longer available", "لم يعد متاحًا")}
          action={out("btn-solid")}
        >
          {l(explain(error))}
        </Empty>
      </div>
    );
  return (
    <>
      <FailedWith error={error} onRetry={onRetry} />
      <p className="mid">{out("btn-quiet")}</p>
    </>
  );
}

/** One button that switches the language and says so in the other language. Help stands beside it on every screen. */
export function LanguageButton() {
  const { language, setLanguage } = useSectionLanguage();
  const portal = usePortalManager();
  if (!portal) return <ManagerHelp />;
  const next = language === "ar" ? "en" : "ar";
  return (
    <>
      <ManagerHelp />
      <Button kind="quiet" lang={next} onClick={() => setLanguage(next)}>
        {next === "ar" ? "العربية" : "English"}
      </Button>
    </>
  );
}

/** Notices inside an open panel. The panel covers the page, so the page's own notices sit behind it. */
export function PanelNotices() {
  const { notices, dismiss } = useAuction();
  return <Toasts items={notices} onDismiss={dismiss} />;
}
