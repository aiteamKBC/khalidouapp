import type { ReactNode } from "react";
import { HciAsyncView, HciEmpty, HciNote, HciPageHeader, HciPager } from "./parts";
import type { HciAsync, HciGrantRow, HciPaging } from "./types";

export interface HciAccessProps {
  /** People with explicit HCI grants, as returned by the server. */
  result: HciAsync<{ rows: HciGrantRow[] }>;
  paging: HciPaging;
  /** Host-rendered form for adding a grant. */
  grantForm?: ReactNode;
  /** Host buttons for one person, such as Change or Remove. */
  rowActions?: (row: HciGrantRow) => ReactNode;
}

/**
 * Displays grants and hosts the forms that request changes. It decides nothing: the host
 * mounts it only for the owner or super-admin, and the server enforces every grant.
 */
export function HciAccess({ result, paging, grantForm, rowActions }: HciAccessProps) {
  return (
    <>
      <HciPageHeader title="Access" lead="People with explicit HCI access." />
      <HciNote>
        <p>Access is granted person by person and checked by the server on every request.</p>
      </HciNote>
      {grantForm ? (
        <section className="hci-panel" aria-labelledby="hci-access-form">
          <h2 id="hci-access-form" className="hci-section-title">
            Grant access
          </h2>
          {grantForm}
        </section>
      ) : null}
      <div className="hci-results">
        <HciAsyncView result={result} subject="access grants">
          {({ rows }) =>
            rows.length === 0 ? (
              <HciEmpty title="No one has explicit HCI access yet" />
            ) : (
              <ul className="hci-rows" aria-label="People with HCI access">
                {rows.map((row) => (
                  <li key={row.id} className="hci-row">
                    <div className="hci-row-main">
                      <span className="hci-row-name">
                        <bdi>{row.personName}</bdi>
                      </span>
                      {row.personDetail ? (
                        <span className="hci-row-detail">
                          <bdi>{row.personDetail}</bdi>
                        </span>
                      ) : null}
                    </div>
                    <ul className="hci-grants" aria-label="Grants">
                      {row.grants.map((grant) => (
                        <li key={grant}>{grant}</li>
                      ))}
                    </ul>
                    {rowActions ? <div className="hci-row-actions">{rowActions(row)}</div> : null}
                  </li>
                ))}
              </ul>
            )
          }
        </HciAsyncView>
      </div>
      <HciPager paging={paging} label="Access pages" disabled={result.status !== "ready"} />
    </>
  );
}
