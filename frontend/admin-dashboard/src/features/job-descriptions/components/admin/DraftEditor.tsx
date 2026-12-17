// Spec 022: the draft editor. Every field of a draft; sections and list items
// are added, removed and reordered with buttons (keyboard friendly, focus
// follows the moved entry and the move is announced), and a section switches
// between a list and a block of text without losing words. Controlled: the
// workspace owns the draft value.
import { useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ListPlus, Plus, Rows3, Text, Trash2 } from "lucide-react";
import { Button } from "@/components/admin/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/admin/select";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { JdAdminStrings } from "../../i18n/admin-en";
import {
  LIMITS,
  addItem,
  addSection,
  isListSection,
  moveItem,
  moveSection,
  removeItem,
  removeSection,
  setItem,
  switchSectionKind,
  updateSection,
  type DraftProblem,
} from "../../model/content";
import { DETAIL_KEYS, type DraftInput, type JdContent } from "../../model/types";

type TextKey =
  "note" | "role_purpose" | "outputs_and_performance_indicators" | "skills" | "effective_date_text";

export function DraftEditor({
  t,
  draft,
  onChange,
  problems,
  whatChangedRequired,
  currentTitle,
}: {
  t: JdAdminStrings;
  draft: DraftInput;
  onChange: (next: DraftInput) => void;
  /** Shown next to their fields (after a send attempt, or anything too long). */
  problems: DraftProblem[];
  whatChangedRequired: boolean;
  /** The employee's job title in Khaliduo today. */
  currentTitle: string | null;
}) {
  const e = t.editor;
  const [said, setSaid] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const content = draft.content;
  const setContent = (next: JdContent) => onChange({ ...draft, content: next });
  const setText = (key: TextKey, value: string) => setContent({ ...content, [key]: value });
  const focusLater = (ids: string[]) =>
    requestAnimationFrame(() => {
      for (const id of ids) {
        const element = root.current?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
        if (element && !element.hasAttribute("disabled")) {
          element.focus();
          return;
        }
      }
    });

  const problem = (match: (p: DraftProblem) => boolean) => {
    const found = problems.find(match);
    if (!found) return null;
    switch (found.problem) {
      case "required":
        return found.field === "what_changed" ? e.errors.whatChanged : e.errors.required;
      case "long":
        return e.errors.tooLong(
          found.field === "item"
            ? LIMITS.item
            : found.field === "job_title" ||
                found.field === "department" ||
                found.field === "heading"
              ? LIMITS.title
              : LIMITS.text,
        );
      case "empty":
        return e.errors.itemsEmpty;
      case "too_many":
        return e.errors.tooMany;
    }
  };

  const whatChanged = (
    <Labelled
      id="jd-what-changed"
      label={e.whatChanged}
      badge={whatChangedRequired ? e.requiredBeforeSend : undefined}
      hint={e.whatChangedHint}
      error={problem((p) => p.field === "what_changed")}
    >
      {(props) => (
        <Textarea
          {...props}
          rows={3}
          maxLength={LIMITS.whatChanged}
          value={draft.what_changed ?? ""}
          onChange={(event) => onChange({ ...draft, what_changed: event.target.value })}
        />
      )}
    </Labelled>
  );

  return (
    <div ref={root} className="jd-editor">
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
      {whatChangedRequired ? (
        <div className="jd-editor-card jd-editor-first">{whatChanged}</div>
      ) : null}

      <fieldset className="jd-editor-card">
        <legend>{e.heading}</legend>
        <div className="jd-grid-2">
          <Labelled
            id="jd-title"
            label={e.jobTitle}
            error={problem((p) => p.field === "job_title")}
          >
            {(props) => (
              <Input
                {...props}
                dir="auto"
                maxLength={LIMITS.title}
                value={draft.job_title}
                onChange={(event) => onChange({ ...draft, job_title: event.target.value })}
              />
            )}
          </Labelled>
          <Labelled
            id="jd-department"
            label={e.department}
            error={problem((p) => p.field === "department")}
          >
            {(props) => (
              <Input
                {...props}
                dir="auto"
                maxLength={LIMITS.department}
                value={draft.department ?? ""}
                onChange={(event) => onChange({ ...draft, department: event.target.value })}
              />
            )}
          </Labelled>
          <Labelled id="jd-language" label={e.language}>
            {(props) => (
              <Select
                value={draft.language}
                onValueChange={(language) =>
                  onChange({ ...draft, language: language === "ar" ? "ar" : "en" })
                }
              >
                <SelectTrigger id={props.id} aria-describedby={props["aria-describedby"]}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">{e.english}</SelectItem>
                  <SelectItem value="ar">{e.arabic}</SelectItem>
                </SelectContent>
              </Select>
            )}
          </Labelled>
          <Labelled id="jd-effective" label={e.effectiveDate}>
            {(props) => (
              <DateInput
                {...props}
                value={draft.effective_date ?? ""}
                onChange={(event) =>
                  onChange({ ...draft, effective_date: event.target.value || null })
                }
              />
            )}
          </Labelled>
        </div>
        <div className="jd-switch">
          <Switch
            id="jd-update-title"
            checked={draft.update_job_title}
            onCheckedChange={(on) => onChange({ ...draft, update_job_title: on })}
            aria-describedby="jd-update-title-hint"
          />
          <div>
            <label htmlFor="jd-update-title" className="jd-switch-label">
              {e.updateTitle}
            </label>
            <p id="jd-update-title-hint" className="jd-field-hint">
              {draft.update_job_title
                ? e.updateTitleHint(draft.job_title.trim() || currentTitle || "—")
                : e.updateTitleOff}
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset className="jd-editor-card">
        <legend>{e.details}</legend>
        <div className="jd-grid-2">
          {DETAIL_KEYS.map((key) => (
            <Labelled key={key} id={`jd-detail-${key}`} label={e.detailLabels[key]}>
              {(props) => (
                <Input
                  {...props}
                  dir="auto"
                  maxLength={LIMITS.title}
                  value={content.details[key] ?? ""}
                  onChange={(event) =>
                    setContent({
                      ...content,
                      details: { ...content.details, [key]: event.target.value },
                    })
                  }
                />
              )}
            </Labelled>
          ))}
        </div>
        <LongText
          id="jd-note"
          label={e.note}
          value={content.note}
          onChange={(v) => setText("note", v)}
          rows={2}
        />
        <LongText
          id="jd-purpose"
          label={e.rolePurpose}
          value={content.role_purpose}
          onChange={(v) => setText("role_purpose", v)}
        />
      </fieldset>

      <fieldset className="jd-editor-card">
        <legend>{e.sections}</legend>
        <p className="jd-field-hint">{e.sectionsHint}</p>
        {problem((p) => p.field === "sections") ? (
          <p className="jd-field-error" role="alert">
            {e.maxSections(LIMITS.sections)}
          </p>
        ) : null}
        <ol className="jd-sections">
          {content.sections.map((section, index) => {
            const name = section.heading.trim() || e.untitled;
            const base = `jd-s${index}`;
            const moveTo = (delta: number) => {
              setContent(moveSection(content, index, delta));
              const target = index + delta;
              setSaid(e.moved(name, target + 1));
              focusLater([
                `jd-s${target}-${delta < 0 ? "up" : "down"}`,
                `jd-s${target}-${delta < 0 ? "down" : "up"}`,
              ]);
            };
            return (
              <li key={index} className="jd-section">
                <div className="jd-section-bar">
                  <span className="jd-section-n">{e.sectionN(index + 1)}</span>
                  <div className="jd-section-tools">
                    <IconButton
                      id={`${base}-up`}
                      label={e.moveSectionUp(name)}
                      disabled={index === 0}
                      onClick={() => moveTo(-1)}
                    >
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      id={`${base}-down`}
                      label={e.moveSectionDown(name)}
                      disabled={index === content.sections.length - 1}
                      onClick={() => moveTo(1)}
                    >
                      <ArrowDown />
                    </IconButton>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setContent(updateSection(content, index, switchSectionKind(section)))
                      }
                    >
                      {isListSection(section) ? (
                        <Text className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Rows3 className="h-4 w-4" aria-hidden="true" />
                      )}{" "}
                      {isListSection(section) ? e.toText : e.toList}
                    </Button>
                    <IconButton
                      id={`${base}-remove`}
                      label={e.removeSection(name)}
                      tone="bad"
                      onClick={() => {
                        setContent(removeSection(content, index));
                        setSaid(e.removed(name));
                        focusLater([`jd-s${Math.max(0, index - 1)}-heading`, "jd-add-list"]);
                      }}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                </div>
                <Labelled
                  id={`${base}-heading`}
                  label={e.sectionHeading}
                  error={problem((p) => p.field === "heading" && p.section === index)}
                >
                  {(props) => (
                    <Input
                      {...props}
                      dir="auto"
                      maxLength={LIMITS.title}
                      value={section.heading}
                      onChange={(event) =>
                        setContent(
                          updateSection(content, index, {
                            ...section,
                            heading: event.target.value,
                          }),
                        )
                      }
                    />
                  )}
                </Labelled>
                {isListSection(section) ? (
                  <>
                    <Labelled id={`${base}-label`} label={e.listLabel}>
                      {(props) => (
                        <Input
                          {...props}
                          dir="auto"
                          maxLength={LIMITS.title}
                          value={section.list_label ?? ""}
                          onChange={(event) =>
                            setContent(
                              updateSection(content, index, {
                                ...section,
                                list_label: event.target.value,
                              }),
                            )
                          }
                        />
                      )}
                    </Labelled>
                    <div className="jd-items" role="group" aria-labelledby={`${base}-items-label`}>
                      <span id={`${base}-items-label`} className="jd-field-label">
                        {e.items}: {name}
                      </span>
                      <ol>
                        {section.items.map((item, itemIndex) => {
                          const itemBase = `${base}-i${itemIndex}`;
                          const moveItemTo = (delta: number) => {
                            setContent(moveItem(content, index, itemIndex, delta));
                            const target = itemIndex + delta;
                            setSaid(e.moved(e.itemN(itemIndex + 1), target + 1));
                            focusLater([
                              `${base}-i${target}-${delta < 0 ? "up" : "down"}`,
                              `${base}-i${target}-${delta < 0 ? "down" : "up"}`,
                            ]);
                          };
                          const itemError = problem(
                            (p) =>
                              p.field === "item" && p.section === index && p.item === itemIndex,
                          );
                          return (
                            <li key={itemIndex} className="jd-item">
                              <Textarea
                                id={`${itemBase}-text`}
                                aria-label={e.itemN(itemIndex + 1)}
                                aria-invalid={itemError ? true : undefined}
                                dir="auto"
                                rows={1}
                                maxLength={LIMITS.item}
                                value={item}
                                className="jd-item-text"
                                onChange={(event) =>
                                  setContent(setItem(content, index, itemIndex, event.target.value))
                                }
                              />
                              <div className="jd-item-tools">
                                <IconButton
                                  id={`${itemBase}-up`}
                                  label={e.moveItemUp(itemIndex + 1)}
                                  disabled={itemIndex === 0}
                                  onClick={() => moveItemTo(-1)}
                                >
                                  <ArrowUp />
                                </IconButton>
                                <IconButton
                                  id={`${itemBase}-down`}
                                  label={e.moveItemDown(itemIndex + 1)}
                                  disabled={itemIndex === section.items.length - 1}
                                  onClick={() => moveItemTo(1)}
                                >
                                  <ArrowDown />
                                </IconButton>
                                <IconButton
                                  id={`${itemBase}-remove`}
                                  label={e.removeItem(itemIndex + 1)}
                                  tone="bad"
                                  onClick={() => {
                                    setContent(removeItem(content, index, itemIndex));
                                    setSaid(e.removed(e.itemN(itemIndex + 1)));
                                    focusLater([
                                      `${base}-i${Math.max(0, itemIndex - 1)}-text`,
                                      `${base}-add-item`,
                                    ]);
                                  }}
                                >
                                  <Trash2 />
                                </IconButton>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                      {problem(
                        (p) => (p.field === "items" || p.field === "item") && p.section === index,
                      ) ? (
                        <p className="jd-field-error" role="alert">
                          {problem(
                            (p) =>
                              (p.field === "items" || p.field === "item") && p.section === index,
                          )}
                        </p>
                      ) : null}
                      <Button
                        id={`${base}-add-item`}
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={section.items.length >= LIMITS.items}
                        title={
                          section.items.length >= LIMITS.items
                            ? e.maxItems(LIMITS.items)
                            : undefined
                        }
                        onClick={() => {
                          setContent(addItem(content, index));
                          focusLater([`${base}-i${section.items.length}-text`]);
                        }}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" /> {e.addItem}
                      </Button>
                    </div>
                  </>
                ) : (
                  <Labelled
                    id={`${base}-text`}
                    label={e.sectionText}
                    error={problem((p) => p.field === "section_text" && p.section === index)}
                  >
                    {(props) => (
                      <Textarea
                        {...props}
                        dir="auto"
                        rows={4}
                        maxLength={LIMITS.text}
                        value={section.text}
                        onChange={(event) =>
                          setContent(
                            updateSection(content, index, { ...section, text: event.target.value }),
                          )
                        }
                      />
                    )}
                  </Labelled>
                )}
              </li>
            );
          })}
        </ol>
        <div className="jd-add-sections">
          <Button
            id="jd-add-list"
            type="button"
            size="sm"
            variant="outline"
            disabled={content.sections.length >= LIMITS.sections}
            onClick={() => {
              setContent(addSection(content, "list"));
              focusLater([`jd-s${content.sections.length}-heading`]);
            }}
          >
            <ListPlus className="h-4 w-4" aria-hidden="true" /> {e.addListSection}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={content.sections.length >= LIMITS.sections}
            onClick={() => {
              setContent(addSection(content, "text"));
              focusLater([`jd-s${content.sections.length}-heading`]);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> {e.addTextSection}
          </Button>
        </div>
      </fieldset>

      <fieldset className="jd-editor-card">
        <legend>{e.outputs}</legend>
        <LongText
          id="jd-outputs"
          label={e.outputs}
          value={content.outputs_and_performance_indicators}
          onChange={(v) => setText("outputs_and_performance_indicators", v)}
        />
        <LongText
          id="jd-skills"
          label={e.skills}
          value={content.skills}
          onChange={(v) => setText("skills", v)}
        />
        <LongText
          id="jd-effective-text"
          label={e.effectiveDateText}
          value={content.effective_date_text}
          rows={1}
          onChange={(v) => setText("effective_date_text", v)}
        />
        <Labelled
          id="jd-ack"
          label={e.acknowledgement}
          hint={e.acknowledgementHint}
          error={problem((p) => p.field === "acknowledgement_text")}
        >
          {(props) => (
            <Textarea
              {...props}
              dir="auto"
              rows={3}
              maxLength={LIMITS.text}
              value={content.acknowledgement_text}
              onChange={(event) =>
                setContent({ ...content, acknowledgement_text: event.target.value })
              }
            />
          )}
        </Labelled>
      </fieldset>

      {whatChangedRequired ? null : <div className="jd-editor-card">{whatChanged}</div>}
    </div>
  );
}

type FieldProps = { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean };

/** A visible label, hint and error wired to the control by id. */
function Labelled({
  id,
  label,
  hint,
  error,
  badge,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  badge?: string;
  children: (props: FieldProps) => ReactNode;
}) {
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="jd-field">
      <label htmlFor={id} className="jd-field-label">
        {label}
        {badge ? <span className="jd-badge">{badge}</span> : null}
      </label>
      {children({
        id,
        "aria-describedby": described || undefined,
        "aria-invalid": error ? true : undefined,
      })}
      {hint ? (
        <p id={`${id}-hint`} className="jd-field-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="jd-field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function LongText({
  id,
  label,
  value,
  onChange,
  rows = 3,
}: {
  id: string;
  label: string;
  value: string | null;
  onChange: (value: string) => void;
  rows?: number;
}) {
  return (
    <Labelled id={id} label={label}>
      {(props) => (
        <Textarea
          {...props}
          dir="auto"
          rows={rows}
          maxLength={LIMITS.text}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Labelled>
  );
}

function IconButton({
  id,
  label,
  disabled,
  tone,
  onClick,
  children,
}: {
  id: string;
  label: string;
  disabled?: boolean;
  tone?: "bad";
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      id={id}
      type="button"
      className="jd-icon"
      data-tone={tone}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
