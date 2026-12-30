// Which AI features can run. Names of settings only: no key or value is ever
// sent to the browser, and only names shaped like a setting are printed.
import { Card } from "@/components/admin/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/admin/table";
import type { SettingsStrings } from "../../../i18n/questionnaires-settings-en";
import { settingNames } from "../../../model/questionnaire-settings";
import { useAiStatus } from "../../../queries/questionnaire-settings";
import { Badge } from "../../admin/AdminParts";
import { LoadState } from "../assign/states";
import { useAssignStrings } from "../assign/strings";

export function AiStatusCard({ s }: { s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const status = useAiStatus();
  const a = s.ai;
  return (
    <Card className="p-0">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">{a.title}</h2>
        <p className="text-xs text-muted-foreground">{a.hint}</p>
      </div>
      {status.data === undefined ? (
        <div className="px-5">
          <LoadState t={t} query={status} subject={a.subject}>
            {() => null}
          </LoadState>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{a.feature}</TableHead>
              <TableHead>{a.state}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {status.data.features.map((feature) => {
              const missing = settingNames(feature);
              return (
                <TableRow key={feature.key}>
                  <TableCell className="font-medium">
                    {a.features[feature.key] ?? feature.key}
                  </TableCell>
                  <TableCell>
                    <Badge
                      status={feature.ready ? "active" : "pending"}
                      label={feature.ready ? a.ready : a.notReady}
                    />
                    {!feature.ready && missing.length > 0 ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {a.fillIn}{" "}
                        {missing.map((name) => (
                          <code key={name} dir="ltr" className="qs-setting">
                            {name}
                          </code>
                        ))}
                      </p>
                    ) : null}
                    {feature.ready && feature.uses_fallback ? (
                      <p className="mt-1 text-xs text-muted-foreground">{a.fallback}</p>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
