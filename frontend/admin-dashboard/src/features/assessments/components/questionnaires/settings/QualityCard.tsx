// How fast is too fast for an honest answer (seconds per question).
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import { Input } from "@/components/ui/input";
import type { SettingsStrings } from "../../../i18n/questionnaires-settings-en";
import { secondsPerQuestion, type QualitySettings } from "../../../model/questionnaire-settings";
import { useQuality, useSaveQuality } from "../../../queries/questionnaire-settings";
import { Field } from "../../admin/AdminParts";
import { LoadState } from "../assign/states";
import { failureText, useAssignStrings } from "../assign/strings";

export function QualityCard({ s }: { s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const quality = useQuality();
  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold">{s.quality.title}</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">{s.quality.hint}</p>
      <LoadState t={t} query={quality} subject={s.quality.subject}>
        {(data) => <QualityForm key={data.min_seconds_per_question} quality={data} s={s} />}
      </LoadState>
    </Card>
  );
}

function QualityForm({ quality, s }: { quality: QualitySettings; s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const save = useSaveQuality();
  const [text, setText] = useState(String(quality.min_seconds_per_question));
  const seconds = secondsPerQuestion(text);
  return (
    <form
      className="mt-4 grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (seconds === null) return;
        save.mutate(seconds, {
          onSuccess: () => toast.success(s.quality.saved),
          onError: (error) => toast.error(failureText(t, error, s.saveFailed)),
        });
      }}
    >
      <Field
        label={s.quality.seconds}
        htmlFor="quality-seconds"
        hint={s.quality.secondsHint}
        error={seconds === null ? s.quality.secondsError : null}
      >
        <Input
          id="quality-seconds"
          className="w-24"
          inputMode="numeric"
          maxLength={2}
          value={text}
          aria-invalid={seconds === null}
          onChange={(event) => setText(event.target.value.replace(/\D/g, ""))}
        />
      </Field>
      <p className="text-xs text-muted-foreground">
        {s.quality.straight(quality.straight_line_items)}
      </p>
      <div>
        <Button
          type="submit"
          disabled={
            seconds === null || seconds === quality.min_seconds_per_question || save.isPending
          }
          loading={save.isPending}
        >
          {s.quality.save}
        </Button>
      </div>
    </form>
  );
}
