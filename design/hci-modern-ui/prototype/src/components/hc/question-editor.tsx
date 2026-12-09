import { AlertCircle, ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { Section } from "@/lib/hc/types";
import { cn } from "@/lib/utils";

import { inputClass } from "./ui";

const iconBtn =
  "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** Validation for a local draft: no empty text, and at least two options per question. */
export function validateSections(sections: Section[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const s of sections) {
    if (!s.title.trim()) errors[`${s.id}:title`] = "Enter a section title.";
    for (const question of s.questions) {
      const key = `${s.id}:${question.id}`;
      if (!question.text.trim()) errors[`${key}:text`] = "Enter the question text.";
      if (question.options.length < 2) errors[`${key}:options`] = "Add at least two options.";
      question.options.forEach((o, i) => {
        if (!o.trim()) errors[`${key}:o${i}`] = "Enter the option text or remove it.";
      });
    }
  }
  return errors;
}

function ErrorLine({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-destructive">
      <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
      {message}
    </p>
  );
}

export function QuestionEditor({
  initial,
  targetLabel,
  onSave,
  onCancel,
}: {
  initial: Section[];
  targetLabel: string;
  onSave: (sections: Section[]) => void;
  onCancel: () => void;
}) {
  const [sections, setSections] = useState<Section[]>(() => structuredClone(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const counter = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);

  function update(mutate: (draft: Section[]) => void) {
    setSections((prev) => {
      const next = structuredClone(prev);
      mutate(next);
      return next;
    });
  }

  function submit() {
    const found = validateSections(sections);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() =>
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    onSave(
      sections.map((s) => ({
        ...s,
        questions: s.questions.map((x) => ({ ...x, text: x.text.trim() })),
      })),
    );
  }

  const errorCount = Object.keys(errors).length;
  let number = 0;

  return (
    <form
      ref={formRef}
      noValidate
      aria-label="Edit draft questions"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="space-y-5"
    >
      {errorCount > 0 ? (
        <p
          role="alert"
          className="flex items-center gap-2 rounded-xl bg-danger-soft p-3 font-semibold text-danger-soft-foreground"
        >
          <AlertCircle aria-hidden="true" className="size-5 shrink-0" />
          {errorCount === 1
            ? "1 field needs attention"
            : `${errorCount} fields need attention`}{" "}
          before the draft can be saved.
        </p>
      ) : null}

      {sections.map((section, si) => (
        <fieldset key={section.id} className="surface p-4 sm:p-5">
          <legend className="sr-only">Section {si + 1}</legend>
          <label className="block max-w-md">
            <span className="mb-1 block text-sm font-semibold">Section {si + 1} title</span>
            <input
              value={section.title}
              onChange={(e) =>
                update((d) => {
                  const s = d[si];
                  if (s) s.title = e.target.value;
                })
              }
              aria-invalid={!!errors[`${section.id}:title`]}
              aria-describedby={`${section.id}-title-error`}
              className={inputClass}
            />
            <ErrorLine id={`${section.id}-title-error`} message={errors[`${section.id}:title`]} />
          </label>

          <ol className="mt-4 space-y-4">
            {section.questions.map((question, qi) => {
              number += 1;
              const key = `${section.id}:${question.id}`;
              const domId = `${section.id}-${question.id}`;
              return (
                <li key={question.id} className="rounded-xl border border-border p-3 sm:p-4">
                  <div className="flex items-start gap-2">
                    <label className="block min-w-0 flex-1">
                      <span className="mb-1 block text-sm font-semibold">
                        Question {number} text
                      </span>
                      <textarea
                        rows={2}
                        value={question.text}
                        onChange={(e) =>
                          update((d) => {
                            const x = d[si]?.questions[qi];
                            if (x) x.text = e.target.value;
                          })
                        }
                        aria-invalid={!!errors[`${key}:text`]}
                        aria-describedby={`${domId}-text-error`}
                        className={cn(inputClass, "h-auto py-2.5")}
                      />
                      <ErrorLine id={`${domId}-text-error`} message={errors[`${key}:text`]} />
                    </label>
                    <div className="mt-6 flex shrink-0">
                      <button
                        type="button"
                        className={iconBtn}
                        aria-label={`Move question ${number} up`}
                        disabled={qi === 0}
                        onClick={() =>
                          update((d) => {
                            const list = d[si]?.questions;
                            const a = list?.[qi - 1];
                            const b = list?.[qi];
                            if (list && a && b) {
                              list[qi - 1] = b;
                              list[qi] = a;
                            }
                          })
                        }
                      >
                        <ArrowUp aria-hidden="true" className="size-5" />
                      </button>
                      <button
                        type="button"
                        className={iconBtn}
                        aria-label={`Move question ${number} down`}
                        disabled={qi === section.questions.length - 1}
                        onClick={() =>
                          update((d) => {
                            const list = d[si]?.questions;
                            const a = list?.[qi];
                            const b = list?.[qi + 1];
                            if (list && a && b) {
                              list[qi] = b;
                              list[qi + 1] = a;
                            }
                          })
                        }
                      >
                        <ArrowDown aria-hidden="true" className="size-5" />
                      </button>
                      <button
                        type="button"
                        className={iconBtn}
                        aria-label={`Remove question ${number}`}
                        disabled={section.questions.length === 1}
                        onClick={() =>
                          update((d) => {
                            d[si]?.questions.splice(qi, 1);
                          })
                        }
                      >
                        <Trash2 aria-hidden="true" className="size-5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3" role="group" aria-label={`Options for question ${number}`}>
                    <p className="mb-1 text-sm font-semibold">Options</p>
                    <ul className="space-y-2">
                      {question.options.map((option, oi) => (
                        <li key={oi}>
                          <div className="flex items-center gap-1">
                            <input
                              value={option}
                              aria-label={`Question ${number}, option ${oi + 1}`}
                              onChange={(e) =>
                                update((d) => {
                                  const x = d[si]?.questions[qi];
                                  if (x) x.options[oi] = e.target.value;
                                })
                              }
                              aria-invalid={!!errors[`${key}:o${oi}`]}
                              aria-describedby={`${domId}-o${oi}-error`}
                              className={inputClass}
                            />
                            <button
                              type="button"
                              className={iconBtn}
                              aria-label={`Remove option ${oi + 1} of question ${number}`}
                              onClick={() =>
                                update((d) => {
                                  d[si]?.questions[qi]?.options.splice(oi, 1);
                                })
                              }
                            >
                              <Trash2 aria-hidden="true" className="size-5" />
                            </button>
                          </div>
                          <ErrorLine
                            id={`${domId}-o${oi}-error`}
                            message={errors[`${key}:o${oi}`]}
                          />
                        </li>
                      ))}
                    </ul>
                    <ErrorLine id={`${domId}-options-error`} message={errors[`${key}:options`]} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="mt-1"
                      onClick={() =>
                        update((d) => {
                          d[si]?.questions[qi]?.options.push("");
                        })
                      }
                    >
                      <Plus aria-hidden="true" />
                      Add option
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>

          <Button
            type="button"
            variant="secondary"
            className="mt-4"
            onClick={() =>
              update((d) => {
                counter.current += 1;
                d[si]?.questions.push({ id: `new${counter.current}`, text: "", options: ["", ""] });
              })
            }
          >
            <Plus aria-hidden="true" />
            Add question
          </Button>
        </fieldset>
      ))}

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3 shadow-raised">
        <p className="min-w-0 px-1 text-sm text-muted-foreground">
          Saves to {targetLabel}. A preview change in this browser only.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit">Save preview draft</Button>
        </div>
      </div>
    </form>
  );
}
