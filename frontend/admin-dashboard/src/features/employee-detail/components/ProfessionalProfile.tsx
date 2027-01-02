import { useAdminText } from "@/i18n/admin-text";
import { useEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useProfessionalProfile, useProfessionalTeams } from "../queries/professional-profile";
import type { ProfessionalProfile as Profile } from "../model/professional-profile";

export function ProfessionalProfile({ employeeId }: { employeeId: string }) {
  const tx = useAdminText();
  const state = useProfessionalProfile(employeeId);
  if (state.query.isPending) return <p role="status">{tx("Loading professional profile…")}</p>;
  // Authoritative denials must never leave another person's cached details visible.
  if ((state.query.isError && !state.transient) || !state.query.data)
    return (
      <div role="alert">
        <p>
          {state.query.error instanceof Error
            ? state.query.error.message
            : tx("Profile unavailable.")}
        </p>
        <Button onClick={() => void state.query.refetch()}>
          {tx("Retry professional profile")}
        </Button>
      </div>
    );
  return (
    <>
      {state.transient && (
        <div role="alert" aria-label={tx("professional profile refresh unavailable")}>
          <p>
            {tx(
              "Professional profile refresh is unavailable. Your unsaved changes are still here.",
            )}
          </p>
          <Button onClick={() => void state.query.refetch()}>
            {tx("Retry professional profile refresh")}
          </Button>
        </div>
      )}
      <ProfileForm
        key={`${employeeId}:${state.scopeKey}`}
        original={state.query.data}
        state={state}
      />
    </>
  );
}
function ProfileForm({
  original,
  state,
}: {
  original: Profile;
  state: ReturnType<typeof useProfessionalProfile>;
}) {
  const tx = useAdminText();
  const [base, setBase] = useState(original);
  const [saved, setSaved] = useState(false);
  const saving = useRef(false);
  const [team, setTeam] = useState({
    id: original.department_id ?? "",
    name: original.department_name ?? "",
  });
  const [specialization, setSpecialization] = useState(original.specialization ?? "");
  const [seniority, setSeniority] = useState(original.seniority ?? "");
  const [stack, setStack] = useState(original.stack ?? "");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [effectiveSearch, setEffectiveSearch] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setEffectiveSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const teams = useProfessionalTeams(
    base.id,
    { search: effectiveSearch, page },
    open && effectiveSearch === search,
  );
  const dirty =
    team.id !== (base.department_id ?? "") ||
    specialization !== (base.specialization ?? "") ||
    seniority !== (base.seniority ?? "") ||
    stack !== (base.stack ?? "");
  const lastSource = useRef(original);
  useEffect(() => {
    if (
      lastSource.current === original ||
      dirty ||
      state.mutation.isPending ||
      original.revision < base.revision
    )
      return;
    lastSource.current = original;
    setBase(original);
    setTeam({ id: original.department_id ?? "", name: original.department_name ?? "" });
    setSpecialization(original.specialization ?? "");
    setSeniority(original.seniority ?? "");
    setStack(original.stack ?? "");
  }, [original, dirty, state.mutation.isPending, base.revision]);
  useBlocker({
    shouldBlockFn: () => dirty && !window.confirm(tx("Discard your unsaved changes?")),
    enableBeforeUnload: () => dirty,
  });
  function load(profile: Profile) {
    setBase(profile);
    setTeam({ id: profile.department_id ?? "", name: profile.department_name ?? "" });
    setSpecialization(profile.specialization ?? "");
    setSeniority(profile.seniority ?? "");
    setStack(profile.stack ?? "");
    state.mutation.reset();
  }
  const locked = !state.canEdit || state.mutation.isPending;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{tx("Professional profile")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">
          {tx(
            "One shared employee record for HR and assessments. Team membership is managed in HR Teams. A single active team is used automatically; choose a primary team when there are several.",
          )}
        </p>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (locked || saving.current) return;
            saving.current = true;
            try {
              const saved = await state.mutation.mutateAsync({
                expected_revision: base.revision,
                specialization: specialization || null,
                seniority: seniority || null,
                stack: stack || null,
                ...(team.id !== (base.department_id ?? "")
                  ? { primary_team_id: team.id || null }
                  : {}),
              });
              load(saved);
              setSaved(true);
            } catch {
              /* Mutation state retains the real error and unsaved input. */
            } finally {
              saving.current = false;
            }
          }}
        >
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="professional-team">{tx("Primary HR team")}</Label>
              <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="professional-team"
                    className="h-auto min-h-11 max-w-full whitespace-normal text-start"
                    aria-expanded={open}
                    aria-controls="professional-team-choices"
                    type="button"
                    variant="outline"
                    disabled={locked || !base.can_choose_primary_team}
                  >
                    {team.name || tx("Choose an existing membership")}
                  </Button>
                </PopoverTrigger>
                {open && (
                  <PopoverContent
                    className="w-[min(24rem,calc(100vw-2rem))] max-h-[min(30rem,var(--radix-popover-content-available-height))] space-y-2 overflow-y-auto p-3"
                    align="start"
                    collisionPadding={16}
                    id="professional-team-choices"
                    role="dialog"
                    aria-label={tx("Choose a primary HR team")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && event.target instanceof HTMLInputElement)
                        event.preventDefault();
                    }}
                  >
                    <Label htmlFor="professional-team-search">{tx("Search memberships")}</Label>
                    <Input
                      id="professional-team-search"
                      autoFocus
                      maxLength={120}
                      disabled={locked}
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                    />
                    {teams.isPending ? (
                      <p role="status">{tx("Loading memberships…")}</p>
                    ) : teams.isError ? (
                      <div role="alert">
                        <p>
                          {teams.error instanceof Error
                            ? teams.error.message
                            : tx("Memberships unavailable.")}
                        </p>
                        <Button type="button" onClick={() => void teams.refetch()}>
                          {tx("Retry memberships")}
                        </Button>
                      </div>
                    ) : (
                      <>
                        {teams.data?.data.map((row) => (
                          <Button
                            className="mr-2 h-auto min-h-11 max-w-full whitespace-normal text-start"
                            type="button"
                            variant="outline"
                            key={row.id}
                            onClick={() => {
                              setTeam(row);
                              setOpen(false);
                            }}
                          >
                            {row.name}
                          </Button>
                        ))}
                        {teams.data?.data.length === 0 && (
                          <p>
                            {tx(
                              "No matching active memberships. Add the employee to a team in HR Teams first.",
                            )}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={page === 1}
                            onClick={() => setPage(page - 1)}
                          >
                            {tx("Previous memberships")}
                          </Button>
                          <span>
                            {tx("Page")} {page}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={page >= Number(teams.data?.meta.total_pages ?? 0)}
                            onClick={() => setPage(page + 1)}
                          >
                            {tx("Next memberships")}
                          </Button>
                        </div>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setTeam({ id: "", name: "" });
                        setOpen(false);
                      }}
                    >
                      {tx("Use automatic primary team")}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                      {tx("Close memberships")}
                    </Button>
                  </PopoverContent>
                )}
              </Popover>
            </div>
            <div className="space-y-2">
              <Label htmlFor="professional-seniority">{tx("Seniority")}</Label>
              <select
                className="h-11 w-full rounded-md border bg-background px-3"
                id="professional-seniority"
                value={seniority}
                disabled={locked}
                onChange={(e) => setSeniority(e.target.value)}
              >
                <option value="">{tx("Not set")}</option>
                {["junior", "mid", "senior", "lead"].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="professional-specialization">{tx("Specialization")}</Label>
              <Input
                id="professional-specialization"
                value={specialization}
                maxLength={40}
                pattern="[a-z][a-z0-9_-]*"
                disabled={locked}
                placeholder={tx("e.g. backend")}
                onChange={(e) => setSpecialization(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {tx(
                  "Use the approved role key when available. Assessment eligibility is reviewed separately.",
                )}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="professional-stack">{tx("Technology stack")}</Label>
              <Input
                id="professional-stack"
                value={stack}
                maxLength={120}
                disabled={locked}
                onChange={(e) => setStack(e.target.value)}
              />
            </div>
          </div>
          {state.mutation.isError && (
            <div role="alert">
              <p>{state.mutation.error.message}</p>
              {state.conflict && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    const latest = await state.query.refetch();
                    if (latest.data && !latest.isError) load(latest.data);
                  }}
                >
                  {tx("Load latest version")}
                </Button>
              )}
            </div>
          )}
          {state.canEdit && (
            <div className="flex gap-2">
              <Button type="submit" disabled={locked || !dirty}>
                {state.mutation.isPending ? tx("Saving…") : tx("Save professional profile")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={locked || !dirty}
                onClick={() => load(base)}
              >
                {tx("Reset changes")}
              </Button>
            </div>
          )}
          {dirty && <p role="status">{tx("You have unsaved changes.")}</p>}
          {!dirty && saved && <p role="status">{tx("Professional profile saved.")}</p>}
        </form>
      </CardContent>
    </Card>
  );
}
