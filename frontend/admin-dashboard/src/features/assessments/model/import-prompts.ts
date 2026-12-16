// Ready-to-send prompts for ChatGPT or Claude that produce a file our importer
// reads first time. Pure text builders: every rule below mirrors the server
// parser in backend/app/services/assessment_import.py (columns, kinds, key
// formats, the KBC Word layout). Change both together.
import type { AssessmentKind, Track } from "./contracts.ts";

export type PromptDetails = {
  code: string;
  title: string;
  track: Track;
  kind: AssessmentKind;
};

/** Exactly the template's header row, in order (server: COLUMNS). */
export const TEMPLATE_COLUMNS = [
  "section",
  "item_id",
  "kind",
  "prompt",
  "prompt_ar",
  "choice_a",
  "choice_b",
  "choice_c",
  "choice_d",
  "choice_e",
  "choice_f",
  "choice_g",
  "choice_h",
  "choice_a_ar",
  "choice_b_ar",
  "choice_c_ar",
  "choice_d_ar",
  "choice_e_ar",
  "choice_f_ar",
  "choice_g_ar",
  "choice_h_ar",
  "answer",
  "rationale",
  "numeric_format",
  "scale_min",
  "scale_max",
  "label_min",
  "label_max",
  "label_min_ar",
  "label_max_ar",
  "label_1",
  "label_2",
  "label_3",
  "label_4",
  "label_5",
  "label_6",
  "label_7",
  "label_8",
  "label_9",
  "label_10",
  "label_1_ar",
  "label_2_ar",
  "label_3_ar",
  "label_4_ar",
  "label_5_ar",
  "label_6_ar",
  "label_7_ar",
  "label_8_ar",
  "label_9_ar",
  "label_10_ar",
  "allow_na",
  "passage_id",
  "passage",
  "passage_ar",
  "table",
  "table_ar",
] as const;

const SCORED_KINDS: readonly AssessmentKind[] = ["exam", "reasoning", "conduct"];

export const isScoredKind = (kind: AssessmentKind) => SCORED_KINDS.includes(kind);

/** Letters, digits, - and _ only; used for the Word file name and question IDs. */
export const wordCode = (code: string) => {
  const letters = code
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 8);
  return letters.length >= 2 ? letters : "";
};

function brief(details: PromptDetails) {
  const title = details.title.trim() || "[write the test title]";
  const scored = isScoredKind(details.kind);
  return [
    "TEST BRIEF (edit the lines in brackets before sending):",
    `- Title: ${title}`,
    `- Code: ${details.code.trim() || "[for example PYS-02]"}`,
    `- Purpose: ${
      scored
        ? "a scored test with one right answer per question"
        : "a questionnaire with no right answers (answers are ratings or free text)"
    }`,
    "- Subject and level: [for example Python, level 2 of 6, for junior developers]",
    "- Number of questions: [for example 20]",
    "- Sections, if any: [for example Syntax, Data structures, Debugging]",
    "- Languages: [English only, or English and Arabic]",
    "- Topics to cover or avoid: [optional]",
  ].join("\n");
}

const COMMON_RULES = [
  "Write original questions. Do not copy questions from published tests, books or websites.",
  "Each question must stand on its own and be answerable without outside material, unless you give that material in a passage or table on the same row.",
  "Use plain, unambiguous wording. No trick questions, no 'all of the above' or 'none of the above'.",
  "Do not include personal data, real people's names or company secrets.",
];

