import { useCallback, useEffect, useMemo, useState } from "react";
import { EmployeeAuctions, type OpenRequest } from "../../../../admin-dashboard/src/features/auction-houses/employee/EmployeeAuctions";
import type { EmployeeStatus } from "../../../../admin-dashboard/src/features/auction-houses/model/types";
import { useT } from "../../i18n";
import { LanguageToggle } from "../pages/Spec022Common";
import { createAuctionClient } from "./auctionClient";
import { ManageHouses } from "./ManageHouses";
import "./work.css";

const STATUS_EVERY = 60_000;

/** The shared employee screens inside the tracker. Loaded only when Work is opened. `open` is the task a
 *  notification named; a new `at` opens it again. Whoever manages houses with this same sign-in has the
 *  managers' screens here too. */
export default function WorkView({ dark, open = null }: { dark: boolean; open?: OpenRequest | null }) {
  const { language } = useT();
  const host = window.khaliduo;
  const client = useMemo(() => (host ? createAuctionClient(host) : null), [host]);
  const [status, setStatus] = useState<EmployeeStatus | null>(null);
  const [managing, setManaging] = useState(false);
  const read = useCallback(() => {
    // A failed read keeps the last answer: the button stays while the connection is away.
    client?.status().then(setStatus, () => undefined);
  }, [client]);
  useEffect(() => {
    if (managing) return;
    read();
    const timer = setInterval(read, STATUS_EVERY);
    return () => clearInterval(timer);
  }, [read, managing]);
  // Something else was asked for, such as a task from a notification.
  const wanted = open?.at;
  useEffect(() => {
    if (wanted) setManaging(false);
  }, [wanted]);
  const manages = status?.enabled ? status.manages : null;
  const waiting = manages ? manages.unread_count + manages.review_count + manages.request_count : 0;
  const name = language === "ar" ? "إدارة الدور" : "Manage houses";
  return (
    <section className={`work-view${managing ? " is-managing" : ""}`}>
      {managing && (
        <ManageHouses lang={language} dark={dark} me={status?.employee_id ?? "me"} onBack={() => setManaging(false)} />
      )}
      {/* Kept as it was, so coming back finds the same screen. */}
      <div className="work-own" hidden={managing}>
        <div className="work-top" dir={language === "ar" ? "rtl" : "ltr"}>
          <button type="button" className="work-manage" onClick={() => void host?.openEmployeeDashboard("work-requests")}>Work requests ↗</button>
          <button type="button" className="work-manage" onClick={() => void host?.openEmployeeDashboard("work-tests")}>My tests ↗</button>
          {manages && (
            <button type="button" className="work-manage" lang={language} onClick={() => setManaging(true)}>
              {name}
              {waiting > 0 && (
                <span className="work-manage-count">
                  <span aria-hidden="true">{waiting}</span>
                  <span className="sr">{language === "ar" ? `بانتظارك: ${waiting}` : `${waiting} waiting for you`}</span>
                </span>
              )}
            </button>
          )}
          <LanguageToggle />
        </div>
        {client && <EmployeeAuctions client={client} lang={language} dark={dark} open={open} onInbox={area => void host?.openEmployeeDashboard(area === "test" ? "work-tests" : "work-requests")} address="hash" />}
      </div>
    </section>
  );
}
