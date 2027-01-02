// The rule editor: who gets a test, how and when. Simple by default (who and
// how); "More options" folds away exceptions, conditions, parts, timing,
// repeats and reminders. The server re-checks everything it is sent.
import { useAdminText } from "@/i18n/admin-text";
import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/admin/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  DELIVERY_HINT,
  DELIVERY_TEXT,
  REPEAT_TEXT,
  cleanAudience,
  conditionChoices,
  confirmCount,
  draftFromRule,
  draftProblems,
  draftToBody,
  emptyCondition,
  everyoneAudience,
  isEveryone,
  isSimpleAudience,
  leaderScopeProblem,
  audienceProblem,
  matchEmails,
  needsConfirmation,
  newRuleDraft,
  parseEmails,
  type AudienceDefinition,
  type AudienceOptions,
  type Clause,
  type Condition,
  type ConditionType,
  type Delivery,
  type DueMode,
  type Repeat,
  type Rule,
  type RuleDraft,
} from "../../model/assignments";
import { useAssessmentAccess } from "../../queries/access";
import { newRequestKey } from "../../queries/admin-common";
import {
  confirmDetails,
  ruleErrorText,
  useAudienceOptions,
  useAudiencePeople,
  usePickerPeople,
  useReachCount,
  useRuleActions,
  useSavedAudienceActions,
  useSavedAudiences,
  type PreviewChoice,
} from "../../queries/assignments";
import { Field, Pager } from "./AdminParts";
import { ConfirmReachDialog, TestPicker, type PickedTest } from "./assignments-ui";
import "./assessments-admin.css";

type WhoChoice = "teams" | "people" | "everyone" | "saved" | "custom";

