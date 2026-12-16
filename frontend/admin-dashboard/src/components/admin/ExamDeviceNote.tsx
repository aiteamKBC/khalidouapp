// Spec 022: the exam device note under a computer's employee (Devices list
// and device detail). Marked = this computer; "only computer" = his one active
// computer; unchosen = he has several and HR has not marked one (warning).
import { EXAM_DEVICE_TEXT, examDeviceNote } from "@/lib/exam-device";
import type { Device } from "@/types";

const chip = "mt-1 w-fit rounded px-1.5 py-0.5 text-xs font-semibold";

export function ExamDeviceNote({
  device,
}: {
  device: Pick<Device, "examDeviceMarked" | "active" | "employeeExamDevice">;
}) {
  const note = examDeviceNote(device);
  if (note === "marked")
    return <div className={`${chip} bg-primary/10 text-primary`}>{EXAM_DEVICE_TEXT.marked}</div>;
  if (note === "only")
    return <div className="mt-0.5 text-xs text-muted-foreground">{EXAM_DEVICE_TEXT.only}</div>;
  if (note === "unchosen")
    return (
      <div
        className={`${chip} bg-warning/15 text-warning-foreground`}
        title="This employee has two or more active computers. Mark one as the exam device; until then exams open only with an HR code."
      >
        {EXAM_DEVICE_TEXT.unchosen}
        {device.employeeExamDevice ? ` (${device.employeeExamDevice.activeDevices})` : ""}
      </div>
    );
  return null;
}
