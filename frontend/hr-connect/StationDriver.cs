using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Forms = System.Windows.Forms;

namespace Khaliduo.HR
{
    internal sealed class Reading
    {
        public string Mode { get; set; }
        public long Clock { get; set; }
        public long Through { get; set; }
        public Punch[] Events { get; set; }
        public Registration[] People { get; set; }
        public bool Failed { get; set; }
        public bool ReviewStarted { get; set; }
        public CapabilityReport Review12 { get; set; }
    }

    // Isolated x86 STA. Only this process owns the COM connection while paired.
    internal sealed class StationDriver
    {
        private static readonly Guid Events = new Guid("cf83b580-5d32-4c65-b44e-bedc750cdfa8");
        private const int AttendanceEvent = 17;
        private const int NumericEvent = 1;
        private const int AttendanceMask = 1;
        private delegate void OnNumericAttendance(int user, int invalid, int kind, int method,
            int year, int month, int day, int hour, int minute, int second);
        private delegate void OnAttendance(string user, int invalid, int kind, int method,
            int year, int month, int day, int hour, int minute, int second, int workCode);
        private readonly object driver;
        private readonly string tag;
        private readonly Forms.Timer timer = new Forms.Timer { Interval = 60000 };
        private readonly Forms.Timer poll = new Forms.Timer { Interval = 10000 };
        private readonly LivePump pump = new LivePump();
        private readonly List<Punch> pending = new List<Punch>();
        private OnAttendance handler;
        private OnNumericAttendance numericHandler;
        private volatile HashSet<int> numericUsers;
        private readonly RecoverySchedule recovery = new RecoverySchedule();
        private bool live, unsupported, checking;
        private long through;
        private string mode = "directory";

        private StationDriver(object driver, string tag)
        {
            this.driver = driver; this.tag = tag;
        }

