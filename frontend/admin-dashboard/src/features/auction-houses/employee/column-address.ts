import { useCallback, useEffect, useRef, useState } from "react";
import { readPlace, writePlace, type ColumnPlace } from "../model/column-page";

/** Where the open column is written down, so that a link, a reload and Back all find it again: the portal's own
 *  address, or the part after # in the tracker's window. */
export type AddressKind = "search" | "hash";

const read = (kind: AddressKind) =>
  readPlace(
    new URLSearchParams(kind === "hash" ? window.location.hash.slice(1) : window.location.search),
  );
function write(kind: AddressKind, place: ColumnPlace | null, step: "push" | "replace") {
  const { pathname, search, hash } = window.location;
  const next = writePlace(
    new URLSearchParams(kind === "hash" ? hash.slice(1) : search),
    place,
  ).toString();
  const to =
    kind === "hash"
      ? `${pathname}${search}${next && `#${next}`}`
      : `${pathname}${next && `?${next}`}${hash}`;
  if (to === `${pathname}${search}${hash}`) return;
  if (step === "push") window.history.pushState({}, "", to);
  else window.history.replaceState(window.history.state, "", to);
}

export function useColumnAddress(kind: AddressKind) {
  const [place, setPlace] = useState<ColumnPlace | null>(() => read(kind));
  const now = useRef(place);
  const go = useCallback(
    (next: ColumnPlace | null, step: "push" | "replace") => {
      now.current = next;
      setPlace(next);
      write(kind, next, step);
    },
    [kind],
  );
  useEffect(() => {
    // Leaving these screens leaves no trace of them in an address that is about something else by then.
    write(kind, now.current, "replace");
    const moved = () => {
      now.current = read(kind);
      setPlace(now.current);
    };
    window.addEventListener("popstate", moved);
    return () => {
      window.removeEventListener("popstate", moved);
      write(kind, null, "replace");
    };
  }, [kind]);
  return { place, go };
}
