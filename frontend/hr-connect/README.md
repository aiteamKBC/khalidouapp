# Khaliduo HR 1.0.1 · Build 14

Windows attendance connector for one MB20. The signed per-user add-on coexists with
the employee tracker. It uses .NET Framework 4.8, WPF and the project's cached
NSIS toolchain. There is no employee update, Windows service, account password,
automatic employee matching, biometric template transfer or payroll effect in this release.

## Local driver option

The registered vendor driver takes precedence. On an authorized PC without
that driver, an administrator can provision a private copy of the 32-bit
ZKTeco 6.2.4.11 SDK and the matching COM manifest under
`%LOCALAPPDATA%\KhaliduoHR\SDK-6.2.4.11`. Only the isolated reader
loads those files. It checks the complete file set against the hashes
in PrivateSdk.cs, rejects unexpected or altered files and holds read handles
until disconnect. No SDK binaries are shipped with this application and no
system registration is changed. Remove this local folder separately if the
PC is retired.

## On the office PC

1. Install Khaliduo HR from the official download page. The computer must be
   able to reach the selected terminal over its internal network.
2. Select **Connect**. The English window uses this Windows user's saved
   settings first, or the [ZKTeco Ethernet defaults](https://www.zkteco.me/download-file/1034#page=12).
   It contacts only the displayed address on TCP port 4370. It never scans
   the network. Startup checks require a previously verified and remembered
   terminal with background monitoring enabled.
3. **MB20 connected** with the terminal time means the device reported the MB20
   model and returned a valid clock. A clock difference is displayed without
   setting the time. This verifies connectivity only. It does not distinguish
   two units of the same model or confirm employee attendance.

   If the address or key changed, open **Connection settings**. Enter the IPv4
   address from Ethernet and the key from PC Connection (leave zero blank).
   Alternatively choose a local JPEG or PNG of the top "Scan to connect" code.
   The two-code screen is supported. No camera or remote decoding service is
   used. Verify the destination and select Connect. Only verified settings
   are saved. Changing the address clears the previous key.
4. For an optional connection report only, sign in as an authorized company admin
   or HR manager with devices.manage and open /download. Get a 10-minute code.
   Expand **Optional connection report** and send that code. Check latest
   report and compare the short reference. The server records the client report
   and receive time in the company audit trail. It cannot remotely attest the
   terminal from this report. Re-send the same reference on an uncertain reply.
5. Select **Recheck the terminal every minute in the background**. Close or
   minimize the window to leave the app in the Windows notification area.
   Click its icon or open the shortcut again to restore the same window.
   Right-click for **Exit Khaliduo HR** or **Windows startup settings**.
   Disabling the app in Startup stops sign-in launch. Exiting ends this
   session. Sleep, power off and signing out suspend or end monitoring.
6. The per-user installer creates a visible shortcut in the current user's
   Startup folder. At sign-in, the app starts in the tray. With **Remember**
   and monitoring selected, the saved driver and terminal are rechecked. The
   URL for updates is separate. A local check can succeed without internet.
   Unpaired checks do not collect attendance. An approved station runs a separate sync loop.

Local setup uses Windows CurrentUser DPAPI. Profiles from Build 4 have no
saved monitoring flag. An active saved monitor carries over during the live
upgrade. Otherwise re-enable the checkbox after connecting. Use Forget to
remove saved settings. Polls run one minute after the previous check ends.
Network errors back off to 15 minutes. Resume and network changes can bring
one attempt forward. Authorization and model failures stop monitoring.

Keep QR photos, addresses, keys and temporary codes private. A nonzero key uses
the official 32-bit ZKTeco Standalone SDK if already registered on the PC.
No third-party vendor binaries are redistributed. An absent SDK, unreachable
terminal, an unsupported protocol or invalid key are separate setup issues.
The direct adapter allows four standalone TCP operations (connect, read clock,
read device name and exit). Never disable the device, clear records, set the
clock or advance another reader's record marker.

## Office failover

Deploy the matching API and migration first. Install the scoped signed build
on the original primary, leaving its approval intact. Once it obtains a turn,
open **Fingerprints > Terminal > Add a backup PC**. On a trusted office PC
with the installed vendor driver, connect the same MB20 and use **Get device
number**. Approve the number as a backup. Up to three backups are supported.
Remove just one backup to revoke its credential. Disconnect all revokes the
primary and every backup, including the original recovery pairing.

One reader renews every 50 seconds. Its local cutoff is 85 seconds from
request start. The server expires the turn after 105 seconds. A standby
checks every 60 seconds when it can resolve the same terminal on the local
network. An abrupt outage may take up to 165 seconds plus connection and
catch-up time. A returning primary requests a handoff. The active reader
closes the SDK session before releasing its turn. A backup needs the same
embedded pilot permit and a scoped proof from the current grant.

The local link hint stays encrypted on the PC. It works on a directly attached
IPv4 LAN, including wired and wireless clients on the same link. It cannot
route traffic from another office. The MB20 serial is verified independently.
With every PC offline, readings remain on the MB20 until recovery runs.
Do not clear the device log. No new servers or polling service are needed.

## Approve the HR computer once

1. On the HR PC, verify the MB20 and click **Get device number**. The installed
   32-bit ZKTeco driver reads the terminal serial and sends a one-way tag. Only
   read the ten digits to your own administrator over a trusted channel.
2. On a separate computer the administrator opens **Fingerprints**, enters the
   number and selects **Approve**. Company HR authority, devices.manage and
   people.view are required. No administrator login is needed on the HR PC.
   This pilot requires exactly one active company on the server. It refuses
   ambiguous setup. Pending numbers expire after ten minutes and cannot be reused.
3. Wait for the directory. The client verifies the model, clock and device tag,
   compares the user count before and after enumeration and sends only numbers
   and names. The SDK iterator has mandatory out parameters that the helper
   discards. Missing or duplicate IDs, incomplete reads and directories over
   2,000 people fail closed. The worker reads the complete ID and name list on startup and
   one minute after each completed check. It compares a stable digest in the
   encrypted local checkpoint and uploads only changed directories. A lost
   receipt retains its request ID. An older build refreshes once on upgrade. Missing or changed linked records are marked for review.
4. Confirm each assignment separately with the owner before using **Link profile**.
   Only administrators with people.manage can confirm or remove a link.
   Check both IDs. An assigned number is on the employee's admin profile.
   Punches have no effect on payroll, idle, break or employee tracker calculations.
5. **Disconnect** revokes uploads immediately on the server. It preserves received
   records and profile links. The station discards local approval and pending
   data on receiving a verified revocation response. Check the queue first.
   Re-pair only to the original terminal. Disconnect before replacing the PC.

## Attendance transport

Pairing saves the HR user's Windows sign-in settings. The locally encrypted
station file binds an opaque upload credential to this Windows account and
the terminal tag. The server stores digests of the credential and number.
The station cannot read employee profiles, manage links or change the terminal.
No screenshots are taken by this program.

The driver runs in one isolated child process with a watchdog and an STA
message loop. It listens for OnAttTransactionEx (attendance only) and, for
an unambiguous canonical numeric roster, OnAttTransaction. Identical
notifications share one queue key. A ten-second local timer also drains the SDK
event buffer, at most 64 callbacks per pass. It makes no HTTP requests itself.
The app checks
the clock and registration names once per minute. When the SDK supports
ReadTimeGLogData it requests a bounded window starting no earlier than
30 Dec 2026 00:00 Cairo and advances at most a day per successful cycle.
If a date window fails while older dates remain outstanding, later permitted
days are attempted newest first (one per tick, up to 31 dates, at most one
sweep per six hours per stalled window in a session). They never advance
the checkpoint past a gap. The two-minute overlap is deduplicated. Older drivers may only provide
live events. The UI indicates that earlier or missed punches are unconfirmed.
Correct a clock offset above five minutes before relying on punch times.

### One-time MB20 option check

Build 12 checks a fixed list of PUSH and HTTPS hints once after the initial
attendance check on the existing, permitted MB20. It also needs a request
from the approved station's startup response. There is no remote option
selector, write, firmware change or activation. The SDK runs in the existing
isolated worker with a five-second read budget and a separate hang timeout.
Only categorical observations leave that worker. The encrypted queue retries
the report after attendance, without changing punch receipts or health.
Missing fields are inconclusive. Even a complete response does not confirm
ADMS licensing, server reachability or secure delivery.

### Recovering missed punches on the pilot station

Build 11 accepts a separate `-ResumePermitFile` bound to the original pairing
and MB20. Keep this non-credential fingerprint outside source control. Neither
a generic installer nor the former single-use permission enables this read.
On startup the scoped app waits for live server authorization. It requests
up to 4,000 recent token-bound receipt digests once. A revoked station cannot
resume. Re-pairing or changing the device requires a new scoped build for this fallback.

If the SDK rejects a time range or returns an empty buffer, check the attendance
counter. Only a new session, a changed count or an incomplete read needs another
read-only SDK buffer. Older records stay in the helper's temporary SDK memory.
Only valid punches on or after 30 December 2026 Cairo time can leave it. The
reader overlaps the last successful checkpoint by six hours and preserves the
device date across midnight. The helper never changes the terminal or the
shared unread marker. A partial buffer backs off without advancing the cursor.
The device count is bounded at 200,000 records and an individual recovery at
20,000 eligible records. A count check cannot detect in-place edits with an
unchanged total. The status reports the last check separately from new uploads.

Approval checks run every 12 seconds while pending. After approval, lease
renewal doubles as the unchanged status heartbeat.
The app update check is independent. Directory updates and punches are sent
over HTTPS. A Windows DPAPI checkpoint keeps the cursor and at most 20,000
pending events. Each upload carries at most 200 punches. Retry delays grow
to five minutes and network restoration can bring a retry forward. The
server deduplicates device number, local second and punch kind within a
roster. Identical same-second events cannot be distinguished. The server keeps
distinct raw timestamps but displays the earliest tap in a fixed five-second
window per device number, profile, day and event kind. Exit, sign-out,
sleep and power loss suspend capture. A live-only device cannot guarantee
backfill. Confirm on site using one actual punch and a directory count.

## Driver-first connection

Connect prefers the installed 32-bit ZKTeco SDK. After the driver returns
the terminal time, it requests the device name through GetSysOption and, if
unavailable, the model through GetProductCode. A different device name
stops verification. A clock alone never enables saving or reporting.
A PC without the driver uses the direct protocol for a blank Comm Key.
A registered driver that fails to load can be replaced for a single attempt
by choosing Try direct connection if the key is blank.

## Support codes

The signed Windows file version is 1.0.1.14. Product version and optional
receipt remain 1.0.1. Read the locally displayed code to support. No address,
key, device identifiers or raw response are included in that code.

* N1–N4 cover TCP timeout, refusal, unreachable route and other network errors.
* H, T and R mark an open connection followed by failure during the initial
  exchange, time read or name read. Digits 1–3 mean timeout, unexpected
  response or interrupted connection. With a blank key and the registered
  32-bit SDK, the operator can explicitly try the installed ZKTeco driver
  for these failures. No automatic fallback or search is performed.
* K1 means the terminal requested authorization. Confirm the PC Connection
  setting with the administrator. M1 means the MB20 model was not verified.
  Neither result offers an alternate driver or a confirmation receipt.
* D1–D6 identify the missing driver, unsuccessful SDK connection, local key
  configuration error, failed time read, failed name read or interrupted
  driver. S1 means invalid input and L1 means an unexpected local error.

The saved monitor remembers the verified transport across Windows sign-ins.

## Automatic HR updates

Upgrade pre-Build 3 pilots manually once. Build 3 and later update automatically. The standard per-user
install checks the fixed HTTPS HR endpoint at startup and every minute while
open. A successful check caches the signed version and strong ETag. Later
checks request byte zero only. Changes trigger a bounded full download.
There is no service, scheduled task, employee update feed or device data in
these requests. An outage delays retries by 1, 2, 4, 8 and then 15 minutes.

The installed app and every update must pass Windows Authenticode verification
and use the same signing certificate. The office PC needs the company's
publisher trust configured by IT. A signing certificate change requires a
planned manual trust and client rollout. No certificate is installed by HR.

An approved higher build automatically restarts HR after any active check,
photo selection, directory import or report finishes. Incomplete form entries and unsent codes
are not persisted. A saved, monitored connection is checked again on restart.
The signed installer checks the numeric version again, keeps the previous
binary and replaces the self-contained HR executable in place. It never
updates employee files. This mechanism assumes the same packaging contract,
framework and supporting files. Build 5 also updates the uninstaller and
registers the per-user startup shortcut once. If dependencies change, plan
a full installation.

Increase the four-part assembly, manifest, installer and publication file
versions for every release. Leave the API product version unchanged for
compatible builds. Never republish different binaries with the same number.
To revert installations already updated, publish the corrected code as a
newer signed build. Restoring the previous server file stops distribution
of a faulty release, without downgrading installed clients.

## Build and deployment

Run frontend/scripts/build-hr-installer.ps1 from Windows. Pass -TestOnly for
local fixtures. Pass -LocalQrPhoto for an optional private in-memory decode
test. It never contacts that machine. The output folder is ignored. Tests
exercise fixed wire transcripts, fragmented loopback TCP, deadlines, user-bound
storage, mocked report responses and offline WPF renders. For signing, supply
-PublisherFile with the existing public publisher certificate when using a
separate worktree. Keep the signing key in the Windows certificate store.

Publish the reviewed API and dashboard with deploy-production.ps1 -SkipDesktop.
Run publish-hr-installer.ps1 -PublisherFile with -ValidateOnly, then without it
to update just the HR file. It verifies the source, signer, hashes and endpoint,
backs up any previous HR installer and checks the employee manifest and files.
From the build directory run `TestHR.exe --check-published <absolute-path-to-KhaliduoHR.exe>`
to check discovery, trust, the staged installer and ETag reuse without launching it.
Rollback by restoring that single prior HR file atomically, or withdrawing only
that file on first release. The API returns unavailable when the file is absent.

## Office verification

Verify one real directory upload, then compare a test punch time with the
terminal. Leave employee links pending until the owner confirms them.
Check the station mode after a reboot. Confirm that a second administrator
cannot claim another station without disconnecting the first.
