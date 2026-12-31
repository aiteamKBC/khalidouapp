import { useEffect, useId, useRef, useState } from "react";
import type { PunchDay } from "./punchTime";

type Props = {
  punches: PunchDay;
  onOpen: () => void;
  opening: boolean;
};

export function PunchMenu({ punches, onOpen, opening }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { times, more } = punches;
  const first = times?.[0]?.slice(0, 5);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(value => !value)}
        className="tp-punch"
        data-confirmed={Boolean(first)}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={first ? "First punch today (Cairo). Show today's punches" : "Show today's punches"}
        aria-label={first ? `My fingerprints, first punch today at ${first} Cairo time` : "My fingerprints"}
      >
        <i aria-hidden="true" className="ri-fingerprint-line" />
        {first && <span className="app-num">{first}</span>}
      </button>
      {open && (
        <section id={id} aria-label="Today's punches" className="tp-punch-panel">
          <header>
            <strong>Today’s punches</strong>
            <span>Cairo time</span>
          </header>
          {times?.length ? (
            <ol aria-label="Recorded punches" tabIndex={0}>
              {times.map((time, index) => (
                <li key={index}>
                  <span>{index === 0 ? "First punch" : `Punch ${index + 1}`}</span>
                  <time className="app-num" dateTime={time}>{time}</time>
                </li>
              ))}
            </ol>
          ) : (
            <p>{times ? "No punches received today." : "Waiting for today’s records."}</p>
          )}
          {more && <p>More punches in the full history.</p>}
          <button type="button" className="app-plain-btn" disabled={opening} onClick={() => { setOpen(false); onOpen(); }}>
            View full history <i aria-hidden="true" className="ri-arrow-right-up-line" />
          </button>
        </section>
      )}
    </div>
  );
}
