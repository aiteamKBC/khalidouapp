using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;

namespace Khaliduo.HR
{
    internal sealed class StationNotice
    {
        internal string Heading, Text, Number;
        internal long Clock;
        internal bool Ended;
    }

    // Single owner of one MB20 session and its encrypted upload queue.
    internal sealed class StationSync
    {
        private readonly StationClient api;
        private readonly StationState state;
        private readonly StationStore store;
        private readonly Action<StationNotice> notify;
        private readonly StationReceipts receipts = new StationReceipts();
        private string mode = "waiting";
        private long clock;
        private string lastText;
        private DateTime lastReport;
        private int failures;
        private int wake;
        internal void NetworkRestored() { Interlocked.Exchange(ref wake, 1); }
        private DateTime nextSend, nextCheck, throttledUntil;
        private string reportedMode = "";
        private bool reviewing;
        private DateTime nextReview;
        private int reviewFailures;

        internal StationSync(StationClient client, StationState state, StationStore store, Action<StationNotice> report,
            Func<Terminal,string> link = null)
        {
            this.link = link ?? TerminalLink.Hint;
            api = client; this.state = state; this.store = store; notify = report;
        }

        private void Report(string heading, string text)
        {
            if (state.Approved && api.StationLabel != null) text = api.StationLabel + " · " + text;
            if (lastText == heading + text && DateTime.UtcNow - lastReport < TimeSpan.FromSeconds(50)) return;
            lastText = heading + text;
            lastReport = DateTime.UtcNow;
            notify(new StationNotice { Heading = heading, Text = text, Number = state.Number, Clock = clock });
        }

        private void ShowNumber()
        {
            string text = DateTime.UtcNow.Ticks < state.Expires ?
                "Read this number to your admin. Valid until " + new DateTime(state.Expires, DateTimeKind.Utc).ToLocalTime().ToString("HH:mm") + "." :
                "Checking approval. Connect to the internet to request another number.";
            Report("Waiting for approval", text);
        }

        private async Task WaitForApproval(CancellationToken stop)
        {
            ShowNumber();
            while (!state.Approved)
            {
                stop.ThrowIfCancellationRequested();
                int delay = 12;
                try
                {
                    if (await api.Check(state, "waiting", stop))
                    {
                        state.Number = null;
                        store.Save(state);
                        return;
                    }
                    ShowNumber();
                }
                catch (StationRejected) { throw; }
                catch (IOException) { throw; }
                catch (Exception)
                {
                    stop.ThrowIfCancellationRequested();
                    delay = 30;
                    Report("Waiting for approval", "Server unavailable. Checking again automatically.");
                }
                await Task.Delay(TimeSpan.FromSeconds(delay), stop);
            }
        }

        private static string DirectoryKey(Registration[] items)
        {
            var ordered = items.OrderBy(item => item.number, StringComparer.Ordinal).ToArray();
            var bytes = Convert.FromBase64String(RosterReader.Encode(ordered));
            using (var hash = SHA256.Create())
                return Convert.ToBase64String(hash.ComputeHash(bytes));
        }

        internal void Accept(Reading reading)
        {
            if (reading.Mode != null) mode = reading.Mode;
            if (reading.Clock != 0) clock = reading.Clock;
            bool changed = false;
            if (reading.ReviewStarted && api.NeedsReview && state.Review12 == null)
            {
                // Checkpoint once. If the driver hangs or the PC restarts,
                // report an interruption rather than trying the same read on every reconnect.
                reviewing = true;
                state.Review12 = new CapabilityReport();
                changed = true;
            }
            if (reviewing && reading.Review12 != null)
            {
                reviewing = false;
                if (reading.Review12.Valid()) state.Review12 = reading.Review12;
                changed = true;
            }
            if (reading.People != null)
            {
                var incoming = RosterReader.Validate(reading.People);
                if (mode == "waiting") mode = "directory";
                var previous = state.DirectoryBatch == null
                    ? state.DirectoryDigest : DirectoryKey(state.DirectoryBatch);
                // If a receipt was lost, retain its exact batch and request ID on retry.
                // A later snapshot supersedes it even if the change was reverted offline.
                if (DirectoryKey(incoming) != previous)
                {
                    state.DirectoryBatch = incoming;
                    state.BatchId = Guid.NewGuid().ToString();
                    state.Count = incoming.Length;
                    changed = true;
                }
            }
            if (reading.Events != null)
            {
                var events = reading.Events.Where(e => !receipts.Has(state.Token, e)).ToArray();
                if (state.Add(events, reading.Through)) changed = true;
            }
            if (changed) store.Save(state);
        }

