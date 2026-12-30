import type { ComponentProps } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  Bell,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  Download,
  Fingerprint,
  Image,
  ImagePlus,
  Inbox,
  LayoutGrid,
  Languages,
  ListTodo,
  LogOut,
  Plus,
  Send,
  Timer,
  UserRoundCog,
  X,
} from "lucide-react";

const icons = {
  "ri-fingerprint-line": Fingerprint,
  "ri-translate-line": Languages,
  "ri-add-line": Plus,
  "ri-arrow-down-s-line": ChevronDown,
  "ri-arrow-right-line": ArrowRight,
  "ri-arrow-right-up-line": ArrowUpRight,
  "ri-award-line": Award,
  "ri-calendar-check-line": CalendarCheck,
  "ri-calendar-event-line": CalendarDays,
  "ri-check-line": Check,
  "ri-close-line": X,
  "ri-download-2-line": Download,
  "ri-image-add-line": ImagePlus,
  "ri-image-line": Image,
  "ri-inbox-archive-line": Inbox,
  "ri-inbox-line": Inbox,
  "ri-layout-grid-line": LayoutGrid,
  "ri-logout-box-r-line": LogOut,
  "ri-notification-3-line": Bell,
  "ri-send-plane-line": Send,
  "ri-task-line": ListTodo,
  "ri-time-line": Clock,
  "ri-timer-line": Timer,
  "ri-user-settings-line": UserRoundCog,
};

export function WorkspaceIcon({ className = "", ...props }: ComponentProps<"svg">) {
  const name = className.match(/ri-[\w-]+/)?.[0] as keyof typeof icons | undefined;
  const Icon = name ? (icons[name] ?? Clock) : Clock;
  return (
    <Icon
      {...props}
      className={className.replace(/ri-[\w-]+/, "")}
      style={{ width: "1em", height: "1em", ...props.style }}
    />
  );
}
