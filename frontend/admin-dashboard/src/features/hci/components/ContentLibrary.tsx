import type { ReactNode } from "react";
import {
  HciAsyncView,
  HciContentStatus,
  HciEmpty,
  HciNote,
  HciPageHeader,
  HciPager,
  HciSearchField,
  HciSelectField,
} from "./parts";
import type {
  HciAsync,
  HciContentRow,
  HciPaging,
  HciRowLinkSlot,
  HciSearchControl,
  HciSelectControl,
} from "./types";

export interface ContentLibraryProps {
  /** The current page of instrument versions, including instruments with no version yet. No questions or assessor material. */
  result: HciAsync<{ rows: HciContentRow[] }>;
  paging: HciPaging;
  search: HciSearchControl;
  moduleFilter: HciSelectControl;
  /** Options use the values no_versions, draft, in_review, published and retired. */
  stateFilter: HciSelectControl;
  /** Host link to one version. The only link in a row. */
  openLink: HciRowLinkSlot<HciContentRow>;
  /** Host button that starts a new instrument or version. Leave out when not permitted. */
  createAction?: ReactNode;
  onClearFilters?: () => void;
}

export function ContentLibrary({
  result,
  paging,
  search,
  moduleFilter,
  stateFilter,
  openLink,
  createAction,
  onClearFilters,
}: ContentLibraryProps) {
  const filtered =
    search.value.trim() !== "" || moduleFilter.value !== "" || stateFilter.value !== "";
  return (
    <>
      <HciPageHeader
        title="Content library"
        lead="Review questionnaire and assessment versions before they are used."
        action={createAction}
      />
      <HciNote>
        <p>Content publication does not start employee assessments.</p>
      </HciNote>
      <div className="hci-toolbar" role="search" aria-label="Find content">
        <HciSearchField id="hci-content-search" label="Search by title" control={search} />
        <HciSelectField
          id="hci-content-module"
          label="Module"
          control={moduleFilter}
          emptyLabel="All modules"
        />
        <HciSelectField
          id="hci-content-state"
          label="State"
          control={stateFilter}
          emptyLabel="All states"
        />
      </div>
      <div className="hci-results">
        <HciAsyncView result={result} subject="content">
          {({ rows }) =>
            rows.length === 0 ? (
              <HciEmpty title={filtered ? "No content matches your search" : "No content yet"}>
                {filtered && onClearFilters ? (
                  <button type="button" className="hci-button" onClick={onClearFilters}>
                    Clear search and filters
                  </button>
                ) : null}
              </HciEmpty>
            ) : (
              <ul className="hci-rows" aria-label="Instrument versions">
                {rows.map((row) => (
                  <li key={row.id} className="hci-row">
                    <div className="hci-row-main">
                      {openLink(row, {
                        className: "hci-row-link",
                        children: (
                          <>
                            <bdi>{row.instrumentTitle}</bdi>
                            {row.versionLabel === null ? null : (
                              <>
                                , <bdi>{row.versionLabel}</bdi>
                              </>
                            )}
                          </>
                        ),
                      })}
                      <HciContentStatus state={row.state} />
                    </div>
                    <dl className="hci-fields">
                      <div>
                        <dt>Module</dt>
                        <dd>
                          <bdi>{row.module}</bdi>
                        </dd>
                      </div>
                      <div>
                        <dt>Source privacy</dt>
                        <dd>
                          <bdi>{row.classification}</bdi>
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            )
          }
        </HciAsyncView>
      </div>
      <HciPager paging={paging} label="Content pages" disabled={result.status !== "ready"} />
    </>
  );
}
