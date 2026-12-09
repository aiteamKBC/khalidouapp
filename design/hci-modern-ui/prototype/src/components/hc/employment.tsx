import { BadgeCheck, Plane, UserMinus } from "lucide-react";

import type { EmploymentStatus } from "@/lib/hc/types";

import { Pill } from "./ui";

export const EMPLOYMENT_LABEL: Record<EmploymentStatus, string> = {
  active: "Active",
  on_leave: "On leave",
  former: "Former employee",
};

export function EmploymentPill({ status }: { status: EmploymentStatus }) {
  if (status === "active")
    return (
      <Pill tone="success" icon={BadgeCheck}>
        Active
      </Pill>
    );
  if (status === "on_leave")
    return (
      <Pill tone="warning" icon={Plane}>
        On leave
      </Pill>
    );
  return (
    <Pill tone="neutral" icon={UserMinus}>
      Former employee
    </Pill>
  );
}
