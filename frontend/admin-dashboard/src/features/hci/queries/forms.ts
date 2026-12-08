import { useEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { errorMessage, isConflict } from "./data";
import { useHciSession } from "./HciSession";

export function useOperation() {
  const { assertCurrent } = useHciSession();
  const lock = useRef(false);
  const alive = useRef(true);
  const [state, setState] = useState<{
    status: "idle" | "saving" | "saved" | "error" | "conflict";
    message?: string;
  }>({ status: "idle" });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function run<T>(operation: () => Promise<T>, onSuccess?: (value: T) => void) {
    if (lock.current) return;
    lock.current = true;
    setState({ status: "saving" });
    try {
      assertCurrent();
      const result = await operation();
      assertCurrent();
      if (alive.current) {
        setState({ status: "saved", message: "Saved." });
        onSuccess?.(result);
      }
      return result;
    } catch (error) {
      if (alive.current && !(error instanceof DOMException && error.name === "AbortError"))
        setState({
          status: isConflict(error) ? "conflict" : "error",
          message: errorMessage(error),
        });
    } finally {
      lock.current = false;
    }
  }
  return { state, run, busy: state.status === "saving", reset: () => setState({ status: "idle" }) };
}

export function useUnsavedChanges(dirty: boolean) {
  const unsaved = useRef(dirty);
  unsaved.current = dirty;
  useBlocker({
    shouldBlockFn: () => unsaved.current && !window.confirm("Discard your unsaved changes?"),
    enableBeforeUnload: () => unsaved.current,
  });
  return () => {
    unsaved.current = false;
  };
}
