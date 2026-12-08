import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { HciAsyncView, HciContentStatus, HciEmpty, HciHeading, HciNote, HciPager } from "./parts";
import type {
  HciAsync,
  HciContentRow,
  HciLinkSlot,
  HciPaging,
  HciProvenanceField,
  HciQuestionRow,
} from "./types";

export interface HciContentVersionData {
  version: HciContentRow;
  /** Where the content came from: reference, edition, licence, reviewer and similar. */
  provenance: HciProvenanceField[];
  /** Question wording and original IDs only. Never answer keys, rubrics, scoring or assessor material. */
  questions: HciQuestionRow[];
}

export interface HciSourceReview {
  acknowledged: boolean;
  /** Leave out to show the acknowledgement read-only. */
  onChange?: (acknowledged: boolean) => void;
  /** Host text such as who acknowledged and when. */
  detail?: string;
}

/**
 * Assessor material is not part of the version data. Pass this only for people the server has
 * authorized. `render` is called only while `isOpen` is true, so the host component that
 * requests the material is not mounted before then.
 */
export interface HciAssessorMaterialSlot {
  isOpen: boolean;
  /** Host button that opens or closes the material after its own authorization step. */
  control: ReactNode;
  render: () => ReactNode;
}

export interface ContentVersionDetailProps {
  /** Host link back to the content library. */
  backLink: HciLinkSlot;
  result: HciAsync<HciContentVersionData>;
  questionsPaging?: HciPaging;
  /**
   * Host content under each question: the original choices and the host's own expand control
   * for an authenticated source-figure viewer. The host mounts and requests a figure only after
   * that row is explicitly expanded. Never answer keys or rubrics.
   */
  renderQuestion?: (question: HciQuestionRow) => ReactNode;
  sourceReview: HciSourceReview;
  /** Host buttons for permitted state changes, such as Submit for review, Publish or Retire. */
  stateActions?: ReactNode;
  /** Host draft editor. Pass it only for a draft the person may edit. */
  draftEditor?: ReactNode;
  assessorMaterial?: HciAssessorMaterialSlot;
}

export function ContentVersionDetail({
  backLink,
  result,
  questionsPaging,
  renderQuestion,
  sourceReview,
  stateActions,
  draftEditor,
  assessorMaterial,
}: ContentVersionDetailProps) {
  return (
    <>
      <nav aria-label="Back">
        {backLink({
          className: "hci-back",
          children: (
            <>
              <ArrowLeft size={20} aria-hidden="true" />
              Back to content library
            </>
          ),
        })}
      </nav>
      <HciAsyncView result={result} subject="content version" placeholderRows={4}>
        {({ version, provenance, questions }) => (
          <>
            <header className="hci-identity">
              <div className="hci-row-main">
                <HciHeading>
                  <bdi>{version.instrumentTitle}</bdi>
                </HciHeading>
                <HciContentStatus state={version.state} />
              </div>
              <dl className="hci-fields">
                <div>
                  <dt>Version</dt>
                  <dd>
                    {version.versionLabel === null ? (
                      <span className="hci-unset">No versions yet</span>
                    ) : (
                      <bdi>{version.versionLabel}</bdi>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Module</dt>
                  <dd>
                    <bdi>{version.module}</bdi>
                  </dd>
                </div>
                <div>
                  <dt>Classification</dt>
                  <dd>
                    <bdi>{version.classification}</bdi>
                  </dd>
                </div>
              </dl>
            </header>
            <HciNote>
              <p>Content publication does not start employee assessments.</p>
              <p>
                Review this version against its source and scoring reference before changing its
                state.
              </p>
            </HciNote>

            <section className="hci-panel" aria-labelledby="hci-version-source">
              <h2 id="hci-version-source" className="hci-section-title">
                Source and provenance
              </h2>
              {provenance.length === 0 ? (
                <p className="hci-text">No source reference has been recorded for this version.</p>
              ) : (
                <dl className="hci-fields hci-fields-stacked">
                  {provenance.map((field) => (
                    <div key={field.label}>
                      <dt>{field.label}</dt>
                      <dd>
                        <bdi>{field.value}</bdi>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <h3 className="hci-subsection-title">Source review</h3>
              {sourceReview.onChange ? (
                <label className="hci-check">
                  <input
                    type="checkbox"
                    checked={sourceReview.acknowledged}
                    onChange={(event) => sourceReview.onChange?.(event.target.checked)}
                  />
                  <span>I have checked this version against the recorded source.</span>
                </label>
              ) : (
                <p className="hci-text">
                  {sourceReview.acknowledged
                    ? "Source review acknowledged."
                    : "Source review not yet acknowledged."}
                </p>
              )}
              {sourceReview.detail ? <p className="hci-text">{sourceReview.detail}</p> : null}
            </section>

            <section className="hci-panel" aria-labelledby="hci-version-state">
              <h2 id="hci-version-state" className="hci-section-title">
                Version state
              </h2>
              <p className="hci-text hci-inline">
                Current state: <HciContentStatus state={version.state} />
              </p>
              {stateActions ? <div className="hci-row-actions">{stateActions}</div> : null}
            </section>

            <section aria-labelledby="hci-version-questions">
              <h2 id="hci-version-questions" className="hci-section-title">
                Questions
              </h2>
              {questions.length === 0 ? (
                <HciEmpty title="No questions in this version yet" />
              ) : (
                <ol className="hci-questions">
                  {questions.map((question) => (
                    <li key={question.id}>
                      <p className="hci-question-id">
                        <span>Question {question.position}</span>
                        <span>
                          ID <bdi>{question.originalId}</bdi>
                        </span>
                      </p>
                      <p className="hci-question-text">
                        <bdi>{question.text}</bdi>
                      </p>
                      {question.typeLabel ? (
                        <span className="hci-question-type">{question.typeLabel}</span>
                      ) : null}
                      {renderQuestion ? (
                        <div className="hci-question-content">{renderQuestion(question)}</div>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
              {questionsPaging ? (
                <HciPager paging={questionsPaging} label="Question pages" />
              ) : null}
            </section>

            {draftEditor ? (
              <section className="hci-panel" aria-labelledby="hci-version-editor">
                <h2 id="hci-version-editor" className="hci-section-title">
                  Draft editor
                </h2>
                {draftEditor}
              </section>
            ) : null}

            {assessorMaterial ? (
              <section
                className="hci-panel hci-panel-restricted"
                aria-labelledby="hci-version-assessor"
              >
                <h2 id="hci-version-assessor" className="hci-section-title">
                  Assessor material
                </h2>
                <p className="hci-text">
                  Restricted. Kept separate from the version and loaded only when opened.
                </p>
                <div className="hci-row-actions">{assessorMaterial.control}</div>
                {assessorMaterial.isOpen ? (
                  <div className="hci-restricted-body">{assessorMaterial.render()}</div>
                ) : null}
              </section>
            ) : null}
          </>
        )}
      </HciAsyncView>
    </>
  );
}
