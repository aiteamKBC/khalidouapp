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
    internal sealed class ImportIssue : Exception
    {
        internal ImportIssue(string message) : base(message) { }
    }

    internal sealed class RosterClient : IDisposable
    {
        private const string Endpoint = "https://api.khaliduoapp.kentbusinesscollege.net/api/v1/terminal-roster/";
        internal const string Page = "https://khaliduoapp.kentbusinesscollege.net/fingerprints";
        private const string CodeError = "Get a new pairing code from Fingerprints and paste it here.";
        private const string Uncertain = "No receipt. Refresh Fingerprints before trying again.";
        private readonly HttpClient http;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { RecursionLimit = 6 };

        internal RosterClient(HttpMessageHandler handler)
        {
            http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 4096 };
        }

        internal static RosterClient Create()
        {
            return new RosterClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        }

        internal async Task<string> PreviewAsync(string code, CancellationToken stop)
        {
            if (!Regex.IsMatch(code ?? "", @"\A[a-f0-9]{20}\z")) throw new ImportIssue(CodeError);
            var result = await Post("preview", code, "{}", stop).ConfigureAwait(false);
            var company = result["company"] as string;
            if (String.IsNullOrWhiteSpace(company) || company.Length > 255 || Regex.IsMatch(company, @"\p{C}"))
                throw new ImportIssue("Unable to verify the company. Refresh Fingerprints.");
            return company;
        }

        internal async Task UploadAsync(string code, Registration[] items, CancellationToken stop)
        {
            var id = Guid.NewGuid().ToString();
            var body = json.Serialize(new { request_id = id, people = RosterReader.Validate(items) });
            if (Encoding.UTF8.GetByteCount(body) > 1048576) throw new ImportIssue("Roster too large. Nothing sent.");
            // Reuse the exact request and ID even when a successful commit loses its reply.
            var result = await Post("import", code, body, stop).ConfigureAwait(false);
            if (!object.Equals(result["request_id"], id) || !object.Equals(result["count"], items.Length))
                throw new ImportIssue(Uncertain);
        }

        private async Task<Dictionary<string, object>> Post(string action, string code, string body, CancellationToken stop)
        {
            for (int attempt = 0; attempt < 3; attempt++)
            {
                if (attempt > 0) await Task.Delay(attempt * attempt * 1000, stop).ConfigureAwait(false);
                stop.ThrowIfCancellationRequested();
                try
                {
                    using (var request = new HttpRequestMessage(HttpMethod.Post, Endpoint + action))
                    {
                        request.Headers.Add("X-Khaliduo-Roster", code);
                        request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                        using (var response = await http.SendAsync(request, stop).ConfigureAwait(false))
                        {
                            int status = (int)response.StatusCode;
                            if (status == 403) throw new ImportIssue(CodeError);
                            if (status == 409) throw new ImportIssue("A roster already exists. Refresh Fingerprints.");
                            if (status == 429) throw new ImportIssue("Too many attempts. Wait a minute before trying again.");
                            if (status == 422 || status == 413) throw new ImportIssue("Roster rejected. Check terminal IDs and names.");
                            if (status >= 500 || status == 408) continue;
                            if (response.StatusCode != HttpStatusCode.OK) throw new ImportIssue(Uncertain);
                            var result = json.Deserialize<Dictionary<string, object>>(
                                await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                            var data = result["data"] as Dictionary<string, object>;
                            if (!object.Equals(result["success"], true) || data == null) throw new ImportIssue(Uncertain);
                            return data;
                        }
                    }
                }
                catch (HttpRequestException) { }
                catch (OperationCanceledException) { stop.ThrowIfCancellationRequested(); }
            }
            throw new ImportIssue(action == "import" ? Uncertain : "Cannot reach Khaliduo. Check your internet connection.");
        }

        public void Dispose() { http.Dispose(); }
    }
}
