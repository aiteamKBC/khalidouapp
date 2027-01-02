import { useAdminText } from "@/i18n/admin-text";
import { useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import type { CandidateExamOption } from "../../model/candidates";
import { examLine, type CandidateForm, type FormProblems } from "../../model/candidate-view";
import { useTeamOptions } from "../../queries/admin-common";
import { useCandidateExamOptions } from "../../queries/candidates";
import { ErrorNote, Field } from "../admin/AdminParts";
import { useDebounced } from "../admin/admin-ui";
import "./candidates.css";

const NO_TEAM = "none";

/** Name, email, phone, position, team applied to, interview date. HR only. */
export function CandidateFields({
  form,
  set,
  problems,
  idPrefix,
}: {
  form: CandidateForm;
  set: (patch: Partial<CandidateForm>) => void;
  /** Shown only after the first save attempt. */
  problems: FormProblems | null;
  idPrefix: string;
}) {
  const tx = useAdminText();
  const teams = useTeamOptions();
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={tx("Full name")} htmlFor={id("name")} error={problems?.name}>
        <Input
          id={id("name")}
          value={form.name}
          autoComplete="off"
          maxLength={200}
          onChange={(event) => set({ name: event.target.value })}
        />
      </Field>
      <Field label={tx("Email")} htmlFor={id("email")} error={problems?.email}>
        <Input
          id={id("email")}
          type="email"
          value={form.email}
          autoComplete="off"
          onChange={(event) => set({ email: event.target.value })}
        />
      </Field>
      <Field label={tx("Phone (optional)")} htmlFor={id("phone")} error={problems?.phone}>
        <Input
          id={id("phone")}
          type="tel"
          value={form.phone}
          autoComplete="off"
          maxLength={40}
          onChange={(event) => set({ phone: event.target.value })}
        />
      </Field>
      <Field label={tx("Position applied for")} htmlFor={id("position")} error={problems?.position}>
        <Input
          id={id("position")}
          value={form.position}
          maxLength={200}
          onChange={(event) => set({ position: event.target.value })}
        />
      </Field>
      <Field
        label={tx("Team applied to (optional)")}
        htmlFor={id("team")}
        hint={tx("Its leader sees his results. He joins the team only if hired.")}
      >
        <Select
          value={form.applied_team_id || NO_TEAM}
          onValueChange={(value) => set({ applied_team_id: value === NO_TEAM ? "" : value })}
        >
          <SelectTrigger id={id("team")}>
            <SelectValue placeholder={teams.isPending ? tx("Loading teams…") : tx("No team")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_TEAM}>{tx("No team")}</SelectItem>
            {(teams.data ?? []).map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={tx("Interview date (optional)")}
        htmlFor={id("interview")}
        error={problems?.interview_date}
      >
        <DateInput
          id={id("interview")}
          value={form.interview_date}
          onChange={(event) => set({ interview_date: event.target.value })}
        />
      </Field>
    </div>
  );
}

/**
 * Multi-select over published exam-track tests from any team. The search runs
 * on the server; the list stays short and scrolls. `exclude` hides exams he
 * already has.
 */
export function ExamPicker({
  selected,
  onChange,
  exclude = [],
  idPrefix,
}: {
  selected: string[];
  onChange: (ids: string[]) => void;
  exclude?: string[];
  idPrefix: string;
}) {
  const tx = useAdminText();
  const [search, setSearch] = useState("");
  const term = useDebounced(search, 300);
  const options = useCandidateExamOptions(term);
  // Remember what was picked so a chosen exam stays listed while searching.
  const [picked, setPicked] = useState<Record<string, CandidateExamOption>>({});
  const visible = (options.data ?? []).filter((option) => !exclude.includes(option.instrument_id));
  const chosenHidden = selected
    .filter((id) => !visible.some((option) => option.instrument_id === id))
    .map((id) => picked[id])
    .filter((option): option is CandidateExamOption => Boolean(option));
  const toggle = (option: CandidateExamOption, on: boolean) => {
    setPicked((current) => ({ ...current, [option.instrument_id]: option }));
    onChange(
      on
        ? [...new Set([...selected, option.instrument_id])]
        : selected.filter((id) => id !== option.instrument_id),
    );
  };
  const rows = [...chosenHidden, ...visible];
  return (
    <div className="cand-picker">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id={`${idPrefix}-exam-search`}
          aria-label={tx("Search published exams")}
          placeholder={tx("Search exams by title or code")}
          className="pl-9"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {options.isError && options.data === undefined ? (
        <ErrorNote
          error={options.error}
          subject={tx("published exams")}
          retry={() => void options.refetch()}
        />
      ) : options.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          {tx("Loading published exams…")}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {term.trim()
            ? tx("No published exam matches that search.")
            : tx("There are no published exams in the bank yet.")}
        </p>
      ) : (
        <div className="cand-picker-list" role="group" aria-label={tx("Published exams")}>
          {rows.map((option) => {
            const checked = selected.includes(option.instrument_id);
            return (
              <label key={option.instrument_id}>
                <Checkbox
                  checked={checked}
                  onCheckedChange={(value) => toggle(option, value === true)}
                />
                <span>
                  {examLine(option)}
                  <small>
                    {[
                      option.subject,
                      option.time_limit_minutes ? `${option.time_limit_minutes} min` : null,
                    ]
                      .filter(Boolean)
                      .join(", ") || tx("No subject")}
                  </small>
                </span>
              </label>
            );
          })}
        </div>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {selected.length === 0
          ? tx("No exams chosen.")
          : selected.length === 1
            ? tx("1 exam chosen.")
            : tx("{0} exams chosen.", selected.length)}
      </p>
    </div>
  );
}
