// Spec 022: the job description as the employee reads it. One pure renderer
// for the HR preview and the employee's page, so both show exactly the same
// document. It draws a DocView (model/document-view.ts) and nothing else; with
// a comparison, added words are <ins> and removed words <del>, each also
// named for screen readers, and a changed section carries a word label, so
// colour is never the only signal. Labels follow the document's language.
// List sections are numbered lists (1, 2, 3... per section), as in the handbook.
import type { ReactNode } from "react";
import { documentStrings } from "../i18n";
import type { Seg } from "../model/diff";
import type { DocSection, DocView, TextField } from "../model/document-view";
import "./jd-document.css";

export function JobDescriptionDocument({
  view,
  versionNumber,
  highlightSection,
  headingLevel = 2,
}: {
  view: DocView;
  /** Printed under the title ("Version 3"). */
  versionNumber?: number;
  /** A section heading to mark (the one an employee's request is about). */
  highlightSection?: string | null;
  /** Level of the document title; sections are one level below. */
  headingLevel?: 2 | 3;
}) {
  const s = documentStrings(view.language);
  const Title = `h${headingLevel}` as "h2" | "h3";
  const Section = `h${headingLevel + 1}` as "h3" | "h4";
  const field = (key: TextField, label: string) =>
    view.fields[key].length > 0 ? (
      <section className="jd-doc-block" key={key}>
        <Section className="jd-doc-h">{label}</Section>
        <Paragraphs segs={view.fields[key]} s={s} />
      </section>
    ) : null;
  const meta: { label: string; value: Seg[] }[] = [
    { label: s.department, value: view.department },
    ...view.details.map((detail) => ({ label: s.details[detail.key], value: detail.value })),
    { label: s.effectiveDate, value: view.effectiveDate },
  ].filter((entry) => entry.value.length > 0);

  return (
    <article className="jd-doc" dir={view.dir} lang={view.language}>
      <header className="jd-doc-head">
        <p className="jd-doc-kind">{s.heading}</p>
        <Title className="jd-doc-title">
          <Pieces segs={view.title} s={s} />
        </Title>
        {versionNumber ? <p className="jd-doc-version">{s.version(versionNumber)}</p> : null}
        {meta.length > 0 ? (
          <dl className="jd-doc-meta">
            {meta.map((entry) => (
              <div key={entry.label}>
                <dt>{entry.label}</dt>
                <dd>
                  <Pieces segs={entry.value} s={s} />
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </header>

      {view.fields.note.length > 0 ? (
        <aside className="jd-doc-note">
          <Paragraphs segs={view.fields.note} s={s} />
        </aside>
      ) : null}
      {field("role_purpose", s.role_purpose)}
      {view.sections.map((section, index) => (
        <SectionBlock
          key={index}
          section={section}
          s={s}
          Heading={Section}
          highlighted={
            Boolean(highlightSection) &&
            piecesText(section.heading, "new").trim().toLocaleLowerCase() ===
              highlightSection?.trim().toLocaleLowerCase()
          }
        />
      ))}
      {field("outputs_and_performance_indicators", s.outputs_and_performance_indicators)}
      {field("skills", s.skills)}
      {/* The handbook's own wording of the date, unless the date is already in the header. */}
      {view.effectiveDate.length === 0 ? field("effective_date_text", s.effective_date_text) : null}
      {view.fields.acknowledgement_text.length > 0 ? (
        <footer className="jd-doc-ack">
          <Paragraphs segs={view.fields.acknowledgement_text} s={s} />
        </footer>
      ) : null}
    </article>
  );
}

type S = ReturnType<typeof documentStrings>;

function SectionBlock({
  section,
  s,
  Heading,
  highlighted,
}: {
  section: DocSection;
  s: S;
  Heading: "h3" | "h4";
  highlighted: boolean;
}) {
  const mark =
    section.kind === "add"
      ? s.added
      : section.kind === "del"
        ? s.removed
        : section.kind === "change"
          ? s.changedSection
          : null;
  return (
    <section
      className="jd-doc-block"
      data-change={section.kind}
      data-highlight={highlighted || undefined}
    >
      <Heading className="jd-doc-h">
        <Pieces segs={section.heading} s={s} />
        {mark ? <span className="jd-doc-flag">{mark}</span> : null}
      </Heading>
      {section.items ? (
        <>
          {section.listLabel.length > 0 ? (
            <p className="jd-doc-lead">
              <Pieces segs={section.listLabel} s={s} />
            </p>
          ) : null}
          {/* Numbered as the handbook numbers its duties, so people can say
              "duty 4". Each number is the item's place in the version shown;
              a removed item (struck through) has no number and takes none. */}
          <ol className="jd-doc-list">
            {section.items.map((item, index) => (
              <li
                key={index}
                data-change={item.kind}
                value={item.number ?? undefined}
                data-unnumbered={item.number === null || undefined}
              >
                <Pieces segs={item.segs} s={s} />
              </li>
            ))}
          </ol>
        </>
      ) : section.text ? (
        <Paragraphs segs={section.text} s={s} />
      ) : null}
    </section>
  );
}

/** Text of the pieces as the old ("old") or new ("new") version reads. */
function piecesText(segs: Seg[], which: "old" | "new") {
  return segs
    .filter((seg) => seg.kind === "same" || seg.kind === (which === "new" ? "add" : "del"))
    .map((seg) => seg.text)
    .join("");
}

function Pieces({ segs, s }: { segs: Seg[]; s: S }): ReactNode {
  return segs.map((seg, index) =>
    seg.kind === "add" ? (
      <ins key={index} className="jd-ins">
        <span className="sr-only">{`[${s.added}: `}</span>
        {seg.text}
        <span className="sr-only">]</span>
      </ins>
    ) : seg.kind === "del" ? (
      <del key={index} className="jd-del">
        <span className="sr-only">{`[${s.removed}: `}</span>
        {seg.text}
        <span className="sr-only">]</span>
      </del>
    ) : (
      <span key={index}>{seg.text}</span>
    ),
  );
}

/** Text kept with its line breaks (pre-line), one block. */
function Paragraphs({ segs, s }: { segs: Seg[]; s: S }) {
  return (
    <p className="jd-doc-text">
      <Pieces segs={segs} s={s} />
    </p>
  );
}