        internal static string Tag(object driver)
        {
            dynamic sdk = driver;
            string serial;
            if (!sdk.GetSerialNumber(1, out serial) || string.IsNullOrWhiteSpace(serial))
                throw new InvalidDataException();
            serial = serial.TrimEnd('\0').Trim().ToUpperInvariant();
            if (serial.Length < 4 || serial.Length > 64) throw new InvalidDataException();
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes("MB20|" + serial)))
                    .Replace("-", "").ToLowerInvariant();
        }

        internal static DateTime CairoNow()
        {
            return TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Egypt Standard Time");
        }

        internal static int Run(object driver, string operation, DateTime clock)
        {
            var tag = Tag(driver);
            if (operation == "--identify") { Console.WriteLine(tag); return 0; }
            if (operation != "--station" || !String.Equals(Console.ReadLine(), tag, StringComparison.Ordinal)) return 9;
            var service = new StationDriver(driver, tag);
            service.through = long.Parse(Console.ReadLine(), CultureInfo.InvariantCulture);
            service.counter = new AttendanceRecovery(Console.ReadLine(), tag, AttendanceRecovery.Permit());
            bool review = Console.ReadLine() == "review12" && service.counter.Enabled;
            // Do not leave an orphaned SDK session after a crash or Windows logoff.
            int parentGone = 0;
            var parent = new Thread(new ThreadStart(() => {
                try { Console.ReadLine(); } catch (IOException) { }
                Interlocked.Exchange(ref parentGone, 1);
                // A blocked COM call can keep the forms timer from running.
                Thread.Sleep(2000);
                Environment.Exit(8);
            })) { IsBackground = true };
            parent.Start();
            using (var shutdown = new Forms.Timer { Interval = 250 })
            {
                shutdown.Tick += (s, e) => { if (Volatile.Read(ref parentGone) != 0) Forms.Application.ExitThread(); };
                service.Listen();
                try
                {
                    service.Tick(clock);
                    if (review)
                    {
                        Send(new Reading { ReviewStarted = true });
                        var report = CapabilityReport.Read(driver);
                        if (Tag(driver) != tag) return 9;
                        Send(new Reading { Review12 = report });
                    }
                    service.timer.Tick += (s, e) => service.Heartbeat();
                    service.poll.Tick += (s, e) => service.Drain();
                    if (service.live) service.poll.Start();
                    service.timer.Start();
                    shutdown.Start();
                    Forms.Application.Run();
                    return 8;
                }
                finally
                {
                    service.timer.Dispose();
                    service.poll.Dispose();
                    if (service.handler != null)
                        try { ComEventsHelper.Remove(driver, Events, AttendanceEvent, service.handler); } catch (Exception) { }
                    if (service.numericHandler != null)
                        try { ComEventsHelper.Remove(driver, Events, NumericEvent, service.numericHandler); } catch (Exception) { }
                }
            }
        }

        private void Listen()
        {
            try
            {
                dynamic sdk = driver;
                handler = Received;
                ComEventsHelper.Combine(driver, Events, AttendanceEvent, handler);
                // Some drivers raise only the numeric event, others raise both.
                // Both use the same attendance mask and the same durable event key.
                try
                {
                    numericHandler = ReceivedNumeric;
                    ComEventsHelper.Combine(driver, Events, NumericEvent, numericHandler);
                }
                catch (Exception) { numericHandler = null; }
                live = sdk.RegEvent(1, AttendanceMask);
            }
            catch (Exception) { live = false; }
        }

        internal static HashSet<int> NumericRoster(Registration[] people)
        {
            var known = new HashSet<int>();
            foreach (var person in people)
            {
                int id;
                if (!int.TryParse(person.number, NumberStyles.None, CultureInfo.InvariantCulture, out id) ||
                    id <= 0 || person.number != id.ToString(CultureInfo.InvariantCulture) || !known.Add(id))
                    return null;
            }
            return known;
        }

        private void ReceivedNumeric(int user, int invalid, int kind, int method,
            int year, int month, int day, int hour, int minute, int second)
        {
            var known = numericUsers;
            if (known != null && known.Contains(user))
                Received(user.ToString(CultureInfo.InvariantCulture), invalid, kind, method,
                    year, month, day, hour, minute, second, 0);
        }

        private void Received(string user, int invalid, int kind, int method,
            int year, int month, int day, int hour, int minute, int second, int workCode)
        {
            if (invalid != 0) return;
            try
            {
                var time = new DateTime(year, month, day, hour, minute, second);
                if (time > CairoNow().AddMinutes(5) || mode == "clock") return;
                var item = Punch.Create((user ?? "").TrimEnd('\0').Trim(), time, kind);
                if (item == null) return;
                // COM may re-enter while a range read is running.
                lock (pending)
                {
                    if (checking) pending.Add(item);
                    else Send(new Reading { Events = new[] { item } });
                }
            }
            catch (ArgumentOutOfRangeException) { }
            catch (IOException) { Environment.Exit(8); }
        }

        private bool usingSdk;
        private void Drain()
        {
            if (usingSdk || mode == "clock") return;
            usingSdk = true;
            try { pump.Poll(driver); }
            finally { usingSdk = false; }
        }

        private void Heartbeat()
        {
            if (usingSdk) return;
            usingSdk = true;
            timer.Stop();
            try
            {
                dynamic sdk = driver;
                int y=0,m=0,d=0,h=0,min=0,s=0;
                if (!sdk.GetDeviceTime(1, ref y, ref m, ref d, ref h, ref min, ref s) ||
                    Tag(driver) != tag) throw new IOException();
                Tick(new DateTime(y,m,d,h,min,s));
                timer.Start();
            }
            catch (Exception) { Forms.Application.ExitThread(); }
            finally { usingSdk = false; }
        }

        private static void Send(Reading reading)
        {
            string json = new JavaScriptSerializer().Serialize(reading);
            Console.WriteLine(Convert.ToBase64String(Encoding.UTF8.GetBytes(json)));
            Console.Out.Flush();
        }

        private AttendanceRecovery counter;

        private void Tick(DateTime clock)
        {
            lock (pending) checking = true;
            // The attendance callback does not report name edits or equal-count replacements.
            // Tick runs serially on the SDK thread. A partial directory never leaves the helper.
            var list = RosterReader.Read(driver);
            if (Tag(driver) != tag) throw new IOException();
            numericUsers = NumericRoster(list);
            Send(new Reading { Clock = clock.Ticks, People = list });
            var now = CairoNow();
            var batch = new List<Punch>();
            if (Math.Abs((clock - now).TotalMinutes) > 5) mode = "clock";
            else
            {
                DateTime since, end;
                bool contiguous = recovery.Next(through, clock, out since, out end);
                bool read = false;
                if (!unsupported && end > since)
                {
                    try { read = ReadRange(driver, since, end, batch); }
                    catch (Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) { unsupported = true; }
                    catch (COMException e)
                    {
                        if (e.ErrorCode == unchecked((int)0x80020003) || e.ErrorCode == unchecked((int)0x80020006))
                            unsupported = true;
                    }
                }
                // Some versions accept a time query yet return an empty buffer.
                // A changed device counter still needs independent confirmation.
                if (counter.Enabled && (!read || batch.Count == 0))
                {
                    mode = counter.Check(driver, clock, ref through, batch) ? "checked" : "reconciling";
                }
                else
                {
                    if (read && contiguous) through = Math.Max(through, end.Ticks);
                    if (!read && contiguous && !unsupported) recovery.Blocked(since, end, clock);
                    if (!read && !live) throw new IOException();
                    mode = read && contiguous && end == clock ? "range" : live ? "gap" : "reconciling";
                }
                if (Tag(driver) != tag) throw new IOException();
            }
            lock (pending)
            {
                batch.AddRange(pending);
                pending.Clear();
                // Only the final frame may advance the parent's durable cursor.
                for (int offset = 0; batch.Count - offset > 1000; offset += 1000)
                    Send(new Reading { Events = batch.GetRange(offset, 1000).ToArray(), Mode = "reconciling" });
                if (batch.Count > 1000) batch.RemoveRange(0, ((batch.Count-1)/1000)*1000);
                Send(new Reading { Clock = clock.Ticks, Events = batch.ToArray(), Through = through, Mode = mode });
                checking = false;
            }
        }

        // Prefer time ranges whenever the installed driver supports them.
        internal static bool ReadRange(object driver, DateTime from, DateTime to, List<Punch> result)
        {
            if (from < Punch.First || to <= from || to > from.AddDays(1)) throw new InvalidDataException();
            dynamic sdk = driver;
            const string format = "yyyy-MM-dd HH:mm:ss";
            if (!sdk.ReadTimeGLogData(1, from.ToString(format,CultureInfo.InvariantCulture),
                to.ToString(format,CultureInfo.InvariantCulture))) return false;
            var records = new List<Punch>();
            int method, kind, y, m, d, h, min, sec, work = 0;
            string number;
            while (sdk.SSR_GetGeneralLogData(1, out number, out method, out kind, out y, out m,
                out d, out h, out min, out sec, ref work))
            {
                var time = new DateTime(y,m,d,h,min,sec);
                if (time < from || time > to || records.Count >= 4000) return false;
                var item = Punch.Create((number ?? "").TrimEnd('\0').Trim(), time, kind);
                if (item == null) return false;
                records.Add(item);
            }
            result.AddRange(records);
            return true;
        }
    }
}
