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
                if (args.Length == 1 && args[0] == "--station") return FixtureStation();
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
                PrivateDriverChecks(args[0]);
                CapabilityChecks(args[0]);
                StalledDriverCheck(args[0]);
                Loopback();
                Receipts();
                RosterTransfer();
                StationChecks(args[0]);
                StationLifecycle(args[0]);
                FailoverChecks(args[0]);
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

        private static void PrivateDriverChecks(string folder)
        {
            var path = Path.Combine(folder, "sdk-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(path);
            try
            {
                Check(!PrivateSdk.ValidPackage(path), "empty driver folder");
                string[] names = { "local.manifest", "zkemkeeper.dll", "zkemsdk.dll", "plcomms.dll",
                    "commpro.dll", "comms.dll", "plcommpro.dll", "plrscagent.dll", "plrscomm.dll",
                    "pltcpcomm.dll", "rscagent.dll", "rscomm.dll", "tcpcomm.dll", "usbcomm.dll" };
                foreach (string file in names) File.WriteAllText(Path.Combine(path, file), "invalid");
                Check(!PrivateSdk.ValidPackage(path), "tampered SDK files rejected");
                File.WriteAllText(Path.Combine(path, "extra.dll"), "");
                Check(!PrivateSdk.ValidPackage(path), "extra library rejected");
            }
            finally { Directory.Delete(path, true); }
            Check(!PrivateSdk.ValidPackage(path), "missing driver folder");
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

        internal sealed class ExampleHistory
        {
            internal int Reads, Returned;
            internal bool OutOfRange;
            public bool ReadTimeGLogData(int device,string start,string end)
            {
                Reads++;
                return device == 1 && start == "2026-12-30 00:00:00" && end == "2026-12-30 12:15:11";
            }
            public bool SSR_GetGeneralLogData(int device, out string number, out int method, out int kind,
                out int year,out int month,out int day,out int hour,out int mins,out int sec,ref int work)
            {
                number="007"; method=1;kind=0;year=2026;month=12;day=OutOfRange?29:30;hour=12;mins=0;sec=5;
                return Returned++==0;
            }
            public bool GetSerialNumber(int device,out string serial)
            {
                serial="SAMPLE-NOT-A-DEVICE";
                return device==1;
            }
        }

        internal sealed class ExampleOptions
        {
            internal int Calls;
            internal bool Invalid;
            public bool GetSysOption(int device, string option, out string value)
            {
                Calls++;
                value = "must-not-leave-helper";
                switch (option)
                {
                    case "~DeviceName": value = "~DeviceName=MB20\0"; return true;
                    case "PushVersion": value = "2.3.4"; return !Invalid;
                    case "ServerType": value = Invalid ? "-1" : "0"; return true;
                    case "WebServerPort": value = Invalid ? "65536" : "443"; return true;
                    case "~PushFunOn": throw new NotSupportedException();
                    case "PushFunOn": value = Invalid ? "2" : "1"; return true;
                    case "EnableHTTPS": value = "0"; return !Invalid;
                    default: return true;
                }
            }
        }

        private static void CapabilityChecks(string dir)
        {
            var sdk = new ExampleOptions();
            var sample = CapabilityReport.Read(sdk);
            Check(sample.Valid() && sample.model_read == "verified" && sample.push_flag == "on" &&
                sample.https_flag == "off" && sample.server_type == "zero" && sample.server_port == "configured" &&
                sample.push_version == "reported" && sample.result == "complete" && sdk.Calls == 8, "normalized option hints");
            var invalid = new ExampleOptions { Invalid = true };
            var unknown = CapabilityReport.Read(invalid);
            Check(unknown.Valid() && unknown.result == "partial" && unknown.push_flag == "unknown" &&
                unknown.https_flag == "unknown" && unknown.server_type == "unknown" && unknown.server_port == "unknown" &&
                unknown.push_version == "unknown" && invalid.Calls == 10, "unsupported and malformed options are inconclusive");
            Check(CapabilityReport.Read(new object()).model_read == "unknown", "no option interface");
            unknown.push_flag = "must-not-leave-helper";
            Check(!unknown.Valid(), "reject unexpected SDK output");
            var store = new StationStore(Path.Combine(dir, "review-" + Guid.NewGuid().ToString("N")));
            var transport = new StationTransport { Approved = true, RequestReview = true, FailReview = true };
            using (var api = new StationClient(transport))
            {
                var none = CancellationToken.None;
                var state = new StationState { Tag = new string('a',64), Token = transport.Secret };
                var sync = new StationSync(api, state, store, _ => {});
                Check(api.Check(state,"checked",none).GetAwaiter().GetResult() && !api.NeedsReview, "ordinary status cannot trigger");
                Check(api.Check(state,"checked",none,new StationReceipts()).GetAwaiter().GetResult() &&
                    api.NeedsReview, "opt in on authorized restore");
                sync.Accept(new Reading { ReviewStarted = true });
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Reviews == 0 && store.Load().Review12.result == "interrupted", "durable interruption marker");
                sync.Accept(new Reading { Review12 = sample });
                sync.Accept(new Reading { Events = new[] { Punch.Create("007", Punch.First.AddHours(10), 0) }, Mode = "checked" });
                sync.Flush(none).GetAwaiter().GetResult();
                sync.Flush(none).GetAwaiter().GetResult();
                var saved = store.Load();
                Check(transport.Reviews == 1 && saved.Pending.Count == 0 && saved.Review12.result == "complete",
                    "review outage independent from attendance, with backoff");
                transport.FailReview = false;
                var retry = new StationSync(api, saved, store, _ => {});
                retry.Flush(none).GetAwaiter().GetResult();
                retry.Flush(none).GetAwaiter().GetResult();
                Check(transport.Reviews == 2 && store.Load().Review12 == null && !api.NeedsReview, "review receipt prevents replay");
                store.Clear();
            }
        }

        private sealed class StationTransport : HttpMessageHandler
        {
            internal int Claims, Releases, Fenced;
            internal bool Standby, Conflict, WrongScope;
            internal string Owner = Guid.NewGuid().ToString();
            internal int Calls;
            internal bool Offline, Rejected, BadReceipt, Approved;
            internal bool Throttled;
            internal bool RequestReview, FailReview, Interrupted;
            internal int Reviews;
            internal int Size;
            internal string LastMode;
            internal string FirstBody;
            internal string Secret=new string('b',64);
            private static HttpResponseMessage Ok(object data)
            {
                var json=new System.Web.Script.Serialization.JavaScriptSerializer();
                return new HttpResponseMessage(HttpStatusCode.OK) { Content=new StringContent(json.Serialize(new {success=true,data=data})) };
            }
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken stop)
            {
                Calls++;
                var body=await req.Content.ReadAsStringAsync();
                var uri=req.RequestUri;
                Check(uri.Scheme=="https" && uri.Query=="" && uri.Host=="api.khaliduoapp.kentbusinesscollege.net" &&
                    req.Method==HttpMethod.Post && uri.AbsolutePath.StartsWith("/api/v1/terminal-pair/"),"trusted station endpoint");
                Check(!body.Contains(Secret) && !body.Contains("SAMPLE-") && !body.Contains("must-not-leave-helper") &&
                    !body.Contains("enabled") && !body.Contains("00000 12345"),"no secrets or SDK extras");
                if(uri.AbsolutePath.EndsWith("/start"))
                {
                    Check(!req.Headers.Contains("X-Khaliduo-Station"),"initial request uses no credentials");
                    return Ok(new {device_number="0000012345", token=Secret, expires_in=600});
                }
                Check(req.Headers.GetValues("X-Khaliduo-Station").Single()==Secret,"station approval bound to token");
                if(Rejected) return new HttpResponseMessage(HttpStatusCode.Forbidden) {
                    Content=new StringContent("{\"error\":{\"code\":\"PAIR_INVALID\"}}") };
                if (uri.AbsolutePath.EndsWith("/lease"))
                {
                    if (body.Contains("\"release\":true"))
                    {
                        Check(body.Contains(Owner), "release includes session ID");
                        Releases++;
                        return Ok(new { granted=false, backup=false });
                    }
                    Claims++;
                    if (Standby) return Ok(new {granted=false,backup=true,station_ref="abcdf123"});
                    if (WrongScope) return Ok(new {granted=true,backup=true,lease_id=Owner,seconds=105,
                        needs_directory=true,receipts=new string[0],backup_proof=new string('a',64)});
                    return Ok(new {granted=true,backup=false,lease_id=Owner,seconds=105,
                        needs_directory=true,receipts=new string[0]});
                }
                if (req.Headers.Contains("X-Khaliduo-Reader"))
                {
                    Check(req.Headers.GetValues("X-Khaliduo-Reader").Single() == Owner, "session fence");
                    Fenced++;
                    if (Conflict) return new HttpResponseMessage(HttpStatusCode.Conflict) {
                        Content=new StringContent("{\"error\":{\"code\":\"LEASE_LOST\"}}") };
                }
                if(uri.AbsolutePath.EndsWith("/status") && body.Contains("include_receipts") && RequestReview)
                    return Ok(new {approved=Approved, needs_directory=false, receipts=new string[0], check_mb20_build12=true});
                if(uri.AbsolutePath.EndsWith("/status") && body.Contains("include_receipts"))
                    return Ok(new {approved=Approved, needs_directory=false, receipts=new[]{"9b622603f477f3605ce6e67a85a69671"}});
                if(uri.AbsolutePath.EndsWith("/status"))return Ok(new {approved=Approved, needs_directory=false});
                if(Offline)throw new HttpRequestException();
                var data=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(body);
                if (uri.AbsolutePath.EndsWith("/capabilities"))
                {
                    Reviews++;
                    Interrupted = (string)data["result"] == "interrupted";
                    Check(data.Count == 8 && (string)data["build"] == "1.0.1.12" &&
                        (string)data["server_port"] == (Interrupted ? "unknown" : "configured") &&
                        !body.Contains("443") && !body.Contains("2.3.4") && !body.Contains("007") && Size == 1,
                        "only fixed review fields after punch receipt");
                    if (FailReview) throw new HttpRequestException();
                    return Ok(new { recorded = true });
                }
                if(uri.AbsolutePath.EndsWith("/directory"))
                {
                    if(FirstBody==null)FirstBody=body;
                    Check(FirstBody==body,"exact directory retry");
                    return Ok(new {request_id=data["request_id"],count=BadReceipt?99:2});
                }
                Check(uri.AbsolutePath.EndsWith("/events")&&body.Contains("007")&&!body.Contains("Example"),"no directory with events");
                if(Throttled) return new HttpResponseMessage((HttpStatusCode)429);
                Size=((System.Collections.ArrayList)data["events"]).Count;
                LastMode=(string)data["mode"];
                return Ok(new {request_id=data["request_id"],count=BadReceipt?0:Size});
            }
        }

        internal sealed class HistoryBuffer
        {
            public int Index, Requests;
            public int Count = 6;
            public bool GetDeviceStatus(int machine, int status, ref int number)
            {
                number=Count; return machine==1 && status==6;
            }
            public bool ReadGeneralLogData(int machine) { Requests++;Index=0;return machine==1; }
            public bool SSR_GetGeneralLogData(int machine,out string id,out int method,out int kind,
                out int y,out int m,out int d,out int h,out int min,out int s,ref int code)
            {
                id=Index==2?"14":"007";method=1;kind=1;y=2026;m=12;
                d=new[]{26,29,30,30,30,31,30}[Index];
                h=new[]{10,15,0,10,19,0,1}[Index];min=0;s=0;return Index++<6;
            }
        }

        internal sealed class ExampleLive
        {
            internal int Calls, Events;
            internal LivePump Pump;
            public bool ReadRTLog(int device)
            {
                Calls++;
                Pump.Poll(this);
                return device==1;
            }
            public bool GetRTLog(int device) { return device == 1 && ++Events <= 70; }
        }

        private static void StationChecks(string dir)
        {
            var mock = new ExampleLive {Pump=new LivePump()};
            mock.Pump.Poll(mock);
            Check(mock.Calls==1 && mock.Events==64,"one bounded SDK poll without re-entry");
            mock.Pump.Poll(mock);
            Check(mock.Calls==1 && mock.Events==71,"finish active buffer before new request");
            new LivePump().Poll(new object());
            Check(mock.Calls==1,"driver without active polling keeps normal notifications");
            var now = new DateTime(2026,12,30,15,00,00);
            var testStation=new StationState { Token=new string('a',64),Tag=new string('b',64) };
            var proof=AttendanceRecovery.Proof(testStation);
            const string testPermit="6cb64fbfe2066a46aa6a1ddd1f9c80c774cb995074014d6fd78d7b6499752f51";
            var counter = new AttendanceRecovery(proof,testStation.Tag,testPermit);
            Check(counter.Enabled,"scoped permit");
            var other = new StationState { Token=new string('d',64),Tag=testStation.Tag };
            var grant = new System.Collections.Generic.Dictionary<string,object>{
                {"backup",true},{"granted",true},{"needs_directory",true},{"seconds",105},
                {"lease_id",Guid.NewGuid().ToString()},{"receipts",new System.Collections.ArrayList()},
                {"backup_proof",proof}
            };
            var leased = new ReaderLease();
            Check(leased.Parse(grant,null,other,new StationReceipts(),testPermit) &&
                leased.Proof==proof && leased.Valid && leased.Backup,"backup obtains scoped recovery on same MB20");
            var renewed = new ReaderLease();
            grant.Remove("backup_proof");
            Check(renewed.Parse(grant,leased,other,new StationReceipts(),null) && renewed.Proof==proof,
                "renewal preserves scope without another proof");
            grant["lease_id"] = Guid.NewGuid().ToString();
            try { new ReaderLease().Parse(grant,renewed,other,new StationReceipts(),null); throw new Exception("session changed"); }
            catch (LostReader) { Check(true,"unrelated renewal stopped"); }
            Check(!new AttendanceRecovery(proof,testStation.Tag,null).Enabled,"no generic recovery");
            Check(!new AttendanceRecovery(proof,new string('c',64),testPermit).Enabled,"different device");
            Check(!new AttendanceRecovery(proof,testStation.Tag,
                "914d7aa997e470e61c7dd8a9da864c58c9058fa5e4582b3deabf14c25c371c08").Enabled,
                "one-time permit cannot authorize repeat scans");
            testStation.Token=new string('d',64);
            Check(!new AttendanceRecovery(AttendanceRecovery.Proof(testStation),testStation.Tag,testPermit).Enabled,"new station");
            long cursor = 0;
            var history=new HistoryBuffer();
            var today=new System.Collections.Generic.List<Punch>();
            Check(!counter.Check(history,now.AddDays(-1),ref cursor,today) && history.Requests==0,"no earlier date");
            Check(counter.Check(history,now,ref cursor,today) && history.Requests==1,"first connection");
            Check(today.Count==2 && today[0].number=="14" && today[0].occurred_at=="2026-12-30T00:00:00" &&
                today[1].number=="007" && today[1].occurred_at=="2026-12-30T10:00:00","only confirmed times today");
            Check(counter.Check(history,now.AddMinutes(1),ref cursor,today) && today.Count==2 &&
                history.Requests==1 && cursor==now.Ticks,"no scan or cursor write on idle heartbeat");
            history.Count=7;
            Check(!counter.Check(history,now.AddMinutes(2),ref cursor,today) && today.Count==2 &&
                cursor==now.Ticks && history.Requests==2,"reject partial reads and retry without skipping");
            Check(!counter.Check(history,now.AddMinutes(2).AddSeconds(10),ref cursor,today) &&
                history.Requests==2,"backoff prevents tight read loop");
            history.Count=6;
            var resumed = new AttendanceRecovery(proof,testStation.Tag,testPermit);
            today.Clear();
            Check(resumed.Check(history,now.AddDays(1),ref cursor,today) && history.Requests==3 &&
                today.Count==3 && today[1].occurred_at=="2026-12-30T19:00:00" &&
                today[2].occurred_at=="2026-12-31T00:00:00","resume preserves each original work date");
            history.Count=0;
            Check(resumed.Check(history,now.AddDays(1).AddMinutes(1),ref cursor,today) &&
                history.Requests==3,"zero count makes no buffer call");
            var excessive=new HistoryBuffer{ Count=200001 };
            Check(!resumed.Check(excessive,now.AddDays(1).AddMinutes(2),ref cursor,today) &&
                excessive.Requests==0,"bounded SDK buffer");
            var canonical = new[] { new Registration {number="7"}, new Registration {number="44"} };
            Check(StationDriver.NumericRoster(canonical).SetEquals(new[] {7,44}),"unambiguous legacy callbacks");
            foreach (var invalid in new[] {"007","7","0","-1","7a"," 7","2147483648"})
                Check(StationDriver.NumericRoster(new[]{canonical[0],new Registration{number=invalid}})==null,
                    "ambiguous numeric event rejected");
            var recovery=new RecoverySchedule();
            DateTime first,last;
            var clock=Punch.First.AddDays(4).AddHours(16);
            Check(recovery.Next(0,clock,out first,out last) && first==Punch.First && last==Punch.First.AddDays(1),
                "first recovery starts on the agreed date");
            recovery.Blocked(first,last,clock);
            for(int day=4;day>=1;day--)
                Check(!recovery.Next(0,clock,out first,out last) && first==Punch.First.AddDays(day) &&
                    last==(day==4?clock:first.AddDays(1)),"later dates recover without skipping the failed date");
            Check(recovery.Next(0,clock,out first,out last) && first==Punch.First,"missing day stays unconfirmed");
            recovery.Blocked(first,last,clock.AddMinutes(5));
            Check(recovery.Next(0,clock,out first,out last) && first==Punch.First,"no repeated recovery sweep");
            Check(recovery.Next(clock.Ticks,clock.AddMinutes(1),out first,out last) &&
                first==clock.AddMinutes(-2) && last==clock.AddMinutes(1),"normal two minute overlap");
            var duplicate = Punch.Create("7",clock,1);
            var buffer = new StationState();
            Check(buffer.Add(new[]{duplicate},0) && !buffer.Add(new[]{Punch.Create("7",clock,1)},0)
                && buffer.Pending.Count==1,"one punch for both SDK notifications");
            var driver=new ExampleHistory();
            var tag=StationDriver.Tag(driver);
            Check(StationStore.ValidTag(tag),"hashed serial");
            var items=new System.Collections.Generic.List<Punch>();
            var end=new DateTime(2026,12,30,12,15,11);
            Check(StationDriver.ReadRange(driver,Punch.First,end,items) && items.Count==1 && items[0].number=="007","range read");
            Check(!StationDriver.ReadRange(new ExampleHistory {OutOfRange=true},Punch.First,end,items)&&items.Count==1,"reject unfiltered responses");
            Check(Punch.Create("01",Punch.First.AddSeconds(-1),0)==null,"no historical import");
            try { StationDriver.ReadRange(driver,Punch.First.AddDays(-1),end,items); throw new Exception("old request accepted"); }
            catch(InvalidDataException){Check(driver.Reads==1,"guard before device request");}
            var file=Path.Combine(dir,"fake-station-"+Guid.NewGuid().ToString("N"));
            var store=new StationStore(file);
            var transport=new StationTransport();
            var none=CancellationToken.None;
            using(var api=new StationClient(transport))
            {
                var state=api.Start(tag,none).GetAwaiter().GetResult();
                Check(!state.Approved && state.Number=="0000012345","preserve leading zeroes");
                store.Save(state);
                Check(!api.Check(store.Load(),"waiting",none).GetAwaiter().GetResult(),"approval pending");
                var sync=new StationSync(api,state,store,_=>{});
                try {sync.Flush(none).GetAwaiter().GetResult();throw new Exception("unapproved upload");}
                catch(InvalidOperationException){Check(transport.Calls==2,"no upload before approval");}
                transport.Approved=true;
                Check(api.Check(state,"waiting",none).GetAwaiter().GetResult(),"remote approval acknowledged");
                state.Number=null;
                var receipts = new StationReceipts();
                Check(api.Check(state,"reconciling",none,receipts).GetAwaiter().GetResult() &&
                    receipts.Has(state.Token,items[0]),"cross-platform acknowledgement on restart");
                Check(!receipts.Has(state.Token,Punch.Create("007",Punch.First.AddHours(12).AddSeconds(6),0))
                    && !receipts.Has(new string('c',64),items[0]),"preserve distinct seconds and isolate stations");
                try { receipts.Restore(new System.Collections.ArrayList {"wrong"}); throw new Exception("invalid receipt"); }
                catch(HttpRequestException){Check(true,"invalid acknowledgement");}
                sync.Accept(new Reading {People=RosterReader.Read(new DirectoryDriver()),Mode="directory"});
                sync.Accept(new Reading {Events=new[]{items[0],items[0]},Through=end.Ticks,Mode="range"});
                var raw=System.Text.Encoding.UTF8.GetString(File.ReadAllBytes(file));
                Check(!raw.Contains(transport.Secret)&&!raw.Contains("2026-12-30")&&!raw.Contains("اسم تجريبي"),"encrypted state");
                transport.Offline=true;
                try {sync.Flush(none).GetAwaiter().GetResult();throw new Exception("expected offline");}
                catch(HttpRequestException){Check(store.Load().Pending.Count==1,"pending kept after outage");}
                state=store.Load();
                Check(state.Approved&&state.Through==end.Ticks&&state.DirectoryBatch.Length==2,"durable checkpoint");
                Check(state.DirectoryDigest==null,"no digest before server receipt");
                transport.Offline=false;
                transport.BadReceipt=true;
                sync=new StationSync(api,state,store,_=>{});
                string retryId=state.BatchId;
                sync.Accept(new Reading {People=RosterReader.Read(new DirectoryDriver()).Reverse().ToArray()});
                Check(retryId==state.BatchId,"preserve pending request across a reordered read");
                sync.Accept(new Reading {Events=items.ToArray(),Mode="range"});
                try {sync.Flush(none).GetAwaiter().GetResult();throw new Exception("bad receipt accepted");}
                catch(HttpRequestException){Check(store.Load().DirectoryBatch.Length==2,"bad receipt does not clear batch");}
                transport.BadReceipt=false;
                sync.Flush(none).GetAwaiter().GetResult();
                Check(store.Load().Pending.Count==0 && store.Load().DirectoryBatch==null,"acknowledged queue drained");
                int before=transport.Calls;
                sync.Accept(new Reading {Events=items.ToArray(),Mode="range"});
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Calls==before && state.Pending.Count==0,"no request on repeat");
                var sorted=RosterReader.Read(new DirectoryDriver()).Reverse().ToArray();
                Check(!String.IsNullOrEmpty(store.Load().DirectoryDigest),"confirmed digest persisted");
                sync.Accept(new Reading {People=sorted});
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Calls==before && state.DirectoryBatch==null,"unchanged names skip upload");
                sorted[0].name="Renamed";
                sync.Accept(new Reading {People=sorted});
                Check(store.Load().DirectoryBatch[0].name=="Renamed","name change detected at equal count");
                transport.FirstBody=null;
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Calls==before+1 && state.DirectoryBatch==null,"single rename request");
                sorted[0].number="new-number";
                sync.Accept(new Reading {People=sorted});
                Check(store.Load().DirectoryBatch[0].number=="new-number","ID replacement detected at equal count");
                transport.FirstBody=null;
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Calls==before+2,"single ID change request");
                var midnight = Punch.First.AddDays(1);
                var delayed = Enumerable.Range(-201,401).Select(i=>Punch.Create("007",midnight.AddSeconds(i),0)).ToArray();
                sync.Accept(new Reading {Mode="checked",Events=delayed,Through=midnight.AddHours(1).Ticks});
                transport.Throttled=true;
                try {sync.Flush(none).GetAwaiter().GetResult();throw new Exception("accepted 429");}
                catch(StationBusy){Check(store.Load().Pending.Count==401,"throttled queue intact");}
                transport.Throttled=false;
                transport.BadReceipt=true;
                try {sync.Flush(none).GetAwaiter().GetResult();throw new Exception("accepted bad count");}
                catch(HttpRequestException){Check(store.Load().Pending.Count==401,"unconfirmed batch retained");}
                transport.BadReceipt=false;
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Size==200 && transport.LastMode=="reconciling" &&
                    store.Load().Pending.Count==201,"queue drains one bounded batch per cycle");
                sync.Accept(new Reading {Mode="checked",Events=delayed});
                Check(state.Pending.Count==201,"no duplicate on live + recovered overlap");
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Size==200 && transport.LastMode=="reconciling" &&
                    store.Load().Pending.Count==1,"continue ordered delivery");
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Size==1 && transport.LastMode=="checked" &&
                    store.Load().Pending.Count==0,"healthy only after final receipt");
                before=transport.Calls;
                sync.Accept(new Reading {Mode="checked",Events=delayed});
                sync.Flush(none).GetAwaiter().GetResult();
                Check(transport.Calls==before && state.Pending.Count==0,"no redundant requests after recovery");
                transport.Rejected=true;
                try {api.Check(state,"range",none).GetAwaiter().GetResult();throw new Exception("revocation missed");}
                catch(StationRejected){Check(true,"revocation");}
            }
            store.Clear();
            Check(store.Load()==null,"revoke local approval");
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
        }

        // This test-only helper runs in the test binary. The shipped executable
        // has no fixture mode or test devices.
        private static void StalledDriverCheck(string dir)
        {
            var store = new StationStore(Path.Combine(dir, "stalled-" + Guid.NewGuid().ToString("N")));
            var transport = new StationTransport { Approved = true, RequestReview = true };
            using (var api = new StationClient(transport))
            using (var limit = new CancellationTokenSource(TimeSpan.FromSeconds(24)))
            {
                var state = new StationState { Tag = StationDriver.Tag(new ExampleHistory()), Token = transport.Secret };
                Check(api.Check(state, "checked", limit.Token, new StationReceipts()).GetAwaiter().GetResult(), "restore fixture station");
                var sync = new StationSync(api, state, store, _ => {});
                using (var worker = StationProcess.Open(Terminal.FactoryDefaults(), state, "test-stall", true))
                {
                    try
                    {
                        while (true)
                        {
                            limit.Token.ThrowIfCancellationRequested();
                            var update = worker.Read(limit.Token).GetAwaiter().GetResult();
                            if (update == null) continue;
                            if (update.Failed) throw new Exception("fixture exited early");
                            sync.Accept(update);
                        }
                    }
                    catch (TimeoutException)
                    {
                        Check(!limit.IsCancellationRequested && store.Load().Review12.result == "interrupted",
                            "bounded stall leaves an interruption record");
                    }
                }
                var resumed = new StationSync(api, store.Load(), store, _ => {});
                resumed.Accept(new Reading { Events = new[] { Punch.Create("007", Punch.First.AddHours(11), 0) }, Mode = "checked" });
                resumed.Flush(limit.Token).GetAwaiter().GetResult();
                Check(transport.Reviews == 1 && transport.Interrupted && store.Load().Pending.Count == 0 &&
                    store.Load().Review12 == null, "punch delivery survives interrupted review");
                store.Clear();
            }
        }

        private static int FixtureStation()
        {
            if (Console.ReadLine() != Terminal.FactoryDefaults().Address.ToString() ||
                Console.ReadLine() != "0" || Console.ReadLine() != StationDriver.Tag(new ExampleHistory())) return 9;
            Console.ReadLine(); // Last confirmed punch cursor
            var json = new System.Web.Script.Serialization.JavaScriptSerializer();
            var proof = Console.ReadLine();
            var request = Console.ReadLine();
            if (proof == "test-stall" && request == "review12")
            {
                var start = new Reading { ReviewStarted = true };
                Console.WriteLine(Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(json.Serialize(start))));
                Console.Out.Flush();
                Console.ReadLine();
                return 0;
            }
            if (proof != "" || request != "") return 9; // Unpermitted fixture.
            var people = RosterReader.Read(new DirectoryDriver());
            var time = new DateTime(2026,12,30,10,0,0);
            foreach (var reading in new[] {
                new Reading { People=people, Mode="directory", Clock=time.Ticks },
                new Reading { Events=new[]{Punch.Create("007",time,0)}, Through=time.Ticks, Clock=time.Ticks, Mode="range" }
            })
            {
                Console.WriteLine(Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(json.Serialize(reading))));
                Console.Out.Flush();
            }
            Console.ReadLine();
            return 0;
        }

        private static void StationLifecycle(string dir)
        {
            var file=Path.Combine(dir,"fake-transport-"+Guid.NewGuid().ToString("N"));
            var store=new StationStore(file);
            var transport=new StationTransport {Approved=true};
            using(var api=new StationClient(transport))
            using(var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(18)))
            {
                var state=api.Start(StationDriver.Tag(new ExampleHistory()),timeout.Token).GetAwaiter().GetResult();
                store.Save(state);
                bool synced=false,displayed=false;
                var sync=new StationSync(api,state,store,notice=>{
                    if(notice.Number!=null)displayed=true;
                    if(notice.Heading=="Sync running")
                    {
                        synced = true;
                        timeout.Cancel();
                    }
                }, _ => "fixture-link");
                try {Task.Run(()=>sync.Run(Terminal.FactoryDefaults(),timeout.Token)).GetAwaiter().GetResult();}
                catch(OperationCanceledException) { }
                var restored=store.Load();
                Check(displayed && synced && restored.Approved && restored.Count==2 && restored.Through>0 &&
                    restored.Pending.Count==0 && restored.DirectoryBatch==null, "desktop approval through worker and durable receipt");
                transport.Rejected=true;
                bool ended=false;
                Check(transport.Claims==1 && transport.Releases==1 && transport.Fenced>=2, "release after worker exit");
                var restarted=new StationSync(api,restored,store,n=>{if(n.Ended)ended=true;}, _ => "fixture-link");
                using(var stop=new CancellationTokenSource(TimeSpan.FromSeconds(8)))
                    Task.Run(()=>restarted.Run(Terminal.FactoryDefaults(),stop.Token)).GetAwaiter().GetResult();
                Check(ended && store.Load()==null,"revocation after login clears the station");
            }
        }

        private static void FailoverChecks(string dir)
        {
            Check(!ReaderLease.Safe(85, 10) && !ReaderLease.Safe(10, 85) &&
                !ReaderLease.Safe(1,-1) && ReaderLease.Safe(84,84), "stop before server TTL despite clock changes");
            Check(!TerminalLink.Matches(null,null) && !TerminalLink.Matches("office","other") &&
                TerminalLink.Matches("office","office"), "roaming guard");
            var transport = new StationTransport { Approved = true, Standby = true };
            var state = new StationState { Tag=StationDriver.Tag(new ExampleHistory()), Token=transport.Secret, LinkHint="office" };
            state.Pending.Add(Punch.Create("007",Punch.First,0));
            var store = new StationStore(Path.Combine(dir, "standby-"+Guid.NewGuid().ToString("N")));
            store.Save(state);
            using (var api = new StationClient(transport))
            {
                foreach (string hint in new[]{"other","office"})
                {
                    using (var stop = new CancellationTokenSource(4000))
                    {
                        string heading = null;
                        var service = new StationSync(api,state,store,n=>{ heading=n.Heading; stop.Cancel(); }, _=>hint);
                        try { Task.Run(()=>service.Run(Terminal.FactoryDefaults(),stop.Token)).GetAwaiter().GetResult(); }
                        catch (OperationCanceledException) { }
                        Check(heading==(hint=="office"?"On standby":"Waiting for office network"),"standby status");
                        Check(transport.Calls==(hint=="office"?1:0) && store.Load().Pending.Count==1,
                              "no out-of-office request, upload, or lost queue");
                    }
                }
                transport.Standby = false;
                Check(api.StationLabel=="Backup abcdf123", "admin can identify the intended backup");
                var receipts = new StationReceipts();
                var none = CancellationToken.None;
                Check(api.Claim(state,"checked",receipts,none).GetAwaiter().GetResult(),"claim granted");
                Check(api.Claim(state,"checked",receipts,none).GetAwaiter().GetResult(),"same owner can renew");
                transport.Conflict = true;
                var sync = new StationSync(api,state,store,_=>{});
                try { sync.Flush(none).GetAwaiter().GetResult(); throw new Exception("accepted expired lease"); }
                catch (LostReader) { Check(store.Load().Pending.Count==1,"late upload keeps encrypted queue"); }
                api.Release(state).GetAwaiter().GetResult();
                Check(api.Lease==null && transport.Releases==1,"forget lease on release");
                transport.WrongScope = true;
                try { api.Claim(state,"checked",receipts,none).GetAwaiter().GetResult(); throw new Exception("wrong pilot"); }
                catch (WrongPilot) { api.Release(state).GetAwaiter().GetResult(); }
                Check(transport.Releases==2 && store.Load().Pending.Count==1,"wrong pilot releases without dropping queue");
                using (var worker = StationProcess.Open(Terminal.FactoryDefaults(), state, "test-stall", true))
                using (var guard = new CancellationTokenSource(6000))
                {
                    worker.Guard(()=>false);
                    Reading update;
                    do { guard.Token.ThrowIfCancellationRequested(); update = worker.Read(guard.Token).GetAwaiter().GetResult(); }
                    while (update==null || !update.Failed);
                    Check(update.Failed,"independent guard stops expired SDK process");
                }
            }
            store.Clear();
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
                    ((TextBlock)window.FindName("DeviceNumber")).Text == "", "no registration before explicit request");
                Click(window, "Help");
                Check(((TextBlock)window.FindName("HelpText")).Visibility == Visibility.Visible, "on-screen help opens");
                Click(window, "Help");
                Render(window, Path.Combine(dir, "monitoring.png"), 832, 588);
                controller.ShowStation();
                controller.StationStatus(new StationNotice {Number="0000012345",Heading="Waiting for approval",Text="Read this number to your admin. Valid until 15:20."});
                Check(((TextBlock)window.FindName("DeviceNumber")).Text=="00000 12345","station displays short number");
                Render(window, Path.Combine(dir, "approve.png"), 832, 588);
                controller.StationStatus(new StationNotice {Heading="Sync running",Text="10 registrations synced. New punches are sent automatically.",Clock=DateTime.Now.Ticks});
                Check(((TextBlock)window.FindName("DeviceNumber")).Text=="","number removed after approval");
                Render(window, Path.Combine(dir, "paired.png"), 832, 588);
                controller.StationStatus(new StationNotice {Ended=true,Text="Disconnected"});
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