export function spreadsheetPrompt(details: PromptDetails): string {
  const scored = isScoredKind(details.kind);
  const header = TEMPLATE_COLUMNS.join(",");
  return `You are preparing a test for import into our assessment system. Produce ONE spreadsheet that follows the rules below exactly. The importer is strict: wrong column names, extra columns or a wrong answer format make it skip rows.

${brief(details)}

OUTPUT
- If you can create files, give me an .xlsx file with one sheet. Otherwise give a CSV (UTF-8, comma separated, every cell that contains a comma, quote or line break wrapped in double quotes, quotes doubled) inside one code block, and nothing else in that block.
- The first row must be exactly this header, in this order, with all ${TEMPLATE_COLUMNS.length} columns, even the ones you leave empty:
${header}
- Then one row per question. No title rows, notes, totals or blank rows between questions. At most 400 questions.

COLUMNS
- section: optional group name, for example "Debugging". Questions with the same section are scored together as a section score. Keep the same spelling for every row of a section.
- item_id: a unique ID per question, for example Q01, Q02 ... Never reuse an ID.
- kind: exactly one of single_choice, numeric, scale, free_text.
  - single_choice: a question with 2 to 8 options in choice_a..choice_h (fill them in order, A first; leave the unused ones at the end empty).
  - numeric: the person types a number; answer is that number.
  - scale: a rating from scale_min to scale_max (default 1 to 10). No right answer.
  - free_text: a written answer${scored ? " that HR or the named marker marks by hand" : ""}. No answer key.
- prompt: the question in English (required, under 8000 characters).
- prompt_ar: the same question in Arabic, or empty.
- choice_a .. choice_h: the options of a single_choice question, in English. Leave them empty for every other kind. Do not put the letter in the cell (write "Paris", not "A. Paris"). An option left empty before a filled one becomes a letter-only option: only use that when the question's picture shows the options, and attach the picture in the editor after import.
- choice_a_ar .. choice_h_ar: the same options in Arabic, or empty.
- answer: ${
    scored
      ? `the answer key.
  - single_choice: one capital letter from A to H, matching one of the question's options. Exactly one correct option per question.
  - numeric: the exact number or fraction, for example 42, -3.5, 3/4. With numeric_format two_decimal it must have exactly two decimals, for example 0.75.
  - scale and free_text: leave empty.
- rationale: one or two sentences on why the key is right. Only HR sees it; never visible to the person tested.`
      : `leave empty for every row (a questionnaire has no right answers).
- rationale: leave empty.`
  }
- numeric_format: for numeric questions only: exact (default, also accepts fractions) or two_decimal. Otherwise empty.
- scale_min, scale_max: whole numbers for scale questions only, scale_min smaller than scale_max, usually 1 and 10. Empty for other kinds.
- label_min, label_max: optional words for the two ends of a scale, for example "Strongly disagree" and "Strongly agree"; label_min_ar and label_max_ar for Arabic. Scale questions only.
- label_1 .. label_10: optional words for EVERY point of a 1 to 10 scale, label_1 for the lowest point, for example "Hate it" ... "Love it". Fill all ten or leave all ten empty; label_1 and label_10 replace label_min and label_max. label_1_ar .. label_10_ar are the same in Arabic (fill all ten when the test has Arabic). Scale questions only.
- allow_na: yes when a scale question may be answered "not applicable"; otherwise empty. Scale questions only.
- passage_id, passage, passage_ar: for several questions about one reading text. Give the text a short ID such as P1, put that ID in passage_id on every question about it, and write the full text in passage (and passage_ar) on the FIRST of those rows only. Use exactly the same text if you repeat it.
- table, table_ar: an optional table for the question. One line per table row, cells separated by |, the first line is the header. In CSV the whole table is one quoted cell with line breaks. The Arabic table must have the same number of rows and columns.

RULES
${COMMON_RULES.map((rule) => `- ${rule}`).join("\n")}
${
  scored
    ? `- Mix difficulty from easy to hard. Wrong options must be plausible but clearly wrong to someone who knows the subject.
- Spread the correct letter across the options (A to H); do not favour one letter.
- The system scores the test out of 10 from the answer keys; HR sets the pass mark. free_text questions need a person to mark them, so use them only when the brief asks.`
    : `- Use scale for statements people rate and free_text for open questions. Phrase statements in the first person, for example "I know what is expected of me at work."`
}

Before you answer, check every row: the kind is one of the four words, the options match the kind, ${
    scored ? "every single_choice and numeric row has a valid answer, " : ""
  }and no cell outside a question's kind is filled.`;
}

