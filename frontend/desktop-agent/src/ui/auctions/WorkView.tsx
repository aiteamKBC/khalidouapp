import { useMemo } from "react";
import { EmployeeAuctions } from "../../../../admin-dashboard/src/features/auction-houses/employee/EmployeeAuctions";
import { useT } from "../../i18n";
import { LanguageToggle } from "../pages/Spec022Common";
import { createAuctionClient } from "./auctionClient";
import "./work.css";

/** The shared employee screens inside the tracker. Loaded only when Work is opened. */
export default function WorkView({ dark, open = null }: { dark: boolean; open?: { taskId: string; at: number } | null }) {
  const { language } = useT();
  const host = window.khaliduo;
  const client = useMemo(() => (host ? createAuctionClient(host) : null), [host]);
  return (
    <section className="work-view">
      <LanguageToggle />
      {client && <EmployeeAuctions client={client} lang={language} dark={dark} open={open} />}
    </section>
  );
}
