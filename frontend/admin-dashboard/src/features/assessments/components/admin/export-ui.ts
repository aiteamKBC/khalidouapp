// Spec 018: non-component helper shared by ExportDialog and ExportsPanel.
import { toast } from "sonner";
import { fileNameFromDisposition } from "../../model/downloads";
import { exportErrorText, fallbackExportFileName, type ExportJob } from "../../model/exports";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useExportActions } from "../../queries/exports";
import { downloadBlob } from "./admin-ui";

/** Fetch a ready job's file and save it under the server's name. */
export function useSaveExport() {
  const { download } = useExportActions();
  const save = (job: ExportJob) =>
    download.mutate(job, {
      onSuccess: ({ blob, contentDisposition }) => {
        const name =
          fileNameFromDisposition(contentDisposition) ??
          job.file_name ??
          fallbackExportFileName(job.format, new Date(job.created_at));
        downloadBlob(blob, name);
      },
      onError: (error) =>
        toast.error(
          exportErrorText(
            errorCode(error),
            errorMessage(error, "The file couldn't be downloaded. Try again."),
          ),
        ),
    });
  return {
    save,
    savingId: download.isPending ? download.variables?.id : undefined,
  };
}