        internal async Task Flush(CancellationToken stop)
        {
            if (!state.Approved) throw new InvalidOperationException();
            if (state.DirectoryBatch != null)
            {
                await api.UploadDirectory(state, stop);
                state.DirectoryDigest = DirectoryKey(state.DirectoryBatch);
                state.DirectoryBatch = null;
                state.BatchId = null;
                store.Save(state);
                nextCheck = DateTime.UtcNow.AddMinutes(2);
                if (reportedMode == "" && mode == "directory") reportedMode = "directory";
            }
            if (state.Pending.Count > 0)
            {
                var batch = state.Pending.Take(200).ToArray();
                string source = state.Pending.Count > batch.Length ? "reconciling" :
                    mode == "range" || mode == "live" || mode == "checked" || mode == "reconciling" ? mode : "gap";
                await api.UploadPunches(state.Token, batch, source, stop);
                state.Pending.RemoveRange(0, batch.Length);
                try { store.Save(state); }
                catch { state.Pending.InsertRange(0, batch); throw; }
                foreach (var item in batch) receipts.Remember(StationReceipts.Digest(state.Token, item));
                nextCheck = DateTime.UtcNow.AddMinutes(2);
                reportedMode = source;
                if (state.Pending.Count != 0) return;
            }
            if (reportedMode != mode || (api.Lease == null && DateTime.UtcNow >= nextCheck))
            {
                if (!await api.Check(state, mode, stop)) throw new StationRejected();
                reportedMode = mode;
                nextCheck = DateTime.UtcNow.AddMinutes(2);
            }
            if (!reviewing && state.Review12 != null && api.NeedsReview && DateTime.UtcNow >= nextReview)
                await SendReview(stop);
        }