export function RuleEditorDialog({
  test,
  rule,
  presetAudience,
  close,
  onSaved,
}: {
  /** The test the rule is for; omitted = the admin picks one. Ignored when editing. */
  test?: PickedTest | null;
  rule?: Rule;
  presetAudience?: AudienceDefinition;
  close: () => void;
  onSaved?: (rule: Rule) => void;
}) {
  const tx = useAdminText();
  const access = useAssessmentAccess().data;
  const isHr = Boolean(access?.is_hr);
  const ledTeamIds = access?.leader_team_ids ?? [];
  const [picked, setPicked] = useState<PickedTest | null>(test ?? null);
  const instrument: PickedTest | null = rule ? { ...rule.instrument } : (picked ?? null);
  const [draft, setDraftState] = useState<RuleDraft>(() =>
    rule ? draftFromRule(rule) : newRuleDraft(test?.track ?? "exam", presetAudience),
  );
  const [touchedDelivery, setTouchedDelivery] = useState(Boolean(rule));
  const set = (patch: Partial<RuleDraft>) => setDraftState((current) => ({ ...current, ...patch }));
  const [more, setMore] = useState(
    () =>
      !isSimpleAudience(draft.audience) ||
      Boolean(
        draft.availableFrom ||
        draft.availableUntil ||
        draft.repeat !== "once" ||
        draft.includeFuture ||
        draft.remindDaysBefore ||
        draft.remindOverdue,
      ),
  );
  const [showProblems, setShowProblems] = useState(false);
  const [confirm, setConfirm] = useState<{ count: number | null } | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [savingAs, setSavingAs] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [requestKey] = useState(newRequestKey);

  const options = useAudienceOptions();
  const saved = useSavedAudiences();
  const actions = useRuleActions();
  const savedChoice = saved.data?.find((entry) => entry.id === draft.savedAudienceId);

  const problems = draftProblems(draft, {
    isHr,
    ledTeamIds,
    instrumentId: instrument?.id,
  });
  if (!instrument) problems.unshift(tx("Choose a test."));

  const audienceReady =
    audienceProblem(draft.audience) === null &&
    (isHr || leaderScopeProblem(draft.audience, ledTeamIds) === null);
  const choice: PreviewChoice = draft.useSaved
    ? draft.savedAudienceId
      ? { saved_audience_id: draft.savedAudienceId }
      : null
    : audienceReady
      ? { audience: cleanAudience(draft.audience) }
      : null;
  const reach = useReachCount(choice, instrument?.id);
  const shownCount = reach.data && !reach.settling ? reach.data.count : null;
  const everyone = draft.useSaved
    ? isEveryone(savedChoice?.definition)
    : isEveryone(draft.audience);
  const saving = actions.create.isPending || actions.update.isPending;

  const who: WhoChoice = draft.useSaved
    ? "saved"
    : !isSimpleAudience(draft.audience)
      ? "custom"
      : (draft.audience.include[0].conditions[0].type as WhoChoice);

  const chooseWho = (next: WhoChoice) => {
    if (next === "saved") return set({ useSaved: true });
    if (next === "custom") return setMore(true);
    set({
      useSaved: false,
      audience:
        next === "everyone"
          ? everyoneAudience()
          : { include: [{ conditions: [emptyCondition(next)] }], exclude: [] },
    });
  };

  const save = (confirmed?: number) => {
    setServerError(null);
    if (problems.length > 0 || !instrument) {
      setShowProblems(true);
      return;
    }
    if (
      confirmed === undefined &&
      needsConfirmation(shownCount, everyone ? everyoneAudience() : undefined)
    ) {
      setConfirm({ count: shownCount });
      return;
    }
    const body = {
      ...draftToBody(draft),
      ...(confirmed !== undefined ? { confirm_count: confirmed } : {}),
    };
    const done = (result: Rule) => {
      toast.success(
        rule
          ? tx("Rule saved.")
          : result.delivery === "assigned"
            ? tx("Saved. The test is being given to everyone it reaches.")
            : tx("Saved. Everyone it reaches can now find the test."),
      );
      setConfirm(null);
      onSaved?.(result);
      close();
    };
    const failed = (error: unknown) => {
      const details = confirmDetails(error);
      if (details) {
        setConfirm({ count: confirmCount(details, shownCount) });
        return;
      }
      setConfirm(null);
      setServerError(ruleErrorText(error, tx("Couldn't save the rule.")));
    };
    if (rule)
      actions.update.mutate(
        { id: rule.id, body: { ...body, expected_revision: rule.revision } },
        { onSuccess: done, onError: failed },
      );
    else
      actions.create.mutate(
        { ...body, instrument_id: instrument.id, request_key: requestKey },
        { onSuccess: done, onError: failed },
      );
  };

  return (
    <Dialog open onOpenChange={(open) => (!open && !saving ? close() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-auto">
        <DialogHeader>
          <DialogTitle>{rule ? tx("Edit who gets this test") : tx("Who is this for?")}</DialogTitle>
          <DialogDescription>
            {instrument
              ? `${instrument.title} (${instrument.code}).`
              : tx("Choose a test, then who gets it and how.")}{" "}
            {tx("Archived, inactive and not-hired people never get it.")}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-5">
          {!rule && !test ? (
            <Field label={tx("Test")}>
              <TestPicker
                value={picked}
                onChange={(next) => {
                  setPicked(next);
                  if (next && !touchedDelivery)
                    set({ delivery: next.track === "exam" ? "on_request" : "assigned" });
                }}
              />
            </Field>
          ) : null}

          <Section title={tx("Who")}>
            <RadioGroup
              value={who}
              onValueChange={(value) => chooseWho(value as WhoChoice)}
              className="flex flex-wrap gap-x-5 gap-y-2"
              aria-label={tx("Who gets it")}
            >
              {conditionChoices(isHr, true).map((entry) => (
                <RadioOption key={entry.type} value={entry.type} label={tx.label(entry.label)} />
              ))}
              <RadioOption value="saved" label={tx("A saved audience")} />
              {more || who === "custom" ? (
                <RadioOption value="custom" label={tx("Custom")} />
              ) : null}
            </RadioGroup>
            {draft.useSaved ? (
              <SavedAudiencePicker
                value={draft.savedAudienceId}
                onChange={(savedAudienceId) => set({ savedAudienceId })}
                state={saved}
              />
            ) : who === "custom" || more ? (
              <p className="text-xs text-muted-foreground">
                {tx("Set who exactly under More options below: groups, conditions and exceptions.")}
              </p>
            ) : (
              <ConditionValue
                condition={draft.audience.include[0].conditions[0]}
                onChange={(condition) =>
                  set({ audience: { include: [{ conditions: [condition] }], exclude: [] } })
                }
                options={options.data}
                optionsFailed={options.isError}
                retryOptions={() => void options.refetch()}
                isHr={isHr}
              />
            )}
          </Section>

          <Section title={tx("How")}>
            <RadioGroup
              value={draft.delivery}
              onValueChange={(value) => {
                setTouchedDelivery(true);
                set({ delivery: value as Delivery });
              }}
              className="grid gap-2 sm:grid-cols-2"
              aria-label={tx("How they get it")}
            >
              {(["on_request", "assigned"] as const).map((value) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 text-sm"
                >
                  <RadioGroupItem value={value} className="mt-0.5" />
                  <span>
                    <span className="font-medium">{tx.label(DELIVERY_TEXT[value])}</span>
                    <span className="block text-xs text-muted-foreground">
                      {DELIVERY_HINT[value]}
                    </span>
                  </span>
                </label>
              ))}
            </RadioGroup>
            {draft.delivery === "assigned" ? <DueFields draft={draft} set={set} /> : null}
          </Section>

          <div>
            <button
              type="button"
              className="asm-more"
              aria-expanded={more}
              onClick={() => setMore((open) => !open)}
            >
              {more ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              {tx("More options")}
            </button>
            {more ? (
              <div className="mt-3 grid gap-5">
                {!draft.useSaved ? (
                  <AudienceParts
                    audience={draft.audience}
                    onChange={(audience) => set({ audience })}
                    options={options.data}
                    optionsFailed={options.isError}
                    retryOptions={() => void options.refetch()}
                    isHr={isHr}
                  />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {tx(
                      "A saved audience is used as it is. Choose another option under Who to add exceptions or conditions.",
                    )}
                  </p>
                )}
                <TimingFields
                  draft={draft}
                  set={set}
                  excludeId={instrument?.id}
                  afterPassInitial={rule?.after_pass_instrument ?? null}
                />
              </div>
            ) : null}
          </div>
        </div>

        {showProblems && problems.length > 0 ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
          >
            <p className="font-medium">{tx("Before you can save")}</p>
            <ul className="mt-1 grid list-disc gap-0.5 ps-5">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {serverError ? (
          <p role="alert" className="text-sm text-destructive">
            {serverError}
          </p>
        ) : null}

        <DialogFooter className="flex-wrap items-center gap-3 sm:justify-between">
          <ReachLine
            ready={choice !== null}
            reach={reach}
            openList={() => setListOpen(true)}
            saveAs={
              isHr && !draft.useSaved && choice !== null ? () => setSavingAs(true) : undefined
            }
          />
          <div className="flex gap-2">
            <Button variant="outline" onClick={close} disabled={saving}>
              {tx("Cancel")}
            </Button>
            <Button loading={saving} onClick={() => save()}>
              {rule ? tx("Save changes") : tx("Save")}
            </Button>
          </div>
        </DialogFooter>

        {confirm ? (
          <ConfirmReachDialog
            count={confirm.count}
            everyone={everyone}
            testTitle={instrument?.title ?? "the test"}
            delivery={draft.delivery}
            saving={saving}
            onConfirm={(count) => save(count)}
            onCancel={() => setConfirm(null)}
          />
        ) : null}
        {listOpen && choice ? (
          <PeopleListDialog
            choice={choice}
            instrumentId={instrument?.id}
            close={() => setListOpen(false)}
          />
        ) : null}
        {savingAs ? (
          <SaveAudienceDialog
            audience={cleanAudience(draft.audience)}
            close={() => setSavingAs(false)}
            saved={(id) => {
              setSavingAs(false);
              set({ useSaved: true, savedAudienceId: id });
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

function RadioOption({ value, label }: { value: string; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <RadioGroupItem value={value} />
      {label}
    </label>
  );
}

function ReachLine({
  ready,
  reach,
  openList,
  saveAs,
}: {
  ready: boolean;
  reach: ReturnType<typeof useReachCount>;
  openList: () => void;
  saveAs?: () => void;
}) {
  const tx = useAdminText();
  let body: ReactNode;
  if (!ready)
    body = <span>{tx("Finish choosing who this is for to see how many it reaches.")}</span>;
  else if (reach.isPending && !reach.data) body = <span role="status">{tx("Counting…")}</span>;
  else if (reach.isError)
    body = (
      <span role="alert" className="text-destructive">
        {tx.label(ruleErrorText(reach.error, tx("Couldn't count who this reaches.")))}{" "}
        <button type="button" className="underline" onClick={() => void reach.refetch()}>
          {tx("Try again")}
        </button>
      </span>
    );
  else if (reach.data) {
    const count = reach.data.count;
    body = (
      <>
        <span>
          {tx("This reaches")} <b>{count}</b> {count === 1 ? tx("person") : tx("people")}
          {reach.settling || reach.isFetching ? " " + tx("(updating…)") : ""}
        </span>
        <button type="button" className="asm-more" onClick={openList}>
          {tx("See the list")}
        </button>
        {saveAs ? (
          <button type="button" className="asm-more" onClick={saveAs}>
            {tx("Save as audience")}
          </button>
        ) : null}
      </>
    );
  }
  return (
    <div className="asm-reach" aria-live="polite" data-stale={reach.settling || reach.isFetching}>
      {body}
    </div>
  );
}

// ---- who: one condition's value ---------------------------------------------------

type ValueProps = {
  options: AudienceOptions | undefined;
  optionsFailed: boolean;
  retryOptions: () => void;
  isHr: boolean;
};

function ConditionValue({
  condition,
  onChange,
  ...rest
}: ValueProps & { condition: Condition; onChange: (condition: Condition) => void }) {
  const tx = useAdminText();
  const { options, optionsFailed, retryOptions } = rest;
  const teams = options?.teams;
  const loading = (
    <p className="text-sm text-muted-foreground">
      {optionsFailed ? (
        <>
          {tx("Couldn't load the choices.")}{" "}
          <button type="button" className="underline" onClick={retryOptions}>
            {tx("Try again")}
          </button>
        </>
      ) : (
        tx("Loading choices…")
      )}
    </p>
  );
  switch (condition.type) {
    case "everyone":
      return (
        <p className="text-sm text-muted-foreground">
          {tx("Every current employee. Candidates are never included.")}
        </p>
      );
    case "teams":
      return teams ? (
        <Checks
          label={tx("Teams")}
          all={teams.map((team) => ({ value: team.id, label: team.name }))}
          chosen={condition.team_ids}
          onChange={(team_ids) => onChange({ type: "teams", team_ids })}
          empty={tx("You have no teams to choose from.")}
        />
      ) : (
        loading
      );
    case "people":
      return (
        <PeoplePicker
          ids={condition.employee_ids}
          onChange={(employee_ids) => onChange({ type: "people", employee_ids })}
        />
      );
    case "job_title":
    case "seniority":
    case "stack": {
      if (!options) return loading;
      const list =
        condition.type === "job_title"
          ? options.job_titles
          : condition.type === "seniority"
            ? options.seniorities
            : options.stacks;
      const label = { job_title: "Job titles", seniority: "Seniority", stack: "Stacks" }[
        condition.type
      ];
      return (
        <Checks
          label={label}
          all={[...new Set([...list, ...condition.values])].map((value) => ({
            value,
            label: value,
          }))}
          chosen={condition.values}
          onChange={(values) => onChange({ type: condition.type, values })}
          empty={tx("No {0} are recorded on employee profiles yet.", label.toLowerCase())}
        />
      );
    }
    case "team_role":
      return (
        <div className="grid gap-2">
          <Select
            value={condition.role}
            onValueChange={(role) =>
              onChange({ ...condition, role: role as "members" | "leaders" })
            }
          >
            <SelectTrigger aria-label={tx("Members or leaders")} className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="members">{tx("Team members")}</SelectItem>
              <SelectItem value="leaders">{tx("Team leaders")}</SelectItem>
            </SelectContent>
          </Select>
          {teams ? (
            <Checks
              label={tx("Of these teams")}
              all={teams.map((team) => ({ value: team.id, label: team.name }))}
              chosen={condition.team_ids ?? []}
              onChange={(team_ids) => onChange({ ...condition, team_ids })}
              empty={tx("You have no teams to choose from.")}
              hint={rest.isHr ? tx("Leave every team unticked for all teams.") : undefined}
            />
          ) : (
            loading
          )}
        </div>
      );
    case "joined_within_days":
      return (
        <NumberField
          label={tx("Started in the last")}
          unit={tx("days")}
          value={condition.days}
          onChange={(days) => onChange({ type: "joined_within_days", days })}
        />
      );
    case "employed_over_months":
      return (
        <NumberField
          label={tx("Employed for more than")}
          unit={tx("months")}
          value={condition.months}
          onChange={(months) => onChange({ type: "employed_over_months", months })}
        />
      );
    case "candidates":
      return (
        <div className="grid gap-2">
          <Select
            value={condition.scope}
            onValueChange={(scope) =>
              onChange({ type: "candidates", scope: scope as "all" | "teams" | "positions" })
            }
          >
            <SelectTrigger aria-label={tx("Which candidates")} className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("All open candidates")}</SelectItem>
              <SelectItem value="teams">{tx("Candidates for some teams")}</SelectItem>
              <SelectItem value="positions">{tx("Candidates for some positions")}</SelectItem>
            </SelectContent>
          </Select>
          {condition.scope === "teams" ? (
            teams ? (
              <Checks
                label={tx("Teams applied to")}
                all={teams.map((team) => ({ value: team.id, label: team.name }))}
                chosen={condition.team_ids ?? []}
                onChange={(team_ids) => onChange({ ...condition, team_ids })}
                empty={tx("No teams to choose from.")}
              />
            ) : (
              loading
            )
          ) : null}
          {condition.scope === "positions" ? (
            options ? (
              <Checks
                label={tx("Positions")}
                all={[
                  ...new Set([...(options.positions ?? []), ...(condition.positions ?? [])]),
                ].map((value) => ({ value, label: value }))}
                chosen={condition.positions ?? []}
                onChange={(positions) => onChange({ ...condition, positions })}
                empty={tx("No positions are recorded on candidates yet.")}
              />
            ) : (
              loading
            )
          ) : null}
        </div>
      );
  }
}

function Checks({
  label,
  all,
  chosen,
  onChange,
  empty,
  hint,
}: {
  label: string;
  all: { value: string; label: string }[];
  chosen: string[];
  onChange: (next: string[]) => void;
  empty: string;
  hint?: string;
}) {
  if (all.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div role="group" aria-label={label} className="grid gap-1">
      <div className="asm-checks">
        {all.map((entry) => (
          <label key={entry.value}>
            <Checkbox
              checked={chosen.includes(entry.value)}
              onCheckedChange={(checked) =>
                onChange(
                  checked
                    ? [...chosen, entry.value]
                    : chosen.filter((value) => value !== entry.value),
                )
              }
            />
            {entry.label}
          </label>
        ))}
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function NumberField({
  label,
  unit,
  value,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      {label}
      <Input
        className="w-24"
        inputMode="numeric"
        value={text}
        onChange={(event) => {
          const next = event.target.value.replace(/\D/g, "");
          setText(next);
          onChange(next ? Number(next) : 0);
        }}
      />
      {unit}
    </label>
  );
}

/** Search by name or paste a list of emails. Leaders see their teams' people only. */
function PeoplePicker({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const tx = useAdminText();
  const people = usePickerPeople();
  const [search, setSearch] = useState("");
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const byId = useMemo(
    () => new Map((people.data ?? []).map((person) => [person.id, person])),
    [people.data],
  );
  const term = search.trim().toLowerCase();
  const matches = term
    ? (people.data ?? [])
        .filter(
          (person) =>
            !ids.includes(person.id) &&
            `${person.name} ${person.email}`.toLowerCase().includes(term),
        )
        .slice(0, 20)
    : [];
  const addPasted = () => {
    const { emails, invalid } = parseEmails(pasted);
    const { ids: found, missing } = matchEmails(emails, people.data ?? []);
    onChange([...new Set([...ids, ...found])]);
    const notes = [tx("Added {0} {1}.", found.length, found.length === 1 ? "person" : "people")];
    if (missing.length)
      notes.push(
        tx(
          "Nobody you can assign has {0}: {1}.",
          missing.length === 1 ? "this email" : "these emails",
          missing.join(", "),
        ),
      );
    if (invalid.length) notes.push(tx("Not an email: {0}.", invalid.join(", ")));
    setPasteNote(notes.join(" "));
    if (!missing.length && !invalid.length) {
      setPasted("");
      setPasting(false);
    }
  };
  if (people.isError)
    return (
      <p className="text-sm text-destructive">
        {tx("Couldn't load people.")}{" "}
        <button type="button" className="underline" onClick={() => void people.refetch()}>
          {tx("Try again")}
        </button>
      </p>
    );
  return (
    <div className="grid gap-2">
      {ids.length > 0 ? (
        <ul className="asm-chips" aria-label={tx("Chosen people")}>
          {ids.map((id) => {
            const name =
              byId.get(id)?.name ?? (people.isPending ? "Loading…" : "Someone you can't see");
            return (
              <li key={id} className="asm-chip">
                {name}
                <button
                  type="button"
                  aria-label={tx("Remove {0}", name)}
                  onClick={() => onChange(ids.filter((value) => value !== id))}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-64"
          aria-label={tx("Find a person")}
          placeholder={people.isPending ? tx("Loading people…") : tx("Find by name or email")}
          disabled={people.isPending}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button type="button" className="asm-more" onClick={() => setPasting((open) => !open)}>
          {tx("Paste emails")}
        </button>
      </div>
      {term ? (
        matches.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {tx("Nobody else matches “")}
            {search.trim()}”.
          </p>
        ) : (
          <div className="asm-matches" role="listbox" aria-label={tx("Matching people")}>
            {matches.map((person) => (
              <button
                key={person.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  onChange([...ids, person.id]);
                  setSearch("");
                }}
              >
                <span>{person.name}</span>
                <span className="text-xs text-muted-foreground">{person.email}</span>
              </button>
            ))}
          </div>
        )
      ) : null}
      {pasting ? (
        <div className="grid gap-2">
          <Textarea
            rows={3}
            aria-label={tx("Emails to add")}
            placeholder={tx("One or more emails, separated by commas, spaces or new lines")}
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
          />
          <div>
            <Button size="sm" variant="outline" disabled={!pasted.trim()} onClick={addPasted}>
              {tx("Add these people")}
            </Button>
          </div>
        </div>
      ) : null}
      {pasteNote ? (
        <p className="text-xs text-muted-foreground" role="status">
          {pasteNote}
        </p>
      ) : null}
    </div>
  );
}

function SavedAudiencePicker({
  value,
  onChange,
  state,
}: {
  value: string;
  onChange: (id: string) => void;
  state: ReturnType<typeof useSavedAudiences>;
}) {
  const tx = useAdminText();
  if (state.isPending)
    return <p className="text-sm text-muted-foreground">{tx("Loading saved audiences…")}</p>;
  if (state.isError)
    return (
      <p className="text-sm text-destructive">
        {tx("Couldn't load saved audiences.")}{" "}
        <button type="button" className="underline" onClick={() => void state.refetch()}>
          {tx("Try again")}
        </button>
      </p>
    );
  if (state.data.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {tx(
          "No saved audiences yet. HR can save any audience from this editor with “Save as audience”.",
        )}
      </p>
    );
  const chosen = state.data.find((entry) => entry.id === value);
  return (
    <div className="grid gap-1">
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={tx("Saved audience")} className="w-72">
          <SelectValue placeholder={tx("Choose a saved audience")} />
        </SelectTrigger>
        <SelectContent>
          {state.data.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              {entry.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {chosen ? <p className="text-xs text-muted-foreground">{chosen.phrase}</p> : null}
    </div>
  );
}

// ---- more options: parts, exceptions, timing -----------------------------------------

function AudienceParts({
  audience,
  onChange,
  ...rest
}: ValueProps & {
  audience: AudienceDefinition;
  onChange: (audience: AudienceDefinition) => void;
}) {
  const tx = useAdminText();
  const total = audience.include.length + audience.exclude.length;
  const setPart = (kind: "include" | "exclude", index: number, clause: Clause | null) => {
    const list = [...audience[kind]];
    if (clause) list[index] = clause;
    else list.splice(index, 1);
    onChange({ ...audience, [kind]: list });
  };
  const add = (kind: "include" | "exclude") =>
    onChange({
      ...audience,
      [kind]: [
        ...audience[kind],
        { conditions: [emptyCondition(kind === "include" ? "teams" : "team_role")] },
      ],
    });
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <p className="text-sm font-semibold">{tx("Who gets it")}</p>
        <p className="text-xs text-muted-foreground">
          {tx("A person gets it when they match every condition in at least one group.")}
        </p>
        {audience.include.map((clause, index) => (
          <div key={`in-${index}`} className="grid gap-2">
            {index > 0 ? <p className="asm-or">{tx("or")}</p> : null}
            <PartEditor
              title={audience.include.length > 1 ? tx("Group {0}", index + 1) : tx("Group")}
              clause={clause}
              onChange={(next) => setPart("include", index, next)}
              removable={audience.include.length > 1}
              {...rest}
            />
          </div>
        ))}
        <div>
          <Button size="sm" variant="outline" disabled={total >= 10} onClick={() => add("include")}>
            <Plus className="h-4 w-4" /> {tx("Or another group")}
          </Button>
        </div>
      </div>
      <div className="grid gap-2">
        <p className="text-sm font-semibold">{tx("Except")}</p>
        {audience.exclude.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {tx("No exceptions. Everyone who matches gets it.")}
          </p>
        ) : (
          audience.exclude.map((clause, index) => (
            <PartEditor
              key={`out-${index}`}
              kind="except"
              title={`Leave out ${audience.exclude.length > 1 ? `(${index + 1})` : ""}`.trim()}
              clause={clause}
              onChange={(next) => setPart("exclude", index, next)}
              removable
              {...rest}
            />
          ))
        )}
        <div>
          <Button size="sm" variant="outline" disabled={total >= 10} onClick={() => add("exclude")}>
            <Plus className="h-4 w-4" /> {tx("Add an exception")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PartEditor({
  title,
  clause,
  onChange,
  removable,
  kind = "include",
  ...rest
}: ValueProps & {
  title: string;
  clause: Clause;
  onChange: (clause: Clause | null) => void;
  removable: boolean;
  kind?: "include" | "except";
}) {
  const tx = useAdminText();
  const choices = conditionChoices(rest.isHr);
  const setCondition = (index: number, condition: Condition | null) => {
    const conditions = [...clause.conditions];
    if (condition) conditions[index] = condition;
    else conditions.splice(index, 1);
    onChange({ conditions });
  };
  return (
    <div className="asm-part" data-kind={kind}>
      <div className="asm-part-head">
        <span>{title}</span>
        {removable ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onChange(null)}
            aria-label={tx("Remove {0}", title)}
          >
            <Trash2 className="h-4 w-4" /> {tx("Remove")}
          </Button>
        ) : null}
      </div>
      {clause.conditions.map((condition, index) => (
        <div key={index} className="asm-condition">
          <Select
            value={condition.type}
            onValueChange={(type) => setCondition(index, emptyCondition(type as ConditionType))}
          >
            <SelectTrigger aria-label={tx("Condition {0}", index + 1)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map((choice) => (
                <SelectItem key={choice.type} value={choice.type}>
                  {index > 0
                    ? tx("and {0}", tx.label(choice.label).toLowerCase())
                    : tx.label(choice.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <ConditionValue
            condition={condition}
            onChange={(next) => setCondition(index, next)}
            {...rest}
          />
          {clause.conditions.length > 1 ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={tx("Remove condition {0}", index + 1)}
              onClick={() => setCondition(index, null)}
            >
              <X className="h-4 w-4" />
            </Button>
          ) : (
            <span />
          )}
        </div>
      ))}
      <div>
        <Button
          size="sm"
          variant="ghost"
          disabled={clause.conditions.length >= 8}
          onClick={() =>
            onChange({ conditions: [...clause.conditions, emptyCondition("job_title")] })
          }
        >
          <Plus className="h-4 w-4" /> {tx("And another condition")}
        </Button>
      </div>
    </div>
  );
}

export function DueFields({
  draft,
  set,
}: {
  draft: RuleDraft;
  set: (patch: Partial<RuleDraft>) => void;
}) {
  const tx = useAdminText();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label={tx("Due")}>
        <Select value={draft.dueMode} onValueChange={(value) => set({ dueMode: value as DueMode })}>
          <SelectTrigger aria-label={tx("Due")} className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{tx("No due date")}</SelectItem>
            <SelectItem value="date">{tx("On a date")}</SelectItem>
            <SelectItem value="days">{tx("Some days after it is given")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {draft.dueMode === "date" ? (
        <Field label={tx("Due on")} htmlFor="rule-due-on">
          <Input
            id="rule-due-on"
            type="date"
            className="w-44"
            value={draft.dueOn}
            onChange={(event) => set({ dueOn: event.target.value })}
          />
        </Field>
      ) : null}
      {draft.dueMode === "days" ? (
        <Field label={tx("Days to finish")} htmlFor="rule-due-days">
          <Input
            id="rule-due-days"
            inputMode="numeric"
            className="w-28"
            value={draft.dueDays}
            onChange={(event) => set({ dueDays: event.target.value.replace(/\D/g, "") })}
          />
        </Field>
      ) : null}
    </div>
  );
}

function TimingFields({
  draft,
  set,
  excludeId,
  afterPassInitial,
}: {
  draft: RuleDraft;
  set: (patch: Partial<RuleDraft>) => void;
  excludeId?: string;
  afterPassInitial: { id: string; code: string; title: string } | null;
}) {
  const tx = useAdminText();
  // Only the id, code and title of the chosen test are shown or sent.
  const [afterPass, setAfterPass] = useState<PickedTest | null>(() =>
    afterPassInitial ? { ...afterPassInitial, track: "exam", kind: "exam" } : null,
  );
  const joinCompany = draft.repeat === "on_join_company";
  return (
    <div className="grid gap-4">
      <p className="text-sm font-semibold">{tx("When")}</p>
      <div className="flex flex-wrap gap-3">
        <Field
          label={tx("Available from")}
          htmlFor="rule-from"
          hint={tx("Leave empty to start now.")}
        >
          <Input
            id="rule-from"
            type="date"
            className="w-44"
            value={draft.availableFrom}
            onChange={(event) => set({ availableFrom: event.target.value })}
          />
        </Field>
        <Field
          label={tx("Available until")}
          htmlFor="rule-until"
          hint={tx("Leave empty for no end.")}
        >
          <Input
            id="rule-until"
            type="date"
            className="w-44"
            value={draft.availableUntil}
            onChange={(event) => set({ availableUntil: event.target.value })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tx("Repeat")}>
          <Select value={draft.repeat} onValueChange={(value) => set({ repeat: value as Repeat })}>
            <SelectTrigger aria-label={tx("Repeat")} className="w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(REPEAT_TEXT) as Repeat[]).map((value) => (
                <SelectItem key={value} value={value}>
                  {tx.label(REPEAT_TEXT[value])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {draft.repeat === "every_months" ? (
          <Field label={tx("Every how many months")} htmlFor="rule-months">
            <Input
              id="rule-months"
              inputMode="numeric"
              className="w-28"
              value={draft.repeatMonths}
              onChange={(event) => set({ repeatMonths: event.target.value.replace(/\D/g, "") })}
            />
          </Field>
        ) : null}
      </div>
      {draft.repeat === "after_pass" ? (
        <Field label={tx("Test they must pass first")}>
          <TestPicker
            label={tx("Test to pass first")}
            value={afterPass}
            excludeId={excludeId}
            onChange={(next) => {
              setAfterPass(next);
              set({ afterPassInstrumentId: next?.id ?? "" });
            }}
          />
        </Field>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          className="mt-0.5"
          checked={joinCompany || draft.includeFuture}
          disabled={joinCompany}
          onCheckedChange={(checked) => set({ includeFuture: checked === true })}
        />
        <span>
          {tx("Also apply to people who match later")}
          <span className="block text-xs text-muted-foreground">
            {joinCompany
              ? tx("Always on when the test is for new joiners.")
              : tx("For example someone who joins one of these teams next month.")}
          </span>
        </span>
      </label>
      {draft.delivery === "assigned" ? (
        <div className="grid gap-2">
          <p className="text-sm font-semibold">{tx("Reminders")}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="rule-remind">{tx("Remind them")}</label>
            <Input
              id="rule-remind"
              inputMode="numeric"
              className="w-20"
              disabled={draft.dueMode === "none"}
              value={draft.remindDaysBefore}
              onChange={(event) => set({ remindDaysBefore: event.target.value.replace(/\D/g, "") })}
            />
            <span>{tx("days before it is due")}</span>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={draft.remindOverdue}
              disabled={draft.dueMode === "none"}
              onCheckedChange={(checked) => set({ remindOverdue: checked === true })}
            />
            {tx("Remind them once when it is overdue")}
          </label>
          {draft.dueMode === "none" ? (
            <p className="text-xs text-muted-foreground">
              {tx("Set a due date to send reminders.")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {tx("Employees only; candidates never get reminders.")}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ---- dialogs: the list, save as audience --------------------------------------------

function PeopleListDialog({
  choice,
  instrumentId,
  close,
}: {
  choice: NonNullable<PreviewChoice>;
  instrumentId?: string;
  close: () => void;
}) {
  const tx = useAdminText();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const list = useAudiencePeople(choice, instrumentId, page, search, true);
  const people = list.data?.people;
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent className="max-h-[85vh] max-w-xl overflow-auto">
        <DialogHeader>
          <DialogTitle>
            {list.data ? tx("Who this reaches ({0})", list.data.count) : tx("Who this reaches")}
          </DialogTitle>
          <DialogDescription>
            {list.data?.phrase ?? tx("As of now. It updates as people join, move or leave.")}
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label={tx("Search the list")}
          placeholder={tx("Search by name")}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        {list.isPending ? (
          <p role="status" className="py-4 text-sm text-muted-foreground">
            {tx("Loading the list…")}
          </p>
        ) : list.isError && !list.data ? (
          <p role="alert" className="py-4 text-sm text-destructive">
            {tx.label(ruleErrorText(list.error, tx("Couldn't load the list.")))}{" "}
            <button type="button" className="underline" onClick={() => void list.refetch()}>
              {tx("Try again")}
            </button>
          </p>
        ) : people && people.items.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            {search.trim()
              ? tx("Nobody in this audience matches that name.")
              : tx("Nobody matches yet.")}
          </p>
        ) : people ? (
          <>
            <ul className="divide-y divide-border text-sm" aria-busy={list.isFetching}>
              {people.items.map((person) => (
                <li
                  key={person.employee_id}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <span>
                    {person.name}
                    {person.kind === "candidate" ? (
                      <span className="ms-2 text-xs text-muted-foreground">{tx("Candidate")}</span>
                    ) : null}
                  </span>
                  <span className="text-xs text-muted-foreground">{person.email ?? ""}</span>
                </li>
              ))}
            </ul>
            <Pager
              meta={{
                page: people.page,
                page_size: people.page_size,
                total: people.total,
                total_pages: Math.ceil(people.total / Math.max(1, people.page_size)),
              }}
              onPage={setPage}
            />
          </>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SaveAudienceDialog({
  audience,
  close,
  saved,
}: {
  audience: AudienceDefinition;
  close: () => void;
  saved: (id: string) => void;
}) {
  const tx = useAdminText();
  const actions = useSavedAudienceActions();
  const [name, setName] = useState("");
  const submit = () =>
    actions.create.mutate(
      { name: name.trim(), definition: audience },
      {
        onSuccess: (entry) => {
          toast.success(tx("Saved as “{0}”. It's now chosen for this rule.", entry.name));
          saved(entry.id);
        },
      },
    );
  return (
    <Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{tx("Save as audience")}</DialogTitle>
          <DialogDescription>
            {tx(
              "Reuse this group of people in other rules. Rules keep their own copy if you change or remove it later.",
            )}
          </DialogDescription>
        </DialogHeader>
        <Field label={tx("Name")} htmlFor="audience-name">
          <Input
            id="audience-name"
            maxLength={80}
            placeholder={tx("For example: All coaches")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {actions.create.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {tx.label(ruleErrorText(actions.create.error, tx("Couldn't save the audience.")))}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {tx("Cancel")}
          </Button>
          <Button disabled={!name.trim()} loading={actions.create.isPending} onClick={submit}>
            {tx("Save audience")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
