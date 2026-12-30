// HR's own words for the AI: what the personal analysis and the team summary
// look for. Every save is a new version.
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/admin/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { SettingsStrings } from "../../../i18n/questionnaires-settings-en";
import {
  CRITERIA_MAX,
  newestFirst,
  type AiCriteria,
  type CriteriaKind,
} from "../../../model/questionnaire-settings";
import { dayText } from "../../../model/schedules";
import { errorCode } from "../../../queries/admin-common";
import { useAiCriteria, useAiCriteriaActions } from "../../../queries/questionnaire-settings";
import { Badge } from "../../admin/AdminParts";
import { QuestionnaireDialog } from "../assign/dialog";
import { LoadState } from "../assign/states";
import { failureText, useAssignStrings } from "../assign/strings";
import { PersonalTest, TeamTest } from "./CriteriaTest";

export function CriteriaCard({ s }: { s: SettingsStrings }) {
  const { t } = useAssignStrings();
  const [kind, setKind] = useState<CriteriaKind>("personal");
  const criteria = useAiCriteria(kind);
  return (
    <section aria-label={s.criteria.title}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-semibold">{s.criteria.title}</h2>
        <Tabs dir={t.dir} value={kind} onValueChange={(value) => setKind(value as CriteriaKind)}>
          <TabsList aria-label={s.criteria.kind}>
            <TabsTrigger value="personal">{s.criteria.kinds.personal}</TabsTrigger>
            <TabsTrigger value="team">{s.criteria.kinds.team}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <LoadState t={t} query={criteria} subject={s.criteria.subject}>
        {(data) => <Editor key={`${kind}:${data.current.version}`} kind={kind} data={data} s={s} />}
      </LoadState>
    </section>
  );
}

function Editor({ kind, data, s }: { kind: CriteriaKind; data: AiCriteria; s: SettingsStrings }) {
  const { t, language } = useAssignStrings();
  const c = s.criteria;
  const actions = useAiCriteriaActions(kind);
  const [body, setBody] = useState(data.current.body);
  const [resetting, setResetting] = useState(false);
  const dirty = body !== data.current.body;
  const words = (error: unknown) =>
    c.errors[errorCode(error) ?? ""] ?? failureText(t, error, s.saveFailed);
  const when = (iso: string | null) => (iso ? dayText(iso, language, true) : "");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Card className="p-5">
        <label htmlFor="ai-criteria" className="text-sm font-semibold">
          {c.kinds[kind]}
        </label>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {data.current.version === 0
            ? c.standardNow
            : c.version(
                data.current.version,
                data.current.author,
                when(data.current.created_at),
              )}{" "}
          {c.hint[kind]}
        </p>
        <Textarea
          id="ai-criteria"
          className="mt-3"
          dir="auto"
          rows={16}
          maxLength={CRITERIA_MAX}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
          <span role="status">{dirty ? c.unsaved : ""}</span>
          <span className="tabular-nums">{c.chars(body.length, CRITERIA_MAX)}</span>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{c.fixed[kind]}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            disabled={!dirty || !body.trim() || actions.save.isPending}
            loading={actions.save.isPending}
            onClick={() =>
              actions.save.mutate(body, {
                onSuccess: () => toast.success(c.saved),
                onError: (error) => toast.error(words(error)),
              })
            }
          >
            {c.save}
          </Button>
          <Button
            variant="outline"
            disabled={data.current.is_default || data.current.version === 0}
            onClick={() => setResetting(true)}
          >
            <RotateCcw className="h-4 w-4" /> {c.reset}
          </Button>
        </div>
      </Card>
      <div className="grid content-start gap-4">
        {kind === "personal" ? <PersonalTest body={body} s={s} /> : <TeamTest body={body} s={s} />}
        <Card className="p-5">
          <h3 className="text-sm font-semibold">{c.history}</h3>
          {data.versions.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{c.noHistory}</p>
          ) : (
            <ol className="mt-2 grid max-h-72 gap-2 overflow-auto text-sm">
              {newestFirst(data.versions).map((version) => (
                <li
                  key={version.version}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    <span className="flex items-center gap-2">
                      {version.is_default ? c.standard : c.versionName(version.version)}
                      {version.version === data.current.version ? (
                        <Badge status="active" label={c.current} />
                      ) : null}
                    </span>
                    <small className="text-xs text-muted-foreground">
                      {c.version(version.version, version.author, when(version.created_at))}
                    </small>
                  </span>
                  {version.body !== undefined && version.version !== data.current.version ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${c.open}: ${c.versionName(version.version)}`}
                      onClick={() => {
                        setBody(version.body ?? "");
                        toast.success(c.opened(version.version));
                      }}
                    >
                      {c.open}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
      {resetting ? (
        <QuestionnaireDialog
          title={c.resetTitle}
          description={c.resetText}
          busy={actions.reset.isPending}
          close={() => setResetting(false)}
          footer={
            <>
              <Button variant="outline" onClick={() => setResetting(false)}>
                {s.cancel}
              </Button>
              <Button
                loading={actions.reset.isPending}
                disabled={actions.reset.isPending}
                onClick={() =>
                  actions.reset.mutate(undefined, {
                    onSuccess: () => {
                      toast.success(c.resetDone);
                      setResetting(false);
                    },
                    onError: (error) => toast.error(words(error)),
                  })
                }
              >
                {c.reset}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  );
}
