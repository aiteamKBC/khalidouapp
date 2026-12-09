# Hosted static preview

This publishes the reviewed design prototype at `/hci-preview/` on the existing
Khaliduo VPS. The real HR/HCI application, API, database, accounts and desktop
remain separate. Preview edits and picked photos stay in tab memory. No real
question bank, assessor material, credentials or employee records are packaged.

1. Run the strict client type check and build with Vite `--base /hci-preview/`.
2. Serve that actual build with Vite preview on loopback. Set
   `HCI_PREVIEW_URL=http://127.0.0.1:5193/hci-preview/#/` and run the three browser
   scripts. Fragment URLs retain the preview prefix on navigation and reload.
3. Save the source-bound passing evidence in `verification.json`, commit the
   reviewed source, then run `python design/hci-modern-ui/package-preview.py`.
   It refuses a dirty tracked checkout or stale source fingerprint and packages
   only the public build plus a release manifest under ignored `.local-dev/`.
4. Transfer that archive and `publish-preview.py` with the existing project SSH
   identity. Run the publisher with the archive path, expected SHA-256 and exact
   Git commit. No password, token or key belongs in an argument or this document.
5. The publisher validates archive paths, inventory and hashes; stages a versioned
   release; retains public assets from the two previous successful generations;
   backs up the actual OpenLiteSpeed vhost; tests its configuration; and activates
   the static context with a graceful reload. Configuration/probe failure restores
   the earlier vhost and preview target. It never restarts the app/API services.
6. Verify the public release manifest, every packaged asset, the main dashboard
   and API health. Run browser checks against the HTTPS preview URL. Record the
   exact artifact, observed result and rollback location in `PUBLICATION.md`.

The Linux-only publication recovery tests run with:

```text
python3 design/hci-modern-ui/test_publish_preview.py
```

They use temporary files and mock service/HTTP calls. The live publication then
performs real read-only HTTP/checksum/service-identity checks. These checks apply
to this static artifact; they do not waive the full product deployment gate.

Runtime artifacts are in `/var/www/khaliduo-previews/hci-modern/releases/`, with
an atomic `current` symlink. Private configuration backups and publication audits
are under `/var/backups/khaliduo/previews/`. For rollback, restore the recorded
prior vhost/target only after confirming no later change has replaced them, test
OpenLiteSpeed configuration, gracefully reload, and verify the main site/preview.
When there was no earlier preview, restoring the backed-up vhost removes only
the new preview route. Keep the release and audit for diagnosis.
