// "Test on an employee" / "Test on a team": runs the text in the editor, saved
// or not. The result is shown here only and stored nowhere.
import { useState, type ReactNode } from "react";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Card } from "@/components/admin/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import type { SettingsStrings } from "../../../i18n/questionnaires-settings-en";
import type { CriteriaKind, PersonalTrial, TeamTrial } from "../../../model/questionnaire-settings";
import { errorCode, useEmployeeOptions, useTeamOptions } from "../../../queries/admin-common";
import {
  useTestPersonalCriteria,
  useTestTeamCriteria,
} from "../../../queries/questionnaire-settings";
import { failureText, useAssignStrings } from "../assign/strings";

function TestPanel({
  kind,
  s,
  body,
  ranWith,
  options,
  loading,
  pending,
  error,
  run,
  children,
}: {
  kind: CriteriaKind;
  s: SettingsStrings;
  body: string;
  /** The text the shown result was written with. */
  ranWith: string | undefined;
  options: { id: string; name: string }[];
  loading: boolean;
  pending: boolean;
  error: unknown;
  run: (id: string) => void;
  children: ReactNode;
}) {
  const { t } = useAssignStrings();
  const c = s.criteria;
  const [id, setId] = useState("");
  return (
    <Card className="p-5">
      <h3 className="text-sm font-semibold">{c.test.title[kind]}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{c.test.hint}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Select dir={t.dir} value={id} onValueChange={setId}>
          <SelectTrigger aria-label={c.test.choose[kind]} className="min-w-44 flex-1">
            <SelectValue placeholder={loading ? t.loading : c.test.choose[kind]} />
          </SelectTrigger>
          <SelectContent dir={t.dir}>
            {options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          disabled={!id || !body.trim() || pending}
          loading={pending}
          onClick={() => run(id)}
        >
          <FlaskConical className="h-4 w-4" /> {c.test.run}
        </Button>
      </div>
      <div aria-live="polite" className="mt-3 grid gap-3 text-sm empty:hidden">
        {pending ? <p className="text-muted-foreground">{c.test.running}</p> : null}
        {!pending && error ? (
          <p role="alert" className="text-destructive">
            {c.errors[errorCode(error) ?? ""] ?? failureText(t, error, c.test.failed)}
          </p>
        ) : null}
        {!pending && !error ? children : null}
        {!pending && ranWith !== undefined && ranWith !== body ? (
          <p className="text-xs text-muted-foreground">{c.test.stale}</p>
        ) : null}
      </div>
    </Card>
  );
}

export function PersonalTest({ body, s }: { body: string; s: SettingsStrings }) {
  const employees = useEmployeeOptions();
  const test = useTestPersonalCriteria();
  return (
    <TestPanel
      kind="personal"
      s={s}
      body={body}
      ranWith={test.variables?.body}
      options={employees.data ?? []}
      loading={employees.isPending}
      pending={test.isPending}
      error={test.error}
      run={(id) => test.mutate({ id, body })}
    >
      {test.data ? <PersonalResult trial={test.data} s={s} /> : null}
    </TestPanel>
  );
}

export function TeamTest({ body, s }: { body: string; s: SettingsStrings }) {
  const teams = useTeamOptions();
  const test = useTestTeamCriteria();
  return (
    <TestPanel
      kind="team"
      s={s}
      body={body}
      ranWith={test.variables?.body}
      options={teams.data ?? []}
      loading={teams.isPending}
      pending={test.isPending}
      error={test.error}
      run={(id) => test.mutate({ id, body })}
    >
      {test.data?.result ? <TeamResult result={test.data.result} s={s} /> : null}
    </TestPanel>
  );
}

function Section({ title, value }: { title: string; value: string | string[] }) {
  if (value.length === 0) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
      {typeof value === "string" ? (
        <p dir="auto">{value}</p>
      ) : (
        <ul className="grid list-disc gap-0.5 ps-5">
          {value.map((line, index) => (
            <li key={index} dir="auto">
              {line}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PersonalResult({ trial, s }: { trial: PersonalTrial; s: SettingsStrings }) {
  const { language: chosen } = useAssignStrings();
  const [language, setLanguage] = useState(chosen);
  const c = s.criteria;
  const body = trial.bodies[language] ?? trial.bodies.en ?? trial.bodies.ar;
  if (!body) return null;
  const n = c.sections;
  return (
    <>
      <div className="qs-switch">
        {(["en", "ar"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={language === value}
            disabled={!trial.bodies[value]}
            onClick={() => setLanguage(value)}
          >
            {value === "en" ? c.test.english : c.test.arabic}
          </button>
        ))}
      </div>
      <Section title={n.overview} value={body.overview} />
      <Section title={n.strengths} value={body.strengths} />
      <Section title={n.working_style} value={body.working_style} />
      <Section title={n.suits} value={body.suits_him} />
      <Section title={n.growth_areas} value={body.growth_areas} />
      <Section title={n.next_steps} value={body.next_steps} />
      <Section title={n.changes} value={body.changes ?? ""} />
    </>
  );
}

function TeamResult({
  result,
  s,
}: {
  result: NonNullable<TeamTrial["result"]>;
  s: SettingsStrings;
}) {
  const n = s.criteria.sections;
  return (
    <>
      <Section title={n.summary} value={result.summary} />
      <Section title={n.strengths} value={result.strengths} />
      <Section title={n.gaps} value={result.gaps} />
      <Section title={n.watch} value={result.watch} />
    </>
  );
}
