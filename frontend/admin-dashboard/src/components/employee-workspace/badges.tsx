import type { RequestStatus } from "@/components/employee-workspace/model";

const requestStyles: Record<RequestStatus, string> = {
  Approved: "bg-ew-ok-2 text-ew-ok",
  Pending: "bg-ew-warn-2 text-ew-warn",
  Rejected: "bg-ew-bad-2 text-ew-bad",
  Cancelled: "bg-ew-bg-2 text-ew-muted",
};

export function RequestStatusTag({ status }: { status: RequestStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-[3px] text-[11px] font-semibold whitespace-nowrap ${requestStyles[status]}`}
    >
      {status}
    </span>
  );
}

export function CountChip({ counted }: { counted: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-[2px] text-[10px] font-semibold tracking-wide whitespace-nowrap ${
        counted ? "bg-ew-ok-2 text-ew-ok" : "bg-ew-bg-2 text-ew-muted"
      }`}
    >
      {counted ? "COUNTED" : "NOT COUNTED"}
    </span>
  );
}
