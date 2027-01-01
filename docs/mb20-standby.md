# MB20 standby rollout

This change pairs with Khaliduo HR 1.0.1.13. It does not update the employee tracker, modify payroll, delete terminal history or expose the terminal to the internet.

## Deployment order

1. Use the existing release gate on the integration revision. Verify the current primary pairing and the matching scoped HR recovery build. Retain a database backup and the previous signed installer.
2. Deploy the API with migration 20270108_000106 and the admin dashboard before distributing Build 13. A pre-upgrade primary continues normally until its first coordinated claim. A pending legacy code cannot be approved as a backup.
3. Upgrade the existing primary in place. Leave its Windows user and saved pairing intact. Wait for a successful reader turn. Verify the health panel, directory and latest confirmed punch.
4. On a trusted Windows PC connected to the same office LAN, install the signed HR client with the licensed 32-bit vendor driver. Connect the same MB20 and choose **Get device number**. In the admin portal open **Fingerprints → Terminal → Add a backup PC**. Enter the ten digits and choose **Approve backup**. Compare the short backup reference. Each approval is separate and revocable.
5. In an agreed test window, gracefully exit the primary app. Confirm that one standby takes control, then verify a real punch against the terminal by local time. Restart the primary and confirm handback and exactly one raw record for the same number, time and kind. Test a sudden outage on test equipment. Retain the original device log. No fabricated production punches.

## Operating limits

- Up to three backups per primary. Each standby on the matching LAN makes one claim approximately every minute. A denied standby reads no attendance history. A successful acquisition receives at most 4,000 token-bound receipts. Renewals carry no roster or history. Idle updates use the existing HTTPS endpoint. The separate signed version check is unchanged.
- One owner renews every 50 seconds. A local watchdog ends a reader by 85 seconds in normal operation. An abandoned server lease expires at 105 seconds. A missed poll adds up to another minute under healthy networking. The original event time survives catch-up. Delayed network responses or a recovering SDK can add time.
- The company primary row serializes claims, revocation and uploads. A takeover generates a new session ID. The server checks both the individual station credential and session ID on every directory, status, capability and event write. The existing event key and repeat logic cover overlapping reads. Do not log station headers, recovery proofs, or directory payloads.
- If all approved PCs are disconnected, there is no live path. Recovery depends on the MB20 still retaining its log. Replacing the primary pairing requires a new scoped recovery permit. Do not disconnect all PCs simply to add a backup.

## Recovery

Revoke just the affected backup first and verify that the primary resumes. Do not roll the API back underneath coordinated clients. To roll back the reader protocol, stop all readers, revoke backups, wait for outstanding turns to expire, and deploy a compatible higher signed HR build in coordination with the server rollback. The downgrade removes backup grants and retains the primary and its records. Recheck the health panel and the original attendance day after recovery.
