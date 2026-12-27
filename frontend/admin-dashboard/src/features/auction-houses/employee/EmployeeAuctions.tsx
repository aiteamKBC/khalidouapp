import { useCallback, useEffect, useRef, useState } from "react";
import { useText } from "../kit/i18n";
import { AuctionRoot, Choice, Toasts, useNotices } from "../kit/kit";
import { explain } from "../model/errors";
import type { EmployeeClient, Lang } from "../model/types";
import { AuctionsView } from "./AuctionsView";
import { MyWork } from "./MyWork";

/** A task to open, from a notification. `at` makes the same task open again. */
export type OpenRequest = { taskId: string; at: number };

/** The employee's auction-house screens, the same in the portal and in the desktop window. */
export function EmployeeAuctions({ client, lang, dark, open = null }: {
  client: EmployeeClient; lang: Lang; dark: boolean; open?: OpenRequest | null;
}) {
  return <AuctionRoot lang={lang} dark={dark}><Screens client={client} open={open} /></AuctionRoot>;
}

type View = "work" | "auctions";
/** The host keeps its last request while these screens come and go; each one is followed once. */
let followed = 0;

/** Both views stay mounted, so a filter, an open auction or a half-written bid survives switching. */
function Screens({ client, open }: { client: EmployeeClient; open: OpenRequest | null }) {
  const { t, l } = useText();
  const { items, notify, dismiss } = useNotices();
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("work");
  const [auctionId, setAuctionId] = useState<string | null>(null);
  const [wanted, setWanted] = useState<{ taskId: string } | null>(null);
  const [work, setWork] = useState<number | null>(null);
  const [bids, setBids] = useState<number | null>(null);

  // A notification may be older than the answer, so the server says where the task is now.
  const asked = useRef(0);
  const go = async (taskId: string) => {
    const mine = ++asked.current;
    try {
      const place = await client.place(taskId);
      if (mine !== asked.current) return;
      if (place.view === "work") {
        setWanted({ taskId });
        setView("work");
      } else if (place.view === "auction") {
        setAuctionId(taskId);
        setView("auctions");
      } else {
        notify({ title: t("This is no longer available to you", "لم يعد هذا متاحًا لك"), body: t("It may have gone to someone else, been archived, or closed.", "ربما أُسندت المهمة إلى شخص آخر أو أُرشفت أو أُغلق مزادها.") });
      }
    } catch (error) {
      if (mine === asked.current) notify({ title: t("The task was not opened", "تعذّر فتح المهمة"), body: l(explain(error)), bad: true });
    }
  };
  useEffect(() => {
    if (!open || open.at === followed) return;
    followed = open.at;
    void go(open.taskId);
    // Only a new request opens something.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.at, open?.taskId]);

  const choose = useCallback((next: View) => {
    setView(next);
    // The tabs sit in each view's own bar, so the one just pressed is now hidden.
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-view="${next}"] .view-tabs [aria-pressed="true"]`)?.focus());
  }, []);
  const tab = (name: string, count: number | null) => <>{name}{count !== null && count > 0 && <span className="view-count num">{count}</span>}</>;
  const tabs = (
    <div className="view-tabs">
      <Choice label={t("Choose a view", "اختيار القسم")} value={view} onChange={choose}
        options={[{ value: "work", label: tab(t("My work", "أعمالي"), work) }, { value: "auctions", label: tab(t("Auctions", "المزادات"), bids) }]} />
    </div>
  );
  const toasts = <Toasts items={items} onDismiss={dismiss} />;
  return (
    <div ref={root}>
      <div data-view="work" hidden={view !== "work"}>
        <MyWork client={client} active={view === "work"} wanted={wanted} tabs={tabs} toasts={view === "work" && toasts} notify={notify} onCount={setWork} />
      </div>
      <div data-view="auctions" hidden={view !== "auctions"}>
        <AuctionsView client={client} active={view === "auctions"} auctionId={auctionId} onAuction={setAuctionId} onWork={(taskId) => void go(taskId)}
          tabs={tabs} toasts={view === "auctions" && toasts} notify={notify} onCount={setBids} />
      </div>
    </div>
  );
}
