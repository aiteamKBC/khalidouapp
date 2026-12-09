import { useEffect, useState } from "react";
import { useOwnFigure, useOwnResponseFile, useResponseUpload } from "../queries/participant";
import { useAssessorResponseFile } from "../queries/delivery";
import { errorMessage } from "../queries/data";

function usePrivateUrl(blob: Blob | undefined) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}
export function ParticipantAudio({
  token,
  id,
  asset,
  transcript,
}: {
  token: string;
  id: string;
  asset: string;
  transcript?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      {open ? (
        <AudioBody token={token} id={id} asset={asset} />
      ) : (
        <button type="button" onClick={() => setOpen(true)}>
          Load source listening audio
        </button>
      )}
      {transcript && (
        <details>
          <summary>Source audio transcript (where permitted)</summary>
          <p dir="ltr">{transcript}</p>
        </details>
      )}
    </div>
  );
}
function AudioBody({ token, id, asset }: { token: string; id: string; asset: string }) {
  const query = useOwnFigure(token, id, asset);
  const url = usePrivateUrl(query.data);
  return query.isError ? (
    <p role="alert">
      {errorMessage(query.error)}{" "}
      <button type="button" onClick={() => void query.refetch()}>
        Retry audio
      </button>
    </p>
  ) : url ? (
    <audio controls preload="metadata" src={url} aria-label="Source listening stimulus" />
  ) : (
    <p role="status">Loading private audio…</p>
  );
}
export function ResponseUpload({
  token,
  id,
  item,
  format,
  value,
  onChange,
}: {
  token: string;
  id: string;
  item: string;
  format: "speaking_audio" | "work_sample";
  value: string;
  onChange: (value: string) => void;
}) {
  const upload = useResponseUpload(token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const asset = value.startsWith("attachment:") ? value.slice(11) : "";
  return (
    <div>
      <p>
        {format === "speaking_audio"
          ? "Upload your speaking response as an uncompressed WAV file, up to8 MB and15 minutes."
          : "Upload a passive UTF-8 text work sample, up to256 KB. Do not include credentials or unrelated personal data."}{" "}
        A human assessor applies the assigned source rubric.
      </p>
      <label>
        {format === "speaking_audio" ? "Speaking audio file" : "Work sample text file"}
        <input
          type="file"
          accept={format === "speaking_audio" ? ".wav,audio/wav" : ".txt,text/plain"}
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setBusy(true);
            setError("");
            void upload(id, item, file)
              .then((result) => {
                onChange("attachment:" + result.id);
                setOpen(false);
              })
              .catch((error) => setError(errorMessage(error)))
              .finally(() => setBusy(false));
            event.target.value = "";
          }}
        />
      </label>
      {busy && <p role="status">Uploading encrypted response…</p>}
      {error && <p role="alert">{error}</p>}
      {asset && (
        <>
          <p>A private response file is attached.</p>
          <button type="button" onClick={() => setOpen(!open)}>
            {open ? "Close private file" : "Review private response file"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
          >
            Clear this response
          </button>
          {open && <OwnFile key={asset} token={token} id={id} asset={asset} />}
        </>
      )}
    </div>
  );
}
function OwnFile({ token, id, asset }: { token: string; id: string; asset: string }) {
  const query = useOwnResponseFile(token, id, asset);
  return (
    <PrivateFile
      blob={query.data}
      error={query.isError ? query.error : null}
      retry={() => void query.refetch()}
    />
  );
}
export function AssessorFile({ id, asset }: { id: string; asset: string }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <AssessorFileBody id={id} asset={asset} />
  ) : (
    <button className="hci-button" type="button" onClick={() => setOpen(true)}>
      Open private submitted response file
    </button>
  );
}
function AssessorFileBody({ id, asset }: { id: string; asset: string }) {
  const query = useAssessorResponseFile(id, asset);
  return (
    <PrivateFile
      blob={query.data}
      error={query.isError ? query.error : null}
      retry={() => void query.refetch()}
    />
  );
}
function PrivateFile({
  blob,
  error,
  retry,
}: {
  blob: Blob | undefined;
  error: unknown;
  retry: () => void;
}) {
  const url = usePrivateUrl(blob);
  return error ? (
    <p role="alert">
      {errorMessage(error)}{" "}
      <button type="button" onClick={retry}>
        Retry response file
      </button>
    </p>
  ) : url ? (
    <div>
      {blob?.type.startsWith("audio/") && (
        <audio controls preload="metadata" src={url} aria-label="Private speaking response" />
      )}
      <a
        href={url}
        download={blob?.type.startsWith("audio/") ? "speaking-response.wav" : "work-sample.txt"}
      >
        Download private response
      </a>
    </div>
  ) : (
    <p role="status">Loading private response…</p>
  );
}
