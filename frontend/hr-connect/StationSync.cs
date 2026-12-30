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
        private readonly Dictionary<string,DateTime> recent = new Dictionary<string,DateTime>();
        private string mode = "waiting";
        private long clock;
        private string lastText;
        private DateTime lastReport;
        private int failures;
        private int wake;
        internal void NetworkRestored() { Interlocked.Exchange(ref wake, 1); }
        private DateTime nextSend, nextCheck;
        private string reportedMode = "";

        internal StationSync(StationClient client, StationState state, StationStore store, Action<StationNotice> report)
        {
            api = client; this.state = state; this.store = store; notify = report;
        }

        private void Report(string heading, string text)
        {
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
                var expired = recent.Where(p => p.Value < DateTime.UtcNow).Select(p => p.Key).ToArray();
                foreach (var key in expired) recent.Remove(key);
                var events = reading.Events.Where(e => !recent.ContainsKey(e.Key())).ToArray();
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
                nextCheck = DateTime.UtcNow.AddMinutes(10);
                if (reportedMode == "" && mode == "directory") reportedMode = "directory";
            }
            if (state.Pending.Count > 0)
            {
                var batch = state.Pending.Take(200).ToArray();
                string source = mode == "range" || mode == "live" ? mode : "gap";
                await api.UploadPunches(state.Token, batch, source, stop);
                state.Pending.RemoveRange(0, batch.Length);
                foreach (var item in batch) recent[item.Key()] = DateTime.UtcNow.AddMinutes(5);
                store.Save(state);
                nextCheck = DateTime.UtcNow.AddMinutes(10);
                reportedMode = source;
            }
            if (reportedMode != mode || DateTime.UtcNow >= nextCheck)
            {
                if (!await api.Check(state, mode, stop)) throw new StationRejected();
                reportedMode = mode;
                nextCheck = DateTime.UtcNow.AddMinutes(10);
            }
        }

        private void ShowStatus()
        {
            if (mode == "offline") { Report("Reconnecting", "MB20 unavailable. Retrying automatically."); return; }
            if (mode == "clock") { Report("Check terminal time", "Check the MB20 date and Cairo time. Punch recovery is paused."); return; }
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
            catch (IOException) { throw; }
            catch (Exception error)
            {
                stop.ThrowIfCancellationRequested();
                failures = Math.Min(failures + 1, 6);
                int seconds = Math.Min(300, 5 << failures);
                if (error is StationBusy) seconds = Math.Max(seconds, 60);
                nextSend = DateTime.UtcNow.AddSeconds(seconds);
                Report(error is ClockIssue ? "Check terminal time" : "Upload delayed",
                    "Pending data is saved on this PC. Retrying automatically.");
            }
        }

        internal async Task Run(Terminal terminal, CancellationToken stop)
        {
            try
            {
                if (!state.Approved) await WaitForApproval(stop);
                // Previously queued rows must obey the same new cut-off.
                if (state.Pending.RemoveAll(p => String.CompareOrdinal(p.occurred_at,
                    Punch.First.ToString(Punch.Format,System.Globalization.CultureInfo.InvariantCulture))<0)>0)
                    store.Save(state);
                string proof = null;
                if (!state.RecoveryIssued && state.Count > 0 && state.Pending.Count == 0 &&
                    AttendanceRecovery.Allowed(AttendanceRecovery.Proof(state),state.Tag,
                        StationDriver.CairoNow(),AttendanceRecovery.Permit()))
                {
                    bool allowed = false;
                    try { allowed = await api.Check(state, "gap", stop); }
                    catch (StationRejected) { throw; }
                    catch (Exception) { stop.ThrowIfCancellationRequested(); }
                    if (allowed)
                    {
                        state.RecoveryIssued = true;
                        state.DirectoryDigest = null;
                        store.Save(state);
                        proof = AttendanceRecovery.Proof(state);
                    }
                }
                Report("Computer approved", "Connecting to the saved MB20…");
                var retry = new RetrySchedule();
                var nextRead = DateTime.MinValue;
                StationProcess reader = null;
                try
                {
                    while (!stop.IsCancellationRequested)
                    {
                        if (Interlocked.Exchange(ref wake, 0) == 1)
                        {
                            // Only the worker schedules attempts. Resume never opens a second session.
                            if (reader == null) nextRead = DateTime.UtcNow.AddSeconds(3);
                            if (failures != 0) nextSend = DateTime.UtcNow.AddSeconds(3);
                        }
                        Reading update = null;
                        if (reader != null || DateTime.UtcNow >= nextRead)
                        {
                            try
                            {
                                if (reader == null)
                                {
                                    reader = StationProcess.Open(terminal, state, proof);
                                    proof = null;
                                }
                                update = await reader.Read(stop);
                            }
                            catch (Exception)
                            {
                                stop.ThrowIfCancellationRequested();
                                update = new Reading { Failed = true, Mode = "offline" };
                            }
                            if (update != null && update.Failed)
                            {
                                if (reader != null) reader.Dispose();
                                reader = null;
                                mode = "offline";
                                clock = 0;
                                if (update.Mode == "changed")
                                {
                                    Report("Different MB20", "Sync stopped. Reconnect the original terminal and restart Khaliduo HR.");
                                    return;
                                }
                                nextRead = DateTime.UtcNow.Add(retry.Next(false));
                                ShowStatus();
                            }
                            else if (update != null)
                            {
                                if (update.Clock > 0 && update.Events != null) retry.Next(true);
                                Accept(update);
                            }
                        }
                        else await Task.Delay(1000, stop);
                        stop.ThrowIfCancellationRequested();
                        await SendWhenDue(stop);
                    }
                }
                finally { if (reader != null) reader.Dispose(); }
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
