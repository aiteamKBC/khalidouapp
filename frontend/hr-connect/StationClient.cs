using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Khaliduo.HR
{
    internal sealed class StationRejected : Exception { }
    internal sealed class StationBusy : Exception { }
    internal sealed class ClockIssue : Exception { }

    internal sealed class StationClient : IDisposable
    {
        private const string Endpoint = "https://api.khaliduoapp.kentbusinesscollege.net/api/v1/terminal-pair/";
        private readonly HttpClient http;
        private volatile ReaderLease lease;
        internal string StationLabel { get; private set; }
        internal ReaderLease Lease { get { return lease; } private set { lease = value; } }
        internal bool HasTurn()
        {
            var current = Lease;
            return current != null && current.Valid;
        }
        internal bool NeedsReview { get; private set; }

        internal StationClient(HttpMessageHandler handler = null)
        {
            http = new HttpClient(handler ?? new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
            { Timeout = TimeSpan.FromSeconds(18), MaxResponseContentBufferSize = 160 * 1024 };
        }

        private async Task<Dictionary<string,object>> Post(string action, string token, object body, CancellationToken stop)
        {
            var json = new JavaScriptSerializer { RecursionLimit = 8 };
            using (var request = new HttpRequestMessage(HttpMethod.Post, Endpoint + action))
            {
                if (token != null)
                {
                    if (!StationStore.ValidTag(token)) throw new InvalidOperationException();
                    request.Headers.Add("X-Khaliduo-Station", token);
                    if (Lease != null && action != "lease")
                    {
                        if (!Lease.Valid) throw new LostReader();
                        request.Headers.Add("X-Khaliduo-Reader", Lease.Id);
                    }
                }
                request.Content = new StringContent(json.Serialize(body), Encoding.UTF8, "application/json");
                using (var response = await http.SendAsync(request, stop).ConfigureAwait(false))
                {
                    if ((int)response.StatusCode == 429) throw new StationBusy();
                    if (response.StatusCode == HttpStatusCode.Conflict && Lease != null)
                    {
                        var conflict = json.Deserialize<Dictionary<string,object>>(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                        var issue = conflict["error"] as Dictionary<string,object>;
                        if (issue != null && object.Equals(issue["code"], "LEASE_LOST")) throw new LostReader();
                    }
                    if (response.StatusCode == HttpStatusCode.Forbidden && token != null)
                    {
                        var rejected = json.Deserialize<Dictionary<string,object>>(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                        var error = rejected["error"] as Dictionary<string,object>;
                        if (error != null && object.Equals(error["code"], "PAIR_INVALID")) throw new StationRejected();
                    }
                    if ((int)response.StatusCode == 422 && action == "events") throw new ClockIssue();
                    if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException();
                    var result = json.Deserialize<Dictionary<string,object>>(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                    var data = result["data"] as Dictionary<string,object>;
                    if (!object.Equals(result["success"], true) || data == null) throw new HttpRequestException();
                    return data;
                }
            }
        }

        internal async Task<StationState> Start(string tag, CancellationToken stop)
        {
            if (!StationStore.ValidTag(tag)) throw new InvalidOperationException();
            var data = await Post("start", null, new { terminal_tag = tag, supports_lease = true }, stop).ConfigureAwait(false);
            string number = data["device_number"] as string, token = data["token"] as string;
            if (!StationStore.ValidTag(token) || !Regex.IsMatch(number ?? "", @"\A[0-9]{10}\z") ||
                !object.Equals(data["expires_in"], 600)) throw new HttpRequestException();
            return new StationState { Number = number, Token = token, Tag = tag, Expires = DateTime.UtcNow.AddMinutes(10).Ticks };
        }

        internal async Task<bool> Claim(StationState state, string mode, StationReceipts receipts, CancellationToken stop)
        {
            var prior = Lease;
            if (prior != null && !prior.Valid) throw new LostReader();
            var next = new ReaderLease();
            var data = await Post("lease", state.Token, new { previous = prior == null ? null : prior.Id, mode = mode }, stop).ConfigureAwait(false);
            object value;
            string reference = data.TryGetValue("station_ref", out value) ? value as string : null;
            StationLabel = object.Equals(data["backup"], true) && Regex.IsMatch(reference ?? "", @"\A[a-f0-9]{8}\z")
                ? "Backup " + reference : null;
            try
            {
                if (!next.Parse(data, prior, state, receipts, prior == null ? AttendanceRecovery.Permit() : null)) return false;
            }
            catch (WrongPilot)
            {
                Lease = next; // Release this grant without opening the terminal.
                throw;
            }
            Lease = next;
            if (prior == null)
            {
                object review;
                NeedsReview = !next.Backup && next.Proof != null &&
                    data.TryGetValue("check_mb20_build12", out review) && object.Equals(review, true);
            }
            if (next.NeedsDirectory) state.DirectoryDigest = null;
            return true;
        }

        internal async Task Release(StationState state)
        {
            var previous = Lease;
            Lease = null;
            if (previous == null || !previous.Valid) return;
            using (var limit = new CancellationTokenSource(2500))
            {
                try
                {
                    await Post("lease", state.Token, new { previous = previous.Id, mode = "offline", release = true }, limit.Token).ConfigureAwait(false);
                }
                catch (Exception) { /* Never assume success. Expiry still protects the next owner. */ }
            }
        }

        internal async Task<bool> Check(StationState state, string mode, CancellationToken stop,
            StationReceipts receipts = null)
        {
            object request = new { mode = mode };
            if (receipts != null) request = new { mode = mode, include_receipts = true };
            var data = await Post("status", state.Token, request, stop).ConfigureAwait(false);
            if (object.Equals(data["approved"], false)) return false;
            if (!object.Equals(data["approved"], true) || !(data["needs_directory"] is bool)) throw new HttpRequestException();
            if ((bool)data["needs_directory"]) state.DirectoryDigest = null;
            if (receipts != null)
            {
                receipts.Restore(data["receipts"]);
                object review;
                NeedsReview = data.TryGetValue("check_mb20_build12", out review) && object.Equals(review, true);
            }
            return true;
        }

        internal async Task UploadReview(StationState state, CancellationToken stop)
        {
            if (!state.Approved || !NeedsReview || state.Review12 == null || !state.Review12.Valid())
                throw new InvalidOperationException();
            var data = await Post("capabilities", state.Token, state.Review12, stop).ConfigureAwait(false);
            if (!object.Equals(data["recorded"], true)) throw new HttpRequestException();
            NeedsReview = false;
        }

        internal async Task UploadDirectory(StationState state, CancellationToken stop)
        {
            var items = RosterReader.Validate(state.DirectoryBatch);
            var data = await Post("directory", state.Token, new { request_id = state.BatchId, people = items }, stop).ConfigureAwait(false);
            Receipt(data, state.BatchId, items.Length);
        }

        internal async Task UploadPunches(string token, Punch[] batch, string mode, CancellationToken stop)
        {
            if (batch.Length == 0 || batch.Length > 200) throw new InvalidOperationException();
            var id = Guid.NewGuid().ToString();
            var data = await Post("events", token, new { request_id = id, events = batch, mode = mode }, stop).ConfigureAwait(false);
            Receipt(data, id, batch.Length);
        }

        private static void Receipt(Dictionary<string,object> data,string id,int size)
        {
            if (!object.Equals(data["request_id"], id) || !object.Equals(data["count"], size))
                throw new HttpRequestException();
        }
        public void Dispose() { http.Dispose(); }
    }
}
