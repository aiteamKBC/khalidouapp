// A test's family (about the company or about the person) and whether the AI
// may ever receive its scores. Saved apart from the test's other details.
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { ReportSettingsFields, editedReport, readReport } from "./ReportSettingsFields";
import { adminAreaProps } from "../../../i18n/admin";
import {
  familyBody,
  familyChoice,
  type FamilyChoice,
  type FamilySettings,
} from "../../../model/questionnaire-settings";
import { useSaveFamily } from "../../../queries/questionnaire-settings";
import { failureText, useAssignStrings } from "../assign/strings";

const CHOICES: FamilyChoice[] = ["none", "company", "profile", "checkin"];

export function FamilyCard({
  instrumentId,
  revision,
  settings,
}: {
  instrumentId: string;
  revision: number;
  settings: FamilySettings;
}) {
  const { t, language } = useAssignStrings();
  const f = t.family;
  const save = useSaveFamily(instrumentId);
  const [choice, setChoice] = useState(() => familyChoice(settings));
  const [aiExcluded, setAiExcluded] = useState(settings.ai_excluded);
  const [report, setReport] = useState(() => editedReport(settings.report));
  const locked = settings.ai_excluded_locked;
  const reportChanged =
    settings.report !== undefined &&
    JSON.stringify(report) !== JSON.stringify(editedReport(settings.report));
  const typedReport = readReport(report);
  const changed =
    reportChanged || choice !== familyChoice(settings) || aiExcluded !== settings.ai_excluded;
  return (
    <Card className="mt-3 p-5" {...adminAreaProps(language)}>
      <h2 className="text-sm font-semibold">{f.title}</h2>
      <p className="text-xs text-muted-foreground">{f.hint}</p>
      <RadioGroup
        dir={t.dir}
        className="mt-3 grid gap-3 sm:grid-cols-2"
        aria-label={f.label}
        value={choice}
        onValueChange={(value) => setChoice(value as FamilyChoice)}
      >
        {CHOICES.map((value) => (
          <label key={value} className="flex items-start gap-2.5 text-sm">
            <RadioGroupItem value={value} aria-label={f[value]} className="mt-0.5" />
            <span>
              <span className="font-medium">{f[value]}</span>
              <span className="block text-xs text-muted-foreground">{f.help[value]}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      <label className="mt-5 flex items-start gap-2.5 text-sm">
        <Switch
          // The shared thumb slides by a fixed left-to-right distance.
          dir="ltr"
          className="mt-0.5"
          aria-label={f.ai}
          checked={aiExcluded || locked}
          disabled={locked}
          onCheckedChange={setAiExcluded}
        />
        <span>
          <span className="font-medium">{f.ai}</span>
          <span className="block text-xs text-muted-foreground">
            {locked ? f.aiLocked : f.aiHint}
          </span>
        </span>
      </label>
      {settings.report && choice !== "none" ? (
        <ReportSettingsFields
          t={t}
          saved={settings.report}
          value={report}
          onChange={setReport}
          invalid={typedReport === null}
        />
      ) : null}
      <div className="mt-4">
        <Button
          disabled={!changed || (reportChanged && typedReport === null) || save.isPending}
          loading={save.isPending}
          onClick={() =>
            save.mutate(
              familyBody(
                choice,
                aiExcluded || locked,
                revision,
                // An untouched default stays a default, so it still follows the family.
                reportChanged ? (typedReport ?? undefined) : undefined,
              ),
              {
                onSuccess: () => toast.success(f.saved),
                onError: (error) => toast.error(failureText(t, error, f.failed)),
              },
            )
          }
        >
          {f.save}
        </Button>
      </div>
    </Card>
  );
}