        private async Task SendReview(CancellationToken stop)
        {
            // Independent of punch acknowledgements and health. Only regular
            // station requests can revoke approval or change the sync mode.
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop))
            {
                timeout.CancelAfter(4000);
                try { await api.UploadReview(state, timeout.Token); }
                catch (LostReader) { throw; }
                catch (StationRejected) { throw; }
                catch (Exception)
                {
                    stop.ThrowIfCancellationRequested();
                    // Bound traffic on permanent errors. The encrypted report
                    // is still available for the next authorized startup.
                    reviewFailures++;
                    nextReview = reviewFailures >= 4 ? DateTime.MaxValue :
                        DateTime.UtcNow.AddMinutes(1 << reviewFailures);
                    return;
                }
            }
            state.Review12 = null;
            store.Save(state);
        }

        private void ShowStatus()
        {
            if (mode == "offline") { Report("Reconnecting", "MB20 unavailable. Retrying automatically."); return; }
            if (mode == "clock") { Report("Check terminal time", "Check the MB20 date and Cairo time. Punch recovery is paused."); return; }
            if (state.Pending.Count != 0) { Report("Uploading", state.Pending.Count + " punches queued on this PC."); return; }
            if (mode == "reconciling") { Report("Checking for missed punches", "The MB20 count changed. History is not yet confirmed."); return; }
            if (mode == "checked") { Report("Sync running", "Log count verified. Watching for new punches."); return; }
            if (state.DirectoryBatch != null || mode == "waiting")
                Report("Computer approved", "Reading the MB20 directory…");
            else if (mode == "directory")
                Report("Directory synced", state.Count + " registrations received. Checking punch support…");
            else if (mode == "gap")
                Report("Live events only", state.Count + " registrations synced. Earlier or missed punches are not confirmed.");
            else Report("Sync running", state.Count + " registrations synced. New punches are sent automatically.");
        }

        private async Task SendWhenDue(CancellationToken stop)
        {
            if (DateTime.UtcNow < nextSend) return;
            try
            {
                await Flush(stop);
                failures = 0;
                nextSend = DateTime.UtcNow.AddSeconds(2);
                ShowStatus();
            }
            catch (StationRejected) { throw; }
            catch (LostReader) { throw; }
            catch (IOException) { throw; }
            catch (Exception error)
            {
                stop.ThrowIfCancellationRequested();
                failures = Math.Min(failures + 1, 6);
                int seconds = Math.Min(300, 5 << failures);
                if (error is StationBusy) seconds = Math.Max(seconds, 60);
                nextSend = DateTime.UtcNow.AddSeconds(seconds);
                if (error is StationBusy) throttledUntil = nextSend;
                Report(error is ClockIssue ? "Check terminal time" : "Upload delayed",
                    "Pending data is saved on this PC. Retrying automatically.");
            }
        }

        // Only acquire a lease after the paired terminal is locally reachable.
        // The original primary can upgrade in place without another approval.
        private readonly Func<Terminal,string> link;
        private async Task<bool> Available(Terminal terminal, CancellationToken stop)
        {
            if (state.LinkHint == null) return true;
            string found = await Task.Run(() => link(terminal), stop);
            return TerminalLink.Matches(state.LinkHint, found);
        }

        private void BeginTurn()
        {
            // A snapshot queued by a previous reader may predate a directory edit.
            // Always read a fresh one before uploading any retained punches.
            state.DirectoryDigest = null;
            state.DirectoryBatch = null;
            state.BatchId = null;
            if (!api.NeedsReview) state.Review12 = null;
            state.Pending.RemoveAll(p => receipts.Has(state.Token, p));
            store.Save(state);
            reportedMode = mode = "reconciling";
            nextCheck = DateTime.UtcNow.AddMinutes(2);
            clock = 0;
            reviewing = false;
            Report(api.Lease.Backup ? "Backup active" : "Computer approved", "Checking the saved MB20 and recovering missed punches.");
        }

        private async Task ReadTurn(Terminal terminal, CancellationToken stop)
        {
            BeginTurn();
            if (!api.Lease.Valid) throw new LostReader();
            using (var reader = StationProcess.Open(terminal, state, api.Lease.Proof,
                       api.NeedsReview && state.Review12 == null))
            {
                reader.Guard(api.HasTurn);
                bool freshDirectory = false;
                while (true)
                {
                    stop.ThrowIfCancellationRequested();
                    if (!api.Lease.Valid) throw new LostReader();
                    if (api.Lease.Renew)
                    {
                        if (DateTime.UtcNow < throttledUntil) throw new StationBusy();
                        if (!await Available(terminal, stop) || !api.Lease.Valid ||
                            !await api.Claim(state, mode, receipts, stop)) throw new LostReader();
                        reportedMode = mode;
                    }
                    Reading update;
                    try { update = await reader.Read(stop); }
                    catch (Exception)
                    {
                        stop.ThrowIfCancellationRequested();
                        throw new TerminalUnavailable();
                    }
                    if (!api.Lease.Valid) throw new LostReader();
                    if (update != null)
                    {
                        if (update.Failed)
                        {
                            if (update.Mode == "changed") throw new WrongTerminal();
                            throw new TerminalUnavailable();
                        }
                        if (update.People != null)
                        {
                            // First read follows SDK serial verification. Pin the original
                            // primary locally when upgrading from a pre-lease version.
                            if (state.LinkHint == null)
                                state.LinkHint = await Task.Run(() => link(terminal), stop);
                            freshDirectory = true;
                        }
                        Accept(update);
                    }
                    stop.ThrowIfCancellationRequested();
                    if (freshDirectory) await SendWhenDue(stop);
                }
            }
        }

        private sealed class TerminalUnavailable : Exception { }
        private sealed class WrongTerminal : Exception { }

        private async Task Wait(int seconds, CancellationToken stop)
        {
            while (seconds-- > 0)
            {
                await Task.Delay(1000, stop);
                if (Interlocked.Exchange(ref wake, 0) == 1 && DateTime.UtcNow >= throttledUntil) return;
            }
        }

        internal async Task Run(Terminal terminal, CancellationToken stop)
        {
            try
            {
                if (!state.Approved) await WaitForApproval(stop);
                if (state.Pending.RemoveAll(p => String.CompareOrdinal(p.occurred_at,
                    Punch.First.ToString(Punch.Format,System.Globalization.CultureInfo.InvariantCulture))<0)>0)
                    store.Save(state);

                int unavailable = 0;
                while (!stop.IsCancellationRequested)
                {
                    int delay = 60;
                    try
                    {
                        if (!await Available(terminal, stop))
                        {
                            clock = 0;
                            Report("Waiting for office network", "The saved MB20 is out of reach. Retrying automatically.");
                        }
                        else if (!await api.Claim(state, "reconciling", receipts, stop))
                        {
                            unavailable = 0;
                            clock = 0;
                            Report("On standby", "Another PC has the turn. This PC will check again automatically.");
                        }
                        else
                        {
                            unavailable = 0;
                            await ReadTurn(terminal, stop);
                        }
                    }
                    catch (StationRejected) { throw; }
                    catch (WrongTerminal)
                    {
                        Report("Different MB20", "Sync stopped. Reconnect the original terminal and restart Khaliduo HR.");
                        return;
                    }
                    catch (TerminalUnavailable)
                    {
                        clock = 0;
                        Report("Reconnecting", "MB20 unavailable. Another approved PC can take over.");
                    }
                    catch (LostReader)
                    {
                        clock = 0;
                        Report("On standby", "This PC stopped reading. Waiting for the next turn.");
                    }
                    catch (WrongPilot)
                    {
                        Report("Sync paused", "The backup requires the signed HR build for this MB20. Check the primary pairing.");
                        return;
                    }
                    catch (IOException) { throw; }
                    catch (Exception error)
                    {
                        stop.ThrowIfCancellationRequested();
                        unavailable = Math.Min(4, unavailable + 1);
                        delay = Math.Min(300, 15 << unavailable);
                        if (error is StationBusy)
                        {
                            delay = Math.Max(delay, 60);
                            throttledUntil = DateTime.UtcNow.AddSeconds(delay);
                        }
                        clock = 0;
                        Report("Waiting for server", "Saved punches are safe. Retrying automatically.");
                    }
                    finally
                    {
                        // ReadTurn disposes the isolated SDK process before releasing ownership.
                        // Framework compiler targets C# 5. This runs only on the worker,
                        // with no UI context and a 2.5s cap on the release request.
                        api.Release(state).GetAwaiter().GetResult();
                    }
                    await Wait(delay, stop);
                }
            }
            catch (StationRejected)
            {
                store.Clear();
                notify(new StationNotice { Ended = true, Heading = "Sync off", Text = state.Approved ?
                    "Access revoked. No more uploads." : "Number expired. Select Get device number to try again." });
            }
        }
    }
}
