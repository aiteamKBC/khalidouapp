using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Khaliduo.HR
{
    internal static class Tests
    {
        private static int passed;
        private static void Check(bool condition, string name)
        {
            if (!condition) throw new Exception(name);
            ++passed;
        }
        private static void Reject(Action test, Failure expected)
        {
            try { test(); }
            catch (CheckFailure ex) { Check(ex.Reason == expected, "unexpected rejection"); return; }
            throw new Exception("accepted invalid input: " + expected);
        }

        [STAThread]
        public static int Main(string[] args)
        {
            try
            {
                Program.Bootstrap();
                if (args.Length == 2 && args[0] == "--tray-smoke")
                {
                    TraySmoke(args[1]);
                    Console.WriteLine("Windows tray smoke checks passed: " + passed);
                    return 0;
                }
                if (args.Length == 2 && args[0] == "--check-published")
                {
                    LiveFeed(args[1]);
                    Console.WriteLine("Published HR feed verified, no installation");
                    return 0;
                }
                if (args.Length == 3 && args[0] == "--release")
                {
                    SignedUpdates(args[1], args[2]);
                    Console.WriteLine("Signed update checks passed: " + passed);
                    return 0;
                }
                Inputs(args);
                UpdateRequests(args[0]);
                Protocol();
                SupportCodes();
                ModelLookups();
                Loopback();
                Receipts();
                RosterTransfer();
                Views(args[0]);
                Console.WriteLine("HR checks passed: " + passed);
                return 0;
            }
            catch (Exception e)
            {
                Console.Error.WriteLine("Failure after " + passed + ": " + e.GetType().Name + " " + e.Message);
                Console.Error.WriteLine(e.StackTrace);
                return 1;
            }
        }

        private static void TraySmoke(string folder)
        {
            var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
            var window = Program.Window();
            window.Opacity = 0;
            window.ShowInTaskbar = false;
            window.ShowActivated = false;
            app.MainWindow = window;
            var profile = new LocalProfile(Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tray-test"));
            profile.Save(Terminal.FactoryDefaults(), true, true);
            int requests = 0;
            bool finished = false;
            Exception fail = null;
            using (var controller = new ConnectWindow(window, profile,
                (terminal, stop) => { throw new Exception("unexpected direct request"); },
                (terminal, stop) =>
                {
                    requests++;
                    if (requests == 1) throw new CheckFailure(Failure.DriverConnect, ReadStage.Driver);
                    return Task.FromResult(new ProbeResult("MB20", DateTime.Now));
                }, () => true))
            using (var tray = new TrayHost(window, controller, Path.Combine(folder, "KhaliduoHR.exe")))
            {
                app.Dispatcher.BeginInvoke(new Action(async () =>
                {
                    try
                    {
                        await controller.RestoreMonitor("--tray");
                        Check(!window.IsVisible && controller.Monitoring && requests == 1, "offline login remains hidden and retries");
                        Check(controller.Summary.Contains("D2"), "tray indicates network failure");
                        controller.RecoverNetwork();
                        controller.RecoverNetwork();
                        await Task.Delay(3550);
                        Check(requests == 2 && controller.Summary.Contains("MB20 connected"), "one recovery after repeated network events");
                        Check(TrayHost.ActivatePrevious(), "second launch signals open");
                        for (int i = 0; !window.IsVisible && i < 25; i++) await Task.Delay(100);
                        Check(window.IsVisible, "open from the notification area");
                        window.Close();
                        Check(!window.IsVisible && controller.Monitoring, "X keeps checking");
                        tray.Show();
                        window.WindowState = WindowState.Minimized;
                        await Task.Delay(150);
                        Check(!window.IsVisible && controller.Monitoring, "minimize to tray");
                        finished = true;
                    }
                    catch (Exception error) { fail = error; }
                    finally { tray.Exit(); }
                }));
                app.Run();
            }
            profile.Forget();
            if (fail != null) throw fail;
            Check(finished, "tray exit terminates application");
        }

        private sealed class UpdateServer : HttpMessageHandler
        {
            internal byte[] Data = { 8, 7, 6 };
            internal string Tag = "published";
            internal int Full, Ranges;
            internal HttpStatusCode? Error;
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                ct.ThrowIfCancellationRequested();
                Check(request.Method == HttpMethod.Get && request.RequestUri.AbsoluteUri ==
                    "https://api.khaliduoapp.kentbusinesscollege.net/api/v1/downloads/windows/hr" &&
                    request.Headers.Authorization == null && request.Content == null, "private HR update channel");
                bool range = request.Headers.Range != null;
                if (range)
                {
                    Check(request.Headers.Range.ToString() == "bytes=0-0", "one-byte check");
                    Ranges++;
                }
                else Full++;
                var response = new HttpResponseMessage(Error ?? (range ? HttpStatusCode.PartialContent : HttpStatusCode.OK));
                response.Headers.ETag = new System.Net.Http.Headers.EntityTagHeaderValue("\"" + Tag + "\"");
                response.Content = new ByteArrayContent(range ? new byte[1] : Data);
                return Task.FromResult(response);
            }
        }

        private static void UpdateRequests(string dir)
        {
            var folder = Path.Combine(dir, Guid.NewGuid().ToString("N"));
            var server = new UpdateServer();
            var current = new Version(1, 0, 1, 3);
            var next = current;
            using (var feed = new UpdateFeed(folder, current, file => next, server))
            {
                Func<bool> read = () => feed.CheckAsync(CancellationToken.None).GetAwaiter().GetResult();
                Check(!read() && !read() && server.Full == 1 && server.Ranges == 1, "no repeated full download");
                server.Tag = "old";
                next = new Version(1, 0, 1, 2);
                Check(!read(), "refuse downgrade");
                server.Tag = "upgrade";
                server.Error = HttpStatusCode.ServiceUnavailable;
                try { read(); throw new Exception("accepted unavailable"); } catch (HttpRequestException) { }
                Check(!File.Exists(Path.Combine(folder, "KhaliduoHRSetup.exe")), "no partial install");
                server.Error = null;
                next = new Version(1, 0, 1, 4);
                Check(read(), "new version staged");
                int launches = 0;
                feed.Launch(true, start =>
                {
                    launches++;
                    Check(!start.UseShellExecute && start.Arguments == "/S /HRUPDATE /HRMONITOR" &&
                          File.ReadAllBytes(start.FileName).SequenceEqual(server.Data), "silent fixed command");
                });
                next = current;
                try { feed.Launch(false, start => launches++); throw new Exception("accepted substitution"); }
                catch (InvalidDataException) { }
                Check(launches == 1, "version checked again before launch");
                Check(!read() && !File.Exists(Path.Combine(folder, "KhaliduoHRSetup.exe")), "withdrawn update");
                server.Data = new byte[0];
                server.Tag = "empty";
                try { read(); throw new Exception("accepted empty file"); } catch (InvalidDataException) { }
                Check(!Directory.EnumerateFiles(folder, "*.part").Any(), "no incomplete publication");
            }
            File.Delete(Path.Combine(folder, "checked.txt"));
            Directory.Delete(folder);
        }

        private static void LiveFeed(string app)
        {
            var folder = Path.Combine(Path.GetDirectoryName(app), Guid.NewGuid().ToString("N"));
            var target = new Version(System.Diagnostics.FileVersionInfo.GetVersionInfo(app).FileVersion);
            Func<string,Version> verify = path => ReleaseTrust.InstallerVersion(path, app);
            using (var feed = new UpdateFeed(folder, new Version(1,0,0,0), verify, new HttpClientHandler { AllowAutoRedirect = false }))
            {
                Check(feed.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(), "old app sees upgrade");
                feed.Launch(false, info => Check(verify(info.FileName) == target, "available release"));
            }
            using (var feed = new UpdateFeed(folder, target, path => { throw new Exception("ETag cache miss"); },
                new HttpClientHandler { AllowAutoRedirect = false }))
                Check(!feed.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(), "running version cache hit");
            File.Delete(Path.Combine(folder, "checked.txt"));
            Directory.Delete(folder);
        }

        private static void SignedUpdates(string app, string installer)
        {
            var target = new Version(System.Diagnostics.FileVersionInfo.GetVersionInfo(app).FileVersion);
            Check(ReleaseTrust.InstallerVersion(installer, app) == target, "published installer trust");
            try { ReleaseTrust.InstallerVersion(app, app); throw new Exception("accepted different signed product"); }
            catch (InvalidDataException) { }
            string folder = Path.Combine(Path.GetDirectoryName(app), Guid.NewGuid().ToString("N"));
            var server = new UpdateServer { Data = File.ReadAllBytes(installer) };
            using (var feed = new UpdateFeed(folder, new Version(1, 0, 0, 0), path => ReleaseTrust.InstallerVersion(path, app), server))
            {
                Check(feed.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(), "signed update download");
                var pending = Path.Combine(folder, "KhaliduoHRSetup.exe");
                int count = 0;
                feed.Launch(false, info => count++);
                Check(count == 1, "real signed update passed launch checks");
                File.WriteAllText(pending, "not an executable");
                try { feed.Launch(false, info => count++); throw new Exception("accepted invalid replacement"); }
                catch (InvalidDataException) { }
                Check(count == 1, "invalid replacement is never executed");
                File.Delete(pending);
                File.Delete(Path.Combine(folder, "checked.txt"));
                server.Data = new byte[] { 1, 2 };
                try { feed.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(); throw new Exception("accepted incomplete file"); }
                catch (InvalidDataException) { }
                Check(!File.Exists(pending) && !Directory.EnumerateFiles(folder).Any(), "failed download discarded");
            }
            Directory.Delete(folder);
        }

        private static void Inputs(string[] args)
        {
            var terminal = Terminal.Parse("10.20.4.2", "4370", "456");
            Check(terminal.CommKey == 456 && terminal.Port == 4370, "manual");
            foreach (var host in new[] { "127.0.0.1", "10.1", "0.0.0.0", "1.1.1.1", "10.0.0.255",
                                          "172.15.0.5", "172.32.0.5", "10.0.0.1\n", "host.local", "::1" })
                Reject(() => Terminal.Parse(host, "4370", ""), Failure.Settings);
            Reject(() => Terminal.Parse("192.168.0.1", "80", ""), Failure.Settings);
            Reject(() => Terminal.Parse("10.1.1.1", "4370", "0000000"), Failure.Settings);
            var json = "{\"port\":\"4370\", \"password\":\"\", \"ip\":\"172.24.1.3\"}";
            Check(PhotoReader.Parse(json).CommKey == 0, "MB20 QR");
            Check(PhotoReader.Parse("https://example.com") == null, "service QR rejected");
            Check(PhotoReader.Parse(json.Replace("password", "port")) == null, "duplicate");
            Check(PhotoReader.Parse(json.Replace("}", ",\"key\":\"0\"}")) == null, "extra");
            Check(PhotoReader.Parse(json.Replace("172.24.1.3", "8.8.8.8")) == null, "public QR");
            if (args.Length > 1 && args[1].Length > 0)
            {
                var photo = PhotoReader.FromFile(args[1]);
                Check(photo != null && photo.Port == 4370, "local MB20 photo");
                Console.WriteLine("Local QR fixture decoded in memory. No device request made.");
            }
            var file = Path.Combine(args[0], Guid.NewGuid().ToString("N") + ".test");
            var profile = new LocalProfile(file);
            Check(profile.Load() == null, "new user");
            var oldBytes = System.Text.Encoding.ASCII.GetBytes("10.20.4.2|4370|0");
            File.WriteAllBytes(file, System.Security.Cryptography.ProtectedData.Protect(oldBytes, null,
                System.Security.Cryptography.DataProtectionScope.CurrentUser));
            bool legacyMonitor, legacyDriver;
            Check(profile.Load(out legacyMonitor, out legacyDriver).Address.Equals(terminal.Address) &&
                !legacyMonitor && !legacyDriver, "Build 4 three-field profile is readable without inventing monitoring");
            profile.Save(terminal);
            Check(!File.ReadAllText(file).Contains("10.20.4.2"), "storage");
            Check(profile.Load().CommKey == terminal.CommKey, "settings readback");
            profile.Save(Terminal.Parse("10.1.1.2", "4370", ""));
            Check(profile.Load().CommKey == 0, "replace");
            profile.Forget();
            profile.Forget();
            Check(profile.Load() == null, "forget");
            var retry = new RetrySchedule();
            foreach (int min in new[] { 1, 2, 4, 8, 15, 15 })
                Check(retry.Next(false).TotalMinutes == min, "bounded retries");
            Check(retry.Next(true).TotalSeconds == 60 && retry.Next(false).TotalMinutes == 1, "reset after recovery");
        }

        private const string Hello = "5050827208000000d007f3f73c000000";
        private const string Clock = "505082720c000000d00780353c000100bb8eb733";
        private const string Model = "5050827219000000d007f96d3c0002007e4465766963654e616d653d4d42323000";

        private sealed class FixtureStream : MemoryStream
        {
            internal readonly MemoryStream Sent = new MemoryStream();
            internal FixtureStream(string hex) : base(Enumerable.Range(0, hex.Length / 2)
                .Select(n => Convert.ToByte(hex.Substring(n * 2, 2), 16)).ToArray()) { }
            public override Task<int> ReadAsync(byte[] b, int pos, int n, CancellationToken token)
            {
                token.ThrowIfCancellationRequested();
                return Task.FromResult(Read(b, pos, Math.Min(2, n)));
            }
            public override Task WriteAsync(byte[] b, int pos, int n, CancellationToken token)
            {
                return Sent.WriteAsync(b, pos, n, token);
            }
        }

        private static ProbeResult Probe(FixtureStream stream)
        {
            return new TerminalReader(stream, CancellationToken.None).IdentifyAsync().GetAwaiter().GetResult();
        }

        private static void Protocol()
        {
            var stream = new FixtureStream(Hello + Clock + Model);
            var result = Probe(stream);
            Check(result.Model == "MB20", "read model");
            Check(result.Clock == new DateTime(2026, 12, 30, 10, 47, 23), "device time");
            var expected = "5050827208000000e80317fc00000000" +
                "5050827208000000c900f9fe3c000100" +
                "50508272140000000b003e253c0002007e4465766963654e616d6500" +
                "5050827208000000e903d7fb3c000300";
            Check(BitConverter.ToString(stream.Sent.ToArray()).Replace("-", "").ToLowerInvariant() == expected,
                  "read-only wire transcript");
            Reject(() => Probe(new FixtureStream(Hello + Clock.Substring(0, 28))), Failure.Protocol);
            Reject(() => Probe(new FixtureStream(Hello + Clock.Replace("3c00", "3d00"))), Failure.Protocol);
            Reject(() => Probe(new FixtureStream("50508272ffffffff")), Failure.Protocol);
            Reject(() => Probe(new FixtureStream("0000000000000000")), Failure.Protocol);
            Reject(() => Probe(new FixtureStream("5050827208000000d507eef73c000000")), Failure.Key);
            Reject(() => Probe(new FixtureStream(Hello + Hello)), Failure.Protocol);
            Reject(() => ProbeResult.DecodeClock(61U * 86400U), Failure.Protocol);
        }

        private static void Loopback()
        {
            // Test the actual async transport against a local fixture, without
            // opening up the production UI to loopback or configurable ports.
            var listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            try
            {
                int port = ((IPEndPoint)listener.LocalEndpoint).Port;
                var server = Task.Run(() =>
                {
                    using (var client = listener.AcceptTcpClient())
                    using (var input = new BinaryReader(client.GetStream()))
                    {
                        client.ReceiveTimeout = 2000;
                        foreach (var frame in new[] { Hello, Clock, Model, "" })
                        {
                            if (input.ReadUInt32() != 0x72825050) throw new InvalidDataException();
                            int size = input.ReadInt32();
                            if (input.ReadBytes(size).Length != size) throw new EndOfStreamException();
                            for (int i = 0; i < frame.Length; i += 2)
                                client.GetStream().WriteByte(Convert.ToByte(frame.Substring(i, 2), 16));
                        }
                    }
                });
                var result = TerminalReader.ReadTcpAsync(IPAddress.Loopback, port, TimeSpan.FromSeconds(3),
                                                        CancellationToken.None).GetAwaiter().GetResult();
                Check(server.Wait(2000) && result.Model == "MB20", "actual loopback TCP session");
                // A connected socket with no reply must be torn down on deadline.
                var pending = TerminalReader.ReadTcpAsync(IPAddress.Loopback, port, TimeSpan.FromMilliseconds(300),
                                                         CancellationToken.None);
                using (var idle = listener.AcceptTcpClient())
                {
                    Check(Task.WhenAny(pending, Task.Delay(2500)).Result == pending, "bounded wait");
                    ExpectCode(() => pending.GetAwaiter().GetResult(), "H1");
                }
                using (var stop = new CancellationTokenSource())
                {
                    var cancelled = TerminalReader.ReadTcpAsync(IPAddress.Loopback, port, TimeSpan.FromSeconds(3), stop.Token);
                    using (var idle = listener.AcceptTcpClient())
                    {
                        stop.Cancel();
                        try { cancelled.GetAwaiter().GetResult(); }
                        catch (OperationCanceledException) { }
                        Check(cancelled.IsCanceled, "cancellation");
                    }
                }
            }
            finally { listener.Stop(); }
        }

        private static void ExpectCode(Action action, string expected)
        {
            try { action(); }
            catch (CheckFailure error)
            {
                Check(ConnectionIssue.Explain(error).Code == expected, "wrong diagnosis for " + expected);
                return;
            }
            throw new Exception("expected support code " + expected);
        }

        internal class ProductOnly
        {
            internal int reads;
            public bool GetProductCode(int device, out string output)
            {
                reads++;
                output = "MB20";
                return device == 1;
            }
        }

        internal sealed class SdkFixture : ProductOnly
        {
            internal string name;
            public bool GetSysOption(int device, string option, out string output)
            {
                if (device != 1 || option != "~DeviceName") throw new Exception("unexpected request");
                if (name == null) throw new System.Runtime.InteropServices.COMException();
                output = name;
                return true;
            }
        }

        private static void ModelLookups()
        {
            var api = new SdkFixture { name = "~DeviceName=MB20\r\n\0" };
            Check(VendorReader.ReadModel(api) == "MB20" && api.reads == 0, "model with option prefix");
            api.name = "MB200";
            Check(VendorReader.ReadModel(api) == "MB200" && api.reads == 0, "do not override another model");
            api.name = null;
            Check(VendorReader.ReadModel(api) == "MB20" && api.reads == 1, "unsupported option uses the product code");
            api.name = " ";
            Check(VendorReader.ReadModel(api) == "MB20" && api.reads == 2, "blank name fallback");
            Check(VendorReader.ReadModel(new ProductOnly()) == "MB20", "legacy SDK exposes only product code");
            Check(VendorReader.ReadModel(new object()) == "", "missing SDK model APIs fail closed");
        }

        private static void SupportCodes()
        {
            ExpectCode(() => Probe(new FixtureStream("0000000000000000")), "H2");
            ExpectCode(() => Probe(new FixtureStream(Hello + Clock.Substring(0, 28))), "T2");
            ExpectCode(() => Probe(new FixtureStream(Hello + Clock)), "R2");
            ExpectCode(() => Probe(new FixtureStream("5050827208000000d507eef73c000000")), "K1");
            foreach (var reason in new[] { Failure.Timeout, Failure.Refused, Failure.Unreachable, Failure.Network })
            {
                var issue = ConnectionIssue.Explain(new CheckFailure(reason));
                Check(issue.Code.StartsWith("N") && !issue.CanTryDriver, "unreachable device is not a key failure");
            }
            foreach (int exit in new[] { 2, 3, 4, 5, 6 })
            {
                var issue = ConnectionIssue.Explain(new CheckFailure(VendorReader.DriverFailure(exit), ReadStage.Driver));
                Check(issue.Code == "D" + (exit - 1) && !issue.CanTryDriver, "driver reporting step");
            }
            Check(VendorReader.DriverFailure(-1) == Failure.Local, "unknown exit is not bad credentials");
        }

        internal sealed class DirectoryDriver
        {
            internal int Index, CountReads;
            internal bool Duplicate, Partial, Changed;
            public bool GetDeviceStatus(int device, int status, ref int count)
            {
                ++CountReads;
                count = Changed && CountReads > 1 ? 3 : 2;
                return device == 1 && status == 2;
            }
            public bool ReadAllUserID(int device) { return device == 1; }
            public bool SSR_GetAllUserInfo(int device, out string number, out string name,
                out string unused, out int role, out bool enabled)
            {
                number = Index == 0 || Duplicate ? "0001" : "2";
                name = Index == 0 ? "اسم تجريبي" : "";
                unused = "must-not-leave-helper";
                role = 70;
                enabled = true;
                return Index++ < (Partial ? 1 : 2);
            }
        }

        private sealed class DirectoryTransport : HttpMessageHandler
        {
            internal int Calls;
            internal string Saved;
            internal bool Mismatch, Lock;
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                ++Calls;
                var url = request.RequestUri;
                Check(url.Scheme == "https" && url.Query == "" && url.Host == "api.khaliduoapp.kentbusinesscollege.net"
                    && request.Headers.Contains("X-Khaliduo-Roster") && request.Method == HttpMethod.Post, "scoped pairing");
                var body = await request.Content.ReadAsStringAsync();
                if (Lock) return new HttpResponseMessage(HttpStatusCode.Conflict);
                if (url.AbsolutePath.EndsWith("/preview") && body == "{}")
                    return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"success\":true,\"data\":{\"company\":\"Test office\"}}") };
                Check(url.AbsolutePath == "/api/v1/terminal-roster/import" && !body.Contains("must-not") &&
                    !body.Contains("enabled") && !body.Contains("role") && !body.Contains("1234567890abcdef1234"), "no other fields");
                if (Saved == null) { Saved = body; throw new HttpRequestException(); }
                Check(body == Saved || Mismatch, "identical serialized retry");
                var json = new System.Web.Script.Serialization.JavaScriptSerializer();
                var data = json.Deserialize<System.Collections.Generic.Dictionary<string, object>>(body);
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json.Serialize(
                    new { success = true, data = new { count = Mismatch ? 1 : 2, request_id = data["request_id"] } })) };
            }
        }

        private static void RosterTransfer()
        {
            var items = RosterReader.Decode(RosterReader.Encode(RosterReader.Read(new DirectoryDriver())));
            Check(items.Length == 2 && items[0].number == "0001" && items[0].name == "اسم تجريبي" &&
                items[1].name == "", "preserve Arabic and zeroes");
            foreach (var driver in new[] { new DirectoryDriver { Partial = true },
                      new DirectoryDriver { Duplicate = true }, new DirectoryDriver { Changed = true } })
            {
                try { RosterReader.Read(driver); throw new Exception("Unsafe directory accepted"); }
                catch (InvalidDataException) { Check(true, "guard partial directory"); }
            }
            var large = Enumerable.Range(1, 2000).Select(i => new Registration {
                number = i.ToString(), name = new string('ع', 60) }).ToArray();
            Check(RosterReader.Decode(RosterReader.Encode(large)).Length == 2000, "large pipe payload");
            var transport = new DirectoryTransport();
            using (var client = new RosterClient(transport))
            {
                var code = "1234567890abcdef1234";
                var none = CancellationToken.None;
                try { client.PreviewAsync("bad", none).GetAwaiter().GetResult(); throw new Exception("bad code accepted"); }
                catch (ImportIssue) { Check(transport.Calls == 0, "no malformed request"); }
                Check(client.PreviewAsync(code, none).GetAwaiter().GetResult() == "Test office", "company preview");
                client.UploadAsync(code, items, none).GetAwaiter().GetResult();
                Check(transport.Calls == 3, "one preview and one lost reply retried");
                transport.Mismatch = true;
                try { client.UploadAsync(code, items, none).GetAwaiter().GetResult(); throw new Exception("false receipt"); }
                catch (ImportIssue) { Check(transport.Calls == 4, "receipt count required"); }
                transport.Lock = true;
                try { client.PreviewAsync(code, none).GetAwaiter().GetResult(); throw new Exception("reused grant"); }
                catch (ImportIssue) { Check(transport.Calls == 5, "no retries on conflict"); }
            }
        }

        private sealed class Capture : HttpMessageHandler
        {
            internal string Reply;
            internal HttpStatusCode Status = HttpStatusCode.OK;
            internal int Count;
            internal string Body;
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                ++Count;
                Check(request.RequestUri.Scheme == "https" && request.RequestUri.Query == "" &&
                      request.RequestUri.Host == "api.khaliduoapp.kentbusinesscollege.net" &&
                      request.RequestUri.AbsolutePath == "/api/v1/terminal-checks/confirm", "fixed recipient");
                Body = await request.Content.ReadAsStringAsync();
                return new HttpResponseMessage(Status) { Content = new StringContent(Reply) };
            }
        }

        private static void Receipts()
        {
            var id = Guid.NewGuid();
            var transport = new Capture { Reply = "{\"success\":true,\"data\":{\"accepted\":true,\"check_id\":\"" + id + "\"}}" };
            using (var client = new ReportClient(transport))
            {
                Reject(() => client.ConfirmAsync(id, "bad", CancellationToken.None).GetAwaiter().GetResult(), Failure.Rejected);
                Check(transport.Count == 0, "no request before valid code");
                Action send = () => client.ConfirmAsync(id, new string('a', 32), CancellationToken.None).GetAwaiter().GetResult();
                send();
                Check(transport.Body == "{\"check_id\":\"" + id + "\",\"hr_version\":\"1.0.1\"}", "minimal receipt");
                transport.Reply = transport.Reply.Replace(id.ToString(), Guid.NewGuid().ToString());
                Reject(send, Failure.Report);
                transport.Status = (HttpStatusCode)429;
                Reject(send, Failure.Busy);
                transport.Status = HttpStatusCode.Forbidden;
                Reject(send, Failure.Rejected);
                Check(transport.Count == 4, "no automatic retry loop");
            }
        }

        private static void Render(Window window, string file, int width, int height)
        {
            var root = (Grid)window.Content;
            root.Measure(new Size(width, height));
            root.Arrange(new Rect(0, 0, width, height));
            root.UpdateLayout();
            var pixels = new RenderTargetBitmap(width, height, 96, 96, PixelFormats.Pbgra32);
            pixels.Render(root);
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(pixels));
            using (var stream = File.Create(file)) encoder.Save(stream);
        }

        private static void Click(Window w, string name)
        {
            var button = (Button)w.FindName(name);
            Check(button.IsEnabled, "button enabled: " + name);
            button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        }

        private static void Views(string dir)
        {
            var app = new Application();
            var window = Program.Window();
            var profile = new LocalProfile(Path.Combine(dir, Guid.NewGuid().ToString("N") + ".view-test"));
            int probes = 0;
            Terminal last = null;
            Func<Task<ProbeResult>> reply = () => Task.FromResult(new ProbeResult("MB20", DateTime.Now));
            Func<Terminal, CancellationToken, Task<ProbeResult>> read = (terminal, stop) =>
            {
                probes++;
                last = terminal;
                return reply();
            };
            var ip = (TextBox)window.FindName("Ip");
            var key = (PasswordBox)window.FindName("Key");
            var report = (Grid)window.FindName("ReportForm");
            var state = (TextBlock)window.FindName("State");
            var settings = (StackPanel)window.FindName("Settings");
            var check = (TextBlock)window.FindName("CheckId");
            var monitor = (CheckBox)window.FindName("Monitor");
            using (var controller = new ConnectWindow(window, profile, read, available: () => false))
            {
                Check(probes == 0 && !report.IsEnabled, "no implicit connection or report at launch");
                Check(settings.Visibility == Visibility.Collapsed, "settings hidden by default");
                Check(ip.Text == "192.168.1.201" && key.Password == "", "factory endpoint prefilled, no key");
                Check(window.Title == "Khaliduo HR   |   Terminal connection", "English title");
                Render(window, Path.Combine(dir, "blank.png"), 832, 588);
                Click(window, "Connect");
                Check(probes == 1 && last.Address.Equals(IPAddress.Parse("192.168.1.201")) &&
                      last.Port == 4370 && last.CommKey == 0, "one click uses one destination");
                Check(report.IsEnabled && state.Text == "MB20 connected", "report only after verification");
                Check(profile.Load().Address.Equals(last.Address), "save verified profile");
                Render(window, Path.Combine(dir, "success.png"), 832, 588);
                Click(window, "Edit");
                Check(settings.Visibility == Visibility.Visible, "settings open on demand");
                key.Password = "654";
                Check(!report.IsEnabled && check.Text == "", "key changes invalidate check");
                ip.Text = "10.20.4.2";
                Check(key.Password == "", "never send a saved key to a changed address");
                Render(window, Path.Combine(dir, "advanced.png"), 832, 588);
                key.Password = "456";
                reply = () => Task.FromResult(new ProbeResult("Other", DateTime.Now));
                Click(window, "Connect");
                Check(probes == 2 && state.Text == "Support code M1" && !report.IsEnabled,
                      "different terminal cannot connect or report");
                Check(profile.Load().Address.Equals(Terminal.FactoryDefaults().Address), "keep last known good profile");
                Render(window, Path.Combine(dir, "mismatch.png"), 832, 588);
                reply = () => { throw new CheckFailure(Failure.Timeout); };
                Click(window, "Connect");
                Check(probes == 3 && state.Text == "Support code N1" && !monitor.IsEnabled, "no hidden retries");
                Check(settings.Visibility == Visibility.Visible, "settings open on failure");
                Render(window, Path.Combine(dir, "compact.png"), 764, 485);
                reply = () => Task.FromResult(new ProbeResult("mb20", DateTime.Now));
                Click(window, "Connect");
                Check(probes == 4 && profile.Load().CommKey == 456 && report.IsEnabled, "save after recovery");
                Check(profile.Load().Address.ToString() == "10.20.4.2", "manual destination saved");
                monitor.IsChecked = true;
                reply = () => { throw new CheckFailure(Failure.Network); };
                controller.Connect(true).GetAwaiter().GetResult();
                Check(probes == 5 && !report.IsEnabled && check.Text == "", "failed recheck clears green state");
                Check(monitor.IsChecked == true && monitor.IsEnabled, "can stop monitor during backoff");
                monitor.IsChecked = false;
                ip.Text = "10.20.4.3";
                Check(!report.IsEnabled && check.Text == "", "reset on edit");
            }
            window.Close();
            var restored = Program.Window();
            using (var controller = new ConnectWindow(restored, profile, read, available: () => false))
            {
                Check(probes == 5 && ((TextBox)restored.FindName("Ip")).Text == "10.20.4.2",
                      "prefer saved address without probing");
                Check(((PasswordBox)restored.FindName("Key")).Password == "456", "restore key for saved endpoint");
                reply = () => Task.FromResult(new ProbeResult("MB20", DateTime.Now));
                Click(restored, "Connect");
                Check(probes == 6 && last.Address.ToString() == "10.20.4.2" && last.CommKey == 456,
                      "only use saved endpoint on Connect");
                Click(restored, "Edit");
                Click(restored, "Defaults");
                Check(((PasswordBox)restored.FindName("Key")).Password == "", "using defaults clears keyed access");
                Click(restored, "Forget");
                Check(profile.Load() == null, "forget saved profile");
                Check(((TextBox)restored.FindName("Ip")).Text == "192.168.1.201", "forget restores default");
                ((CheckBox)restored.FindName("Remember")).IsChecked = false;
                Click(restored, "Connect");
                Check(profile.Load() == null, "no persistence on opt out");
                var gate = new TaskCompletionSource<ProbeResult>();
                reply = () => gate.Task;
                var first = controller.Connect(false);
                var duplicate = controller.Connect(false);
                Check(!first.IsCompleted && duplicate.IsCompleted && probes == 8, "coalesce overlapping attempts");
                gate.SetResult(new ProbeResult("MB20", DateTime.Now));
                if (!first.IsCompleted)
                {
                    var frame = new System.Windows.Threading.DispatcherFrame();
                    var guard = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
                    guard.Tick += (sender, e) => frame.Continue = false;
                    var dispatcher = restored.Dispatcher;
                    first.ContinueWith(t => dispatcher.BeginInvoke(new Action(() => frame.Continue = false)));
                    guard.Start();
                    System.Windows.Threading.Dispatcher.PushFrame(frame);
                    guard.Stop();
                }
                Check(first.Status == TaskStatus.RanToCompletion && probes == 8, "one completed attempt");
            }
            restored.Close();
            var invalidPath = Path.Combine(dir, Guid.NewGuid().ToString("N") + ".view-test");
            File.WriteAllText(invalidPath, "Unreadable profile");
            var invalid = Program.Window();
            try
            {
                using (var controller = new ConnectWindow(invalid, new LocalProfile(invalidPath), read, available: () => false))
                {
                    Check(probes == 8 && ((TextBox)invalid.FindName("Ip")).Text == "" &&
                          ((StackPanel)invalid.FindName("Settings")).Visibility == Visibility.Visible,
                          "unreadable profile does not silently select another endpoint");
                    Click(invalid, "Connect");
                    Check(probes == 8 && File.ReadAllText(invalidPath) == "Unreadable profile",
                          "no implicit reset on failed validation");
                    Click(invalid, "Defaults");
                    reply = () => Task.FromResult(new ProbeResult("", DateTime.Now));
                    Click(invalid, "Connect");
                    Check(probes == 9 && ((TextBlock)invalid.FindName("State")).Text == "Support code M1" &&
                          !((Grid)invalid.FindName("ReportForm")).IsEnabled &&
                          File.ReadAllText(invalidPath) == "Unreadable profile",
                          "no name cannot replace an existing profile or enable reporting");
                    reply = () => Task.FromResult(new ProbeResult("MB20", DateTime.Now));
                    Click(invalid, "Connect");
                    Check(probes == 10 && new LocalProfile(invalidPath).Load().Address.Equals(Terminal.FactoryDefaults().Address),
                          "explicit reset recovers after verified check");
                }
            }
            finally { invalid.Close(); File.Delete(invalidPath); }
            DriverView(dir);
            LoginChecks(dir);
            app.Shutdown();
        }

        private static void LoginChecks(string dir)
        {
            var profile = new LocalProfile(Path.Combine(dir, Guid.NewGuid().ToString("N") + ".login-test"));
            bool on, vendor;
            int calls = 0;
            Func<Terminal,CancellationToken,Task<ProbeResult>> check = (t,c) =>
            {
                calls++;
                return Task.FromResult(new ProbeResult("MB20", DateTime.Now));
            };
            var window = Program.Window();
            using (var controller = new ConnectWindow(window, profile, check, check, () => true))
            {
                controller.RestoreMonitor("--tray").GetAwaiter().GetResult();
                Check(calls == 0, "no automatic request for a default address");
            }
            window.Close();
            profile.Save(Terminal.FactoryDefaults());
            window = Program.Window();
            using (var controller = new ConnectWindow(window, profile, check, check, () => true))
            {
                controller.RestoreMonitor("--resume-driver").GetAwaiter().GetResult();
                profile.Load(out on, out vendor);
                Check(on && vendor && calls == 1, "active driver monitoring survives upgrade");
                Check(((TextBlock)window.FindName("ReceiptState")).Text.Contains("Not sent"), "local check sends no confirmation");
                Check(((Grid)window.FindName("RosterForm")).IsEnabled &&
                    ((PasswordBox)window.FindName("PairCode")).Password.Length == 0, "import needs fresh grant");
                Click(window, "Help");
                Check(((TextBlock)window.FindName("HelpText")).Visibility == Visibility.Visible, "on-screen help opens");
                Click(window, "Help");
                Render(window, Path.Combine(dir, "monitoring.png"), 832, 588);
                var remember = (CheckBox)window.FindName("Remember");
                remember.IsChecked = false;
                remember.RaiseEvent(new RoutedEventArgs(CheckBox.ClickEvent));
                Check(profile.Load() == null && controller.Monitoring, "forget while active leaves only in-memory monitoring");
                remember.IsChecked = true;
                remember.RaiseEvent(new RoutedEventArgs(CheckBox.ClickEvent));
                profile.Load(out on, out vendor);
                Check(on && vendor, "remembering a verified connection also saves the selected monitoring mode");
            }
            window.Close();
            window = Program.Window();
            using (var controller = new ConnectWindow(window, profile,
                (terminal, stop) => { throw new Exception("expected saved driver"); }, check, () => true))
            {
                controller.RestoreMonitor("--tray").GetAwaiter().GetResult();
                Check(calls == 2 && controller.Monitoring, "restored monitoring on login");
                ((CheckBox)window.FindName("Monitor")).IsChecked = false;
                profile.Load(out on, out vendor);
                Check(!on, "stop preference saved");
            }
            window.Close();
            window = Program.Window();
            using (var controller = new ConnectWindow(window, profile, check, check, () => true))
            {
                controller.RestoreMonitor("--tray").GetAwaiter().GetResult();
                Check(!controller.Monitoring && calls == 2, "disabled checks do not restart at login");
            }
            window.Close();
            profile.Save(Terminal.FactoryDefaults(), true, true);
            window = Program.Window();
            using (var controller = new ConnectWindow(window, profile, check, (t, c) => { throw new CheckFailure(Failure.Key); }, () => true))
            {
                controller.RestoreMonitor("--tray").GetAwaiter().GetResult();
                profile.Load(out on, out vendor);
                Check(!on && !controller.Monitoring, "key requests stop automatic retries");
            }
            window.Close();
            profile.Forget();
        }

        private static void DriverView(string dir)
        {
            var window = Program.Window();
            var profile = new LocalProfile(Path.Combine(dir, Guid.NewGuid().ToString("N") + ".view-test"));
            var state = (TextBlock)window.FindName("State");
            var report = (Grid)window.FindName("ReportForm");
            var alternative = (Button)window.FindName("Alternate");
            int attempts = 0;
            int vendorCalls = 0;
            bool installed = false;
            var failure = new CheckFailure(Failure.Protocol, ReadStage.Clock);
            using (var controller = new ConnectWindow(window, profile,
                (terminal, stop) => { attempts++; throw failure; },
                (terminal, stop) => {
                    vendorCalls++;
                    if (vendorCalls == 2) throw new CheckFailure(Failure.DriverName, ReadStage.Driver, new DateTime(2026,12,30,10,20,30));
                    if (vendorCalls == 6) throw new CheckFailure(Failure.Sdk, ReadStage.Driver);
                    return Task.FromResult(new ProbeResult(vendorCalls == 1 ? "Other" : VendorReader.ReadModel(new ProductOnly()), DateTime.Now));
                }, () => installed))
            {
                Click(window, "Connect");
                Check(alternative.Visibility == Visibility.Collapsed && state.Text == "Support code T2", "no driver installed");
                failure = new CheckFailure(Failure.Key, ReadStage.Hello);
                Click(window, "Connect");
                Check(alternative.Visibility == Visibility.Collapsed && state.Text == "Support code K1", "no fallback on authorization");
                Render(window, Path.Combine(dir, "key.png"), 832, 588);
                failure = new CheckFailure(Failure.Network, ReadStage.Hello);
                Click(window, "Connect");
                Check(attempts == 3 && vendorCalls == 0 && state.Text == "Support code H3", "interrupted direct handshake");
                Check(!report.IsEnabled && profile.Load() == null, "partial handshake never confirms");
                Render(window, Path.Combine(dir, "handshake.png"), 832, 588);
                installed = true;
                Click(window, "Connect");
                Check(vendorCalls == 1 && state.Text == "Support code M1" && !report.IsEnabled, "driver must verify MB20");
                Check(alternative.Visibility == Visibility.Collapsed && profile.Load() == null, "no retry on model mismatch");
                Click(window, "Connect");
                Check(state.Text == "Support code D5" && ((TextBlock)window.FindName("Detail")).Text.Contains("10:20:30"),
                      "show the actual clock when no model was available");
                Check(!report.IsEnabled && profile.Load() == null, "time alone is not verified");
                Render(window, Path.Combine(dir, "clock-only.png"), 832, 588);
                Click(window, "Connect");
                Check(attempts == 3 && vendorCalls == 3 && report.IsEnabled && state.Text == "MB20 connected", "one driver-first attempt");
                Check(profile.Load().Address.Equals(Terminal.FactoryDefaults().Address), "verified driver endpoint");
                Click(window, "Connect");
                Check(attempts == 3 && vendorCalls == 4, "recheck uses the verified transport");
                Click(window, "Edit");
                Click(window, "Defaults");
                Click(window, "Connect");
                Check(attempts == 3 && vendorCalls == 5, "new connection prefers registered driver");
                Click(window, "Connect");
                Check(alternative.Visibility == Visibility.Visible && attempts == 3, "no repeated probe on driver load failure");
                Click(window, "Alternate");
                Check(attempts == 4 && state.Text == "Support code H3", "explicit direct retry after driver load error");
                profile.Forget();
            }
            window.Close();
        }
    }
}
