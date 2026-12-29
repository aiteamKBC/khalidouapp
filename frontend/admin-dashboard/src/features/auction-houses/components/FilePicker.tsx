import { useState } from "react";
import { useText } from "../kit/i18n";
import { Paperclip, X } from "../kit/icons";
import { pickFiles } from "../model/task-form";
import { fileSize } from "../model/work";
import { Group } from "./form-parts";

/** Files that travel with a new request. What does not fit is named, so nothing is dropped in silence. */
export function FilePicker({
  label,
  error,
  files,
  onChange,
}: {
  label: string;
  error?: string;
  files: File[];
  onChange: (files: File[]) => void;
}) {
  const { t } = useText();
  const [left, setLeft] = useState<Omit<ReturnType<typeof pickFiles>, "files">>({
    big: [],
    empty: [],
    extra: [],
  });
  const add = (picked: File[]) => {
    const { files: fit, ...dropped } = pickFiles(files, picked);
    setLeft(dropped);
    onChange(fit);
  };
  const names = (all: string[]) => all.join(t(", ", "، "));
  return (
    <Group
      label={label}
      error={error}
      hint={t("Up to 20 files, 20 MB each.", "حتى 20 ملفًا، 20 ميجابايت لكل ملف.")}
    >
      <div className="files">
        <label className="btn btn-plain file">
          <Paperclip size={16} />
          {t("Add photos or files", "أضف صورًا أو ملفات")}
          <input
            type="file"
            multiple
            onChange={(event) => {
              add([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
        </label>
        {files.length > 0 && (
          <ul>
            {files.map((file, i) => (
              <li key={`${file.name}-${i}`}>
                <Paperclip size={14} />
                <bdi>{file.name}</bdi>
                <small>
                  <bdi>{fileSize(file.size)}</bdi>
                </small>
                <button
                  type="button"
                  className="icon"
                  aria-label={t(`Remove ${file.name}`, `إزالة ${file.name}`)}
                  onClick={() => onChange(files.filter((_, k) => k !== i))}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {left.big.length > 0 && (
        <p className="field-error" role="alert">
          {t(
            `Not added, larger than 20 MB: ${names(left.big)}`,
            `لم تُضف لأنها أكبر من 20 ميجابايت: ${names(left.big)}`,
          )}
        </p>
      )}
      {left.empty.length > 0 && (
        <p className="field-error" role="alert">
          {t(
            `Not added, empty files: ${names(left.empty)}`,
            `لم تُضف لأنها ملفات فارغة: ${names(left.empty)}`,
          )}
        </p>
      )}
      {left.extra.length > 0 && (
        <p className="field-error" role="alert">
          {t(
            `Not added, a request takes 20 files: ${names(left.extra)}`,
            `لم تُضف لأن الحد 20 ملفًا للطلب: ${names(left.extra)}`,
          )}
        </p>
      )}
    </Group>
  );
}
