import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { useHciSession } from "../queries/HciSession";
import { hasHci, type HciCapability } from "../model/contracts";
import { HciNote } from "./parts";
import { isRevalidationFailure, type HciReadState } from "../queries/data";

export function QueryRefreshNotice({ query, subject }: { query: HciReadState; subject: string }) {
  if (!isRevalidationFailure(query)) return null;
  return (
    <div className="hci-alert" role="alert" aria-label={`${subject} refresh unavailable`}>
      <div>
        <p>
          Could not refresh {subject}. Your existing edits are still here. The server checks access
          when you save.
        </p>
        <button type="button" className="hci-button" onClick={() => void query.refetch()}>
          Retry {subject} refresh
        </button>
      </div>
    </div>
  );
}

export function AccessBoundary({
  capability,
  children,
}: {
  capability: HciCapability;
  children: ReactNode;
}) {
  const { context } = useHciSession();
  return hasHci(context.data, capability) ? (
    children
  ) : (
    <HciNote>
      <p>You do not have access to this section. Ask the workspace owner for access.</p>
    </HciNote>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="hci-field">
      <label htmlFor={id}>{label}</label>
      {isValidElement(children)
        ? cloneElement(children as ReactElement<{ id?: string }>, { id })
        : children}
    </div>
  );
}
export function Notice({
  state,
  onReload,
}: {
  state: { status: string; message?: string };
  onReload?: () => void;
}) {
  if (state.status === "idle") return null;
  const failed = state.status === "error" || state.status === "conflict";
  return (
    <div className={failed ? "hci-alert" : "hci-save-message"} role={failed ? "alert" : "status"}>
      <div>
        <p>
          {state.status === "saving"
            ? "Saving…"
            : state.status === "conflict"
              ? `Not saved: the record changed. ${state.message ?? "Load the latest version before trying again."}`
              : (state.message ?? "Saved.")}
        </p>
        {state.status === "conflict" && onReload ? (
          <button type="button" className="hci-button" onClick={onReload}>
            Load latest version
          </button>
        ) : null}
      </div>
    </div>
  );
}
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="hci-panel" aria-labelledby={id}>
      <h2 id={id} className="hci-section-title">
        {title}
      </h2>
      {children}
    </section>
  );
}
