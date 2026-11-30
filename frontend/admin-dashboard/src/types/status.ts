import type {
  DeviceStatus,
  EmployeeStatus,
  TeamStatus,
  TimeAdjustmentStatus,
  UserStatus,
} from "@/types";

export type AnyStatus =
  | EmployeeStatus
  | DeviceStatus
  | TeamStatus
  | UserStatus
  | TimeAdjustmentStatus
  | "invited"
  | "app_pending"
  | "expired"
  | "revoked"
  | "complete"
  | "draft"
  | "needs_review"
  | "paid"
  | "in_progress"
  | "missing"
  | "present"
  | "late"
  | "left_early"
  | "not_started"
  | "absent"
  | "approved_leave"
  | "off_day"
  | "worked_off_day";
