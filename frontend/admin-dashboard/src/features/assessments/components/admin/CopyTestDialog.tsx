import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import { Input } from "@/components/ui/input";
import type { TestDetail } from "../../model/admin-types";
import { CONTENT_WITHHELD_TEXT } from "../../model/admin-labels";
import { errorCode, errorMessage } from "../../queries/admin-common";
import { useCopyTest } from "../../queries/admin-bank";
import { Field } from "./AdminParts";

export const CODE_PATTERN = /^[A-Z][A-Z0-9_-]*$/;

/** Copy any bank test into a new draft. The copy needs its own code. */
export function CopyTestDialog({
  source,
  close,
  copied,
}: {
  source: { instrument_id: string; code: string; title: string };
  close: () => void;
  copied: (detail: TestDetail) => void;
}) {
  const tx = useAdminText();
  const copy = useCopyTest();
  const [code, setCode] = useState(`${source.code}-COPY`.slice(0, 40));
  const [title, setTitle] = useState(source.title);
  const codeError =
    code && !CODE_PATTERN.test(code)
      ? tx("Capital letters, digits, - and _ only, starting with a letter.")
      : null;
  const submit = () =>
    copy.mutate(
      {
        id: source.instrument_id,
        body: { code, ...(title.trim() ? { title: title.trim() } : {}) },
      },
      { onSuccess: copied },
    );
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {tx("Copy")} {source.code}
          </DialogTitle>
          <DialogDescription>
            {tx(
              "The copy is a new draft that you wrote. Answer keys come along only if you may see the original's keys.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx("New code")} htmlFor="copy-code" error={codeError}>
            <Input
              id="copy-code"
              value={code}
              maxLength={40}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </Field>
          <Field label={tx("Title")} htmlFor="copy-title">
            <Input
              id="copy-title"
              value={title}
              maxLength={240}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
        </div>
        {copy.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorCode(copy.error) === "BANK_TEST_WITHHELD"
              ? CONTENT_WITHHELD_TEXT
              : errorCode(copy.error) === "ASSESSMENT_CODE_EXISTS"
                ? tx("A test with this code already exists. Choose another code.")
                : errorMessage(copy.error, tx("Couldn't copy the test."))}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Cancel")}
          </Button>
          <Button disabled={!CODE_PATTERN.test(code)} loading={copy.isPending} onClick={submit}>
            {tx("Copy into a new draft")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
