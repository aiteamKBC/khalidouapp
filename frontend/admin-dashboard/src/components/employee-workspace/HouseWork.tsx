import { useMemo } from "react";
import { portalClient } from "@/features/auction-houses/api/portalClient";
import { EmployeeAuctions } from "@/features/auction-houses/employee/EmployeeAuctions";
import { useProfileLanguage } from "@/features/profile/components/ProfileLanguage";

/** Hosts the shared auction-house screens in the portal (spec 023). The language is the one the
 *  employee picked in the portal's Profile; it can be changed here too, and both stay the same. */
export default function HouseWork({
  token,
  dark,
  open = null,
}: {
  token: string;
  dark: boolean;
  open?: { taskId: string; at: number } | null;
}) {
  const client = useMemo(() => portalClient(token), [token]);
  const { language, setLanguage } = useProfileLanguage();
  return (
    <div>
      <div className="mb-2 flex justify-end gap-1" role="group" aria-label="Language / اللغة">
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
      <div className="overflow-clip rounded-xl border border-ew-line">
        <EmployeeAuctions client={client} lang={language} dark={dark} open={open} />
      </div>
    </div>
  );
}
