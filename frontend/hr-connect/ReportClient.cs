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
    internal sealed class ReportClient : IDisposable
    {
        private const string Endpoint = "https://api.khaliduoapp.kentbusinesscollege.net/api/v1/terminal-checks/confirm";
        private readonly HttpClient http;

        internal ReportClient(HttpMessageHandler handler)
        {
            http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(12), MaxResponseContentBufferSize = 4096 };
        }

        internal static ReportClient Create()
        {
            return new ReportClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        }

        internal async Task ConfirmAsync(Guid check, string code, CancellationToken stop)
        {
            if (!Regex.IsMatch(code, @"\A[a-f0-9]{32}\z")) throw new CheckFailure(Failure.Rejected);
            var json = new JavaScriptSerializer { MaxJsonLength = 4096, RecursionLimit = 6 };
            using (var request = new HttpRequestMessage(HttpMethod.Post, Endpoint))
            {
                request.Headers.Add("X-Khaliduo-Check", code);
                request.Content = new StringContent(json.Serialize(new {
                    check_id = check.ToString(), hr_version = Program.Version
                }), Encoding.UTF8, "application/json");
                using (var response = await http.SendAsync(request, stop).ConfigureAwait(false))
                {
                    if (response.StatusCode == HttpStatusCode.Forbidden) throw new CheckFailure(Failure.Rejected);
                    if ((int)response.StatusCode == 429) throw new CheckFailure(Failure.Busy);
                    if (response.StatusCode != HttpStatusCode.OK) throw new CheckFailure(Failure.Report);
                    var receipt = json.Deserialize<Dictionary<string, object>>(
                        await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                    var data = receipt["data"] as Dictionary<string, object>;
                    if (!object.Equals(receipt["success"], true) || data == null ||
                        !object.Equals(data["accepted"], true) || !object.Equals(data["check_id"], check.ToString()))
                        throw new CheckFailure(Failure.Report);
                }
            }
        }

        public void Dispose() { http.Dispose(); }
    }
}
