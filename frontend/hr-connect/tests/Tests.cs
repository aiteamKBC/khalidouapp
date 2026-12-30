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
                Inputs(args);
                Protocol();
                Loopback();
                Receipts();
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
                    Reject(() => pending.GetAwaiter().GetResult(), Failure.Timeout);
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
                Check(transport.Body == "{\"check_id\":\"" + id + "\",\"hr_version\":\"1.0.0\"}", "minimal receipt");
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

        private static void Views(string dir)
        {
            var app = new Application();
            var window = Program.Window();
            using (var controller = new ConnectWindow(window, new LocalProfile(Path.Combine(dir, "test-only.blank"))))
            {
                var report = (Grid)window.FindName("ReportForm");
                Check(!report.IsEnabled, "no reports on blank screen");
                var ip = (TextBox)window.FindName("Ip");
                Render(window, Path.Combine(dir, "blank.png"), 832, 625);
                ip.Text = "10.20.4.2";
                controller.Present(new ProbeResult("MB20", DateTime.Now));
                Check(report.IsEnabled, "report only after success");
                Render(window, Path.Combine(dir, "success.png"), 832, 625);
                ip.Text = "10.20.4.3";
                Check(!report.IsEnabled && ((TextBlock)window.FindName("CheckId")).Text == "", "reset on edit");
                Render(window, Path.Combine(dir, "compact.png"), 764, 440);
            }
            window.Close();
            app.Shutdown();
        }
    }
}
