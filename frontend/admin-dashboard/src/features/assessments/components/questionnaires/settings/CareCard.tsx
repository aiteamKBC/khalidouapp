// Who to turn to for support, and the protocol followed. Without both, a
// well-being check-in can't be assigned.
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import { Input } from "@/components/ui/input";
import type { SettingsStrings } from "../../../i18n/questionnaires-settings-en";
import { CARE_MAX, type CareSettings } from "../../../model/questionnaire-settings";
import { useCare, useSaveCare } from "../../../queries/questionnaire-settings";
import { Badge, Field } from "../../admin/AdminParts";
import { LoadState } from "../assign/states";
import { failureText, useAssignStrings } from "../assign/strings";

export function CareCard({ s }: { s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const care = useCare();
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-sm font-semibold">{s.care.title}</h2>
        {care.data ? (
          <Badge
            status={care.data.complete ? "active" : "pending"}
            label={care.data.complete ? s.care.complete : s.care.missing}
          />
        ) : null}
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{s.care.hint}</p>
      <LoadState t={t} query={care} subject={s.care.subject}>
        {(data) => (
          <CareForm key={`${data.support_contact}|${data.care_protocol}`} care={data} s={s} />
        )}
      </LoadState>
    </Card>
  );
}

function CareForm({ care, s }: { care: CareSettings; s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const save = useSaveCare();
  const [contact, setContact] = useState(care.support_contact);
  const [protocol, setProtocol] = useState(care.care_protocol);
  const changed = contact.trim() !== care.support_contact || protocol.trim() !== care.care_protocol;
  return (
    <form
      className="mt-4 grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(
          { support_contact: contact.trim(), care_protocol: protocol.trim() },
          {
            onSuccess: () => toast.success(s.care.saved),
            onError: (error) => toast.error(failureText(t, error, s.saveFailed)),
          },
        );
      }}
    >
      <Field label={s.care.contact} htmlFor="care-contact" hint={s.care.contactHint}>
        <Input
          id="care-contact"
          dir="auto"
          maxLength={CARE_MAX}
          value={contact}
          onChange={(event) => setContact(event.target.value)}
        />
      </Field>
      <Field label={s.care.protocol} htmlFor="care-protocol" hint={s.care.protocolHint}>
        <Input
          id="care-protocol"
          dir="auto"
          maxLength={CARE_MAX}
          value={protocol}
          onChange={(event) => setProtocol(event.target.value)}
        />
      </Field>
      <div>
        <Button type="submit" disabled={!changed || save.isPending} loading={save.isPending}>
          {s.care.save}
        </Button>
      </div>
    </form>
  );
}
