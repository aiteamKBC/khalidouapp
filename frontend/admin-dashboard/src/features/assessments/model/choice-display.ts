// Pure display rules shared by the exam station, the employee player, the
// survey and the admin preview (spec 020). Letters stay A-H in Arabic too.

type DisplayChoice = {
  id: string;
  text?: string | null;
  text_ar?: string | null;
  stimulus_asset_id?: string | null;
};

/** The option text in the answering language ("" for a letter-only option). */
export function choiceText(choice: DisplayChoice, language: string | null): string {
  const text = (language === "ar" && choice.text_ar?.trim()) || choice.text?.trim() || "";
  return text;
}

/**
 * True when every option is letter-only (no text in this language and no
 * option picture): the options become one row of large letter buttons.
 */
export function isLetterRow(choices: readonly DisplayChoice[], language: string | null): boolean {
  return (
    choices.length > 0 &&
    choices.every((choice) => !choiceText(choice, language) && !choice.stimulus_asset_id)
  );
}

/**
 * The section name to show beside "Question N", or null. The server blanks the
 * section when a test hides section names; the admin preview passes `show`.
 */
export function sectionLabel(section: string | null | undefined, show = true): string | null {
  const name = section?.trim() ?? "";
  return show && name ? name : null;
}
