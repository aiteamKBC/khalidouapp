/** validateSearch for optional string params; unknown or malformed values are dropped. */
export function stringSearch<K extends string>(keys: readonly K[]) {
  return (search: Record<string, unknown>): { [P in K]?: string | undefined } => {
    const out: { [P in K]?: string | undefined } = {};
    for (const key of keys) {
      const v = search[key];
      if (typeof v === "string" && v !== "") out[key] = v;
      else if (typeof v === "number") out[key] = String(v);
    }
    return out;
  };
}