export function wordPrompt(details: PromptDetails): string {
  const scored = isScoredKind(details.kind);
  const code = wordCode(details.code) || "ABC";
  const title = details.title.trim() || "[Test title]";
  return `You are preparing a test as a Word document for import into our assessment system. The importer reads a fixed layout (the "KBC layout"). Follow it exactly; anything it can't read is skipped.

${brief(details)}

FILE
- Give me a .docx file named exactly: ${code} - ${title}.docx
- ${code} is the question code: 2 to 8 capital letters, no digits or dashes. Every question ID is this code plus two digits: ${code}01, ${code}02 ... ${code}99 (at most 99 questions).
- Use plain paragraphs. Do NOT use Word's automatic numbering, bullets, text boxes or columns: type every number and letter as ordinary text.

${
  scored
    ? `LAYOUT (multiple-choice test)
1. Optional instructions for the person taking the test: normal paragraphs at the top, before the first question.
2. Each question, in this order:
   a. One paragraph that starts with the ID, a space, then the English question:
      ${code}01 Which keyword defines a function in Python?
   b. Optional: one paragraph with the Arabic question.
   c. One paragraph with all the English options on the same line, separated by semicolons, each starting with a capital letter and a full stop:
      A. func; B. def; C. function; D. lambda
   d. Optional: one paragraph with the same Arabic options in the same form, still using the Latin letters A. B. C. ...
3. Every question has 2 to 8 options, lettered in order from A (A to H at most). Exactly one is correct.

ANSWER KEY (a SEPARATE .docx file, so the key is never inside the paper)
- Name it: ${code} - ${title} - keys.docx
- It contains one table. First row (header): ID | Key | Rationale
- Then one row per question: ${code}01 | B | def is the keyword that starts a function definition.
- Key is a single capital letter A to H, matching one of the question's options. Rationale is one short sentence; only HR sees it.`
    : `LAYOUT (rating questionnaire, every question rated 1 to 10)
1. Optional instructions: normal paragraphs at the top.
2. One table for the questions. First row (header): ID | English | Arabic
   Then one row per statement: ${code}01 | I know what is expected of me at work. | [Arabic text or empty]
3. Optional sections: a second table. First row (header): Dimension | Description | Items
   One row per section, the Items cell naming its questions as a range or list, for example ${code}01–${code}05 or ${code}06, ${code}08. Together the sections must cover every question exactly once.
4. Optional words for the scale: a table whose first row (header) is Score | English anchor | Arabic. Give rows 1 and 10 to name only the two ends, or one row for every score 1 to 10 to name every point, for example 7 | Somewhat enjoy | [Arabic or empty].
5. If some statements are worded negatively, add a paragraph that starts with "Reverse scoring:" followed by their IDs, for example: Reverse scoring: ${code}03, ${code}07. If there are none, write "Reverse scoring: none".
6. No answer key: a questionnaire has no right answers.`
}

RULES
${COMMON_RULES.map((rule) => `- ${rule}`).join("\n")}
- Nothing after the last question except, if you need it, a heading "Administrator guide" followed by notes for HR (the importer stops reading questions there).
${
  scored
    ? "- Mix difficulty from easy to hard and spread the correct letter across the options (A to H). Wrong options must be plausible but clearly wrong to someone who knows the subject.\n- Images can't be imported from Word; if a question needs a figure, describe it in words or leave the question out."
    : "- Phrase statements in the first person."
}

Before you answer, check that every question ID is ${code} plus two digits with no gaps or repeats${
    scored
      ? ", every question has 2 to 8 options from A (at most A to H) on one line, and the key file lists every ID"
      : ""
  }.`;
}

export const promptFileName = (source: "spreadsheet" | "word", code: string) =>
  `${(code.trim() || "test").replace(/[^A-Za-z0-9_-]+/g, "-")}-${source}-ai-prompt.txt`;
