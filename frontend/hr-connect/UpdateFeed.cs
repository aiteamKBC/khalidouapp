using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;

namespace Khaliduo.HR
{
    internal sealed class UpdateFeed : IDisposable
    {
        internal const string Url = "https://api.khaliduoapp.kentbusinesscollege.net/api/v1/downloads/windows/hr";
        internal const int Limit = 8 * 1024 * 1024;
        private readonly string directory, installer, tagFile;
        private readonly Version installed;
        private readonly Func<string, Version> verify;
        private readonly HttpClient client;

        internal UpdateFeed(string folder, Version current, Func<string, Version> validation, HttpMessageHandler handler)
        {
            directory = folder;
            installer = Path.Combine(folder, "KhaliduoHRSetup.exe");
            tagFile = Path.Combine(folder, "checked.txt");
            installed = current;
            verify = validation;
            client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(45), MaxResponseContentBufferSize = Limit };
        }

        internal static UpdateFeed Create(string app, Version current)
        {
            string root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return new UpdateFeed(Path.Combine(root, "KhaliduoHR", "updates"), current,
                file => ReleaseTrust.InstallerVersion(file, app),
                new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        }

        private static FileStream Hold(string file)
        {
            return File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read);
        }

        // A cache hit only skips work. It can never authorize an install.
        private async Task<bool> Unchanged(string cached, CancellationToken stop)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Get, Url))
            {
                request.Headers.Range = new RangeHeaderValue(0, 0);
                using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, stop).ConfigureAwait(false))
                {
                    response.EnsureSuccessStatusCode();
                    var tag = response.Headers.ETag;
                    return response.StatusCode == HttpStatusCode.PartialContent && tag != null && !tag.IsWeak &&
                        cached == installed + " " + tag.Tag;
                }
            }
        }

        // One caller, one in-flight task. An interrupted download never becomes executable.
        internal async Task<bool> CheckAsync(CancellationToken stop)
        {
            Directory.CreateDirectory(directory);
            var saved = new FileInfo(tagFile);
            if (saved.Exists && saved.Length < 1024 && await Unchanged(File.ReadAllText(tagFile), stop).ConfigureAwait(false))
            {
                File.Delete(installer);
                return false;
            }

            using (var response = await client.GetAsync(Url, stop).ConfigureAwait(false))
            {
                if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException("HR download unavailable");
                var bytes = await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                if (bytes.Length == 0 || bytes.Length > Limit || bytes.Length != response.Content.Headers.ContentLength)
                    throw new InvalidDataException("size");
                stop.ThrowIfCancellationRequested();
                string staged = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".part");
                try
                {
                    using (var stream = File.Open(staged, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        stream.Write(bytes, 0, bytes.Length);
                        stream.Flush(true);
                    }
                    Version candidate;
                    using (Hold(staged)) candidate = verify(staged);
                    stop.ThrowIfCancellationRequested();
                    var tag = response.Headers.ETag;
                    if (candidate > installed)
                    {
                        if (File.Exists(installer)) File.Replace(staged, installer, null);
                        else File.Move(staged, installer);
                        // Only the new process can reuse this ETag after an upgrade.
                        if (tag != null && !tag.IsWeak) File.WriteAllText(tagFile, candidate + " " + tag.Tag);
                        return true;
                    }
                    File.Delete(installer);
                    if (tag != null && !tag.IsWeak) File.WriteAllText(tagFile, installed + " " + tag.Tag);
                    return false;
                }
                finally { if (File.Exists(staged)) File.Delete(staged); }
            }
        }

        internal void Launch(bool resumeMonitor, Action<ProcessStartInfo> start)
        {
            using (Hold(installer))
            {
                if (verify(installer) <= installed) throw new InvalidDataException("version");
                start(new ProcessStartInfo(installer, "/S /HRUPDATE" + (resumeMonitor ? " /HRMONITOR" : ""))
                {
                    UseShellExecute = false, WorkingDirectory = directory, CreateNoWindow = true
                });
            }
        }

        public void Dispose() { client.Dispose(); }
    }
}
