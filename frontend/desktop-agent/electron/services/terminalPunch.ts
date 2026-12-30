/** Optional field on the authenticated, owner-scoped today summary.
 * The connection pilot has no authority to populate this field. */
export type TerminalPunch = {
  confirmed: true;
  viewer_device_id: string;
  occurred_at: string;
  source_checked_at: string;
  kind: "arrival" | "return" | "break" | "departure";
};
