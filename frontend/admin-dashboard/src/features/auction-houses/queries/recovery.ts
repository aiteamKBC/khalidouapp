import { useCallback, useEffect, useRef, useState } from "react";
import { draftKey, recover } from "../model/recovery";
import { useHouseKeys } from "./keys";

export function useRecovery<T extends { creationToken: string }>(
  house: string,
  content: T,
  dirty: boolean,
  enabled: boolean,
) {
  const { root } = useHouseKeys();
  const key = enabled ? draftKey(root[1], house) : "";
  const [saved, offer] = useState<T>();
  const [loaded, ready] = useState("");
  const [failed, fail] = useState(false);
  const [stored, remember] = useState(false);
  const finished = useRef(false);
  const json = JSON.stringify(content);
  useEffect(() => {
    if (!key) return;
    try {
      const x = recover<T>(localStorage.getItem(key), Date.now());
      if (!x) localStorage.removeItem(key);
      offer(x);
    } catch {
      fail(true);
    }
    ready(key);
  }, [key]);
  const clear = useCallback(
    (expected?: string) => {
      if (!key) return;
      try {
        const old = recover<T>(localStorage.getItem(key), Date.now());
        if (old && expected && old.creationToken !== expected) return;
        localStorage.removeItem(key);
        remember(false);
      } catch {
        fail(true);
      }
    },
    [key],
  );
  useEffect(() => {
    if (!key || key !== loaded || saved || finished.current) return;
    if (!dirty) {
      if (stored) clear(content.creationToken);
      return;
    }
    const write = () => {
      if (finished.current) return;
      try {
        const old = recover<T>(localStorage.getItem(key), Date.now());
        if (old && old.creationToken !== content.creationToken) {
          fail(true);
          return;
        }
        localStorage.setItem(key, JSON.stringify({ at: Date.now(), content: JSON.parse(json) }));
        remember(true);
        fail(false);
      } catch {
        fail(true);
      }
    };
    const timer = setTimeout(write, 350);
    window.addEventListener("pagehide", write);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", write);
    };
  }, [clear, key, json, saved, loaded, dirty, stored, content.creationToken]);
  return {
    saved: key === loaded ? saved : undefined,
    failed,
    stored,
    accept: () => offer(undefined),
    discard: () => {
      offer(undefined);
      clear(saved?.creationToken);
    },
    finish: () => {
      finished.current = true;
      if (!saved) clear(content.creationToken);
    },
  };
}
