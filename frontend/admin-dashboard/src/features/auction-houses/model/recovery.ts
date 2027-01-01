// Content, never a credential, recording or attachment. Different accounts never share keys.
export function draftKey(identity: string, house: string) {
  return identity === "nobody" || identity.includes("current-session")
    ? ""
    : "kh:task:1:" + identity + ":" + house;
}
function validContent(value: Record<string, unknown>) {
  const draft = value.draft as Record<string, unknown>;
  const routine = value.routine as { on?: boolean; name?: { en?: string; ar?: string } };
  const crew = value.crew as
    | { lead_job: string; members: { job: string; employee_id: string; percent: number }[] }
    | undefined;
  const string = (x: unknown) => typeof x === "string";
  return (
    draft &&
    typeof routine?.on === "boolean" &&
    string(routine.name?.en) &&
    string(routine.name?.ar) &&
    [
      "title",
      "description",
      "points",
      "reason",
      "why",
      "start",
      "deadline",
      "hours",
      "checkText",
      "labelText",
      "min",
      "max",
      "units",
    ].every((k) => string(draft[k])) &&
    ["labels", "checklist", "dependsOn", "teamIds", "employeeIds"].every(
      (k) => Array.isArray(draft[k]) && draft[k].every(string),
    ) &&
    !!draft.scores &&
    typeof draft.scores === "object" &&
    Array.isArray(draft.parts) &&
    draft.parts.every(
      (part) => part && [part.title, part.min, part.max, part.deadline].every(string),
    ) &&
    ["clock", "weight", "until", "proof", "cadence"].every((k) => string(value[k])) &&
    ["either", "team", "solo"].includes(String(value.auctionMode)) &&
    ["publish", "give"].includes(String(value.wanted)) &&
    (!crew ||
      (string(crew.lead_job) &&
        Array.isArray(crew.members) &&
        crew.members.every(
          (member) =>
            member &&
            string(member.employee_id) &&
            string(member.job) &&
            Number.isFinite(member.percent),
        )))
  );
}
export function recover<T>(raw: string | null, now: number): T | undefined {
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.at === "number" &&
      parsed.at <= now &&
      now - parsed.at < 86400000 &&
      parsed.content &&
      validContent(parsed.content) &&
      typeof parsed.content?.creationToken === "string"
    )
      return parsed.content as T;
  } catch {
    /* Invalid local copy. Never send it. */
  }
}
