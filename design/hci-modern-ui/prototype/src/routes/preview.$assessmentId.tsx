import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, EyeOff, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { PreviewLabel, ThemeToggle } from "@/components/hc/app-shell";
import { BrandLogo } from "@/components/hc/brand";
import { useHc } from "@/components/hc/store";
import { ProgressBar } from "@/components/hc/ui";
import { Button } from "@/components/ui/button";
import { pageHead } from "@/lib/hc/head";
import { stringSearch } from "@/lib/hc/search";
import { draftVersion, inUseVersion, questionCount } from "@/lib/hc/selectors";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/preview/$assessmentId")({
  validateSearch: stringSearch(["employee", "v"] as const),
  head: () =>
    pageHead(
      "Participant preview",
      "How an assessment looks to a participant. Answers are not saved and no answer key is shown.",
    ),
  component: ParticipantPreview,
});

function ParticipantPreview() {
  const { assessmentId } = Route.useParams();
  const { employee: employeeId, v } = Route.useSearch();
  const { state } = useHc();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [done, setDone] = useState(false);

  const assessment = state.assessments.find((a) => a.id === assessmentId);
  const used = assessment ? inUseVersion(assessment) : null;
  const draft = assessment ? draftVersion(assessment) : null;
  const version = v === "draft" && draft ? draft : (used ?? draft);
  const employee = state.employees.find((e) => e.id === employeeId);

  const exit: ReactNode = employee ? (
    <Link to="/employees/$employeeId" params={{ employeeId: employee.id }}>
      <X aria-hidden="true" />
      Exit preview
    </Link>
  ) : assessment ? (
    <Link to="/assessments/$assessmentId" params={{ assessmentId: assessment.id }}>
      <X aria-hidden="true" />
      Exit preview
    </Link>
  ) : (
    <Link to="/assessments">
      <X aria-hidden="true" />
      Exit preview
    </Link>
  );

  const total = questionCount(version ?? null);
  const answered = Object.keys(answers).length;
  const section = version?.sections[step];
  const sectionCount = version?.sections.length ?? 0;
  const offset = version?.sections.slice(0, step).reduce((n, s) => n + s.questions.length, 0) ?? 0;

  return (
    <div className="min-h-screen">
      <header className="border-b border-border/70 bg-card">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <BrandLogo tone="surface" size={40} />
          <div className="flex flex-wrap items-center gap-2">
            <PreviewLabel />
            <ThemeToggle />
            <Button asChild variant="outline">
              {exit}
            </Button>
          </div>
        </div>
      </header>

      <main id="main" className="page-enter mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        {!assessment || !version ? (
          <div className="surface p-8 text-center">
            <h1 className="text-[1.75rem] font-bold">Nothing to preview</h1>
            <p className="mt-2 text-muted-foreground">
              This assessment is not part of the sample records.
            </p>
          </div>
        ) : (
          <>
            <p className="flex gap-2 rounded-xl bg-secondary p-3 text-secondary-foreground">
              <EyeOff aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <span>
                Participant view of version {version.version}
                {version.state === "draft" ? " (draft)" : ""}. Answers are not saved or scored, and
                no answer key is shown. Questions are illustrative.
              </span>
            </p>

            <h1 className="mt-6 text-[1.75rem] font-bold leading-tight tracking-tight sm:text-[2rem]">
              {assessment.name}
            </h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Clock aria-hidden="true" className="size-4" />
                About {assessment.durationMinutes} minutes
              </span>
              <span className="tnum">
                {answered} of {total} answered
              </span>
            </p>
            <ProgressBar
              className="mt-3"
              value={answered}
              max={total}
              label={`${answered} of ${total} questions answered`}
            />

            {done ? (
              <section className="surface mt-6 p-6 text-center sm:p-8" aria-labelledby="done-title">
                <CheckCircle2 aria-hidden="true" className="mx-auto size-10 text-success" />
                <h2 id="done-title" className="mt-3 text-[1.3125rem] font-bold">
                  End of preview
                </h2>
                <p className="mx-auto mt-1 max-w-md text-muted-foreground">
                  A participant would submit here. Nothing was recorded, scored or sent in this
                  preview.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setAnswers({});
                      setStep(0);
                      setDone(false);
                    }}
                  >
                    Restart preview
                  </Button>
                  <Button asChild>{exit}</Button>
                </div>
              </section>
            ) : section ? (
              <form
                className="mt-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (step < sectionCount - 1) setStep(step + 1);
                  else setDone(true);
                }}
              >
                <section
                  key={section.id}
                  className="surface page-enter p-[min(1.25rem,5vw)] sm:p-6"
                  aria-labelledby="section-title"
                >
                  <p className="text-sm text-muted-foreground tnum">
                    Section {step + 1} of {sectionCount}
                  </p>
                  <h2 id="section-title" className="text-[1.3125rem] font-bold">
                    {section.title}
                  </h2>

                  <div className="mt-4 space-y-6">
                    {section.questions.map((question, qi) => (
                      <fieldset key={question.id}>
                        <legend className="font-semibold">
                          <span className="tnum">{offset + qi + 1}.</span> {question.text}
                        </legend>
                        <div className="mt-2 grid gap-2">
                          {question.options.map((option, oi) => {
                            const key = `${section.id}:${question.id}`;
                            const checked = answers[key] === oi;
                            return (
                              <label
                                key={oi}
                                className={cn(
                                  "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 transition-colors duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
                                  checked
                                    ? "border-primary bg-secondary font-semibold text-secondary-foreground"
                                    : "border-input hover:bg-muted/60",
                                )}
                              >
                                <input
                                  type="radio"
                                  name={key}
                                  checked={checked}
                                  onChange={() => setAnswers((prev) => ({ ...prev, [key]: oi }))}
                                  className="size-5 shrink-0 cursor-pointer accent-primary outline-hidden"
                                />
                                {option}
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    ))}
                  </div>
                </section>

                <div className="mt-4 flex flex-wrap justify-between gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={step === 0}
                    onClick={() => setStep(step - 1)}
                  >
                    <ArrowLeft aria-hidden="true" />
                    Back
                  </Button>
                  <Button type="submit">
                    {step < sectionCount - 1 ? "Next section" : "Finish preview"}
                    <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              </form>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
