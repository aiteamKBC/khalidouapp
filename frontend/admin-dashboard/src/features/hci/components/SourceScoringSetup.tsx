import { useState } from "react";
import { Panel, Notice } from "./HostParts";
import { HciAsyncView } from "./parts";
import { asStableLoad } from "../queries/data";
import { useDeliveryActions, useScoringStatus } from "../queries/delivery";
import { useOperation, useUnsavedChanges } from "../queries/forms";
import { useHciSession } from "../queries/HciSession";
import { hasHci, type ContentVersion } from "../model/contracts";

export function SourceScoringSetup({ version }: { version: ContentVersion }) {
  const { context } = useHciSession();
  const [open, setOpen] = useState(false);
  if (!hasHci(context.data, "hci.assessor.view")) return null;
  return open ? (
    <ScoringBody key={version.id} version={version} />
  ) : (
    <button className="hci-button" onClick={() => setOpen(true)}>
      Source scoring configuration
    </button>
  );
}
function ScoringBody({ version }: { version: ContentVersion }) {
  const status = useScoringStatus(version.id);
  const { context } = useHciSession();
  const actions = useDeliveryActions();
  const operation = useOperation();
  const [payload, setPayload] = useState<object | null>(null);
  const [baseRevision, setBaseRevision] = useState(version.revision);
  const [error, setError] = useState("");
  useUnsavedChanges(Boolean(payload));
  return (
    <Panel title="Restricted source scoring">
      <HciAsyncView result={asStableLoad(status)} subject="source scoring status">
        {(value) => (
          <p>
            {value.scoring_attached
              ? "Source scoring definition attached."
              : "No structured scoring attached yet."}
          </p>
        )}
      </HciAsyncView>
      <p>
        Preserve the original dimensions, reverse items, keys and rubric references. This
        configuration is stored encrypted and is never returned to participants.
      </p>
      {version.status === "draft" && hasHci(context.data, "hci.assessor.manage", true) && (
        <form
          className="hci-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (payload)
              void operation.run(
                () => actions.saveScoring(version.id, baseRevision, payload),
                () => setPayload(null),
              );
          }}
        >
          <label>
            Reviewed scoring JSON
            <input
              type="file"
              accept="application/json,.json"
              disabled={operation.busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                setPayload(null);
                setError("");
                if (!file) return;
                if (file.size > 256 * 1024) {
                  setError("The scoring package must be at most 256 KB.");
                  return;
                }
                try {
                  const parsed: unknown = JSON.parse(await file.text());
                  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
                    throw new Error();
                  setPayload(parsed);
                  setBaseRevision(version.revision);
                } catch {
                  setError("Choose a valid source scoring JSON object.");
                }
              }}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="hci-button" disabled={!payload || operation.busy}>
            Attach source scoring
          </button>
          <button
            type="button"
            className="hci-button"
            disabled={operation.busy}
            onClick={() => setPayload(null)}
          >
            Discard selected package
          </button>
        </form>
      )}
      <Notice state={operation.state} />
    </Panel>
  );
}
