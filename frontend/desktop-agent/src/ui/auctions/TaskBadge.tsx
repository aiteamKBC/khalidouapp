import { useEffect, useState } from "react";
import { createAuctionClient } from "./auctionClient";

export function TaskBadge({ open }: { open: () => void }) {
  const [points, setPoints] = useState<number | null>(null);
  useEffect(() => {
    if (!window.khaliduo) return;
    const client = createAuctionClient(window.khaliduo);
    let live = true,
      busy = false;
    const read = async () => {
      if (!live || busy || document.hidden || !navigator.onLine) return;
      busy = true;
      try {
        const data = await client.taskBalance();
        if (live) setPoints(data.balance);
      } catch {
        if (live) setPoints(null);
      } finally {
        busy = false;
      }
    };
    void read();
    const refresh = window.setInterval(read, 300000);
    window.addEventListener("online", read);
    return () => {
      live = false;
      clearInterval(refresh);
      window.removeEventListener("online", read);
    };
  }, []);
  return (
    <button
      type="button"
      className="app-nav-btn text-[11px] font-semibold"
      title="Approved task points · View history"
      onClick={open}
    >
      {points ?? "—"} pts
    </button>
  );
}
