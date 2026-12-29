import { useEffect, useId, useRef } from "react";
import { Button } from "../kit/kit";

/** One question with two named answers. Escape gives the safe one. */
export function Ask({
  title,
  body,
  confirm,
  cancel,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="ask"
      aria-labelledby={id}
      aria-describedby={`${id}-body`}
      onClose={onCancel}
    >
      <h2 id={id}>{title}</h2>
      <p id={`${id}-body`}>{body}</p>
      <div className="row">
        <Button kind="solid" autoFocus onClick={() => ref.current?.close()}>
          {cancel}
        </Button>
        <Button kind="danger" onClick={onConfirm}>
          {confirm}
        </Button>
      </div>
    </dialog>
  );
}
