// Spec 022: "Mark as exam device" confirmation (Devices list and device
// detail). HR or a general admin only (the caller gates the button; the server
// checks again). Save errors stay in the dialog; success refreshes the lists.
import { useAdminText } from "@/i18n/admin-text";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { markExamDevice } from "@/api/devices";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/admin/alert-dialog";
import { markExamDeviceCopy, markExamDeviceError } from "@/lib/exam-device";

export function MarkExamDeviceDialog({
  device,
  employeeName,
  close,
}: {
  /** The computer to mark; null keeps the dialog closed. */
  device: { id: string; name: string } | null;
  employeeName: string | null | undefined;
  close: () => void;
}) {
  const tx = useAdminText();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (id: string) => markExamDevice(id),
    onSuccess: async () => {
      if (device) toast.success(markExamDeviceCopy(device.name, employeeName).done);
      close();
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
      await queryClient.invalidateQueries({ queryKey: ["device"] });
    },
  });
  const copy = device ? markExamDeviceCopy(device.name, employeeName) : null;
  return (
    <AlertDialog
      open={device !== null}
      onOpenChange={(open) => {
        if (open || mutation.isPending) return;
        mutation.reset();
        close();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        {mutation.isError ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {markExamDeviceError(mutation.error)}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={mutation.isPending}>{tx("Cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={mutation.isPending}
            onClick={(event) => {
              // Stay open until the server answers, so an error shows here.
              event.preventDefault();
              if (device) mutation.mutate(device.id);
            }}
          >
            {mutation.isPending ? tx("Marking…") : copy?.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
