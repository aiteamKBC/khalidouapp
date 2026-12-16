// Spec 021 part 3: person and test text for the Logs rows.
import type { LogsStrings } from "../../../i18n/admin-logs-en";
import type { LogPerson, LogTest } from "../../../model/logs";

export function personText(t: LogsStrings, person: LogPerson | null) {
  if (!person) return null;
  return person.type === "candidate" ? `${person.name} (${t.row.candidate})` : person.name;
}

export const testText = (test: LogTest | null) =>
  test ? (test.code ? `${test.title} (${test.code})` : test.title) : null;
