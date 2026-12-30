// Search by name or paste a list of emails. Leaders see their teams' people
// only (the directory scopes them). Used by the rule editor and spec 024.
import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/admin/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { assignEn, type AssignStrings } from "../../../i18n/questionnaires-assign-en";
import { matchEmails, parseEmails } from "../../../model/assignments";
import { usePickerPeople } from "../../../queries/assignments";

export function PeoplePicker({
  ids,
  onChange,
  t = assignEn,
}: {
  ids: string[];
  onChange: (ids: string[]) => void;
  t?: AssignStrings;
}) {
  const s = t.who;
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
    const notes = [s.pasted(found.length)];
    if (missing.length) notes.push(s.pasteMissing(missing.join(", ")));
    if (invalid.length) notes.push(s.pasteInvalid(invalid.join(", ")));
    setPasteNote(notes.join(" "));
    if (!missing.length && !invalid.length) {
      setPasted("");
      setPasting(false);
    }
  };
  if (people.isError)
    return (
      <p className="text-sm text-destructive">
        {s.peopleFailed}{" "}
        <button type="button" className="underline" onClick={() => void people.refetch()}>
          {t.tryAgain}
        </button>
      </p>
    );
  return (
    <div className="grid gap-2">
      {ids.length > 0 ? (
        <ul className="asm-chips" aria-label={s.chosen}>
          {ids.map((id) => {
            const name = byId.get(id)?.name ?? (people.isPending ? t.loading : s.someone);
            return (
              <li key={id} className="asm-chip">
                {name}
                <button
                  type="button"
                  aria-label={s.remove(name)}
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
          aria-label={s.find}
          placeholder={people.isPending ? s.loadingPeople : s.findPlaceholder}
          disabled={people.isPending}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button
          type="button"
          className="asm-more"
          aria-expanded={pasting}
          onClick={() => setPasting((open) => !open)}
        >
          {s.paste}
        </button>
      </div>
      {term ? (
        matches.length === 0 ? (
          <p className="text-xs text-muted-foreground">{s.noMatch(search.trim())}</p>
        ) : (
          <div className="asm-matches" role="listbox" aria-label={s.matches}>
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
            aria-label={s.pasteLabel}
            placeholder={s.pastePlaceholder}
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
          />
          <div>
            <Button size="sm" variant="outline" disabled={!pasted.trim()} onClick={addPasted}>
              {s.pasteAdd}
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
