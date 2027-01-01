import { EmployeePanel } from "@/features/auction-houses/flow/EmployeePanel";
import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { LayoutGrid } from "lucide-react";
import { managePortalHouses } from "@/features/auction-houses/api/portal-manager";
import { portalClient } from "@/features/auction-houses/api/portalClient";
import {
  EmployeeAuctions,
  type OpenRequest,
} from "@/features/auction-houses/employee/EmployeeAuctions";
import { useProfileLanguage } from "@/features/profile/components/ProfileLanguage";

/** Hosts the shared auction-house screens in the portal (spec 023). The language is the one the
 *  employee picked in the portal's Profile; it can be changed here too, and both stay the same. */
export default function HouseWork({
  token,
  dark,
  open = null,
  manages = null,
}: {
  token: string;
  dark: boolean;
  open?: OpenRequest | null;
  /** For a house manager who has no dashboard account: what waits for them there. */
  manages?: { waiting: number } | null;
}) {
  const [tab, show] = useState("");
  const client = useMemo(() => portalClient(token), [token]);
  const { language, setLanguage } = useProfileLanguage();
  const navigate = useNavigate();
  const manage = () => {
    managePortalHouses(true);
    void navigate({ to: "/auction-houses" });
  };
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-end gap-3">
        {manages && (
          <button
            type="button"
            lang={language}
            dir={language === "ar" ? "rtl" : "ltr"}
            onClick={manage}
            className="mr-auto inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-ew-line bg-ew-bg-2 px-4 text-[14px] font-semibold text-ew-ink transition-colors hover:border-ew-ink"
          >
            <LayoutGrid size={16} aria-hidden="true" />
            {language === "ar" ? "إدارة الدور" : "Manage houses"}
            {manages.waiting > 0 && (
              <span className="rounded-full bg-ew-ink px-2 py-0.5 text-[12px] tabular-nums text-ew-bg-2">
                <span aria-hidden="true">{manages.waiting}</span>
                <span className="sr-only">
                  {language === "ar"
                    ? `بانتظارك: ${manages.waiting}`
                    : `${manages.waiting} waiting for you`}
                </span>
              </span>
            )}
          </button>
        )}
        <div className="flex gap-1" role="group" aria-label="Language / اللغة">
          {(["en", "ar"] as const).map((one) => (
            <button
              key={one}
              type="button"
              lang={one}
              aria-pressed={language === one}
              onClick={() => setLanguage(one)}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-[12.5px] font-semibold transition-colors ${
                language === one ? "bg-ew-bg-2 text-ew-ink" : "text-ew-muted hover:bg-ew-bg-2"
              }`}
            >
              {one === "en" ? "English" : "العربية"}
            </button>
          ))}
        </div>
      </div>
      <EmployeePanel token={token} tab={tab} show={show} />
      <div className="overflow-clip rounded-xl border border-ew-line">
        <EmployeeAuctions onInbox={show} client={client} lang={language} dark={dark} open={open} />
      </div>
    </div>
  );
}
