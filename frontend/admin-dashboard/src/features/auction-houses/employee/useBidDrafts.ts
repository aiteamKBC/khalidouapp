import { useCallback, useEffect, useRef, useState } from "react";
import { draftIsOver, fitDraft, type Draft } from "../model/auctions";
import { bidKeeper, indexedBidStore } from "../model/bid-drafts";
import type { AuctionDetail } from "../model/types";

const keeper = bidKeeper(indexedBidStore);

/** Half-written bids: in memory while these screens are open, and on this computer for the next time. */
export function useBidDrafts() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  /** Tasks whose draft came back from an earlier visit. */
  const [restored, setRestored] = useState<ReadonlySet<string>>(new Set());
  const touched = useRef(new Set<string>());
  const asked = useRef(new Set<string>());
  /** Who is reading, by task: a task that is gone sends no answer that says so. */
  const readers = useRef(new Map<string, string>());

  useEffect(() => {
    void keeper.sweep();
    const flush = () => void keeper.flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const unrestore = (id: string) =>
    setRestored((all) => (all.has(id) ? new Set([...all].filter((one) => one !== id)) : all));
  const change = useCallback((lot: AuctionDetail, draft: Draft) => {
    touched.current.add(lot.task_id);
    setDrafts((all) => ({ ...all, [lot.task_id]: draft }));
    keeper.save(lot, draft);
  }, []);
  const forget = useCallback((id: string) => {
    setDrafts(({ [id]: _gone, ...rest }) => rest);
    unrestore(id);
    touched.current.delete(id);
    const me = readers.current.get(id);
    if (me) void keeper.drop(me, id);
  }, []);
  /** Called with every answer about an auction: brings a draft back once, and drops it when no bid can follow.
   *  A ban may be lifted, so it keeps the draft. */
  const follow = useCallback(
    (lot: AuctionDetail) => {
      const id = lot.task_id;
      readers.current.set(id, lot.me.id);
      if (draftIsOver(lot)) return forget(id);
      if (asked.current.has(id)) return;
      asked.current.add(id);
      void keeper.load(lot).then((kept) => {
        const draft = kept && fitDraft(kept, lot);
        // Whatever was typed meanwhile is newer.
        if (!draft || touched.current.has(id)) return;
        setDrafts((all) => ({ ...all, [id]: draft }));
        setRestored((all) => new Set(all).add(id));
      });
    },
    [forget],
  );
  return { drafts, restored, change, forget, follow };
}
