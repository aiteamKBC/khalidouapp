// Spec 021 part 3: the body of a "Report a problem" (exam page, exam list,
// questionnaire player). Pure: the caller passes what the page knows; the
// browser facts come from the `env` argument. Tested in client-errors.test.ts.

import type { ClientError } from "./clientErrors.ts";
import type { ProblemType, ProblemWhere } from "./logs.ts";

export const PROBLEM_MESSAGE_MAX = 1000;

export type ProblemBody = {
  where: ProblemWhere;
  problem_type: ProblemType;
  message: string;
  attempt_id?: string;
  context: {
    question_number?: number;
    language: string;
    browser: string;
    screen: string;
    online: boolean | null;
    client_errors: ClientError[];
  };
};

export type ProblemEnv = {
  userAgent?: string;
  screen?: { width: number; height: number } | null;
  online?: boolean;
};

export function problemBody(input: {
  where: ProblemWhere;
  type: ProblemType;
  message: string;
  attemptId?: string | null;
  questionNumber?: number | null;
  language: string;
  errors: ClientError[];
  env: ProblemEnv;
}): ProblemBody {
  const screen = input.env.screen;
  return {
    where: input.where,
    problem_type: input.type,
    message: input.message.trim().slice(0, PROBLEM_MESSAGE_MAX),
    ...(input.attemptId ? { attempt_id: input.attemptId } : {}),
    context: {
      ...(input.questionNumber && input.questionNumber > 0
        ? { question_number: Math.min(1000, Math.floor(input.questionNumber)) }
        : {}),
      language: input.language.slice(0, 10),
      browser: (input.env.userAgent ?? "").slice(0, 300),
      screen: screen ? `${Math.round(screen.width)}x${Math.round(screen.height)}` : "",
      online: typeof input.env.online === "boolean" ? input.env.online : null,
      client_errors: input.errors.slice(-20),
    },
  };
}
