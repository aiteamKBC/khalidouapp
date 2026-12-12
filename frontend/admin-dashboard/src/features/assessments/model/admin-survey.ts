// Pure guidance for the anonymous staff survey notice and schedule counts.

export const NOTICE_MIN = 20;
export const NOTICE_MAX = 4000;

const OVERPROMISE = [
  /never\s+be\s+(identified|recogni[sz]ed|traced|linked)/i,
  /can(?:not|'t)\s+(ever\s+)?be\s+(identified|recogni[sz]ed|traced)/i,
  /(100\s*%|completely|totally|fully)\s+anonymous/i,
  /impossible\s+to\s+(identify|recogni[sz]e|trace)/i,
  /no\s+one\s+(can|will)\s+(ever\s+)?(know|tell)/i,
];

/**
 * The notice must say that no name or ID is stored with the answers, and must
 * not promise that answers can never be recognised (small teams and free text
 * can still point to a person).
 */
export function noticeProblems(text: string): string[] {
  const problems: string[] = [];
  const trimmed = text.trim();
  if (trimmed.length < NOTICE_MIN) problems.push(`Write at least ${NOTICE_MIN} characters.`);
  if (trimmed.length > NOTICE_MAX) problems.push(`Keep the notice under ${NOTICE_MAX} characters.`);
  if (!/\bname/i.test(trimmed) || !/\b(id|identifier|employee number)\b/i.test(trimmed))
    problems.push("Say that no name or ID is stored with the answers.");
  if (OVERPROMISE.some((pattern) => pattern.test(trimmed)))
    problems.push(
      "Don't promise answers can never be recognised: in a small team or in written comments they sometimes can be.",
    );
  return problems;
}

export const SUGGESTED_NOTICE =
  "Your answers are stored without your name, ID or device. We only record that you took part, " +
  "so we can stop reminding you. Results are shown as team and company averages. In a very small " +
  "team, or in written comments, an answer can sometimes be recognised, so write only what you are " +
  "comfortable sharing.";

export type WindowPhase = "scheduled" | "open" | "closed";

export const PHASE_TEXT: Record<WindowPhase, string> = {
  scheduled: "Opens soon",
  open: "Open now",
  closed: "Closed",
};

/** "12 of 40 took part" — never a list of who did not. */
export function participationText(participation: number, eligible: number) {
  return eligible > 0 ? `${participation} of ${eligible} took part` : `${participation} took part`;
}

export function isoDateOffset(days: number, fromMs: number) {
  return new Date(fromMs + days * 86_400_000).toISOString().slice(0, 10);
}
