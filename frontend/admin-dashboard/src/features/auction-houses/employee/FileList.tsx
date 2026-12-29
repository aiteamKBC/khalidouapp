import { useState, type ReactNode } from "react";
import { useText } from "../kit/i18n";
import { FileText } from "../kit/icons";
import type { Notice } from "../kit/kit";
import { explain } from "../model/errors";
import type { HouseBadge } from "../model/types";
import { fileSize } from "../model/work";

type Listed = { id: string; file_name: string; size_bytes: number };

/** Files that can be opened or saved, one at a time. A failure names its file. */
export function FileList<F extends Listed>({
  files,
  open,
  notify,
  house,
  note,
}: {
  files: F[];
  open: (file: F) => Promise<void>;
  notify: (notice: Omit<Notice, "id">) => void;
  house: HouseBadge;
  note?: (file: F) => ReactNode;
}) {
  const { t, l } = useText();
  const [opening, setOpening] = useState<string | null>(null);
  const start = async (file: F) => {
    if (opening) return;
    setOpening(file.id);
    try {
      await open(file);
    } catch (error) {
      notify({
        title: t(`${file.file_name} was not opened`, `تعذّر فتح ${file.file_name}`),
        body: l(explain(error)),
        house,
        bad: true,
      });
    }
    setOpening(null);
  };
  return (
    <ul className="task-files">
      {files.map((file) => (
        <li key={file.id}>
          <button type="button" onClick={() => void start(file)} aria-busy={opening === file.id}>
            <FileText size={18} />
            <span>
              <strong dir="auto">{file.file_name}</strong>
              <small>
                {opening === file.id ? (
                  t("Opening…", "جارٍ الفتح…")
                ) : (
                  <>
                    <bdi>{fileSize(file.size_bytes)}</bdi>
                    {note?.(file)}
                  </>
                )}
              </small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
