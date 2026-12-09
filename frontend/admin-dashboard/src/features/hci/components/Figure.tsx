import { useEffect, useState } from "react";
import { asLoad, useFigure } from "../queries/data";
import { HciAsyncView } from "./parts";

function FigureImage({ id, label }: { id: string; label: string }) {
  const query = useFigure(id, true);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!query.data) {
      setUrl("");
      return;
    }
    const objectUrl = URL.createObjectURL(query.data);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [query.data]);
  return (
    <HciAsyncView result={asLoad(query)} subject="source figure">
      {() => (url ? <img src={url} alt={label} /> : <p role="status">Preparing source figure…</p>)}
    </HciAsyncView>
  );
}
export function SourceFigure({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="hci-figure">
      <button
        type="button"
        className="hci-button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide" : "View"} source figure <span className="sr-only">for {label}</span>
      </button>
      {open ? <FigureImage id={id} label={label} /> : null}
    </div>
  );
}

export function SourceAudio({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="hci-figure">
      <button
        type="button"
        className="hci-button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide" : "Preview"} source audio for {label}
      </button>
      {open && <AudioPreview id={id} label={label} />}
    </div>
  );
}
function AudioPreview({ id, label }: { id: string; label: string }) {
  const query = useFigure(id, true);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!query.data) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return (
    <HciAsyncView result={asLoad(query)} subject="source listening audio">
      {() =>
        url ? (
          <audio controls preload="metadata" src={url} aria-label={label} />
        ) : (
          <p role="status">Preparing private source audio…</p>
        )
      }
    </HciAsyncView>
  );
}
